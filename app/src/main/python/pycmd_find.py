"""Find Everything: one search over the person's own things - files, notes boards, journal,
office documents, Creator games, timers, calculator history and AI chats.

Read only. From the tool store (where API keys also live) only the keys named here are ever looked at,
and hidden files and folders are never opened.
"""

from __future__ import annotations

import html
import json
import os
import re
import stat
import sys
import threading
import time
import unicodedata

MAX_FILE = 1024 * 1024
MAX_STORE = 16 * 1024 * 1024
MAX_GAME = 8 * 1024 * 1024
CACHE_BYTES = 20 * 1024 * 1024
SECONDS = 2.0
SKIP_DIRS = {"__pycache__", "node_modules", "venv", "site-packages"}
# only the name of these is searched
BINARY = {"png", "jpg", "jpeg", "gif", "webp", "heic", "bmp", "ico", "mp3", "m4a", "ogg", "opus", "flac", "wav",
          "mp4", "mkv", "webm", "mov", "zip", "gz", "xz", "bz2", "7z", "rar", "tar", "apk", "exe", "dll", "so", "o",
          "a", "whl", "jar", "iso", "pyc", "pdf", "docx", "xlsx", "pptx", "ttf", "otf", "woff", "woff2", "db",
          "sqlite", "bin", "class", "wasm", "z"}
GAME_EXT = ".pcgame"
OFFICE_NAMES = {"md": "Markdown", "cv": "CV Studio", "vault": "Snippet Vault", "pdf": "PDF Press"}
KINDS = (("file", "Files"), ("board", "Notes"), ("journal", "Journal"), ("office", "Office"),
         ("creator", "Creator"), ("chat", "AI chats"), ("timer", "Timers"), ("calc", "Calculator"))
# inside an office document these hold ids, colours, fonts and pictures, not words
OFFICE_SKIP = {"id", "src", "bg", "sky", "c", "col", "color", "fg", "ac", "font", "al", "ty", "s", "tr", "tpl", "f",
               "media", "st", "cf", "a", "b"}
SHAPES = {"text", "rect", "ellipse", "img", "image", "line", "arrow", "shape", "round", "diamond"}

_LOCK = threading.Lock()
_CACHE: dict = {}  # path -> (stamp, records, bytes, last search that used it)
_used = 0
_search = 0

_MARKS = re.compile("[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]+")
_QUERY = re.compile(r'"([^"]*)"|([^\s"]+)')
_TAG_BREAK = re.compile(r"<(?:br|/p|/h[1-6]|/li|/tr|/div|/blockquote|/pre)\b[^>]*>", re.I)
_TAG = re.compile(r"<[^>]*>")


def fold(text: str) -> str:
    """Without case or accents. Line breaks stay where they are."""
    if text.isascii():
        return text.lower()
    return _MARKS.sub("", unicodedata.normalize("NFKD", text.casefold()))


class Record:
    __slots__ = ("kind", "title", "where", "text", "open", "at", "ftitle", "ftext")

    def __init__(self, kind, title, text, target, at=0, where=""):
        self.kind, self.title, self.where, self.open = kind, _clean(title)[:200], _clean(where)[:200], target
        self.text = _clean(text)
        self.at = int(at) if isinstance(at, (int, float)) and 0 <= at < 1e11 else 0
        self.ftitle, self.ftext = fold(self.title), fold(self.text)

    def size(self) -> int:
        return sys.getsizeof(self.text) + sys.getsizeof(self.ftext) + 600


def _clean(value) -> str:
    text = value if isinstance(value, str) else ""
    # half an emoji in a damaged store would make the reply impossible to send
    return text.encode("utf-8", "replace").decode("utf-8").replace("\r\n", "\n").replace("\r", "\n")


# ------------------------------------------------------------------ reading
def _is_link(entry) -> bool:
    if entry.is_symlink():
        return True
    junction = getattr(os.path, "isjunction", None)
    return bool(junction and junction(entry.path))


def _long(path: str) -> str:
    """Windows refuses paths over 260 characters unless they carry this prefix."""
    if os.name != "nt" or path.startswith("\\\\?\\"):
        return path
    path = os.path.abspath(path)
    return "\\\\?\\UNC\\" + path[2:] if path.startswith("\\\\") else "\\\\?\\" + path


def _text_of(path: str, limit: int) -> str:
    with open(path, "rb") as handle:
        data = handle.read(limit + 1)
    if len(data) > limit or b"\0" in data[:8192]:
        return ""
    return data.decode("utf-8-sig", "replace")


def _json_of(path: str, limit: int):
    return json.loads(_text_of(path, limit))


