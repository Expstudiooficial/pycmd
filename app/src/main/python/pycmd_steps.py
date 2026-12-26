"""Step Through: run a script once, remember everything it did, and let the page walk it both ways.

The page (web/tools/steps.html) calls `steps` with an `op`: files, read, record.

On the phone the script runs inside the app itself, so nothing here may hang or leave a mark:
it runs on its own thread, everything process-wide is put back, and only that thread's output
(and that of threads it starts) is taken.

record answers with:
  files   [{name, text}]               the traced sources; a step's "file" indexes this
  output  str                          everything printed
  steps   [{line, event, func, file, frame, out,
            stack?, g?, gdel?, l?, ldel?, ret?, exc?}]
          out    how much of `output` existed by then (in UTF-16 units, as JavaScript counts)
          stack  [[func, line]] of the callers, outermost first; left out when it did not change
          g / l  globals / this frame's locals that CHANGED; gdel / ldel names that went away
          frame  which call this is: the page keeps one set of locals for each
  error, error_line, error_file        the script's own error ("" when there was none)
  stopped "" | needs_input | max_steps | time | size     and "prompt" for needs_input
A value is a string, or {k: list|tuple|set|dict|obj, t: type, n: length, i: items, r?: repr}.
"""

from __future__ import annotations

import ast
import builtins
import collections
import ctypes
import io
import itertools
import json
import logging
import os
import sys
import threading
import time
import types

MAX_STEPS = 5000
TIME_LIMIT = 10.0
REPR_LIMIT = 0.5             # one __repr__ may take this long
STEP_BYTES = 2_200_000       # with the output and sources the answer stays under about 3 MB
OUTPUT_CHARS = 150_000
SOURCE_BYTES = 300_000
MAX_FILES = 200
MAX_VARS = 60
MAX_ITEMS = 30
MAX_NODES = 120              # per variable
MAX_TEXT = 80
MAX_DEPTH = 3
MAX_STACK = 30
THREAD_STACK = 8 * 1024 * 1024   # Android gives new threads 1 MB, too little for deep recursion

_SKIP_DIRS = {"__pycache__", "node_modules", "venv", "site-packages", "dist-packages"}
_GENERATOR = 0x20 | 0x80 | 0x200
_NOISE = (types.ModuleType, types.FunctionType, types.BuiltinFunctionType, types.MethodType, type)

_BUSY = threading.Lock()
_REC = None                  # the recording in progress (or the last one, for a thread that would not die)


class _Stop(BaseException):
    """Ends the recording. Not an Exception, so the script's own handlers let it through."""


class _ReprTimeout(BaseException):
    pass


def _clean(text: str) -> str:
    return text.encode("utf-8", "replace").decode("utf-8")   # lone surrogates cannot cross the bridge


def _units(text: str) -> int:
    return len(text.encode("utf-16-le", "replace")) // 2


def _cut(text: str, limit: int = MAX_TEXT) -> str:
    return _clean(text if len(text) <= limit else text[:limit] + "…")


def _raise_in(ident: int, kind) -> None:
    try:
        ctypes.pythonapi.PyThreadState_SetAsyncExc(ctypes.c_ulong(ident), ctypes.py_object(kind))
    except Exception:  # noqa: BLE001 - no ctypes: the trace function alone has to do
        pass


class _Nothing(BaseException):
    pass


def _settle() -> None:
    """After giving up on a thread that is blocked: an exception still waiting for it leaves a process-wide signal
    set (CPython up to 3.11), and with that a traced thread makes no progress at all. Only delivering one clears
    the signal, so this thread takes a harmless one (see pycmd_runtime._clear_pending_async_exc)."""
    try:
        _raise_in(threading.get_ident(), _Nothing)
        for _ in range(1000):
            pass
    except _Nothing:
        pass


# ---------------------------------------------------------------------------------------------- the recording

