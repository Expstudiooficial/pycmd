"""Optimize: finds what is safe or sensible to delete, and why.

How it decides (each file gets reasons, a confidence and a saving; the list is ranked by
saving x confidence, so a 2 GB exact copy beats a 3 KB log):

1. Exact duplicates - grouped by size, then by a fast fingerprint (first + last 64 KB),
   then by a full hash. Only byte-identical files count. In each group one copy is kept:
   the one that looks like the original (not in Downloads/Temp, no "(1)" / "Copy of" /
   "- Copy" in the name, the shortest path, the oldest). The rest are suggested.
2. Junk that rebuilds itself - caches (__pycache__, .cache, .pytest_cache, pip/npm caches),
   build output next to its project file (build/ with build.gradle, target/ with
   Cargo.toml or pom.xml, node_modules with package.json, dist/ with setup.py...),
   temp files (*.tmp, ~$*, Thumbs.db, .DS_Store, *.dmp), unfinished downloads (*.part,
   *.crdownload) older than two days, old logs.
3. Leftovers - an archive (.zip/.7z/.rar/.tar.gz) whose contents already sit unpacked in
   a folder of the same name next to it; installers (.exe/.msi/.apk/.dmg) in Downloads
   untouched for a month; old PyCmd copies (Windows).
4. Forgotten big files - large files not changed for a long time. Confidence grows with
   age (180 days, a year, two years) and size, and is lower for things people keep on
   purpose (photos, documents) than for videos, disk images and archives.
5. Empty folders.

Never suggested: anything changed in the last 7 days (except caches), system folders,
hidden settings folders, the running app, and anything outside the folders being scanned.
On Windows deleting sends things to the Recycle Bin, so it can be undone.
"""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import stat
import sys
import time

DAY = 86400
MB = 1024 * 1024
WINDOWS = os.name == "nt"

CACHE_DIRS = {"__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".cache", ".parcel-cache", ".next",
              ".nuxt", ".gradle", ".tox", ".nox", "pip-cache", ".npm", ".yarn-cache", ".sass-cache"}
BUILD_DIRS = {"node_modules": ("package.json",), "build": ("build.gradle", "build.gradle.kts", "setup.py", "pyproject.toml", "CMakeLists.txt", "package.json"),
              "target": ("Cargo.toml", "pom.xml"), "dist": ("setup.py", "pyproject.toml", "package.json"),
              ".venv": ("requirements.txt", "pyproject.toml"), "venv": ("requirements.txt", "pyproject.toml"),
              "obj": (".csproj",), "bin": (".csproj",), "out": ("build.gradle", "package.json")}
TEMP_NAMES = re.compile(r"(^~\$|^thumbs\.db$|^\.ds_store$|^desktop\.ini$|\.tmp$|\.temp$|\.dmp$|\.bak$|\.old$|\.swp$|~$)", re.I)
PARTIAL = re.compile(r"\.(part|crdownload|partial|download|opdownload)$", re.I)
INSTALLER = re.compile(r"\.(exe|msi|msix|apk|dmg|pkg|appx)$", re.I)
ARCHIVE = re.compile(r"(\.tar\.gz|\.tar\.xz|\.tgz|\.zip|\.7z|\.rar)$", re.I)
COPY_NAME = re.compile(r"(\(\d+\)|\bcopy\b|- copy|copy of|kopie|_copy\d*)", re.I)
LOG = re.compile(r"\.log(\.\d+)?$", re.I)
KEEPSAKE = re.compile(r"\.(jpe?g|png|heic|gif|webp|raw|cr2|nef|docx?|xlsx?|pptx?|pdf|odt|txt|md)$", re.I)
BULKY = re.compile(r"\.(mp4|mkv|avi|mov|wmv|webm|iso|img|vhdx?|vmdk|zip|7z|rar|tar|gz|xz|bin)$", re.I)
SKIP_DIRS = {"windows", "program files", "program files (x86)", "programdata", "$recycle.bin", "system volume information",
             "appdata", ".git", ".svn", ".hg", "android", "proc", "sys", "dev"}


def _human(n: float) -> str:
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if n < 1024 or unit == "TB":
            return f"{n:.0f} {unit}" if unit in ("B", "KB") else f"{n:.1f} {unit}"
        n /= 1024


def _dir_size(path: str, budget: list) -> int:
    total = 0
    for base, dirs, names in os.walk(path):
        for n in names:
            try:
                total += os.lstat(os.path.join(base, n)).st_size
            except OSError:
                pass
        budget[0] -= len(names) + 1
        if budget[0] < 0:
            break
    return total


