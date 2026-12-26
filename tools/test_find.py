"""Checks Find Everything (pycmd_find).

    python3 tools/test_find.py
"""

import json
import os
import shutil
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app", "src", "main", "python"))

import pycmd_find as F  # noqa: E402

passed = failed = 0


def check(cond, what):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print("FAIL", what)


TMP = tempfile.mkdtemp(prefix="pycmd-find-")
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


def find(ws, q, **body):
    r = F.api("find", dict(q=q, **body), ws)
    json.dumps(r, ensure_ascii=False).encode("utf-8")
    return r


def items(r, kind=None):
    return [i for g in r["groups"] if kind in (None, g["kind"]) for i in g["items"]]


def marked(item):
    return [item["snippet"][a:b] for a, b in item["hits"]]


KEY = "sk-PLANTEDKEY1234567890"


def seed():
    ws = fresh()
    store = {
        "journal": [{"id": "j1", "date": "2026-12-01", "title": "Walk", "body": "first line\nsaw a žlutý kůň today 🚀 rocket", "mood": ""}],
        "office.docs": [{"id": "d1", "type": "quill", "name": "Letter", "mod": 1700000000000},
                        {"id": "d2", "type": "cells", "name": "Budget", "mod": 1700000000001},
                        {"id": "d3", "type": "deck", "name": "Talk", "mod": 1}],
        "office.d.d1": {"html": "<h1>Dear <b>Gran</b></h1><p>the gira&shy;ffe &amp; pineapple</p><img src=\"data:image/png;base64,QUJD\">"},
        "office.d.d2": {"rows": 3, "v": {"A1": "Mortgage"}, "f": {"A1": "cur"}},
        "office.d.d3": {"slides": [{"bg": "#ffffff", "els": [{"t": "text", "x": 1, "w": 2, "text": "Volcanoes", "c": "#111111"}]}]},
        "office.d.orphan": {"html": "orphanword"},
        "calc.hist": ["12*12 = 144"],
        "t.list": [{"id": "1", "name": "Boil eggs", "total": 420000}],
        "agent.chats": [{"id": "c1", "title": "Dragons", "at": 1700000000000, "items": [
            {"role": "user", "content": "tell me about wyverns"},
            {"role": "tool", "name": "read", "content": "TOOLOUTPUT " + KEY}]}],
        "agent.set": {"keys": {"openai": KEY}, "note": "secretword"},
        "ai.key.openai": KEY,
        "history.open": "secretword",
    }
    put(ws, ".pycmd/tools-store.json", json.dumps({k: json.dumps(v) for k, v in store.items()}))
    put(ws, ".pycmd/boards.json", json.dumps({"boards": {"b1": {"name": "Holiday", "saved": 1700000000, "cards": [
        {"id": "k1", "type": "todo", "text": "Packing", "items": [{"t": "snorkel"}]},
        {"id": "k2", "type": "image", "src": "data:image/png;base64,c25vcmtlbA==", "text": ""}]}}}))
    put(ws, "creator/Space Cats.pcgame", json.dumps({"format": "pycmd-studio", "globals": {"fishScore": 0}, "scenes": [
        {"name": "Asteroid belt", "vars": {}, "objects": [{"name": "LaserCat", "vars": {"hp": 3}}]}]}))
    put(ws, ".pycmd/creator.json", json.dumps({"projects": {"p1": {"name": "Guessing", "saved": 5}}}))
    put(ws, "main.py", "import os\n\ndef launch():\n    print('Blast off!')\n")
    put(ws, "notes/Žlutý plán.txt", "nothing here\n")
    put(ws, ".env", "TOKEN=" + KEY + "\nhiddenword\n")
    put(ws, ".git/config", "hiddenword\n")
    for folder in ("node_modules", "venv", "__pycache__", "site-packages"):
        put(ws, f"{folder}/x.txt", "hiddenword " + KEY)
    put(ws, "blob.dat", b"binaryword\0\x01\x02")
    put(ws, "photo.png", "binaryword")
    put(ws, "huge.txt", "hugeword\n" * 200000)
    put(ws, "<img src=x onerror=alert(1)>.txt", "<script>evil</script>\n")
    return ws


