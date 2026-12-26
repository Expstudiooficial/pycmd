"""Line endings: the editor gets "\n", the file keeps whatever it had.

Windows files usually end their lines with "\r\n". Handed to the editor as
they are, every line carries an invisible "\r" - which the editor then counts,
searches and saves - and a file saved from PyCmd silently changed every line
ending it had. So text is read with "\n" only, the file's own style is noted,
and a save writes that style back: a Windows file stays a Windows file, and a
file written on Linux or a Mac keeps its "\n".
"""

from __future__ import annotations

import os
import time

CRLF = "crlf"
LF = "lf"


def detect(raw: bytes) -> str:
    """CRLF if most of the line breaks in this text are CRLF, else LF."""
    crlf = raw.count(b"\r\n")
    lf = raw.count(b"\n") - crlf
    return CRLF if crlf and crlf >= lf else LF


def of_file(path: str) -> str:
    """The style an existing file uses; LF for a file that is not there yet."""
    try:
        with open(path, "rb") as handle:
            return detect(handle.read(1 << 20))
    except OSError:
        return LF


def for_editor(text: str) -> str:
    return text.replace("\r\n", "\n")


def for_file(text: str, style: str) -> str:
    text = text.replace("\r\n", "\n")
    return text.replace("\n", "\r\n") if style == CRLF else text


def keep(path: str, text: str) -> str:
    """The text as it should be written over `path`, in that file's own style."""
    return for_file(text, of_file(path) if os.path.exists(path) else LF)


def decode(raw: bytes) -> tuple:
    """(text, encoding). An old file that is not UTF-8 is read as what it most likely is; every byte of it
    comes back the same when it is saved, which "replace" could not promise."""
    for encoding in ("utf-8", "cp1252"):
        try:
            return raw.decode(encoding), encoding
        except UnicodeDecodeError:
            continue
    return raw.decode("latin-1"), "latin-1"


def put_in_place(temporary: str, path: str, tries: int = 25) -> None:
    """os.replace, patiently: Windows refuses while anything reads the file - Time Machine, a virus scanner, a
    program that is just closing it. That is over in a moment, and no reason to tell anybody a save failed."""
    for left in range(tries, 0, -1):
        try:
            os.replace(temporary, path)
            return
        except PermissionError:
            if left == 1:
                raise
            time.sleep(0.04)


def in_the_way(path: str, payload: dict) -> dict | None:
    """Why a save must not simply go ahead, or None.

    "new" is Save as: it never replaces a file. "was" is the text the editor opened or saved last: when the file
    holds something else by now, another program or the AI changed it, and saving would silently undo that.
    """
    if not os.path.isfile(path):
        return None
    if payload.get("new"):
        return {"ok": False, "reason": "exists", "error": f"There is already a {os.path.basename(path)} there. Choose another name."}
    was = payload.get("was")
    if isinstance(was, str):
        try:
            with open(path, "rb") as handle:
                now = decode(handle.read())[0]
        except OSError:
            return None
        if for_editor(now) != for_editor(was):
            return {"ok": False, "reason": "changed", "error": f"{os.path.basename(path)} was changed outside the editor."}
    return None


def encode(path: str, text: str) -> bytes:
    """The bytes to write over `path`: its own line endings, and its own encoding when the text fits in it."""
    text = keep(path, text)
    try:
        with open(path, "rb") as handle:
            return text.encode(decode(handle.read())[1])
    except (OSError, UnicodeEncodeError):
        return text.encode("utf-8")
