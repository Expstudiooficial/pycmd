"""Checks Check my code (pycmd_check).

    python3 tools/test_check.py

The important half: run it over real working code (this repository and Python's own standard library). Errors
and warnings there are false alarms, apart from the few listed in TRUE_ALARMS.
"""

import os
import shutil
import sys
import sysconfig
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.join(HERE, "..")
sys.path.insert(0, os.path.join(ROOT, "app", "src", "main", "python"))

import pycmd_check as C  # noqa: E402

passed = failed = 0


def check(cond, what):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print("FAIL", what)


TMP = tempfile.mkdtemp(prefix="pycmd-check-")


def put(rel, data):
    path = os.path.join(TMP, *rel.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as handle:
        handle.write(data.encode() if isinstance(data, str) else data)
    return path


def run(code):
    return C.api("check", {"code": code}, TMP)["problems"]


def codes(code):
    return [p["code"] for p in run(code)]


def fixed(code):
    """The code after the first problem's fix."""
    fix = run(code)[0]["fix"]
    return "\n".join(C._apply(code.split("\n"), fix["edits"]))


# ---------------------------------------------------------------- what it must find, and how it fixes it
for code, want, after in [
    ("if x = 5:\n    pass", "equals", "if x == 5:\n    pass"),
    ("x = 1\nif x > 0\n    pass  # note", "missing-colon", "x = 1\nif x > 0:\n    pass  # note"),
    ('print "hi"', "old-print", 'print("hi")'),
    ("x = \u201chi\u201d", "smart-quotes", 'x = "hi"'),
    ("x = 1)", "extra-bracket", "x = 1"),
    ("x = [1)", "wrong-bracket", "x = [1]"),
    ("whlie True:\n    pass", "keyword-typo", "while True:\n    pass"),
    ("if 1:\n    pass\nelse if 2:\n    pass", "elif", "if 1:\n    pass\nelif 2:\n    pass"),
    ("x = 1\n  y = 2", "indent", "x = 1\ny = 2"),
    ("if 1:\n\tx = 1\n        y = 2", "tabs", "if 1:\n        x = 1\n        y = 2"),
    ("counter = 1\nprint(countr)", "undefined-name", "counter = 1\nprint(counter)"),
    ("print(math.pi)", "undefined-name", "import math\nprint(math.pi)"),
    ("total = 0\ndef f():\n    total += 1\nf()", "used-before-set", "total = 0\ndef f():\n    global total\n    total += 1\nf()"),
    ("items = []\nitems.apend(1)", "wrong-method", "items = []\nitems.append(1)"),
    ("x = [2, 1]\nx.sort", "not-called", "x = [2, 1]\nx.sort()"),
    ('name = input()\nif name is "bob":\n    pass', "is-literal", 'name = input()\nif name == "bob":\n    pass'),
    ('name = 1\nprint("hi {name}")', "missing-f", 'name = 1\nprint(f"hi {name}")'),
]:
    found = codes(code)
    check(found[:1] == [want], f"{code!r}: {want}, got {found}")
    if found[:1] == [want]:
        check(fixed(code) in (after, after.replace("        ", "    ")), f"{code!r} fixed to {fixed(code)!r}")

for code, want, word in [
    ("print('hi)", "unclosed-quote", "line 1"),
    ('x = 1\ny = """abc\n\nz', "unclosed-quote", "line 2"),
    ("a = (1,\nb = 2", "unclosed-bracket", "line 1"),
    ("def f():\nprint(1)", "indent", "Line 2"),
    ("return 5", "syntax", "return only works"),
    ("def f():\n    print(x)\n    x = 1", "used-before-set", "'x'"),
    ("main()\ndef main():\n    pass", "used-before-set", "'main'"),
    ("def add(a, b):\n    return a + b\nadd(1)", "wrong-arguments", "'b'"),
    ("def add(a, b):\n    return a + b\nadd(1, 2, 3)", "wrong-arguments", "at most 2"),
    ("def add(a, b):\n    return a + b\nadd(1, c=2)", "wrong-arguments", "'c'"),
    ("def f(a=[]):\n    a.append(1)", "shared-default", "'a'"),
    ("try:\n    pass\nexcept:\n    pass", "bare-except", "except:"),
    ("def f():\n    return\n    print(1)", "unreachable", "never run"),
    ('x = f"no"', "f-without-braces", "braces"),
    ("list = [1]\nlist((2,))", "shadowed-builtin", "'list'"),
    ("import no_such_thing_xyz\nno_such_thing_xyz.go()", "not-installed", "no_such_thing_xyz"),
    ("import os", "unused-import", "'os'"),
    ("def f():\n    y = 2", "unused-variable", "'y'"),
    ("class A:\n    def __init__(self):\n        self.size = 1\n    def f(self):\n        return size", "undefined-name", "self.size"),
    ("x\0", "syntax", "zero bytes"),
]:
    found = run(code)
    check(found and found[0]["code"] == want and word in found[0]["say"], f"{code!r}: {want} {word!r}, got {found}")

# ---------------------------------------------------------------- what it must stay silent about
for code in [
    "from os import *\nprint(whatever)",
    "def f():\n    global made\n    made = 1\nf()\nprint(made)",
    "def f():\n    n = 0\n    def g():\n        nonlocal n\n        n += 1\n    g()\n    return n",
    "class A:\n    size = 2\n    big = size * 2\n    all = [i for i in range(size)]",
    "try:\n    print(1)\nexcept ValueError as e:\n    print(e)",
    "if (n := 3) > 2:\n    print(n)\nprint([y := i for i in range(3)], y)",
    "x = y if (y := 3) else 0\nprint(x)\nz = q if (q := 1) else 2",
    "match 3:\n    case [a, *rest]:\n        print(a, rest)\n    case {'k': v, **more}:\n        print(v, more)\n    case other:\n        print(other)",
    "def first[T](x: list[T]) -> T:\n    return x[0]\ntype Pair[T] = tuple[T, T]\nclass Box[T]:\n    item: T",
    "for i in range(3):\n    if i:\n        print(last)\n    last = i",
    "try:\n    text = unicode\nexcept NameError:\n    text = str\nprint(text)",
    "if len('a') > 0:\n    def f():\n        pass\nf()",
    "globals()['made'] = 1\nprint(made)",
    "exec('z = 1')\nprint(z)",
    "def f():\n    a = 1\n    return locals()",
    "def later():\n    return helper()\ndef helper():\n    return LIMIT\nLIMIT = 3\nlater()",
    "from __future__ import annotations\ndef f(x: Missing) -> Missing:\n    return x",
    "from typing import TYPE_CHECKING\nif TYPE_CHECKING:\n    from os import PathLike\ndef f(p: 'PathLike'):\n    return p",
    "def f(*args, **kw):\n    pass\nf(1, 2, z=3)\ndef g(a):\n    pass\ng(*[1])\ng(**{})",
    "def deco(f):\n    return f\n@deco\ndef g(a):\n    pass\ng()",
    "def g(a):\n    pass\ng = print\ng()",
    "x = 'a'\nx = x.split()\nx.append(1)",
    "def f(items):\n    items.push(1)",
    "import sys\nif sys.platform == 'win32':\n    import msvcrt\ntry:\n    import nothing_here\nexcept ImportError:\n    nothing_here = None",
    "def gen():\n    return\n    yield",
    "def f():\n    x, y = 1, 2\n    return x",
    "print('{}'.format(1), 'a {b} c')\nb = 1",
    "x = 5\nprint(f'{x:>10}')",
    "str = input()\nprint(str)",
    "def list():\n    return 1\nlist()",
    "__all__ = ['os']\nimport os",
]:
    if "[T]" in code and sys.version_info < (3, 12):
        continue
    found = [p for p in run(code) if p["level"] != "tip" or p["code"] in ("unused-variable", "f-without-braces", "missing-f")]
    check(not found, f"should be silent: {code!r} {[(p['line'], p['say']) for p in found]}")

put("own/random.py", "x = 1\n")
put("own/game.py", "import random\nimport helper\nprint(random.x, helper)\n")
put("own/helper.py", "")
found = C.api("check", {"path": "own/game.py"}, TMP)["problems"]
check([p["code"] for p in found] == ["shadows-module"], f"random.py shadows: {found}")
put("pkg/__init__.py", "import os\n")
check(not C.api("check", {"path": "pkg/__init__.py"}, TMP)["problems"], "__init__.py re-exports")

# ---------------------------------------------------------------- odd input and speed
for data in [b"", b"\xff\xfe\x00", b"x = 1\n\xc3", b"# coding: latin-1\nx = '\xe9'\n", b"(" * 5000,
             b"a = " + b"[" * 500 + b"]" * 500, ("+".join("1" * 100000)).encode(), b"x = 1\x00", b"\xef\xbb\xbfx = 1\r\n"]:
    put("odd.py", data)
    check(C.api("check", {"path": "odd.py"}, TMP)["ok"], f"odd input {data[:20]!r}")
check("UTF-8" in C.check_source(b"x = 1\n\xc3")[0]["say"], "not UTF-8 is said")
check(C.check_source(b"# coding: latin-1\nx = '\xe9'\n") == [], "a declared encoding is fine")

big = "\n".join(f"def f{i}(a, b=2):\n    total = a + b\n    for x in range(total):\n        print(x, f'{{x}}')\n    return total\n"
                for i in range(850))
t = time.time()
run(big)
check(time.time() - t < 1.0, f"{len(big.splitlines())} lines took {time.time() - t:.2f} s")

# ---------------------------------------------------------------- files and fix
check(C.api("files", {}, TMP)["files"], "files")
crlf = b"\xef\xbb\xbfcounter = 1\r\nprint(countr)\r\nif counter = 1:\r\n    pass\n"
path = put("fix.py", crlf)
r = C.api("check", {"path": "fix.py"}, TMP)
check(r["problems"][0]["text"] == "if counter = 1:", "the line comes with the problem")
r = C.api("fix", {"path": "fix.py", "edits": r["problems"][0]["fix"]["edits"], "sha": r["sha"]}, TMP)
with open(path, "rb") as handle:
    check(r["ok"] and handle.read() == crlf.replace(b"counter = 1:", b"counter == 1:"), f"fix keeps BOM and endings {r}")
r = C.api("check", {"path": "fix.py"}, TMP)
edits = r["problems"][0]["fix"]["edits"]
check(C.api("fix", {"path": "fix.py", "edits": edits, "sha": "old"}, TMP)["ok"] is False, "a changed file is refused")
path = put("tail.py", "a = 1\r\nprint(math.pi)\r\nb = 2\rc = 3")
r = C.api("check", {"path": "tail.py"}, TMP)
C.api("fix", {"path": "tail.py", "edits": r["problems"][0]["fix"]["edits"], "sha": r["sha"]}, TMP)
with open(path, "rb") as handle:
    got = handle.read()
check(got == b"import math\r\na = 1\r\nprint(math.pi)\r\nb = 2\rc = 3", f"an added line keeps endings {got!r}")
for bad in ["../x.py", "/etc/hostname", "nothing.py", ""]:
    r = C.api("fix", {"path": bad, "edits": edits, "sha": "x"}, TMP)
    check(r["ok"] is False and r["error"], f"refused {bad!r}: {r}")
check(C.api("check", {"path": "../x.py"}, TMP)["ok"] is False, "no checking outside")
check(C.api("check", {}, TMP)["ok"] is False, "nothing to check")
check(C.api("nope", None, TMP)["ok"] is False, "unknown op")
check(not [n for n in os.listdir(TMP) if n.startswith(".check-")], "no temp files left")
shutil.rmtree(TMP)

# ---------------------------------------------------------------- text and numbers, misspelled module functions
def codes(code):
    return [(p["line"], p["level"], p["code"]) for p in C.check_source(code)]


def fixed(code):
    p = [p for p in C.check_source(code) if p.get("fix")][0]
    return "\n".join(C._apply(code.split("\n"), p["fix"]["edits"]))


for code, line, level, after in [
    ("age = input('age')\nif age > 18:\n    print(age)", 2, "error", "if int(age) > 18:"),
    ("if 18 <= input('age'):\n    print('ok')", 1, "error", "if 18 <= int(input('age')):"),
    ("import random\nn = random.randint(1, 9)\ng = input()\nwhile g != n:\n    g = input()", 4, "warning", "while int(g) != n:"),
    ("a = input()\nprint(a + 1)", 2, "error", "print(int(a) + 1)"),
    ("a = input()\nb = input()\nprint(a - b)", 3, "error", "print(int(a) - int(b))"),
    ("a = input()\nprint(a / 2.5)", 2, "error", "print(float(a) / 2.5)"),
    ("n = 5\nprint('You have ' + n)", 2, "error", "print('You have ' + str(n))"),
    ("é = input()\nprint('é', é > 3)", 2, "error", "print('é', int(é) > 3)"),
]:
    check(codes(code) == [(line, level, "text-number")], f"text-number: {code!r} {codes(code)}")
    check(fixed(code).split("\n")[line - 1] == after, f"fixed: {fixed(code)!r}")
for code in ["age = int(input())\nprint(age > 18)", "age = input()\nage = int(age)\nprint(age > 18)",
             "a = input()\nprint(a * 2, a == '5', a + '!')", "def f(a):\n    return a > 3\nprint(f(input()))",
             "try:\n    print('a' > 1)\nexcept TypeError:\n    pass", "a = input()\nprint('%s' % a, 'n %d' % 5)",
             "x = 'a'\nfor x in range(3):\n    print(x > 1)", "s = 'ab'\nprint(len(s) > 1, len(s) - 1)"]:
    check(not codes(code), f"fine: {code!r} {codes(code)}")
for code, after in [("import random\nprint(random.randit(1, 5))", "print(random.randint(1, 5))"),
                    ("import math as m\nprint(m.sqroot(4))", "print(m.sqrt(4))"),
                    ("x = 1\nfrom random import randit; print(randit(1, x))", "from random import randint; print(randit(1, x))")]:
    check([c[2] for c in codes(code)] == ["no-such-member"], f"member: {code!r} {codes(code)}")
    check(fixed(code).split("\n")[1] == after, f"member fixed: {fixed(code)!r}")
for code in ["import random\nprint(random.choice([1]))", "import json\ntry:\n    json.lods\nexcept AttributeError:\n    pass",
             "import random\nrandom.mine = 3\nprint(random.mine)", "def f(random):\n    return random.randit()\nf(1)"]:
    check("no-such-member" not in [c[2] for c in codes(code)], f"member fine: {code!r}")
with tempfile.TemporaryDirectory() as own:
    open(os.path.join(own, "random.py"), "w").close()
    check("no-such-member" not in [p["code"] for p in C.check_source("import random\nrandom.randit()", folder=own)], "own random.py")
    os.makedirs(os.path.join(own, ".pycmd"))
    for hidden in (".pycmd/keys.json", ".env.py", "x/../.pycmd/keys.json", ".pycmd\\keys.json"):
        full = os.path.join(own, hidden.replace("x/../", "").replace("\\", "/"))
        with open(full, "w") as handle:
            handle.write("sk-secret = 1\n")
        for op in ("check", "fix"):
            r = C.api(op, {"path": hidden, "sha": "", "edits": [{}]}, own)
            check(not r["ok"] and "sk-secret" not in str(r), f"hidden {op} {hidden}: {r}")
    try:
        os.symlink(os.path.join(own, ".pycmd", "keys.json"), os.path.join(own, "link.py"))
        check(not C.api("check", {"path": "link.py"}, own)["ok"], "a link to a hidden file")
    except OSError:
        pass

# ---------------------------------------------------------------- real working code
# Real mistakes in Python's own library or this repository would be listed here: (file name, line).
TRUE_ALARMS = {("install_egg_info.py", 31)}     # Python 3.11 really forgot that import
folders = [os.path.join(ROOT, "app", "src", "main", "python"), HERE, sysconfig.get_paths()["stdlib"]]
count, tips, slowest, alarms = 0, 0, 0.0, []
for top in folders:
    for folder, dirs, names in os.walk(top):
        # test folders hold broken code on purpose; installed packages are not part of this promise
        dirs[:] = [d for d in dirs if d not in ("__pycache__", "site-packages", "dist-packages", "test", "tests", "idle_test")]
        for name in names:
            if not name.endswith(".py"):
                continue
            full = os.path.join(folder, name)
            with open(full, "rb") as handle:
                data = handle.read()
            count += 1
            start = time.time()
            found = C.check_source(data, full, folder, top)
            slowest = max(slowest, time.time() - start)
            for p in found:
                if p["level"] == "tip":
                    tips += 1
                # a module this computer lacks is a true warning, not a mistake of the checker
                elif p["code"] != "not-installed" and (name, p["line"]) not in TRUE_ALARMS:
                    alarms.append(f"{full}:{p['line']} {p['level']} {p['say']}")
print(f"real code: {count} files, {len(alarms)} errors/warnings, {tips} tips, slowest {slowest:.2f} s")
for a in alarms:
    print("  ", a)
check(count >= 300, "enough files")
check(not alarms, "no false alarms on working code")

print(f"{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
