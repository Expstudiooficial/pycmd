"""Data: look inside the SQLite, CSV/TSV and JSON files a person's scripts make.

Read only: nothing here ever changes a file. Hidden files and folders (.pycmd holds the AI keys) are never
listed or opened.
"""

from __future__ import annotations

import collections
import csv
import io
import json
import math
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import threading
import time
from urllib.parse import quote

SQLITE_EXT = (".db", ".sqlite", ".sqlite3")
TEXT_EXT = (".csv", ".tsv", ".json", ".jsonl")
SKIP_DIRS = {"__pycache__", "node_modules", "venv", "site-packages"}
MAGIC = b"SQLite format 3\x00"
MAX_FILES = 200
CUT = 300                        # longer text is shortened in the grid
CELL_MAX = 200 * 1024
EXPORT_MAX = 5 * 1024 * 1024
SQL_ROWS = 1000
SQL_SECONDS = 5.0
BROWSE_SECONDS = 10.0
MAX_COLUMNS = 500
CACHE_BYTES = 40 * 1024 * 1024
CSV_READ = 40 * 1024 * 1024
JSON_READ = 8 * 1024 * 1024      # parsed JSON takes several times the file's size
SEP = "\x1f"
OPS = ("has", "=", ">", "<", "empty", "not empty")
NUMBER = re.compile(r"\s*[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?\s*\Z", re.ASCII)

_LOCK = threading.Lock()
_CACHE: collections.OrderedDict = collections.OrderedDict()   # path -> (stamp, parsed)


class Problem(Exception):
    pass


# ------------------------------------------------------------------ files
def _ext(name: str) -> str:
    return os.path.splitext(name)[1].lower()


def _has_magic(path: str) -> bool:
    try:
        with open(path, "rb") as handle:
            return handle.read(16) == MAGIC
    except OSError:
        return False


def _hidden(parts) -> bool:
    return any(p.startswith(".") or p.lower() in SKIP_DIRS for p in parts[:-1]) or parts[-1].startswith(".")


def _resolve(workspace: str, rel) -> str:
    """The real file behind a workspace path. A link that leads outside or into a hidden folder is refused."""
    rel = str(rel or "").replace("\\", "/")
    parts = [p for p in rel.split("/") if p not in ("", ".")]
    if not parts or rel.startswith("/") or "\x00" in rel or ".." in parts or ":" in parts[0] or _hidden(parts):
        raise Problem("That file cannot be opened here.")
    root = os.path.realpath(workspace)
    full = os.path.realpath(os.path.join(root, *parts))
    if not full.startswith(os.path.join(root, "")) or _hidden(os.path.relpath(full, root).split(os.sep)):
        raise Problem("That file cannot be opened here.")
    if not os.path.isfile(full):
        raise Problem("That file is not there any more.")
    if _ext(full) not in SQLITE_EXT + TEXT_EXT and not (_ext(full) == ".dat" and _has_magic(full)):
        raise Problem("Data opens databases, CSV, TSV and JSON files.")
    return full


def _files(workspace: str) -> list:
    found = []
    for folder, dirs, names in os.walk(workspace):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d.lower() not in SKIP_DIRS]
        for name in names:
            ext = _ext(name)
            if name.startswith(".") or ext not in SQLITE_EXT + TEXT_EXT + (".dat",):
                continue
            path = os.path.join(folder, name)
            try:
                rel = os.path.relpath(path, workspace).replace(os.sep, "/")
                if os.path.islink(path):
                    _resolve(workspace, rel)
                if ext == ".dat" and not _has_magic(path):
                    continue
                info = os.stat(path)
            except (OSError, Problem):
                continue
            kind = "sqlite" if ext in SQLITE_EXT + (".dat",) else ext[1:]
            found.append({"path": _clean(rel), "name": _clean(name), "kind": kind,
                          "size": info.st_size, "mtime": int(info.st_mtime)})
    found.sort(key=lambda f: (-f["mtime"], f["path"]))
    return found[:MAX_FILES]


# ------------------------------------------------------------------ values
def _clean(text: str) -> str:
    # half an emoji in a damaged file would make the reply impossible to send
    return text if text.isascii() else text.encode("utf-8", "replace").decode("utf-8")


