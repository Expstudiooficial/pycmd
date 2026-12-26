"""Explain this error: read a Python traceback and say in plain words what happened and what to do.

The page (web/tools/explain.html) calls `explain` with an `op`: explain {text, path?, code?}. It works offline;
nothing is run or imported. The text is whatever a console showed, so it is treated as untrusted: it is only
ever read, and a file is only opened when it is a normal file inside the workspace.

The answer is {ok, found, type, message, title, what, try: [..], where, steps, notes, calm, fix?, sha?}:
  where  {file, path, line, text, inside, func}: the deepest line in the user's own code. `path` (inside the
         workspace, for "open" and "fix") is empty when the file is not one the app may read.
  steps  the calls that led there, outermost first; library frames are folded into {library: name, count}.
  fix    the same shape as pycmd_check's fix, applied by pycmd_check's own `fix` op with {path, edits, sha}.
"""

from __future__ import annotations

import ast
import builtins
import difflib
import hashlib
import os
import re
import sys
import warnings

import pycmd_check as C

MAX_TEXT = 1_000_000      # only the end of a longer text is read: the error is there
MAX_LINE = 2000
MAX_STEPS = 30

_STDLIB = set(getattr(sys, "stdlib_module_names", ()))
_BUILTIN_NAMES = set(dir(builtins))

PIP_NAMES = {
    "cv2": "opencv-python", "PIL": "pillow", "yaml": "pyyaml", "bs4": "beautifulsoup4",
    "sklearn": "scikit-learn", "skimage": "scikit-image", "dateutil": "python-dateutil", "serial": "pyserial",
    "OpenGL": "PyOpenGL", "Crypto": "pycryptodome", "attr": "attrs", "git": "GitPython", "jwt": "PyJWT",
    "dotenv": "python-dotenv", "telegram": "python-telegram-bot", "discord": "discord.py", "docx": "python-docx",
    "pptx": "python-pptx", "fitz": "PyMuPDF", "magic": "python-magic", "win32api": "pywin32",
    "win32con": "pywin32", "win32gui": "pywin32", "websocket": "websocket-client", "zmq": "pyzmq",
    "usb": "pyusb", "speech_recognition": "SpeechRecognition", "googleapiclient": "google-api-python-client",
    "nacl": "PyNaCl", "OpenSSL": "pyOpenSSL", "socks": "PySocks", "slugify": "python-slugify",
    "multipart": "python-multipart", "Levenshtein": "python-Levenshtein", "mpl_toolkits": "matplotlib",
}
_WINDOWS_ONLY = {"msvcrt", "winreg", "winsound", "_winapi"}
_UNIX_ONLY = {"fcntl", "termios", "tty", "pty", "pwd", "grp", "resource", "syslog", "curses", "_curses", "readline"}

# ------------------------------------------------------------------------------------------ reading the text

_ANSI = re.compile(r"\x1b\][^\x07\x1b]{0,400}(?:\x07|\x1b\\)|\x1b\[[0-?]{0,30}[ -/]{0,5}[@-~]|\x1b[@-_]?")
_CONTROL = re.compile(r"[\x00-\x08\x0b-\x1f\x7f\u200e\u200f\u202a-\u202e\u2066-\u2069]")
_LOGCAT = re.compile(r"^(?:\d\d-\d\d \d\d:\d\d:\d\d\.\d+ +\d+ +\d+ [VDIWEF] [^:]{1,60}: ?|[VDIWEF]/[\w.]{1,60}\( *\d+\): ?)")
_GUTTER = re.compile(r"^ *(?:[|+] ?)")
_RULE = re.compile(r"^ *\+-[+-]")
_HEADER = re.compile(r"(?:Exception Group )?Traceback \(most recent call last\):\s*$")
_FRAME = re.compile(r'^\s*File "(.{1,1000}?)", line (\d{1,9})(?:, in (.{1,200}))?\s*$')
_EXC = re.compile(r"^((?:(?:[A-Za-z_]\w*|<locals>)\.){0,12}[A-Za-z_]\w*)(?::(?: (.*))?)?$")
_REPEAT = re.compile(r"^\s*\[Previous line repeated (\d{1,9}) more times?\]")
_CHAIN = {"During handling of the above exception, another exception occurred:": "during",
          "The above exception was the direct cause of the following exception:": "cause"}
_PROMPT = re.compile(r"^(?:>>> |\.\.\. |\$ |PS [A-Z]:\\|[A-Z]:\\[^>]{0,200}>|~[^$#]{0,200}[$#] )")
_LOOKS_ERROR = re.compile(r"(?:Error|Exception|Warning|Interrupt|Exit|Iteration|Group|Timeout|timeout|gaierror|herror)$")


class _Block:
    def __init__(self):
        self.frames, self.type, self.msg, self.notes = [], "", "", []
        self.header = self.group = False
        self.link = ""          # how it follows the block before it: during, cause
        self.sub = False        # one of the errors inside an exception group


def _clean(text: str) -> list:
    if len(text) > MAX_TEXT:
        at = text.rfind("Traceback (most recent")
        start = max(0, len(text) - MAX_TEXT) if at < 0 or at > len(text) - MAX_TEXT else max(0, at - 200_000)
        text = text[start:start + MAX_TEXT]
    text = _ANSI.sub("", text.replace("\r\n", "\n"))
    out = []
    for line in text.split("\n"):
        line = line.rsplit("\r", 1)[-1] if "\r" in line.rstrip("\r") else line.rstrip("\r")
        line = _CONTROL.sub("", line[:MAX_LINE]).rstrip()
        if line[:1].isdigit() or line[1:2] == "/":
            line = _LOGCAT.sub("", line)
        out.append(line)
    return out


def _known(name: str) -> bool:
    """Would a line starting with this name be an error even without a traceback above it?"""
    short = name.rsplit(".", 1)[-1]
    if isinstance(getattr(builtins, short, None), type) and issubclass(getattr(builtins, short), BaseException):
        return True
    return "." in name and bool(_LOOKS_ERROR.search(short))


def _parse(lines: list) -> list:
    """Every traceback (or lone error line) in the text, in order."""
    blocks, block, link = [], None, ""
    group = False
    i, total = 0, len(lines)

    def finish():
        nonlocal block
        if block and (block.frames or block.type):
            blocks.append(block)
        block = None

    while i < total:
        line = lines[i]
        i += 1
        sub = False
        if group:
            if _RULE.match(line):
                finish()
                continue
            stripped = _GUTTER.sub("", line, 1)
            if stripped != line or not line.strip():
                line, sub = stripped, True
            else:
                finish()
                group = False
        if "Exception Group Traceback" in line:
            finish()
            group = True
            line = _GUTTER.sub("", line, 1)
        if line.strip() in _CHAIN:
            finish()
            link = _CHAIN[line.strip()]
            continue
        header = _HEADER.search(line)
        if header:
            finish()
            block = _Block()
            block.header, block.link, link = True, link, ""
            block.group = "Exception Group" in line
            block.sub = group and sub and not block.group
            continue
        frame = _FRAME.match(line)
        if frame:
            if block is None or block.type:
                finish()
                block = _Block()
                block.link, link = link, ""
                block.sub = group and sub
            block.frames.append({"file": frame.group(1), "line": int(frame.group(2)),
                                 "func": frame.group(3) or "", "text": "", "caret": 0, "times": 1})
            if len(block.frames) > 4000:
                del block.frames[1000:2000]
            continue
        if block and not block.type:
            repeat = _REPEAT.match(line)
            if repeat and block.frames:
                block.frames[-1]["times"] += int(repeat.group(1))
                continue
            if line.startswith(" ") and block.frames:      # the source line and the ^^^ under it
                last = block.frames[-1]
                if set(line.strip()) <= set("^~ "):
                    if "^" in line and not last["caret"]:
                        last["caret"] = line.index("^") - last.get("indent", 4) + 1
                elif not last["text"]:
                    last["text"] = line.strip()[:400]
                    last["indent"] = len(line) - len(line.lstrip())
                continue
            if not line or _PROMPT.match(line):
                continue
        match = _EXC.match(line)
        if match and block and not block.type and (block.frames or block.header):
            block.type, block.msg = match.group(1), match.group(2) or ""
        elif match and (block is None or block.type) and _known(match.group(1)) \
                and not (i < total and lines[i].startswith("    at ")):
            finish()
            block = _Block()
            block.link, link = link, ""
            block.sub = group and sub
            block.type, block.msg = match.group(1), match.group(2) or ""
        else:
            continue
        # the message may go on over more lines, and 3.11+ adds notes under it
        more = 0
        while i < total and more < 12:
            nxt = lines[i]
            if group:
                if _RULE.match(nxt):
                    break
                nxt = _GUTTER.sub("", nxt, 1)
            if not nxt or nxt.strip() in _CHAIN or _HEADER.search(nxt) or _FRAME.match(nxt) or _PROMPT.match(nxt) \
                    or (_EXC.match(nxt) and _known(_EXC.match(nxt).group(1))):
                break
            block.notes.append(nxt[:300])
            i += 1
            more += 1
    finish()
    return blocks


def _chains(blocks: list) -> list:
    """Blocks that belong together: [first error, the one raised while handling it, ...]."""
    out = []
    for block in blocks:
        if block.sub and out and (out[-1][-1].group or out[-1][-1].sub):
            out[-1].append(block)
        elif block.link and out:
            out[-1].append(block)
        else:
            out.append([block])
    return out