ws = seed()


def one(q, kind):
    found = items(find(ws, q), kind)
    check(len(found) == 1, f"{q!r} finds one {kind} (got {len(found)})")
    return found[0] if found else {"title": "", "snippet": "", "hits": [], "open": {}, "where": ""}


# every source, and where a result leads
i = one("zluty kun", "journal")
check(i["open"] == {"to": "journal", "id": "j1"}, "journal target")
check(marked(i) == ["žlutý", "kůň"], f"accents are marked in the original {marked(i)}")
check(marked(one("rocket", "journal")) == ["rocket"], "hits after an emoji")
check(one("🚀", "journal")["hits"], "an emoji can be searched")
check(one("ŽLUTÝ", "file")["title"] == "Žlutý plán.txt", "case and accents in file names")
i = one("blast", "file")
check(i["open"] == {"to": "file", "path": "main.py", "line": 4} and marked(i) == ["Blast"], f"file line {i['open']}")
check(one("gran pineapple", "office")["open"] == {"to": "office", "id": "d1"}, "quill document")
check(one("mortgage", "office")["title"] == "Budget", "spreadsheet")
check(one("volcanoes", "office")["title"] == "Talk", "slides")
check(one("snorkel", "board")["open"] == {"to": "board", "board": "b1", "card": "k1"}, "card")
check(one("holiday", "board")["open"] == {"to": "board", "board": "b1"}, "board name")
for word in ("lasercat", "asteroid", "fishscore", "space cats"):
    check(one(word, "creator")["open"] == {"to": "creator", "game": "Space Cats"}, "game by " + word)
check(one("guessing", "creator")["open"] == {"to": "creator", "project": "p1"}, "block project")
check(one("boil eggs", "timer")["open"] == {"to": "timer"}, "timer")
check(one("144", "calc")["open"] == {"to": "calc"}, "calculator")
check(one("wyverns", "chat")["open"] == {"to": "agent", "chat": "c1"}, "chat message")
check(one("dragons", "chat")["title"] == "Dragons", "chat title")

# what must never come out
for word in (KEY, "PLANTEDKEY", "sk-", "secretword", "hiddenword", "TOOLOUTPUT", "orphanword", "c25vcmtl",
             "hugeword", "base64", "QUJD", "#ffffff"):
    r = find(ws, word)
    check(r["ok"] and not items(r), f"{word!r} is never found ({[x['title'] for x in items(r)]})")
    check("PLANTEDKEY1234" not in json.dumps(r), "the key is in no reply")
check(not items(find(ws, "binaryword")), "binaries are not searched inside")
check(one("photo", "file")["snippet"] == "", "a picture is found by its name")
check(one("huge", "file")["snippet"] == "", "a huge file only by its name")
outside = os.path.join(TMP, "outside.txt")
open(outside, "w").write("outsideword")
if hasattr(os, "symlink"):
    os.symlink(outside, os.path.join(ws, "link.txt"))
    os.symlink(TMP, os.path.join(ws, "linkdir"))
for q in ("outsideword", "../outside.txt", "../../etc/passwd"):
    check(not items(find(ws, q)), "nothing outside the workspace: " + q)

# queries
check(items(find(ws, '"saw a zluty"')), "an exact phrase")
check(not items(find(ws, '"zluty saw"')), "a phrase keeps its order")
check(items(find(ws, "zluty saw")), "words in any order")
check(not items(find(ws, "zluty wyverns")), "all words in one thing")
for q in ("", "   ", '""', '"', None, 5):
    r = find(ws, q)
    check(r["ok"] and r["groups"] == [], f"empty query {q!r}")