def _size(n: int) -> str:
    return f"{n} bytes" if n < 1024 else f"{n / 1024:.0f} KB" if n < 1048576 else f"{n / 1048576:.1f} MB"


def _text(value) -> str:
    if value is None:
        return ""
    if value is True or value is False:
        return "true" if value else "false"
    if isinstance(value, str):
        return value
    if isinstance(value, bytes):
        return f"<{_size(len(value))} of data>"
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def _number(value):
    """The number a value stands for, or None. Whole numbers stay exact however big."""
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return None if value != value else value
    if isinstance(value, str) and len(value) < 400 and NUMBER.match(value):
        try:
            return int(value)
        except ValueError:
            return float(value)
    return None


def _mark(value, typed: bool) -> str:
    """n number, t text, z NULL, b true/false, x bytes. typed: the file says what a value is (not CSV)."""
    if value is None:
        return "z"
    if isinstance(value, bool):
        return "b"
    if isinstance(value, (int, float)):
        return "n"
    if isinstance(value, bytes):
        return "x"
    return "n" if not typed and _number(value) is not None else "t"


def _cell(value, typed=True) -> list:
    text = _text(value)
    out = [_mark(value, typed), _clean(text[:CUT])]
    if len(text) > CUT:
        out.append(len(text))
    return out


def _empty(value) -> bool:
    return value is None or value == ""


def _key(value):
    number = _number(value)
    return (0, number, "") if number is not None else (1, 0, _text(value).casefold())


def _match(value, op: str, want: str) -> bool:
    if op == "empty":
        return _empty(value)
    if op == "not empty":
        return not _empty(value)
    if value is None:
        return False
    if op == "has":
        return want.casefold() in _text(value).casefold()
    number, wanted = _number(value), _number(want)
    if number is not None and wanted is not None:
        return number == wanted if op == "=" else number > wanted if op == ">" else number < wanted
    text, want = _text(value).casefold(), want.casefold()
    if op == "=":
        return text == want
    if value == "":
        return False
    return text > want if op == ">" else text < want


def _whole(value, typed=True) -> dict:
    text = _text(value)
    out = {"ok": True, "type": _mark(value, typed), "text": _clean(text[:CELL_MAX]), "length": len(text)}
    if len(text) > CELL_MAX:
        out["note"] = f"Only the first {_size(CELL_MAX)} are shown."
    return out


# ------------------------------------------------------------------ what was asked for
def _wanted(body: dict, names: list):
    """(find, [(column index, op, value)], sort column index or None, descending)."""
    def index(name):
        if name not in names:
            raise Problem(f"There is no column called {name}.")
        return names.index(name)

    filters = []
    for f in body.get("filters") or []:
        if f.get("op") not in OPS:
            raise Problem("That filter is not known.")
        filters.append((index(f.get("column")), f["op"], str(f.get("value") or "")))
    sort = body.get("sort") or {}
    column = index(sort["column"]) if sort.get("column") is not None else None
    return str(body.get("find") or "").casefold(), filters, column, bool(sort.get("desc"))


def _window(body: dict):
    try:
        return max(0, int(body.get("offset") or 0)), min(200, max(1, int(body.get("limit") or 100)))
    except (TypeError, ValueError):
        raise Problem("That page of rows cannot be read.")


def _which(columns: list, body: dict) -> int:
    try:
        index = int(body.get("column"))
        if 0 <= index < len(columns):
            return index
    except (TypeError, ValueError):
        pass
    raise Problem("There is no such cell.")