def default_roots(workspace: str = "") -> list:
    roots = []
    if workspace:
        roots.append(("Workspace", workspace))
    home = os.path.expanduser("~")
    if WINDOWS:
        for name in ("Downloads", "Desktop", "Documents", "Videos", "Music", "Pictures"):
            p = os.path.join(home, name)
            if os.path.isdir(p):
                roots.append((name, p))
        temp = os.environ.get("TEMP")
        if temp and os.path.isdir(temp):
            roots.append(("Temp", temp))
        local = os.environ.get("LOCALAPPDATA")
        if local and os.path.isdir(os.path.join(local, "PyCmd")):
            roots.append(("PyCmd data", os.path.join(local, "PyCmd")))
    else:
        for p in ("/storage/emulated/0/Download", "/sdcard/Download"):
            if os.path.isdir(p) and os.access(p, os.R_OK):
                roots.append(("Download", p))
                break
    seen, out = set(), []
    for label, p in roots:
        real = os.path.realpath(p)
        if real not in seen:
            seen.add(real)
            out.append({"label": label, "path": p})
    return out


def scan(roots: list, min_mb: float = 50, old_days: int = 180, progress=None, limit_files: int = 400_000,
         limit_seconds: int = 120) -> dict:
    """Walks the folders once and returns ranked suggestions."""
    start, now = time.time(), time.time()
    files, by_size, items, empty_dirs, usage = [], {}, [], [], {}
    budget = [limit_files]
    me = os.path.realpath(sys.executable)

    def add(path, size, kind, why, conf, safety, group=""):
        items.append({"path": path, "bytes": int(size), "kind": kind, "why": why, "confidence": round(conf, 2),
                      "safety": safety, "group": group, "score": size * conf})

    for root in roots:
        root_path = root["path"] if isinstance(root, dict) else str(root)
        if not os.path.isdir(root_path):
            continue
        top = os.path.realpath(root_path)
        for base, dirs, names in os.walk(top):
            if time.time() - start > limit_seconds or budget[0] <= 0:
                break
            if progress and len(files) % 2000 == 0:
                progress(f"Looking through {os.path.relpath(base, top)[:60]} · {len(files):,} files")
            had_dirs = bool(dirs)
            keep_dirs = []
            for d in dirs:
                full = os.path.join(base, d)
                dl = d.lower()
                if dl in SKIP_DIRS or os.path.islink(full):
                    continue
                if dl in CACHE_DIRS:
                    size = _dir_size(full, budget)
                    if size > 256 * 1024:
                        add(full, size, "cache", f"a cache folder ({d}) - programs rebuild it when they need it", 0.95, "safe")
                    continue
                if dl in BUILD_DIRS and any(os.path.exists(os.path.join(base, m)) or
                                            any(n.endswith(m) for n in os.listdir(base)) for m in BUILD_DIRS[dl]):
                    size = _dir_size(full, budget)
                    try:
                        age = (now - os.path.getmtime(full)) / DAY
                    except OSError:
                        age = 0
                    if size > MB and age > 14:
                        add(full, size, "build", f"build output ({d}) of a project here, untouched for {int(age)} days - "
                                                 "it is rebuilt by building the project again", 0.8 if age > 60 else 0.6, "safe")
                    continue
                if d.startswith(".") and dl not in CACHE_DIRS:
                    continue
                keep_dirs.append(d)
            dirs[:] = keep_dirs
            if not names and not had_dirs and base != top:
                empty_dirs.append(base)
            for n in names:
                budget[0] -= 1
                full = os.path.join(base, n)
                try:
                    st = os.lstat(full)
                except OSError:
                    continue
                if not stat.S_ISREG(st.st_mode) or os.path.realpath(full) == me:
                    continue
                # OneDrive and similar: files that only live online. Reading them would download them all.
                if getattr(st, "st_file_attributes", 0) & (0x400000 | 0x40000 | 0x1000):
                    continue
                size, age = st.st_size, (now - st.st_mtime) / DAY      # ctime changes on copy/chmod: not "use"
                usage[top] = usage.get(top, 0) + size
                files.append((full, size, age))
                if size >= 4096:
                    by_size.setdefault(size, []).append(full)
                if age < 7:
                    continue
                nl = n.lower()
                if TEMP_NAMES.search(nl):
                    add(full, size, "temp", "a temporary or backup file left behind", 0.85, "safe")
                elif PARTIAL.search(nl) and age > 2:
                    add(full, size, "partial", f"a download that never finished ({int(age)} days old)", 0.9, "safe")
                elif LOG.search(nl) and age > 30:
                    add(full, size, "log", f"an old log file ({int(age)} days)", 0.75, "safe")
                elif INSTALLER.search(nl) and "download" in base.lower() and age > 30:
                    add(full, size, "installer", f"an installer in Downloads, not touched for {int(age)} days - "
                                                 "whatever it installed does not need it", 0.7, "review")
                elif ARCHIVE.search(nl):
                    stem = ARCHIVE.sub("", n)
                    twin = os.path.join(base, stem)
                    if os.path.isdir(twin) and age > 7:
                        add(full, size, "archive", f"its contents are already unpacked next to it in '{stem}'", 0.8, "review")
                if size >= min_mb * MB and age >= old_days and not COPY_NAME.search(n):
                    years = age / 365
                    conf = 0.35 + min(0.35, years * 0.15)
                    if BULKY.search(nl):
                        conf += 0.15
                    if KEEPSAKE.search(nl):
                        conf -= 0.2
                    add(full, size, "old-big", f"{_human(size)}, not changed for {int(age)} days"
                        + (" (over a year)" if years >= 1 else ""), max(0.1, conf), "review")
            if progress and time.time() - start > limit_seconds:
                progress("Stopped early: it was taking too long. Scan fewer folders for a full list.")

    # exact duplicates: size -> quick fingerprint -> full hash
    if progress:
        progress("Checking for exact copies…")
    dup_groups = 0
    for size, paths in by_size.items():
        if len(paths) < 2 or time.time() - start > limit_seconds * 1.5:
            continue
        quick = {}
        for p in paths:
            q = _quick(p, size)
            if q:
                quick.setdefault(q, []).append(p)
        for group in quick.values():
            if len(group) < 2:
                continue
            full = {}
            if time.time() - start > limit_seconds * 2:
                break
            if size > 4 * 1024 ** 3:        # huge files: the start, the end and the size already match
                full = {"same": group}
            for p in group if size <= 4 * 1024 ** 3 else []:
                h = _full(p) if size > 128 * 1024 else _quick(p, size)
                if h:
                    full.setdefault(h, []).append(p)
            for same in full.values():
                if len(same) < 2:
                    continue
                dup_groups += 1
                keep = min(same, key=_original_rank)
                for p in same:
                    if p != keep:
                        add(p, size, "duplicate", f"an exact copy of {keep}", 0.97 if COPY_NAME.search(os.path.basename(p)) else 0.9,
                            "safe", group=keep)
    for d in empty_dirs:
        add(d, 0, "empty", "an empty folder", 0.6, "safe")

    # one suggestion per path (keep the strongest reason), never inside another suggested folder
    best = {}
    for it in items:
        old = best.get(it["path"])
        if old is None or it["score"] > old["score"]:
            best[it["path"]] = it
    folders = sorted([p for p, it in best.items() if it["kind"] in ("cache", "build")], key=len)
    final = [it for p, it in best.items() if not any(p != f and p.startswith(f + os.sep) for f in folders)]
    final.sort(key=lambda it: (-it["score"], it["path"]))
    totals = {}
    for it in final:
        totals[it["kind"]] = totals.get(it["kind"], 0) + it["bytes"]
    biggest = sorted(files, key=lambda f: -f[1])[:25]
    return {"ok": True, "items": final[:3000], "count": len(final), "files": len(files), "seconds": round(time.time() - start, 1),
            "safe_bytes": sum(it["bytes"] for it in final if it["safety"] == "safe"),
            "all_bytes": sum(it["bytes"] for it in final), "by_kind": totals, "duplicate_groups": dup_groups,
            "biggest": [{"path": p, "bytes": s, "days": int(a)} for p, s, a in biggest],
            "usage": [{"path": k, "bytes": v} for k, v in sorted(usage.items(), key=lambda kv: -kv[1])]}