class _Recording:
    def __init__(self, inputs, max_steps, root, only):
        self.inputs = list(inputs)
        self.max_steps = max_steps
        self.root, self.only = root, only          # trace files under root, or the one filename `only`
        self.deadline = time.monotonic() + TIME_LIMIT
        self.steps, self.files, self.file_index = [], [], {}
        self.chunks, self.out_units, self.out_chars = [], 0, 0
        self.stopped, self.prompt, self.size = "", "", 0
        self.idents = set()
        self.worker = None
        self.running = False
        self.closed = False
        self.in_repr = False
        self.repr_since = 0.0
        self.bad_reprs = set()
        self.globals_seen = {}
        self.frames = {}                           # id(frame) -> (serial, locals as last recorded)
        self.serial = 0
        self.stack_seen = None
        self.last = None                           # (frame, line) of the step before
        self.skipped = 0
        self.ns = None

    # -------------------------------------------------------------------- what pycmd_tests changes
    def code(self, source: str, filename: str):
        return _compile(source, filename)

    def after(self, ns: dict) -> None:
        """The script ran to its end."""

    def failed(self, exc: BaseException) -> None:
        """The script ended with an error."""

    def ask(self, text: str) -> str:
        self.write(text)
        return self.readline(text)

    def read_all(self) -> str:
        text = "".join(line + "\n" for line in map(str, self.inputs))
        self.inputs.clear()
        self.write(text)
        return text

    # -------------------------------------------------------------------- output and input
    def write(self, text: str) -> None:
        if self.closed or self.in_repr or self.out_chars >= OUTPUT_CHARS:
            return
        text = _clean(text[: OUTPUT_CHARS - self.out_chars + 1])
        if self.out_chars + len(text) > OUTPUT_CHARS:
            text = text[: OUTPUT_CHARS - self.out_chars] + "\n…(output cut here)\n"
        self.chunks.append(text)
        self.out_chars += len(text)
        self.out_units += _units(text)

    def readline(self, prompt: str = None) -> str:
        if self.in_repr:
            raise RuntimeError("input() inside __repr__")
        if not self.inputs:
            if prompt is None:
                prompt = "".join(self.chunks).rsplit("\n", 1)[-1]
            self.prompt = _cut(prompt, 300)
            self.stop("needs_input")
            raise _Stop()
        line = str(self.inputs.pop(0))
        self.write(line + "\n")                    # shown as a terminal would show the typing
        return line

    def stop(self, reason: str) -> None:
        if not self.stopped:
            self.stopped = reason

    # -------------------------------------------------------------------- values
    def value(self, obj):
        return self._value(obj, 0, set(), [MAX_NODES])

    def _value(self, obj, depth, seen, budget):
        budget[0] -= 1
        kind = type(obj)
        try:
            if obj is None or kind is bool or kind is float or kind is complex:
                return repr(obj)
            if kind is int:
                if obj.bit_length() > 1000:
                    return f"<int of about {int(obj.bit_length() * 0.30103) + 1} digits>"
                return _cut(repr(obj))
            if kind in (str, bytes, bytearray):
                if len(obj) > MAX_TEXT:
                    return _clean(repr(obj[:MAX_TEXT])) + f"… ({len(obj)} long)"
                return _clean(repr(obj))
            for base, label in ((list, "list"), (tuple, "tuple"), (dict, "dict"), (set, "set"),
                                (frozenset, "set"), (collections.deque, "list")):
                if issubclass(kind, base):
                    return self._box(obj, base, label, depth, seen, budget)
            if issubclass(kind, _NOISE):
                return f"<{'class' if issubclass(kind, type) else 'function'} {_cut(str(getattr(obj, '__name__', '?')), 40)}>"
            return self._object(obj, kind, depth, seen, budget)
        except (_Stop, KeyboardInterrupt, RecursionError):
            raise          # RecursionError: the script is at its depth limit, the whole step is dropped
        except BaseException:  # noqa: BLE001 - a value must never end the recording
            return "<repr failed>"

    def _box(self, obj, base, label, depth, seen, budget):
        # base.__len__ / base.__iter__: a subclass's own methods are never run
        n = base.__len__(obj)
        box = {"k": label, "t": type(obj).__name__, "n": n}
        if id(obj) in seen or depth >= MAX_DEPTH or budget[0] <= 0:
            box["i"] = []
            box["cut"] = 1
            return box
        seen.add(id(obj))
        items = []
        source = dict.items(obj) if base is dict else base.__iter__(obj)
        for entry in itertools.islice(source, MAX_ITEMS):
            if budget[0] <= 0:
                break
            if base is dict:
                key = self._value(entry[0], MAX_DEPTH, seen, budget)
                if not isinstance(key, str):
                    key = f"<{key['t']}>"
                items.append([key, self._value(entry[1], depth + 1, seen, budget)])
            else:
                items.append(self._value(entry, depth + 1, seen, budget))
        seen.discard(id(obj))
        box["i"] = items
        return box

    def _object(self, obj, kind, depth, seen, budget):
        try:
            attrs = object.__getattribute__(obj, "__dict__")
        except AttributeError:
            attrs = None
        own_repr = kind.__repr__ is not object.__repr__
        text = self._safe(repr, obj, kind) if own_repr else ""
        if not isinstance(attrs, dict):
            return text or f"<{kind.__name__} object>"
        box = {"k": "obj", "t": kind.__name__, "n": dict.__len__(attrs), "i": []}
        if text:
            box["r"] = text
        if id(obj) in seen or depth >= MAX_DEPTH or budget[0] <= 0:
            box["cut"] = 1
            return box
        seen.add(id(obj))
        for name, item in itertools.islice(dict.items(attrs), MAX_ITEMS):
            if budget[0] <= 0:
                break
            box["i"].append([_cut(str(name), 40), self._value(item, depth + 1, seen, budget)])
        seen.discard(id(obj))
        return box

    def _safe(self, func, obj, kind) -> str:
        """repr() or str() of a user's object: it may raise, recurse, print or never return."""
        if kind in self.bad_reprs:
            return "<repr failed>"
        outer = self.in_repr
        self.in_repr = True
        self.repr_since = time.monotonic()
        try:
            return _cut(str.__str__(func(obj)), 160)
        except _Stop:
            raise
        except BaseException:  # noqa: BLE001
            self.bad_reprs.add(kind)
            return "<repr failed>"
        finally:
            self.repr_since = 0.0
            self.in_repr = outer

    def error_text(self, exc) -> str:
        kind = type(exc)
        message = self._safe(str, exc, kind)
        return f"{kind.__name__}: {message}" if message else kind.__name__

    # -------------------------------------------------------------------- tracing
    def ours(self, filename: str):
        """The file's index in `files`, or None when it is not the user's code."""
        index = self.file_index.get(filename, -1)
        if index != -1:
            return index
        name = None
        if self.only:
            name = None if filename != self.only else filename
        elif not filename.startswith("<"):
            full = os.path.realpath(filename)
            if full.startswith(os.path.join(self.root, "")):
                rel = os.path.relpath(full, self.root).replace(os.sep, "/")
                if not _SKIP_DIRS.intersection(rel.split("/")):
                    name = rel
        index = None
        if name is not None:
            try:
                with open(filename, encoding="utf-8-sig", errors="replace") as handle:
                    text = handle.read(SOURCE_BYTES)
            except OSError:
                text = ""
            index = len(self.files)
            self.files.append({"name": name, "text": _clean(text)})
            self.size += len(text)
        self.file_index[filename] = index
        return index

    def check(self) -> None:
        if not self.stopped and time.monotonic() > self.deadline:
            self.stop("time")
        if self.stopped:
            raise _Stop()

    def trace(self, frame, event, arg):
        try:
            index = self.ours(frame.f_code.co_filename)
            if index is None:
                return None
            self.check()
            if not (event == "call" and frame.f_code.co_name == "<module>"):
                self.step(frame, event, arg, index)
        except RecursionError:       # no room left to record this one; an error here would switch tracing off
            pass
        return self.trace

    def scope(self, names: dict, seen: dict):
        now = {}
        for name, obj in list(names.items()):
            if type(name) is not str or name.startswith(("__", ".")) or issubclass(type(obj), _NOISE):
                continue
            now[name] = self.value(obj)
            if len(now) >= MAX_VARS:
                break
        changed = {k: v for k, v in now.items() if k not in seen or seen[k] != v}
        gone = [k for k in seen if k not in now]
        return now, changed, gone

    def step(self, frame, event, arg, index) -> None:
        if len(self.steps) >= self.max_steps:
            self.stop("max_steps")
            raise _Stop()
        code = frame.f_code
        step = {"line": frame.f_lineno or code.co_firstlineno, "event": event, "func": code.co_name,
                "file": index, "out": self.out_units}

        callers, back = [], frame.f_back
        while back is not None:
            if self.file_index.get(back.f_code.co_filename) is not None:
                callers.append([back.f_code.co_name, back.f_lineno])
                if len(callers) >= MAX_STACK:
                    break
            back = back.f_back
        callers.reverse()
        if callers != self.stack_seen:
            step["stack"] = callers

        global_now, changed, gone = self.scope(self.ns, self.globals_seen)
        if changed:
            step["g"] = changed
        if gone:
            step["gdel"] = gone

        key, local_now = id(frame), None
        if frame.f_locals is not self.ns and code.co_name != "<module>":
            if key not in self.frames:
                self.serial += 1
                self.frames[key] = (self.serial, {})
            serial, seen = self.frames[key]
            local_now, changed, gone = self.scope(frame.f_locals, seen)
            step["frame"] = serial
            if changed:
                step["l"] = changed
            if gone:
                step["ldel"] = gone
        else:
            step["frame"] = 0

        if event == "return":
            if code.co_name != "<module>":
                step["ret"] = self.value(arg)
        elif event == "exception":
            step["exc"] = self.error_text(arg[1])

        # a one-line comprehension reports its line again for every item: only keep the ones that show something
        here = (step["frame"], step["line"])
        if event == "line" and here == self.last and not any(k in step for k in ("g", "l", "gdel", "ldel", "stack")) \
                and self.steps and self.steps[-1]["out"] == step["out"]:
            self.skipped += 1
            if self.skipped > 200_000:
                self.stop("max_steps")
                raise _Stop()
            return
        self.last = here if event == "line" else None

        self.size += len(json.dumps(step))
        if self.size > STEP_BYTES:
            self.stop("size")
            raise _Stop()
        self.steps.append(step)
        # only now, so that what counts as "changed" next time matches what the page was told
        self.stack_seen, self.globals_seen = callers, global_now
        if local_now is not None:
            self.frames[key] = (serial, local_now)
        if event == "return" and not code.co_flags & _GENERATOR:
            self.frames.pop(key, None)


