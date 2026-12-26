"""Turns a Creator game (one web page) into a Windows program or an Android app - on the phone and on the PC.

Windows (.exe): web/export/player.exe (tools/player/player.c, 70 KB) with the page added to its end. Run, it
opens the game in an app window of Edge, which every Windows 10 and 11 has.

Android (.apk): web/export/player.apk (tools/player/android, 19 KB: one Activity, one WebView, no permissions)
with assets/game.html put in, its own package name, label and version written into its manifest, and signed
here with APK Signature Scheme v2 - in plain Python, so it works inside the phone app as well as on the PC.
The signing key is made once per device and kept with the app's own files: the same game exported again
installs over itself and keeps its saves.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import struct
import sys
import time
import unicodedata
import zlib

MAGIC = b"PYCMDGM1"
MAX_PAGE = 60 * 1024 * 1024
TEMPLATE_PACKAGE = "com.pycmd.game.template"
TEMPLATE_LABEL = "PyCmdGameTemplateLabel"


# ---------------------------------------------------------------------------------------------- shipped files

def _asset(rel: str) -> bytes:
    """A file shipped with the app (assets/...): on disk on the PC and in a checkout, inside the APK on Android."""
    roots = [os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets")]
    try:
        from pycmd_win import store as _wstore

        roots.insert(0, _wstore.assets_path())
    except Exception:  # noqa: BLE001 - not the PC app
        pass
    for root in roots:
        path = os.path.join(root, *rel.split("/"))
        if os.path.isfile(path):
            with open(path, "rb") as handle:
                return handle.read()
    try:
        from java import jarray, jbyte, jclass

        app = jclass("com.chaquo.python.Python").getPlatform().getApplication()
        stream = app.getAssets().open(rel)
        try:
            out = bytearray()
            buf = jarray(jbyte)(65536)
            while True:
                n = stream.read(buf)
                if n < 0:
                    break
                out += bytes(buf)[:n]
            return bytes(out)
        finally:
            stream.close()
    except Exception as error:  # noqa: BLE001
        raise ValueError(f"The game player ({rel}) could not be read: {error}") from None


def _state_dir() -> str:
    if os.name == "nt":
        base = os.path.join(os.environ.get("LOCALAPPDATA") or os.path.expanduser("~"), "PyCmd")
    elif sys.platform == "android" or hasattr(sys, "getandroidapilevel"):
        base = os.environ.get("HOME") or os.path.expanduser("~")
    else:
        base = os.path.join(os.path.expanduser("~"), ".pycmd")
    path = os.path.join(base, "export")
    os.makedirs(path, exist_ok=True)
    return path


# ---------------------------------------------------------------------------------------------- Windows

def exe(html: str, title: str) -> bytes:
    page = html.encode("utf-8")
    if len(page) > MAX_PAGE:
        raise ValueError("This game is too big to export.")
    name = (title or "game").strip().encode("utf-8")[:200]
    return _asset("web/export/player.exe") + page + name + struct.pack("<IQ", len(name), len(page)) + MAGIC


def exe_page(data: bytes) -> tuple:
    """(page, title) back out of an exported .exe - for tests and for opening one in Creator later."""
    if data[-8:] != MAGIC:
        raise ValueError("not an exported PyCmd game")
    title_len, page_len = struct.unpack("<IQ", data[-20:-8])
    start = len(data) - 20 - title_len - page_len
    return data[start:start + page_len].decode("utf-8"), data[start + page_len:start + page_len + title_len].decode("utf-8")


# ---------------------------------------------------------------------------------------------- Android: the manifest

def _pool_read(buf: bytes, off: int):
    _t, header, size, count, styles, flags, s_start, st_start = struct.unpack_from("<HHIIIIII", buf, off)
    utf8 = bool(flags & 0x100)
    offsets = struct.unpack_from(f"<{count}I", buf, off + header)
    strings = []
    for o in offsets:
        p = off + s_start + o
        if utf8:
            n = buf[p]; p += 2 if n & 0x80 else 1                   # characters (UTF-16 count), skipped
            n = buf[p]
            if n & 0x80:
                n = ((n & 0x7f) << 8) | buf[p + 1]; p += 2
            else:
                p += 1
            strings.append(buf[p:p + n].decode("utf-8"))
        else:
            n = struct.unpack_from("<H", buf, p)[0]; p += 2
            if n & 0x8000:
                n = ((n & 0x7fff) << 16) | struct.unpack_from("<H", buf, p)[0]; p += 2
            strings.append(buf[p:p + 2 * n].decode("utf-16-le"))
    style_data = b""
    style_offsets = b""
    if styles:
        style_offsets = buf[off + header + 4 * count: off + header + 4 * count + 4 * styles]
        style_data = buf[off + st_start: off + size]
    return {"flags": flags, "strings": strings, "size": size, "style_offsets": style_offsets, "style_data": style_data, "styles": styles}


def _pool_write(pool: dict) -> bytes:
    utf8 = bool(pool["flags"] & 0x100)
    data = bytearray()
    offsets = []
    for s in pool["strings"]:
        offsets.append(len(data))
        if utf8:
            raw = s.encode("utf-8")
            chars = len(s.encode("utf-16-le")) // 2
            for n in (chars, len(raw)):
                data += bytes([0x80 | (n >> 8), n & 0xff]) if n > 0x7f else bytes([n])
            data += raw + b"\0"
        else:
            raw = s.encode("utf-16-le")
            n = len(raw) // 2
            data += struct.pack("<HH", 0x8000 | (n >> 16), n & 0xffff) if n > 0x7fff else struct.pack("<H", n)
            data += raw + b"\0\0"
    while len(data) % 4:
        data += b"\0"
    count, styles = len(pool["strings"]), pool["styles"]
    header = 28
    s_start = header + 4 * count + 4 * styles
    st_start = s_start + len(data) if styles else 0
    size = s_start + len(data) + len(pool["style_data"])
    return struct.pack("<HHIIIIII", 1, header, size, count, styles, pool["flags"], s_start, st_start) + \
        struct.pack(f"<{count}I", *offsets) + pool["style_offsets"] + bytes(data) + pool["style_data"]


def manifest(axml: bytes, replace: dict, ints: dict) -> bytes:
    """A binary AndroidManifest.xml with some strings replaced (by value) and some integer attributes set (by name)."""
    _t, _h, total = struct.unpack_from("<HHI", axml, 0)
    off = 8
    out = bytearray(axml[:8])
    strings = None
    chunks = []
    while off < total:
        kind, header, size = struct.unpack_from("<HHI", axml, off)
        chunk = bytearray(axml[off:off + size])
        if kind == 0x0001 and strings is None:
            pool = _pool_read(axml, off)
            strings = list(pool["strings"])
            pool["strings"] = [replace.get(s, s) for s in strings]
            chunk = bytearray(_pool_write(pool))
        elif kind == 0x0102 and strings is not None:              # a start tag: its attributes
            a_start, a_size, a_count = struct.unpack_from("<HHH", chunk, 16 + 8)
            for i in range(a_count):
                p = 16 + a_start + i * a_size
                name = struct.unpack_from("<I", chunk, p + 4)[0]
                kind_v = chunk[p + 15]
                if name < len(strings) and strings[name] in ints and kind_v in (0x10, 0x11):
                    struct.pack_into("<I", chunk, p + 16, ints[strings[name]] & 0xffffffff)
        chunks.append(bytes(chunk))
        off += size
    body = b"".join(chunks)
    struct.pack_into("<I", out, 4, 8 + len(body))
    return bytes(out) + body


# ---------------------------------------------------------------------------------------------- Android: the zip

def _zip_entries(data: bytes) -> list:
    end = data.rfind(b"PK\x05\x06")
    if end < 0:
        raise ValueError("the game player template is damaged")
    count, cd_size, cd_off = struct.unpack_from("<HII", data, end + 10)
    entries, p = [], cd_off
    for _ in range(count):
        (sig, _vm, _vn, flags, method, _t, _d, crc, csize, usize, nlen, xlen, clen, _disk, _ia, _ea, loff) = \
            struct.unpack_from("<IHHHHHHIIIHHHHHII", data, p)
        name = data[p + 46:p + 46 + nlen].decode("utf-8")
        lnlen, lxlen = struct.unpack_from("<HH", data, loff + 26)
        start = loff + 30 + lnlen + lxlen
        entries.append({"name": name, "method": method, "crc": crc, "usize": usize, "raw": data[start:start + csize]})
        p += 46 + nlen + xlen + clen
    return entries


def _deflate(raw: bytes) -> bytes:
    c = zlib.compressobj(9, zlib.DEFLATED, -15)
    return c.compress(raw) + c.flush()


def _zip_build(entries: list) -> tuple:
    """(local part, central directory, end record). Stored entries start on a 4-byte boundary, as Android wants."""
    local, central = bytearray(), bytearray()
    for e in entries:
        name = e["name"].encode("utf-8")
        method = e["method"]
        extra = b""
        if method == 0:
            here = len(local) + 30 + len(name)
            pad = (-(here + 6)) % 4
            extra = struct.pack("<HHH", 0xD935, 2 + pad, 4) + b"\0" * pad   # the alignment record apksigner writes
        need = 20 if method == 8 else 10
        offset = len(local)
        local += struct.pack("<IHHHHHIIIHH", 0x04034B50, need, 0x0800, method, 0, 0x21, e["crc"], len(e["raw"]), e["usize"], len(name), len(extra))
        local += name + extra + e["raw"]
        central += struct.pack("<IHHHHHHIIIHHHHHII", 0x02014B50, 20, need, 0x0800, method, 0, 0x21, e["crc"], len(e["raw"]), e["usize"],
                               len(name), 0, 0, 0, 0, 0, offset) + name
    eocd = struct.pack("<IHHHHIIH", 0x06054B50, 0, 0, len(entries), len(entries), len(central), len(local), 0)
    return bytes(local), bytes(central), eocd


# ---------------------------------------------------------------------------------------------- Android: RSA, X.509, the signature

def _is_prime(n: int) -> bool:
    if n < 2:
        return False
    for p in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97):
        if n % p == 0:
            return n == p
    d, r = n - 1, 0
    while d % 2 == 0:
        d //= 2
        r += 1
    for _ in range(32):
        x = pow(secrets.randbelow(n - 3) + 2, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(r - 1):
            x = pow(x, 2, n)
            if x == n - 1:
                break
        else:
            return False
    return True


def _prime(bits: int, e: int) -> int:
    while True:
        n = secrets.randbits(bits) | (3 << (bits - 2)) | 1
        if (n - 1) % e and _is_prime(n):
            return n


def _der_len(n: int) -> bytes:
    if n < 0x80:
        return bytes([n])
    raw = n.to_bytes((n.bit_length() + 7) // 8, "big")
    return bytes([0x80 | len(raw)]) + raw


def _der(tag: int, body: bytes) -> bytes:
    return bytes([tag]) + _der_len(len(body)) + body


def _int(n: int) -> bytes:
    raw = n.to_bytes(max(1, (n.bit_length() + 8) // 8), "big")
    return _der(0x02, raw)


def _oid(text: str) -> bytes:
    parts = [int(x) for x in text.split(".")]
    body = bytearray([40 * parts[0] + parts[1]])
    for v in parts[2:]:
        chunk = [v & 0x7f]
        v >>= 7
        while v:
            chunk.append(0x80 | (v & 0x7f))
            v >>= 7
        body += bytes(reversed(chunk))
    return _der(0x06, bytes(body))


def _seq(*parts: bytes) -> bytes:
    return _der(0x30, b"".join(parts))


RSA_OID, SHA256_RSA_OID = "1.2.840.113549.1.1.1", "1.2.840.113549.1.1.11"
SHA256_INFO = bytes.fromhex("3031300d060960864801650304020105000420")


def _rsa_sign(key: dict, message: bytes) -> bytes:
    n, d = key["n"], key["d"]
    k = (n.bit_length() + 7) // 8
    t = SHA256_INFO + hashlib.sha256(message).digest()
    em = b"\x00\x01" + b"\xff" * (k - len(t) - 3) + b"\x00" + t
    m = int.from_bytes(em, "big")
    p, q = key["p"], key["q"]
    s1, s2 = pow(m, d % (p - 1), p), pow(m, d % (q - 1), q)
    h = (pow(q, -1, p) * (s1 - s2)) % p
    s = s2 + h * q
    assert pow(s, key["e"], n) == m
    return s.to_bytes(k, "big")


def _public_key(key: dict) -> bytes:
    return _seq(_seq(_oid(RSA_OID), b"\x05\x00"), _der(0x03, b"\x00" + _seq(_int(key["n"]), _int(key["e"]))))


def _name(cn: str) -> bytes:
    return _seq(_der(0x31, _seq(_oid("2.5.4.3"), _der(0x0C, cn.encode("utf-8")))),
                _der(0x31, _seq(_oid("2.5.4.10"), _der(0x0C, b"PyCmd Creator"))))


def _certificate(key: dict) -> bytes:
    alg = _seq(_oid(SHA256_RSA_OID), b"\x05\x00")
    start = time.strftime("%y%m%d%H%M%SZ", time.gmtime(time.time() - 86400)).encode()
    tbs = _seq(_der(0xA0, _int(2)), _int(secrets.randbits(62) | 1), alg, _name("PyCmd games"),
               _seq(_der(0x17, start), _der(0x18, b"20751231235959Z")), _name("PyCmd games"), _public_key(key))
    return _seq(tbs, alg, _der(0x03, b"\x00" + _rsa_sign(key, tbs)))


def signing_key(folder: str | None = None) -> dict:
    """This device's key for exported games: made once (a second or two), then read from disk."""
    path = os.path.join(folder or _state_dir(), "game-signing-key.json")
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as handle:
            raw = json.load(handle)
        key = {k: int(raw[k], 16) for k in ("n", "e", "d", "p", "q")}
        key["cert"] = base64.b64decode(raw["cert"])
        return key
    e = 65537
    while True:
        p, q = _prime(1024, e), _prime(1024, e)
        n = p * q
        if p != q and n.bit_length() == 2048:
            break
    d = pow(e, -1, (p - 1) * (q - 1))
    key = {"n": n, "e": e, "d": d, "p": p, "q": q}
    key["cert"] = _certificate(key)
    tmp = path + ".part"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump({**{k: format(key[k], "x") for k in ("n", "e", "d", "p", "q")}, "cert": base64.b64encode(key["cert"]).decode()}, handle)
    try:
        os.chmod(tmp, 0o600)
    except OSError:
        pass
    os.replace(tmp, path)
    return key