def _short(name: str) -> str:
    return name.rsplit(".", 1)[-1]


# ------------------------------------------------------------------------------------------ whose file is it

_LIBRARY = re.compile(
    r"(?:^|/)(?:site-packages|dist-packages)/|^<frozen |(?:^|/)lib/python[23](?:\.\d+)?/|\.imy/|/chaquopy/"
    r"|^(?:stdlib|requirements)/|/python(?:\d[\d.]*)?/lib/|/python\d{2,3}[^/]*/lib/"
    r"|(?:^|/)pycmd_(?:runtime|shell|agent|steps|servers|term)\.py$", re.I)


class _Files:
    """Turns the file names in a traceback into files in the workspace, and reads only those."""

    def __init__(self, workspace: str, path: str, code: str):
        self.root = os.path.realpath(workspace) if workspace else ""
        self.path = str(path or "").replace("\\", "/")
        self.code = code
        self._index = None
        self._cache, self._found = {}, {}
        given = self.allowed(self.path) if self.path else ""
        self.script = given
        self.folder = os.path.dirname(given) if given else ""

    def allowed(self, rel: str) -> str:
        """The workspace path of a normal file the app may read, or ""."""
        if not self.root or not rel or "\0" in rel or len(rel) > 800:
            return ""
        try:
            full = os.path.normpath(os.path.join(self.root, rel))
            if not full.startswith(os.path.join(self.root, "")):
                full = os.path.realpath(full)
            asked = os.path.relpath(full, self.root)
            real = C._inside(self.root, asked)
            return os.path.relpath(real, self.root).replace(os.sep, "/")
        except (C._Problem, OSError, ValueError):
            return ""

    def index(self) -> dict:
        if self._index is None:
            self._index, looked = {}, 0
            for folder, dirs, names in os.walk(self.root) if self.root else ():
                dirs[:] = [d for d in dirs if not d.startswith(".") and d not in C._SKIP_DIRS]
                for name in names:
                    if name.endswith((".py", ".pyw")) and not name.startswith("."):
                        rel = os.path.relpath(os.path.join(folder, name), self.root).replace(os.sep, "/")
                        self._index.setdefault(name, []).append(rel)
                looked += len(names)
                if looked > 20000:
                    break
        return self._index

    def read(self, rel: str) -> list:
        """The lines of a file that `allowed` returned, or []."""
        if rel not in self._cache:
            data, lines = b"", []
            try:
                data = C._bytes(C._inside(self.root, rel))
                lines = re.split("\r\n|\r|\n", data.decode("utf-8-sig", "replace"))
            except (C._Problem, OSError):
                pass
            self._cache[rel] = (data, lines)
        return self._cache[rel][1]

    def data(self, rel: str) -> bytes:
        self.read(rel)
        return self._cache[rel][0]

    def find(self, name: str, line: int, text: str) -> str:
        name = name.replace("\\", "/")
        if name.startswith("<"):
            return ""
        absolute = name.startswith("/") or re.match(r"[A-Za-z]:/", name)
        if absolute:
            return self.allowed(name)
        if self.script and os.path.basename(self.script) == name:
            return self.script
        for base in (self.folder, ""):
            hit = self.allowed(os.path.join(base, name) if base else name)
            if hit:
                return hit
        found = self.index().get(os.path.basename(name), []) if "/" not in name else []
        if len(found) > 1 and text:
            found = [f for f in found if 0 < line <= len(self.read(f)) and self.read(f)[line - 1].strip() == text]
        if len(found) == 1:
            return self.allowed(found[0])
        return self.allowed(name)

    def frame(self, frame: dict) -> None:
        """Adds mine, path, inside, stale and the source line to a frame."""
        name = frame["file"].replace("\\", "/")
        library = bool(_LIBRARY.search(name))
        key = (name, frame["line"], frame["text"])
        if not library and key not in self._found:      # thousands of frames are mostly the same ones
            self._found[key] = self.find(*key)
        rel = "" if library else self._found[key]
        if rel and _LIBRARY.search(rel):
            library, rel = True, ""
        frame["mine"] = not library
        frame["path"], frame["inside"], frame["stale"] = rel, bool(rel), False
        source = self.read(rel) if rel else []
        if not rel and self.code and (name.startswith("<") or os.path.basename(name) in ("script.py", "main.py")):
            source = self.code.replace("\r\n", "\n").split("\n")
        if source:
            now = source[frame["line"] - 1].strip()[:400] if 0 < frame["line"] <= len(source) else None
            if frame["text"] and now != frame["text"]:
                # a long statement is printed joined up or cut: only a really different line counts
                if now is None or not (frame["text"].startswith(now) or now.startswith(frame["text"])):
                    frame["stale"] = True
            elif now is not None:
                frame["text"] = frame["text"] or now
        frame["show"] = rel or (os.path.basename(name) if library else frame["file"][-200:])


def _library_name(path: str) -> str:
    path = path.replace("\\", "/")
    if path.startswith("<frozen"):
        return "Python's importer"
    m = re.search(r"(?:site-packages|dist-packages|requirements[^/]*)/([^/]+)", path)
    if m:
        return m.group(1).replace(".py", "")
    if re.search(r"(?:^|/)pycmd_", path):
        return "PyCmd"
    m = re.search(r"(?:lib/python[\d.]*/|\.imy/|^stdlib/|/lib/(?!python))([^/]+)", path, re.I)
    return m.group(1).replace(".py", "") if m else os.path.basename(path).replace(".py", "")


def _steps(frames: list) -> list:
    out = []
    for f in frames:
        if not f["mine"]:
            name = _library_name(f["file"])
            if out and "library" in out[-1]:
                out[-1]["count"] += f["times"]
                if name not in out[-1]["names"]:
                    out[-1]["names"].append(name)
                continue
            out.append({"library": name, "names": [name], "count": f["times"]})
            continue
        last = out[-1] if out else None
        if last and "library" not in last and (last["file"], last["line"], last["func"]) == (f["show"], f["line"], f["func"]):
            last["times"] += f["times"]
            continue
        out.append({"file": f["show"], "path": f["path"], "line": f["line"], "func": f["func"],
                    "text": f["text"], "inside": f["inside"], "times": f["times"]})
    for step in out:
        if "library" in step:
            step["library"] = ", ".join(step.pop("names")[:4])
    if len(out) > MAX_STEPS:
        head, tail = 8, MAX_STEPS - 9
        out = out[:head] + [{"skipped": len(out) - head - tail}] + out[-tail:]
    return out


# ------------------------------------------------------------------------------------------ explaining

class _Ctx:
    def __init__(self, files, block, frame):
        self.files, self.block, self.frame = files, block, frame
        self.type = block.type
        self.short = _short(block.type)
        msg = block.msg
        self.hint = self.forgot = self.rename = ""
        m = re.search(r"\.? Did you mean:? ['\"]?([\w.]+)['\"]?\??$", msg)
        if m:
            self.hint, msg = m.group(1), msg[:m.start()]
        m = re.search(r"\.? (?:Or did you|Did you) forget to import '([\w.]+)'\??$", msg)
        if m:
            self.forgot, msg = m.group(1), msg[:m.start()]
        m = re.search(r" \(consider renaming '(.{1,500}?)' (?:since|if) .*\)$", msg)
        if m:
            self.rename, msg = m.group(1), msg[:m.start()]
        self.msg = msg.strip()[:500]
        self.line = frame["line"] if frame else 0
        self.text = frame["text"] if frame else ""
        self.path = frame["path"] if frame else ""
        self.stale = bool(frame and frame["stale"])
        self.source = files.read(self.path) if self.path else (
            files.code.replace("\r\n", "\n").split("\n") if files.code else [])
        self._tree = False

    @property
    def tree(self):
        if self._tree is False:
            self._tree = None
            if self.source:
                try:
                    with warnings.catch_warnings():
                        warnings.simplefilter("ignore")
                        self._tree = ast.parse("\n".join(self.source))
                except (SyntaxError, ValueError, RecursionError, MemoryError):
                    pass
        return self._tree

    def nodes(self, kind):
        return [n for n in ast.walk(self.tree) if isinstance(n, kind)] if self.tree else []

    def here(self, kind):
        """Nodes of this kind that touch the failing line (of an unchanged file)."""
        if self.stale:
            return []
        return [n for n in self.nodes(kind) if n.lineno <= self.line <= (n.end_lineno or n.lineno)]

    def assigned(self, name):
        """The last value given to name before the failing line, as (node, line)."""
        best = None
        for node in self.nodes(ast.Assign):
            if node.lineno <= self.line and any(isinstance(t, ast.Name) and t.id == name for t in node.targets):
                if not best or node.lineno >= best[1]:
                    best = (node.value, node.lineno)
        return best

    def defines(self, name):
        return [n for n in (self.nodes(ast.FunctionDef) + self.nodes(ast.AsyncFunctionDef) + self.nodes(ast.ClassDef))
                if n.name == name]


def _say(title, what, *advice):
    return {"title": title, "what": what, "try": [a for a in advice if a][:3]}


def _q(value, limit=60):
    value = str(value)
    return value if len(value) <= limit else value[:limit - 1] + "…"