check(find(ws, '"unclosed')["ok"] and find(ws, "a" * 5000)["ok"], "odd queries")
r = find(ws, "onerror")
check(items(r)[0]["title"] == "<img src=x onerror=alert(1)>.txt", "a file name with markup stays text")
r = find(ws, "o", kinds=["journal"])
check([g["kind"] for g in r["groups"]] == ["journal"], "kinds")
check(F.api("find", {"q": "a", "limit": "x", "kinds": 3}, ws)["ok"], "odd arguments")
check(F.api("nope", {}, ws)["ok"] is False and F.api("find", {"q": "a"}, ws + "-gone")["ok"] is False, "errors")
json.dumps(F.api("find", None, ws))

# order: names before contents, then newest
ws2 = fresh()
put(ws2, "old.txt", "comet")
put(ws2, "comet.txt", "x")
put(ws2, "new.txt", "comet")
os.utime(os.path.join(ws2, "comet.txt"), (1000, 1000))
os.utime(os.path.join(ws2, "old.txt"), (2000, 2000))
check([x["title"] for x in items(find(ws2, "comet"))] == ["comet.txt", "new.txt", "old.txt"], "ranking")

# a change is seen at once
put(ws2, "new.txt", "meteor shower")
check(len(items(find(ws2, "meteor"))) == 1 and len(items(find(ws2, "comet"))) == 2, "the cache notices changes")
os.remove(os.path.join(ws2, "new.txt"))
check(not items(find(ws2, "meteor")), "deleted files are gone")

# damaged stores
ws3 = fresh()
put(ws3, "ok.txt", "survivor")
put(ws3, ".pycmd/tools-store.json", "{broken")
put(ws3, ".pycmd/boards.json", "[1,2]")
put(ws3, ".pycmd/creator.json", b"\xff\xfe")
put(ws3, "creator/bad.pcgame", "nope")
r = find(ws3, "survivor")
check(r["ok"] and len(items(r)) == 1, "damaged stores do not stop the search")
check(os.path.exists(os.path.join(ws3, ".pycmd", "creator.json")), "nothing is renamed or written")
put(ws3, ".pycmd/tools-store.json", json.dumps({
    "journal": json.dumps([None, 5, {"body": 7, "date": "9999-99-99"}, {"id": "x", "body": "survivor \ud800"}]),
    "office.docs": "{", "calc.hist": json.dumps([1, None, "survivor=1"]), "t.list": json.dumps([{"total": "zz"}]),
    "agent.chats": json.dumps([{"items": 4}, {"title": "survivor", "upd": "x"}])}))
put(ws3, ".pycmd/boards.json", json.dumps({"boards": {"a": None, "b": {"cards": [3, {"items": 2, "text": "survivor"}]}}}))
r = find(ws3, "survivor")
check(r["ok"] and {g["kind"] for g in r["groups"]} == {"file", "journal", "calc", "chat", "board"}, f"broken entries {r}")

# speed, the limit, and threads
big = fresh()
for n in range(2000):
    put(big, f"d{n % 20}/file{n}.txt", ("hello world " * 200) + ("needle" if n % 100 == 0 else ""))
start = time.monotonic()
r = find(big, "needle")
first = time.monotonic() - start
start = time.monotonic()
r = find(big, "needl")
second = time.monotonic() - start
print(f"2000 files: first {first:.2f}s, again {second:.2f}s")
check(r["ok"] and not r["partial"] and r["groups"][0]["total"] == 20 and second < 1.0, "2000 files are quick")
check(len(items(find(big, "hello", limit=5))) == 5, "limit")
check(F._used <= F.CACHE_BYTES, f"cache cap {F._used}")
F.SECONDS = 0.0
r = find(big, "needle")
check(r["ok"] and r["partial"], "out of time says partial")
F.SECONDS = 2.0
errors = []


def work():
    for _ in range(5):
        if not find(big, "needle")["ok"] or not find(ws, "zluty")["groups"]:
            errors.append(1)


threads = [threading.Thread(target=work) for _ in range(4)]
for t in threads:
    t.start()
for t in threads:
    t.join()
check(not errors, "several searches at once")
check(F._used == sum(v[2] for v in F._CACHE.values()) and F._used <= F.CACHE_BYTES, "the cache adds up")

shutil.rmtree(TMP, ignore_errors=True)
print(f"{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
