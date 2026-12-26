"""Checks the Test my program engine (pycmd_tests).

    python3 tools/test_tests.py
"""

import gc
import io
import json
import os
import shutil
import signal
import sys
import tempfile
import threading
import time
import tracemalloc
import builtins

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app", "src", "main", "python"))

import pycmd_explain as X  # noqa: E402
import pycmd_steps as S  # noqa: E402
import pycmd_tests as T  # noqa: E402

passed = failed = 0


def check(cond, what):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print("FAIL", what)


TMP = tempfile.mkdtemp(prefix="pycmd-tests-")
WS = os.path.join(TMP, "ws")
os.makedirs(WS)
T.TIME_LIMIT = 1.5


def write(rel, text):
    full = os.path.join(WS, rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, "w", encoding="utf-8") as f:
        f.write(text)


def read(rel):
    with open(os.path.join(WS, rel), encoding="utf-8") as f:
        return f.read()


def state():
    return (sys.stdout, sys.stderr, sys.stdin, list(sys.argv), list(sys.path), os.getcwd(), sys.gettrace(),
            threading.gettrace(), time.sleep, os._exit, os.abort, os.kill, threading.Thread.start, threading.excepthook,
            builtins.input, builtins.print, builtins.exit, sys.modules.get("__main__"), sys.dont_write_bytecode,
            sys.getrecursionlimit(), dict(os.environ), getattr(signal, "alarm", None))


def learn(code, inputs=(), stuck=False, **body):
    write("p.py", code)
    before = state()
    out = T.api("learn", dict(body, path="p.py", input=list(inputs), wait=True), WS)
    check(stuck or state() == before, "everything is put back after " + repr(code[:60]))
    check(out.get("ok") and not out["running"] and out["done"] == 1, "learn answers: " + repr(out)[:200])
    check(len(json.dumps(out)) < 100_000, "a small answer for " + repr(code[:40]))
    return out["results"][0]


def names():
    return sorted(t.name for t in threading.enumerate())


# ------------------------------------------------------------------ input, output, prompts
ADD = 'a = int(input("First? "))\nb = int(input("Second? "))\nprint(a + b)\n'
r = learn(ADD, ["5", "3"])
check(r["status"] == "ok" and r["lines"] == ["8"], "prompts are left out: " + repr(r))
r = learn(ADD, ["5", "3"], ignore_prompts=False)
check(r["lines"] == ["First? 5", "Second? 3", "8"], "as on a console: " + repr(r["lines"]))
r = learn(ADD, ["5"])
check(r["status"] == "needs_input" and r["prompt"] == "Second? " and r["lines"] == [], "more input asked: " + repr(r))
r = learn(ADD, ["5", "3", "9"])
check(r["status"] == "ok" and r["unread"] == 1, "unread input is counted")
r = learn('print("Name:", end=" ")\nn = input()\nprint("hi", n)\n', ["Bo"])
check(r["lines"] == ["Name:", "hi Bo"], "the typed Enter ends the line: " + repr(r["lines"]))
r = learn('import sys\nprint(sys.stdin.readline().strip())\nfor line in sys.stdin:\n    print(line.strip())\n', ["a", "b", "c"])
check(r["lines"] == ["a", "b", "c"], "sys.stdin works: " + repr(r))
r = learn('import sys\nprint(sys.stdin.read().split())\nsys.stdout.write("x\\n")\n', ["a b", "c"])
check(r["lines"] == ["['a', 'b', 'c']", "x"], "stdin.read")
r = learn('try:\n    while True:\n        print(input())\nexcept EOFError:\n    print("end")\n', ["1"])
check(r["status"] == "needs_input", "asking past the example is said, not EOFError: " + r["status"])
r = learn('print("héllo ☃ 𝔘"); print(input()[::-1])\n', ["añb€"])
check(r["lines"] == ["héllo ☃ 𝔘", "€bña"], "unicode: " + repr(r["lines"]))
r = learn('print("a\\ud800b")\n')
check(r["status"] == "ok" and json.dumps(r), "a lone surrogate does not break the answer")
r = learn('import sys, os\nprint(__name__, sys.argv[0].endswith("p.py"), os.path.basename(os.getcwd()), __file__.endswith("p.py"))\n')
check(r["lines"] == ["__main__ True ws True"], "main, argv, cwd, file: " + repr(r["lines"]))
r = learn('import warnings, logging\nlogging.basicConfig()\nlogging.warning("w")\n')
check(r["status"] == "ok", "logging")

