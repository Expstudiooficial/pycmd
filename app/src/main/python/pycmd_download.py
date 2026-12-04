"""Downloads and workspace exports.

Both land in the same folder so the Downloads tab has one place to look, and
both are careful about where they write: a URL cannot choose a path outside the
downloads folder, and a zip is built from the workspace only.
"""

from __future__ import annotations

import http.client
import os
import shutil
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

USER_AGENT = "PyCmd-Android/1.0"
TIMEOUT = 60
MAX_BYTES = 64 * 1024 * 1024

_downloads_dir = None
_workspace_dir = None


def configure(downloads_dir: str, workspace_dir: str) -> None:
    global _downloads_dir, _workspace_dir
    _downloads_dir = downloads_dir
    _workspace_dir = workspace_dir
    os.makedirs(downloads_dir, exist_ok=True)


def _discard(path: str) -> None:
    """Removes a file a failed transfer left half-written. Missing is fine."""
    try:
        os.remove(path)
    except OSError:
        pass


def _safe_name(name: str) -> str:
    """Keeps a downloaded file inside the downloads folder.

    A server controls the filename it suggests, so separators and traversal are
    stripped rather than trusted.
    """
    name = os.path.basename(name.replace("\\", "/")).strip()
    name = name.replace("..", "_")
    keep = "-_. ()[]"
    cleaned = "".join(c for c in name if c.isalnum() or c in keep).strip()
    return cleaned[:120] or "download"


def _unique(directory: str, name: str) -> str:
    candidate = os.path.join(directory, name)
    if not os.path.exists(candidate):
        return candidate
    stem, extension = os.path.splitext(name)
    for index in range(2, 500):
        candidate = os.path.join(directory, f"{stem}-{index}{extension}")
        if not os.path.exists(candidate):
            return candidate
    return os.path.join(directory, f"{stem}-{int(time.time())}{extension}")


def download(url: str, progress=None) -> dict:
    """Fetches a URL into the downloads folder."""
    if _downloads_dir is None:
        return {"ok": False, "error": "downloads are not configured"}

    url = url.strip()
    if not url:
        return {"ok": False, "error": "Enter a URL."}
    if "://" not in url:
        url = "https://" + url

    try:
        parsed = urllib.parse.urlparse(url)
    except ValueError:
        return {"ok": False, "error": "That does not look like a URL."}
    if parsed.scheme not in ("http", "https"):
        return {"ok": False, "error": f"Only http and https are supported (got {parsed.scheme!r})."}

    def report(message):
        if progress is not None:
            progress.onProgress(message)

    report(f"Connecting to {parsed.netloc}...")
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            suggested = ""
            disposition = response.headers.get("Content-Disposition", "")
            if "filename=" in disposition:
                suggested = disposition.split("filename=")[-1].strip().strip('";')
            if not suggested:
                suggested = os.path.basename(parsed.path) or parsed.netloc
            if "." not in suggested:
                content_type = (response.headers.get("Content-Type") or "").split(";")[0].strip()
                suggested += {
                    "text/html": ".html", "text/plain": ".txt", "application/json": ".json",
                    "text/css": ".css", "application/javascript": ".js", "text/javascript": ".js",
                    "application/zip": ".zip", "image/png": ".png", "image/jpeg": ".jpg",
                }.get(content_type, "")

            target = _unique(_downloads_dir, _safe_name(suggested))
            try:
                total = int(response.headers.get("Content-Length") or 0)
            except ValueError:
                total = 0
            written = 0
            too_big = False
            report(f"Downloading {os.path.basename(target)}...")

            # Any failure while the bytes are arriving leaves a partial file
            # behind unless it is removed here, so the removal covers every
            # exception, not just the size limit.
            try:
                with open(target, "wb") as handle:
                    while True:
                        chunk = response.read(64 * 1024)
                        if not chunk:
                            break
                        written += len(chunk)
                        if written > MAX_BYTES:
                            too_big = True
                            break
                        handle.write(chunk)
                        if total:
                            report(f"{written * 100 // total}%  ({written // 1024} KB)")
                        else:
                            report(f"{written // 1024} KB")
            except BaseException:
                _discard(target)
                raise
            if too_big:
                _discard(target)
                return {"ok": False, "error": "That file is larger than 64 MB."}
            if total and written < total:
                # The server closed the connection early. Reads simply stop at
                # that point without raising, so this is the only check that
                # catches it; keeping the bytes would save half a file as whole.
                _discard(target)
                return {"ok": False, "error": "The download was interrupted before it finished."}
    except urllib.error.HTTPError as exc:
        return {"ok": False, "error": f"The server returned HTTP {exc.code}."}
    except urllib.error.URLError as exc:
        return {"ok": False, "error": f"Could not reach it: {getattr(exc, 'reason', exc)}"}
    except TimeoutError:
        return {"ok": False, "error": "The download timed out."}
    except http.client.HTTPException as exc:
        # A connection that drops mid-body raises this, not an OSError.
        return {"ok": False, "error": f"The download was interrupted: {exc}"}
    except OSError as exc:
        return {"ok": False, "error": f"Could not save it: {exc}"}

    return {"ok": True, "path": target, "name": os.path.basename(target), "bytes": written}


