"""Time Machine: keeps earlier versions of the files in the workspace, without git.

Store: <workspace>/.pycmd/history
    index.json        the checkpoints; each holds only what changed since the one before it
    objects/ab/<sha>  file contents, zlib, one per content
"""

from __future__ import annotations

import difflib
import hashlib
import json
import os
import re
import stat
import tempfile
import threading
import time
import zlib

MAX_FILE = 5 * 1024 * 1024
# Pictures, music and archives hardly ever change and do not compress: keeping the big ones would double the space they take.
MAX_MEDIA = 512 * 1024
MEDIA = {"png", "jpg", "jpeg", "gif", "webp", "heic", "mp3", "m4a", "ogg", "opus", "flac", "wav", "mp4", "mkv", "webm", "mov",
         "zip", "gz", "xz", "7z", "rar", "apk", "exe", "dll", "so", "whl", "jar", "iso"}
LIMIT = 100 * 1024 * 1024
MAX_POINTS = 2000
MERGE_SECONDS = 60
SKIP_DIRS = {"__pycache__", "node_modules", "venv", "site-packages"}
# a file written this recently can change again without its mtime moving, so it is hashed once more
RACY_NS = 2_000_000_000
DIFF_BYTES, DIFF_LINES, DIFF_SHOWN = 400_000, 8000, 4000

_LOCK = threading.RLock()
_CACHE: dict = {}  # index path -> (its stat, index, tree)
_SHA = re.compile(r"[0-9a-f]{64}\Z")


class _Problem(Exception):
    """A message for the user."""


# ------------------------------------------------------------------ paths
def put_in_place(temp: str, path: str) -> None:
    """os.replace, patiently: Windows refuses while a checkpoint (or a virus scanner) reads the file, which is over in a moment."""
    for left in range(25, 0, -1):
        try:
            return os.replace(temp, path)
        except PermissionError:
            if left == 1 or os.name != "nt":
                raise
            time.sleep(0.04)


def _long(path: str) -> str:
    """Windows refuses paths over 260 characters unless they carry this prefix."""
    if os.name != "nt" or path.startswith("\\\\?\\"):
        return path
    path = os.path.abspath(path)
    return "\\\\?\\UNC\\" + path[2:] if path.startswith("\\\\") else "\\\\?\\" + path


def _root(workspace: str) -> str:
    if not workspace or not os.path.isdir(workspace):
        raise _Problem("The workspace folder is not there.")
    return _long(os.path.abspath(workspace))


def _safe(rel) -> str:
    """A stored path: forward slashes, inside the workspace, nothing hidden or skipped."""
    if not isinstance(rel, str) or not rel or "\\" in rel or "\0" in rel:
        raise _Problem("That is not a file in your project.")
    for part in rel.split("/"):
        if not part or part.startswith(".") or part.lower() in SKIP_DIRS or (os.name == "nt" and ":" in part):
            raise _Problem("That is not a file in your project.")
    return rel


def _is_link(path: str) -> bool:
    junction = getattr(os.path, "isjunction", None)
    return os.path.islink(path) or bool(junction and junction(path))


def _target(root: str, rel: str) -> str:
    """Where rel lives on disk; refuses to go through a link."""
    path = root
    for part in _safe(rel).split("/"):
        path = os.path.join(path, part)
        if _is_link(path):
            raise _Problem("A shortcut (link) is in the way.")
    return path


def _scan(root: str):
    """{path: (size, mtime_ns)} of every file worth keeping, and what could not be looked at."""
    found, big, blind = {}, set(), []
    stack = [(root, "")]
    while stack:
        folder, prefix = stack.pop()
        try:
            with os.scandir(folder) as it:
                entries = list(it)
        except OSError:
            if not prefix:
                raise _Problem("The workspace folder could not be read.")  # not the same as "all deleted"
            blind.append(prefix)
            continue
        if prefix and any(e.name == "pyvenv.cfg" for e in entries):
            continue  # a virtual environment under another name
        for entry in entries:
            name = entry.name
            if name.startswith(".") or (os.name != "nt" and "\\" in name):
                continue
            rel = prefix + name
            try:
                rel.encode("utf-8")
                if entry.is_symlink() or getattr(entry, "is_junction", lambda: False)():
                    continue
                if entry.is_dir(follow_symlinks=False):
                    if name.lower() not in SKIP_DIRS:
                        stack.append((entry.path, rel + "/"))
                    continue
                if not entry.is_file(follow_symlinks=False):
                    continue
                info = entry.stat(follow_symlinks=False)
            except UnicodeError:
                continue
            except OSError:
                big.add(rel)
                continue
            if info.st_size > (MAX_MEDIA if name.rpartition(".")[2].lower() in MEDIA else MAX_FILE):
                big.add(rel)
            else:
                found[rel] = (info.st_size, info.st_mtime_ns)
    return found, big, blind