# ------------------------------------------------------------------ endless programs
for code, what in [
    ("while True:\n    pass\n", "a silent loop"),
    ("while True: pass\n", "a one-line loop"),
    ("x = 0\nwhile True:\n    try:\n        x += 1\n    except:\n        pass\n", "a loop with a bare except"),
    ("x = 0\nwhile True:\n    try:\n        x += 1\n    except BaseException:\n        pass\n", "except BaseException"),
    ("import time\nwhile True:\n    time.sleep(100)\n", "sleeping"),
    ("import time\ntime.sleep(1000)\n", "one long sleep"),
    ("def f():\n    while True:\n        try:\n            f()\n        except RecursionError:\n            pass\n        break\nwhile True:\n    f()\n", "recursion in a loop"),
]:
    start = time.monotonic()
    r = learn(code)
    check(r["status"] == "time" and time.monotonic() - start < 4.5, f"{what} is ended: {r['status']} {r.get('threads_left')}")

start = time.monotonic()
r = learn('while True:\n    print("again")\n')
check(r["status"] == "output" and time.monotonic() - start < 4 and len(r["output"]) < 11_000, "endless printing: " + r["status"])
r = learn('print("x" * 50_000_000)\n')
check(r["status"] == "output" and len(r["output"]) < 11_000, "one huge line")
r = learn('try:\n    while True: print("y"*1000)\nexcept BaseException:\n    pass\nwhile True:\n    try: print("z"*1000)\n    except BaseException: pass\n')
check(r["status"] == "output", "swallowing the output limit does not help: " + r["status"])
r = learn('while True:\n    input()\n', ["1", "2"])
check(r["status"] == "needs_input", "while True: input()")
r = learn('n = 0\nwhile True:\n    try:\n        input()\n    except BaseException:\n        n += 1\n')
check(r["status"] == "needs_input", "even when it swallows: " + r["status"])

# ------------------------------------------------------------------ ending the program
r = learn('import sys\nprint("a")\nsys.exit(3)\nprint("b")\n')
check(r["status"] == "ok" and r["lines"] == ["a"], "sys.exit is an ordinary end")
r = learn('print("a")\nexit()\n')
check(r["status"] == "ok" and not sys.stdin.closed, "exit() leaves stdin open")
r = learn('raise SystemExit("bye")\n')
check(r["lines"] == ["bye"], "SystemExit with words")
r = learn('import os\nprint("a")\nos._exit(1)\n')
check(r["status"] == "ok" and r["lines"] == ["a"], "os._exit does not end the app")
r = learn('import os\nos.abort()\n')
check(r["status"] == "ok", "os.abort does not end the app")
if hasattr(signal, "alarm"):
    r = learn('import signal, os\nsignal.alarm(1)\nsignal.setitimer(signal.ITIMER_REAL, 0.1)\nos.kill(os.getpid(), 9)\n')
    check(r["status"] == "ok", "alarm and kill do not end the app")
    r = learn('import signal\nsignal.signal(signal.SIGINT, signal.SIG_IGN)\n')
    check(r["status"] == "error", "signal handlers cannot be changed off the main thread")

# ------------------------------------------------------------------ crashes
r = learn('def half(n):\n    return n / 0\nprint("start")\nhalf(4)\n')
check(r["status"] == "error" and r["error"] == "ZeroDivisionError: division by zero" and r["error_line"] == 2, repr(r))
check(r["traceback"].startswith("Traceback") and "pycmd_" not in r["traceback"].replace("pycmd-tests-", ""), "only the user's frames: " + r["traceback"])
e = X.api("explain", {"text": r["traceback"], "path": "p.py"}, WS)
check(e["ok"] and e["where"]["path"] == "p.py" and e["where"]["line"] == 2, "Explain understands it")
r = learn('if True\n    pass\n')
check(r["status"] == "error" and "SyntaxError" in r["traceback"] and r["error_line"] == 1, "syntax error: " + repr(r))
r = learn('class Odd(Exception):\n    def __str__(self):\n        raise ValueError\nraise Odd()\n')
check(r["status"] == "error", "an exception that cannot be written")
r = learn('raise KeyboardInterrupt\n')
check(r["status"] == "error", "KeyboardInterrupt from the program")
r = learn('def f(): f()\nf()\n')
check(r["status"] == "error" and "RecursionError" in r["error"] and len(r["traceback"]) <= 8100, "recursion")
r = learn('import threading\ndef bad(): 1/0\nt = threading.Thread(target=bad)\nt.start()\nt.join()\nprint("ok")\n')
check(r["status"] == "error" and "ZeroDivisionError" in r["traceback"], "a crash in a thread is a crash: " + repr(r))