# ------------------------------------------------------------------ tables held in memory
class Table:
    def __init__(self, name, columns, rows, get, typed=True):
        self.name, self.columns, self.rows, self.get, self.typed = name, columns, rows, get, typed
        self._view = self._kinds = None

    def kinds(self) -> list:
        if self._kinds is None:
            seen = [set() for _ in self.columns]
            for row in self.rows[:1000]:
                for have, value in zip(seen, self.get(row)):
                    if not _empty(value):
                        mark = _mark(value, self.typed)
                        have.add("data" if isinstance(value, (dict, list)) else
                                 {"n": "number", "t": "text", "b": "true/false", "x": "bytes"}[mark])
            self._kinds = [s.pop() if len(s) == 1 else "mixed" if s else "" for s in seen]
        return self._kinds

    def info(self) -> list:
        return [{"name": _clean(n), "type": k} for n, k in zip(self.columns, self.kinds())]

    def view(self, body: dict) -> list:
        find, filters, column, desc = _wanted(body, [_clean(n) for n in self.columns])
        key = (find, tuple(filters), column, desc)
        if self._view and self._view[0] == key:
            return self._view[1]
        rows, get = self.rows, self.get
        if find:
            # a CSV row is one joined string: searching it whole is much faster than cell by cell
            rows = [r for r in rows if (find in r.casefold() if type(r) is str else
                                        any(find in _text(v).casefold() for v in get(r)))]
        for i, op, want in filters:
            rows = [r for r in rows if _match(get(r)[i], op, want)]
        if column is not None:
            keyed, blank = [], []
            for row in rows:
                value = get(row)[column]
                if _empty(value):
                    blank.append(row)
                else:
                    keyed.append((_key(value), row))
            keyed.sort(key=lambda pair: pair[0], reverse=desc)
            rows = [row for _, row in keyed] + blank
        self._view = (key, rows)
        return rows

    def stats(self, rows: list, i: int) -> dict:
        counts = collections.Counter()
        empty = total = 0
        numbers = []
        low = high = None
        for row in rows:
            value = self.get(row)[i]
            if _empty(value):
                empty += 1
                continue
            total += 1
            counts[_text(value)] += 1
            number = _number(value)
            if number is not None:
                numbers.append(number)
            key = _key(value)
            if low is None or key < low[0]:
                low = (key, value)
            if high is None or key > high[0]:
                high = (key, value)
        average = None
        if numbers:
            try:
                average = sum(numbers) / len(numbers)
            except (OverflowError, ValueError):
                pass
        return _stats(len(rows), empty, len(counts), low and low[1], high and high[1], average,
                      counts.most_common(10))


def _stats(count, empty, different, low, high, average, common) -> dict:
    if average is not None:
        average = f"{average:.10g}" if math.isfinite(average) else str(average)
    return {"ok": True, "count": count, "empty": empty, "different": different,
            "min": None if low is None else _cell(low)[1], "max": None if high is None else _cell(high)[1],
            "average": average, "common": [{"value": _cell(v)[1], "count": n} for v, n in common]}


# ------------------------------------------------------------------ CSV
def _decode(data: bytes):
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return data.decode("utf-16", "replace")
    if b"\x00" in data[:4096]:
        raise Problem("This does not look like a text file - it may be damaged or something else renamed.")
    for encoding in ("utf-8-sig", "cp1250"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            pass
    return data.decode("latin-1")


def _separator(text: str, ext: str) -> str:
    if ext == ".tsv":
        return "\t"
    head = text[:64 * 1024]
    best, score = ",", (0, 0)
    for sep in (",", ";", "\t", "|"):
        widths = []
        try:
            for row in csv.reader(io.StringIO(head, newline=""), delimiter=sep):
                if row:
                    widths.append(len(row))
                if len(widths) >= 50:
                    break
        except csv.Error:
            continue
        if widths:
            width, times = collections.Counter(widths).most_common(1)[0]
            if width > 1 and (times / len(widths), width) > score:
                best, score = sep, (times / len(widths), width)
    return best


def _is_header(row: list) -> bool:
    return any(c.strip() for c in row) and not any(
        _number(c) is not None or re.match(r"\s*\d{1,4}[-./]\d{1,2}[-./]\d{1,4}", c) for c in row)


def _names(raw: list) -> list:
    out, seen = [], set()
    for i, name in enumerate(raw):
        name = name.strip()[:200] or f"column {i + 1}"
        base, n = name, 2
        while name in seen:
            name, n = f"{base} ({n})", n + 1
        seen.add(name)
        out.append(name)
    return out


def _read_csv(path: str):
    with open(path, "rb") as handle:
        data = handle.read(CSV_READ + 1)
    partial = len(data) > CSV_READ
    if partial:
        data = data[:data.rfind(b"\n", 0, CSV_READ) + 1]
    text = _decode(data)
    csv.field_size_limit(10 * 1024 * 1024)
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=_separator(text, _ext(path)))
    rows, header, width, used = [], None, 0, 0
    try:
        for fields in reader:
            if not fields:
                continue
            if len(fields) > MAX_COLUMNS:
                fields, partial = fields[:MAX_COLUMNS], True
            width = max(width, len(fields))
            if header is None:
                header = fields if _is_header(fields) else []
                if header:
                    continue
            # one string per row takes a fraction of the memory of a list of strings
            row = SEP.join(fields)
            if row.count(SEP) != len(fields) - 1:
                row = tuple(fields)
                used += 60 * len(fields)
            used += sys.getsizeof(row) + 8
            if used > CACHE_BYTES:
                partial = True
                break
            rows.append(row)
    except csv.Error as error:
        raise Problem(f"This table is damaged near line {reader.line_num}: {error}.")
    header = header or []
    columns = _names(header + [""] * (width - len(header)))

    def get(row):
        fields = row.split(SEP) if type(row) is str else list(row)
        return fields + [None] * (width - len(fields))

    note = f"This file is big: only the first {len(rows):,} rows are read." if partial else ""
    name = os.path.splitext(os.path.basename(path))[0]
    return {"tables": [Table(name, columns, rows, get, typed=False)], "note": note}, used


