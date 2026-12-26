"""Check my code: find mistakes in a Python file before running it, and say them in plain words.

The page (web/tools/check.html) calls `check` with an `op`: files, check, fix. The code is never run or imported.
A false alarm costs more than a miss: every rule stays silent when it cannot be sure.

check answers {ok, name, sha, problems, took_ms}; a problem is
  {line, col, end, level: "error"|"warning"|"tip", code, say, why, fix?: {label, edits}}
and an edit is {line, col, end_line, end_col, text}. Lines and columns count characters from 1; end_col is
the first character that stays.
"""

from __future__ import annotations

import ast
import builtins
import difflib
import hashlib
import importlib.util
import io
import keyword
import os
import re
import sys
import sysconfig
import tempfile
import time
import tokenize
import warnings

MAX_BYTES = 1_000_000
MAX_PROBLEMS = 100
MAX_FILES = 200

_SKIP_DIRS = {"__pycache__", "node_modules", "venv", "site-packages", "dist-packages"}
_BUILTINS = set(dir(builtins)) | {
    "__name__", "__file__", "__doc__", "__package__", "__spec__", "__loader__", "__builtins__", "__debug__",
    "__path__", "__cached__", "__annotations__", "__build_class__", "_", "WindowsError", "reveal_type",
}
# these cannot be replaced by a file in the user's folder
_UNSHADOWABLE = set(sys.builtin_module_names) | {
    "os", "io", "abc", "codecs", "stat", "site", "posixpath", "ntpath", "genericpath", "encodings", "zipimport",
    "__future__", "__main__",
}
# only there on one kind of machine, or added by the app itself: never call them "not installed"
_ELSEWHERE = {
    "msvcrt", "winreg", "winsound", "_winapi", "nt", "posix", "pwd", "grp", "fcntl", "termios", "tty", "pty",
    "resource", "syslog", "readline", "curses", "_curses", "java", "android", "js", "com", "org", "jnius",
}
_STDLIB = set(getattr(sys, "stdlib_module_names", ()))
_PYTHON2 = {"unicode", "xrange", "basestring", "unichr", "raw_input", "long", "buffer", "file", "execfile", "reload"}
_PAIRS = {"(": "round bracket (", "[": "square bracket [", "{": "curly bracket {"}
_SMART = {"\u201c": '"', "\u201d": '"', "\u201e": '"', "\u2018": "'", "\u2019": "'", "\u201a": "'",
          "\u2013": "-", "\u2014": "-", "\u2212": "-", "\u00a0": " ", "\uff08": "(", "\uff09": ")", "\uff1a": ":",
          "\uff0c": ",", "\u200b": ""}
_OTHER_NAMES = {
    "list": {"push": "append", "add": "append", "find": "index", "length": None, "size": None},
    "str": {"contains": None, "length": None, "tolowercase": "lower", "touppercase": "upper", "trim": "strip"},
    "dict": {"has_key": None, "add": None, "append": None},
    "set": {"append": "add", "push": "add"},
}
_KIND_WORDS = {"str": "a text (str)", "list": "a list", "dict": "a dictionary", "set": "a set",
               "tuple": "a tuple", "num": "a number"}
_TYPES = {"str": str, "list": list, "dict": dict, "set": set, "tuple": tuple}
# The same on every system, and importing them does nothing but define things.
_LOOK_INTO = {"math", "random", "json", "re", "string", "statistics", "datetime", "itertools", "functools",
              "collections", "copy", "csv", "textwrap"}
_NEEDS_CALL = {"sort", "reverse", "close", "clear", "mainloop", "flush", "start", "save", "show", "upper",
               "lower", "strip"}


class _Problem(Exception):
    pass


def _problem(line, col, level, code, say, why, end=None, fix=None):
    out = {"line": max(1, line or 1), "col": max(1, col or 1), "level": level, "code": code, "say": say, "why": why}
    if end:
        out["end"] = end
    if fix:
        out["fix"] = fix
    return out


def _edit(line, col, end_col, text, end_line=None):
    return {"line": line, "col": col, "end_line": end_line or line, "end_col": end_col, "text": text}


def _fix(label, *edits):
    return {"label": label, "edits": list(edits)}


def _apply(lines: list, edits: list) -> list:
    """lines without their endings, edits as above -> new lines. Raises on edits that do not fit."""
    spots = []
    for e in edits:
        a = (int(e["line"]), int(e["col"]))
        b = (int(e["end_line"]), int(e["end_col"]))
        if not (1 <= a[0] <= b[0] <= len(lines) and a <= b and a[1] >= 1
                and a[1] <= len(lines[a[0] - 1]) + 1 and b[1] <= len(lines[b[0] - 1]) + 1):
            raise ValueError("edit does not fit")
        spots.append((a, b, str(e["text"])))
    spots.sort(reverse=True)
    out = list(lines)
    last = None
    for a, b, text in spots:
        if last and b > last:
            raise ValueError("edits overlap")
        last = a
        joined = out[a[0] - 1][:a[1] - 1] + text + out[b[0] - 1][b[1] - 1:]
        out[a[0] - 1:b[0]] = joined.split("\n")
    return out