def _plural(n, word):
    return f"{n} {word}" + ("" if str(n) == "1" else "s")


_KINDS = {"str": "a text (str)", "int": "a whole number (int)", "float": "a decimal number (float)",
          "list": "a list", "dict": "a dictionary (dict)", "tuple": "a tuple", "set": "a set",
          "NoneType": "None (nothing)", "bool": "True or False (bool)", "function": "a function",
          "builtin_function_or_method": "a built-in function", "method": "a method", "module": "a module",
          "type": "a class", "range": "a range", "bytes": "bytes", "generator": "a generator"}


def _kind(name):
    return _KINDS.get(name, f"a {name}")


_NONE_WHY = ("None usually means a function did not return anything: it has no return line, or it changes "
             "something in place (like list.sort() or list.append()).")


def _origin(c, name):
    """A sentence on where a variable's value came from, when the file shows it."""
    got = c.assigned(name)
    if not got:
        return ""
    value, line = got
    if isinstance(value, ast.Call):
        f = value.func
        if isinstance(f, ast.Attribute) and f.attr in ("sort", "reverse", "append", "extend", "shuffle", "add",
                                                       "update", "insert", "remove", "clear"):
            return f"Line {line} sets {name} to the result of .{f.attr}(), and .{f.attr}() gives back None."
        if isinstance(f, ast.Name):
            made = [d for d in c.defines(f.id) if not isinstance(d, ast.ClassDef)]
            if made and not any(isinstance(n, ast.Return) and n.value is not None for n in ast.walk(made[0])):
                return (f"Line {line} sets {name} to the result of {f.id}(), "
                        f"and your function {f.id} never returns a value.")
            if f.id == "print":
                return f"Line {line} sets {name} to the result of print(), which is always None."
            if f.id == "input":
                return f"Line {line} gets {name} from input(), which always gives text."
        return f"{name} got its value on line {line}."
    if isinstance(value, ast.Constant):
        return f"Line {line} sets {name} to {_q(repr(value.value))}."
    return f"{name} got its value on line {line}."


# ---- names

def _name_error(c):
    m = re.search(r"name '([^']+)' is not defined", c.msg)
    free = re.search(r"free variable '([^']+)'", c.msg)
    if free:
        x = free.group(1)
        return _say(f"'{x}' is used before it has a value.",
                    f"A function inside another function reads '{x}', but the outer function has not given it a "
                    "value yet.", f"Give {x} a value before the inner function is called.")
    if not m:
        return _say("Python does not know a name in this line.", c.msg,
                    "Check the spelling and that it is made before this line.")
    x = m.group(1)
    title = f"Python does not know the name '{x}'."
    what = f"This line uses '{x}', but nothing called '{x}' exists at this point."
    swaps = {"true": "True", "false": "False", "none": "None", "null": "None", "TRUE": "True", "FALSE": "False"}
    if x in swaps:
        return _say(title, f"Python writes it {swaps[x]}, with a capital letter.", f"Change {x} to {swaps[x]}.")
    if c.forgot or (x in _STDLIB and not c.hint):
        mod = c.forgot or x
        return _say(f"'{x}' was not imported.", f"'{x}' is used but the file never imports it.",
                    f"Add the line  import {mod}  at the top of the file.")
    later = [n.lineno for n in c.nodes(ast.Name) if n.id == x and isinstance(n.ctx, ast.Store)]
    later += [d.lineno for d in c.defines(x)]
    inside = [f.name for f in c.nodes(ast.FunctionDef) for n in ast.walk(f)
              if isinstance(n, ast.Name) and n.id == x and isinstance(n.ctx, ast.Store)]
    where = ""
    if inside and c.frame and c.frame["func"] != inside[0]:
        where = f"'{x}' is made inside the function {inside[0]}(), so it only exists in there."
    elif later and min(later) > c.line and c.frame and c.frame["func"] in ("<module>", ""):
        where = f"'{x}' is only made further down, on line {min(later)}. Python reads from top to bottom."
    if where:
        advice = f"Return {x} from the function and use what it gives back." if "inside" in where else \
            f"Move the line that makes {x} above line {c.line}."
        return _say(title, what + " " + where, advice)
    if c.hint:
        return _say(title, what + f" '{c.hint}' looks like what you meant.",
                    f"Change {x} to {c.hint}.", "If it is something else, create it before this line.")
    return _say(title, what, f"Check the spelling of {x}.",
                f"Give it a value first, for example  {x} = ...",
                f'If you meant the word {x} as text, put quotes round it: "{x}".')


def _unbound(c):
    m = re.search(r"(?:local )?variable '([^']+)'", c.msg)
    x = m.group(1) if m else "a variable"
    func = c.frame["func"] if c.frame and c.frame["func"] not in ("", "<module>") else "this function"
    return _say(f"'{x}' has no value yet inside {func}{'()' if func != 'this function' else ''}.",
                f"Because {func} gives '{x}' a new value somewhere, Python treats '{x}' as its own local variable "
                "for the whole function. This line reads it before that has happened.",
                f"Pass {x} in as an argument and return the new value.",
                f"Or write  global {x}  as the first line of the function, if you mean the one outside.",
                f"Or give {x} a value inside the function before this line.")


# ---- types