# ------------------------------------------------------------------ JSON
def _records(name: str, items: list, keys=None):
    """A table from a list: of objects, of lists, or of plain values. keys: the names, for an id -> record object."""
    dicts = all(isinstance(x, dict) for x in items)
    if items and dicts:
        found = {}
        for item in items:
            for k in item:
                if k not in found and len(found) < MAX_COLUMNS:
                    found[k] = None
        cols = list(found)
        if keys is not None:
            label = "key"
            while label in found:
                label = "_" + label
            return Table(name, [label] + cols, list(zip(keys, items)),
                         lambda r: [r[0]] + [r[1].get(c) for c in cols])
        return Table(name, cols, items, lambda r: [r.get(c) for c in cols])
    if items and all(isinstance(x, list) for x in items):
        width = min(MAX_COLUMNS, max(map(len, items)))
        return Table(name, [f"column {i + 1}" for i in range(width)], items,
                     lambda r: r[:width] + [None] * (width - len(r)))
    return Table(name, ["key", "value"], list(enumerate(items)), list)


def _tables(data, name: str) -> list:
    if isinstance(data, list):
        return [_records(name, data)]
    if not isinstance(data, dict):
        return [Table(name, ["key", "value"], [("value", data)], list)]
    values = list(data.values())
    if len(values) > 2 and all(isinstance(v, dict) and v for v in values):
        if set(values[0]).intersection(*values[1:]):
            return [_records(name, values, list(data))]
    tables, rest = [], []
    for key, value in data.items():
        if isinstance(value, list) and value and len(tables) < 100:
            tables.append(_records(key, value))
        elif isinstance(value, dict) and value and len(tables) < 100:
            if all(isinstance(v, dict) for v in value.values()):
                tables.append(_records(key, list(value.values()), list(value)))
            else:
                tables.append(Table(key, ["key", "value"], list(value.items()), list))
        else:
            rest.append((key, value))
    if rest or not tables:
        label = "(other values)" if tables else name
        tables.append(Table(label, ["key", "value"], rest, list))
    return tables


def _partial_list(text: str) -> list:
    """The items of a JSON list that was cut off, as far as they are whole."""
    decoder, items = json.JSONDecoder(), []
    at = len(text) - len(text.lstrip())
    if text[at:at + 1] != "[":
        raise Problem("This JSON file is too big to open here (over 8 MB). A list of records could be read in part.")
    at += 1
    skip = re.compile(r"[\s,]*")
    while True:
        at = skip.match(text, at).end()
        try:
            item, end = decoder.raw_decode(text, at)
        except ValueError:
            return items
        if end >= len(text):     # a number cut in half still parses
            return items
        items.append(item)
        at = end


