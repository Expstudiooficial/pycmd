"""Test my program: examples of what a program should do, run with one tap.

The page (web/tools/tests.html) calls `tests` with an `op`: files, load, save, run, learn, functions, state, stop.

An example is {"name"?, "input": [lines typed], "output": [lines it should print]}, or for a function
{"name"?, "call": "add(2, 3)", "gives": "5", "input"?: [...]}. They are kept beside the program in
<name>.tests.json, which is never overwritten when it cannot be read.

Running a script inside the app is pycmd_steps' job and is used from there: its own thread, its own input and
output, a time limit, everything process-wide put back. A run goes in the background, so that Stop works
while the page waits: `run` and `learn` answer {job}, `state` says how far it is.

  run    {path, only?: index, wait?}       results [{index, status, ...}]
  learn  {path, input, call?, ignore_prompts?, wait?}   one result; its "output" (or "gives") is what to expect
  state  {job?, have?}                     {running, done, total, current, results: those from `have` on}
  status: pass, fail, error, needs_input, time, output, stopped (and, from learn, ok)
"""

from __future__ import annotations

import ast
import builtins
import concurrent.futures.thread as pool
import hashlib
import json
import linecache
import importlib
import math
import os
import re
import signal
import sys
import tempfile
import threading
import time
import traceback
import warnings

import pycmd_check as C
import pycmd_steps as S

TIME_LIMIT = 5.0             # one example
OUTPUT_CHARS = 100_000       # what one run may print
SHOWN_CHARS = 10_000         # how much of it goes to the page
TRACE_CHARS = 8_000
FILE_BYTES = 500_000
MAX_EXAMPLES = 50
MAX_INPUT = 500              # lines
MAX_LINES = 20_000           # characters of one example's input or expected output
SUFFIX = ".tests.json"

_LOCK = threading.Lock()     # the job table
_JOB = None                  # the run in progress, or the last one
_COUNT = 0


class _Problem(Exception):
    pass


def _clean(text: str) -> str:
    return S._clean(text)


def _show(text: str, limit: int = SHOWN_CHARS) -> str:
    return text if len(text) <= limit else text[:limit] + "\n…(the rest is not shown)"


# ---------------------------------------------------------------------------------------------- one run

class _Trial(S._Recording):
    """A recording that records nothing: it only feeds the input, keeps the output and ends the run in time."""

    def __init__(self, inputs, root, call):
        super().__init__(inputs, 1, root, "")
        self.deadline = time.monotonic() + TIME_LIMIT
        self.call = call                           # "" runs the program, else the expression to work out
        self.console, self.printed = [], []        # everything as a terminal shows it / without what input() adds
        self.size = 0
        self.exception = None
        self.trace_text = ""
        self.value = None
        self.has_value = False
        self.threads = []                          # (thread, its target, was it a daemon)
        self.thread_error = None
        self.wanted = ""                           # the prompt of the input() that got nothing

    def trace(self, frame, event, arg):
        try:
            if self.ours(frame.f_code.co_filename) is None:
                return None
            self.check()
        except RecursionError:
            pass
        return self.trace

    def _say(self, text: str, printed: bool) -> None:
        if self.closed or self.in_repr:
            return
        room = OUTPUT_CHARS - self.size
        kept = _clean(text[: max(0, room)])
        self.size += len(kept)
        self.console.append(kept)
        if printed:
            self.printed.append(kept)
        if len(text) > room:
            self.stop("output")
            raise S._Stop()

    def write(self, text: str) -> None:
        self._say(text, True)

    def ask(self, text: str) -> str:
        self._say(text, False)
        return self.readline(text)

    def readline(self, prompt: str = None) -> str:
        if not self.inputs:
            if prompt is None:
                prompt = "".join(self.console[-20:]).rsplit("\n", 1)[-1]
            self.wanted = S._cut(prompt, 300)
            self.stop("needs_input")
            raise S._Stop()
        line = str(self.inputs.pop(0))
        # the Enter that ends what is typed also ends the line on the screen
        for chunk in reversed(self.printed):
            if chunk:
                if not chunk.endswith("\n"):
                    self.printed.append("\n")
                break
        self._say(line + "\n", False)
        return line

    def read_all(self) -> str:
        text = "".join(str(line) + "\n" for line in self.inputs)
        self.inputs.clear()
        self._say(text, False)
        return text

    def code(self, source: str, filename: str):
        if not self.call:
            return super().code(source, filename)
        tree = compile(source, filename, "exec", ast.PyCF_ONLY_AST, dont_inherit=True)
        tree.body = _definitions(tree.body)
        return S._compile(tree, filename)

    def after(self, ns: dict) -> None:
        if self.call:
            self.value = eval(compile(self.call, "<your call>", "eval", dont_inherit=True), ns)  # noqa: S307
            self.has_value = True
        # like Python itself, wait for the threads that are not daemons
        for thread, target, _, daemon in self.threads:
            while not daemon and thread.is_alive() and getattr(target, "__module__", "") != pool.__name__:
                thread.join(0.02)
                self.check()

    def thread_crashed(self, exc: BaseException) -> None:
        self.thread_error = exc
        self.failed(exc)
        try:
            self.write("".join(traceback.format_exception_only(type(exc), exc)))
        except (S._Stop, Exception):  # noqa: BLE001
            pass

    def failed(self, exc: BaseException) -> None:
        self.exception = exc
        try:
            tb = exc.__traceback__
            while tb is not None and self.file_index.get(tb.tb_frame.f_code.co_filename) is None:
                tb = tb.tb_next
            if isinstance(exc, SyntaxError) or tb is None:
                lines = traceback.format_exception_only(type(exc), exc)
            else:
                lines = traceback.format_exception(type(exc), exc, tb)
            text = _clean("".join(lines))
            self.trace_text = text if len(text) <= TRACE_CHARS else "…\n" + text[-TRACE_CHARS:]
        except Exception:  # noqa: BLE001 - the one-line error is still there
            pass