def _read(path: str):
    """The bytes of a file we keep, or None (gone, unreadable, too big)."""
    try:
        with open(path, "rb") as handle:
            data = handle.read(MAX_FILE + 1)
    except OSError:
        return None
    return data if len(data) <= MAX_FILE else None


def _write(path: str, data: bytes, sync: bool = False) -> None:
    folder = os.path.dirname(path)
    os.makedirs(folder, exist_ok=True)
    try:
        mode = stat.S_IMODE(os.stat(path).st_mode)
    except OSError:
        mode = 0o644
    fd, temp = tempfile.mkstemp(prefix=".pct-", dir=folder)  # hidden, so never taken for a user file
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
            if sync:
                handle.flush()
                os.fsync(handle.fileno())
        try:
            os.chmod(temp, mode)
        except OSError:
            pass
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.remove(temp)


# ------------------------------------------------------------------ the store
def _dir(root: str) -> str:
    return os.path.join(root, ".pycmd", "history")


def _object(root: str, sha: str) -> str:
    return os.path.join(_dir(root), "objects", sha[:2], sha)


def _put(root: str, index: dict, data: bytes) -> str:
    sha = hashlib.sha256(data).hexdigest()
    path = _object(root, sha)
    try:
        if index["objects"].get(sha) == os.path.getsize(path):
            return sha
    except OSError:
        pass
    packed = zlib.compress(data, 4)
    _write(path, packed)
    index["objects"][sha] = len(packed)
    return sha


def _get(root: str, sha: str) -> bytes:
    try:
        with open(_object(root, sha), "rb") as handle:
            data = zlib.decompress(handle.read())
    except (OSError, zlib.error):
        data = None
    if data is None or hashlib.sha256(data).hexdigest() != sha:
        raise _Problem("This version is damaged in the history and cannot be opened.")
    return data


def _apply(tree: dict, changes: dict) -> None:
    for path, value in changes.items():
        if value is None:
            tree.pop(path, None)
        else:
            tree[path] = value


def _tree(index: dict, ident=None) -> dict:
    """{path: [sha, size]} as it was at checkpoint ident (None: the newest one)."""
    tree: dict = {}
    for point in index["points"]:
        _apply(tree, point["changes"])
        if point["id"] == ident:
            return tree
    if ident is not None:
        raise _Problem("That moment is no longer in the history.")
    return tree


def _check(index: dict) -> dict:
    """Raises if the index is not what we wrote, so a damaged one is never acted on."""
    assert index["v"] == 1 and isinstance(index["next"], int)
    assert isinstance(index["objects"], dict) and isinstance(index["stat"], dict)
    for point in index["points"]:
        assert isinstance(point["id"], int) and isinstance(point["t"], (int, float))
        assert isinstance(point["reason"], str) and isinstance(point["label"], str)
        for path, value in point["changes"].items():
            _safe(path)
            assert value is None or (_SHA.match(value[0]) and isinstance(value[1], int))
    return index


def _stamp(path: str):
    info = os.stat(path)
    return info.st_mtime_ns, info.st_size, info.st_ino