# ------------------------------------------------------------------ threads
time.sleep(0.3)
quiet = names()
r = learn('import threading, time\ndef work():\n    time.sleep(0.2)\n    print("done")\nthreading.Thread(target=work).start()\n')
check(r["status"] == "ok" and r["lines"] == ["done"], "a thread is waited for: " + repr(r))
r = learn('import threading\ndef spin():\n    while True: pass\nthreading.Thread(target=spin).start()\nprint("main over")\n')
check(r["status"] == "time" and not r.get("threads_left"), "an endless thread is ended: " + repr(r))
r = learn('import threading, time\ndef spin():\n    while True: time.sleep(0.01)\nthreading.Thread(target=spin, daemon=True).start()\nprint("main over")\n')
check(r["status"] == "ok" and not r.get("threads_left"), "a daemon thread is stopped at the end")
r = learn('import threading\ndef spin():\n    while True: pass\nt = threading.Thread(target=spin)\nt.start()\nt.join()\n')
check(r["status"] == "time" and not r.get("threads_left"), "joining an endless thread: " + repr(r))
r = learn('from concurrent.futures import ThreadPoolExecutor\np = ThreadPoolExecutor(2)\nprint(p.submit(len, "abc").result())\n')
check(r["status"] == "ok" and r["lines"] == ["3"] and not r.get("threads_left"), "a pool that is not shut down: " + repr(r))
r = learn('import threading\nthreading.Timer(0.1, print, ["later"]).start()\n')
check(r["lines"] == ["later"], "a timer")
time.sleep(0.2)
check(names() == quiet, "no threads left: " + repr(names()))
r = learn('import threading\ne = threading.Event()\nthreading.Thread(target=e.wait).start()\n', stuck=True)
check(r["status"] == "time" and r.get("threads_left") == 1, "a thread that cannot be ended is said: " + repr(r))
r = learn('import threading\ne = threading.Lock()\ne.acquire()\nprint("x")\ne.acquire()\n', stuck=True)
check(r["status"] == "time" and r.get("threads_left") == 1, "a deadlock is left behind and said: " + repr(r))
for i in range(2):
    r = learn('import threading\ne = threading.Lock()\ne.acquire()\nprint("x")\ne.acquire()\n', stuck=True)
    check(r["status"] == "time" and r["output"] == "x\n", f"the same again, after a stuck one: {r}")
r = learn('def f(): return 1\nfor i in range(1000): f()\nprint("still works")\n', stuck=True)
check(r["lines"] == ["still works"], "and the next run works")

# the two stuck ones above keep the routers: start clean again
sys.stdout, sys.stderr, sys.stdin = sys.__stdout__, sys.__stderr__, sys.__stdin__

# ------------------------------------------------------------------ what a program may change
os.makedirs(os.path.join(WS, "other"), exist_ok=True)
before_out = sys.stdout
r = learn('import os, sys, io\nos.chdir("other")\nsys.path.clear()\nsys.argv.append("x")\nsys.stdout = io.StringIO()\nsys.stderr = None\nsys.stdin = None\n')
check(sys.stdout is before_out and r["status"] == "ok", "replaced streams are put back: " + repr(r))
r = learn('import sys, builtins, os, threading, warnings\nbuiltins.print = None\nbuiltins.extra = 1\nos.environ["ZZ"] = "1"\n'
          'sys.setrecursionlimit(100)\nsys.settrace(None)\nthreading.settrace(lambda *a: None)\nwarnings.simplefilter("error")\nsys.excepthook = None\n')
check(r["status"] == "ok" and not hasattr(builtins, "extra"), "builtins, environment and settings are put back")
r = learn('import sys\nsys.settrace(None)\nwhile True: pass\n')
check(r["status"] == "time", "a program that switches tracing off is still ended")
r = learn('x = 1\n')
r = learn('print("x" in globals())\n')
check(r["lines"] == ["False"], "a fresh namespace")

write("helper.py", "VALUE = 'one'\n")
r = learn('import helper\nprint(helper.VALUE)\n')
check(r["lines"] == ["one"], "a neighbour file")
write("helper.py", "VALUE = 'two!'\n")
r = learn('import helper\nprint(helper.VALUE)\n')
check(r["lines"] == ["two!"] and "helper" not in sys.modules, "read afresh after it changed: " + repr(r))
write("newer.py", "def ask():\n    return input('Q? ')\n")
r = learn('import newer\nprint(newer.ask())\n', ["42"])
check(r["lines"] == ["42"], "a new neighbour, and its prompt is left out: " + repr(r))
write("loopy.py", "while True:\n    pass\n")
r = learn('import loopy\n')
check(r["status"] == "time", "an endless neighbour")