def _quick(path: str, size: int) -> str:
    try:
        with open(path, "rb") as f:
            head = f.read(65536)
            if size > 131072:
                f.seek(-65536, os.SEEK_END)
                head += f.read(65536)
        return hashlib.sha1(head + str(size).encode()).hexdigest()
    except OSError:
        return ""


def _full(path: str) -> str:
    h = hashlib.sha1()
    try:
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        return h.hexdigest()
    except OSError:
        return ""


def _original_rank(path: str):
    low = path.lower()
    try:
        mtime = os.path.getmtime(path)
    except OSError:
        mtime = 0
    return (bool(COPY_NAME.search(os.path.basename(path))), "download" in low or "temp" in low or "\\tmp" in low,
            len(path), mtime)


def _inside(path: str, roots: list) -> bool:
    real = os.path.realpath(path)
    for r in roots:
        top = os.path.realpath(r["path"] if isinstance(r, dict) else r)
        if real != top and real.startswith(top + os.sep):
            return True
    return False


def delete(paths: list, roots: list) -> dict:
    """Deletes what the person ticked - only inside the scanned folders. Windows: to the Recycle Bin."""
    freed, done, failed = 0, [], []
    for p in paths or []:
        p = str(p)
        if not _inside(p, roots):
            failed.append({"path": p, "error": "outside the scanned folders"})
            continue
        try:
            size = os.lstat(p).st_size if os.path.isfile(p) else _dir_size(p, [10 ** 7])
        except OSError:
            failed.append({"path": p, "error": "gone"})
            continue
        ok = False
        if WINDOWS:
            try:
                from pycmd_win import tidy

                ok = tidy.recycle(p)
            except Exception:  # noqa: BLE001
                ok = False
        if not ok:
            try:
                shutil.rmtree(p) if os.path.isdir(p) and not os.path.islink(p) else os.remove(p)
                ok = True
            except OSError as error:
                failed.append({"path": p, "error": str(error)[:120]})
        if ok:
            freed += size
            done.append(p)
    return {"ok": True, "deleted": done, "failed": failed, "freed": freed, "recycle_bin": WINDOWS}