SOURCE_NAME = "pycmdcode"


def _plain_member(name: str) -> bool:
    """Whether an archive member name stays inside its own folder.

    The repack copies names out of a downloaded archive, so an entry called
    `../x` or `C:\\x` would be carried into pycmdcode.zip and would escape
    when that zip is unpacked on another machine. Such entries are left out.
    """
    if "\\" in name or name.startswith("/") or ":" in name.split("/", 1)[0]:
        return False
    return all(part != ".." for part in name.split("/"))


def download_source(url: str, progress=None) -> dict:
    """PyCmd's own source, as Downloads/pycmdcode.zip with a pycmdcode/ folder inside.

    GitHub names the archive after the branch (pycmd-claude-python-...); this
    repacks it under one plain name, and replaces the copy from last time, so
    the zip in Downloads is always the current source.
    """
    if _downloads_dir is None:
        return {"ok": False, "error": "downloads are not configured"}
    try:
        scheme = urllib.parse.urlparse(url).scheme
    except ValueError:
        scheme = ""
    if scheme not in ("http", "https"):
        return {"ok": False, "error": "The source address must be http or https."}
    import tempfile
    import zipfile

    def report(message):
        if progress is not None:
            progress.onProgress(message)

    report("Fetching the source...")
    raw = tempfile.NamedTemporaryFile(prefix="pycmd-source-", suffix=".zip", delete=False,
                                      dir=_downloads_dir)
    raw.close()
    target = os.path.join(_downloads_dir, SOURCE_NAME + ".zip")
    partial = target + ".part"
    files = 0
    done = False
    try:
        request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        written = 0
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response, open(raw.name, "wb") as handle:
            while True:
                chunk = response.read(256 * 1024)
                if not chunk:
                    break
                written += len(chunk)
                if written > 300 * 1024 * 1024:
                    return {"ok": False, "error": "The source is larger than 300 MB - something is wrong."}
                handle.write(chunk)
                report(f"{written // 1024} KB")
        report("Naming it pycmdcode...")
        with zipfile.ZipFile(raw.name) as source, zipfile.ZipFile(partial, "w", zipfile.ZIP_DEFLATED) as out:
            for info in source.infolist():
                parts = info.filename.split("/", 1)
                rest = parts[1] if len(parts) > 1 else ""
                if not rest or not _plain_member(rest):
                    continue
                name = f"{SOURCE_NAME}/{rest}"
                if info.is_dir():
                    out.writestr(zipfile.ZipInfo(name, info.date_time), b"")
                    continue
                entry = zipfile.ZipInfo(name, info.date_time)
                entry.external_attr = info.external_attr
                entry.compress_type = zipfile.ZIP_DEFLATED
                out.writestr(entry, source.read(info.filename))
                files += 1
        os.replace(partial, target)
        done = True
    except urllib.error.HTTPError as exc:
        return {"ok": False, "error": f"The server returned HTTP {exc.code}."}
    except urllib.error.URLError as exc:
        return {"ok": False, "error": f"Could not reach it: {getattr(exc, 'reason', exc)}"}
    except http.client.HTTPException as exc:
        return {"ok": False, "error": f"The download was interrupted: {exc}"}
    except (OSError, zipfile.BadZipFile, NotImplementedError, RuntimeError) as exc:
        return {"ok": False, "error": f"Could not save it: {exc}"}
    finally:
        # A failed repack must not leave its half-built .part zip in Downloads.
        if not done:
            _discard(partial)
        _discard(raw.name)
    return {"ok": True, "path": target, "name": os.path.basename(target), "bytes": os.path.getsize(target),
            "files": files}


def adopt(path: str, name: str = "", replace: str = "") -> dict:
    """Takes a file the app has already copied out of the phone.

    Downloads was a folder only the app could put things in - a URL fetch or a
    workspace export - which made it the one place you could not simply put a
    file. The copying itself is Kotlin's, because only Kotlin can read a
    content URI; this gives it somewhere to land and a name that will not
    collide.
    """
    if _downloads_dir is None:
        return {"ok": False, "error": "downloads are not configured"}
    if not os.path.isfile(path):
        return {"ok": False, "error": "that file is not there"}

    wanted = _safe_name(name or os.path.basename(path))
    target = os.path.join(_downloads_dir, wanted)
    if replace and os.path.isfile(target):
        # Replacing a file with itself would delete the only copy before the
        # copy below could make one.
        if not os.path.samefile(path, target):
            try:
                os.remove(target)
            except OSError as exc:
                return {"ok": False, "error": f"could not replace it: {exc}"}
    else:
        target = _unique(_downloads_dir, wanted)

    if not (os.path.isfile(target) and os.path.samefile(path, target)):
        try:
            shutil.copy2(path, target)
        except OSError as exc:
            _discard(target)
            return {"ok": False, "error": f"could not save it: {exc}"}

    return {
        "ok": True,
        "path": target,
        "name": os.path.basename(target),
        "bytes": os.path.getsize(target),
        "replaced": bool(replace),
    }