def _read_json(path: str):
    with open(path, "rb") as handle:
        data = handle.read(JSON_READ + 1)
    partial = len(data) > JSON_READ
    lines = _ext(path) == ".jsonl"
    if partial:
        data = data[:data.rfind(b"\n", 0, JSON_READ) + 1] if lines else data[:JSON_READ]
    # a cut can fall inside a letter; that letter is in an item that gets dropped anyway
    text = data.decode("utf-8-sig", "replace") if partial else _decode(data)
    name = os.path.splitext(os.path.basename(path))[0]
    note, bad = "", 0
    if lines:
        items = []
        for number, line in enumerate(text.split("\n"), 1):
            if line.strip():
                try:
                    items.append(json.loads(line))
                except (ValueError, RecursionError):
                    bad, note = bad + 1, note or str(number)
        if bad and not items:
            raise Problem("No line in this file is valid JSON - it looks damaged.")
        if bad:
            note = f"{bad} damaged line{'s' if bad > 1 else ''} left out (the first is line {note})."
        tables = [_records(name, items)]
    elif partial:
        tables = [_records(name, _partial_list(text))]
    else:
        try:
            tables = _tables(json.loads(text), name)
        except json.JSONDecodeError as error:
            raise Problem(f"This JSON file is damaged at line {error.lineno}, column {error.colno}: {error.msg}.")
    if partial:
        note = (note + " " if note else "") + f"This file is big: only the first {len(tables[0].rows):,} items are read."
    return {"tables": tables, "note": note}, len(data) * 5


def _parsed(path: str) -> dict:
    info = os.stat(path)
    stamp = (info.st_mtime_ns, info.st_size)
    hit = _CACHE.get(path)
    if hit and hit[0] == stamp:
        _CACHE.move_to_end(path)
        return hit[1]
    _CACHE.pop(path, None)
    parsed, used = (_read_csv if _ext(path) in (".csv", ".tsv") else _read_json)(path)
    _CACHE[path] = (stamp, parsed, used)
    while len(_CACHE) > 1 and sum(e[2] for e in _CACHE.values()) > CACHE_BYTES:
        _CACHE.popitem(last=False)
    return parsed


def _table(parsed: dict, name) -> Table:
    for table in parsed["tables"]:
        if _clean(table.name) == name:
            return table
    raise Problem("That table is not in the file.")


def _memory(op: str, path: str, body: dict) -> dict:
    if op == "sql":
        raise Problem("SQL works on databases. Here, use the find box and the column filters.")
    parsed = _parsed(path)
    if op == "open":
        return {"ok": True, "kind": _ext(path)[1:], "note": parsed["note"],
                "tables": [{"name": _clean(t.name), "rows": len(t.rows), "columns": t.info()}
                           for t in parsed["tables"]]}
    table = _table(parsed, body.get("table"))
    rows = table.view(body)
    if op == "rows":
        offset, limit = _window(body)
        return {"ok": True, "columns": table.info(), "total": len(rows), "offset": offset,
                "rows": [[_cell(v, table.typed) for v in table.get(r)] for r in rows[offset:offset + limit]]}
    if op == "cell":
        offset = _window(body)[0]
        if offset >= len(rows):
            raise Problem("There is no such cell.")
        return _whole(table.get(rows[offset])[_which(table.columns, body)], table.typed)
    if op == "stats":
        names = [_clean(n) for n in table.columns]
        if body.get("column") not in names:
            raise Problem("There is no such column.")
        return table.stats(rows, names.index(body["column"]))
    return _export(path, table.name, [_clean(n) for n in table.columns],
                   (table.get(r) for r in rows), body, table.typed)


# ------------------------------------------------------------------ SQLite
def _uri(path: str) -> str:
    path = path.replace("\\", "/")
    if re.match(r"[A-Za-z]:", path):
        path = "/" + path                       # C:/x -> file:///C:/x
    elif path.startswith("//"):
        path = "//" + path                      # a network share keeps its slashes after an empty host
    return "file:" + ("//" if path.startswith("/") and not path.startswith("//") else "") + \
        quote(path, safe="/:")