# ---------------------------------------------------------------------------------------------- taking over, for one thread only

def _mine():
    rec = _REC
    return rec if rec is not None and threading.get_ident() in rec.idents else None


class _Router(io.TextIOBase):
    """Stands in for sys.stdout/stderr/stdin: the recorded script's threads go to the recording,
    every other thread of the app goes where it went before."""

    def __init__(self, real):
        self.real = real

    def writable(self):
        return True

    def readable(self):
        return True

    @property
    def encoding(self):
        return "utf-8" if _mine() else getattr(self.real, "encoding", "utf-8")

    def isatty(self):
        return False if _mine() or self.real is None else self.real.isatty()

    def fileno(self):
        if _mine() or self.real is None:
            raise io.UnsupportedOperation("fileno")
        return self.real.fileno()

    def write(self, text):
        rec = _mine()
        if rec is None:
            return len(text) if self.real is None else self.real.write(text)
        if not isinstance(text, str):
            raise TypeError(f"write() argument must be str, not {type(text).__name__}")
        rec.write(text)
        return len(text)

    def flush(self):
        if self.real is not None and not _mine():
            self.real.flush()

    def readline(self, size=-1):
        rec = _mine()
        if rec is None:
            return "" if self.real is None else self.real.readline(size)
        return rec.readline() + "\n"

    def read(self, size=-1):
        rec = _mine()
        if rec is None:
            return "" if self.real is None else self.real.read(size)
        return rec.read_all()

    def __next__(self):
        rec = _mine()
        if rec is None:
            return next(self.real)
        if not rec.inputs:
            raise StopIteration
        return rec.readline() + "\n"


