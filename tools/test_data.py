"""Checks Data (pycmd_data): reading databases, CSV and JSON without ever changing them.

    python3 tools/test_data.py
"""

import csv
import io
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
PY = os.path.join(HERE, "..", "app", "src", "main", "python")
sys.path.insert(0, PY)

import pycmd_data as D  # noqa: E402

passed = failed = 0


def check(cond, what):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print("FAIL", what)


TMP = tempfile.mkdtemp(prefix="pycmd-data-test-")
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
    return path


def make(ws, rel, *scripts):
    path = os.path.join(ws, rel)
    con = sqlite3.connect(path)
    for s in scripts:
        con.executescript(s)
    con.commit()
    con.close()
    return path


def snapshot(ws):
    out = {}
    for folder, _, names in os.walk(ws):
        for name in names:
            path = os.path.join(folder, name)
            if os.path.islink(path):
                continue
            with open(path, "rb") as handle:
                out[os.path.relpath(path, ws)] = (handle.read(), os.stat(path).st_mtime_ns)
    return out


def ask(ws, op, **body):
    r = D.api(op, body, ws)
    json.dumps(r, ensure_ascii=False).encode("utf-8")
    return r


def texts(r):
    return [[c[1] for c in row] for row in r["rows"]]


# ------------------------------------------------ files, secrets, traversal
ws = fresh()
put(ws, ".pycmd/tools-store.json", '{"agent.key": "sk-SECRET"}')
put(ws, ".pycmd/keys.db", b"SQLite format 3\x00" + b"\0" * 100)
put(ws, "a/.env.json", '{"k":"sk-SECRET"}')
put(ws, "node_modules/x.json", "[1]")
put(ws, "venv/x.csv", "a\n1")
put(ws, "a/ok.csv", "a,b\n1,2\n")
put(ws, "notes.txt", "hello")
make(ws, "real.dat", "CREATE TABLE t(x)")
put(ws, "other.dat", "not a database at all")
put(ws, "outside_target.csv", "a\n1\n")
outside = os.path.join(TMP, "outside.csv")
open(outside, "w").write("secret\n1\n")
os.symlink(outside, os.path.join(ws, "leak.csv"))
os.symlink(os.path.join(ws, ".pycmd", "tools-store.json"), os.path.join(ws, "peek.json"))
os.symlink(os.path.join(ws, ".pycmd"), os.path.join(ws, "folderlink"))
os.utime(os.path.join(ws, "a", "ok.csv"), (2_000_000_000, 2_000_000_000))
r = ask(ws, "files")
paths = [f["path"] for f in r["files"]]
check(r["ok"] and paths[0] == "a/ok.csv", "newest first " + str(paths))
check(sorted(paths) == ["a/ok.csv", "outside_target.csv", "real.dat"], "only data files " + str(paths))
for bad in (".pycmd/tools-store.json", ".pycmd/keys.db", "a/.env.json", "../outside.csv", "a/../../outside.csv",
            outside, "leak.csv", "peek.json", "folderlink/tools-store.json", "notes.txt", "other.dat",
            "node_modules/x.json", "a\\..\\..\\outside.csv", "", "nothing.csv", "C:/x.csv"):
    for op in ("open", "rows", "sql", "export", "cell", "stats"):
        x = ask(ws, op, path=bad, sql="select 1", table="t", format="csv")
        check(not x["ok"] and x["error"] and "SECRET" not in json.dumps(x), f"refused {op} {bad!r}")
for i in range(210):
    put(ws, f"many/{i}.csv", "a\n1")
check(len(ask(ws, "files")["files"]) == 200, "at most 200 files")

# ------------------------------------------------ SQLite basics, hostile names, nothing writes
ws = fresh()
evil = 'we"ird] `name` [x'
q = lambda n: '"' + n.replace('"', '""') + '"'
big = 9007199254740993
db = make(ws, "shop # ?%41 é.db", f"CREATE TABLE {q(evil)}({q('<img src=x onerror=1>')} TEXT, {q(chr(34) + ']')} INTEGER)",
          "CREATE TABLE p(id INTEGER PRIMARY KEY, name TEXT, price REAL, note, pic BLOB)",
          f"INSERT INTO p VALUES(1,'Apple 🍎',2.5,NULL,x'{'00' * 12000}'),(2,'banana',10,'',NULL),"
          f"(3,'Cherry',-1,'{'long ' * 200}',NULL),({big},'žluťoučký',{big},'<img src=x onerror=1>',NULL)",
          f"INSERT INTO {q(evil)} VALUES('<img src=x onerror=1>', 5)",
          "CREATE VIEW cheap AS SELECT name FROM p WHERE price < 5", "CREATE VIEW broken AS SELECT * FROM p")
