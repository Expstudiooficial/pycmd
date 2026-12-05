"""Removes the PyCmd copies that pile up on a PC.

Where they come from:
- %LOCALAPPDATA%\\PyCmd\\versions: the old "Copies" feature kept every build
  there (PyCmd-<version>-<time>.exe). It was removed in 5.9, but the files it
  had kept were never deleted - some people have twenty of them.
- downloads\\PyCmd-Setup.exe: the installer of the last update.
- %TEMP%\\_MEIxxxx: the one-file exe unpacks itself there and leaves the folder
  behind when it is closed by force (the updater does that).
- PyCmd.exe / PyCmd (3).exe ... downloaded by hand into Downloads or the Desktop.

Folders PyCmd owns are emptied outright. Files in the person's own folders go
to the Recycle Bin, so nothing is lost for good.
"""

from __future__ import annotations

import os
import re
import shutil
import sys
import time

from . import store

LOOSE = re.compile(r"^pycmd(-setup)?([ _.-]*v?\d+(\.\d+)*)?( ?\(\d+\))?\.exe$", re.I)
MIN_EXE = 5 * 1024 * 1024
_last = {"report": None}


def _size(path: str) -> int:
    if os.path.isfile(path):
        try:
            return os.path.getsize(path)
        except OSError:
            return 0
    total = 0
    for base, _dirs, names in os.walk(path):
        for n in names:
            try:
                total += os.path.getsize(os.path.join(base, n))
            except OSError:
                pass
    return total


def _running() -> set:
    keep = {os.path.normcase(os.path.abspath(sys.executable))}
    try:
        from .updates import install_dir

        keep.add(os.path.normcase(os.path.join(install_dir(), "PyCmd.exe")))
    except Exception:  # noqa: BLE001
        pass
    return keep


def recycle(path: str) -> bool:
    """To the Recycle Bin on Windows (can be undone); deleted elsewhere."""
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes

            class SHFILEOPSTRUCTW(ctypes.Structure):
                _fields_ = [("hwnd", wintypes.HWND), ("wFunc", wintypes.UINT), ("pFrom", wintypes.LPCWSTR),
                            ("pTo", wintypes.LPCWSTR), ("fFlags", ctypes.c_uint16), ("fAnyOperationsAborted", wintypes.BOOL),
                            ("hNameMappings", ctypes.c_void_p), ("lpszProgressTitle", wintypes.LPCWSTR)]

            op = SHFILEOPSTRUCTW(None, 3, os.path.abspath(path) + "\0\0", None, 0x0040 | 0x0010 | 0x0004 | 0x0400, False, None, None)
            if ctypes.windll.shell32.SHFileOperationW(ctypes.byref(op)) == 0 and not os.path.exists(path):
                return True
        except Exception:  # noqa: BLE001 - fall back to deleting
            pass
    return remove(path)


def remove(path: str) -> bool:
    try:
        if os.path.isdir(path) and not os.path.islink(path):
            shutil.rmtree(path)
        else:
            os.remove(path)
        return True
    except OSError:
        return False


def find() -> list:
    """Every old copy, as {path, bytes, kind, how}. Nothing is touched."""
    found, keep = [], _running()
    try:
        versions = os.path.join(store.root(), "versions")
        if os.path.isdir(versions):
            for name in os.listdir(versions):
                full = os.path.join(versions, name)
                found.append({"path": full, "bytes": _size(full), "kind": "old version kept by Copies", "how": "delete"})
    except OSError:
        pass
    try:
        downloads = store.folder("downloads")
        for name in os.listdir(downloads):
            full = os.path.join(downloads, name)
            if LOOSE.match(name) and os.path.normcase(full) not in keep and time.time() - os.path.getmtime(full) > 600:
                found.append({"path": full, "bytes": _size(full), "kind": "downloaded update", "how": "delete"})
    except OSError:
        pass
    temp, mine = os.environ.get("TEMP") or os.environ.get("TMP") or "", os.path.normcase(getattr(sys, "_MEIPASS", "") or "")
    if temp and os.path.isdir(temp):
        try:
            for name in os.listdir(temp):
                full = os.path.join(temp, name)
                if name.startswith("_MEI") and os.path.isdir(full) and os.path.normcase(full) != mine \
                        and time.time() - os.path.getmtime(full) > 3600 \
                        and os.path.exists(os.path.join(full, "pycmd_win")):
                    found.append({"path": full, "bytes": _size(full), "kind": "left-over unpacked PyCmd", "how": "delete"})
        except OSError:
            pass
    home = os.path.expanduser("~")
    for folder in ("Downloads", "Desktop", "Documents", ""):
        base = os.path.join(home, folder)
        try:
            names = os.listdir(base)
        except OSError:
            continue
        for name in names:
            full = os.path.join(base, name)
            if LOOSE.match(name) and os.path.isfile(full) and os.path.normcase(os.path.abspath(full)) not in keep:
                size = _size(full)
                if size >= MIN_EXE:
                    found.append({"path": full, "bytes": size, "kind": "old PyCmd download", "how": "recycle"})
    return found


def run(apply: bool = True) -> dict:
    """Finds the old copies and (apply) removes them. Returns what happened."""
    items = find()
    freed, removed, failed = 0, [], []
    if apply:
        for it in items:
            ok = recycle(it["path"]) if it["how"] == "recycle" else remove(it["path"])
            (removed if ok else failed).append(it["path"])
            if ok:
                freed += it["bytes"]
    report = {"ok": True, "found": items, "removed": removed, "failed": failed, "freed": freed,
              "when": int(time.time())}
    _last["report"] = report
    return report


def start_background(host=None) -> None:
    """A little after start-up, so it never slows the window down."""
    import threading

    def later():
        try:
            from .features import _settings_get

            if _settings_get("tidyCopies", True):
                run(True)
        except Exception:  # noqa: BLE001 - tidying is never worth a crash
            pass

    timer = threading.Timer(25, later)
    timer.daemon = True
    timer.start()


def last() -> dict:
    return _last["report"] or {"ok": True, "found": [], "removed": [], "freed": 0}