def _cached(path: str, stamp, build) -> list:
    """build() -> records, kept until the file changes. A source that cannot be read gives nothing."""
    global _used
    with _LOCK:
        hit = _CACHE.get(path)
        if hit and hit[0] == stamp:
            _CACHE[path] = (stamp, hit[1], hit[2], _search)
            return hit[1]
    try:
        records = build()
    except Exception:  # noqa: BLE001 - damaged, locked or half written: the rest is still searched
        records = []
    size = sum(r.size() for r in records) + 400
    with _LOCK:
        old = _CACHE.pop(path, None)
        if old:
            _used -= old[2]
        if _used + size > CACHE_BYTES:
            # only what this search has not needed makes room, or a big project would empty the cache on every letter
            for key in [k for k, v in _CACHE.items() if v[3] != _search]:
                _used -= _CACHE.pop(key)[2]
                if _used + size <= CACHE_BYTES:
                    break
        if _used + size <= CACHE_BYTES:
            _CACHE[path] = (stamp, records, size, _search)
            _used += size
    return records


def _source(path: str, limit: int, build) -> list:
    """A store file: build(parsed json, mtime) -> records."""
    path = _long(path)
    try:
        info = os.stat(path)
    except OSError:
        return []
    if not stat.S_ISREG(info.st_mode) or info.st_size > limit:
        return []
    return _cached(path, (info.st_mtime_ns, info.st_size), lambda: build(_json_of(path, limit), info.st_mtime))


def _dicts(value) -> list:
    return [v for v in value if isinstance(v, dict)] if isinstance(value, list) else []


def _ms(value) -> float:
    return value / 1000 if isinstance(value, (int, float)) else 0


def _each(records: list, items, make) -> None:
    """One broken entry must not hide the others."""
    for item in items:
        try:
            record = make(item)
        except Exception:  # noqa: BLE001
            continue
        if record:
            records.append(record)


# ------------------------------------------------------------------ the tool pages' store
def _strings(node, out: list, depth: int = 0) -> None:
    if depth > 40:
        return
    if isinstance(node, str):
        if node and not node.startswith("data:"):
            out.append(node)
    elif isinstance(node, list):
        for item in node:
            _strings(item, out, depth + 1)
    elif isinstance(node, dict):
        for key, value in node.items():
            if key in OFFICE_SKIP or (key == "t" and "x" in node and value in SHAPES):
                continue
            if key == "html" and isinstance(value, str):
                plain = html.unescape(_TAG.sub("", _TAG_BREAK.sub("\n", value)))
                out.append(plain.replace("\xa0", " ").strip())
            else:
                _strings(value, out, depth + 1)


def _store_records(data, mtime) -> list:
    if not isinstance(data, dict):
        return []

    def value(key):
        try:
            return json.loads(data[key])
        except (KeyError, TypeError, ValueError, RecursionError):
            return None

    records: list = []

    def journal(e):
        date = str(e.get("date") or "")
        try:
            at = time.mktime(time.strptime(date, "%Y-%m-%d"))
        except (ValueError, OverflowError):
            at = 0
        body = str(e.get("body") or "")
        title = str(e.get("title") or "") or body.strip().split("\n")[0][:60] or "Untitled"
        return Record("journal", title, body, {"to": "journal", "id": e.get("id")}, at, date)

    def office(m):
        doc_id = m.get("id")
        if not isinstance(doc_id, str) or not doc_id:
            return None
        out: list = []
        _strings(value("office.d." + doc_id), out)
        kind = str(m.get("type") or "")
        return Record("office", str(m.get("name") or "Untitled"), "\n".join(out),
                      {"to": "office", "id": doc_id}, _ms(m.get("mod")),
                      OFFICE_NAMES.get(kind, kind.capitalize()))

    def timer(t):
        name = str(t.get("name") or "Timer")
        total = int(t.get("total") or 0) // 1000
        length = f"{total // 3600}:{total // 60 % 60:02d}:{total % 60:02d}"
        return Record("timer", name, length, {"to": "timer"}, 0, "Timers")

    def calc(line):
        return Record("calc", line, line, {"to": "calc"}, 0, "Calculator") if isinstance(line, str) else None

    def chat(c):
        said = [str(i.get("content") or "") for i in _dicts(c.get("items"))
                if i.get("role") in ("user", "assistant", "summary")]
        return Record("chat", str(c.get("title") or "Chat"), "\n".join(said), {"to": "agent", "chat": c.get("id")},
                      _ms(c.get("upd") or c.get("at")), "AI chat")

    _each(records, _dicts(value("journal")), journal)
    _each(records, _dicts(value("office.docs")), office)
    _each(records, _dicts(value("t.list")), timer)
    history = value("calc.hist")
    _each(records, history if isinstance(history, list) else [], calc)
    _each(records, _dicts(value("agent.chats")), chat)
    return records