def _type_error(c):
    msg = c.msg
    m = re.match(r"([\w.<>]+)\(\) takes (?:(\d+)|from (\d+) to (\d+)) positional arguments? but (\d+) (?:were|was) given", msg)
    if m:
        f, n, low, high, got = m.groups()
        takes = n or f"{low} to {high}"
        name = f.split(".")[-1]
        extra = ""
        if "." in f and n and int(got) == int(n) + 1:
            extra = f"Methods get the object itself first. Add self:  def {name}(self, ...):"
        return _say(f"{name}() got too many values.",
                    f"{f}() takes {_plural(takes, 'value') if n else takes + ' values'}, but this call gave it {got}.",
                    extra, f"Remove the extra value from the call, or add a parameter to def {name}(...).")
    m = re.match(r"([\w.<>]+)\(\) missing (\d+) required (?:positional|keyword-only) arguments?: (.*)", msg)
    if m:
        f, n, names = m.groups()
        name = f.split(".")[-1]
        extra = ""
        if "'self'" in names:
            extra = f"You called it on the class. Make an object first:  thing = {f.split('.')[0]}()  then  thing.{name}()"
        return _say(f"{name}() was not given everything it needs.",
                    f"{f}() is missing {_plural(n, 'value')}: {names}.",
                    extra or f"Add {names} between the brackets of the call.",
                    f"Or give it a default in def {name}(...), like  x=0.")
    m = re.match(r"([\w.<>]+)\(\) takes no (?:keyword )?arguments?(?: \((\d+) given\))?", msg)
    if m:
        f = m.group(1)
        wrong = [d for d in c.defines(f) if isinstance(d, ast.ClassDef)
                 and any(isinstance(s, ast.FunctionDef) and s.name in ("_init_", "__int__", "init", "__init", "_int_")
                         for s in d.body)]
        if wrong:
            return _say(f"{f}() does not accept values because __init__ is misspelled.",
                        f"The class {f} needs a method called exactly __init__, with two underscores on each side.",
                        "Rename that method to __init__.")
        return _say(f"{f}() does not take any values.", f"This call gave {f}() values, but it accepts none.",
                    f"Remove what is between the brackets, or add parameters (and __init__ for a class {f}).")
    m = re.match(r"([\w.<>]+)\(\) got an unexpected keyword argument '(\w+)'", msg)
    if m:
        f, kw = m.groups()
        return _say(f"{f}() has no option called '{kw}'.", f"The call uses {kw}=..., but {f}() does not know {kw}.",
                    f"Change {kw} to {c.hint}." if c.hint else "Check the spelling against the def line.",
                    f"Or remove {kw}= from the call.")
    m = re.match(r"([\w.<>]+)\(\) got multiple values for (?:keyword )?argument '(\w+)'", msg)
    if m:
        f, kw = m.groups()
        return _say(f"{f}() got '{kw}' twice.", f"'{kw}' was given by position and again as {kw}=.",
                    f"Give {kw} only once.", "In a method, check that self is the first parameter.")
    m = re.match(r'can only concatenate (\w+) \(not "(\w+)"\) to (\w+)', msg)
    mixed = re.match(r"unsupported operand type\(s\) for ([^:]+): '(\w+)' and '(\w+)'", msg)
    if m or mixed:
        op, a, b = ("+", m.group(1), m.group(2)) if m else mixed.groups()
        title = f"You cannot use {op.strip()} on {_kind(a)} and {_kind(b)}."
        what = f"The left side is {_kind(a)} and the right side is {_kind(b)}. Python will not guess how to mix them."
        if "NoneType" in (a, b):
            return _say(title, what + " " + _NONE_WHY, "Find which value is None, and print it just before this line.",
                        "Make sure the function that made it ends with  return something.")
        if "str" in (a, b):
            join = 'To join them as text, put str(...) around the number, or use an f-string: f"Score: {score}".' \
                if op.strip() in ("+", "+=") else ""
            maths = "To do maths, turn the text into a number with int(...) or float(...). input() always gives text."
            # the side that starts the sum usually says what was meant
            return _say("You mixed text and a number.", what, *((join, maths) if a == "str" else (maths, join)))
        return _say(title, what, "Convert one of them so both are the same kind.")
    m = re.match(r"'(\S+)' not supported between instances of '(\w+)' and '(\w+)'", msg)
    if m:
        op, a, b = m.groups()
        advice = "Turn the text into a number first: int(...) or float(...). input() always gives text." \
            if "str" in (a, b) else "Make both sides the same kind of value before comparing."
        if "NoneType" in (a, b):
            advice = "One side is None. Check that the function that made it returns a value."
        return _say(f"You cannot compare {_kind(a)} with {_kind(b)} using {op}.",
                    f"The line compares {_kind(a)} with {_kind(b)}.", advice)
    m = re.match(r"'(\w+)' object is not callable", msg)
    if m:
        kind = m.group(1)
        for call in c.here(ast.Call):
            f = call.func
            if isinstance(f, ast.Name) and c.assigned(f.id) and not c.defines(f.id):
                x, line = f.id, c.assigned(f.id)[1]
                if x in _BUILTIN_NAMES:
                    return _say(f"'{x}' is now your variable, so {x}() no longer works.",
                                f"Line {line} gave the name {x} to your own value, which hides Python's {x}().",
                                f"Rename that variable, for example to my_{x}.")
                return _say(f"{x} is {_kind(kind)}, not a function.",
                            f"The line writes {x}(...), but line {line} made {x} {_kind(kind)}.",
                            f"Use {x} without brackets, or [ ] to take an item out of it.",
                            "Or give the variable and the function different names.")
        return _say(f"You put brackets after {_kind(kind)}, as if it were a function.",
                    f"Only functions can be called with ( ). Here the thing before ( is {_kind(kind)}.",
                    "If you gave a variable the same name as a function (like sum, list, str or max), rename it.",
                    "To get an item out of a list use [ ], not ( ).")
    m = re.match(r"'(\w+)' object is not (iterable|subscriptable)", msg) or \
        re.match(r"argument of type '(\w+)' is not (iterable)", msg) or \
        re.match(r"cannot unpack non-(iterable) (\w+) object", msg)
    if m:
        kind, verb = (m.group(2), m.group(1)) if msg.startswith("cannot unpack") else m.groups()
        doing = "loop over" if verb == "iterable" else "take an item with [ ] from"
        if kind == "NoneType":
            origin = ""
            names = [n.id for k in (ast.For, ast.Subscript) for node in c.here(k)
                     for n in [node.iter if k is ast.For else node.value] if isinstance(n, ast.Name)]
            if names:
                origin = _origin(c, names[0])
            return _say("Something is None where Python expected a list or other collection.",
                        f"The line tries to {doing} None. " + (origin or _NONE_WHY),
                        "Make sure the function that gives this value ends with  return the_result.",
                        "Don't write  x = x.sort()  — write just  x.sort().")
        return _say(f"You cannot {doing} {_kind(kind)}.", f"The line treats {_kind(kind)} as a collection of items.",
                    "To repeat something n times use  for i in range(n):" if kind == "int" else
                    "Check which variable is meant here, and print it to see what it holds.",
                    f"Check where the {kind} value came from.")
    m = re.match(r"(list|tuple|string) indices must be integers(?: or slices)?, not '?(\w+)'?", msg)
    if m:
        what, got = m.groups()
        return _say(f"A {what} position must be a whole number, not {_kind(got)}.",
                    f"Inside [ ] after a {what} only whole numbers work, such as 0 or 2.",
                    "Turn it into a number: int(...)." if got == "str" else
                    "Use // instead of / when you work out a position." if got == "float" else
                    "Check what is inside the [ ].",
                    "If you want to look things up by name, use a dictionary.")
    m = re.match(r"'(\w+)' object cannot be interpreted as an integer", msg)
    if m:
        return _say(f"A whole number was needed, but this is {_kind(m.group(1))}.",
                    "For example range() only takes whole numbers.",
                    "Wrap the value in int(...). input() always gives text." if m.group(1) == "str" else
                    "Use int(...), or // instead of / when dividing." if m.group(1) == "float" else
                    "Check the value given to the function.")
    m = re.match(r"'(\w+)' object does not support item (assignment|deletion)", msg)
    if m:
        kind = m.group(1)
        return _say(f"{_kind(kind)[0].upper() + _kind(kind)[1:]} cannot be changed like this.",
                    f"You cannot put a new item into {_kind(kind)} with [ ] =.",
                    "Make a new text, e.g.  s = s[:i] + 'x' + s[i+1:]" if kind == "str" else
                    "Use a list [ ] instead of a tuple ( )." if kind == "tuple" else
                    _NONE_WHY if kind == "NoneType" else "Check which variable you are changing.")
    m = re.match(r"object of type '(\w+)' has no len\(\)", msg)
    if m:
        return _say(f"len() does not work on {_kind(m.group(1))}.",
                    f"len() counts items or letters, and {_kind(m.group(1))} has none.",
                    "To count the digits use len(str(number))." if m.group(1) in ("int", "float") else
                    "Check what the variable holds. " + (_NONE_WHY if m.group(1) == "NoneType" else ""))
    m = re.match(r"(?:unhashable type: '(\w+)'|cannot use '(\w+)' as a (?:dict key|set element))", msg)
    if m:
        kind = m.group(1) or m.group(2)
        return _say(f"{_kind(kind)[0].upper() + _kind(kind)[1:]} cannot be a dictionary key or a set item.",
                    f"Keys and set items must never change, and {_kind(kind)} can.",
                    "Use a tuple ( ) instead of a list, or use a single value as the key.")
    if msg.startswith("can't multiply sequence by non-int"):
        return _say("You multiplied text by something that is not a whole number.", msg,
                    "Turn the text into a number first: int(...) or float(...). input() always gives text.")
    m = re.match(r"(int|float)\(\) argument must be .*, not '(\w+)'", msg)
    if m:
        return _say(f"{m.group(1)}() cannot turn {_kind(m.group(2))} into a number.", msg,
                    _NONE_WHY if m.group(2) == "NoneType" else f"Give {m.group(1)}() one piece of text or a number.")
    if "can't be used in 'await'" in msg or "can't be awaited" in msg:
        return _say("await was used on something that cannot be awaited.", msg,
                    "Only use await on async functions.", "Remove await from this call.")
    return _say("A value of the wrong kind was used.", f"Python says: {msg}",
                "Print the values on this line, with type(x), to see what they are.")


def _value_error(c):
    msg = c.msg
    m = re.match(r"invalid literal for int\(\) with base (\d+): (.*)", msg)
    if m:
        value = m.group(2)
        shown = _q(value)
        if value in ("''", '""'):
            return _say("int() was given an empty text.",
                        "int() needs digits, but got nothing. Maybe Enter was pressed without typing.",
                        "Check for an empty answer before using int().",
                        "Or use try: ... except ValueError: and ask again.")
        decimal = re.fullmatch(r"['\"]\s*-?\d*\.\d+\s*['\"]", value)
        return _say(f"int() cannot turn {shown} into a whole number.",
                    f"int() only understands whole numbers written with digits, like '42'. It got {shown}.",
                    "Use float(...) for numbers with a decimal point." if decimal else
                    "Type digits only when asked for a number.",
                    "Catch it with try: ... except ValueError: and ask again.")
    m = re.match(r"could not convert string to float: (.*)", msg)
    if m:
        return _say(f"float() cannot turn {_q(m.group(1))} into a number.",
                    f"float() got {_q(m.group(1))}, which is not a number.",
                    "Use a dot for decimals, not a comma: 3.5" if "," in m.group(1) else "Type digits only.",
                    "Catch it with try: ... except ValueError: and ask again.")
    m = re.match(r"not enough values to unpack \(expected (?:at least )?(\d+), got (\d+)\)", msg)
    if m:
        want, got = m.groups()
        return _say(f"The line wants {want} values but there are only {got}.",
                    f"There are {want} names on the left of = (or after for), and only {got} values to fill them.",
                    f"Use as many names as there are values.", "Check the data: a line or list may be shorter than expected.")
    m = re.match(r"too many values to unpack \(expected (\d+)(?:, got (\d+))?\)", msg)
    if m:
        want, got = m.groups()
        return _say(f"The line wants {want} values but there are more" + (f" ({got})." if got else "."),
                    f"There are {want} names on the left, but more values than that.",
                    "Add more names, or take only some: a, b = items[:2]",
                    "To loop over a dictionary's keys and values use .items().")
    if "math domain error" in msg or "expected a nonnegative" in msg or "expected a positive" in msg:
        return _say("A maths function got a number it cannot work with.",
                    "For example math.sqrt() of a negative number, or math.log() of 0.",
                    "Print the number just before this line.", "Check it with if x > 0: before using it.")
    if re.search(r"is not in (?:list|tuple)|x not in (?:list|deque)|not in list|not in tuple", msg):
        value = msg.split(" is not in ")[0] if " is not in " in msg else ""
        return _say("The item is not in the list.",
                    (f"{_q(value)} was looked for but is not there." if value else "You tried to remove or find an item that is not there."),
                    "Check first with  if item in my_list:", "Check capital letters and spaces.")
    if msg == "substring not found":
        return _say("The text does not contain what was searched for.", ".index() stops with an error when nothing is found.",
                    "Use .find(), which gives -1 instead, or check with  if part in text:")
    if re.search(r"empty sequence|iterable argument is empty|Cannot choose from an empty", msg):
        return _say("A function needs at least one item, but the list is empty.", f"Python says: {msg}",
                    "Check  if my_list:  before this line.", "Find out why nothing was added to the list.")
    if "empty range" in msg:
        return _say("random was asked to pick from an empty range.", f"Python says: {msg}",
                    "The first number of randint(a, b) must not be bigger than the second.")
    if "closed file" in msg:
        return _say("The file was used after it was closed.",
                    "A file opened with  with open(...)  closes at the end of the indented block.",
                    "Move this line inside the with block.")
    m = re.match(r"time data (.*) does not match format (.*)", msg)
    if m:
        return _say("The date does not match the format.", f"The text {m.group(1)} is not written like {m.group(2)}.",
                    "Make the format match the text: %d day, %m month, %Y year.")
    return _say("A value was of the right kind but not usable.", f"Python says: {msg}" if msg else
                "A ValueError was raised with no message.",
                "Print the values on this line just before it runs.")


