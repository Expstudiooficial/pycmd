"""Checks the Step Through engine (pycmd_steps).

    python3 tools/test_steps.py
"""

import json
import os
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app", "src", "main", "python"))

import pycmd_steps as S  # noqa: E402

passed = failed = 0


def check(cond, what):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print("FAIL", what)


TMP = tempfile.mkdtemp(prefix="pycmd-steps-")
WS = os.path.join(TMP, "ws")
os.makedirs(os.path.join(WS, "proj"))
S.TIME_LIMIT = 3.0


def write(rel, text):
    full = os.path.join(WS, rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write(text)


def state():
    return (sys.stdout, sys.stderr, sys.stdin, list(sys.argv), list(sys.path), os.getcwd(), sys.gettrace(),
            time.sleep, os._exit, threading.Thread.start, sys.modules.get("__main__"), sys.dont_write_bytecode)


def rec(code=None, stuck=False, **body):
    if code is not None:
        body["code"] = code
    before = state()
    out = S.api("record", body, WS)
    check(stuck or state() == before, "everything is put back after " + repr((code or body.get("path"))[:40]))
    check(len(json.dumps(out)) < 3_000_000, "the answer is under 3 MB")
    return out


def final(out, scope="g"):
    now = {}
    for s in out["steps"]:
        now.update(s.get(scope, {}))
        for name in s.get(scope + "del", []):
            now.pop(name, None)
    return now


# ------------------------------------------------------------------ the basics
r = rec("total = 0\nfor i in range(3):\n    total += i\nprint('sum', total)\n")
check(r["ok"] and not r["error"] and not r["stopped"], "a loop runs")
check(r["output"] == "sum 3\n" and final(r) == {"total": "3", "i": "2"}, "output and variables: " + repr(final(r)))
check([s["line"] for s in r["steps"]][:4] == [1, 2, 3, 2], "lines in the order they ran")
check(r["steps"][-1]["out"] == len(r["output"]), "the last step has all the output")
check("g" not in r["steps"][0], "nothing exists before the first line")

r = rec("def fact(n):\n    if n <= 1:\n        return 1\n    return n * fact(n - 1)\nx = fact(4)\n")
calls = [s for s in r["steps"] if s["event"] == "call"]
check(len(calls) == 4 and calls[-1]["l"] == {"n": "1"}, "recursion: four calls, each with its own n")
check(len({s["frame"] for s in calls}) == 4, "each call is its own frame")
check(max(len(s.get("stack", [])) for s in r["steps"]) == 4, "the call stack goes four deep")
check([s["ret"] for s in r["steps"] if s["event"] == "return" and s["func"] == "fact"] == ["1", "2", "6", "24"], "return values")
check(final(r) == {"x": "24"}, "functions are not listed as variables")

r = rec("import math\nfrom os import path\na = [1, [2, 3]]\nd = {'k': (1,), 's': {5}}\n"
        "class P:\n    def __init__(s): s.x = 1\np = P()\na.append(a)\ndel d\n")
v = final(r)
check(set(v) == {"a", "p"}, "no modules, imports or classes; del is followed: " + repr(set(v)))
check(v["a"]["k"] == "list" and v["a"]["i"][1]["i"] == ["2", "3"] and v["a"]["i"][2]["cut"], "boxes, and a list inside itself")
check(v["p"] == {"k": "obj", "t": "P", "n": 1, "i": [["x", "1"]]}, "an object's attributes: " + repr(v["p"]))

r = rec("a = [n * n for n in range(1000)]\nfor i in range(2): print(i)\n")
check(len(r["steps"]) < 12 or sys.version_info < (3, 12), "a comprehension is not a thousand steps: " + str(len(r["steps"])))

# ------------------------------------------------------------------ errors
r = rec("def f(a):\n    return 1 / a\ntry:\n    f(0)\nexcept ZeroDivisionError:\n    pass\nf(0)\n")
check(r["ok"] and r["error"] == "ZeroDivisionError: division by zero" and r["error_line"] == 2, "an exception and its line: " + repr(r["error"]))
check(any(s.get("exc") for s in r["steps"]), "exception events are recorded")
r = rec("x = 1\ny = (\n")
check(r["ok"] and r["error"].startswith("SyntaxError") and r["error_line"] == 2 and not r["steps"], "a syntax error: " + repr(r))
r = rec("def f(n):\n    return f(n + 1)\nf(0)\n", max_steps=10000)
check(r["error"].startswith("RecursionError") and r["error_line"] == 2, "endless recursion ends: " + repr((r["error"], r["stopped"], len(r["steps"]))))

# ------------------------------------------------------------------ things that never end
t = time.time()
r = rec("while True: pass\n")
check(r["stopped"] in ("max_steps", "time") and time.time() - t < 6, "while True on one line stops: " + r["stopped"])
r = rec("n = 0\nwhile True:\n    n += 1\n")
check(r["stopped"] == "max_steps" and len(r["steps"]) == 5000, "while True stops at max_steps")
t = time.time()
r = rec("t = 0\nfor i in range(1000000):\n    t += i\n")
check(r["stopped"] == "max_steps" and time.time() - t < 5, "a million-round loop is cut")
r = rec("while True:\n    try:\n        while True:\n            pass\n    except BaseException:\n        pass\n")
check(r["stopped"] == "max_steps" and len(r["steps"]) <= 5000, "a script that swallows the stop is still stopped")
time.sleep(0.5)
check(not [th for th in threading.enumerate() if th.name == "pycmd-steps"], "no thread is left running")
t = time.time()
r = rec("import time\nfrom time import sleep\nsleep(0.01)\nprint('a')\ntime.sleep(100)\n")
check(r["stopped"] == "time" and r["output"] == "a\n" and time.time() - t < 6, "a long sleep is cut")
S.TIME_LIMIT = 0.5
r = rec("import time\nimport threading\ne = threading.Event()\ne.wait(4)\nprint('late')\n", stuck=True)
check(r["stopped"] == "time" and r["output"] == "", "stuck in a wait: the answer still comes")
time.sleep(2)
check(not isinstance(sys.stdout, S._Router), "the streams come back when the stuck script ends")
S.TIME_LIMIT = 3.0
r = rec("print('after')\n")
check(r["output"] == "after\n" and not r["stopped"], "the next recording works")

r = rec("n = 0\nwhile True:\n    try:\n        n += 1\n    except:\n        pass\n")
check(r["stopped"] == "max_steps" and len(r["steps"]) == 5000, "a bare except in a loop is still stopped")

# ------------------------------------------------------------------ input
code = "name = input('Name? ')\nage = int(input('Age? '))\nprint('hi', name, age + 1)\n"
r = rec(code, inputs=["Zoë 🐍", "7"])
check(r["output"] == "Name? Zoë 🐍\nAge? 7\nhi Zoë 🐍 8\n" and not r["stopped"], "input() takes the answers: " + repr(r["output"]))
check(r["steps"][-1]["out"] == len(r["output"].encode("utf-16-le")) // 2, "offsets count as JavaScript does")
r = rec(code, inputs=["Ann"])
check(r["stopped"] == "needs_input" and r["prompt"] == "Age? " and not r["error"], "out of answers: " + repr((r["stopped"], r["prompt"])))
r = rec("try:\n    x = input()\nexcept:\n    x = 'swallowed'\nprint(x)\n")
check(r["stopped"] == "needs_input" and r["output"] == "", "a bare except does not swallow needs_input")
r = rec("import sys\nprint(sys.stdin.readline().strip())\nfor line in sys.stdin:\n    print(line.strip())\n", inputs=["a", "b"])
check(r["output"] == "a\na\nb\nb\n", "sys.stdin works too: " + repr(r["output"]))

# ------------------------------------------------------------------ evil values
r = rec("class Bad:\n    def __repr__(s): raise ValueError('no')\n"
        "class Loop:\n    def __repr__(s):\n        while True: pass\n"
        "class Deep:\n    def __repr__(s): return repr(s)\n"
        "class Loud:\n    def __repr__(s):\n        print('noise')\n        return 'Loud()'\n"
        "class Sneaky(list):\n    def __iter__(s): raise RuntimeError\n    def __len__(s): raise RuntimeError\n"
        "a, b, c, d = Bad(), Loop(), Deep(), Loud()\ne = Sneaky([1])\nf = 10 ** 100000\ng = 'x' * 10**6\nprint('end')\n")
v = final(r)
check(not r["error"] and not r["stopped"] and r["output"] == "end\n", "evil __repr__ does no harm: " + repr((r["error"], r["stopped"], r["output"])))
check(v["a"]["r"] == "<repr failed>" and v["b"]["r"] == "<repr failed>" and v["c"]["r"] == "<repr failed>", "they show <repr failed>: " + repr((v["a"], v["b"], v["c"])))
check(v["d"]["r"] == "Loud()" and v["e"]["i"] == ["1"], "a subclass's methods are not run")
check("digits" in v["f"] and len(v["g"]) < 120, "huge values are short")
r = rec("x = '<script>alert(1)</script>'\nprint(x)\ns = '\\ud800'\n")
check(final(r)["x"] == "'<script>alert(1)</script>'", "markup stays text")
json.dumps(r, ensure_ascii=False).encode("utf-8")
r = rec("big = [[[list(range(100)) for _ in range(40)] for _ in range(40)] for _ in range(3)]\n" + "".join(f"v{i} = big[:]\n" for i in range(50)))
check(r["ok"], "lots of big values stay inside the size limit")
r = rec("a = []\nfor i in range(3000):\n    a = list(map((str(i) * 70).__add__, map(str, range(30))))\n")
check(r["stopped"] == "size" and len(r["steps"]) > 100, "recording stops before the answer gets too big: " + r["stopped"])

# ------------------------------------------------------------------ exit, print, threads
r = rec("import sys\nprint('a', end='')\nsys.exit(3)\nprint('no')\n")
check(r["output"] == "a" and not r["error"] and not r["stopped"], "sys.exit is a normal end; print without newline")
r = rec("import os\nprint('x')\nos._exit(1)\n")
check(r["output"] == "x\n", "os._exit does not close the app")
r = rec("import threading\nt = threading.Thread(target=lambda: print('from a thread'))\nt.start()\nt.join()\n")
check(r["output"] == "from a thread\n", "the script's own threads are recorded: " + repr(r["output"]))


class Sink:
    def __init__(self):
        self.text = ""

    def write(self, s):
        self.text += s
        return len(s)

    def flush(self):
        pass


real = sys.stdout
sys.stdout = sink = Sink()
going = True
count = 0


def chatter():
    global count
    while going:
        print("APP")
        count += 1
        time.sleep(0.005)


other = threading.Thread(target=chatter)
other.start()
r = rec("import time\nfor i in range(5):\n    print(i)\n    time.sleep(0.05)\n")
going = False
other.join()
sys.stdout = real
check(r["output"] == "0\n1\n2\n3\n4\n", "other threads' printing stays out: " + repr(r["output"]))
check(sink.text.count("APP") == count and "0" not in sink.text, "and still reaches its own place")

# ------------------------------------------------------------------ files
write("proj/helper.py", "def double(x):\n    return x * 2\n")
write("proj/main.py", "import sys, random\nimport helper\nprint(helper.double(21), __name__, random.choice([1]))\n")
write("other.py", "x = 1\n")
write(".hidden/no.py", "")
write("node_modules/no.py", "")
write("__pycache__/no.py", "")
os.utime(os.path.join(WS, "other.py"), (1, 1))
r = rec(path="proj/main.py")
check(r["output"] == "42 __main__ 1\n", "a file runs: " + repr((r["output"], r["error"])))
check([f["name"] for f in r["files"]] == ["main.py", "helper.py"], "own modules are traced, libraries are not: " + repr([f["name"] for f in r["files"]]))
check("helper" not in sys.modules and not os.path.exists(os.path.join(WS, "proj", "__pycache__")), "no trace is left")
write("proj/helper.py", "def double(x):\n    return x * 3\n")
check(rec(path="proj/main.py")["output"].startswith("63"), "an edited module is read afresh")

f = S.api("files", {}, WS)
check(f["ok"] and set(f["files"]) == {"proj/main.py", "proj/helper.py", "other.py"} and f["files"][-1] == "other.py", "files, newest first: " + repr(f))
check(S.api("read", {"path": "other.py"}, WS) == {"ok": True, "text": "x = 1\n"}, "read")
with open(os.path.join(TMP, "secret.py"), "w") as h:
    h.write("print('secret')\n")
os.symlink(os.path.join(TMP, "secret.py"), os.path.join(WS, "link.py"))
for bad in ("../secret.py", os.path.join(TMP, "secret.py"), "link.py", "proj/../../secret.py", "", "nope.py"):
    check(not S.api("read", {"path": bad}, WS)["ok"], "read refuses " + repr(bad))
    if bad:
        check(not S.api("record", {"path": bad}, WS)["ok"], "record refuses " + repr(bad))
check(not S.api("record", {"code": "  "}, WS)["ok"] and not S.api("zap", {}, WS)["ok"], "plain errors")
check(not S.api("files", {}, "")["ok"], "no workspace")

print(f"{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