def _patches(rec: _Recording) -> list:
    """Process-wide functions that behave differently for the recorded script alone."""
    real_sleep, real_exit, real_start = time.sleep, os._exit, threading.Thread.start

    def sleep(seconds):
        if _mine() is not rec:
            return real_sleep(seconds)
        if seconds < 0:
            raise ValueError("sleep length must be non-negative")
        end = time.monotonic() + seconds
        while True:
            rec.check()
            left = end - time.monotonic()
            if left <= 0:
                return None
            real_sleep(min(left, 0.05))

    def hard_exit(status=0):
        if _mine() is not rec:
            real_exit(status)
        raise SystemExit(status)             # the real one would close the whole app

    def start(thread):
        if _mine() is not rec:
            return real_start(thread)
        run = thread.run

        def tracked():
            rec.idents.add(threading.get_ident())
            try:
                run()
            except _Stop:
                pass

        thread.run = tracked
        return real_start(thread)

    return [(time, "sleep", sleep), (os, "_exit", hard_exit), (threading.Thread, "start", start)]


def _watch(rec: _Recording) -> None:
    """For what the trace function cannot stop: a script that swallows the stop, or a __repr__ that loops."""
    hard_end = None
    while rec.running:
        now = time.monotonic()
        since = rec.repr_since
        if since and now - since > REPR_LIMIT:
            rec.repr_since = 0.0
            _raise_in(rec.worker.ident, _ReprTimeout)
        if now > rec.deadline:
            rec.stop("time")
        if rec.stopped:
            hard_end = hard_end or now + 0.3
            if now > hard_end:
                if now > hard_end + 30:
                    return
                for ident in list(rec.idents):
                    if rec.running:
                        _raise_in(ident, _Stop)
        time.sleep(0.05)