def _lp(data: bytes) -> bytes:
    return struct.pack("<I", len(data)) + data


def _digest(parts: list) -> bytes:
    chunks = []
    for part in parts:
        for i in range(0, len(part), 1 << 20):
            piece = part[i:i + (1 << 20)]
            chunks.append(hashlib.sha256(b"\xa5" + struct.pack("<I", len(piece)) + piece).digest())
    return hashlib.sha256(b"\x5a" + struct.pack("<I", len(chunks)) + b"".join(chunks)).digest()


def sign_v2(local: bytes, central: bytes, eocd: bytes, key: dict) -> bytes:
    """APK Signature Scheme v2 (what Android 7+ checks), RSA PKCS#1 v1.5 with SHA-256 (algorithm 0x0103)."""
    algo = 0x0103
    digest = _digest([local, central, eocd])          # eocd still points at `local`'s end: the block's start
    signed = _lp(_lp(struct.pack("<I", algo) + _lp(digest))) + _lp(_lp(key["cert"])) + _lp(b"")
    signer = _lp(signed) + _lp(_lp(struct.pack("<I", algo) + _lp(_rsa_sign(key, signed)))) + _lp(_public_key(key))
    value = _lp(_lp(signer))
    pair = struct.pack("<Q", 4 + len(value)) + struct.pack("<I", 0x7109871A) + value
    size = len(pair) + 8 + 16
    block = struct.pack("<Q", size) + pair + struct.pack("<Q", size) + b"APK Sig Block 42"
    eocd = bytearray(eocd)
    struct.pack_into("<I", eocd, 16, len(local) + len(block))
    return local + block + central + bytes(eocd)