def has(name: str) -> bool:
    """Whether a file of that name is already in Downloads."""
    if _downloads_dir is None:
        return False
    return os.path.isfile(os.path.join(_downloads_dir, _safe_name(name)))


def export_workspace(name: str = "") -> dict:
    """Zips the whole workspace into the downloads folder."""
    if _workspace_dir is None:
        return {"ok": False, "error": "downloads are not configured"}
    stamp = time.strftime("%Y%m%d-%H%M%S")
    return export_folder(_workspace_dir, name or f"workspace-{stamp}.zip")


def export_folder(path: str, name: str = "") -> dict:
    """Zips one folder into the downloads folder.

    The whole workspace is rarely what you want to move to a computer - one
    project out of it usually is - so any folder can be exported on its own,
    and the archive is named after the folder unless told otherwise.
    """
    if _downloads_dir is None or _workspace_dir is None:
        return {"ok": False, "error": "downloads are not configured"}

    folder = os.path.abspath(path)
    root = os.path.abspath(_workspace_dir)
    if folder != root and not folder.startswith(root + os.sep):
        return {"ok": False, "error": "that folder is outside the workspace"}
    if not os.path.isdir(folder):
        return {"ok": False, "error": "that folder no longer exists"}

    # The .zip ending is settled before the name is checked for a clash:
    # adding it afterwards could land on an archive that already exists and
    # overwrite it.
    label = _safe_name(name or f"{os.path.basename(folder) or 'workspace'}.zip")
    if not label.endswith(".zip"):
        label += ".zip"
    target = _unique(_downloads_dir, label)

    count = 0
    downloads = os.path.abspath(_downloads_dir)
    try:
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
            for walked, _, files in os.walk(folder):
                # An export that swallowed the downloads folder would grow
                # every time it ran, archiving its own previous archives.
                here = os.path.abspath(walked)
                if here == downloads or here.startswith(downloads + os.sep):
                    continue
                for filename in files:
                    full = os.path.join(walked, filename)
                    relative = os.path.relpath(full, folder)
                    archive.write(full, relative)
                    count += 1
    except OSError as exc:
        # A failed build must not leave a truncated zip in Downloads.
        _discard(target)
        return {"ok": False, "error": f"Could not build the archive: {exc}"}

    if count == 0:
        _discard(target)
        return {"ok": False, "error": "that folder has no files in it"}

    return {
        "ok": True,
        "path": target,
        "name": os.path.basename(target),
        "files": count,
        "bytes": os.path.getsize(target),
    }


def listing() -> list:
    """Everything in the downloads folder, newest first."""
    if _downloads_dir is None or not os.path.isdir(_downloads_dir):
        return []
    rows = []
    for name in os.listdir(_downloads_dir):
        full = os.path.join(_downloads_dir, name)
        if not os.path.isfile(full):
            continue
        try:
            rows.append({
                "name": name,
                "path": full,
                "bytes": os.path.getsize(full),
                "modified": int(os.path.getmtime(full)),
            })
        except OSError:
            # Gone between listdir and stat - download_source's temp file
            # comes and goes while the list is being drawn.
            continue
    rows.sort(key=lambda row: row["modified"], reverse=True)
    return rows


def delete(path: str) -> dict:
    """Removes one download. Refuses anything outside the downloads folder."""
    if _downloads_dir is None:
        return {"ok": False, "error": "downloads are not configured"}
    full = os.path.abspath(path)
    if not full.startswith(os.path.abspath(_downloads_dir) + os.sep):
        return {"ok": False, "error": "That file is not in Downloads."}
    try:
        os.remove(full)
    except OSError as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": True}


def copy_to_workspace(path: str) -> dict:
    """Moves a download into the workspace so it can be edited or served."""
    if _workspace_dir is None:
        return {"ok": False, "error": "downloads are not configured"}
    source = os.path.abspath(path)
    if not os.path.isfile(source):
        return {"ok": False, "error": "That file is gone."}
    target = _unique(_workspace_dir, _safe_name(os.path.basename(source)))
    try:
        with open(source, "rb") as src, open(target, "wb") as dst:
            while True:
                chunk = src.read(256 * 1024)
                if not chunk:
                    break
                dst.write(chunk)
    except OSError as exc:
        _discard(target)
        return {"ok": False, "error": str(exc)}
    return {"ok": True, "path": target, "name": os.path.basename(target)}
