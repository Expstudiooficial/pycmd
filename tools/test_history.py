"""Checks the Time Machine engine (pycmd_history).

    python3 tools/test_history.py
"""

import json
import os
import shutil
import sys
import tempfile
import threading
import time
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app", "src", "main", "python"))

import pycmd_history as H  # noqa: E402

passed = failed = 0


def check(cond, what):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print("FAIL", what)


TMP = tempfile.mkdtemp(prefix="pycmd-history-")
count = 0


def fresh():
    global count
    count += 1
    ws = os.path.join(TMP, f"ws{count}")
    os.makedirs(ws)
    return ws


def put(ws, rel, data):
    path = os.path.join(ws, *rel.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as handle:
        handle.write(data.encode() if isinstance(data, str) else data)


def get(ws, rel):
    try:
        with open(os.path.join(ws, *rel.split("/")), "rb") as handle:
            return handle.read()
    except OSError:
        return None


def api(ws, op, **body):
    r = H.api(op, body, ws)
    json.dumps(r)
    return r


def points(ws):
    return api(ws, "list", limit=200)["items"]


def stored(ws):
    """Every byte in the store, objects unpacked."""
    out = b""
    for folder, _d, names in os.walk(os.path.join(ws, ".pycmd", "history")):
        for name in names:
            data = open(os.path.join(folder, name), "rb").read()
            if os.sep + "objects" in folder:
                data = zlib.decompress(data)
            out += name.encode() + data
    return out


# ------------------------------------------------------------------ basics and what is never stored
ws = fresh()
secret = "sk-PLANTED-SECRET-123"
for rel in (".pycmd/ai_keys.json", ".env", "sub/.hidden/k.txt", "node_modules/x.js", "venv/a.py", "__pycache__/m.pyc",
            "lib/site-packages/p.py", "myenv/lib/q.py"):
    put(ws, rel, secret + rel)
put(ws, "myenv/pyvenv.cfg", "home=/usr")
put(ws, "main.py", "print(1)\n")
put(ws, "crlf.txt", b"one\r\ntwo\r\n")
put(ws, "empty.txt", b"")
put(ws, "bin.dat", bytes(range(256)) * 10)
put(ws, "dir/ünïcode 🚀.py", "x = 'é✓'\n")
put(ws, "<img src=x onerror=alert(1)>.txt", "hi\n")
put(ws, "huge.bin", b"a" * (H.MAX_FILE + 1))
if hasattr(os, "symlink"):
    outside = os.path.join(TMP, "outside")
    os.makedirs(outside)
    put(outside, "o.txt", secret + "outside")
    os.symlink(outside, os.path.join(ws, "linkdir"))
    os.symlink(os.path.join(ws, ".env"), os.path.join(ws, "link.txt"))
r = H.checkpoint(ws, "save")
check(r["ok"] and r["changed"] == 6, f"six files kept: {r}")
check(secret.encode() not in stored(ws), "nothing from hidden or skipped places is stored")
check(H.checkpoint(ws, "run") == {"ok": True, "id": None, "changed": 0} and len(points(ws)) == 1, "nothing changed, no checkpoint")
first = points(ws)[0]["id"]
names = {f["path"] for f in api(ws, "files")["files"]}
check(names == {"main.py", "crlf.txt", "empty.txt", "bin.dat", "dir/ünïcode 🚀.py", "<img src=x onerror=alert(1)>.txt"}, f"files: {names}")

put(ws, "main.py", "print(2)\nprint(3)\n")
os.remove(os.path.join(ws, "dir", "ünïcode 🚀.py"))
os.rmdir(os.path.join(ws, "dir"))
put(ws, "crlf.txt", b"one\r\nTWO\r\n")
put(ws, "new.txt", "new\n")
second = H.checkpoint(ws, "run")["id"]
top = points(ws)[0]
check((top["added"], top["changed"], top["deleted"], top["prev"]) == (1, 2, 1, first), f"counts: {top}")
d = api(ws, "diff", path="main.py", **{"from": first, "to": second})
check(d["added"] == 2 and d["removed"] == 1 and ["-", 1, 0, "print(1)"] in d["lines"], f"diff: {d}")
check(api(ws, "diff", path="main.py", **{"from": second, "to": "now"})["same"], "same as now")
check(api(ws, "diff", path="bin.dat", **{"from": 0, "to": "now"})["binary"], "binary says so")
put(ws, "eol.txt", b"a\nb\n")
a = H.checkpoint(ws)["id"]
put(ws, "eol.txt", b"a\r\nb\r\n")
check("line endings" in api(ws, "diff", path="eol.txt", **{"from": a})["note"], "line-ending-only change is said")
os.remove(os.path.join(ws, "eol.txt"))
check(api(ws, "text", path="dir/ünïcode 🚀.py", id=first)["text"] == "x = 'é✓'\n", "unicode name and text")
check([v["status"] for v in api(ws, "versions", path="main.py")["versions"]] == ["changed", "added"], "versions, newest first")
check([c["id"] for c in api(ws, "list", path="new.txt")["items"]] == [second], "list filtered by path")
page = api(ws, "list", limit=1, offset=1)
check(len(page["items"]) == 1 and page["more"], "paged")
check(len(api(ws, "list", id=first)["checkpoint"]["files"]) == 6, "one checkpoint with all its files")

# ------------------------------------------------------------------ restore, undo, deleted files
r = api(ws, "restore", path="dir/ünïcode 🚀.py", id=first)
check(r["ok"] and r["restored"] == 1 and get(ws, "dir/ünïcode 🚀.py") == "x = 'é✓'\n".encode(), f"deleted file back: {r}")
r2 = api(ws, "restore", path="dir/ünïcode 🚀.py", id=r["undo"])
check(r2["ok"] and r2["removed"] == 1 and get(ws, "dir/ünïcode 🚀.py") is None, f"undo of it removes it again: {r2}")

put(ws, "main.py", "not yet saved\n")
r = api(ws, "restore", path="main.py", id=first)
check(get(ws, "main.py") == b"print(1)\n", "restored")
api(ws, "restore", path="main.py", id=r["undo"])
check(get(ws, "main.py") == b"not yet saved\n", "and undone, even though it was never saved")

before = {f: get(ws, f) for f in ("main.py", "crlf.txt", "new.txt")}
r = api(ws, "restore_all", id=first)
check(r["ok"] and r["removed"] == 1 and r["restored"] == 3 and not r["skipped"], f"restore_all: {r}")
check(get(ws, "new.txt") is None and get(ws, "crlf.txt") == b"one\r\ntwo\r\n" and get(ws, "main.py") == b"print(1)\n", "as it was, CRLF byte for byte")
check(get(ws, ".env") == (secret + ".env").encode() and get(ws, "node_modules/x.js") and get(ws, "huge.bin"), "hidden, skipped and big files are left alone")
r = api(ws, "restore_all", id=r["undo"])
check(r["ok"] and all(get(ws, f) == v for f, v in before.items()) and get(ws, "dir/ünïcode 🚀.py") is None, f"restore_all undone: {r}")

# a file that grew too big to keep is never overwritten
put(ws, "main.py", b"z" * (H.MAX_FILE + 1))
r = api(ws, "restore", path="main.py", id=first)
check(not r["ok"] and len(get(ws, "main.py")) == H.MAX_FILE + 1, f"too big to keep, so not replaced: {r}")
H.checkpoint(ws)
check(not api(ws, "files")["files"] == [] and not any(f["path"] == "main.py" and f["deleted"] for f in api(ws, "files")["files"]), "grown too big is not called deleted")

# a folder where a file was, and the other way round
ws = fresh()
put(ws, "a", "file\n")
one = H.checkpoint(ws)["id"]
os.remove(os.path.join(ws, "a"))
put(ws, "a/b.txt", "inside\n")
two = H.checkpoint(ws)["id"]
r = api(ws, "restore_all", id=one)
check(r["ok"] and get(ws, "a") == b"file\n", f"folder back to file: {r}")
r = api(ws, "restore_all", id=two)
check(r["ok"] and get(ws, "a/b.txt") == b"inside\n", f"and file back to folder: {r}")

# ------------------------------------------------------------------ saves merged, moments kept
ws = fresh()
put(ws, "f", "0")
H.checkpoint(ws, "save")
put(ws, "f", "1")
H.checkpoint(ws, "save")
check(len(points(ws)) == 1 and api(ws, "text", path="f", id=points(ws)[0]["id"])["text"] == "1", "quick saves are one checkpoint")
r = api(ws, "save", label="Works!")
moment = r["id"]
check(r["ok"] and points(ws)[0]["label"] == "Works!" and len(points(ws)) == 2, "a named moment is added even with no change")
put(ws, "f", "2")
H.checkpoint(ws, "save")
check(len(points(ws)) == 3 and api(ws, "text", path="f", id=moment)["text"] == "1", "a save never merges into a named moment")
put(ws, "f", "3")
r = api(ws, "restore", path="f", id=moment)
put(ws, "f", "4")
H.checkpoint(ws, "save")
check(api(ws, "text", path="f", id=r["undo"])["text"] == "3", "what a restore kept survives later saves")
check(not api(ws, "save", label="  ")["ok"], "a moment needs a name")
put(ws, "g", "x")
H.checkpoint(ws, "save")
n = len(points(ws))
put(ws, "h", "x")
H.checkpoint(ws, "save")
os.remove(os.path.join(ws, "h"))
H.checkpoint(ws, "save")
check(len(points(ws)) == n and not any(f["path"] == "h" for f in points(ws)[0]["files"]), "made and removed inside one window leaves no trace")

# ------------------------------------------------------------------ clean
ws = fresh()
for i in range(5):
    put(ws, "f", str(i))
    put(ws, f"only{i}", str(i))
    H.checkpoint(ws, "run", "keep" if i == 1 else "")
ids = [p["id"] for p in points(ws)]
r = api(ws, "clean", keep_days=0)
left = points(ws)
check(r["ok"] and r["removed"] == 3 and [p["label"] for p in left] == ["", "keep"], f"clean keeps named and newest: {r} {left}")
check(api(ws, "text", path="f", id=left[1]["id"])["text"] == "1" and api(ws, "text", path="f", id=left[0]["id"])["text"] == "4", "their contents are intact")
check(b"only0" in stored(ws) and api(ws, "usage")["checkpoints"] == 2, "files from dropped moments live on in the next one")
check(not api(ws, "clean", keep_days="x")["ok"], "bad number refused")

# ------------------------------------------------------------------ the size limit
ws = fresh()
H.LIMIT = 60_000
put(ws, "keep.bin", os.urandom(8000))
H.checkpoint(ws, "run", "named")
named = points(ws)[0]["id"]
kept = get(ws, "keep.bin")
for i in range(30):
    put(ws, "big.bin", os.urandom(8000))
    H.checkpoint(ws, "run")
use = api(ws, "usage")
check(use["bytes"] < 90_000 and use["checkpoints"] < 10, f"old moments are dropped to stay small: {use}")
check(H._bytes_at(H._root(ws), H._load(H._root(ws))[0], "keep.bin", named) == kept, "the named one survives")
check(api(ws, "text", path="big.bin", id=points(ws)[0]["id"])["ok"], "and the newest")
H.LIMIT = 100 * 1024 * 1024

# ------------------------------------------------------------------ damage
ws = fresh()
put(ws, "f", "1")
H.checkpoint(ws)
put(ws, "f", "2")
H.checkpoint(ws)
index = os.path.join(ws, ".pycmd", "history", "index.json")
open(index, "w").write('{"v":1, garbage')
H._CACHE.clear()
check(api(ws, "list")["ok"] and len(points(ws)) == 1, "a damaged index falls back to the one before")
check(any(".damaged-" in n for n in os.listdir(os.path.dirname(index))), "the damaged one is kept aside")
for name in ("index.json", "index.json.bak"):
    open(os.path.join(os.path.dirname(index), name), "w").write("[]")
H._CACHE.clear()
check(H.checkpoint(ws)["ok"] and len(points(ws)) == 1 and get(ws, "f") == b"2", "both damaged: starts fresh, files untouched")
os.remove(index)
H._CACHE.clear()
check(H.checkpoint(ws)["ok"] and get(ws, "f") == b"2", "a missing index is fine")

put(ws, "f", "3")
H.checkpoint(ws)
old = points(ws)[-1]["id"]
for folder, _d, files in os.walk(os.path.join(ws, ".pycmd", "history", "objects")):
    for name in files:
        open(os.path.join(folder, name), "wb").write(b"broken")
r = api(ws, "restore", path="f", id=old)
check(not r["ok"] and get(ws, "f") == b"3", f"a damaged content never replaces a file: {r}")

# a crash halfway through writing the index
ws = fresh()
put(ws, "f", "1")
H.checkpoint(ws)
put(ws, "f", "2")
real = os.replace


def crash(a, b):
    if b.endswith("index.json"):
        raise OSError("power off")
    real(a, b)


os.replace = crash
check(H.checkpoint(ws)["ok"] is False, "a failed write is reported, not raised")
os.replace = real
check(get(ws, "f") == b"2" and len(points(ws)) == 1 and H.checkpoint(ws)["changed"] == 1, "and the next one works")

# ------------------------------------------------------------------ traversal
ws = fresh()
put(ws, "f", "1")
one = H.checkpoint(ws)["id"]
put(TMP, "victim.txt", "safe")
for bad in ("../victim.txt", "/etc/passwd", "a/../../victim.txt", ".pycmd/ai_keys.json", "..\\victim.txt", "", None, "node_modules/x"):
    for op in ("restore", "diff", "text", "versions"):
        r = api(ws, op, path=bad, id=one, **{"from": one})
        check(not r["ok"], f"{op} {bad!r} refused: {r}")
check(get(TMP, "victim.txt") == b"safe", "nothing outside was touched")
index = os.path.join(ws, ".pycmd", "history", "index.json")
data = json.load(open(index))
data["points"][0]["changes"]["../victim.txt"] = data["points"][0]["changes"]["f"]
json.dump(data, open(index, "w"))
H._CACHE.clear()
api(ws, "restore_all", id=one)
check(get(TMP, "victim.txt") == b"safe", "a tampered index is not trusted")
if hasattr(os, "symlink"):
    ws = fresh()
    put(ws, "d/f", "1")
    one = H.checkpoint(ws)["id"]
    shutil.rmtree(os.path.join(ws, "d"))
    elsewhere = os.path.join(TMP, "elsewhere")
    os.makedirs(elsewhere)
    os.symlink(elsewhere, os.path.join(ws, "d"))
    r = api(ws, "restore", path="d/f", id=one)
    check(not r["ok"] and not os.listdir(elsewhere), f"no writing through a link: {r}")
check(not H.api("list", {}, os.path.join(TMP, "nope"))["ok"] and not H.checkpoint("")["ok"], "a missing workspace is an error, not a crash")
check(not api(fresh(), "nope")["ok"], "unknown op")

# ------------------------------------------------------------------ two threads at once
ws = fresh()
errors = []


def worker(n):
    for i in range(25):
        put(ws, f"t{n}/{i}.txt", f"{n}-{i}")
        r = H.checkpoint(ws, "run")
        if not r["ok"]:
            errors.append(r)


threads = [threading.Thread(target=worker, args=(n,)) for n in range(2)]
[t.start() for t in threads]
[t.join() for t in threads]
H._CACHE.clear()
check(not errors and len(api(ws, "files")["files"]) == 50, f"two threads: {errors[:2]}")
check(not any(".damaged" in n for n in os.listdir(os.path.join(ws, ".pycmd", "history"))), "index stays sound")

# ------------------------------------------------------------------ speed
ws = fresh()
past = time.time() - 100
for i in range(1000):
    put(ws, f"d{i % 20}/file{i}.py", f"print({i})\n" * 20)
    os.utime(os.path.join(ws, f"d{i % 20}", f"file{i}.py"), (past, past))
t0 = time.perf_counter()
H.checkpoint(ws)
print(f"first checkpoint of 1000 files: {(time.perf_counter() - t0) * 1000:.0f} ms")
for i in range(50):
    put(ws, "d0/file0.py", f"v{i}")
    H.checkpoint(ws, "run")
os.utime(os.path.join(ws, "d0", "file0.py"), (past, past))
H.checkpoint(ws)
times, cold = [], []
for _ in range(10):
    t0 = time.perf_counter()
    r = H.checkpoint(ws, "save")
    times.append((time.perf_counter() - t0) * 1000)
    H._CACHE.clear()
    t0 = time.perf_counter()
    H.checkpoint(ws, "save")
    cold.append((time.perf_counter() - t0) * 1000)
print(f"unchanged, 1000 files: {min(times):.1f} ms, after a restart {min(cold):.1f} ms")
check(r["changed"] == 0 and sorted(times)[5] < 100 and sorted(cold)[5] < 100, "under 100 ms")

# same size, same mtime, written just now: still noticed
ws = fresh()
put(ws, "f", "aa")
H.checkpoint(ws)
info = os.stat(os.path.join(ws, "f"))
put(ws, "f", "bb")
os.utime(os.path.join(ws, "f"), ns=(info.st_atime_ns, info.st_mtime_ns))
check(H.checkpoint(ws)["changed"] == 1, "a change the timestamp hides is noticed")

shutil.rmtree(TMP, ignore_errors=True)
print(f"history: {passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