def _compile(source: str):
    """The SyntaxError of the source, or None."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            compile(source, "<check>", "exec", dont_inherit=True)
    except SyntaxError as error:
        return error
    return None


def _better(lines: list, edits: list, line: int) -> bool:
    """A fix for a syntax error is offered only if Python gets past that line with it."""
    try:
        error = _compile("\n".join(_apply(lines, edits)))
    except (ValueError, RecursionError, MemoryError):
        return False
    # a second slip on the same line (no colon either) is the next round's job
    return error is None or (error.lineno or 0) > line or "expected ':'" in (error.msg or "") and \
        not any(e["text"] == ":" for e in edits)


# ------------------------------------------------------------------------------------------ syntax errors

def _code_end(text: str) -> int:
    """How long a line is without its comment and trailing spaces."""
    end = 0
    try:
        for tok in tokenize.generate_tokens(io.StringIO(text).readline):
            if tok.type not in (tokenize.COMMENT, tokenize.NL, tokenize.NEWLINE, tokenize.INDENT,
                                tokenize.DEDENT, tokenize.ENDMARKER) and tok.string.strip():
                end = tok.end[1]
    except (tokenize.TokenError, SyntaxError):
        pass  # an open bracket: what was read before it is good
    return end


def _syntax(error: SyntaxError, lines: list) -> dict:
    msg = error.msg or "invalid syntax"
    line = min(max(1, error.lineno or 1), len(lines) or 1)
    col = max(1, error.offset or 1)
    text = lines[line - 1] if lines else ""
    col = min(col, len(text) + 1)
    end = None

    def out(say, why, edits=None, label="", code="syntax", at=None):
        where = at or line
        fix = _fix(label, *edits) if edits and _better(lines, edits, where) else None
        return _problem(where, col, "error", code, say, why, end, fix)

    stripped = text.strip()
    first = re.match(r"\s*([A-Za-z_]\w*)", text)
    word = first.group(1) if first else ""

    smart = [i for i, ch in enumerate(text) if ch in _SMART]
    if ("invalid character" in msg or "non-printable" in msg) and smart:
        edits = [_edit(line, i + 1, i + 2, _SMART[text[i]]) for i in smart]
        return out("This line has a look-alike character that Python cannot read.",
                   "Text copied from a web page or a document often has curly quotes “ ” or special spaces. "
                   "Python needs the plain ones from your keyboard.", edits, "Use plain characters", "smart-quotes")
    if "Missing parentheses in call to" in msg:
        m = re.match(r"(\s*)print\s+(.+?)\s*$", text)
        edits = None
        if m and not m.group(2).startswith(">>") and not m.group(2).endswith(",") and "#" not in m.group(2) \
                and ";" not in m.group(2):
            edits = [_edit(line, len(m.group(1)) + 1, len(text) + 1, f"print({m.group(2)})")]
        return out("print needs brackets: print(...)", "Writing print without brackets is old Python 2.",
                   edits, "Add the brackets", "old-print")
    m = re.match(r"'(.)' was never closed", msg)
    if m:
        col = max(1, error.offset or 1)
        end = col + 1
        return out(f"The {_PAIRS.get(m.group(1), m.group(1))} opened here on line {line} is never closed.",
                   "Every opening bracket needs its closing partner. Look at where this one should end.",
                   code="unclosed-bracket")
    if "unterminated" in msg and "string" in msg:
        triple = "triple" in msg
        return out(f"The text that starts here on line {line} has no closing quote.",
                   "A text needs the same quote at both ends"
                   + (" (three of them here)." if triple else ", on the same line."), code="unclosed-quote")
    m = re.match(r"unmatched '(.)'", msg)
    if m:
        return out(f"There is an extra {m.group(1)} here.", "It closes a bracket that was never opened.",
                   [_edit(line, col, col + 1, "")] if text[col - 1:col] == m.group(1) else None,
                   f"Remove the extra {m.group(1)}", "extra-bracket")
    m = re.match(r"closing parenthesis '(.)' does not match opening parenthesis '(.)'(?: on line (\d+))?", msg)
    if m:
        right = {"(": ")", "[": "]", "{": "}"}.get(m.group(2), "")
        return out(f"{m.group(1)} does not match the {m.group(2)} opened on line {m.group(3) or line}.",
                   "Brackets have to close with their own partner, the last opened one first.",
                   [_edit(line, col, col + 1, right)] if right and text[col - 1:col] == m.group(1) else None,
                   f"Use {right} instead", "wrong-bracket")
    if isinstance(error, TabError):
        return _tabs(line, lines)
    if isinstance(error, IndentationError):
        m = re.match(r"expected an indented block after (.+) on line (\d+)", msg)
        if m:
            what = m.group(1).replace(" statement", "").replace(" definition", "")
            return out(f"Line {line} should be indented (moved to the right).",
                       f"The lines that belong to the {what} on line {m.group(2)} start with 4 more spaces. "
                       "If you want it to do nothing yet, write pass there.", code="indent")
        if msg == "unexpected indent":
            prev = next((x for x in reversed(lines[:line - 1]) if x.strip()), "")
            same = prev[:len(prev) - len(prev.lstrip())]
            edits = [_edit(line, 1, len(text) - len(text.lstrip()) + 1, same)]
            return out("This line is indented but nothing above it asks for that.",
                       "Only lines under something ending in : move to the right.", edits,
                       "Line it up with the line above", "indent")
        return out("The indentation of this line does not match any line above it.",
                   "Lines that belong together must start with exactly the same number of spaces.", code="indent")
    if word == "else" and re.match(r"\s*else\s+if\b", text):
        m = re.search(r"else\s+if", text)
        return out("Python writes this as elif.", "else if is two words in other languages.",
                   [_edit(line, m.start() + 1, m.end() + 1, "elif")], "Change to elif", "elif")
    if "expected ':'" in msg:
        at = line
        end_col = _code_end(lines[at - 1])
        edits = [_edit(at, end_col + 1, end_col + 1, ":")]
        col = end_col + 1
        return out("A colon : is missing here.",
                   "Lines that start a block (if, for, while, def, class, else...) end with a colon.",
                   edits, "Add the colon", "missing-colon")
    if "instead of '='" in msg:
        hit = re.compile(r"(?<![=<>!+\-*/%&|^:@])=(?!=)").search(text, col - 1)
        edits = [_edit(line, hit.start() + 1, hit.end() + 1, "==")] if hit and word in ("if", "while", "elif") else None
        return out("Use == to compare two things. A single = puts a value into a variable.",
                   "if x == 5: asks a question, x = 5 changes x.", edits, "Change = to ==", "equals")
    if word and not keyword.iskeyword(word) and not keyword.issoftkeyword(word):
        close = difflib.get_close_matches(word, keyword.kwlist, 2, 0.74)
        if len(close) == 1:
            edits = [_edit(line, first.start(1) + 1, first.end(1) + 1, close[0])]
            if _better(lines, edits, line):
                col, end = first.start(1) + 1, first.end(1) + 1
                return out(f"Did you mean {close[0]} instead of {word}?",
                           f"{close[0]} is a Python word and has to be spelled exactly.", edits,
                           f"Change to {close[0]}", "keyword-typo")
    simple = {
        "forgot a comma": ("A comma , seems to be missing around here.", "Items in a list or a call are separated by commas."),
        "cannot assign to": ("The left side of = has to be a name.", "Write name = value, with the variable on the left."),
        "'return' outside function": ("return only works inside a function (def).", "Here there is no function to return from."),
        "outside loop": ("break only works inside a for or while loop.", "There is no loop to leave here."),
        "not properly in loop": ("continue only works inside a for or while loop.", "There is no loop here."),
        "multiple exception types": ("Put brackets around the error types: except (A, B):",
                                     "To give the error a name write except ValueError as e:"),
        "leading zeros": ("A number cannot start with 0.", "Write 7, not 07."),
        "invalid decimal literal": ("A name cannot start with a number, and 2x is not 2*x.", "Use * to multiply."),
        "null bytes": ("This file has invisible zero bytes in it.", "It may be damaged, or not really a text file."),
    }
    for needle, (say, why) in simple.items():
        if needle in msg:
            return out(say, why)
    hint = " (the line starts with " + stripped[:20] + ")" if len(stripped) > 60 else ""
    return out("Python cannot understand this line.",
               f"Python says: {msg}{hint}. Look for a missing bracket, quote, comma or operator, "
               "here or on the line just above.")


def _tabs(line: int, lines: list) -> dict:
    fix = None
    if not any('"""' in x or "'''" in x for x in lines):
        good = []
        for width in (4, 8):
            edits = []
            for i, x in enumerate(lines):
                lead = x[:len(x) - len(x.lstrip(" \t"))]
                if "\t" in lead:
                    edits.append(_edit(i + 1, 1, len(lead) + 1, lead.expandtabs(width)))
            try:
                with warnings.catch_warnings():
                    warnings.simplefilter("ignore")
                    good.append((ast.dump(ast.parse("\n".join(_apply(lines, edits)))), edits))
            except (SyntaxError, ValueError, RecursionError, MemoryError):
                pass
        if good and all(tree == good[0][0] for tree, _ in good):
            fix = _fix("Turn the tabs into spaces", *good[0][1])
    return _problem(line, 1, "error", "tabs", "Tabs and spaces are mixed in the indentation.",
                    "They can look the same but Python counts them differently. Use spaces only.", fix=fix)


# ------------------------------------------------------------------------------------------ names and scopes

class _Scope:
    def __init__(self, kind, parent, node=None):
        self.kind, self.parent, self.node = kind, parent, node
        self.binds, self.globals, self.nonlocals, self.read = {}, set(), set(), set()
        self.opaque = False     # locals()/eval in here: cannot know what is used


class _Bind:
    __slots__ = ("kind", "node", "value", "at", "loops", "tried")

    def __init__(self, kind, node, value, at, loops, tried):
        self.kind, self.node, self.value, self.at, self.loops, self.tried = kind, node, value, at, loops, tried


class _Use:
    __slots__ = ("name", "node", "scope", "loops", "tried")

    def __init__(self, name, node, scope, loops, tried):
        self.name, self.node, self.scope, self.loops, self.tried = name, node, scope, loops, tried