before = snapshot(ws)
name = "shop # ?%41 é.db"
r = ask(ws, "open", path=name)
check(r["ok"] and r["kind"] == "sqlite", "open " + str(r)[:200])
names = [t["name"] for t in r["tables"]]
check(evil in names and "p" in names and "cheap" in names, "tables " + str(names))
check([t["rows"] for t in r["tables"] if t["name"] == "p"] == [4], "row count")
r = ask(ws, "rows", path=name, table=evil, sort={"column": '"]'}, filters=[{"column": "<img src=x onerror=1>", "op": "has", "value": "img"}], find="IMG")
check(r["ok"] and r["total"] == 1, "hostile names " + str(r)[:200])
for col in ('"]', "<img src=x onerror=1>"):
    check(ask(ws, "stats", path=name, table=evil, column=col)["ok"], "stats hostile " + col)
r = ask(ws, "rows", path=name, table="p")
row = r["rows"][0]
check(row[1] == ["t", "Apple 🍎"] and row[3] == ["z", ""] and row[4] == ["x", "<12 KB of data>"], "marks " + str(row))
check(r["rows"][1][3] == ["t", ""], "empty text is not NULL")
check(r["rows"][2][3][2] == 1000 and len(r["rows"][2][3][1]) == 300, "long cut")
check(r["rows"][3][0] == ["n", str(big)] and r["rows"][3][2][0] == "n", "big integer exact")
r = ask(ws, "cell", path=name, table="p", offset=2, column=3)
check(r["ok"] and r["length"] == 1000 and r["text"] == "long " * 200, "cell whole")
r = ask(ws, "rows", path=name, table="p", sort={"column": "price", "desc": True}, limit=2)
check(texts(r)[0][1] == "žluťoučký" and texts(r)[1][1] == "banana" and r["total"] == 4, "sort " + str(texts(r)))
r = ask(ws, "cell", path=name, table="p", sort={"column": "price", "desc": True}, offset=1, column=1)
check(r["text"] == "banana", "cell follows the sort")
check(ask(ws, "rows", path=name, table="p", find="ŽLUŤ")["total"] == 1, "find ignores case beyond ASCII")


def count_where(column, op, value=""):
    return ask(ws, "rows", path=name, table="p", filters=[{"column": column, "op": op, "value": value}]).get("total")


check(count_where("price", ">", "2") == 3 and count_where("price", "<", "2.5") == 1, "numeric filters")
check(count_where("price", "=", "10") == 1 and count_where("name", "=", "BANANA") == 1, "equals")
check(count_where("note", "empty") == 2 and count_where("note", "not empty") == 2, "empty filters")
check(count_where("id", "=", str(big)) == 1 and count_where("id", "=", str(big - 1)) == 0, "big equals is exact")
check(count_where("name", "has", "'; DROP TABLE p;--") == 0, "values are bound")
r = ask(ws, "stats", path=name, table="p", column="note")
check(r["ok"] and r["count"] == 4 and r["empty"] == 2 and r["different"] == 2, "stats " + str(r)[:300])
r = ask(ws, "stats", path=name, table="p", column="price")
check(r["min"] == "-1.0" and r["max"].startswith("9007199254740"), "min max " + str(r))
check(ask(ws, "stats", path=name, table="p", column="id")["max"] == str(big), "big integer max exact")
for bad in ({"table": "nope"}, {"table": "p", "sort": {"column": "nope"}}, {"table": "p", "filters": [{"column": "id", "op": "like"}]},
            {"table": "sqlite_master"}):
    check(not ask(ws, "rows", path=name, **bad)["ok"], "refused " + str(bad))