def _definitions(body: list) -> list:
    """For a function check: imports, functions, classes and plain values. The rest of the program stays still."""
    own = {n.name for n in body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef))} | {"input"}
    kept = []
    for node in body:
        if isinstance(node, (ast.Import, ast.ImportFrom, ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            kept.append(node)
        elif isinstance(node, (ast.Assign, ast.AnnAssign)) and node.value is not None:
            if not any(isinstance(n, ast.Call) and isinstance(n.func, ast.Name) and n.func.id in own
                       for n in ast.walk(node.value)):
                kept.append(node)
    return kept


def _guards(trial: _Trial):
    """More process-wide things than pycmd_steps looks after. Returns the function that puts them all back."""
    saved_builtins = dict(builtins.__dict__)
    saved_env = dict(os.environ)
    saved = (sys.getrecursionlimit(), sys.excepthook, threading.excepthook, warnings.filters[:],
             threading.gettrace(), threading.getprofile(), sys.pycache_prefix)
    real_input, real_exit, real_quit = builtins.input, getattr(builtins, "exit", None), getattr(builtins, "quit", None)
    real_init, real_start, real_abort = threading.Thread.__init__, threading.Thread.start, os.abort
    patched = []

    def mine():
        return S._mine() is trial

    def patch(owner, name, make):
        real = getattr(owner, name, None)
        if real is not None:
            patched.append((owner, name, real))
            setattr(owner, name, make(real))

    def ask(prompt=""):
        return trial.ask(str(prompt)) if mine() else real_input(prompt)

    def leave(real):
        def stop(status=None):
            if mine():
                raise SystemExit(status)     # the real exit() also closes stdin
            if real:
                real(status)
        return stop

    def init(thread, *args, **kwargs):
        real_init(thread, *args, **kwargs)
        # the script's own thread is a daemon one, and threads inherit that: in a program run by itself they would not
        if mine() and kwargs.get("daemon") is None:
            parent = threading.current_thread()
            thread.daemon = any(t is parent and daemon for t, _, _, daemon in trial.threads)

    def start(thread):
        if not mine():
            return real_start(thread)
        entry = (thread, getattr(thread, "_target", None), getattr(thread, "_args", ()), thread.daemon)
        run = thread.run

        def run_and_forget():
            try:
                run()
            except (SystemExit, S._Stop):
                pass
            except BaseException as error:  # noqa: BLE001 - a crash in a thread is a crash of the program
                trial.thread_crashed(error)
            finally:
                trial.idents.discard(threading.get_ident())   # the app may get this number again

        thread.run = run_and_forget
        thread.daemon = True       # one that cannot be ended must not keep anything open
        trial.threads.append(entry)
        return real_start(thread)

    def abort():
        if mine():
            raise SystemExit(1)
        real_abort()

    builtins.input, builtins.exit, builtins.quit = ask, leave(real_exit), leave(real_quit)
    threading.Thread.__init__, threading.Thread.start, os.abort = init, start, abort
    # an alarm would end the whole app
    for name in ("alarm", "setitimer"):
        patch(signal, name, lambda real: lambda *a: 0 if mine() else real(*a))
    patch(os, "kill", lambda real: lambda pid, sig: abort() if mine() and pid == os.getpid() else real(pid, sig))

    def restore():
        for owner, name, real in patched:
            setattr(owner, name, real)
        threading.Thread.__init__, threading.Thread.start, os.abort = real_init, real_start, real_abort
        now = builtins.__dict__
        for name in [n for n in now if n not in saved_builtins]:
            del now[name]
        for name, value in saved_builtins.items():
            if now.get(name) is not value:
                now[name] = value
        if dict(os.environ) != saved_env:
            for name in [n for n in os.environ if n not in saved_env]:
                del os.environ[name]
            os.environ.update(saved_env)
        sys.setrecursionlimit(saved[0])
        sys.excepthook, threading.excepthook = saved[1], saved[2]
        warnings.filters[:] = saved[3]
        threading.settrace(saved[4])
        threading.setprofile(saved[5])
        sys.pycache_prefix = saved[6]

    return restore


def _end_threads(trial: _Trial) -> int:
    """Threads the script left running. Returns how many could not be ended."""
    end = time.monotonic() + 1.0
    alive = [t for t, _, _, _ in trial.threads if t.is_alive()]
    for _, target, args, _ in trial.threads:
        if getattr(target, "__module__", "") == pool.__name__:     # an idle pool worker waits for work for ever
            try:
                executor = args[0]()
                if executor is not None:
                    executor.shutdown(wait=False)
            except Exception:  # noqa: BLE001 - it is then ended like any other thread
                pass
    while alive and time.monotonic() < end:
        for thread in alive:
            thread.join(0.03)
            if thread.is_alive() and thread.ident:
                S._raise_in(thread.ident, S._Stop)
        alive = [t for t in alive if t.is_alive()]
    if alive:
        S._settle()
    return len(alive)


def _execute(source: str, full: str, inputs: list, call: str, job: dict) -> dict:
    """One run of the program. S._BUSY is held by the caller."""
    trial = _Trial(inputs, os.path.dirname(full), call)
    with _LOCK:
        job["trial"] = trial
        if job["cancel"]:
            trial.stop("stopped")
    linecache.checkcache()
    importlib.invalidate_caches()
    started = time.monotonic()
    restore = _guards(trial)
    try:
        result = S._run(trial, source, full, True)
        stuck = trial.worker.is_alive()
        status = trial.stopped
        if not status and (result["error"] or trial.thread_error is not None):
            status = "error"
        trial.stopped = trial.stopped or "over"     # for threads asleep in the patched sleep
        threads_left = _end_threads(trial) + (1 if stuck else 0)
    finally:
        restore()
    out = {"status": status or "ok", "ms": int((time.monotonic() - started) * 1000),
           "_printed": "".join(trial.printed), "_console": "".join(trial.console),
           "unread": len(trial.inputs) if not status else 0}
    if status == "error":
        error = result["error"] or f"{type(trial.thread_error).__name__}: {S._cut(str(trial.thread_error), 200)}"
        out.update(error=error, error_line=result["error_line"], traceback=trial.trace_text or error)
    if status == "needs_input":
        out["prompt"] = trial.wanted
    if status == "time":
        out["seconds"] = round(TIME_LIMIT, 1)
    if threads_left:
        out["threads_left"] = threads_left
    if trial.has_value:
        out["_value"], out["_ns"], out["_trial"] = trial.value, trial.ns, trial
    # nothing may keep the script's variables alive
    if not threads_left:
        S._REC = None
    trial.ns = trial.exception = trial.value = trial.thread_error = None
    job["trial"] = None
    return out


# ---------------------------------------------------------------------------------------------- comparing

def _lines(text: str) -> list:
    lines = [line.rstrip() for line in str(text).replace("\r\n", "\n").replace("\r", "\n").split("\n")]
    while lines and not lines[-1]:
        lines.pop()
    return lines


_NUMBER = re.compile(r"(?<![\w.])-?\d+(?:\.\d*)?(?![\w])")


def _numbers(text: str) -> str:
    def plain(match):
        word = match.group(0)
        if "." in word:
            word = word.rstrip("0").rstrip(".")
        return "0" if word == "-0" else word
    return _NUMBER.sub(plain, text)


def _close_numbers(expected: str, got: str) -> bool:
    """The same words, and numbers that agree as far as the expected one is written (3.33 and 3.3333333)."""
    a, b = _NUMBER.findall(expected), _NUMBER.findall(got)
    if not a or len(a) != len(b) or _NUMBER.sub("#", expected) != _NUMBER.sub("#", got):
        return False
    for x, y in zip(a, b):
        places = len(x.partition(".")[2])
        if len(x) > 30 or len(y) > 30 or abs(float(x) - float(y)) > 0.5 * 10 ** -places + 1e-12:
            return False
    return True


def _why(expected: str, got: str) -> str:
    squash = lambda s: "".join(s.split())          # noqa: E731
    if expected.casefold() == got.casefold():
        return "Only capital letters are different."
    if squash(expected) == squash(got):
        return "Only the spaces are different."
    if _numbers(expected) == _numbers(got):
        return "Only the way a number is written is different (like 8 and 8.0)."
    if _close_numbers(expected, got):
        return "Only the decimals of a number are different."
    if squash(expected).casefold() == squash(got).casefold():
        return "Only capital letters and spaces are different."
    return "This line is different."


def _compare(expected: list, got: str):
    """None when the same, else {line, expected, got, col, why}; a missing line is null."""
    want, have = _lines("\n".join(expected)), _lines(got)
    for i in range(max(len(want), len(have))):
        a = want[i] if i < len(want) else None
        b = have[i] if i < len(have) else None
        if a == b:
            continue
        if b is None:
            why = "Your program printed nothing." if not have else "Your program stopped printing too early."
        elif a is None:
            why = "Your program printed more than expected."
        else:
            why = _why(a, b)
        col = len(os.path.commonprefix([a or "", b or ""]))
        return {"line": i + 1, "expected": None if a is None else S._cut(a, 500),
                "got": None if b is None else S._cut(b, 500), "col": col, "why": why}
    return None


def _same(a, b, depth=0) -> bool:
    """Equal as values: 0.1 + 0.2 is 0.3, but True is not 1 and '5' is not 5."""
    if isinstance(a, bool) != isinstance(b, bool):
        return False
    if isinstance(a, float) or isinstance(b, float):
        if isinstance(a, (int, float)) and isinstance(b, (int, float)):
            return a == b or math.isclose(a, b, rel_tol=1e-9, abs_tol=1e-12) or (a != a and b != b)
    if depth < 20:
        if isinstance(a, (list, tuple)) and type(a) is type(b):
            return len(a) == len(b) and all(_same(x, y, depth + 1) for x, y in zip(a, b))
        if isinstance(a, dict) and isinstance(b, dict):
            return a.keys() == b.keys() and all(_same(a[k], b[k], depth + 1) for k in a)
    return bool(a == b)


def _written(value) -> str:
    try:
        return _clean(repr(value))[:SHOWN_CHARS]
    except BaseException:  # noqa: BLE001 - the user's own __repr__
        return f"<{type(value).__name__} object>"


def _judge_value(out: dict, example: dict) -> None:
    value, ns, trial = out.pop("_value"), out.pop("_ns"), out.pop("_trial")
    del ns, trial
    out["value"] = _written(value)
    text = example.get("gives", "")
    # an object of the user's own cannot be written as a value: compare what it looks like
    if type(value).__module__ == "__main__" and type(value).__repr__ is not object.__repr__ \
            and out["value"] == text.strip():
        out["status"] = "pass"
        return
    try:
        wanted = ast.literal_eval(text.strip())
    except (ValueError, SyntaxError, TypeError, MemoryError, RecursionError):
        out["status"] = "fail"
        out["why"] = ("I cannot read the expected result. Write it the way Python writes it: "
                      "5, 2.5, 'text' with quotes, [1, 2], True or None.")
        return
    try:
        same = _same(value, wanted)
    except BaseException:  # noqa: BLE001 - the user's own __eq__
        same = False
    if same:
        out["status"] = "pass"
        return
    out["status"] = "fail"
    if value is None:
        why = "The function gave nothing back (None). Does it print the answer instead of using return?"
    elif isinstance(value, str) and not isinstance(wanted, str):
        why = "It gave back text, not a number or another value."
    elif isinstance(wanted, str) and not isinstance(value, str):
        why = "It should give back text, and it gave something else."
    elif isinstance(value, str):
        why = _why(wanted, value).replace("This line is different.", "The text is different.")
    else:
        why = "It gave back a different value."
    out["why"] = why


# ---------------------------------------------------------------------------------------------- the files

def _program(workspace: str, path) -> str:
    full = C._inside(workspace, path)
    if not full.endswith((".py", ".pyw")):
        raise _Problem("Pick a Python file (.py).")
    return full


def _source(full: str) -> str:
    if os.path.getsize(full) > S.SOURCE_BYTES:
        raise _Problem("That program is too big to test here.")
    with open(full, "rb") as handle:
        data = handle.read()
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data.decode("utf-8-sig", "replace")


def _tests_path(workspace: str, full: str) -> str:
    beside = os.path.splitext(full)[0] + SUFFIX
    if os.path.lexists(beside):
        root = os.path.realpath(workspace)
        C._inside(root, os.path.relpath(beside, root))     # a link may not lead out, or to something hidden
        if os.path.islink(beside):
            raise _Problem(f"{os.path.basename(beside)} is a link to another file, so it is left alone.")
    return beside


def _typed(value, what: str) -> list:
    """Lines of text, from a list or one string."""
    if isinstance(value, str):
        value = value.replace("\r\n", "\n").split("\n") if value else []
    if not isinstance(value, list) or not all(isinstance(v, (str, int, float)) and not isinstance(v, bool)
                                              for v in value):
        raise _Problem(f"{what} must be a list of lines.")
    lines = [_clean(str(v)) for v in value]
    if len(lines) > MAX_INPUT and what == "input" or sum(map(len, lines)) + len(lines) > MAX_LINES:
        raise _Problem(f"The {what} of one example is too long.")
    return lines


def _example(item) -> dict:
    if not isinstance(item, dict):
        raise _Problem("Every example must be a {…} object.")
    out = dict(item)                              # what we do not know stays in the file
    out["input"] = _typed(item.get("input", []), "input")
    if "name" in item:
        out["name"] = _clean(str(item["name"]))[:100]
    if "call" in item:
        call, gives = item.get("call"), item.get("gives")
        if not isinstance(call, str) or not isinstance(gives, str) or max(len(call), len(gives)) > MAX_LINES:
            raise _Problem('A function example needs "call" and "gives", both as text.')
        out["call"], out["gives"] = _clean(call), _clean(gives)
        out.pop("output", None)
    else:
        if "output" not in item:
            raise _Problem('An example needs "output" (what the program should print).')
        out["output"] = _typed(item["output"], "output")
    return out


def _read_tests(workspace: str, full: str) -> dict:
    """{examples, ignore_prompts, extra, sha, damaged}"""
    path = _tests_path(workspace, full)
    found = {"examples": [], "ignore_prompts": True, "extra": {}, "sha": "", "damaged": ""}
    name = os.path.basename(path)
    if not os.path.exists(path):
        return found
    try:
        with open(path, "rb") as handle:
            data = handle.read(FILE_BYTES + 1)
        found["sha"] = hashlib.sha256(data).hexdigest()
        if len(data) > FILE_BYTES:
            raise _Problem("It is too big.")
        kept = json.loads(data.decode("utf-8-sig"))
        if not isinstance(kept, dict) or not isinstance(kept.get("examples"), list):
            raise _Problem('It has no "examples" list.')
        if len(kept["examples"]) > MAX_EXAMPLES:
            raise _Problem(f"It has more than {MAX_EXAMPLES} examples.")
        found["examples"] = [_example(e) for e in kept["examples"]]
        found["ignore_prompts"] = kept.get("ignore_prompts") is not False
        found["extra"] = {k: v for k, v in kept.items() if k not in ("examples", "ignore_prompts")}
    except (_Problem, ValueError, RecursionError, OSError) as error:
        where = f" (line {error.lineno})" if isinstance(error, json.JSONDecodeError) else ""
        why = str(error) if isinstance(error, _Problem) else "It is not written correctly" + where + "."
        found["examples"] = []
        found["damaged"] = f"{name} cannot be read. {why} It was left as it is: fix or rename it."
    return found


def _functions(source: str) -> list:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            tree = ast.parse(source)
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        return []
    found = []
    for node in tree.body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and not node.name.startswith("_"):
            args = node.args
            names = [a.arg for a in args.posonlyargs + args.args]
            found.append({"name": node.name, "args": names})
    return found[:100]


def _load(body: dict, workspace: str) -> dict:
    full = _program(workspace, body.get("path"))
    kept = _read_tests(workspace, full)
    kept.pop("extra")
    kept.update(ok=True, functions=_functions(_source(full)),
                tests_file=os.path.basename(os.path.splitext(full)[0] + SUFFIX))
    return kept


def _save(body: dict, workspace: str) -> dict:
    full = _program(workspace, body.get("path"))
    examples = body.get("examples")
    if not isinstance(examples, list):
        raise _Problem("examples must be a list.")
    if len(examples) > MAX_EXAMPLES:
        raise _Problem(f"That is the most one program can have: {MAX_EXAMPLES} examples.")
    examples = [_example(e) for e in examples]
    kept = _read_tests(workspace, full)
    if kept["damaged"]:
        raise _Problem(kept["damaged"])
    if "sha" in body and body["sha"] != kept["sha"]:
        return {"ok": False, "changed": True, "error": "The examples file changed meanwhile. It is loaded again."}
    ignore = body.get("ignore_prompts", kept["ignore_prompts"]) is not False
    text = json.dumps(dict(kept["extra"], ignore_prompts=ignore, examples=examples), indent=2, ensure_ascii=False)
    data = (text + "\n").encode("utf-8", "replace")
    if len(data) > FILE_BYTES:
        raise _Problem("The examples are too big to keep.")
    path = _tests_path(workspace, full)
    handle, temp = tempfile.mkstemp(prefix=".", suffix=".tmp", dir=os.path.dirname(path))
    try:
        with os.fdopen(handle, "wb") as out:
            out.write(data)
        os.chmod(temp, 0o644)
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.remove(temp)
    return {"ok": True, "sha": hashlib.sha256(data).hexdigest()}


# ---------------------------------------------------------------------------------------------- the runs

def _result(out: dict, example: dict, ignore: bool) -> None:
    """Turns a run into pass or fail against its example."""
    printed, console = out.pop("_printed"), out.pop("_console")
    got = printed if ignore else console
    if "_value" in out:
        value_ran = out["status"] == "ok"
        if value_ran:
            _judge_value(out, example)
        else:
            out.pop("_value"), out.pop("_ns"), out.pop("_trial")
    elif out["status"] == "ok":
        diff = _compare(example.get("output", []), got)
        out["status"] = "fail" if diff else "pass"
        if diff:
            out["diff"] = diff
    out["output"] = _show(got)


def _learned(out: dict, ignore: bool) -> None:
    printed, console = out.pop("_printed"), out.pop("_console")
    got = printed if ignore else console
    if "_value" in out:
        value = out.pop("_value")
        out.pop("_ns"), out.pop("_trial")
        if out["status"] == "ok":
            out["gives"] = _written(value)
            try:
                ast.literal_eval(out["gives"])
            except (ValueError, SyntaxError, TypeError, MemoryError, RecursionError):
                if type(value).__repr__ is object.__repr__:
                    out["status"] = "error"
                    out["error"] = out["traceback"] = ("It gives back an object that cannot be written down. "
                                                       "Ask for one of its values, or give the class a __repr__.")
    lines = _lines(got)
    if out["status"] == "ok" and sum(map(len, lines)) + len(lines) > MAX_LINES:
        out["status"] = "output"
    out["lines"] = lines if out["status"] == "ok" else []
    out["output"] = _show(got)


def _work(job: dict, source: str, full: str, todo: list, learn: bool, ignore: bool) -> None:
    try:
        for index, example in todo:
            if job["cancel"]:
                break
            job["current"] = index
            try:
                call = example.get("call", "").strip()
                out = _execute(source, full, example["input"], call, job)
                (_learned(out, ignore) if learn else _result(out, example, ignore))
            except Exception as error:  # noqa: BLE001 - one bad example must not lose the others
                out = {"status": "error", "error": f"It could not be run: {type(error).__name__}: {error}",
                       "output": ""}
                out["traceback"] = out["error"]
            out["index"] = index
            job["results"].append(out)
            job["done"] += 1
    finally:
        job["running"] = False
        S._BUSY.release()


def _call_of(text: str) -> None:
    try:
        tree = ast.parse(text.strip(), mode="eval")
    except (SyntaxError, ValueError, RecursionError, MemoryError):
        tree = None
    if tree is None or not isinstance(tree.body, ast.Call):
        raise _Problem("Write the call like add(2, 3).")


def _start(body: dict, workspace: str, learn: bool) -> dict:
    global _JOB, _COUNT
    full = _program(workspace, body.get("path"))
    source = _source(full)
    if learn:
        example = {"input": _typed(body.get("input", []), "input")}
        if body.get("call"):
            example["call"] = str(body["call"])
            _call_of(example["call"])
        todo, ignore = [(0, example)], body.get("ignore_prompts") is not False
    else:
        kept = _read_tests(workspace, full)
        if kept["damaged"]:
            raise _Problem(kept["damaged"])
        todo, ignore = list(enumerate(kept["examples"])), kept["ignore_prompts"]
        only = body.get("only")
        if only is not None:
            todo = [t for t in todo if t[0] == only]
        if not todo:
            raise _Problem("There is no example to run yet.")
    if not S._BUSY.acquire(blocking=False):
        return {"ok": False, "busy": True, "error": "A program is still running. Stop it or wait a moment."}
    try:
        with _LOCK:
            _COUNT += 1
            job = _JOB = {"id": _COUNT, "kind": "learn" if learn else "run", "path": str(body.get("path")),
                          "running": True, "cancel": False, "done": 0, "total": len(todo), "current": todo[0][0],
                          "results": [], "trial": None}
        thread = threading.Thread(target=_work, args=(job, source, full, todo, learn, ignore),
                                  name="pycmd-tests-run", daemon=True)
        thread.start()
    except BaseException:
        S._BUSY.release()
        raise
    if body.get("wait"):
        thread.join()
        return _state({"job": job["id"]})
    return {"ok": True, "job": job["id"], "total": job["total"]}


def _state(body: dict) -> dict:
    job = _JOB
    if job is None or body.get("job") not in (None, job["id"]):
        return {"ok": True, "job": 0, "running": False, "done": 0, "total": 0, "results": []}
    running = job["running"]                      # read first: then the results are complete when it says done
    have = body.get("have")
    have = have if isinstance(have, int) and have > 0 else 0
    return {"ok": True, "job": job["id"], "kind": job["kind"], "path": job["path"], "running": running,
            "done": job["done"], "total": job["total"], "current": job["current"],
            "results": job["results"][have:]}


def _stop() -> dict:
    with _LOCK:
        job = _JOB
        if job is not None and job["running"]:
            job["cancel"] = True
            if job["trial"] is not None:
                job["trial"].stop("stopped")
    return {"ok": True}


def api(op: str, body: dict, workspace: str) -> dict:
    """What the Test my program page asks for. Never raises."""
    body = body if isinstance(body, dict) else {}
    try:
        if op == "state":
            return _state(body)
        if op == "stop":
            return _stop()
        if not workspace or not os.path.isdir(workspace):
            return {"ok": False, "error": "The workspace folder is missing."}
        if op == "files":
            return {"ok": True, "files": C._files(workspace)}
        if op == "load":
            return _load(body, workspace)
        if op == "functions":
            return {"ok": True, "functions": _functions(_source(_program(workspace, body.get("path"))))}
        if op == "save":
            return _save(body, workspace)
        if op == "run":
            return _start(body, workspace, False)
        if op == "learn":
            return _start(body, workspace, True)
        return {"ok": False, "error": f"Test my program cannot do '{op}'."}
    except (C._Problem, _Problem) as error:
        return {"ok": False, "error": str(error)}
    except OSError as error:
        return {"ok": False, "error": f"Could not reach the file: {error.strerror or error}"}
    except Exception as error:  # noqa: BLE001 - the page shows it
        return {"ok": False, "error": f"Testing failed: {type(error).__name__}: {error}"}