def _end(node):
    return (node.end_lineno, node.end_col_offset)


class _Walk:
    """One pass over the tree: every scope, binding and use, plus what the simple rules need."""

    def __init__(self, tree):
        self.module = _Scope("module", None, tree)
        self.scopes = [self.module]
        self.uses, self.calls, self.attrs, self.compares, self.functions = [], [], [], [], []
        self.imports, self.excepts, self.fstrings, self.printed, self.bare = [], [], [], [], []
        self.blocks, self.strings, self.specs = [], [], set()
        self.members, self.mixes = [], []       # a.b, and two values compared or calculated with
        self.star = self.dynamic = self.evals = False
        self.future = any(isinstance(n, ast.ImportFrom) and n.module == "__future__"
                          and any(a.name == "annotations" for a in n.names) for n in tree.body)
        self.scope, self.loops, self.tried, self.first = self.module, frozenset(), frozenset(), None
        self.body(tree.body)

    def bind(self, name, node, kind, value=None, at=None, scope=None):
        scope = scope or self.scope
        at = self.first or at or _end(node)
        if name in scope.globals:
            scope, at = self.module, (0, 0)     # the function may run at any time
        elif name in scope.nonlocals:
            at = (0, 0)
            outer = scope.parent
            while outer.parent and (outer.kind != "function" or name not in outer.binds):
                outer = outer.parent
            scope = outer
        scope.binds.setdefault(name, []).append(_Bind(kind, node, value, at, self.loops, self.tried))

    def body(self, statements):
        self.blocks.append(statements)
        for node in statements:
            self.visit(node)

    def inside(self, scope, fn):
        saved = self.scope, self.loops
        self.scope, self.loops = scope, frozenset()
        self.scopes.append(scope)
        fn()
        self.scope, self.loops = saved

    def visit(self, node):
        if node is None:
            return
        method = getattr(self, "v_" + type(node).__name__, None)
        if method:
            method(node)
        else:
            for child in ast.iter_child_nodes(node):
                if isinstance(child, ast.stmt):
                    self.visit(child)
                else:
                    self.visit(child)

    def target(self, node, kind, value, at):
        if isinstance(node, ast.Name):
            self.bind(node.id, node, kind, value, at)
        elif isinstance(node, (ast.Tuple, ast.List)):
            for item in node.elts:
                self.target(item, "unpack", None, at)
        elif isinstance(node, ast.Starred):
            self.target(node.value, "unpack", None, at)
        else:
            self.visit(node)

    def v_Name(self, node):
        if isinstance(node.ctx, ast.Store):
            self.bind(node.id, node, "other")
            return
        if node.id in ("exec", "globals", "vars", "locals", "__builtins__"):
            self.dynamic = self.scope.opaque = True
        if node.id == "global_enum":
            self.dynamic = True
        if node.id == "eval":
            self.evals = self.scope.opaque = True
        self.uses.append(_Use(node.id, node, self.scope, self.loops, self.tried))

    def v_IfExp(self, node):
        # the test runs first although it is written in the middle: what it names exists on both sides
        saved, self.first = self.first, (node.lineno, node.col_offset)
        self.visit(node.test)
        self.first = saved
        self.visit(node.body)
        self.visit(node.orelse)

    def v_Assign(self, node):
        self.visit(node.value)
        for target in node.targets:
            self.target(target, "assign", node.value, _end(node))

    def v_AnnAssign(self, node):
        self.visit(node.value)
        if not self.future and self.scope.kind != "function":
            self.visit(node.annotation)
        else:
            self.annotation(node.annotation)
        if node.value is not None or isinstance(node.target, ast.Name):
            self.target(node.target, "assign" if node.value is not None else "declared", node.value, _end(node))
        else:
            self.visit(node.target)

    def v_AugAssign(self, node):
        self.visit(node.value)
        if isinstance(node.target, ast.Name):
            self.uses.append(_Use(node.target.id, node.target, self.scope, self.loops, self.tried))
            self.bind(node.target.id, node.target, "aug", node.value, _end(node))
        else:
            self.visit(node.target)

    def v_NamedExpr(self, node):
        self.visit(node.value)
        scope = self.scope
        while scope.kind == "comp":
            scope = scope.parent
        self.bind(node.target.id, node.target, "walrus", node.value, _end(node), scope)

    def v_Delete(self, node):
        for target in node.targets:
            if isinstance(target, ast.Name):
                self.uses.append(_Use(target.id, target, self.scope, self.loops, self.tried))
                self.bind(target.id, target, "del")
            else:
                self.visit(target)

    def v_Global(self, node):
        self.scope.globals.update(node.names)

    def v_Nonlocal(self, node):
        self.scope.nonlocals.update(node.names)

    def v_For(self, node):
        self.visit(node.iter)
        saved = self.loops
        self.loops = saved | {node}
        self.target(node.target, "loop", None, _end(node.iter))
        self.body(node.body)
        self.loops = saved
        self.body(node.orelse)

    v_AsyncFor = v_For

    def v_While(self, node):
        saved = self.loops
        self.loops = saved | {node}
        self.visit(node.test)
        self.body(node.body)
        self.loops = saved
        self.body(node.orelse)

    def v_If(self, node):
        self.visit(node.test)
        self.body(node.body)
        self.body(node.orelse)

    def v_With(self, node):
        for item in node.items:
            self.visit(item.context_expr)
            if item.optional_vars is not None:
                self.target(item.optional_vars, "with", None, _end(item.context_expr))
        # a context manager may swallow errors, so what follows is like a try
        saved = self.tried
        if any("suppress" in ast.dump(i.context_expr) for i in node.items):
            self.tried = saved | {"NameError", "TypeError", "*"}
        self.body(node.body)
        self.tried = saved

    v_AsyncWith = v_With

    def v_Try(self, node):
        saved, caught = self.tried, {"*"}
        for handler in node.handlers:
            kinds = handler.type
            if kinds is None:
                caught |= {"NameError", "TypeError", "ImportError"}
                continue
            for kind in kinds.elts if isinstance(kinds, ast.Tuple) else [kinds]:
                name = getattr(kind, "id", "")
                if name in ("Exception", "BaseException"):
                    caught |= {"NameError", "TypeError", "ImportError"}
                elif name in ("NameError", "UnboundLocalError"):
                    caught.add("NameError")
                else:
                    caught.add(name)
        self.tried = saved | caught
        self.body(node.body)
        self.tried = saved | {"*"}
        for handler in node.handlers:
            self.visit(handler.type)
            if handler.name:
                self.bind(handler.name, handler, "except", at=(handler.lineno, handler.col_offset))
            if handler.type is None:
                self.excepts.append(handler)
            self.body(handler.body)
        self.body(node.orelse)
        self.body(node.finalbody)
        self.tried = saved

    v_TryStar = v_Try

    def v_MatchAs(self, node):
        self.visit(node.pattern)
        if node.name:
            self.bind(node.name, node, "match")

    def v_MatchStar(self, node):
        if node.name:
            self.bind(node.name, node, "match")

    def v_MatchMapping(self, node):
        for child in [*node.keys, *node.patterns]:
            self.visit(child)
        if node.rest:
            self.bind(node.rest, node, "match")

    def v_match_case(self, node):
        self.visit(node.pattern)
        self.visit(node.guard)
        self.body(node.body)

    def v_Import(self, node):
        for alias in node.names:
            name = alias.asname or alias.name.split(".")[0]
            self.bind(name, node, "import")
            self.imports.append((node, alias, name, self.scope, self.tried))

    def v_ImportFrom(self, node):
        for alias in node.names:
            if alias.name == "*":
                self.star = True
                continue
            name = alias.asname or alias.name
            self.bind(name, node, "import")
            self.imports.append((node, alias, name, self.scope, self.tried))

    def annotation(self, node):
        """Not evaluated (or lazily): the names count as used, but are never called missing."""
        if node is None:
            return
        for sub in ast.walk(node):
            if isinstance(sub, ast.Name):
                self.strings.append(sub.id)
            elif isinstance(sub, ast.Constant) and isinstance(sub.value, str):
                self.strings.append(sub.value)

    def typed(self, node, fn):
        """Python 3.12 type parameters live in a scope of their own around the def or class."""
        params = getattr(node, "type_params", None)
        if not params:
            return fn()
        scope = _Scope("typeparams", self.scope)

        def run():
            for p in params:
                self.bind(p.name, p, "param", at=(0, 0))
                self.annotation(getattr(p, "bound", None))
            fn()
        self.inside(scope, run)

    def arguments(self, args):
        return [a for a in [*args.posonlyargs, *args.args, args.vararg, *args.kwonlyargs, args.kwarg] if a]

    def v_FunctionDef(self, node):
        for d in node.decorator_list:
            self.visit(d)
        for d in [*node.args.defaults, *node.args.kw_defaults]:
            self.visit(d)
        self.functions.append((node, self.scope))
        holder = self.scope

        def build():
            for note in [a.annotation for a in self.arguments(node.args)] + [node.returns]:
                if self.future:
                    self.annotation(note)
                else:
                    self.visit(note)
            scope = _Scope("function", self.scope, node)

            def run():
                for a in self.arguments(node.args):
                    self.bind(a.arg, a, "param", at=(0, 0))
                self.body(node.body)
            self.inside(scope, run)
        self.typed(node, build)
        self.bind(node.name, node, "def", scope=holder)

    v_AsyncFunctionDef = v_FunctionDef

    def v_Lambda(self, node):
        for d in [*node.args.defaults, *node.args.kw_defaults]:
            self.visit(d)

        def run():
            for a in self.arguments(node.args):
                self.bind(a.arg, a, "param", at=(0, 0))
            self.visit(node.body)
        self.inside(_Scope("function", self.scope, node), run)

    def v_ClassDef(self, node):
        for d in node.decorator_list:
            self.visit(d)
        holder = self.scope

        def build():
            for b in [*node.bases, *(k.value for k in node.keywords)]:
                self.visit(b)
            scope = _Scope("class", self.scope, node)

            def run():
                for name in ("__module__", "__qualname__", "__doc__", "__firstlineno__"):
                    self.bind(name, node, "param", at=(0, 0))
                self.body(node.body)
            self.inside(scope, run)
        self.typed(node, build)
        self.bind(node.name, node, "class", scope=holder)

    def v_TypeAlias(self, node):
        self.bind(node.name.id, node, "other")
        self.annotation(node.value)

    def comprehension(self, node, *values):
        first = node.generators[0]
        self.visit(first.iter)

        def run():
            self.loops = frozenset({node})
            for i, gen in enumerate(node.generators):
                if i:
                    self.visit(gen.iter)
                self.target(gen.target, "loop", None, (0, 0))
                for test in gen.ifs:
                    self.visit(test)
            for value in values:
                self.visit(value)
        self.inside(_Scope("comp", self.scope, node), run)

    def v_ListComp(self, node):
        self.comprehension(node, node.elt)

    v_SetComp = v_GeneratorExp = v_ListComp

    def v_DictComp(self, node):
        self.comprehension(node, node.key, node.value)

    def v_Call(self, node):
        self.calls.append((node, self.scope, self.tried))
        if isinstance(node.func, ast.Name) and node.func.id in ("print", "input"):
            self.printed.extend((a, self.scope) for a in node.args)
        for child in ast.iter_child_nodes(node):
            self.visit(child)

    def v_Attribute(self, node):
        if node.attr == "global_enum":
            self.dynamic = True
        self.attrs.append((node, self.scope))
        self.members.append((node, self.scope, self.tried))
        if node.attr in ("__dict__", "__code__"):
            self.dynamic = True
        if node.attr == "_convert_":
            self.dynamic = True     # enum puts names into the module
        self.visit(node.value)

    def v_Compare(self, node):
        self.compares.append(node)
        left = node.left
        for op, right in zip(node.ops, node.comparators):
            self.mixes.append((node, op, left, right, self.scope, self.tried))
            left = right
        for child in ast.iter_child_nodes(node):
            self.visit(child)

    def v_BinOp(self, node):
        self.mixes.append((node, node.op, node.left, node.right, self.scope, self.tried))
        self.visit(node.left)
        self.visit(node.right)

    def v_Expr(self, node):
        if isinstance(node.value, (ast.Attribute, ast.Name)):
            self.bare.append((node.value, self.scope, self.tried))
        if not isinstance(node.value, ast.Constant):      # docstrings are not uses
            self.visit(node.value)

    def v_Constant(self, node):
        if isinstance(node.value, str) and len(node.value) < 200:
            self.strings.append(node.value)

    def v_JoinedStr(self, node):
        if node not in self.specs:
            self.fstrings.append(node)
        for value in node.values:
            if isinstance(value, ast.FormattedValue):
                self.visit(value.value)
                if value.format_spec is not None:
                    self.specs.add(value.format_spec)
                    self.visit(value.format_spec)