def _quote(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _authorize(action, first, second, database, source):
    if action in (sqlite3.SQLITE_SELECT, sqlite3.SQLITE_READ, 33):      # 33: a recursive WITH
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_FUNCTION and str(second).lower() != "load_extension":
        return sqlite3.SQLITE_OK
    # data_version: full-text search tables ask for it themselves
    if action == sqlite3.SQLITE_PRAGMA and str(first).lower() in ("table_info", "table_xinfo", "data_version"):
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY


class _Db:
    """A connection that cannot write. seconds: what one request may take in all."""

    def __init__(self, path: str, seconds: float):
        self.path, self.seconds, self.temp, self.con = path, seconds, None, None

    def __enter__(self):
        if not _has_magic(self.path):
            if os.path.getsize(self.path):
                raise Problem("This is not a SQLite database, or it is damaged.")
        try:
            self._open()
        except BaseException:
            self.__exit__()
            raise
        return self

    def _open(self):
        path, extra = self.path, "?mode=ro"
        with open(path, "rb") as handle:
            wal = handle.read(20)[18:20] == b"\x02\x02"
        if wal and not os.path.exists(path + "-shm"):
            # SQLite would create -wal and -shm files beside the database, even read-only
            if not os.path.exists(path + "-wal") or not os.path.getsize(path + "-wal"):
                extra += "&immutable=1"
            elif os.path.getsize(path) + os.path.getsize(path + "-wal") < 200 * 1024 * 1024:
                self.temp = tempfile.mkdtemp(prefix="pycmd-data-")
                copy = os.path.join(self.temp, "copy.db")
                shutil.copyfile(path, copy)
                shutil.copyfile(path + "-wal", copy + "-wal")
                path = copy
        con = self.con = sqlite3.connect(_uri(path) + extra, uri=True, timeout=2, check_same_thread=False)
        con.text_factory = lambda raw: raw.decode("utf-8", "replace")
        con.execute("PRAGMA query_only=1")
        if hasattr(con, "setlimit"):
            con.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 50 * 1024 * 1024)
        con.create_function("pycmd_match", 3, _match, deterministic=True)
        con.create_function("pycmd_find", -1, lambda needle, *values: any(
            needle in _text(v).casefold() for v in values), deterministic=True)
        con.set_authorizer(_authorize)
        self.until = time.monotonic() + self.seconds
        con.set_progress_handler(lambda: time.monotonic() > self.until, 1000)

    def __exit__(self, *exc):
        if self.con:
            self.con.close()
        if self.temp:
            shutil.rmtree(self.temp, ignore_errors=True)

    def all(self, sql, args=()):
        return self.con.execute(sql, args).fetchall()

    def tables(self) -> list:
        return [name for name, in self.all(
            "SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' "
            "ORDER BY type, name")]

    def columns(self, table: str) -> list:
        return [(row[1], row[2] or "") for row in self.all(f"PRAGMA table_xinfo({_quote(table)})") if row[6] != 1]

    def query(self, body: dict):
        """(table, columns, ' FROM ... WHERE ...', args, ' ORDER BY ...') from names that exist only."""
        table = body.get("table")
        if table not in self.tables():
            raise Problem("That table is not in the database.")
        columns = self.columns(table)
        names = [c[0] for c in columns]
        find, filters, column, desc = _wanted(body, names)
        where, args = [], []
        if find:
            # a function takes at most 127 arguments
            chunks = [names[i:i + 100] for i in range(0, len(names), 100)]
            where.append("(" + " OR ".join(f"pycmd_find(?, {', '.join(map(_quote, c))})" for c in chunks) + ")")
            args += [find] * len(chunks)
        for i, op, want in filters:
            where.append(f"pycmd_match({_quote(names[i])}, ?, ?)")
            args += [op, want]
        order = ""
        if column is not None:
            name = _quote(names[column])
            order = f" ORDER BY ({name} IS NULL OR {name} = ''), {name} {'DESC' if desc else 'ASC'}"
        rest = f" FROM {_quote(table)}" + (" WHERE " + " AND ".join(where) if where else "")
        return table, columns, rest, args, order

    def select(self, columns: list) -> str:
        return "SELECT " + ", ".join(_quote(n) for n, _ in columns)

    def user(self, sql: str):
        """The person's own query: its column names and a cursor."""
        bare = re.sub(r"\A(\s|--[^\n]*(\n|\Z)|/\*.*?\*/|\()+", "", sql, flags=re.S)
        if not re.match(r"(select|with|explain|pragma|values)\b", bare, re.I):
            raise Problem("Data only looks: start with SELECT, WITH, EXPLAIN or PRAGMA table_info.")
        cursor = self.con.execute(sql)
        return [d[0] for d in cursor.description or []], cursor