# ------------------------------------------------------------------ the examples file
write("a.py", ADD)
load = T.api("load", {"path": "a.py"}, WS)
check(load["ok"] and load["examples"] == [] and load["tests_file"] == "a.tests.json" and load["ignore_prompts"], repr(load))
ex = [{"name": "adds", "input": ["5", "3"], "output": ["8"]}, {"input": "1\n2", "output": "4"},
      {"input": ["1"], "output": []}]
saved = T.api("save", {"path": "a.py", "examples": ex, "sha": ""}, WS)
check(saved["ok"], repr(saved))
kept = json.loads(read("a.tests.json"))
check(kept["examples"][1] == {"input": ["1", "2"], "output": ["4"]} and kept["ignore_prompts"] is True, repr(kept))
check(not [n for n in os.listdir(WS) if n.endswith(".tmp")], "no temporary file left")
again = T.api("save", {"path": "a.py", "examples": [], "sha": ""}, WS)
check(not again["ok"] and again["changed"] and read("a.tests.json").count("adds") == 1, "a stale page does not overwrite")
run = T.api("run", {"path": "a.py", "wait": True}, WS)
check([x["status"] for x in run["results"]] == ["pass", "fail", "needs_input"], repr(run))
check(run["results"][1]["diff"] == {"line": 1, "expected": "4", "got": "3", "col": 0, "why": "This line is different."}, repr(run["results"][1]))
one = T.api("run", {"path": "a.py", "only": 1, "wait": True}, WS)
check(len(one["results"]) == 1 and one["results"][0]["index"] == 1, "run one")
half = T.api("state", {"job": run["job"] + 1, "have": 0}, WS)
check(half["ok"] and len(half["results"]) == 1, "state of the latest job")


def diff(expected, got):
    return T._compare(expected, got)


check(diff(["8"], "8   \n\n\n") is None and diff(["8", "", ""], "8") is None, "spaces at the end and last empty lines")
check("capital" in diff(["Hello"], "hello\n")["why"], "capitals")
check("spaces" in diff(["a b"], "ab")["why"] and "spaces" in diff(["a"], "  a")["why"], "spaces")
check("number" in diff(["Total: 8"], "Total: 8.0")["why"] and "number" in diff(["2.50"], "2.5")["why"], "8 and 8.0")
check("decimals" in diff(["3.33"], "3.3333333333")["why"], "decimals")
check(diff(["3.33"], "3.34")["why"] == "This line is different.", "another number")
check("capital letters and spaces" in diff(["A b"], "ab")["why"], "both")
d = diff(["1", "2", "3"], "1\n2\n")
check(d["line"] == 3 and d["got"] is None and "too early" in d["why"], repr(d))
d = diff(["1"], "1\n2")
check(d["line"] == 2 and d["expected"] is None and "more" in d["why"], repr(d))
check(diff(["1"], "")["why"] == "Your program printed nothing.", "nothing")
check(diff(["a", "", "b"], "a\nb")["line"] == 2, "an empty line in the middle counts")
check(T._numbers("v1.0 100 -0.0 10.") == "v1.0 100 0 10", "numbers: " + T._numbers("v1.0 100 -0.0 10."))

# damaged files are never overwritten
for bad in ["{", "[]", '{"examples": 1}', '{"examples": [1]}', '{"examples": [{"input": ["1"]}]}',
            '{"examples": [{"call": 1, "gives": "1"}]}', "\xff\xfe", '{"examples": [{"input": {}, "output": []}]}',
            "[" * 100_000]:
    write("a.tests.json", bad)
    for op, body in [("load", {}), ("save", {"examples": ex}), ("run", {})]:
        out = T.api(op, dict(body, path="a.py"), WS)
        if op == "load":
            check(out["ok"] and out["damaged"] and out["examples"] == [], f"damaged is said: {bad[:30]!r} {out}")
        else:
            check(not out["ok"] and "a.tests.json" in out["error"], f"{op} refuses damaged {bad[:30]!r}: {out}")
    check(read("a.tests.json") == bad, "left as it was")