# ------------------------------------------------------------------------------------------ the rules

def _owner(walk, name, scope):
    """The scope a name is looked up in, or None for builtins and unknown."""
    if name in scope.globals:
        return walk.module if name in walk.module.binds else None
    start, cur = scope, scope
    while cur:
        hidden = cur.kind == "class" and cur is not start and start.kind not in ("comp", "typeparams")
        if not hidden and name in cur.binds:
            return cur
        cur = cur.parent
    return None


def _module_of(walk, node, scope):
    """'random' when the node is a name that can only be the module random, else None."""
    owner = _owner(walk, node.id, scope) if isinstance(node, ast.Name) else None
    if not owner or walk.star or walk.dynamic:
        return None
    found = set()
    for b in owner.binds[node.id]:
        if b.kind != "import" or not isinstance(b.node, ast.Import):
            return None
        for alias in b.node.names:
            if alias.asname == node.id:
                found.add(alias.name)
            elif not alias.asname and alias.name.split(".")[0] == node.id:
                found.add(node.id)
    return found.pop() if len(found) == 1 else None


def _typed_in(walk, node, scope):
    """Is this input(), or a name that only ever holds what input() gave?"""
    if isinstance(node, ast.Name):
        owner = _owner(walk, node.id, scope)
        return bool(owner) and all(b.kind in ("assign", "walrus") and isinstance(b.value, ast.Call)
                                   and _typed_in(walk, b.value, owner) for b in owner.binds[node.id])
    return isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "input"


def _kind_of(walk, node, scope, depth=0):
    """'str', 'list', 'dict', 'set', 'tuple', 'num' when it is obvious what the value is, else None."""
    if isinstance(node, ast.Constant):
        v = node.value
        return "str" if isinstance(v, str) else "num" if type(v) in (int, float) else None
    if isinstance(node, ast.JoinedStr):
        return "str"
    for types, kind in (((ast.List, ast.ListComp), "list"), ((ast.Dict, ast.DictComp), "dict"),
                        ((ast.Set, ast.SetComp), "set"), (ast.Tuple, "tuple")):
        if isinstance(node, types):
            return kind
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Name):
        name = node.func.id
        if name in ("list", "dict", "set", "str", "input") and _owner(walk, name, scope) is None and not walk.star:
            return "str" if name == "input" else name
        if name in ("int", "float", "len") and _owner(walk, name, scope) is None and not walk.star:
            return "num"
        return None
    if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
        if node.func.attr in ("randint", "randrange") and _module_of(walk, node.func.value, scope) == "random":
            return "num"
        return None
    if isinstance(node, ast.Name) and depth == 0:
        owner = _owner(walk, node.id, scope)
        if not owner or walk.star or walk.dynamic or owner.kind == "class":
            return None
        kinds = set()
        for b in owner.binds[node.id]:
            if b.kind in ("assign", "walrus"):
                kinds.add(_kind_of(walk, b.value, owner, 1))
            elif b.kind != "aug":
                return None
        return kinds.pop() if len(kinds) == 1 else None
    return None