def _index_error(c):
    msg = c.msg
    if msg.startswith("pop from"):
        return _say("You tried to take an item from an empty list.", "There is nothing left to pop.",
                    "Check  if my_list:  before calling .pop().")
    kind = "text" if "string" in msg else "tuple" if "tuple" in msg else "list"
    if "assignment" in msg:
        return _say("That position does not exist in the list yet.",
                    "You can only change positions that are already there.",
                    "Use .append(value) to add to the end.")
    if "out of range" in msg:
        which = ""
        for sub in c.here(ast.Subscript):
            if isinstance(sub.value, ast.Name):
                got = c.assigned(sub.value.id)
                if got and isinstance(got[0], (ast.List, ast.Tuple)) and not any(
                        isinstance(a, ast.Attribute) and isinstance(a.value, ast.Name) and a.value.id == sub.value.id
                        for a in c.nodes(ast.Attribute)):
                    which = f" {sub.value.id} was made with {_plural(len(got[0].elts), 'item')} on line {got[1]}."
                break
        return _say(f"You asked for a position that the {kind} does not have.",
                    f"Positions start at 0, so 3 items are numbered 0, 1 and 2.{which}",
                    "Use an index smaller than len(...). The last item is [-1].",
                    "In a loop use  for item in items:  instead of counting.",
                    f"Print len(...) before this line to see how long the {kind} is.")
    return _say("A position was out of range.", f"Python says: {msg}", "Check the number inside [ ].")


def _key_error(c):
    key = c.msg
    if key.startswith("'pop from") or key.startswith("'popitem"):
        return _say("You tried to take something from an empty set or dictionary.", key.strip("'\""),
                    "Check that it is not empty first.")
    bare = key[1:-1] if len(key) > 1 and key[0] in "'\"" and key[-1] == key[0] else key
    keys = []
    for node in c.nodes(ast.Dict):
        keys += [k.value for k in node.keys if isinstance(k, ast.Constant) and isinstance(k.value, str)]
    near = difflib.get_close_matches(bare, keys, 1, 0.6) if bare not in keys else []
    if not near:
        near = [k for k in keys if k.lower() == bare.lower() and k != bare][:1]
    return _say(f"The dictionary has no key {_q(key)}.",
                f"The line looks up {_q(key)}, but it is not there." + (f" There is probably a mistake: a key '{near[0]}' exists in your file." if near else ""),
                f"Did you mean '{near[0]}'?" if near else "Check the spelling and capital letters of the key.",
                "Use .get(key) to get None instead of an error.",
                "Or check first:  if key in my_dict:")


def _attribute_error(c):
    msg = c.msg
    m = re.match(r"'(\w+)' object has no attribute '(\w+)'", msg)
    if m:
        kind, attr = m.groups()
        if kind == "NoneType":
            names = [a.value.id for a in c.here(ast.Attribute) if a.attr == attr and isinstance(a.value, ast.Name)]
            origin = _origin(c, names[0]) if names else ""
            who = names[0] if names else "the value before the dot"
            return _say(f"{who} is None, so it has no .{attr}.",
                        f"The line uses .{attr} on None. " + (origin or _NONE_WHY),
                        "Don't write  x = x.sort()  — .sort() and .append() change the list and give back None."
                        if "sort()" in origin or "append()" in origin or not origin else
                        f"Make sure the function that gives {who} returns a value.",
                        f"Check  if {who} is not None:  before using it.")
        if c.hint:
            return _say(f"{_kind(kind)[0].upper() + _kind(kind)[1:]} has no '{attr}'. Did you mean '{c.hint}'?",
                        f"'{attr}' is not something {_kind(kind)} can do.", f"Change .{attr} to .{c.hint}.")
        other = C._OTHER_NAMES.get(kind, {}).get(attr)
        if not other and kind == "list" and attr == "split":
            advice = "split() works on text. Use it on each item, not on the whole list."
        elif other:
            advice = f"In Python it is called .{other}."
        elif attr in ("length", "size", "len"):
            advice = "Use len(x) to count items."
        elif attr in _BUILTIN_NAMES:
            advice = f"Use {attr}(x) instead of x.{attr}."
        else:
            advice = f"Print type(...) of the value before the dot to check it is what you expect."
        mine = [d for d in c.defines(kind) if isinstance(d, ast.ClassDef)]
        if mine:
            return _say(f"Your class {kind} has no '{attr}'.",
                        f"An object of {kind} was asked for .{attr}, which it does not have.",
                        f"Check the spelling of {attr}.", f"Set self.{attr} in __init__, or add a method with that name.")
        return _say(f"{_kind(kind)[0].upper() + _kind(kind)[1:]} has no '{attr}'.",
                    f"The thing before .{attr} is {_kind(kind)}, and it has nothing called {attr}.", advice)
    m = re.match(r"partially initialized module '([\w.]+)' has no attribute '(\w+)'", msg)
    if m:
        return _circular(c, m.group(1), m.group(2))
    m = re.match(r"module '([\w.]+)' has no attribute '(\w+)'", msg)
    if m:
        mod, attr = m.groups()
        shadow = _shadow(c, mod)
        if shadow:
            return _shadow_say(mod, shadow)
        return _say(f"The module {mod} has nothing called '{attr}'.",
                    f"You wrote {mod}.{attr}, but {mod} does not contain {attr}.",
                    f"Change it to {mod}.{c.hint}." if c.hint else "Check the spelling.",
                    f"If you have your own file called {mod}.py, rename it.")
    m = re.match(r"type object '(\w+)' has no attribute '(\w+)'", msg)
    if m:
        cls, attr = m.groups()
        return _say(f"{cls} has nothing called '{attr}'.", f"You asked the class {cls} itself for .{attr}.",
                    f"Change .{attr} to .{c.hint}." if c.hint else "Make an object first, e.g. x = " + cls + "(), and use x." + attr)
    return _say("Something does not have what was asked for.", f"Python says: {msg}",
                "Check the spelling after the dot, and what kind of value is before it.")


# ---- imports

def _shadow(c, name):
    """The user's own file or folder that probably stands in front of the real module, or ""."""
    if not name or "." in name:
        name = name.split(".")[0]
    if name not in _STDLIB and name not in PIP_NAMES and name not in (
            "requests", "numpy", "pandas", "flask", "pygame", "discord", "selenium", "matplotlib", "django",
            "aiohttp", "rich", "kivy", "turtle"):
        return ""
    if name in C._UNSHADOWABLE:
        return ""
    if c.rename:
        rel = c.files.allowed(c.rename.replace("\\", "/"))
        if rel:
            return rel
    for frame in c.block.frames:
        folder = os.path.dirname(frame.get("path") or "")
        rel = c.files.allowed(os.path.join(folder, name + ".py")) if frame.get("path") else ""
        if rel:
            return rel
    return c.files.allowed(os.path.join(c.files.folder, name + ".py")) or c.files.allowed(name + ".py")


def _shadow_say(name, shadow):
    return _say(f"Your file {shadow} is used instead of the real '{name}'.",
                f"Python looks in your own folder first, so 'import {name}' probably opens your file "
                f"{shadow}, not the module called {name}.",
                f"Rename your file, for example to my_{name}.py.",
                "Delete the folder __pycache__ if the error stays.")


def _circular(c, mod, what):
    shadow = _shadow(c, mod)
    if shadow:
        return _shadow_say(mod, shadow)
    return _say(f"'{mod}' was used before it finished loading (a circular import).",
                f"Two files import each other, so '{what}' does not exist yet. "
                f"Or your own file has the same name as a module you import.",
                "Move the shared code into a third file that both import.",
                "Or put the import inside the function that needs it.")