def _load(root: str):
    """(index, tree of the newest checkpoint). A damaged index is set aside, never deleted."""
    main = os.path.join(_dir(root), "index.json")
    cached = _CACHE.get(main)
    if cached:
        try:
            if _stamp(main) == cached[0]:
                return cached[1], cached[2]
        except OSError:
            pass
    index = None
    for path in (main, main + ".bak"):
        try:
            with open(path, "rb") as handle:
                raw = handle.read()
        except FileNotFoundError:
            continue
        try:
            index = _check(json.loads(raw))
            break
        except Exception:
            os.replace(path, path + ".damaged-" + str(time.time_ns()))
    if index is None:
        index = {"v": 1, "next": 1, "points": [], "objects": {}, "stat": {}}
    tree = _tree(index)
    try:
        _CACHE[main] = (_stamp(main), index, tree)
    except OSError:
        _CACHE.pop(main, None)
    return index, tree


def _save(root: str, index: dict, tree: dict) -> None:
    main = os.path.join(_dir(root), "index.json")
    data = json.dumps(index, separators=(",", ":")).encode("ascii")
    if os.path.exists(main):
        os.replace(main, main + ".bak")  # _load falls back to it if we stop right here
    _write(main, data, sync=True)
    _CACHE[main] = (_stamp(main), index, tree)


def _forget(root: str) -> None:
    """After a failure the copy in memory may be ahead of the disk."""
    _CACHE.pop(os.path.join(_dir(root), "index.json"), None)


# ------------------------------------------------------------------ making checkpoints
def _take(root: str, reason: str, label: str, trim: bool = True) -> dict:
    index, tree = _load(root)
    found, big, blind = _scan(root)
    now_ns = time.time_ns()
    changes, stats, dirty = {}, index["stat"], False
    for path, (size, mtime) in found.items():
        old = tree.get(path)
        if old is not None and stats.get(path) == [size, mtime]:
            continue
        data = _read(os.path.join(root, *path.split("/")))
        if data is None:
            continue
        sha = hashlib.sha256(data).hexdigest()
        if old is None or old[0] != sha:
            try:
                _put(root, index, data)
            except OSError:
                continue  # disk full: keep what we had for this file
            changes[path] = [sha, len(data)]
        seen = [size, mtime if now_ns - mtime > RACY_NS else -1]
        if stats.get(path) != seen:
            stats[path], dirty = seen, True
    for path in tree:
        # grown too big or unreadable is not deleted: the last kept version stays
        if path not in found and path not in big and not any(path.startswith(p) for p in blind):
            changes[path] = None
    for path in [p for p in stats if p not in found]:
        del stats[path]
        dirty = True

    points = index["points"]
    now = time.time()
    last = points[-1] if points else None
    ident = None
    if (changes and last and reason == "save" and not label and last["reason"] == "save" and not last["label"]
            and 0 <= now - last["t"] < MERGE_SECONDS):
        # the window counts from the first save, so steady typing still leaves a version a minute
        before = _tree(index, points[-2]["id"]) if len(points) > 1 else {}
        merged = {**last["changes"], **changes}
        last["changes"] = {p: v for p, v in merged.items() if v != before.get(p)}
        ident = last["id"]
        if not last["changes"]:
            points.pop()
            ident = None
        dirty = True
    elif changes or label:
        ident = index["next"]
        index["next"] += 1
        points.append({"id": ident, "t": now, "reason": reason, "label": label, "changes": changes})
        dirty = True
    _apply(tree, changes)
    if trim and changes:
        dirty = _trim(root, index) or dirty
    if dirty:
        _save(root, index, tree)
    return {"ok": True, "id": ident, "changed": len(changes)}


def checkpoint(workspace: str, reason: str = "", label: str = "") -> dict:
    """Remembers the files as they are now, if anything changed. Cheap when nothing did."""
    with _LOCK:
        root = None
        try:
            root = _root(workspace)
            return _take(root, str(reason or ""), str(label or "").strip()[:80])
        except _Problem as err:
            return {"ok": False, "error": str(err)}
        except Exception as err:  # history must never break saving or running
            if root:
                _forget(root)
            return {"ok": False, "error": f"Time Machine could not keep this version: {err}"}


# ------------------------------------------------------------------ making room
def _size(index: dict) -> int:
    main = sum(96 + len(p) for point in index["points"] for p in point["changes"])  # the index itself, roughly
    return sum(index["objects"].values()) + main