r = ask(ws, "export", path=name, table="p", format="csv", sort={"column": "name"})
got = list(csv.reader(io.StringIO(r["text"])))
check(r["ok"] and r["name"].endswith(".csv") and len(got) == 5 and got[0][0] == "id", "export csv " + str(r)[:200])
r = ask(ws, "export", path=name, table="p", format="json", find="žlu")
data = json.loads(r["text"])
check(data == [{"id": big, "name": "žluťoučký", "price": float(big), "note": "<img src=x onerror=1>", "pic": None}], "export json " + r["text"])
r = ask(ws, "export", path=name, sql="select name, name from p", format="json")
check(r["ok"] and list(json.loads(r["text"])[0]) == ["name", "name (2)"], "export of a query")

# SQL box
r = ask(ws, "sql", path=name, sql="-- hi\n SELECT name, price FROM p ORDER BY price;")
check(r["ok"] and r["total"] == 4 and r["columns"][0]["name"] == "name", "sql " + str(r)[:200])
check(ask(ws, "sql", path=name, sql="with a as (select 1 x) select * from a")["ok"], "with")
check(ask(ws, "sql", path=name, sql="explain query plan select * from p")["ok"], "explain")
check(ask(ws, "sql", path=name, sql="pragma table_info(p)")["total"] == 5, "table_info")
check(ask(ws, "cell", path=name, sql="select note from p order by id", offset=2, column=0)["length"] == 1000, "cell of a query")
r = ask(ws, "sql", path=name, sql="with recursive c(x) as (select 1 union all select x+1 from c) select x from c")
check(r["ok"] and r["total"] == 1000 and r["note"], "1000 rows at most")
attach = os.path.join(TMP, "attached.db")
for bad in (f"ATTACH DATABASE '{attach}' AS x", f"SELECT 1; ATTACH '{attach}' AS x", "DELETE FROM p", "UPDATE p SET name='x'",
            "INSERT INTO p(name) VALUES('x')", "DROP TABLE p", "CREATE TABLE z(x)", f"VACUUM INTO '{attach}'", "VACUUM",
            "PRAGMA writable_schema=1", "PRAGMA query_only=0", "PRAGMA journal_mode=WAL", "PRAGMA user_version=1",
            "SELECT load_extension('x')", "with a as (select 1) delete from p", "with a as (select 1) insert into p(name) select 1 from a",
            "explain delete from p", "BEGIN", "REINDEX", "ANALYZE", "select * from pragma_database_list", "select 1; delete from p",
            "SELECT * FROM p WHERE id=?", "(delete from p)", "/* x */ drop table p"):
    x = ask(ws, "sql", path=name, sql=bad)
    check(not x["ok"] and x["error"], "refused " + bad + " " + str(x)[:120])
    check(not ask(ws, "export", path=name, sql=bad, format="csv")["ok"], "export refused " + bad)
check(not os.path.exists(attach), "nothing was attached")
D.SQL_SECONDS, keep = 1.0, D.SQL_SECONDS
started = time.time()
x = ask(ws, "sql", path=name, sql="with recursive c(x) as (select 1 union all select x+1 from c) select count(*) from c")
check(not x["ok"] and "too long" in x["error"] and time.time() - started < 3, f"endless stopped {x} {time.time() - started:.1f}")
D.SQL_SECONDS = keep
x = ask(ws, "sql", path=name, sql="select zeroblob(1000000000)")
check(not x["ok"], "a gigabyte value is refused " + str(x)[:100])
x = ask(ws, "sql", path=name, sql="selec 1")
check(not x["ok"], "syntax " + x.get("error", ""))
check(snapshot(ws) == before, "no byte, time or file changed " + str(sorted(snapshot(ws))))

# full text search tables still open
ws = fresh()
try:
    make(ws, "f.db", "CREATE VIRTUAL TABLE docs USING fts5(body); INSERT INTO docs VALUES('hello world')")
    r = ask(ws, "rows", path="f.db", table="docs")
    check(r["ok"] and r["total"] == 1, "fts5 " + str(r)[:200])
    check(ask(ws, "sql", path="f.db", sql="select * from docs where docs match 'hello'")["total"] == 1, "fts5 match")
except sqlite3.OperationalError as error:
    print("no fts5 here:", error)