write("a.tests.json", '{"note": "mine", "examples": [{"input": "1\\n2", "output": 3, "extra": 1}]}')
check(T.api("load", {"path": "a.py"}, WS)["damaged"], "output must be text or a list")
write("a.tests.json", '\ufeff{"note": "mine", "examples": [{"input": [1, 2], "output": "3", "extra": 1}]}')
load = T.api("load", {"path": "a.py"}, WS)
check(not load["damaged"] and load["examples"][0]["input"] == ["1", "2"], "hand-written files: " + repr(load))
T.api("save", {"path": "a.py", "examples": load["examples"], "sha": load["sha"]}, WS)
kept = json.loads(read("a.tests.json"))
check(kept["note"] == "mine" and kept["examples"][0]["extra"] == 1, "what is not known is kept")

# ------------------------------------------------------------------ functions
FUNCS = ('import math\nLIMIT = 10\nitems = []\n\ndef add(a, b):\n    return a + b\n\ndef shout(t):\n    print(t)\n\n'
         'def third(n):\n    return n / 3\n\nclass Box:\n    def __init__(self, v):\n        self.v = v\n    def __repr__(self):\n        return f"Box({self.v})"\n\n'
         'def box(v):\n    return Box(v)\n\ndef ask():\n    return input("N? ")\n\n'
         'total = add(1, 2)\nname = input("never asked ")\nprint("never printed")\nwhile True:\n    pass\n'
         'if __name__ == "__main__":\n    raise SystemExit\n')
write("f.py", FUNCS)
check([f["name"] for f in T.api("functions", {"path": "f.py"}, WS)["functions"]] == ["add", "shout", "third", "box", "ask"], "functions")
CALLS = [("add(2, 3)", "5", "pass"), ("add(0.1, 0.2)", "0.3", "pass"), ("add('a', 'b')", "'ab'", "pass"),
         ("add(2, 3)", "'5'", "fail"), ("add('2', '3')", "23", "fail"), ("add(1, 0)", "True", "fail"),
         ("add([1], [2])", "[1, 2]", "pass"), ("add((1,), (2,))", "[1, 2]", "fail"), ("shout('hi')", "'hi'", "fail"),
         ("shout('hi')", "None", "pass"), ("third(1)", "0.3333333333333333", "pass"), ("third(1)", "0.33", "fail"),
         ("box(3)", "Box(3)", "pass"), ("add(2, 3)", "five", "fail"), ("math.floor(2.5)", "2", "pass"),
         ("add(1)", "1", "error"), ("nothing(1)", "1", "error"), ("ask()", "'7'", "needs_input")]
T.api("save", {"path": "f.py", "examples": [{"call": c, "gives": g} for c, g, _ in CALLS]}, WS)
run = T.api("run", {"path": "f.py", "wait": True}, WS)
for (c, g, want), got in zip(CALLS, run["results"]):
    check(got["status"] == want, f"{c} gives {g}: {got}")
why = [r.get("why", "") for r in run["results"]]
check("text, not a number" in why[4] and "return" in why[8] and "quotes" in why[13], repr(why))
check(run["results"][8]["output"] == "hi\n", "what a function prints is shown")
r = learn(FUNCS, call="box([1, 2])")
check(r["gives"] == "Box([1, 2])", "an object with a repr is offered: " + repr(r))
r = learn("class A:\n    pass\ndef a():\n    return A()\n", call="a()")
check(r["status"] == "error", "an object that cannot be written down is not offered: " + repr(r))
r = learn(FUNCS, call="add('x', 'y')")
check(r["gives"] == "'xy'", "learn a result")
check(not T.api("learn", {"path": "f.py", "call": "1 + 1"}, WS)["ok"], "a call is a call")
r = learn('def f():\n    while True: pass\n', call="f()")
check(r["status"] == "time", "an endless function")
write("typed.tests.json", "")
r = learn('def hello():\n    return "hi " + input()\n', ["Bo"], call="hello()")
check(r["gives"] == "'hi Bo'", "a function that asks")

# ------------------------------------------------------------------ stop
write("e.py", "while True:\n    pass\n")
T.api("save", {"path": "e.py", "examples": [{"input": [], "output": []}] * 4}, WS)
T.TIME_LIMIT = 20
started = T.api("run", {"path": "e.py"}, WS)
check(started["ok"] and started["total"] == 4, repr(started))
time.sleep(0.3)
busy = T.api("run", {"path": "a.py"}, WS)
check(not busy["ok"] and busy["busy"], "only one run at a time: " + repr(busy))
check(not S.api("record", {"code": "x=1"}, WS)["ok"], "Step Through waits too")
s = T.api("state", {"job": started["job"]}, WS)
check(s["running"] and s["done"] == 0 and s["current"] == 0, repr(s))
start = time.monotonic()
T.api("stop", {}, WS)
for _ in range(100):
    s = T.api("state", {"job": started["job"]}, WS)
    if not s["running"]:
        break
    time.sleep(0.05)
