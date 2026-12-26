#!/usr/bin/env python3
"""Writes the editor's Python word lists, from Python itself.

    python3.13 tools/make_suggest_data.py     (the version the app ships)

Output: app/src/main/assets/web/lib/suggest_python.js, which web/suggest.js reads.
Nothing in it is typed by hand; the PREFER lists below only choose what comes
first, and a name Python does not have is ignored.

Each name carries one mark:
    (   a function: the caret goes inside the brackets
    )   a function that takes no arguments: the caret goes after them
    *   a class one builds: brackets, except where a type is meant
    .   anything else: the name alone
"""
import builtins
import importlib
import inspect
import io
import json
import os
import re
import sys
import types
import warnings

OUT = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                   "app", "src", "main", "assets", "web", "lib", "suggest_python.js")

# turtle imports tkinter at the top, which this machine may not have. Only the
# names and signatures are wanted, so an empty stand-in is enough.
try:
    import tkinter  # noqa: F401
except ImportError:
    class _Stub(types.ModuleType):
        def __getattr__(self, name):
            if name.startswith("__"):
                raise AttributeError(name)
            return type(name, (), {})
    sys.modules["tkinter"] = _Stub("tkinter")

MODULES = ["random", "math", "time", "datetime", "json", "os", "os.path", "sys", "re",
           "string", "collections", "itertools", "pathlib", "turtle"]

# The first ones shown after the dot, before a letter is typed.
PREFER = {
    "builtins": "print input range len int str list float dict round max min sum open abs enumerate sorted set bool type isinstance zip",
    "random": "randint choice random shuffle randrange uniform sample seed choices",
    "math": "sqrt floor ceil pi sin cos radians degrees inf",
    "time": "sleep time strftime perf_counter",
    "datetime": "datetime date timedelta time",
    "json": "dumps loads dump load",
    "os": "path listdir getcwd remove mkdir makedirs rename system environ sep",
    "os.path": "join exists isfile isdir basename dirname splitext abspath getsize",
    "sys": "argv exit path version stdin stdout",
    "re": "search match findall sub split compile fullmatch finditer",
    "string": "ascii_letters ascii_lowercase ascii_uppercase digits punctuation",
    "collections": "Counter defaultdict deque namedtuple OrderedDict",
    "itertools": "product permutations combinations chain cycle count repeat",
    "pathlib": "Path",
    "turtle": "forward backward left right penup pendown goto color speed circle done "
              "Turtle Screen pensize begin_fill end_fill fillcolor pencolor hideturtle",
    "str": "split join strip replace lower upper format find startswith endswith",
    "list": "append pop remove sort insert extend index count reverse",
    "dict": "get items keys values pop update setdefault",
    "set": "add remove discard union intersection",
    "file": "read write readline readlines close",
    "turtle.Turtle": "forward backward left right penup pendown goto color speed",
    "turtle.Screen": "bgcolor title setup onkey listen mainloop tracer update exitonclick",
    "pathlib.Path": "exists read_text write_text name stem suffix parent mkdir glob",
    "datetime.datetime": "now today strftime year month day hour minute second",
    "datetime.date": "today year month day strftime",
}


def zero_arguments(value, name, bound):
    """Whether calling it takes nothing at all, when Python can say so."""
    try:
        parameters = list(inspect.signature(value).parameters.values())
        if bound and parameters and parameters[0].name in ("self", "cls"):
            parameters = parameters[1:]
        return not parameters
    except (TypeError, ValueError):
        doc = (getattr(value, "__doc__", None) or "").strip()
        return bool(re.match(r"(?:\S+\.)?%s\(\)" % re.escape(name), doc))


def mark(value, name, bound=False):
    if inspect.isclass(value):
        return "." if issubclass(value, BaseException) else "*"
    if callable(value):
        return ")" if zero_arguments(value, name, bound) else "("
    return "."


def pack(owner, names, key, method_of=False):
    names = [n for n in sorted(set(names), key=lambda n: (n.lower(), n)) if not n.startswith("_")]
    first = [n for n in PREFER.get(key, "").split() if n in names]
    out = []
    for name in first + [n for n in names if n not in first]:
        try:
            raw = inspect.getattr_static(owner, name)
            value = getattr(owner, name)
        except Exception:  # a name that cannot be read is not worth suggesting
            continue
        bound = method_of and not isinstance(raw, (staticmethod, classmethod, types.ClassMethodDescriptorType))
        out.append(name + mark(value, name, bound))
    return " ".join(out)


def main():
    warnings.simplefilter("ignore")
    tables = {}
    loaded = {name: importlib.import_module(name) for name in MODULES}
    for name, module in loaded.items():
        public = getattr(module, "__all__", None)
        if public is None or name in ("os", "os.path"):
            public = [n for n in dir(module)
                      if not inspect.ismodule(getattr(module, n, None)) or n == "path"]
        tables[name] = pack(module, public, name)

    for kind, cls in (("str", str), ("list", list), ("dict", dict), ("set", set),
                      ("file", io.TextIOWrapper)):
        tables[kind] = pack(cls, dir(cls), kind, method_of=True)

    for key in ("random.Random", "datetime.datetime", "datetime.date", "datetime.time",
                "datetime.timedelta", "collections.Counter", "collections.deque",
                "collections.defaultdict", "pathlib.Path", "turtle.Turtle", "turtle.Screen"):
        module, _, name = key.rpartition(".")
        cls = getattr(loaded[module], "_Screen" if key == "turtle.Screen" else name)
        tables[key] = pack(cls, dir(cls), key, method_of=True)

    names = [n for n in dir(builtins) if not n.startswith("_") and n not in ("True", "False", "None")]
    data = {
        "python": "%d.%d" % sys.version_info[:2],
        "modules": MODULES,
        "builtins": pack(builtins, names, "builtins"),
        "members": tables,
    }
    with open(OUT, "w", encoding="utf-8", newline="\n") as handle:
        handle.write("/* Made by tools/make_suggest_data.py. Do not edit. */\n")
        handle.write("window.PySuggestPython=" + json.dumps(data, separators=(",", ":"), sort_keys=True) + ";\n")
    print(OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