class _Checker:
    def __init__(self, source, lines, folder, workspace, name):
        self.source, self.lines, self.folder, self.workspace, self.name = source, lines, folder, workspace, name
        self.problems = []

    def col(self, line, offset):
        return len(self.lines[line - 1].encode("utf-8", "replace")[:offset].decode("utf-8", "replace")) + 1

    def span(self, node):
        col = self.col(node.lineno, node.col_offset)
        end = self.col(node.lineno, node.end_col_offset) if node.end_lineno == node.lineno else None
        return node.lineno, col, end

    def add(self, node, level, code, say, why, fix=None):
        line, col, end = self.span(node)
        self.problems.append(_problem(line, col, level, code, say, why, end, fix))

    def run(self, tree):
        self.walk = walk = _Walk(tree)
        for use in walk.uses:
            owner = _owner(walk, use.name, use.scope)
            if owner:
                owner.read.add(use.name)
        self.undefined()
        self.unused()
        self.arguments()
        self.methods()
        self.members()
        self.compares()
        self.mixes()
        self.defaults()
        self.style()
        self.shadowed()
        self.modules(tree)

    # -- names ---------------------------------------------------------------------------------

    def rename(self, node, new):
        line, col, end = self.span(node)
        return _fix(f"Change to {new}", _edit(line, col, end, new)) if end else None

    def undefined(self):
        walk, seen = self.walk, set()
        if walk.star or walk.dynamic or "sys.modules[__name__]" in self.source:
            return
        # code that asks which Python it runs on may name things only the old one has
        old = _PYTHON2 if re.search(r"version_info|\bPY[23]\b|python_version", self.source) else ()
        for use in walk.uses:
            if "NameError" in use.tried or use.name in old:
                continue
            name, owner = use.name, _owner(walk, use.name, use.scope)
            if owner:
                self.early(use, owner, seen)
                continue
            if name in _BUILTINS or name == "__class__" or (use.scope, name) in seen:
                continue
            seen.add((use.scope, name))
            self.missing(use)

    def missing(self, use):
        walk, name, node = self.walk, use.name, use.node
        visible, cur = set(), use.scope
        while cur:
            if cur.kind != "class" or cur is use.scope:
                visible.update(cur.binds)
            cur = cur.parent
        method = use.scope.kind == "function" and use.scope.parent and use.scope.parent.kind == "class"
        if method and any(a.attr == name and isinstance(a.value, ast.Name) and a.value.id == "self"
                          for a, _ in walk.attrs):
            self.add(node, "error", "undefined-name", f"'{name}' is not defined. Did you mean self.{name}?",
                     "Inside a class, the object's own values are reached through self.",
                     self.rename(node, "self." + name))
            return
        if name in _STDLIB and name not in visible and any(a.value is node for a, _ in walk.attrs):
            fix = _fix(f"Add import {name}", _edit(*self.import_spot(), f"import {name}\n"))
            self.add(node, "error", "undefined-name", f"'{name}' is used but never imported.",
                     f"Add import {name} at the top of the file.", fix)
            return
        pool = sorted(visible | {b for b in _BUILTINS if not b.startswith("_")})
        close = difflib.get_close_matches(name, pool, 2, 0.75) if len(name) < 60 else []
        same = [p for p in pool if p.lower() == name.lower()]
        best = same[0] if same else close[0] if close else None
        sure = best and len(name) >= 3 and (len(same) == 1 or (
            len(close) == 1 and difflib.SequenceMatcher(None, name, best).ratio() >= 0.8))
        say = f"'{name}' is not defined." + (f" Did you mean '{best}'?" if best else "")
        why = ("Python knows a name only after you give it a value, define it or import it. "
               "Check the spelling; capital letters matter. Text needs quotes around it.")
        self.add(node, "error", "undefined-name", say, why, self.rename(node, best) if sure else None)

    def import_spot(self):
        """Where a new import line goes: before the first code, after comments and the docstring."""
        body = self.walk.module.node.body
        i = 0
        if body and isinstance(body[0], ast.Expr) and isinstance(body[0].value, ast.Constant):
            i = 1
        while i < len(body) and isinstance(body[i], ast.ImportFrom) and body[i].module == "__future__":
            i += 1
        if i < len(body):
            line = min([body[i].lineno] + [d.lineno for d in getattr(body[i], "decorator_list", [])])
        else:
            line = 1
        return line, 1, 1

    def early(self, use, owner, seen):
        """Used before it gets a value on every possible path."""
        name, scope, node = use.name, use.scope, use.node
        if owner is not scope or scope.kind not in ("module", "function") or (scope, name) in seen \
                or os.path.basename(self.name) == "__init__.py":     # importing a submodule binds its name
            return
        if scope.kind == "module" and (name in _BUILTINS or name in scope.globals):
            return
        at = (node.lineno, node.col_offset)
        binds = scope.binds[name]
        if any(b.at <= at or b.loops & use.loops for b in binds):
            return
        if all(b.kind == "declared" for b in binds):
            return
        seen.add((scope, name))
        outer = scope.kind == "function" and name in self.walk.module.binds
        fix = None
        if outer and scope.node is not None and hasattr(scope.node, "body") and isinstance(scope.node.body, list):
            body = scope.node.body
            first = body[1] if len(body) > 1 and isinstance(body[0], ast.Expr) \
                and isinstance(body[0].value, ast.Constant) else body[0]
            line, col, _ = self.span(first)
            indent = self.lines[line - 1][:col - 1]
            aug = any(b.kind == "aug" for b in binds)
            if aug and not indent.strip() and line > scope.node.lineno:
                fix = _fix(f"Add global {name}", _edit(line, 1, 1, f"{indent}global {name}\n"))
        why = (f"This function gives '{name}' a value further down, so Python treats it as the function's own. "
               f"To change the '{name}' outside the function, write global {name} first." if outer
               else "Python reads the file from top to bottom: give it a value before using it.")
        self.add(node, "error", "used-before-set", f"'{name}' is used before it has a value.", why, fix)

    def unused(self):
        walk = self.walk
        if walk.star or walk.dynamic or walk.evals:
            return
        words = set()
        for text in walk.strings:
            words.update(re.findall(r"[A-Za-z_]\w*", text))
        package = os.path.basename(self.name) == "__init__.py"
        for node, alias, name, scope, tried in walk.imports:
            if package or tried or name.startswith("_") or alias.asname == alias.name or name in words \
                    or getattr(node, "module", None) == "__future__" or scope.kind == "class":
                continue
            if name in scope.read or (scope is walk.module and name in self.all_names()):
                continue
            if any(b.kind != "import" for b in scope.binds.get(name, ())):
                continue
            self.add(node, "tip", "unused-import", f"'{name}' is imported but never used.",
                     "You can remove it to keep the file tidy.")
        for scope in walk.scopes:
            if scope.kind != "function" or scope.opaque:
                continue
            for name, binds in scope.binds.items():
                if name.startswith("_") or name in scope.read or name in scope.nonlocals:
                    continue
                if all(b.kind == "assign" for b in binds):
                    self.add(binds[0].node, "tip", "unused-variable", f"'{name}' gets a value but is never used.",
                             "Maybe you meant to use it, or it is left over.")

    def all_names(self):
        return {s for s in self.walk.strings if s.isidentifier()}

    # -- calls ---------------------------------------------------------------------------------

    def arguments(self):
        walk = self.walk
        if walk.star or walk.dynamic:
            return
        touched = {a.value.id for a, _ in walk.attrs
                   if isinstance(a.ctx, ast.Store) and isinstance(a.value, ast.Name)}
        plain = {}
        for node, holder in walk.functions:
            args = node.args
            if (holder is walk.module and node in walk.module.node.body and not node.decorator_list
                    and not args.vararg and not args.kwarg and node.name not in touched
                    and len(walk.module.binds.get(node.name, ())) == 1):
                plain[node.name] = node
        for call, scope, tried in walk.calls:
            func = call.func
            if "TypeError" in tried or not isinstance(func, ast.Name) or func.id not in plain \
                    or _owner(walk, func.id, scope) is not walk.module \
                    or any(isinstance(a, ast.Starred) for a in call.args) or any(k.arg is None for k in call.keywords):
                continue
            node, args = plain[func.id], plain[func.id].args
            positional = [a.arg for a in [*args.posonlyargs, *args.args]]
            keywords = [a.arg for a in [*args.args, *args.kwonlyargs]]
            given = [k.arg for k in call.keywords]
            where = f"{node.name}() is defined on line {node.lineno}."

            def bad(say, why=where):
                self.add(call, "error", "wrong-arguments", say, why)
            if len(call.args) > len(positional):
                bad(f"{node.name}() takes {_count(len(positional))} but gets {len(call.args)} here.")
                continue
            unknown = [g for g in given if g not in keywords]
            if unknown:
                bad(f"{node.name}() has no setting called '{unknown[0]}'.")
                continue
            twice = [g for g in given if g in positional[:len(call.args)]]
            if twice:
                bad(f"{node.name}() gets '{twice[0]}' twice.")
                continue
            need = positional[:len(positional) - len(args.defaults)][len(call.args):]
            need += [a.arg for a, d in zip(args.kwonlyargs, args.kw_defaults) if d is None]
            lost = [n for n in need if n not in given]
            if lost:
                bad(f"{node.name}() needs a value for '{lost[0]}'" + (f" and {len(lost) - 1} more." if lost[1:] else "."))

    def methods(self):
        walk = self.walk
        for node, scope in walk.attrs:
            if not isinstance(node.ctx, ast.Load):
                continue
            kind = _kind_of(walk, node.value, scope)
            if kind not in _TYPES or hasattr(_TYPES[kind], node.attr):
                continue
            known = _OTHER_NAMES.get(kind, {})
            low = node.attr.lower()
            if low in known:
                best = known[low]
            else:
                close = difflib.get_close_matches(node.attr, [m for m in dir(_TYPES[kind]) if m[0] != "_"], 1, 0.7)
                if not close:
                    continue
                best = close[0]
            line, col, end = self.span(node)
            fix = None
            if best and end:
                fix = _fix(f"Change to {best}", _edit(line, end - len(node.attr), end, best))
            self.problems.append(_problem(
                line, col, "error", "wrong-method",
                f"{_KIND_WORDS[kind].capitalize()} has no '{node.attr}'." + (f" Did you mean '{best}'?" if best else ""),
                f"This value is {_KIND_WORDS[kind]}." + (" Use len(x) for the length." if low in ("length", "size") else ""),
                end, fix))
        for node, scope, tried in walk.bare:
            if "*" in tried:
                continue
            if isinstance(node, ast.Attribute):
                if node.attr not in _NEEDS_CALL:
                    continue
                name = node.attr
            else:
                owner = _owner(walk, node.id, scope)
                binds = owner.binds[node.id] if owner else []
                if owner and not (len(binds) == 1 and binds[0].kind == "def" and not binds[0].node.args.args):
                    continue
                if not owner and node.id not in ("print", "input", "exit", "quit"):
                    continue
                name = node.id
            line, col, end = self.span(node)
            fix = _fix("Add ()", _edit(line, end, end, "()")) if end else None
            self.problems.append(_problem(line, col, "warning", "not-called", f"'{name}' is not run without ().",
                                          "Naming a function does nothing; the brackets run it.", end, fix))

    def real_module(self, name):
        """A standard module that is safe to look into, unless a file here has taken its name."""
        if name not in _LOOK_INTO or any(os.path.exists(os.path.join(self.folder, name + end)) for end in (".py", "")):
            return None
        return importlib.import_module(name)

    def members(self):
        """random.randit(1, 6), from math import squareroot"""
        walk = self.walk
        found = []
        for node, scope, tried in walk.members:
            name = _module_of(walk, node.value, scope)
            if name and "AttributeError" not in tried and "*" not in tried:
                found.append((node, name, node.attr, node.end_col_offset))
        given = {n.attr for n, _, _ in walk.members if not isinstance(n.ctx, ast.Load)}
        for node, alias, _, _, tried in walk.imports:
            if isinstance(node, ast.ImportFrom) and not node.level and "ImportError" not in tried and "*" not in tried:
                found.append((alias, node.module, alias.name, None))
        for node, name, attr, tail in found:
            module = self.real_module(name)
            if module is None or hasattr(module, attr) or attr in given:
                continue
            if hasattr(module, "__path__") and importlib.util.find_spec(f"{name}.{attr}"):    # collections.abc
                continue
            close = difflib.get_close_matches(attr, [m for m in dir(module) if m[0] != "_"], 1, 0.7)
            line, col, end = self.span(node)
            fix = None
            if close and end:
                start = end - len(attr) if tail else col
                fix = _fix(f"Change to {close[0]}", _edit(line, start, start + len(attr), close[0]))
            self.problems.append(_problem(
                line, col, "error", "no-such-member",
                f"The module {name} has no '{attr}'." + (f" Did you mean '{close[0]}'?" if close else ""),
                "Python stops here with an error when it gets to this line.", end, fix))

    def mixes(self):
        """age = input() and then age > 18: a text is never a number until int() makes it one."""
        walk = self.walk
        for node, op, left, right, scope, tried in walk.mixes:
            if "TypeError" in tried or "*" in tried:
                continue
            equal = isinstance(op, (ast.Eq, ast.NotEq))
            order = isinstance(op, (ast.Lt, ast.LtE, ast.Gt, ast.GtE))
            maths = isinstance(op, (ast.Sub, ast.Div, ast.FloorDiv, ast.Pow))
            if not (equal or order or maths or isinstance(op, ast.Add)):
                continue
            sides = [(side, _kind_of(walk, side, scope)) for side in (left, right)]
            kinds = [kind for _, kind in sides]
            if sorted(map(str, kinds)) != ["num", "str"] and not (maths and kinds == ["str", "str"]):
                continue
            texts = [side for side, kind in sides if kind == "str"]
            edits, label = [], ""
            if all(_typed_in(walk, side, scope) for side in texts):
                whole = not any(isinstance(side, ast.Constant) and isinstance(side.value, float) for side, _ in sides)
                turn = "int" if whole else "float"
                edits, label = [(side, turn) for side in texts], f"Turn it into a number with {turn}()"
                say = "This is text, because input() always gives text."
                why = f"Text and numbers do not mix, even when somebody types 5. {turn}() makes it a number."
            else:
                say = "This mixes a text with a number."
                why = "Python cannot do that. str() makes a number into text, int() makes a text into a number."
                if isinstance(op, ast.Add):
                    edits = [(side, "str") for side, kind in sides if kind == "num"]
                    label = "Turn the number into text with str()"
            if equal:
                say += " It is never equal to a number."
            spots = [(self.span(side), turn) for side, turn in edits]
            fix = None
            if spots and all(end for (_, _, end), _ in spots):
                fix = _fix(label, *(e for (line, col, end), turn in spots
                                    for e in (_edit(line, col, col, turn + "("), _edit(line, end, end, ")"))))
            self.add(node, "warning" if equal else "error", "text-number", say, why, fix)

    def compares(self):
        for node in self.walk.compares:
            left = node.left
            for op, right in zip(node.ops, node.comparators):
                if isinstance(op, (ast.Is, ast.IsNot)) and any(map(_literal, (left, right))):
                    word, new = ("is not", "!=") if isinstance(op, ast.IsNot) else ("is", "==")
                    fix = None
                    if left.end_lineno == right.lineno:
                        a = self.col(left.end_lineno, left.end_col_offset)
                        b = self.col(right.lineno, right.col_offset)
                        hit = re.search(r"\bis(\s+not)?\b", self.lines[right.lineno - 1][a - 1:b - 1])
                        if hit:
                            fix = _fix(f"Use {new}", _edit(right.lineno, a + hit.start(), a + hit.end(), new))
                    self.add(node, "warning", "is-literal", f"Use {new} here, not '{word}'.",
                             "'is' asks whether two things are the very same object, not whether they are equal.", fix)
                left = right

    def defaults(self):
        changes = {"append", "extend", "insert", "add", "update", "setdefault"}
        for node, _ in self.walk.functions:
            args = node.args
            positional = [*args.posonlyargs, *args.args]
            pairs = list(zip(positional[len(positional) - len(args.defaults):], args.defaults))
            pairs += [(a, d) for a, d in zip(args.kwonlyargs, args.kw_defaults) if d is not None]
            for arg, value in pairs:
                empty = isinstance(value, (ast.List, ast.Dict, ast.Set)) or (
                    isinstance(value, ast.Call) and getattr(value.func, "id", "") in ("list", "dict", "set"))
                name = arg.arg
                if not empty or name.startswith("_") or re.search("cache|memo|seen|registry", name):
                    continue
                body = [sub for stmt in node.body for sub in ast.walk(stmt)]
                if any(isinstance(s, ast.Name) and s.id == name and isinstance(s.ctx, ast.Store) for s in body):
                    continue
                if any(isinstance(s, ast.Call) and isinstance(s.func, ast.Attribute) and s.func.attr in changes
                       and isinstance(s.func.value, ast.Name) and s.func.value.id == name for s in body):
                    self.add(value, "warning", "shared-default",
                             f"The default for '{name}' is shared between all calls.",
                             f"It is made only once, so what one call adds is still there in the next. "
                             f"Use {name}=None and make a new one inside the function.")

    # -- smaller things ------------------------------------------------------------------------

    def style(self):
        walk = self.walk
        for handler in walk.excepts:
            if not any(isinstance(s, ast.Raise) for h in handler.body for s in ast.walk(h)):
                line, col, _ = self.span(handler)
                self.problems.append(_problem(line, col, "tip", "bare-except", "This 'except:' hides every error.",
                                              "Even spelling mistakes disappear. Name what you expect, e.g. except ValueError:"))
        for block in walk.blocks:
            for stmt, after in zip(block, block[1:]):
                if isinstance(stmt, (ast.Return, ast.Raise, ast.Break, ast.Continue)):
                    # "return; yield" is how an empty generator is written
                    if not any(isinstance(s, (ast.Yield, ast.YieldFrom)) for s in ast.walk(after)):
                        word = type(stmt).__name__.lower()
                        self.add(after, "warning", "unreachable", "This line can never run.",
                                 f"The {word} just above always leaves first. Check the indentation.")
                    break
        for node in walk.fstrings:
            if not any(isinstance(v, ast.FormattedValue) for v in node.values):
                self.add(node, "tip", "f-without-braces", "This f-string has no {braces}.",
                         "The f is only needed to put values into the text with {name}.")
        for node, scope in walk.printed:
            if isinstance(node, ast.Constant) and isinstance(node.value, str) and "{{" not in node.value:
                for name in re.findall(r"\{([A-Za-z_]\w*)(?:\.\w+)?\}", node.value):
                    owner = _owner(walk, name, scope)
                    at = (node.lineno, node.col_offset)
                    if owner and (owner is not scope or any(b.at <= at for b in owner.binds[name])):
                        line, col, end = self.span(node)
                        quoted = self.lines[line - 1][col - 1:col]
                        fix = _fix("Add the f", _edit(line, col, col, "f")) if quoted in ("'", '"') else None
                        self.problems.append(_problem(line, col, "tip", "missing-f",
                                                      f"Did you forget the f before this text? {{{name}}} is printed as it is.",
                                                      "f\"...{name}\" puts the value into the text.", end, fix))
                        break

    def shadowed(self):
        walk, seen = self.walk, set()
        for call, scope, tried in walk.calls:
            func = call.func
            if "TypeError" in tried or not isinstance(func, ast.Name) or func.id not in dir(builtins) \
                    or func.id in seen or walk.star or walk.dynamic:
                continue
            owner = _owner(walk, func.id, scope)
            if not owner or owner.kind == "class":
                continue
            binds = owner.binds[func.id]
            kinds = [_kind_of(walk, b.value, owner, 1) if b.kind == "assign" else None for b in binds]
            if not all(kinds) or not any(b.at <= (func.lineno, func.col_offset) for b in binds):
                continue
            seen.add(func.id)
            self.add(func, "error", "shadowed-builtin",
                     f"'{func.id}' is now your variable, so {func.id}() no longer works.",
                     f"Line {binds[0].node.lineno} gave the name {func.id} to your own value. "
                     f"Rename that variable, for example to my_{func.id}.")

    def modules(self, tree):
        if not self.folder:
            return
        folder = os.path.realpath(self.folder)
        stdlib = os.path.realpath(sysconfig.get_paths()["stdlib"])
        own_path = "sys.path" in self.source or "addsitedir" in self.source
        package = os.path.isfile(os.path.join(folder, "__init__.py"))
        done = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                names = [a.name.split(".")[0] for a in node.names]
            elif isinstance(node, ast.ImportFrom) and not node.level and node.module:
                names = [node.module.split(".")[0]]
            else:
                continue
            for name in names:
                if name in done:
                    continue
                local = os.path.isfile(os.path.join(folder, name + ".py"))
                if local and name in _STDLIB and name not in _UNSHADOWABLE and not package \
                        and not (folder + os.sep).startswith(stdlib + os.sep):
                    done.add(name)
                    self.add(node, "warning", "shadows-module",
                             f"Your file {name}.py is used instead of Python's own '{name}'.",
                             f"Python looks in your folder first. Rename your {name}.py to something else.")
                    continue
                # only plain top-of-file imports: the others are often optional on purpose
                if node not in tree.body or own_path or name in _ELSEWHERE or name in sys.builtin_module_names:
                    continue
                done.add(name)
                if not self.available(name, folder):
                    why = ("It is part of Python, but this device does not include it." if name in _STDLIB
                           else "Check the spelling, or install it with the Packages screen (pip install).")
                    self.add(node, "warning", "not-installed", f"The module '{name}' is not installed here.", why)

    def available(self, name, folder):
        root = os.path.realpath(self.workspace) if self.workspace else folder
        place = folder
        for _ in range(20):
            if os.path.exists(os.path.join(place, name)) or os.path.exists(os.path.join(place, name + ".py")) \
                    or os.path.exists(os.path.join(place, "src", name)):
                return True
            if place == root or os.path.dirname(place) == place:
                break
            place = os.path.dirname(place)
        try:
            return name in sys.modules or importlib.util.find_spec(name) is not None
        except Exception:  # noqa: BLE001 - a finder in a bad mood is no reason to raise an alarm
            return True