def _import_error(c):
    msg = c.msg
    m = re.match(r"No module named '([\w.\-]+)'(?:; '([\w.]+)' is not a package)?", msg)
    if m:
        full, notpkg = m.group(1), m.group(2)
        top = full.split(".")[0]
        if notpkg:
            shadow = c.files.allowed(os.path.join(c.files.folder, notpkg + ".py")) or c.files.allowed(notpkg + ".py")
            return _say(f"'{notpkg}' is a single file, so it has no '{full}'.",
                        f"Python found {shadow or notpkg + ' as one file'}, which has no parts inside.",
                        f"Rename your file {notpkg}.py." if shadow else f"Check the import of {full}.")
        for rel in (c.files.index().get(top + ".py", []) if top not in _STDLIB else []):
            return _say(f"Python cannot find your file '{top}' from where it is looking.",
                        f"There is {rel} in your workspace, but it is not next to the script that imports it.",
                        "Put both files in the same folder.", "Or move " + os.path.basename(rel) + " next to your script.")
        if top in _WINDOWS_ONLY:
            return _say(f"'{top}' only exists on Windows.", "This device does not have it.",
                        "Use something else, or run this program on Windows.")
        if top in _UNIX_ONLY:
            return _say(f"'{top}' does not exist on Windows.", "It is only there on Linux, Mac and Android.",
                        "Use something else for this part.")
        if top == "tkinter":
            return _say("This device has no tkinter.", "tkinter draws windows, and it is not included here.",
                        "Run it on a PC with Python installed from python.org.", "Or make a web page instead.")
        if top in _STDLIB:
            return _say(f"This device's Python does not include '{top}'.",
                        f"'{top}' belongs to Python, but it was left out here.", "Use another module for this.")
        pip = PIP_NAMES.get(top, top)
        differs = f" The package is called {pip}, not {top}." if pip != top else ""
        near = difflib.get_close_matches(top, list(_STDLIB), 1, 0.8)
        return _say(f"The module '{top}' is not installed.",
                    f"'import {full}' failed because there is no '{top}' on this device.{differs}",
                    f"Install it: pip install {pip}" + ("" if pip != top else " (if that is its real name)"),
                    f"Did you mean '{near[0]}'? Check the spelling." if near else "Check the spelling of the import.")
    m = re.match(r"cannot import name '(\w+)' from (?:partially initialized module )?'([\w.]+)'(.*)", msg)
    if m:
        what, mod, rest = m.groups()
        loading = any(f["file"].replace("\\", "/").rsplit("/", 1)[-1] == mod + ".py" for f in c.block.frames)
        if "circular" in rest or "partially initialized" in msg or loading:
            return _circular(c, mod, what)
        shadow = _shadow(c, mod)
        if shadow:
            return _shadow_say(mod, shadow)
        return _say(f"'{mod}' has nothing called '{what}'.", f"'from {mod} import {what}' failed: {what} is not in {mod}.",
                    f"Change {what} to {c.hint}." if c.hint else "Check the spelling and capital letters.",
                    "The package may be a different version from the one the code was written for.")
    if "relative import" in msg:
        return _say("A relative import (from . import x) only works inside a package.",
                    "Running a single file directly has no package around it.",
                    "Remove the dot:  import x  or  from x import y")
    if "DLL load failed" in msg or "cannot open shared object" in msg or "dlopen" in msg:
        return _say("A package needs a part that does not fit this device.", msg,
                    "Reinstall the package, or find one that works on this device.")
    return _say("An import failed.", f"Python says: {msg}", "Check the spelling of the import and that it is installed.")


# ---- files and the outside world

def _file_path_of(msg):
    m = re.search(r"(?:No such file or directory|cannot find the (?:file|path) specified|Permission denied|"
                  r"Access is denied|Is a directory|Not a directory|File exists|Cannot create a file when that file "
                  r"already exists)[.:]* *(['\"])(.*?)\1", msg)
    return m.group(2).replace("\\\\", "\\") if m else ""


def _not_found(c):
    wanted = _file_path_of(c.msg)
    if not wanted:
        return _say("A file or program was not found.", f"Python says: {c.msg}", "Check the name and the folder.")
    path = wanted.replace("\\", "/")
    name = os.path.basename(path.rstrip("/")) or path
    if re.search(r"subprocess\.py", " ".join(f["file"] for f in c.block.frames)):
        return _say(f"The program '{_q(name)}' was not found.", "subprocess tried to start a program that is not there.",
                    "Check the name of the program.", "Give its full path, or install it.")
    absolute = path.startswith("/") or bool(re.match(r"[A-Za-z]:/", path))
    folder = os.path.dirname(path)
    if absolute:
        looked = f"Python looked in the folder {_q(folder, 120)}."
    else:
        looked = (f"It looked for '{_q(path, 120)}' starting from the folder the program was started in"
                  + (f", in its subfolder {_q(folder)}." if folder else
                     " (usually not the folder of the script)."))
    hints, near = [], []
    root = c.files.root
    places = []
    if root:
        bases = [c.files.folder, ""] if not absolute else [None]
        for base in dict.fromkeys(bases):
            target = folder if base is None else os.path.join(base, folder)
            full = os.path.realpath(os.path.join(root, target))
            if (full == root or full.startswith(os.path.join(root, ""))) \
                    and not any(p.startswith(".") for p in os.path.relpath(full, root).split(os.sep) if p != ".") \
                    and not any(p.startswith(".") and p not in (".", "..") for p in target.split("/")):
                places.append(full)
    for full in places:
        try:
            names = [n for n in sorted(os.listdir(full))[:2000] if not n.startswith(".")]
        except OSError:
            continue
        rel = os.path.relpath(full, root).replace(os.sep, "/")
        rel = "the workspace folder" if rel == "." else f"the folder {rel}"
        if name in names and not absolute:
            hints.append(f"'{name}' is in {rel}, but the program was probably started from another folder.")
            break
        lower = {n.lower(): n for n in names}
        close = [lower[m] for m in difflib.get_close_matches(name.lower(), list(lower), 2, 0.6)]
        if close and not near:
            near = close
            hints.append(f"In {rel} there is: {', '.join(close)}.")
    if not places and absolute:
        looked += " That is outside your workspace, so I did not look there."
    elif places and not any(os.path.isdir(p) for p in places):
        looked += " That folder does not exist."
    here = any("started from another folder" in h for h in hints)
    return _say(f"There is no file '{_q(name)}' where Python looked.", " ".join([looked] + hints),
                'Build the path from your script\'s folder: os.path.join(os.path.dirname(os.path.abspath(__file__)), '
                f'"{_q(name)}")' if here else "",
                f"Did you mean '{near[0]}'? Names must match exactly, with capital letters." if near else
                "Check the spelling, the ending (.txt, .csv) and the folder.",
                "To create a new file, open it with mode \"w\".")


def _permission(c):
    wanted = _file_path_of(c.msg)
    return _say("Python is not allowed to do that here." if not wanted else f"No permission to use '{_q(wanted)}'.",
                "The system refused to open or change it. It may be a folder, read-only, in use by another program, "
                "or a place apps may not write.",
                "Save inside your workspace folder instead.",
                "Close the file if it is open in another program.",
                "Check that you gave a file name, not a folder name.")


def _unicode_error(c):
    msg = c.msg
    m = re.match(r"'([\w-]+)' codec can't (decode|encode) (?:byte (0x\w+)|character '(.{1,12}?)'|bytes|characters)"
                 r"(?: in position (\d+))?", msg)
    codec, way, byte, char, pos = m.groups() if m else ("", "decode", None, None, None)
    spot = f" at position {pos}" if pos else ""
    if way == "encode":
        return _say(f"A character could not be written with the {codec} encoding.",
                    f"The character {char or ''}{spot} does not exist in {codec}.",
                    'Open the file with  encoding="utf-8".', "For print on Windows, set the console to UTF-8.")
    return _say(f"This file is not saved as {codec or 'the expected'} text.",
                f"Python found a byte {byte or ''}{spot} that is not {codec} text. It may be another encoding, "
                "or not a text file at all.",
                'Add encoding="utf-8" to open(...).' if codec in ("charmap", "cp1252", "ascii", "gbk") else
                'Try  open(..., encoding="latin-1")  or  errors="replace".',
                'For pictures or zip files use mode "rb".')


def _recursion(c):
    func = c.frame["func"] if c.frame else ""
    name = f"{func}()" if func and func != "<module>" else "A function"
    return _say(f"{name} kept calling itself until Python stopped it.",
                "A function that calls itself needs a point where it stops. Here it never got there "
                "(or needed more than about 1000 steps).",
                f"Add an if at the start of {name} that returns without calling again.",
                "Check that each call gets closer to that stop, for example with n - 1.",
                "For very long repeats use a while loop instead.")


def _network(c):
    t, msg = c.short, c.msg
    if "CERTIFICATE_VERIFY_FAILED" in msg or "SSL" in t or "SSL:" in msg:
        return _say("The secure connection (SSL) failed.",
                    "The website's certificate could not be checked. " +
                    ("The date on this device may be wrong, or the certificate has expired." if "CERTIFICATE" in msg else
                     f"Python says: {_q(msg, 150)}"),
                    "Check the date and time of this device.", "Check the address. Try it in a web browser.",
                    "Do not turn certificate checks off.")
    if "timed out" in msg.lower() or "Timeout" in t or t == "timeout":
        return _say("The other side took too long to answer.", "The connection or the answer timed out.",
                    "Check your internet connection and try again.", "Give a longer timeout=, in seconds.")
    if "gaierror" in t or re.search(r"Name or service not known|getaddrinfo|NameResolution|No address associated|"
                                    r"Temporary failure in name", msg):
        return _say("The address could not be found.",
                    "The name of the server is wrong, or there is no internet connection.",
                    "Check the address for typos.", "Check that this device is online.")
    if t == "ConnectionRefusedError" or "Connection refused" in msg or "actively refused" in msg:
        return _say("Nothing is listening at that address.", "The computer answered, but refused the connection.",
                    "Start the server first.", "Check the port number and the address (127.0.0.1 means this device).")
    if t == "HTTPError":
        code = re.search(r"\b([1-5]\d\d)\b", msg)
        code = code.group(1) if code else ""
        means = {"401": "you need a password or key", "403": "you are not allowed", "404": "the page does not exist",
                 "429": "you asked too often", "500": "the server broke", "503": "the server is busy"}.get(code, "")
        return _say(f"The website answered with error {code}." if code else "The website answered with an error.",
                    f"{msg}" + (f" It means {means}." if means else ""),
                    "Check the address.", "Check the key or login if it needs one.")
    return _say("The network connection failed.", f"Python says: {_q(msg, 200)}",
                "Check your internet connection and the address.", "Try again in a moment.")