def _compile(source: str, filename: str):
    """Compiles with one change: the script's `except:` cannot swallow the recording's own stop."""
    tree = compile(source, filename, "exec", ast.PyCF_ONLY_AST, dont_inherit=True)
    for node in ast.walk(tree):
        if isinstance(node, ast.Try) and node.handlers:
            first = node.handlers[0]
            guard = ast.ExceptHandler(type=ast.Name("__steps_stop__", ast.Load()), name=None, body=[ast.Raise()])
            for new in ast.walk(guard):
                ast.copy_location(new, first)
            node.handlers.insert(0, guard)
    return compile(tree, filename, "exec", dont_inherit=True)


def _run(rec: _Recording, source: str, filename: str, is_file: bool) -> dict:
    """Runs the script on its own thread and puts the process back afterwards."""
    global _REC
    result = {"error": "", "error_line": 0, "error_file": 0}

    def fail(exc):
        line, index = 0, 0
        if isinstance(exc, SyntaxError) and exc.filename == filename:
            line = exc.lineno or 0
            result["error"] = f"{type(exc).__name__}: {_cut(str(exc.msg), 200)}"
        else:
            tb = exc.__traceback__
            while tb is not None:
                found = rec.file_index.get(tb.tb_frame.f_code.co_filename)
                # too deep shows up on entering the next call; the line that made the call is the one to show
                entering = isinstance(exc, RecursionError) and tb.tb_lineno == tb.tb_frame.f_code.co_firstlineno
                if found is not None and not entering:
                    line, index = tb.tb_lineno, found
                tb = tb.tb_next
            result["error"] = rec.error_text(exc)
        result["error_line"], result["error_file"] = line, index

    module = types.ModuleType("__main__")
    ns = rec.ns = module.__dict__
    own_builtins = dict(builtins.__dict__)

    def ask(prompt=""):
        if _mine() is None:
            return builtins.input(prompt)
        return rec.ask(str(prompt))

    own_builtins["input"] = ask
    own_builtins["__steps_stop__"] = _Stop
    ns.update(__builtins__=own_builtins, __name__="__main__", __package__=None, __spec__=None, __doc__=None)
    if is_file:
        ns["__file__"] = filename

    def work():
        rec.idents.add(threading.get_ident())
        try:
            try:
                code = rec.code(source, filename)
                rec.ours(filename)
                sys.settrace(rec.trace)
                exec(code, ns)
                rec.after(ns)
            finally:
                sys.settrace(None)
        except _Stop:
            pass
        except SystemExit as exc:            # a normal end
            if isinstance(exc.code, str):
                rec.write(exc.code + "\n")
        except BaseException as exc:  # noqa: BLE001 - whatever the script raised is what we report
            if not rec.stopped:
                rec.failed(exc)
                fail(exc)
        finally:
            rec.running = False
            if rec.closed:                   # given up on: put the streams back now it has ended
                for name, router in routers.items():
                    if getattr(sys, name) is router:
                        setattr(sys, name, streams[name])
            else:                            # the script may have put its own stream there: take it out again
                for name, router in routers.items():
                    setattr(sys, name, router)

    saved = (sys.argv, sys.path[:], os.getcwd() if os.path.isdir(".") else None, sys.dont_write_bytecode,
             sys.modules.get("__main__"), logging.root.handlers[:], logging.root.level)
    before = set(sys.modules)
    streams = {name: getattr(sys, name) for name in ("stdout", "stderr", "stdin")}
    routers = {name: _Router(real) for name, real in streams.items()}
    patches = _patches(rec)
    originals = [(owner, name, getattr(owner, name)) for owner, name, _ in patches]
    stuck = False
    try:
        _REC = rec
        for name, router in routers.items():
            setattr(sys, name, router)
        for owner, name, replacement in patches:
            setattr(owner, name, replacement)
        sys.argv = [filename if is_file else ns.get("__file__", "script.py")]
        sys.path.insert(0, rec.root)
        sys.dont_write_bytecode = True
        sys.modules["__main__"] = module
        for name, loaded in list(sys.modules.items()):     # the user's own modules are read afresh
            path = getattr(loaded, "__file__", None) if name != "__main__" else None
            if not rec.only and path and os.path.realpath(path).startswith(os.path.join(rec.root, "")):
                if not _SKIP_DIRS.intersection(path.replace(os.sep, "/").split("/")) and name != __name__:
                    del sys.modules[name]
        os.chdir(rec.root)

        rec.running = True
        previous = threading.stack_size()
        try:
            threading.stack_size(THREAD_STACK)
        except (ValueError, RuntimeError):
            pass
        rec.worker = threading.Thread(target=work, name="pycmd-steps", daemon=True)
        # made now: the script may take away sys.excepthook, without which no thread can be made
        watcher = threading.Thread(target=_watch, args=(rec,), name="pycmd-steps-watch", daemon=True)
        try:
            rec.worker.start()
        finally:
            threading.stack_size(previous)
        watcher.start()
        rec.worker.join(max(0.0, rec.deadline - time.monotonic()) + 2.0)
        stuck = rec.worker.is_alive()        # stuck inside one long C call: leave it behind
        if stuck:
            rec.stop("time")
            rec.running = False              # the watcher stops poking it
            time.sleep(0.1)
            _settle()
    finally:
        rec.closed = True
        for owner, name, original in originals:
            setattr(owner, name, original)
        for name, router in routers.items():
            # a thread left behind keeps printing: the router stays and drops its words
            if getattr(sys, name) is router and not stuck:
                setattr(sys, name, streams[name])
        sys.argv, sys.path[:], cwd, sys.dont_write_bytecode = saved[:4]
        if cwd:
            os.chdir(cwd)
        if saved[4] is not None:
            sys.modules["__main__"] = saved[4]
        else:
            sys.modules.pop("__main__", None)
        logging.root.handlers[:], logging.root.level = saved[5], saved[6]
        for name in set(sys.modules) - before:
            path = getattr(sys.modules.get(name), "__file__", None)
            if path and os.path.realpath(path).startswith(os.path.join(rec.root, "")):
                if not _SKIP_DIRS.intersection(path.replace(os.sep, "/").split("/")):
                    sys.modules.pop(name, None)
    return result