def _drop(index: dict, victims) -> None:
    """Folds each victim into the checkpoint after it, so every later moment stays exactly as it was."""
    points, kept, carry = index["points"], [], {}
    tree: dict = {}
    for point in points:
        changes = {**carry, **point["changes"]}
        if point["id"] in victims:
            carry = changes
            continue
        point["changes"] = {p: v for p, v in changes.items() if v != tree.get(p)}
        _apply(tree, point["changes"])
        carry = {}
        if point["changes"] or point["label"]:
            kept.append(point)
    index["points"] = kept


def _collect(root: str, index: dict) -> None:
    """Deletes contents no checkpoint points at any more."""
    used = {v[0] for point in index["points"] for v in point["changes"].values() if v}
    base = os.path.join(_dir(root), "objects")
    for folder, _dirs, names in os.walk(base):
        for name in names:
            if name not in used:
                try:
                    os.remove(os.path.join(folder, name))
                except OSError:
                    pass
    index["objects"] = {sha: size for sha, size in index["objects"].items() if sha in used}


def _trim(root: str, index: dict) -> bool:
    """Oldest unnamed moments go first. Named ones and the newest one always stay."""
    if _size(index) > LIMIT:
        _collect(root, index)  # contents that merged saves left behind
    spare = [p["id"] for p in index["points"][:-1] if not p["label"]]
    extra = max(0, len(index["points"]) - MAX_POINTS)
    if not extra and _size(index) <= LIMIT:
        return False
    if extra:
        _drop(index, set(spare[:extra]))
        spare = spare[extra:]
        _collect(root, index)
    while spare and _size(index) > LIMIT:
        step = max(1, len(spare) // 8)
        _drop(index, set(spare[:step]))
        spare = spare[step:]
        _collect(root, index)
    return True


# ------------------------------------------------------------------ looking
def _walk(index: dict):
    """Oldest first: (checkpoint, id before it, {path: (status, value)})."""
    tree: dict = {}
    prev = 0
    for point in index["points"]:
        files = {}
        for path, value in point["changes"].items():
            files[path] = ("deleted" if value is None else "changed" if path in tree else "added", value)
        _apply(tree, point["changes"])
        yield point, prev, files
        prev = point["id"]


def _card(point: dict, prev: int, files: dict, first: int | None) -> dict:
    names = sorted(files)
    counts = {kind: sum(1 for s, _v in files.values() if s == kind) for kind in ("added", "changed", "deleted")}
    return {"id": point["id"], "t": point["t"], "reason": point["reason"], "label": point["label"], "prev": prev,
            "total": len(files), **counts,
            "files": [{"path": p, "status": files[p][0], "size": files[p][1][1] if files[p][1] else 0}
                      for p in names[:first]]}


def _list(root: str, index: dict, body: dict) -> dict:
    if body.get("id") is not None:
        for point, prev, files in _walk(index):
            if point["id"] == body["id"]:
                return {"ok": True, "checkpoint": _card(point, prev, files, None)}
        raise _Problem("That moment is no longer in the history.")
    only = body.get("path")
    rows = [row for row in _walk(index) if not only or only in row[2]]
    rows.reverse()
    offset = max(0, int(body.get("offset") or 0))
    limit = max(1, min(200, int(body.get("limit") or 50)))
    return {"ok": True, "items": [_card(*row, 4) for row in rows[offset:offset + limit]],
            "total": len(rows), "more": offset + limit < len(rows)}


def _files(root: str, index: dict) -> dict:
    seen: dict = {}
    for point, _prev, files in _walk(index):
        for path, (status, value) in files.items():
            row = seen.setdefault(path, {"path": path, "versions": 0})
            if value:
                row["versions"] += 1
                row["size"] = value[1]
            row.update(deleted=status == "deleted", t=point["t"], id=point["id"])
    return {"ok": True, "files": sorted(seen.values(), key=lambda r: (-r["t"], r["path"]))}


def _current(root: str, rel: str):
    """The bytes on disk now, or None when there is no such file."""
    path = _target(root, rel)
    if not os.path.lexists(path) or os.path.isdir(path):
        return None
    data = _read(path) if os.path.isfile(path) else None
    if data is None:
        raise _Problem("The file as it is now is too big or cannot be read.")
    return data


def _versions(root: str, index: dict, body: dict) -> dict:
    rel = _safe(body.get("path"))
    out = []
    for point, prev, files in _walk(index):
        if rel in files:
            status, value = files[rel]
            out.append({"id": point["id"], "prev": prev, "t": point["t"], "reason": point["reason"],
                        "label": point["label"], "status": status, "size": value[1] if value else 0,
                        "sha": value[0] if value else ""})
    if not out:
        raise _Problem("There is no history for that file.")
    out.reverse()
    try:
        data = _current(root, rel)
        exists, sha = data is not None, hashlib.sha256(data).hexdigest() if data is not None else ""
    except _Problem:
        exists, sha = True, "?"
    same = next((v["id"] for v in out if v["sha"] == sha), None) if exists else None
    for version in out:
        del version["sha"]
    return {"ok": True, "path": rel, "versions": out, "exists": exists, "same_as": same}


def _bytes_at(root: str, index: dict, rel: str, ident) -> bytes | None:
    if ident == "now":
        return _current(root, rel)
    if ident in (0, None, ""):
        return None
    value = _tree(index, ident).get(rel)
    return _get(root, value[0]) if value else None


def _as_text(data: bytes):
    if b"\0" in data[:8000]:
        return None
    try:
        return data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None


def _text(root: str, index: dict, body: dict) -> dict:
    data = _bytes_at(root, index, _safe(body.get("path")), body.get("id"))
    if data is None:
        raise _Problem("The file did not exist at that moment.")
    text = _as_text(data) if len(data) <= DIFF_BYTES else None
    return {"ok": True, "size": len(data), "binary": text is None and len(data) <= DIFF_BYTES,
            "big": len(data) > DIFF_BYTES, "text": text or ""}


def _diff(root: str, index: dict, body: dict) -> dict:
    rel = _safe(body.get("path"))
    a = _bytes_at(root, index, rel, body.get("from"))
    b = _bytes_at(root, index, rel, body.get("to", "now"))
    out = {"ok": True, "lines": [], "added": 0, "removed": 0, "same": a == b, "binary": False, "big": False,
           "note": "", "old_exists": a is not None, "new_exists": b is not None,
           "old_size": len(a or b""), "new_size": len(b or b"")}
    if a == b:
        return out
    if max(len(a or b""), len(b or b"")) > DIFF_BYTES:
        return {**out, "big": True, "note": "This file is too big to compare line by line."}
    old, new = _as_text(a or b""), _as_text(b or b"")
    if old is None or new is None:
        return {**out, "binary": True, "note": "This is not a text file, so there are no lines to compare."}
    old, new = old.splitlines(), new.splitlines()
    if max(len(old), len(new)) > DIFF_LINES:
        return {**out, "big": True, "note": "This file has too many lines to compare."}
    if old == new:
        note = "Only the line endings or an invisible mark differ." if a is not None and b is not None else ""
        return {**out, "note": note}
    lines = out["lines"]
    for group in difflib.SequenceMatcher(None, old, new).get_grouped_opcodes(3):
        lines.append(["@", group[0][1] + 1, group[0][3] + 1, ""])
        for tag, i1, i2, j1, j2 in group:
            if tag == "equal":
                lines.extend([" ", i + 1, j1 + i - i1 + 1, old[i][:2000]] for i in range(i1, i2))
                continue
            lines.extend(["-", i + 1, 0, old[i][:2000]] for i in range(i1, i2))
            lines.extend(["+", 0, j + 1, new[j][:2000]] for j in range(j1, j2))
            out["removed"] += i2 - i1
            out["added"] += j2 - j1
    if len(lines) > DIFF_SHOWN:
        out["lines"], out["note"] = lines[:DIFF_SHOWN], "Only the first part of the differences is shown."
    return out


def _usage(root: str, index: dict) -> dict:
    total = 0
    for folder, _dirs, names in os.walk(_dir(root)):
        for name in names:
            try:
                total += os.path.getsize(os.path.join(folder, name))
            except OSError:
                pass
    points = index["points"]
    return {"ok": True, "bytes": total, "limit": LIMIT, "checkpoints": len(points),
            "labelled": sum(1 for p in points if p["label"]),
            "files": len({p for point in points for p in point["changes"]}),
            "oldest": points[0]["t"] if points else None}


# ------------------------------------------------------------------ bringing back
def _prune(root: str, folder: str) -> None:
    """Removes the folders a removed file leaves empty."""
    try:
        while len(folder) > len(root):
            os.rmdir(folder)  # fails, and stops, at the first folder that is not empty
            folder = os.path.dirname(folder)
    except OSError:
        pass


def _bring(root: str, ident, only: str | None) -> dict:
    """Makes the file `only` (or everything) as it was at checkpoint ident. The present is kept first."""
    if not isinstance(ident, int):
        raise _Problem("Choose a moment to bring back.")
    _tree(_load(root)[0], ident)  # fail before doing anything
    _take(root, "before restore", "", trim=False)
    index, now = _load(root)
    then = _tree(index, ident)
    undo = index["points"][-1]["id"]
    if only:
        if only not in then and only not in now:
            raise _Problem("There is no history for that file.")
        paths = [only]
    else:
        paths = sorted(set(then) | set(now))

    skipped = []
    restored = removed = 0
    # Removals first, and the disk is looked at only when a path's turn comes: a file may be in the way
    # of a folder, and on Windows a name that differs only in capitals is the same file.
    for path in sorted(paths, key=lambda p: p in then):
        want = then.get(path)
        try:
            data = _current(root, path)
            have = None if data is None else hashlib.sha256(data).hexdigest()
            if have == (want[0] if want else None):
                continue
            # only replace what the checkpoint just made holds, so it can always be undone
            if have is not None and have != now.get(path, [None])[0]:
                raise _Problem("It could not be kept first.")
            target = _target(root, path)
            if want:
                _write(target, _get(root, want[0]))
                restored += 1
                continue
            os.remove(target)
            removed += 1
            _prune(root, os.path.dirname(target))
        except OSError as err:
            skipped.append({"path": path, "error": err.strerror or str(err)})
        except _Problem as err:
            skipped.append({"path": path, "error": str(err)})
    after = _take(root, "restore", "", trim=False)
    if skipped and not restored and not removed:
        raise _Problem(f"Nothing was changed. {skipped[0]['path']}: {skipped[0]['error']}")
    return {"ok": True, "restored": restored, "removed": removed, "skipped": skipped[:20],
            "skipped_count": len(skipped), "undo": undo, "id": after["id"]}


# ------------------------------------------------------------------ the page's calls
def api(op: str, body: dict, workspace: str) -> dict:
    """What the Time Machine page asks for. Never raises."""
    body = body if isinstance(body, dict) else {}
    with _LOCK:
        root = None
        try:
            root = _root(workspace)
            if op == "restore":
                return _bring(root, body.get("id"), _safe(body.get("path")))
            if op == "restore_all":
                return _bring(root, body.get("id"), None)
            if op == "save":
                label = str(body.get("label") or "").strip()[:80]
                if not label:
                    raise _Problem("Give this moment a name.")
                return _take(root, "moment", label)
            index, tree = _load(root)
            if op == "clean":
                days = body.get("keep_days")
                if not isinstance(days, (int, float)) or days < 0:
                    raise _Problem("Say how many days to keep.")
                before = _usage(root, index)
                edge = time.time() - days * 86400
                victims = {p["id"] for p in index["points"][:-1] if not p["label"] and p["t"] < edge}
                _drop(index, victims)
                _collect(root, index)
                _save(root, index, tree)
                return {"ok": True, "removed": len(victims),
                        "freed": max(0, before["bytes"] - _usage(root, index)["bytes"])}
            if op == "usage":
                return _usage(root, index)
            if op == "files":
                return _files(root, index)
            handlers = {"list": _list, "versions": _versions, "diff": _diff, "text": _text}
            if op not in handlers:
                raise _Problem("Time Machine does not know that action.")
            return handlers[op](root, index, body)
        except _Problem as err:
            return {"ok": False, "error": str(err)}
        except Exception as err:
            if root:
                _forget(root)
            return {"ok": False, "error": f"Time Machine had a problem: {err}"}