def _json_error(c):
    msg = c.msg
    m = re.search(r"line (\d+) column (\d+)", msg)
    spot = f"line {m.group(1)}, column {m.group(2)}" if m else "one spot"
    if msg.startswith("Expecting value: line 1 column 1"):
        return _say("The text given to json is not JSON.",
                    "json got an empty text, or something like a web page or plain words.",
                    "Print the text before loading it.", "Check the web request worked, and the file is not empty.")
    if "property name enclosed in double quotes" in msg:
        return _say("The JSON has a mistake in a key.",
                    f"At {spot}: JSON keys need double quotes, and there must be no comma after the last item.",
                    'Use "name", not \'name\'.', "Remove any comma before } or ].")
    if msg.startswith("Extra data"):
        return _say("There is more text after the JSON ends.", f"A second value starts at {spot}.",
                    "Keep only one value in the file, or put them in a list [ ].",
                    "If each line is one value, load line by line.")
    return _say("The JSON text has a mistake.", f"Python says: {msg}. Look at {spot} of the JSON data.",
                "Check for missing commas, quotes and brackets around that spot.")


def _os_error(c):
    msg = c.msg
    if re.search(r"Errno (?:98|48)\b|WinError 10048|[Aa]ddress already in use|Only one usage of each socket", msg):
        return _say("That port is already being used.", "Another program (maybe an earlier run) is using the same port.",
                    "Stop the other server first.", "Or use another port number, such as 8001.")
    if re.search(r"Errno 28\b|No space left", msg):
        return _say("The storage is full.", "There is no room to write the file.", "Free some space and try again.")
    if re.search(r"Errno 30\b|Read-only file system", msg):
        return _say("That place cannot be written to.", msg, "Save inside your workspace folder instead.")
    if re.search(r"Errno 101\b|Network is unreachable|10051", msg):
        return _say("There is no network.", "This device could not reach the internet.", "Check your connection.")
    if "Invalid argument" in msg and ("\\" in msg):
        return _say("The file path has a mistake in it.", "In a normal text, \\n or \\t in a Windows path become special characters.",
                    r'Write the path as r"C:\folder\file.txt".')
    return _say("The operating system refused something.", f"Python says: {_q(msg, 200)}",
                "Check the file names, paths and ports on this line.")


def _simple(c):
    t, msg = c.short, c.msg
    said = f' Its message is "{_q(msg, 150)}".' if msg else ""
    if t == "ZeroDivisionError":
        divisor = ""
        for node in c.here(ast.BinOp):
            if isinstance(node.op, (ast.Div, ast.FloorDiv, ast.Mod)) and isinstance(node.right, ast.Name):
                divisor = node.right.id
                break
        return _say("The program tried to divide by zero.",
                    (f"{divisor} was 0 on this line." if divisor else "The number after / // or % was 0."),
                    f"Check  if {divisor or 'x'} != 0:  before dividing.",
                    "Find why it is 0, for example an empty list: len(...) is 0.")
    if t == "EOFError":
        return _say("input() had nothing to read.",
                    "The program asked for something to be typed, but there was no one (or nothing) to answer.",
                    "Run it where you can type, such as the console.",
                    "Or use try: ... except EOFError: around input().")
    if t == "MemoryError":
        return _say("The program ran out of memory.", "It tried to keep more data than this device can hold.",
                    "Look for a loop that keeps adding to a list and never stops.",
                    "Work through big files line by line.")
    if t == "AssertionError":
        return _say("A check in the program (assert) was not true.",
                    "The line says something must be true, and it was not." + said,
                    "Print the values in the assert line.", "Decide whether the code or the check is wrong.")
    if t == "NotImplementedError":
        return _say("This part is not written yet.", "The code raises NotImplementedError on purpose." + said,
                    "Write the missing method, for example in your own class.")
    if t in ("StopIteration", "StopAsyncIteration"):
        return _say("There was nothing more to take.", "next() was called after the last item.",
                    "Use a for loop instead of next().", "Or give next() a default: next(items, None).")
    if t == "OverflowError":
        return _say("A number became too big.", f"Python says: {msg}", "Use smaller numbers, or whole numbers (int).")
    if t == "RuntimeError" and "changed size during iteration" in msg:
        return _say("A dictionary or set was changed while a loop went over it.", msg,
                    "Loop over a copy:  for k in list(my_dict):")
    if t == "RuntimeError" and "event loop" in msg:
        return _say("asyncio was started twice.", msg, "Use await inside async code, and asyncio.run() only once.")
    if t == "IsADirectoryError":
        return _say("That is a folder, not a file.", msg, "Add the file name after the folder.")
    if t == "NotADirectoryError":
        return _say("That is a file, not a folder.", msg, "Check the path.")
    if t == "FileExistsError":
        return _say("It already exists.", msg, "Use another name, or os.makedirs(path, exist_ok=True) for folders.")
    if t == "BrokenPipeError":
        return _say("The other side closed the connection.", "Writing failed because nobody was reading any more.",
                    "Usually harmless. Run it again if something is missing.")
    if t == "OperationalError" and ("no such table" in msg or "no such column" in msg):
        what = "table" if "table" in msg else "column"
        return _say(f"The database has no such {what}.", msg,
                    f"Check the {what} name.", "Create it first with CREATE TABLE." if what == "table" else "")
    if t == "TclError" and "no display" in msg:
        return _say("This device cannot open windows.", msg, "Run it on a PC, or make a web page instead.")
    return None


def _calm(c):
    if c.short == "KeyboardInterrupt":
        return _say("You stopped the program. This is not a mistake.",
                    "KeyboardInterrupt means Stop was pressed (or Ctrl+C) while the program was running."
                    + (f" It was busy on line {c.line}." if c.line else ""),
                    "If it seemed stuck, look for a loop that never ends near that line.")
    code = c.msg
    return _say("The program ended itself.",
                f"SystemExit means the program asked to stop" + (f" with code {_q(code)}." if code else "."),
                "Look for sys.exit(), exit() or quit() in your code.")


def _custom(c):
    """A user's own exception, a raise on purpose, or something never heard of."""
    raised = c.text.startswith("raise ")
    mine = [d for d in c.defines(c.short) if isinstance(d, ast.ClassDef)]
    said = f' The message is: "{_q(c.msg, 200)}"' if c.msg else " It has no message."
    if raised or mine:
        return _say(f"Your program raised {c.short} on purpose." if raised else f"Your own error {c.short} happened.",
                    (f"{c.short} is an error made in your code (class on line {mine[0].lineno}). " if mine else
                     "A raise line stopped the program on purpose. ") + said,
                    "Read the message: it was written by whoever wrote the code.",
                    "Look at the if above the raise to see why it happened.",
                    f"Catch it with try: ... except {c.short}: if the program should go on.")
    return _say(f"The program stopped with {c.short}." if c.short else "The program stopped with an error.",
                ("This is an error I do not have a special explanation for." if c.short else "") + said,
                "Read the message above, it often says what is wrong.",
                "Look at the line shown and the values it uses.",
                f"Search for \"{c.short} python\" for more help." if c.short else "")


_HANDLERS = {
    "NameError": _name_error, "UnboundLocalError": _unbound, "TypeError": _type_error, "ValueError": _value_error,
    "IndexError": _index_error, "KeyError": _key_error, "AttributeError": _attribute_error,
    "ModuleNotFoundError": _import_error, "ImportError": _import_error, "FileNotFoundError": _not_found,
    "PermissionError": _permission, "UnicodeDecodeError": _unicode_error, "UnicodeEncodeError": _unicode_error,
    "RecursionError": _recursion, "JSONDecodeError": _json_error, "KeyboardInterrupt": _calm, "SystemExit": _calm,
}
_NETWORK = {"ConnectionError", "ConnectionRefusedError", "ConnectionResetError", "ConnectionAbortedError",
            "TimeoutError", "timeout", "Timeout", "ReadTimeout", "ConnectTimeout", "SSLError",
            "SSLCertVerificationError", "URLError", "HTTPError", "gaierror", "herror", "MaxRetryError",
            "NewConnectionError", "RemoteDisconnected", "IncompleteRead", "ClientConnectorError"}


# ------------------------------------------------------------------------------------------ syntax errors