# ------------------------------------------------------------------ notes and creator
def _board_records(data, mtime) -> list:
    records: list = []
    boards = data.get("boards") if isinstance(data, dict) else None
    for board_id, board in (boards.items() if isinstance(boards, dict) else ()):
        if not isinstance(board, dict):
            continue
        name = str(board.get("name") or "Board")
        at = board.get("saved") or mtime
        records.append(Record("board", name, "", {"to": "board", "board": board_id}, at, "Board"))

        def card(c, board_id=board_id, name=name, at=at):
            lines = [str(c.get("text") or "")]
            lines += [str(i.get("t") or "") for i in _dicts(c.get("items"))]
            lines.append(str(c.get("url") or ""))
            text = "\n".join(line for line in lines if line and not line.startswith("data:"))
            if not text.strip():
                return None
            return Record("board", text.strip().split("\n")[0][:60], text,
                          {"to": "board", "board": board_id, "card": c.get("id")}, at, name)

        _each(records, _dicts(board.get("cards")), card)
    return records


def _game_records(game, mtime, name: str) -> list:
    if not isinstance(game, dict):
        return []
    lines: list = []

    def variables(value):
        if isinstance(value, dict):
            lines.extend("Variable: " + str(key) for key in value)

    variables(game.get("globals"))
    for scene in _dicts(game.get("scenes")):
        lines.append("Scene: " + str(scene.get("name") or ""))
        variables(scene.get("vars"))
        for thing in _dicts(scene.get("objects")):
            lines.append("Object: " + str(thing.get("name") or ""))
            variables(thing.get("vars"))
    return [Record("creator", name, "\n".join(dict.fromkeys(lines)), {"to": "creator", "game": name}, mtime, "Game")]


def _project_records(data, mtime) -> list:
    rows = data.get("projects") if isinstance(data, dict) else None
    records: list = []
    _each(records, rows.items() if isinstance(rows, dict) else (), lambda row: Record(
        "creator", str(row[1].get("name") or "Blocks"), "", {"to": "creator", "project": row[0]},
        row[1].get("saved"), "Block project"))
    return records


# ------------------------------------------------------------------ files
def _files(root: str, deadline: float):
    """(files newest first, ran out of time)."""
    found, stack = [], [(root, "")]
    while stack:
        if time.monotonic() > deadline:
            return found, True
        folder, prefix = stack.pop()
        try:
            with os.scandir(folder) as entries:
                for entry in entries:
                    name = entry.name
                    if name.startswith("."):
                        continue
                    try:
                        if _is_link(entry):
                            continue
                        info = entry.stat()
                        if stat.S_ISDIR(info.st_mode):
                            if name.lower() not in SKIP_DIRS:
                                stack.append((entry.path, prefix + name + "/"))
                        elif stat.S_ISREG(info.st_mode):
                            # games are listed under Creator
                            if not (prefix == "creator/" and name.endswith(GAME_EXT)):
                                found.append((info.st_mtime_ns, prefix + name, entry.path, info.st_size))
                    except OSError:
                        continue
        except OSError:
            continue
    found.sort(reverse=True)
    return found, False


def _file_record(rel: str, path: str, size: int, mtime_ns: int) -> Record:
    def build(read: bool):
        folder, _, name = rel.rpartition("/")
        text = ""
        if read and size <= MAX_FILE and os.path.splitext(name)[1][1:].lower() not in BINARY:
            text = _text_of(path, MAX_FILE)
        return [Record("file", name, text, {"to": "file", "path": rel}, mtime_ns / 1e9, folder)]

    made = _cached(path, (mtime_ns, size), lambda: build(True))
    return (made or build(False))[0]  # a file that cannot be read is still found by name


def _records(root: str, kinds: set, deadline: float, late: list):
    pycmd = os.path.join(root, ".pycmd")
    if kinds - {"file", "board", "creator"}:
        yield from _source(os.path.join(pycmd, "tools-store.json"), MAX_STORE, _store_records)
    if "board" in kinds:
        yield from _source(os.path.join(pycmd, "boards.json"), MAX_STORE, _board_records)
    if "creator" in kinds:
        yield from _source(os.path.join(pycmd, "creator.json"), MAX_STORE, _project_records)
        folder = os.path.join(root, "creator")
        try:
            names = os.listdir(folder) if not os.path.islink(folder) else []
        except OSError:
            names = []
        for name in names:
            path = os.path.join(folder, name)
            if name.endswith(GAME_EXT) and not name.startswith(".") and not os.path.islink(path):
                if time.monotonic() > deadline:
                    late.append(True)
                    return
                game_name = name[: -len(GAME_EXT)]
                yield from _source(path, MAX_GAME, lambda g, m, n=game_name: _game_records(g, m, n))
    if "file" in kinds:
        files, cut = _files(root, deadline)
        if cut:
            late.append(True)
        for mtime_ns, rel, path, size in files:
            if time.monotonic() > deadline:
                late.append(True)
                return
            yield _file_record(rel, path, size, mtime_ns)