check(not s["running"] and time.monotonic() - start < 2 and [x["status"] for x in s["results"]] == ["stopped"], "stop: " + repr(s))
check(T.api("stop", {}, WS)["ok"], "stopping nothing is fine")
for i in range(15):                       # stop at any moment
    T.api("run", {"path": "e.py"}, WS)
    time.sleep(i * 0.002)
    T.api("stop", {}, WS)
    for _ in range(200):
        if not T.api("state", {}, WS)["running"]:
            break
        time.sleep(0.02)
    check(not T.api("state", {}, WS)["running"], f"stop after {i * 2} ms")
T.TIME_LIMIT = 1.5

# ------------------------------------------------------------------ fifty runs
write("many.py", "import threading, helper\ndata = [0] * 200_000\ndef f(): return data\nthreading.Thread(target=f).start()\nprint(int(input()) * 2)\n")
T.api("save", {"path": "many.py", "examples": [{"input": [str(i)], "output": [str(2 * i)]} for i in range(50)]}, WS)
T.api("run", {"path": "many.py", "wait": True}, WS)
time.sleep(0.3)
gc.collect()
quiet = names()
tracemalloc.start()
T.api("run", {"path": "many.py", "wait": True}, WS)
gc.collect()
first = tracemalloc.get_traced_memory()[0]
start = time.monotonic()
sizes = []
for _ in range(3):
    run = T.api("run", {"path": "many.py", "wait": True}, WS)
    gc.collect()
    sizes.append(tracemalloc.get_traced_memory()[0])
took = (time.monotonic() - start) / 150
grew = min(sizes) - first           # one script's list may still be on its way out at any one moment
tracemalloc.stop()
time.sleep(0.3)
check(all(r["status"] == "pass" for r in run["results"]) and len(run["results"]) == 50, "fifty pass")
check(names() == quiet, "no threads left after 200 runs: " + repr(names()))
check(grew < 1_000_000, f"memory stays: grew {grew}")
print(f"one example takes about {took * 1000:.0f} ms")

# ------------------------------------------------------------------ files and refusals
write(".secret.py", "KEY = 1\n")
write(".hidden/x.py", "x\n")
write("note.txt", "hi\n")
files = T.api("files", {}, WS)["files"]
check("many.py" in files and not any(f.startswith(".") for f in files) and "note.txt" not in files, repr(files))
for op in ("load", "save", "run", "learn", "functions"):
    for path in ("../x.py", "/etc/passwd", ".secret.py", ".hidden/x.py", "note.txt", "missing.py", "", None, 5):
        out = T.api(op, {"path": path, "examples": []}, WS)
        check(out["ok"] is False and out["error"], f"{op} refuses {path!r}: {out}")
if hasattr(os, "symlink"):
    write("s.py", "print(1)\n")
    outside = os.path.join(TMP, "outside.json")
    open(outside, "w").write('{"examples": []}')
    os.symlink(outside, os.path.join(WS, "s.tests.json"))
    for op in ("load", "save", "run"):
        check(not T.api(op, {"path": "s.py", "examples": []}, WS)["ok"], f"{op}: a link out of the workspace")
    os.remove(os.path.join(WS, "s.tests.json"))
    os.symlink(os.path.join(WS, "a.tests.json"), os.path.join(WS, "s.tests.json"))
    check(not T.api("save", {"path": "s.py", "examples": []}, WS)["ok"], "a link to another file is left alone")
for body in (None, 1, [], {"path": "a.py", "input": 7}, {"path": "a.py", "only": "x"}, {"path": "a.py", "examples": [None]},
             {"path": "a.py", "examples": [{"input": ["x" * 30_000], "output": []}]}, {"path": "a.py", "examples": [{}] * 51}):
    for op in ("files", "load", "save", "run", "learn", "state", "stop", "nope"):
        out = T.api(op, body, WS)
        check(isinstance(out, dict) and "ok" in out, f"never raises: {op} {body!r:.60}")
        while T.api("state", {}, WS)["running"]:
            time.sleep(0.02)
check(T.api("load", {"path": "a.py"}, "/nowhere")["ok"] is False, "no workspace")

shutil.rmtree(TMP, ignore_errors=True)
print(f"{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