def _sqlite(op: str, path: str, body: dict) -> dict:
    sql = str(body.get("sql") or "").strip() if op in ("sql", "cell", "export") else ""
    with _Db(path, SQL_SECONDS if op == "sql" or sql else BROWSE_SECONDS) as db:
        if op == "open":
            tables = []
            for name in db.tables():
                try:
                    columns = db.columns(name)
                except sqlite3.Error:
                    columns = []
                try:
                    count = db.all(f"SELECT COUNT(*) FROM {_quote(name)}")[0][0]
                except sqlite3.OperationalError as error:
                    if "locked" in str(error):
                        raise
                    count = None                # too slow to count, or a view that no longer works
                tables.append({"name": _clean(name), "rows": count,
                               "columns": [{"name": _clean(n), "type": _clean(t)} for n, t in columns]})
            return {"ok": True, "kind": "sqlite", "tables": tables,
                    "note": "" if tables else "This database has no tables yet."}
        if op == "sql" or sql:
            names, cursor = db.user(sql)
            if op == "cell":
                row = None
                for _ in range(min(_window(body)[0], SQL_ROWS) + 1):
                    row = cursor.fetchone()
                if row is None:
                    raise Problem("There is no such cell.")
                return _whole(row[_which(names, body)])
            if op == "export":
                table = Table("query", names, _fetch(cursor, 100000), list)
                return _export(path, "query", [_clean(n) for n in names], table.view(body), body)
            rows, more, used = [], False, 0
            for row in cursor:
                if len(rows) == SQL_ROWS or used > EXPORT_MAX:
                    more = True
                    break
                rows.append([_cell(v) for v in row])
                used += sum(len(c[1]) + 8 for c in rows[-1])
            return {"ok": True, "columns": [{"name": _clean(n), "type": ""} for n in names], "rows": rows,
                    "total": len(rows), "offset": 0,
                    "note": f"Only the first {len(rows):,} rows are shown." if more else ""}
        table, columns, rest, args, order = db.query(body)
        names = [c[0] for c in columns]
        if op == "rows":
            offset, limit = _window(body)
            total = db.all("SELECT COUNT(*)" + rest, args)[0][0]
            rows = db.all(db.select(columns) + rest + order + " LIMIT ? OFFSET ?", args + [limit, offset])
            return {"ok": True, "columns": [{"name": _clean(n), "type": _clean(t)} for n, t in columns],
                    "rows": [[_cell(v) for v in row] for row in rows], "total": total, "offset": offset}
        if op == "cell":
            index = _which(columns, body)
            rows = db.all(db.select(columns) + rest + order + " LIMIT 1 OFFSET ?", args + [_window(body)[0]])
            if not rows:
                raise Problem("There is no such cell.")
            return _whole(rows[0][index])
        if op == "stats":
            if body.get("column") not in [_clean(n) for n in names]:
                raise Problem("There is no such column.")
            c = _quote(names[[_clean(n) for n in names].index(body["column"])])
            inner = f"(SELECT CASE WHEN {c} = '' THEN NULL ELSE {c} END AS v{rest})"
            count, filled, different, low, high, average = db.all(
                "SELECT COUNT(*), COUNT(v), COUNT(DISTINCT v), MIN(v), MAX(v), "
                f"AVG(CASE WHEN typeof(v) IN ('integer', 'real') THEN v END) FROM {inner}", args)[0]
            common = db.all(f"SELECT v, COUNT(*) FROM {inner} WHERE v IS NOT NULL GROUP BY v "
                            "ORDER BY COUNT(*) DESC, v LIMIT 10", args)
            return _stats(count, count - filled, different, low, high, average, common)
        cursor = db.con.execute(db.select(columns) + rest + order, args)
        return _export(path, table, [_clean(n) for n in names], cursor, body)