def _syntax(c, result):
    """pycmd_check's own words for syntax errors, from the file when it still has the same mistake."""
    problem = None
    if c.path and not c.stale:
        for p in C.check_source(c.files.data(c.path), c.path, "", c.files.root):
            if p["level"] == "error" and abs(p["line"] - c.line) <= 0 and p["code"] != "encoding":
                problem = p
                break
    if problem is None and c.files.code and not c.path:
        found = C.check_source(c.files.code)
        problem = next((p for p in found if p["level"] == "error" and p["line"] == c.line), None)
    fix = problem.get("fix") if problem else None
    if problem is None:
        kind = {"IndentationError": IndentationError, "TabError": TabError}.get(c.short, SyntaxError)
        line = min(max(1, c.line), 100_000)
        error = kind(c.msg)
        error.lineno, error.offset = line, max(1, c.frame["caret"]) if c.frame else 1
        problem = C._syntax(error, [""] * (line - 1) + [c.text])
    advice = []
    if fix:
        advice.append(f"Press Fix it: {fix['label'].lower()}.")
    if c.short in ("IndentationError", "TabError"):
        advice.append("Indent with 4 spaces, the same for every line of a block.")
    elif "never closed" in c.msg:
        advice.append("Count the brackets on this line and the ones below it.")
    elif "unterminated" in c.msg:
        advice.append("Add the closing quote at the end of the text.")
    else:
        advice.append("Look at this line and the one above for a missing bracket, quote, colon or comma.")
    result.update(_say(problem["say"], problem["why"], *advice))
    if fix:
        result["fix"] = fix


# ------------------------------------------------------------------------------------------ fixes

def _wrap_str(c):
    """print("Score: " + score) with a number: wrapping the name in str() is what was meant."""
    if not c.msg.startswith("can only concatenate str (not ") or c.assigned("str") or c.defines("str"):
        return None
    spots = []
    for node in c.here(ast.BinOp):
        if isinstance(node.op, ast.Add) and isinstance(node.right, ast.Name):
            left = node.left
            while isinstance(left, ast.BinOp) and isinstance(left.op, ast.Add):
                left = left.right
            if isinstance(left, ast.JoinedStr) or isinstance(left, ast.Constant) and isinstance(left.value, str):
                spots.append(node.right)
    if len(spots) != 1 or spots[0].lineno != c.line:
        return None
    text = c.source[c.line - 1].encode("utf-8")
    a = len(text[:spots[0].col_offset].decode("utf-8", "replace")) + 1
    b = len(text[:spots[0].end_col_offset].decode("utf-8", "replace")) + 1
    name = spots[0].id
    return {"label": f"Turn {name} into text with str({name})",
            "edits": [{"line": c.line, "col": a, "end_line": c.line, "end_col": b, "text": f"str({name})"}]}


_CHECK_CODES = {"NameError": ("undefined-name",), "UnboundLocalError": ("used-before-set",),
                "AttributeError": ("wrong-method", "not-called"), "TypeError": ("shadowed-builtin",)}


def _find_fix(c, result):
    """Only a fix that is certain: the file is unchanged, and pycmd_check sees the same mistake on that line."""
    if not c.path or c.stale or "fix" in result:
        return
    fix = None
    wanted = _CHECK_CODES.get(c.short)
    if wanted:
        names = set(re.findall(r"'(\w+)'", c.msg))
        for p in C.check_source(c.files.data(c.path), os.path.basename(c.path),
                                os.path.dirname(os.path.join(c.files.root, c.path)), c.files.root):
            if p["code"] in wanted and p["line"] == c.line and p.get("fix") \
                    and any(n in p["say"] or n in p["fix"]["label"] for n in names):
                fix = p["fix"]
                break
    if not fix and c.short == "TypeError":
        fix = _wrap_str(c)
    if fix:
        result["fix"] = fix
        result["try"] = ([f"Press Fix it: {fix['label'][0].lower() + fix['label'][1:]}."] + result["try"])[:3]


# ------------------------------------------------------------------------------------------ the whole answer

def _pick(chains: list) -> list:
    """The chain that matters: the newest, unless the newest is only Stop being pressed."""
    for chain in reversed(chains):
        if _short(chain[-1].type) not in ("KeyboardInterrupt", "SystemExit"):
            return chain
    return chains[-1]


def _nothing(title, what, *advice):
    out = _say(title, what, *advice)
    out.update(ok=True, found=False, type="", message="", where=None, steps=[], notes=[], calm=False)
    return out


def _explain(body: dict, workspace: str) -> dict:
    text = body.get("text")
    if not isinstance(text, str) or not text.strip():
        return _nothing("There is nothing to explain yet.", "Paste the red error text into the box.",
                        "Copy everything from the line that says Traceback to the last line.")
    code = body.get("code")
    code = code if isinstance(code, str) and len(code) <= C.MAX_BYTES else ""
    lines = _clean(text)
    chains = _chains(_parse(lines))
    if not chains:
        return _nothing("I see no Python error in this text.",
                        "A Python error usually starts with 'Traceback (most recent call last):' and ends with "
                        "a line like 'NameError: ...'.",
                        "Copy from the word Traceback to the last line.", "If nothing is red, the program may have worked.")
    files = _Files(workspace, body.get("path"), code)
    chain = _pick(chains)
    group = chain[0].group or any(b.sub for b in chain)
    if group:
        subs = [b for b in chain if b.sub and b.type]
        leaf = [b for b in subs if _short(b.type) not in ("ExceptionGroup", "BaseExceptionGroup")]
        block = (leaf or subs or chain)[0]
    else:
        block = chain[-1]
    for b in chain:
        for frame in b.frames:
            if "mine" not in frame:
                files.frame(frame)
    mine = [f for f in block.frames if f["mine"]]
    if not mine:    # raised inside a library while handling: the earlier error shows the user's line
        for other in reversed(chain):
            mine = [f for f in other.frames if f["mine"]]
            if mine:
                break
    frame = mine[-1] if mine else (block.frames[-1] if block.frames else None)
    c = _Ctx(files, block, frame)
    result = {"ok": True, "found": True, "type": block.type, "message": (block.msg or "")[:500],
              "calm": c.short in ("KeyboardInterrupt", "SystemExit"), "notes": []}

    if not block.type:
        result.update(_say("The last line of the error is missing.",
                           "I can see where the program was, but not what went wrong.",
                           "Copy the whole error, including the last line, such as 'ValueError: ...'."))
    elif c.short in ("SyntaxError", "IndentationError", "TabError") or \
            c.short == "_IncompleteInputError":
        _syntax(c, result)
    else:
        handler = _HANDLERS.get(c.short)
        # a message the program wrote itself beats a guess about what Python meant
        if c.text.startswith("raise ") and frame and frame["mine"] and not result["calm"]:
            result.update(_custom(c))
        elif c.short in _NETWORK:
            result.update(_network(c))
        elif handler:
            result.update(handler(c))
        else:
            said = _simple(c)
            if said is None and (c.short in ("OSError", "IOError", "error") or "Errno" in c.msg):
                said = _os_error(c)
            if said is None and ("SSL" in c.msg or "Connection" in c.msg):
                said = _network(c)
            result.update(said or _custom(c))
        _find_fix(c, result)

    result["where"] = None
    if frame:
        result["where"] = {"file": frame["show"], "path": frame["path"], "line": frame["line"],
                           "text": frame["text"], "inside": frame["inside"], "mine": frame["mine"],
                           "func": frame["func"]}
    result["steps"] = _steps(block.frames)

    notes = result["notes"]
    if c.stale:
        notes.append("The file has changed since this error. Run it again to get a fresh error.")
    if frame and not frame["mine"]:
        notes.append("The error happened inside a library, and no line of your own is shown.")
    at = chain.index(block)
    if not group and at > 0:
        first = chain[at - 1]
        where = next((f for f in reversed(first.frames) if f["mine"]), None)
        on = f" on line {where['line']} of {os.path.basename(where['file'].replace(chr(92), '/'))}" if where else ""
        how = "This was raised because of an earlier error" if block.link == "cause" else \
            "This happened while the program was already handling another error"
        notes.append(f"{how}{on}: {_q(first.type + (': ' + first.msg if first.msg else ''), 200)}")
    if group:
        count = re.search(r"\((\d+) sub-exceptions?\)", chain[0].msg)
        n = count.group(1) if count else str(max(1, len([b for b in chain if b.sub])))
        notes.append(f"{_plural(n, 'error')} happened together. This explains the first one.")
    if len(chains) > 1:
        notes.append(f"There are {len(chains)} errors in this text. This is the newest one that matters.")
    if block.notes and c.short not in ("SyntaxError",):
        notes.append("The error also says: " + _q(" ".join(n.strip() for n in block.notes), 300))

    fix = result.get("fix")
    if fix:
        lines_now = c.source
        try:
            fix = {"label": fix["label"], "edits": fix["edits"], "preview": C._preview(lines_now, fix["edits"])}
            result["fix"] = fix
            if c.path:
                result["sha"] = hashlib.sha256(files.data(c.path)).hexdigest()
        except (ValueError, IndexError, KeyError):
            del result["fix"]
    return result


def api(op: str, body: dict, workspace: str) -> dict:
    """What the Explain page asks for. Never raises."""
    body = body if isinstance(body, dict) else {}
    try:
        if op == "explain":
            return _explain(body, str(workspace or ""))
        return {"ok": False, "error": "Unknown request."}
    except Exception as error:  # noqa: BLE001 - a strange traceback must never break the page
        return {"ok": False, "error": f"That error could not be explained ({type(error).__name__})."}