# broken files
put(ws, "bad.db", "this is not a database, not at all, but long enough to be read as one" * 10)
good = make(ws, "cut.db", "CREATE TABLE t(x); WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c LIMIT 5000) INSERT INTO t SELECT i FROM c")
with open(good, "r+b") as handle:
    handle.truncate(1500)
for f in ("bad.db", "cut.db"):
    x = ask(ws, "open", path=f)
    y = ask(ws, "rows", path=f, table="t")
    check((not x["ok"] and "damaged" in x["error"]) or (not y["ok"] and "damaged" in y["error"]), f"{f} {x} {y}")
put(ws, "empty.db", "")
check(ask(ws, "open", path="empty.db")["ok"], "an empty database file")

# ------------------------------------------------ WAL
ws = fresh()
path = os.path.join(ws, "w.db")
con = sqlite3.connect(path)
con.execute("PRAGMA journal_mode=WAL")
con.execute("CREATE TABLE t(x)")
con.execute("INSERT INTO t VALUES(1)")
con.commit()
con.close()
before = snapshot(ws)
check(sorted(before) == ["w.db"], "closed cleanly " + str(sorted(before)))
r = ask(ws, "rows", path="w.db", table="t")
check(r["ok"] and r["total"] == 1, "closed wal reads " + str(r))
ask(ws, "open", path="w.db")
ask(ws, "sql", path="w.db", sql="select * from t")
check(snapshot(ws) == before, "closed wal: nothing changed, no -wal/-shm " + str(sorted(snapshot(ws))))

# a script has it open and has written rows that are only in the -wal
con = sqlite3.connect(path)
con.execute("PRAGMA wal_autocheckpoint=0")
con.execute("INSERT INTO t VALUES(2)")
con.commit()
before = snapshot(ws)
r = ask(ws, "rows", path="w.db", table="t")
after = snapshot(ws)
check(r["ok"] and r["total"] == 2, "running wal shows the newest rows " + str(r))
check(all(after[f] == before[f] for f in ("w.db", "w.db-wal")) and sorted(after) == sorted(before), "running wal unchanged")
# a script that was killed: -wal left, no -shm
left = fresh()
shutil.copy(path, os.path.join(left, "k.db"))
shutil.copy(path + "-wal", os.path.join(left, "k.db-wal"))
con.close()
before = snapshot(left)
temps = set(os.listdir(tempfile.gettempdir()))
r = ask(left, "rows", path="k.db", table="t")
check(r["ok"] and r["total"] == 2, "left over wal " + str(r))
check(snapshot(left) == before, "left over wal: nothing changed " + str(sorted(snapshot(left))))
check({n for n in set(os.listdir(tempfile.gettempdir())) - temps if n.startswith("pycmd-data-")} == set(), "temp copy removed")

# locked
ws = fresh()
path = make(ws, "l.db", "CREATE TABLE t(x); INSERT INTO t VALUES(1)")
con = sqlite3.connect(path, isolation_level=None)
con.execute("BEGIN EXCLUSIVE")
started = time.time()
for op in ("open", "rows", "sql"):
    x = ask(ws, op, path="l.db", table="t", sql="select * from t")
    check(not x["ok"] and "writing" in x["error"], f"locked {op} {x}")
check(time.time() - started < 12, "did not hang")
con.close()