def _fetch(cursor, most: int) -> list:
    rows, used = [], 0
    for row in cursor:
        used += sum(len(v) if isinstance(v, (str, bytes)) else 8 for v in row)
        if len(rows) == most or used > 4 * EXPORT_MAX:
            raise Problem("That is too much to save at once. Add a LIMIT or a WHERE to the query.")
        rows.append(row)
    return rows


# ------------------------------------------------------------------ export
def _export(path: str, table: str, columns: list, rows, body: dict, typed=True) -> dict:
    kind = body.get("format")
    if kind not in ("csv", "json"):
        raise Problem("Save as CSV or JSON.")
    out = io.StringIO()
    writer = csv.writer(out)
    keys = _names(columns) if kind == "json" else columns
    if kind == "csv":
        writer.writerow(columns)
    else:
        out.write("[")
    size = count = 0
    for row in rows:
        if kind == "csv":
            written = writer.writerow([_text(v) for v in row])
        else:
            item = {k: _text(v) if isinstance(v, bytes) or (isinstance(v, float) and not math.isfinite(v)) else v
                    for k, v in zip(keys, row)}
            written = out.write((",\n " if count else "\n ") + json.dumps(item, ensure_ascii=False))
        size += written
        count += 1
        if size > EXPORT_MAX:
            break
    if kind == "json":
        out.write("\n]\n")
    text = _clean(out.getvalue())
    if size > EXPORT_MAX or len(text.encode("utf-8")) > EXPORT_MAX:
        raise Problem("That is over 5 MB. Narrow it with a filter or the find box first.")
    stem = os.path.splitext(os.path.basename(path))[0]
    name = stem if table == stem else f"{stem}-{table}"
    name = re.sub(r"[^\w\-]+", "_", _clean(name)).strip("_")[:80] or "data"
    return {"ok": True, "name": f"{name}.{kind}", "text": text, "rows": count}


# ------------------------------------------------------------------ the door
def api(op: str, body: dict, workspace: str) -> dict:
    try:
        body = body or {}
        if op == "files":
            return {"ok": True, "files": _files(workspace)}
        if op not in ("open", "rows", "cell", "sql", "stats", "export"):
            raise Problem("Data does not know how to do that.")
        path = _resolve(workspace, body.get("path"))
        if _ext(path) in TEXT_EXT:
            with _LOCK:
                return _memory(op, path, body)
        return _sqlite(op, path, body)
    except Problem as error:
        return {"ok": False, "error": str(error)}
    except sqlite3.Error as error:
        return {"ok": False, "error": _explain(str(error))}
    except sqlite3.Warning as error:            # before 3.12: two statements at once
        return {"ok": False, "error": _explain(str(error))}
    except OSError as error:
        return {"ok": False, "error": f"The file could not be read: {error.strerror or error}."}
    except (MemoryError, OverflowError):
        return {"ok": False, "error": "That is too big to work with here."}
    except RecursionError:
        return {"ok": False, "error": "This file is nested too deeply to open."}
    except Exception as error:  # the page must always get an answer
        return {"ok": False, "error": f"That did not work: {_clean(str(error))[:300]}"}


def _explain(message: str) -> str:
    low = message.lower()
    if "locked" in low or "busy" in low:
        return "Another program is writing to this database right now. Try again in a moment."
    if "interrupted" in low:
        return "That took too long and was stopped. Try a smaller question (add WHERE or LIMIT)."
    if "not authorized" in low or "prohibited" in low or "readonly" in low:
        if "readonly" in low:
            return "This database was left half-written. Run the script that made it once, then look again."
        return "Data only looks - that would change something or reach outside this database, so it was refused."
    if "not a database" in low or "malformed" in low:
        return "This is not a SQLite database, or it is damaged."
    if "one statement" in low:
        return "Run one statement at a time."
    return _clean(message)[:300]