def _literal(node):
    if isinstance(node, ast.Constant):
        return isinstance(node.value, (str, bytes, int, float)) and not isinstance(node.value, bool)
    return isinstance(node, (ast.List, ast.Dict, ast.Set)) or (isinstance(node, ast.Tuple) and bool(node.elts))


def _count(n):
    return "no values" if not n else "1 value" if n == 1 else f"at most {n} values"


# ------------------------------------------------------------------------------------------ the whole check

def check_source(data, name: str = "script.py", folder: str = "", workspace: str = "") -> list:
    """Problems in the source (bytes or str), errors first. Never raises."""
    if isinstance(data, bytes):
        try:
            encoding = tokenize.detect_encoding(io.BytesIO(data).readline)[0]
            source = data.decode("utf-8-sig" if encoding == "utf-8" else encoding)
        except (SyntaxError, UnicodeError, LookupError):
            line = 1
            try:
                data.decode("utf-8")
            except UnicodeDecodeError as error:
                line = data[:error.start].count(b"\n") + 1
            return [_problem(line, 1, "error", "encoding", "This file is not saved as UTF-8 text.",
                             "It has characters Python cannot read. Save it again with UTF-8 encoding.")]
    else:
        source = data.lstrip("\ufeff").encode("utf-8", "replace").decode("utf-8")
    source = source.replace("\r\n", "\n").replace("\r", "\n")
    lines = source.split("\n")
    checker = _Checker(source, lines, folder, workspace, name)
    try:
        if "\0" in source:
            line = source[:source.index("\0")].count("\n") + 1
            return [_problem(line, 1, "error", "syntax", "This file has invisible zero bytes in it.",
                             "It may be damaged, or not really a text file.")]
        error = _compile(source)
        if error:
            return [_syntax(error, lines)]
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            tree = ast.parse(source)
        checker.run(tree)
    except (RecursionError, MemoryError):
        return [_problem(1, 1, "tip", "too-complex", "This code is nested too deeply to check.",
                         "Python itself may struggle with it too.")]
    except Exception:  # noqa: BLE001 - a slip in one rule must not take the answer away
        pass
    order = {"error": 0, "warning": 1, "tip": 2}
    checker.problems.sort(key=lambda p: (order[p["level"]], p["line"], p["col"]))
    return checker.problems[:MAX_PROBLEMS]