# ---------------------------------------------------------------------------------------------- the calls

def _inside(workspace: str, path: str) -> str:
    root = os.path.realpath(workspace)
    full = os.path.realpath(os.path.join(root, str(path)))
    if not full.startswith(os.path.join(root, "")):
        raise ValueError("That file is outside your workspace.")
    if not os.path.isfile(full):
        raise ValueError(f"There is no file called {path}.")
    return full


def _files(workspace: str) -> list:
    root = os.path.realpath(workspace)
    found, looked = [], 0
    for folder, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d not in _SKIP_DIRS]
        looked += len(names)
        for name in names:
            if name.endswith(".py") and not name.startswith("."):
                full = os.path.join(folder, name)
                try:
                    found.append((os.path.getmtime(full), os.path.relpath(full, root).replace(os.sep, "/")))
                except OSError:
                    pass
        if looked > 20000:
            break
    found.sort(reverse=True)
    return [path for _, path in found[:MAX_FILES]]


def _read(full: str) -> str:
    if os.path.getsize(full) > SOURCE_BYTES:
        raise ValueError("That file is too big to step through.")
    with open(full, encoding="utf-8-sig", errors="replace") as handle:
        return _clean(handle.read())


def _record(body: dict, workspace: str) -> dict:
    inputs = body.get("inputs") or []
    if not isinstance(inputs, list):
        return {"ok": False, "error": "inputs must be a list."}
    try:
        max_steps = max(1, min(int(body.get("max_steps") or MAX_STEPS), 2 * MAX_STEPS))
    except (TypeError, ValueError):
        max_steps = MAX_STEPS
    path = body.get("path")
    if path:
        filename = _inside(workspace, path)
        source = _read(filename)
        rec = _Recording(inputs, max_steps, os.path.dirname(filename), "")
    else:
        source = str(body.get("code") or "")
        if not source.strip():
            return {"ok": False, "error": "There is no code to run."}
        if len(source) > SOURCE_BYTES:
            return {"ok": False, "error": "That code is too long to step through."}
        filename = os.path.basename(str(body.get("name") or "")) or "script.py"
        filename = f"<steps {filename}>"
        rec = _Recording(inputs, max_steps, os.path.realpath(workspace), filename)
        rec.file_index[filename] = 0
        rec.files.append({"name": filename[7:-1], "text": _clean(source)})
        rec.size += len(source)

    if not _BUSY.acquire(blocking=False):
        return {"ok": False, "error": "Another recording is still running. Try again in a moment."}
    try:
        result = _run(rec, source, filename, bool(path))
    finally:
        _BUSY.release()
    if not rec.files:                        # a syntax error: still show the code it is in
        rec.files.append({"name": os.path.basename(filename), "text": source})
    result.update(ok=True, files=rec.files, output="".join(rec.chunks), steps=list(rec.steps),
                  stopped=rec.stopped, prompt=rec.prompt)
    return result


def api(op: str, body: dict, workspace: str) -> dict:
    body = body if isinstance(body, dict) else {}
    try:
        if not workspace or not os.path.isdir(workspace):
            return {"ok": False, "error": "The workspace folder is missing."}
        if op == "files":
            return {"ok": True, "files": _files(workspace)}
        if op == "read":
            return {"ok": True, "text": _read(_inside(workspace, body.get("path") or ""))}
        if op == "record":
            return _record(body, workspace)
        return {"ok": False, "error": f"Step Through cannot do '{op}'."}
    except ValueError as error:
        return {"ok": False, "error": str(error)}
    except OSError as error:
        return {"ok": False, "error": f"Could not read it: {error.strerror or error}"}
    except Exception as error:  # noqa: BLE001 - the page shows it
        return {"ok": False, "error": f"Step Through failed: {type(error).__name__}: {error}"}