# ---------------------------------------------------------------------------------------------- Android: putting it together

def package_name(title: str) -> str:
    plain = unicodedata.normalize("NFKD", title or "").encode("ascii", "ignore").decode("ascii")   # as before: an update keeps its id
    seg = re.sub(r"[^a-z0-9]", "", plain.lower())[:40] or "game"
    if seg[0].isdigit():
        seg = "g" + seg
    return "com.pycmd.game." + seg


def apk(html: str, title: str, key_folder: str | None = None) -> bytes:
    page = html.encode("utf-8")
    if len(page) > MAX_PAGE:
        raise ValueError("This game is too big to export.")
    title = re.sub(r"[\x00-\x1f]", "", (title or "Game").strip())[:50] or "Game"
    entries = [e for e in _zip_entries(_asset("web/export/player.apk"))
               if not e["name"].startswith("META-INF/") and e["name"] != "assets/game.html"]
    now = int(time.time())
    for e in entries:
        if e["name"] == "AndroidManifest.xml":
            raw = zlib.decompress(e["raw"], -15) if e["method"] == 8 else e["raw"]
            raw = manifest(raw, {TEMPLATE_PACKAGE: package_name(title), TEMPLATE_LABEL: title,
                                 "1.0": time.strftime("%Y.%m.%d", time.gmtime(now))},
                           {"versionCode": (now - 1_700_000_000) // 60})
            e.update(method=8, raw=_deflate(raw), crc=zlib.crc32(raw) & 0xffffffff, usize=len(raw))
    first = [e for e in entries if e["name"] == "AndroidManifest.xml"]
    rest = [e for e in entries if e["name"] != "AndroidManifest.xml"]
    game = {"name": "assets/game.html", "method": 8, "raw": _deflate(page), "crc": zlib.crc32(page) & 0xffffffff, "usize": len(page)}
    local, central, eocd = _zip_build(first + rest + [game])
    return sign_v2(local, central, eocd, signing_key(key_folder))


# ---------------------------------------------------------------------------------------------- the one call Creator makes

def export(html: str, title: str, kind: str, folder: str) -> dict:
    """Writes `title`.exe or .apk into folder; returns where and how big."""
    if "<html" not in (html or "")[:400].lower():
        return {"ok": False, "error": "nothing to export"}
    import pycmd_creator

    clean = pycmd_creator._clean_name(title, "game")
    try:
        if kind == "exe":
            data, ext = exe(html, title or clean), ".exe"
        elif kind == "apk":
            data, ext = apk(html, title or clean), ".apk"
        else:
            return {"ok": False, "error": f"cannot export as {kind}"}
    except ValueError as error:
        return {"ok": False, "error": str(error)}
    os.makedirs(folder, exist_ok=True)
    path = os.path.join(folder, clean + ext)
    tmp = path + ".part"
    with open(tmp, "wb") as handle:
        handle.write(data)
    os.replace(tmp, path)
    out = {"ok": True, "file": path, "name": clean + ext, "bytes": len(data)}
    if kind == "apk":
        out["package"] = package_name(title or clean)
    return out