def _inside(workspace: str, path) -> str:
    root = os.path.realpath(workspace)
    full = os.path.realpath(os.path.join(root, str(path)))
    if not full.startswith(os.path.join(root, "")):
        raise _Problem("That file is outside your workspace.")
    # hidden folders hold the app's own things, such as the AI keys: an answer shows lines of the file
    asked = str(path).replace("\\", "/").split("/") + os.path.relpath(full, root).split(os.sep)
    if any(part.startswith(".") and part not in (".", "..") for part in asked):
        raise _Problem("Hidden files are left alone.")
    if not os.path.isfile(full):
        raise _Problem(f"There is no file called {path}.")
    return full


def _bytes(full: str) -> bytes:
    if os.path.getsize(full) > MAX_BYTES:
        raise _Problem("That file is too big to check.")
    with open(full, "rb") as handle:
        return handle.read()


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


def _preview(lines: list, edits: list) -> list:
    """[[line number, the line now, what it becomes]] for the first few lines a fix changes."""
    out = []
    for number in sorted({e["line"] for e in edits})[:5]:
        old = lines[number - 1]
        mine = [dict(e, line=1, end_line=1) for e in edits if e["line"] == number]
        out.append([number, old[:400], "\n".join(_apply([old], mine))[:400]])
    return out