# ------------------------------------------------------------------ matching
def _terms(query: str) -> list:
    terms = []
    for phrase, word in _QUERY.findall(query):
        term = fold(" ".join(phrase.split()) if phrase else word).strip()
        if term and term not in terms:
            terms.append(term)
    return terms[:12]


def _spans(line: str, terms: list) -> list:
    """Where the terms are in line, as offsets into line itself (folding can change its length)."""
    if line.isascii():
        folded, origin = line.lower(), None
    else:
        parts, origin = [], []
        for index, char in enumerate(line):
            piece = fold(char)
            parts.append(piece)
            origin.extend([index] * len(piece))
        folded = "".join(parts)
    spans = []
    for term in terms:
        at = folded.find(term)
        while at >= 0 and len(spans) < 200:
            end = at + len(term)
            if origin is not None:
                first, last = origin[at], origin[end - 1] + 1
                while last < len(line) and unicodedata.combining(line[last]):
                    last += 1
            else:
                first, last = at, end
            spans.append([first, last])
            at = folded.find(term, end)
    merged: list = []
    for start, end in sorted(spans):
        if merged and start <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return merged


def _snippet(record: Record, terms: list):
    """(line number, snippet, hits): the line with the most of the words."""
    folded = record.ftext
    positions = [p for p in (folded.find(t) for t in terms) if p >= 0]
    lines = record.text.split("\n")
    number = 0
    if positions:
        flines = folded.split("\n")
        candidates = sorted({folded.count("\n", 0, p) for p in positions})
        number = max(candidates, key=lambda n: sum(t in flines[n] for t in terms))
    else:
        number = next((i for i, line in enumerate(lines) if line.strip()), 0)
    line = lines[number] if number < len(lines) else ""
    spans = _spans(line, terms)
    start = max(0, spans[0][0] - 40) if spans else 0
    cut = line[start:start + 160]
    lead = "…" if start else ""
    tail = "…" if start + 160 < len(line) else ""
    hits = [[max(a - start, 0) + len(lead), min(b - start, len(cut)) + len(lead)]
            for a, b in spans if b > start and a - start < len(cut)]
    return number + 1, lead + cut + tail, hits


def _find(body: dict, workspace: str) -> dict:
    global _search
    began = time.monotonic()
    query = body.get("q")
    terms = _terms(query[:300] if isinstance(query, str) else "")
    wanted = body.get("kinds")
    kinds = {k for k, _ in KINDS}
    if isinstance(wanted, list) and wanted:
        kinds &= {str(k) for k in wanted}
    try:
        limit = min(200, max(1, int(body.get("limit") or 20)))
    except (TypeError, ValueError, OverflowError):
        limit = 20
    if not terms:
        return {"ok": True, "groups": [], "took_ms": 0, "partial": False}
    with _LOCK:
        _search += 1
    deadline = began + SECONDS
    late: list = []
    found: dict = {}
    root = _long(os.path.abspath(workspace))
    for record in _records(root, kinds, deadline, late):
        if record.kind not in kinds:
            continue
        named = 0
        for term in terms:
            if term in record.ftitle:
                named += 1
            elif term not in record.ftext:
                break
        else:
            rank = 0 if named == len(terms) else 1 if named else 2
            found.setdefault(record.kind, []).append((rank, -record.at, len(found.get(record.kind, ())), record))
    groups = []
    for kind, title in KINDS:
        matches = sorted(found.get(kind, []), key=lambda m: m[:3])
        if not matches:
            continue
        items = []
        for rank, _, _, record in matches[:limit]:
            line, snippet, hits = _snippet(record, terms)
            target = dict(record.open)
            if kind == "file":
                target["line"] = line
            items.append({"title": record.title, "where": record.where, "snippet": snippet, "hits": hits,
                          "title_hits": _spans(record.title, terms), "at": record.at, "open": target})
        groups.append((matches[0][:2], {"kind": kind, "title": title, "total": len(matches), "items": items}))
    groups.sort(key=lambda g: g[0])
    return {"ok": True, "groups": [g for _, g in groups], "partial": bool(late),
            "took_ms": int((time.monotonic() - began) * 1000)}


def api(op: str, body: dict, workspace: str) -> dict:
    try:
        if op != "find":
            return {"ok": False, "error": "Find Everything does not know that request."}
        if not workspace or not os.path.isdir(workspace):
            return {"ok": False, "error": "The workspace folder is not there."}
        return _find(body if isinstance(body, dict) else {}, workspace)
    except Exception as error:  # noqa: BLE001 - the page gets words, not a traceback
        return {"ok": False, "error": f"The search did not work: {error}"}