# ------------------------------------------------ CSV
ws = fresh()
put(ws, "a.csv", 'name,score,when\r\n"Smith, J",10,2026-01-01\r\n"two\nlines",9\r\n,,\r\nx,100,y,extra\r\n\r\n')
before = snapshot(ws)
r = ask(ws, "open", path="a.csv")
t = r["tables"][0]
check(r["kind"] == "csv" and t["rows"] == 4 and [c["name"] for c in t["columns"]] == ["name", "score", "when", "column 4"], "csv " + str(r))
check(t["columns"][1]["type"] == "number", "number column")
r = ask(ws, "rows", path="a.csv", table="a", sort={"column": "score"})
check([x[1] for x in texts(r)] == ["9", "10", "100", ""], "numbers sort as numbers " + str(texts(r)))
check(r["rows"][0][2] == ["z", ""] and r["rows"][3][0] == ["t", ""], "missing is NULL, empty is empty")
check(r["rows"][0][0][1] == "two\nlines" and r["rows"][1][0][1] == "Smith, J", "quotes")
r = ask(ws, "rows", path="a.csv", table="a", sort={"column": "score", "desc": True})
check([x[1] for x in texts(r)] == ["100", "10", "9", ""], "empty last both ways")
r = ask(ws, "stats", path="a.csv", table="a", column="score")
check(r["min"] == "9" and r["max"] == "100" and r["average"].startswith("39.66") and r["empty"] == 1, "csv stats " + str(r))
check(ask(ws, "rows", path="a.csv", table="a", find="extra")["total"] == 1, "csv find")
check(not ask(ws, "sql", path="a.csv", sql="select 1")["ok"], "no sql on csv")
check(snapshot(ws) == before, "csv unchanged")
for fname, data, cols, first in (
        ("s.csv", "a;b;c\n1,5;2;3\n4,0;5;6\n", ["a", "b", "c"], ["1,5", "2", "3"]),
        ("t.tsv", "a\tb\n1\t2\n", ["a", "b"], ["1", "2"]),
        ("p.csv", "a|b\n1|2\n", ["a", "b"], ["1", "2"]),
        ("n.csv", "1,2\n3,4\n", ["column 1", "column 2"], ["1", "2"]),
        ("b.csv", "\ufeffjméno,x\nŽofie,1\n", ["jméno", "x"], ["Žofie", "1"]),
        ("c.csv", "jméno,x\nŽofie,1\n".encode("cp1250"), ["jméno", "x"], ["Žofie", "1"]),
        ("l.csv", b"a,b\n\x81\xff,1\n", ["a", "b"], ["\x81ÿ", "1"]),
        ("u.csv", "a,b\n\x1f,2\n", ["a", "b"], ["\x1f", "2"]),
        ("e.csv", "a,a,\n1,2,3\n", ["a", "a (2)", "column 3"], ["1", "2", "3"])):
    put(ws, fname, data)
    r = ask(ws, "rows", path=fname, table=fname.split(".")[0])
    check(r["ok"] and [c["name"] for c in r["columns"]] == cols and texts(r)[0] == first, f"{fname} {r}")
put(ws, "bin.csv", b"\x00\x01\x02" * 100)
x = ask(ws, "open", path="bin.csv")
check(not x["ok"] and "text" in x["error"], "binary csv " + str(x))
put(ws, "none.csv", "")
check(ask(ws, "open", path="none.csv")["tables"][0]["rows"] == 0, "empty csv")
put(ws, "a.csv", "name\nnew\nnew2\n")
check(ask(ws, "open", path="a.csv")["tables"][0]["rows"] == 2, "a changed file is read again")

# speed
put(ws, "big.csv", "id,name,value,word\n" + "".join(f"{i},item {i},{(i * 7919) % 100003},w{i % 50}\n" for i in range(200000)))
for label, op, body in (("open", "open", {}), ("page", "rows", {"offset": 100000}), ("sort", "rows", {"sort": {"column": "value", "desc": True}}),
                        ("next page", "rows", {"sort": {"column": "value", "desc": True}, "offset": 100}), ("find", "rows", {"find": "item 1999"}),
                        ("filter", "rows", {"filters": [{"column": "value", "op": ">", "value": "99999"}]}), ("stats", "stats", {"column": "word"})):
    started = time.time()
    r = ask(ws, op, path="big.csv", table="big", **body)
    took = time.time() - started
    print(f"  200k {label}: {took:.2f}s")
    check(r["ok"] and took < 4, f"200k {label} {took}")
    if label == "open":
        check(r["tables"][0]["rows"] == 200000, "all 200k rows " + str(r)[:200])