def _check(body: dict, workspace: str) -> dict:
    started = time.perf_counter()
    path = body.get("path")
    sha, folder = None, ""
    if path:
        full = _inside(workspace, path)
        data, name, folder = _bytes(full), str(path).replace("\\", "/"), os.path.dirname(full)
        sha = hashlib.sha256(data).hexdigest()
    else:
        data = body.get("code")
        if not isinstance(data, str) or not data.strip():
            raise _Problem("There is no code to check.")
        if len(data) > MAX_BYTES:
            raise _Problem("That code is too long to check.")
        name = os.path.basename(str(body.get("name") or "")) or "script.py"
        folder = os.path.realpath(workspace)
    problems = check_source(data, name, folder, workspace)
    text = data.decode("utf-8-sig", "replace") if isinstance(data, bytes) else data.lstrip("\ufeff")
    lines = re.split("\r\n|\r|\n", text)
    for p in problems:    # the page shows the line, and the fix before and after
        p["text"] = lines[p["line"] - 1][:400] if p["line"] <= len(lines) else ""
        if "fix" in p:
            p["fix"]["preview"] = _preview(lines, p["fix"]["edits"])
    out = {"ok": True, "name": name, "problems": problems, "took_ms": int((time.perf_counter() - started) * 1000)}
    if sha:
        out["sha"] = sha
    return out


def _write_fix(body: dict, workspace: str) -> dict:
    full = _inside(workspace, body.get("path"))
    data = _bytes(full)
    if hashlib.sha256(data).hexdigest() != body.get("sha"):
        raise _Problem("The file changed since it was checked. Check it again first.")
    bom = data.startswith(b"\xef\xbb\xbf")
    try:
        text = data[3 if bom else 0:].decode("utf-8")
    except UnicodeDecodeError:
        raise _Problem("That file is not UTF-8 text, so it was left alone.")
    parts = re.split("(\r\n|\r|\n)", text)
    lines, ends = parts[0::2], parts[1::2]
    usual = max(("\r\n", "\n", "\r"), key=ends.count) if ends else "\n"
    edits = body.get("edits")
    if not isinstance(edits, list) or not edits:
        raise _Problem("There is nothing to change.")
    try:
        out = []
        start = 0
        # edits touch few lines: the others keep their own line endings
        spans = sorted((int(e["line"]), int(e["end_line"])) for e in edits)
        new = _apply(lines, edits)
        first, last = spans[0][0], max(b for _, b in spans)
        grown = len(new) - len(lines)
        for i, line in enumerate(new):
            if i < first - 1:
                end = ends[i] if i < len(ends) else ""
            elif i >= last - 1 + grown:
                end = ends[i - grown] if i - grown < len(ends) else ""
            else:
                old = i if grown == 0 else start
                end = ends[old] if old < len(ends) else usual
            out.append(line + end)
    except (ValueError, KeyError, TypeError):
        raise _Problem("That change does not fit the file any more. Check it again.")
    result = (b"\xef\xbb\xbf" if bom else b"") + "".join(out).encode("utf-8")
    handle, temp = tempfile.mkstemp(dir=os.path.dirname(full), prefix=".check-")
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(result)
        try:
            os.chmod(temp, os.stat(full).st_mode & 0o777)
        except OSError:
            pass
        import pycmd_history

        pycmd_history.put_in_place(temp, full)
    finally:
        if os.path.exists(temp):
            os.remove(temp)
    return {"ok": True, "sha": hashlib.sha256(result).hexdigest()}


def api(op: str, body: dict, workspace: str) -> dict:
    """What the Check page asks for. Never raises."""
    body = body if isinstance(body, dict) else {}
    try:
        if op == "files":
            return {"ok": True, "files": _files(workspace)}
        if op == "check":
            return _check(body, workspace)
        if op == "fix":
            return _write_fix(body, workspace)
        return {"ok": False, "error": "Unknown request."}
    except _Problem as problem:
        return {"ok": False, "error": str(problem)}
    except OSError as error:
        return {"ok": False, "error": f"The file could not be read or written ({error.strerror or error})."}
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": f"Checking failed: {type(error).__name__}."}
