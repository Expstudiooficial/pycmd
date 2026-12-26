"""Checks Explain this error (pycmd_explain).

    python3 tools/test_explain.py          (runs with the Python that runs it: 3.10 to 3.13)

Every traceback here is a real one: a small broken program is run in its own process and what it printed is
explained.
"""

import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
PY = os.path.join(HERE, "..", "app", "src", "main", "python")
sys.path.insert(0, PY)

import pycmd_check as C  # noqa: E402
import pycmd_explain as E  # noqa: E402

passed = failed = 0


def check(cond, what):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print("FAIL", what)


TMP = os.path.realpath(tempfile.mkdtemp(prefix="pycmd-explain-"))


def put(rel, data):
    path = os.path.join(TMP, *rel.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as handle:
        handle.write(data.encode() if isinstance(data, str) else data)
    return path


def crash(rel, code, stdin=""):
    """What the program prints when it is run the way a PC does it."""
    put(rel, code)
    done = subprocess.run([sys.executable, os.path.join(TMP, *rel.split("/"))], cwd=TMP, input=stdin,
                          capture_output=True, text=True, timeout=60)
    return done.stdout + done.stderr


def app_crash(rel, code):
    """What it prints in the app: compiled under its bare name, as pycmd_runtime does."""
    put(rel, code)
    script = (f"import sys\nsys.path.insert(0, {PY!r})\nimport pycmd_runtime as R\n"
              f"src = open({os.path.join(TMP, rel)!r}, encoding='utf-8').read()\n"
              f"try:\n    exec(compile(src, {os.path.basename(rel)!r}, 'exec'), {{'__name__': '__main__'}})\n"
              "except BaseException as e:\n    sys.stderr.write(R.format_exception(e, 'x'))\n")
    done = subprocess.run([sys.executable, "-c", script], cwd=TMP, capture_output=True, text=True, timeout=60)
    return done.stderr


def explain(text, **body):
    out = E.api("explain", dict(body, text=text), TMP)
    check(out.get("ok") is True, f"answers: {out}")
    return out


def words(out):
    return " ".join([out.get("title", ""), out.get("what", "")] + out.get("try", []) + out.get("notes", []))


# ---------------------------------------------------------------- real errors
# (name, program, line, regex for the title, regex for the whole answer)
CASES = [
    ("missing colon", "x = 1\nif x > 0\n    print(x)\n", 2, r"colon", r"Add the colon"),
    ("unclosed bracket", "print('a'\nx = 1\n", 1, r"never closed", r"bracket"),
    ("unclosed quote", "name = 'bo\nprint(name)\n", 1, r"closing quote", r"quote"),
    ("equals in if", "x = 1\nif x = 1:\n    pass\n", 2, r"==", r"=="),
    ("print without brackets", 'print "hi"\n', 1, r"brackets", r"print\("),
    ("indentation", "def f():\nprint(1)\n", 2, r"indented", r"4 spaces"),
    ("unexpected indent", "x = 1\n    y = 2\n", 2, r"indented", r"spaces"),
    ("tabs", "if 1:\n\tx = 1\n        y = 2\n", 3, r"Tabs", r"spaces"),
    ("name typo", "score = 1\nprint(scroe)\n", 2, r"'scroe'", r"score"),
    ("name never made", "print(total)\n", 1, r"'total'", r"spelling"),
    ("name true", "x = true\n", 1, r"'true'", r"True"),
    ("forgot import", "print(math.pi)\n", 1, r"'math' was not imported", r"import math"),
    ("name later", "print(later)\nlater = 1\n", 1, r"'later'", r"further down.*line 2"),
    ("name local elsewhere", "def f():\n    inner = 1\nf()\nprint(inner)\n", 4, r"'inner'", r"inside the function f"),
    ("unbound local", "count = 0\ndef add():\n    count += 1\nadd()\n", 3, r"'count' has no value yet inside add", r"global count"),
    ("too many arguments", "def hi(a):\n    pass\nhi(1, 2)\n", 3, r"hi\(\) got too many", r"takes 1 value, but this call gave it 2"),
    ("forgot self", "class A:\n    def go():\n        pass\nA().go()\n", 4, r"go\(\) got too many", r"self"),
    ("missing argument", "def add(a, b):\n    return a + b\nadd(1)\n", 3, r"add\(\) was not given", r"'b'"),
    ("bad keyword", "def f(size=1):\n    pass\nf(sise=2)\n", 3, r"no option called 'sise'", r"size|def line"),
    ("misspelled init", "class P:\n    def _init_(self, n):\n        self.n = n\nP('bo')\n", 4, r"__init__ is misspelled", r"__init__"),
    ("text plus number", "age = 5\nprint('age ' + age)\n", 2, r"text and a number", r"join.*str\(.*int\("),
    ("number minus text", "x = 5 - '1'\n", 1, r"text and a number", r"maths.*int\("),
    ("none plus", "def f():\n    pass\nx = f() + 1\n", 3, r"None \(nothing\)", r"return"),
    ("compare text", "n = '5'\nif n > 3:\n    pass\n", 2, r"compare a text.*>", r"input\(\)"),
    ("int not callable", "sum = 0\nsum = sum([1])\n", 2, r"'sum' is now your variable", r"my_sum"),
    ("variable called like function", "total = 3\ntotal(2)\n", 2, r"total is a whole number.*not a function", r"line 1"),
    ("none not iterable", "nums = [2, 1].sort()\nfor n in nums:\n    pass\n", 2, r"None", r"\.sort\(\)"),
    ("none subscript", "def get():\n    pass\nd = get()\nprint(d['a'])\n", 4, r"None", r"get never returns|return"),
    ("int not iterable", "for i in 5:\n    pass\n", 1, r"loop over a whole number", r"range"),
    ("range of text", "range('3')\n", 1, r"whole number was needed", r"int"),
    ("list index text", "a = [1]\na['0']\n", 2, r"position must be a whole number", r"int"),
    ("tuple assign", "t = (1, 2)\nt[0] = 3\n", 2, r"cannot be changed", r"list"),
    ("len of int", "len(5)\n", 1, r"len\(\) does not work", r"str"),
    ("unhashable", "d = {[1]: 2}\n", 1, r"cannot be a dictionary key", r"tuple"),
    ("int of word", "int('abc')\n", 1, r"int\(\) cannot turn 'abc'", r"ValueError"),
    ("int of empty", "int('')\n", 1, r"empty text", r"empty"),
    ("int of decimal", "int('3.5')\n", 1, r"3\.5", r"float\("),
    ("float comma", "float('3,5')\n", 1, r"float\(\)", r"dot"),
    ("unpack few", "a, b, c = [1, 2]\n", 1, r"wants 3 values.*only 2", r"names"),
    ("unpack many", "a, b = [1, 2, 3]\n", 1, r"wants 2 values", r"items"),
    ("math domain", "import math\nmath.sqrt(-1)\n", 2, r"maths function", r"negative"),
    ("not in list", "[1].remove(5)\n", 1, r"not in the list", r"in my_list"),
    ("empty max", "max([])\n", 1, r"empty", r"if my_list"),
    ("index", "items = [1, 2, 3]\nprint(items[3])\n", 2, r"position that the list does not have", r"3 items on line 1"),
    ("pop empty", "[].pop()\n", 1, r"empty list", r"pop"),
    ("key", "d = {'name': 1}\nprint(d['nmae'])\n", 2, r"no key 'nmae'", r"Did you mean 'name'"),
    ("none attribute", "x = [1].append(2)\nx.append(3)\n", 2, r"x is None", r"gives back None|\.append\(\)"),
    ("no return attribute", "def make():\n    print()\nm = make()\nm.go()\n", 4, r"m is None", r"make never returns"),
    ("wrong method", "a = []\na.push(1)\n", 2, r"has no 'push'", r"append"),
    ("str attribute", "'a'.uper()\n", 1, r"uper", r"upper"),
    ("module attribute", "import math\nmath.squareroot(1)\n", 2, r"math has nothing called", r"spelling|Change"),
    ("own class attribute", "class Dog:\n    pass\nDog().bark()\n", 3, r"class Dog has no 'bark'", r"bark"),
    ("zero", "people = 0\nprint(10 / people)\n", 2, r"divide by zero", r"people != 0"),
    ("no module", "import cv2_nothing_here\n", 1, r"not installed", r"pip install cv2_nothing_here"),
    ("bad name import", "from math import squareroot\n", 1, r"nothing called 'squareroot'", r"spelling"),
    ("no file", "open('scorez.txt')\n", 1, r"no file 'scorez\.txt'", r"started"),
    ("is a folder", "import os\nos.makedirs('adir', exist_ok=True)\nopen('adir')\n", 3, r"folder, not a file", r"file name"),
    ("file exists", "import os\nos.mkdir('adir2')\nos.mkdir('adir2')\n", 3, r"already exists", r"exist_ok"),
    ("unicode", "open('bin.dat','wb').write(b'\\xff\\xfe\\x00')\nopen('bin.dat', encoding='utf-8').read()\n", 2, r"not saved as utf-8", r"rb"),
    ("recursion", "def down(n):\n    return down(n + 1)\ndown(0)\n", 2, r"down\(\) kept calling itself", r"stops|without calling"),
    ("eof", "input('name? ')\n", 1, r"input\(\) had nothing", r"console"),
    ("interrupt", "raise KeyboardInterrupt\n", 1, r"stopped the program", r"not a mistake"),
    ("refused", "import socket\nsocket.create_connection(('127.0.0.1', 1), timeout=2)\n", 2, r"Nothing is listening", r"server"),
    ("timeout", "import socket\ns = socket.socket()\ns.bind(('127.0.0.1',0)); s.listen()\nc = socket.create_connection(s.getsockname())\nc.settimeout(0.1)\nc.recv(1)\n", 6, r"too long", r"timeout"),
    ("url", "import urllib.request\nurllib.request.urlopen('http://nosuch.invalid/', timeout=5)\n", 2, r"address could not be found|connection failed", r"address"),
    ("json", "import json\njson.loads(\"{'a': 1}\")\n", 2, r"JSON has a mistake in a key", r"double quotes"),
    ("json empty", "import json\njson.loads('')\n", 2, r"not JSON", r"empty"),
    ("port", "import socket\na = socket.socket(); a.bind(('127.0.0.1', 0)); a.listen()\nb = socket.socket()\nb.bind(a.getsockname())\n", 4, r"port is already", r"Stop the other"),
    ("memory", "x = bytearray(10**15)\n", 1, r"out of memory", r"list"),
    ("assert", "x = 2\nassert x == 1, 'x must be one'\n", 2, r"assert", r"x must be one"),
    ("own error", "class GameOver(Exception):\n    pass\nraise GameOver('no lives')\n", 3, r"raised GameOver", r"no lives"),
    ("raise on purpose", "raise ValueError('pick 1 to 9')\n", 1, r"raised ValueError on purpose", r"pick 1 to 9"),
    ("unknown", "import decimal\ndecimal.Decimal(1) / decimal.Decimal('x')\n", 2, r"InvalidOperation", r"message"),
    ("overflow", "import math\nmath.exp(1000)\n", 2, r"too big", r"smaller"),
    ("dict size", "d = {1: 1}\nfor k in d:\n    d[k + 1] = 1\n", 2, r"changed while a loop", r"list\(my_dict\)"),
    ("next", "next(iter([]))\n", 1, r"nothing more", r"for loop"),
    ("sqlite", "import sqlite3\nsqlite3.connect(':memory:').execute('select * from nope')\n", 2, r"no such table", r"CREATE TABLE"),
    ("closed file", "f = open('c.txt','w')\nf.close()\nf.write('a')\n", 3, r"after it was closed", r"with"),
]

VERSION = sys.version_info[:2]
for name, code, line, title, anywhere in CASES:
    rel = "case_" + re.sub(r"\W+", "_", name) + ".py"
    text = crash(rel, code)
    out = explain(text, path=rel)
    where = out.get("where") or {}
    check(out.get("found") and re.search(title, out.get("title", ""), re.I), f"{name}: title {out.get('title')!r}\n{text[-400:]}")
    check(where.get("line") == line and where.get("path") == rel, f"{name}: line {line}, got {where}\n{text[-600:]}")
    check(re.search(anywhere, words(out), re.I), f"{name}: advice {words(out)!r}")
    check(1 <= len(out.get("try", [])) <= 3 and all(out["try"]), f"{name}: 1-3 things to do {out.get('try')}")
print(len(CASES), "kinds of real error")

# ---------------------------------------------------------------- the user's own file in front of a module
text = crash("shadow/random.py", "x = 1\n") + crash("shadow/dice.py", "import random\nrandom.randint(1, 6)\n")
out = explain(text, path="shadow/dice.py")
check("shadow/random.py" in words(out) and out["where"]["line"] == 2, f"own random.py: {words(out)}\n{text}")
os.remove(os.path.join(TMP, "shadow", "random.py"))
text = crash("shadow2/json.py", "import json\njson.dumps(1)\n")
out = explain(text, path="shadow2/json.py")
check("json.py" in words(out), f"own json.py imports itself: {words(out)}")
put("circ_b.py", "from circ_a import A\nB = 1\n")
out = explain(crash("circ_a.py", "from circ_b import B\nA = 1\n"), path="circ_a.py")
check("circular" in words(out), f"circular: {words(out)}")
put("lib/helper.py", "X = 1\n")
out = explain(crash("uses.py", "import helper\n"), path="uses.py")
check("lib/helper.py" in words(out), f"file in another folder: {words(out)}")
text = "Traceback (most recent call last):\n  File \"a.py\", line 1, in <module>\n    import cv2\nModuleNotFoundError: No module named 'cv2'\n"
check("pip install opencv-python" in words(explain(text)), "cv2 -> opencv-python")

# ---------------------------------------------------------------- where the file was looked for
put("data/scores.txt", "1\n")
out = explain(crash("data/read.py", "open('scores.txt')\n"), path="data/read.py")
check("is in the folder data" in words(out) and "__file__" in words(out), f"started elsewhere: {words(out)}")
put("names.txt", "1\n")
out = explain(crash("near.py", "open('Names.txt')\n"), path="near.py")
check("names.txt" in words(out), f"near name: {words(out)}")
put(".pycmd/keys.txt", "SECRET\n")
out = explain("Traceback (most recent call last):\n  File \"near.py\", line 1, in <module>\nFileNotFoundError: [Errno 2] No such file or directory: '.pycmd/keyz.txt'\n", path="near.py")
check("keys.txt" not in words(out), "hidden folders are not listed")
out = explain("Traceback (most recent call last):\n  File \"near.py\", line 1, in <module>\nFileNotFoundError: [Errno 2] No such file or directory: '/etc/passwdd'\n")
check("passwd'" not in words(out) and "In " not in words(out), f"outside is not listed: {words(out)}")

# ---------------------------------------------------------------- hidden and outside files are never read
put(".pycmd/secret.py", "API_KEY = 'sk-SECRET'\n")
outside = tempfile.NamedTemporaryFile("w", suffix=".py", delete=False)
outside.write("OUTSIDE_SECRET = 1\n")
outside.close()
links = []
try:
    os.symlink(os.path.join(TMP, ".pycmd", "secret.py"), os.path.join(TMP, "link.py"))
    os.symlink(outside.name, os.path.join(TMP, "out.py"))
    links = ["link.py", "out.py"]
except OSError:
    pass
for target in [".pycmd/secret.py", os.path.join(TMP, ".pycmd", "secret.py"), outside.name, "../" + os.path.basename(outside.name),
               "secret.py", "/etc/passwd"] + links:
    out = explain(f'Traceback (most recent call last):\n  File "{target}", line 1, in <module>\nNameError: name \'x\' is not defined\n',
                  path=target)
    blob = repr(out)
    check("SECRET" not in blob and "root:" not in blob and not out["where"]["path"], f"never read {target}: {blob}")

# ---------------------------------------------------------------- fixes, applied by pycmd_check's own op
for name, code, want in [
    ("colon", "x = 1\nif x > 0\n    print(x)\n", "if x > 0:"),
    ("typo", "score = 1\nprint(scroe)\n", "print(score)"),
    ("str", "age = 5\nprint('age ' + age)\n", "print('age ' + str(age))"),
    ("str-unicode", "né = 5\nprint('âge ' + né)\n", "print('âge ' + str(né))"),
    ("import", "print(math.pi)\n", "import math"),
    ("global", "count = 0\ndef add():\n    count += 1\nadd()\n", "global count"),
    ("method", "a = []\na.apend(1)\n", "a.append(1)"),
]:
    rel = f"fix_{name}.py"
    out = explain(crash(rel, code), path=rel)
    fix = out.get("fix")
    check(bool(fix) and out.get("sha") and fix.get("preview"), f"fix offered for {name}: {out}")
    if fix:
        done = C.api("fix", {"path": rel, "edits": fix["edits"], "sha": out["sha"]}, TMP)
        now = open(os.path.join(TMP, rel), encoding="utf-8").read()
        check(done["ok"] and want in now, f"fix applied {name}: {done} {now!r}")
# the file changed since the error: nothing is offered
text = crash("changed.py", "score = 1\nprint(scroe)\n")
put("changed.py", "# new line\nscore = 1\nprint(scroe)\n")
out = explain(text, path="changed.py")
check("fix" not in out and any("changed since" in n for n in out["notes"]), f"stale: {out}")
for code in ["x = '1'\nx = x + 2\n", "a = 1\nb = a + 'x'\n"]:
    out = explain(crash("unsure.py", code), path="unsure.py")
    check("fix" not in out, f"no fix when unsure: {code!r} {out.get('fix')}")
out = explain(crash("code_only.py", "score = 1\nprint(scroe)\n"), code="score = 1\nprint(scroe)\n")
check(out.get("where", {}).get("line") == 2, "code given")

# ---------------------------------------------------------------- the app's own way of printing (bare file names)
for name, code, line, title in [
    ("app name", "x = 1\nprint(y)\n", 2, r"'y'"),
    ("app syntax", "x = (\n", 1, r"never closed"),
    ("app key", "d = {}\n\nd['k']\n", 3, r"no key 'k'"),
]:
    rel = "sub/" + name.replace(" ", "_") + ".py"
    text = app_crash(rel, code)
    for body in ({"path": rel}, {}):
        out = explain(text, **body)
        where = out.get("where") or {}
        check(re.search(title, out["title"]) and where.get("line") == line and where.get("path") == rel
              and where.get("text") == code.split("\n")[line - 1].strip(), f"{name} {body}: {out}\n{text}")

# ---------------------------------------------------------------- noisy output, chains, groups, libraries
text = crash("noisy.py", "print(nothing)\n")
colour = "".join(f"\x1b[31m{line}\x1b[0m\r\n" for line in text.split("\n"))
out = explain(">>> run noisy.py\nloading...\n\x1b]0;title\x07" + colour + "$ echo done\ndone\n", path="noisy.py")
check("'nothing'" in out["title"] and out["where"]["line"] == 1, f"colour codes: {out}")
logcat = "".join(f"12-26 10:11:12.123  1234  1250 W python.stderr: {line}\n" for line in text.strip().split("\n"))
check("'nothing'" in explain(logcat)["title"], "logcat")

two = crash("first.py", "int('a')\n") + "some text\n" + crash("second.py", "[1][5]\n")
out = explain(two)
check("list" in out["title"] and "2 errors" in words(out), f"newest of two: {out['title']}")
out = explain(two + "Traceback (most recent call last):\n  File \"x.py\", line 1, in <module>\nKeyboardInterrupt\n")
check("list" in out["title"], f"not the Stop: {out['title']}")
out = explain("KeyboardInterrupt: execution stopped\n")
check(out["found"] and out["calm"], f"stop: {out}")
out = explain("Traceback (most recent call last):\n  File \"a.py\", line 3, in <module>\nSystemExit: 2\n")
check(out["calm"], "system exit")

out = explain(crash("during.py", "try:\n    int('a')\nexcept ValueError:\n    print(oops)\n"), path="during.py")
check("'oops'" in out["title"] and out["where"]["line"] == 4 and "already handling" in words(out) and "line 2" in words(out), f"during: {out}")
out = explain(crash("cause.py", "def load():\n    try:\n        {}['a']\n    except KeyError as e:\n        raise RuntimeError('bad config') from e\nload()\n"), path="cause.py")
check("RuntimeError" in out["title"] and out["where"]["line"] == 5 and "KeyError" in words(out), f"cause: {out}")
check([s.get("line") for s in out["steps"]] == [6, 5], f"steps outermost first: {out['steps']}")

out = explain(crash("lib.py", "import json\n\ndef load(t):\n    return json.loads(t)\n\nload('nope')\n"), path="lib.py")
check(out["where"]["file"] == "lib.py" and out["where"]["line"] == 4, f"deepest own line: {out['where']}")
check([("library" in s) for s in out["steps"]] == [False, False, True] and "json" in out["steps"][-1]["library"]
      and out["steps"][-1]["count"] >= 2, f"library folded: {out['steps']}")

if VERSION >= (3, 11):
    text = crash("group.py", "def a():\n    raise ValueError('x')\nerrs = []\nfor f in (a, a):\n    try:\n        f()\n    except Exception as e:\n        errs.append(e)\nraise ExceptionGroup('many', errs)\n")
    out = explain(text, path="group.py")
    check(out["type"] == "ValueError" and out["where"]["line"] == 2 and "2 errors happened together" in words(out), f"group: {out}\n{text}")
    text = crash("tasks.py", "import asyncio\nasync def bad():\n    {}['z']\nasync def main():\n    async with asyncio.TaskGroup() as g:\n        g.create_task(bad())\nasyncio.run(main())\n")
    out = explain(text, path="tasks.py")
    check(out["type"] == "KeyError" and out["where"]["line"] == 3, f"task group: {out}\n{text}")

for windows in [
    'Traceback (most recent call last):\n  File "C:\\Users\\Bo Smith\\Desktop\\my game.py", line 7, in <module>\n    print(lives)\n          ^^^^^\nNameError: name \'lives\' is not defined\n',
    'PS C:\\code> python g.py\nTraceback (most recent call last):\n  File "C:\\code\\g.py", line 7, in <module>\n    json.loads("x")\n  File "C:\\Python313\\Lib\\json\\__init__.py", line 346, in loads\n    return _default_decoder.decode(s)\njson.decoder.JSONDecodeError: Expecting value: line 1 column 1 (char 0)\nPS C:\\code> \n',
    'Traceback (most recent call last):\n  File "/data/user/0/com.expstudio.pycmd/files/workspace/g.py", line 7, in <module>\n    go()\n  File "/data/data/com.expstudio.pycmd/files/chaquopy/stdlib-common.imy/json/decoder.py", line 355, in raw_decode\nValueError: x\n',
]:
    out = explain(windows)
    check(out["found"] and out["where"]["line"] == 7 and not out["where"]["inside"], f"foreign paths: {out}")
out = explain("Traceback (most recent call last):\n  File \"a.py\", line 1, in <module>\n    import random; random.roll()\nAttributeError: module 'random' has no attribute 'roll' (consider renaming '/x/random.py' since it has the same name as the standard library module named 'random' and it takes precedence)\n")
check("roll" in out["title"], f"3.13 wording: {out}")
out = explain("Traceback (most recent call last):\n  File \"a.py\", line 1\nNameError: name 'sys' is not defined. Did you forget to import 'sys'?\n")
check("import sys" in words(out), "3.12 wording")
out = explain("Traceback (most recent call last):\n  File \"a.py\", line 2, in f\nUnboundLocalError: local variable 'n' referenced before assignment\n")
check("'n' has no value" in out["title"], "3.10 wording")
for line, want in [
    ("requests.exceptions.ConnectionError: HTTPConnectionPool(host='x', port=80): Max retries exceeded (NameResolutionError)", r"address could not be found"),
    ("requests.exceptions.SSLError: [SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed", r"SSL"),
    ("urllib.error.HTTPError: HTTP Error 404: Not Found", r"404"),
    ("PermissionError: [Errno 13] Permission denied: '/system/x.txt'", r"permission"),
    ("OSError: [WinError 10048] Only one usage of each socket address is normally permitted", r"port"),
    ("UnicodeDecodeError: 'charmap' codec can't decode byte 0x9d in position 12: character maps to <undefined>", r"charmap"),
    ("ImportError: attempted relative import with no known parent package", r"relative"),
    ("ImportError: cannot import name 'x' from partially initialized module 'y' (most likely due to a circular import) (/a/y.py)", r"circular"),
    ("ModuleNotFoundError: No module named 'msvcrt'", r"Windows"),
    ("WeirdThing", None),
]:
    out = explain("Traceback (most recent call last):\n  File \"a.py\", line 1, in <module>\n    go()\n" + line + "\n")
    check(want is None or re.search(want, words(out), re.I), f"{line}: {words(out)}")
check(explain("NameError: name 'q' is not defined")["found"], "just the last line")

# ---------------------------------------------------------------- hostile input
for text in ["", "   \n", "hello\nworld\n", "ReferenceError: x is not defined\n    at Object.<anonymous> (a.js:1:1)\n",
             "Error: nope\n", None, 5, ["x"]]:
    out = E.api("explain", {"text": text}, TMP)
    check(out["ok"] and out["found"] is False and out["title"] and out["try"], f"no traceback {text!r}: {out}")
half = "Traceback (most recent call last):\n  File \"a.py\", line 9, in <module>\n    boom()\n"
out = explain(half)
check(out["found"] and "missing" in out["title"] and out["where"]["line"] == 9, f"half: {out}")
out = explain("  File \"a.py\", line 3, in f\n    x()\nTypeError: 'int' object is not callable\n")
check(out["found"] and out["where"]["line"] == 3, "cut off at the top")
out = explain('<img src=x onerror=alert(1)>\nTraceback (most recent call last):\n  File "<img onerror=a>.py", line 1, in <b>\n    <script>\nValueError: <img src=x onerror=alert(1)>\n')
check(out["found"] and "<img" in out["message"], f"markup is just text: {out}")


def timed(text, what, limit=8):
    start = time.perf_counter()
    out = E.api("explain", {"text": text}, TMP)
    took = time.perf_counter() - start
    check(out["ok"] and took < limit, f"{what}: {took:.1f}s {str(out)[:200]}")
    return out


end = "Traceback (most recent call last):\n  File \"a.py\", line 2, in <module>\nKeyError: 'k'\n"
check(timed("x" * 5_000_000 + "\n" + end, "5 MB one line")["type"] == "KeyError", "5 MB")
check(timed("noise noise\n" * 450_000 + end, "5 MB of lines")["type"] == "KeyError", "5 MB lines")
check(timed(end + "noise noise\n" * 450_000, "5 MB after")["type"] == "KeyError", "error at the start of 5 MB")
many = "Traceback (most recent call last):\n" + "".join(f'  File "a.py", line {i}, in f{i}\n    f{i + 1}()\n' for i in range(1, 9000)) + "ValueError: deep\n"
out = timed(many, "thousands of frames")
check(len(out["steps"]) <= E.MAX_STEPS and any("skipped" in s for s in out["steps"]) and out["where"]["line"] == 8999, f"frames: {len(out['steps'])} {out['where']}")
for nasty in ["\x1b[" * 100000, "\x1b]" * 100000, "A." * 300000 + "Error", 'File "' * 50000, "Error: " * 100000,
              "Traceback (most recent call last):\n" * 20000, "  | ExceptionGroup Traceback\n" + "  +-+---- 1 ----\n" * 20000,
              "\x00\ud800 Traceback\n", "ValueError: " + "9" * 100000, "KeyError: " + "'" * 100000]:
    timed(nasty, repr(nasty[:30]))
out = explain('Traceback (most recent call last):\n  File "' + "a/" * 500 + 'x.py", line 999999999, in <module>\nSyntaxError: invalid syntax\n')
check(out["found"], "absurd numbers")
check(E.api("nope", {}, TMP)["ok"] is False and E.api("explain", None, TMP)["ok"], "odd requests")
check(E.api("explain", {"text": "NameError: name 'a' is not defined", "path": "\0"}, "")["ok"], "no workspace")

os.unlink(outside.name)
shutil.rmtree(TMP, ignore_errors=True)
print(f"{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