print("  cache estimate:", sum(e[2] for e in D._CACHE.values()) // 1048576, "MB")
x = ask(ws, "export", path="big.csv", table="big", format="json")
check(not x["ok"] and "5 MB" in x["error"], "export limit " + str(x)[:100])
D.CSV_READ, keep = 1000, D.CSV_READ
D._CACHE.clear()
r = ask(ws, "open", path="big.csv")
check("first" in r["note"] and 0 < r["tables"][0]["rows"] < 100, "read in part " + str(r))
D.CSV_READ = keep

# ------------------------------------------------ JSON
ws = fresh()
put(ws, "l.json", json.dumps([{"a": 1, "<img onerror=1>": "<img src=x onerror=1>"}, {"a": big, "b": None, "c": ""}, {"a": True, "d": {"e": [1]}}]))
before = snapshot(ws)
r = ask(ws, "rows", path="l.json", table="l")
check(r["ok"] and r["rows"][1][0] == ["n", str(big)] and r["rows"][1][2] == ["z", ""] and r["rows"][1][3] == ["t", ""], "json " + str(r))
check(r["rows"][2][0] == ["b", "true"] and r["rows"][2][4][1] == '{"e": [1]}', "json bool and nested")
check(ask(ws, "stats", path="l.json", table="l", column="<img onerror=1>")["ok"], "hostile json column")
check(snapshot(ws) == before, "json unchanged")
put(ws, "o.json", json.dumps({"users": [{"n": "x"}], "prices": {"a": {"p": 1}, "b": {"p": 2}}, "conf": {"x": 1}, "version": 3}))
r = ask(ws, "open", path="o.json")
check({t["name"]: t["rows"] for t in r["tables"]} == {"users": 1, "prices": 2, "conf": 1, "(other values)": 1}, "one table per key " + str(r))
put(ws, "ids.json", json.dumps({k: {"age": 1, "n": k} for k in "abc"}))
r = ask(ws, "rows", path="ids.json", table="ids")
check(r["ok"] and r["total"] == 3 and r["columns"][0]["name"] == "key", "id -> record " + str(r))
for fname, data, rows in (("kv.json", '{"a":1,"b":"two"}', 2), ("s.json", '"just text"', 1), ("m.json", "[1,2,3]", 3),
                          ("ll.json", "[[1,2],[3]]", 2), ("e.json", "[]", 0), ("big-int.json", f"[{'9' * 100}]", 1)):
    put(ws, fname, data)
    r = ask(ws, "open", path=fname)
    check(r["ok"] and r["tables"][0]["rows"] == rows, f"{fname} {r}")
put(ws, "bad.json", '{"a": [1, 2')
x = ask(ws, "open", path="bad.json")
check(not x["ok"] and "damaged at line 1" in x["error"], "damaged " + str(x))
put(ws, "deep.json", "[" * 100000 + "]" * 100000)
x = ask(ws, "open", path="deep.json")
check(x["ok"] or "deeply" in x["error"] or "damaged" in x["error"], "deep " + str(x)[:100])
put(ws, "h.json", '["\\ud800", "ok 🎉"]')
check(ask(ws, "rows", path="h.json", table="h")["ok"], "half an emoji")
put(ws, "x.jsonl", '{"a":1}\nnot json\n{"a":2}\n\n')
r = ask(ws, "open", path="x.jsonl")
check(r["tables"][0]["rows"] == 2 and "line 2" in r["note"], "jsonl " + str(r))
D.JSON_READ = 1000
put(ws, "huge.json", json.dumps([{"i": i, "t": "č" * 5} for i in range(1000)], ensure_ascii=False))
r = ask(ws, "open", path="huge.json")
check(r["ok"] and 0 < r["tables"][0]["rows"] < 100 and "first" in r["note"], "partial list " + str(r)[:200])
put(ws, "hugeo.json", json.dumps({"a": "x" * 2000}))
x = ask(ws, "open", path="hugeo.json")
check(not x["ok"] and "too big" in x["error"], "too big object " + str(x))

# the Windows forms of a database address
check(D._uri("C:\\Users\\a b\\x#?.db") == "file:///C:/Users/a%20b/x%23%3F.db", D._uri("C:\\Users\\a b\\x#?.db"))
check(D._uri("\\\\srv\\share\\x.db") == "file:////srv/share/x.db", D._uri("\\\\srv\\share\\x.db"))
check(D._uri("/a/b.db") == "file:///a/b.db", D._uri("/a/b.db"))
check(not D.api("nope", {}, ws)["ok"] and not D.api("rows", {"path": "l.json", "table": "l", "offset": "x"}, ws)["ok"], "bad asks")
source = open(os.path.join(PY, "pycmd_data.py"), encoding="utf-8").read()
check("subprocess" not in source and '"w"' not in source and '"wb"' not in source, "no writing code")

shutil.rmtree(TMP, ignore_errors=True)
print(f"{passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