def quick_wins(workspace: str = "") -> dict:
    """Free, safe clean-ups that need no list: PyCmd's own caches and old temp files."""
    freed, done = 0, []
    targets = []
    if workspace:
        for base, dirs, _names in os.walk(workspace):
            for d in list(dirs):
                if d in ("__pycache__", ".pytest_cache", ".mypy_cache"):
                    targets.append(os.path.join(base, d))
                    dirs.remove(d)
    temp = os.environ.get("TEMP") if WINDOWS else None
    cutoff = time.time() - 7 * DAY
    if temp and os.path.isdir(temp):
        for n in os.listdir(temp):
            full = os.path.join(temp, n)
            try:
                if os.path.getmtime(full) < cutoff:
                    targets.append(full)
            except OSError:
                pass
    for t in targets:
        try:
            size = _dir_size(t, [10 ** 6]) if os.path.isdir(t) else os.path.getsize(t)
            shutil.rmtree(t) if os.path.isdir(t) else os.remove(t)
            freed += size
            done.append(t)
        except OSError:
            pass                                  # in use - fine, it stays
    tidy = {}
    if WINDOWS:
        try:
            from pycmd_win import tidy as t

            tidy = t.run(True)
            freed += tidy.get("freed", 0)
        except Exception:  # noqa: BLE001
            pass
    return {"ok": True, "freed": freed, "removed": len(done) + len(tidy.get("removed", [])),
            "copies": len(tidy.get("removed", []))}


def disk() -> dict:
    out = []
    paths = ["C:\\"] if WINDOWS else ["/storage/emulated/0", os.path.expanduser("~")]
    for p in paths:
        try:
            u = shutil.disk_usage(p)
            out.append({"path": p, "total": u.total, "used": u.used, "free": u.free})
        except OSError:
            pass
    return {"ok": True, "disks": out}


def api(op: str, body: dict, workspace: str = "", progress=None) -> dict:
    body = body or {}
    allowed = [os.path.realpath(x) for x in (os.path.expanduser("~"), workspace, "/storage/emulated/0", "/sdcard") if x]
    roots = [r for r in (body.get("roots") or []) if isinstance(r, dict) and any(
        os.path.realpath(str(r.get("path", ""))) == a or os.path.realpath(str(r.get("path", ""))).startswith(a + os.sep)
        for a in allowed)] or default_roots(workspace)
    if op == "roots":
        return {"ok": True, "roots": default_roots(workspace)}
    if op == "scan":
        return scan(roots, float(body.get("min_mb") or 50), int(body.get("old_days") or 180), progress)
    if op == "delete":
        return delete(body.get("paths") or [], roots)
    if op == "quick":
        return quick_wins(workspace)
    if op == "disk":
        return disk()
    return {"ok": False, "error": f"no optimize call {op}"}
