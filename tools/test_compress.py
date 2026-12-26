#!/usr/bin/env python3
"""Cloud storage packing: how much smaller, and that nothing is ever changed.

    python3 tools/test_compress.py      (needs Node 22 or newer)

The real client (pycmd_teach.cloud) against the real website handler over a
SQLite file, so "stored after" is what is really in the database.

The measuring files are kept apart from the dictionary: it was built from the
app's modules, pages and docs (tools/make_pack_dict.py), and these are made
from the examples, the plugins, the tests, the website's notes and generated
text. Same authors and same kind of code, though, so a last table measures
Python's own library, which had no part in it at all.
"""

from __future__ import annotations

import base64
import collections
import glob
import gzip
import hashlib
import io
import json
import os
import random
import re
import sqlite3
import struct
import subprocess
import sys
import sysconfig
import tempfile
import threading
import urllib.request
import zipfile
import zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "app", "src", "main", "python"))

import pycmd_board  # noqa: E402
import pycmd_teach  # noqa: E402
from pycmd_teach import cloud, cloudpack, pack_dict  # noqa: E402

KB = 1024
PASSED = 0
FAILED: list = []


def check(name, condition, detail=""):
    global PASSED
    if condition:
        PASSED += 1
    else:
        FAILED.append(name)
        print(f"  FAIL  {name}  {str(detail)[:300]}")


# ------------------------------------------------------------- the files

RNG = random.Random(2026)
WORDS = ("apple river cloud garden music robot planet window rocket forest pencil "
         "lesson teacher summer winter coffee bridge castle dragon puzzle score "
         "player level market ticket recipe travel budget doctor library animal").split()


def sentence(low=4, high=12):
    return " ".join(RNG.choice(WORDS) for _ in range(RNG.randint(low, high))).capitalize() + "."


def real_files(*patterns):
    out = []
    for pattern in patterns:
        for path in sorted(glob.glob(os.path.join(ROOT, pattern), recursive=True)):
            with open(path, "rb") as handle:
                data = handle.read()
            if 0 < len(data) <= 500 * KB:
                out.append(data)
    return out


def small_script(number):
    word, other = RNG.sample(WORDS, 2)
    parts = [
        f"# {word} {other}\nimport random\n\n",
        f"{word}s = []\n\ndef add_{word}(name, {other}=0):\n"
        f"    {word}s.append({{'name': name, '{other}': {other}}})\n\n",
        f"for i in range({RNG.randint(3, 40)}):\n    add_{word}(f'{other} {{i}}', "
        f"random.randint(1, {RNG.randint(5, 900)}))\n\n",
        f"best = max({word}s, key=lambda item: item['{other}'])\n"
        f"print('The best {word} is', best['name'])\n",
        f"answer = input('Which {word}? ')\nif answer in [w['name'] for w in {word}s]:\n"
        f"    print('Found it!')\nelse:\n    print('{sentence()}')\n",
    ]
    return "".join(RNG.sample(parts, RNG.randint(2, 5))).encode() + f"# {number}\n".encode()


def web_page(number):
    items = "".join(f'      <li class="item">{sentence()}</li>\n' for _ in range(RNG.randint(3, 30)))
    return (f'<!DOCTYPE html>\n<html>\n<head>\n  <meta charset="utf-8">\n  <title>{sentence(2, 3)}</title>\n'
            f'  <style>body {{ font-family: sans-serif; background: #{RNG.randrange(1 << 24):06x}; }}\n'
            f'  .item {{ padding: {RNG.randint(2, 20)}px; }}</style>\n</head>\n<body>\n  <h1>{sentence(2, 5)}</h1>\n'
            f'  <ul>\n{items}  </ul>\n  <button onclick="hide()">Hide</button>\n  <script>\n'
            f'    function hide() {{ document.querySelectorAll(".item").forEach(e => e.hidden = !e.hidden); }}\n'
            f'  </script>\n</body>\n</html>\n<!-- {number} -->\n').encode()


def note(number):
    lines = [f"# {sentence(2, 4)}"]
    for _ in range(RNG.randint(10, 90)):
        lines.append(RNG.choice(["- ", "- [ ] ", "", "## "]) + sentence())
    return ("\n".join(lines) + f"\n{number}\n").encode()


def board():
    boards = {}
    for i in range(RNG.randint(1, 4)):
        made = pycmd_board.template(RNG.choice(["kanban", "mindmap", "week", "welcome", "project"]))
        for card in made["cards"]:
            card["text"] = sentence()
        boards[f"b{i + 1}"] = made
    return json.dumps({"boards": boards, "current": "b1", "deleted": {}}).encode()


def office():
    cells = {f"{c}{r}": str(RNG.randint(1, 10000)) if c != "A" else RNG.choice(WORDS)
             for r in range(1, RNG.randint(10, 120)) for c in "ABCDE"}
    html = "".join(f"<h2>{sentence(2, 4)}</h2><p>{' '.join(sentence() for _ in range(5))}</p>"
                   for _ in range(RNG.randint(2, 20)))
    kind, data = RNG.choice([("cells", {"rows": 130, "cols": 8, "v": cells, "f": {}}),
                             ("quill", {"html": html})])
    return json.dumps({"pyoffice": 1, "type": kind, "name": sentence(1, 3), "data": data}).encode()


def zipped_document(kind, method):
    """A .docx or .xlsx: Word and Excel deflate inside, PyCmd's Office stores."""
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", method) as z:
        def add(name, text):
            info = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = method
            z.writestr(info, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + text)

        add("[Content_Types].xml", '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        add("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>')
        if kind == "docx":
            body = "".join(f'<w:p><w:r><w:t xml:space="preserve">{sentence()} {sentence()}</w:t></w:r></w:p>'
                           for _ in range(RNG.randint(100, 400)))
            add("word/document.xml", '<w:document xmlns:w="http://schemas.openxmlformats.org/'
                f'wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>')
        else:
            rows = "".join(
                f'<row r="{r}">' + "".join(f'<c r="{c}{r}"><v>{RNG.randint(1, 99999)}</v></c>' for c in "ABCDEF")
                + "</row>" for r in range(1, RNG.randint(100, 500)))
            add("xl/worksheets/sheet1.xml", '<worksheet xmlns="http://schemas.openxmlformats.org/'
                f'spreadsheetml/2006/main"><sheetData>{rows}</sheetData></worksheet>')
    return out.getvalue()


def png(width, height, photo):
    rows = bytearray()
    for y in range(height):
        rows.append(0)
        for x in range(width):
            if photo:  # noise on a slope, as a camera sees
                rows += bytes(((x + RNG.randrange(24)) & 255, (y + RNG.randrange(24)) & 255,
                               (x + y + RNG.randrange(24)) & 255))
            else:  # a drawing: flat shapes
                rows += b"\x20\x60\xd0" if (x - 100) ** 2 + (y - 90) ** 2 < 4000 else \
                    b"\xf0\xc0\x30" if (x // 70 + y // 50) % 3 == 0 else b"\xff\xff\xff"

    def chunk(name, body):
        return struct.pack(">I", len(body)) + name + body + struct.pack(">I", zlib.crc32(name + body))

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(bytes(rows), 6)) + chunk(b"IEND", b""))


def mix():
    """About 2.5 MB of what somebody might keep: (kind, bytes) pairs."""
    budgets = [  # kind, bytes, where they come from
        ("Python, small scripts", 70 * KB, (small_script(i) for i in range(10 ** 6))),
        ("Python, bigger programs", 770 * KB, iter(real_files(
            "app/src/main/assets/examples/**/*.py", "app/src/main/assets/plugins/*/*.py", "tools/test_[a-z]*.py"))),
        ("HTML, CSS, JavaScript", 320 * KB, iter(real_files(
            "app/src/main/assets/plugins/*/*.html", "tools/test_*.js") + [web_page(i) for i in range(60)])),
        ("notes (Markdown, text)", 200 * KB, iter(real_files(
            "website/*.md", "app/src/main/assets/plugins/*/GUIDE.md") + [note(i) for i in range(400)])),
        ("Board JSON", 150 * KB, (board() for _ in range(10 ** 6))),
        ("Office JSON", 230 * KB, (office() for _ in range(10 ** 6))),
        ("docx/xlsx from PyCmd (stored)", 120 * KB, (zipped_document(k, zipfile.ZIP_STORED)
                                                    for k in ["docx", "xlsx"] * 99)),
        ("docx/xlsx from Word (deflated)", 160 * KB, (zipped_document(k, zipfile.ZIP_DEFLATED)
                                                     for k in ["docx", "xlsx"] * 99)),
        ("PNG drawings", 40 * KB, (png(400 + i, 300, False) for i in range(99))),
        ("PNG photos", 260 * KB, (png(200 + i, 150, True) for i in range(99))),
        ("already compressed (zip, jpg)", 240 * KB, (random.Random(i).randbytes(80 * KB) for i in range(99))),
    ]
    files = []
    for kind, budget, source in budgets:
        total = 0
        for data in source:
            if total + len(data) > budget:
                if total > budget * 0.7:
                    break
                continue
            files.append((kind, data))
            total += len(data)
    return files


def stored_today(data):
    return 4 * ((len(gzip.compress(data, 6, mtime=0)) + 2) // 3)


# ------------------------------------------------------------- the servers

class OldWebsite(BaseHTTPRequestHandler):
    """The website as it was: takes content_b64, knows nothing about packing."""

    files: dict = {}
    requests: list = []

    def log_message(self, *args):
        pass

    def _send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_PUT(self):
        text = self.rfile.read(int(self.headers["Content-Length"]))
        self.requests.append(len(text))
        if len(text) > 720 * KB:
            return self._send(413, {"ok": False, "error": "That is too big to send."})
        self.files[self.path] = json.loads(text)["content_b64"]
        self._send(200, {"ok": True})

    def do_GET(self):
        self._send(200, {"ok": True, "content_b64": self.files[self.path]})


def raw_call(method, url, body=None, token=""):
    """An app from before this: plain HTTP, no packed copy."""
    request = urllib.request.Request(url, None if body is None else json.dumps(body).encode(), method=method,
                                     headers={"Content-Type": "application/json",
                                              "Authorization": f"Bearer {token}"})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return response.status, json.loads(response.read())
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read())


def raw_deflate(data, level):
    stream = zlib.compressobj(level, zlib.DEFLATED, -15)
    return stream.compress(data) + stream.flush()


def b64(data):
    return base64.b64encode(data).decode()


# ------------------------------------------------------------- the checks

def format_checks():
    with open(os.path.join(ROOT, "website", "lib", "pycmd-dict.js"), encoding="utf-8") as handle:
        js = base64.b64decode("".join(re.findall(r'"([A-Za-z0-9+/=]+)"(?: \+|;)$', handle.read(), re.M)))
    check("the dictionary is the frozen one",
          hashlib.sha256(pack_dict.DICT1).hexdigest() == pack_dict.SHA256 ==
          "73f150cbeea5d3264c81e6646ed95c568f4ff9e6661e2a3af2ca56d9a8aa76e8")
    check("the website has the very same dictionary", js == pack_dict.DICT1)
    for data in (b"", b"a", b"print('hi')\n", os.urandom(3000), "žü 漢字 🐍\n".encode() * 50, b"x" * 500 * KB):
        packed = cloudpack.pack(data)
        check(f"pack and unpack {len(data)} bytes",
              packed is None or (len(packed) <= len(data) and cloudpack.unpack(packed, len(data)) == data))
    packed = cloudpack.pack(b"print('hello')\n" * 20)
    for bad, size in ((packed[:-2], 300), (packed + b"x", 300), (packed, 299), (b"\x07abc", 3), (b"", 0)):
        try:
            cloudpack.unpack(bad, size)
            check("damaged packed data is refused", False, (bad[:20], size))
        except (ValueError, zlib.error):
            check("damaged packed data is refused", True)


def old_website_checks():
    server = ThreadingHTTPServer(("127.0.0.1", 0), OldWebsite)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    cloud.SERVER = f"http://127.0.0.1:{server.server_port}/api/v1"
    cloud._write_account({"username": "x", "token": "t" * 30})
    for name, data in (("small.py", b"print('hi')\n"), ("big.txt", (sentence() * 20000).encode()[:500 * KB]),
                       ("noise.bin", os.urandom(500 * KB))):
        reply = cloud.file_put(name, data)
        check(f"new app, old website: {name} saves", reply.get("ok"), reply)
        check(f"new app, old website: {name} comes back", cloud.file_get(name)["bytes"] == data)
    check("and no upload is bigger than the old website takes", max(OldWebsite.requests) <= 720 * KB)
    server.shutdown()


def server_checks(port, database):
    cloud.SERVER = f"http://127.0.0.1:{port}/api/v1"
    cloud._forget_account()
    reply = cloud.signup("Packer", "correct horse staple")
    check("sign up", reply.get("ok"), reply)
    token = cloud._token()
    db = sqlite3.connect(database, timeout=30)

    def row(path):
        return db.execute("SELECT data, size, typeof(data) FROM pycmd_files WHERE path = ?", (path,)).fetchone()

    def old_get(path):
        return base64.b64decode(raw_call("GET", f"{cloud.SERVER}/files/{path}", token=token)[1]["content_b64"])

    def old_put(path, data, **extra):
        return raw_call("PUT", f"{cloud.SERVER}/files/{path}", {"content_b64": b64(data), **extra}, token)

    def used():
        return cloud.files_list()["used"]

    cases = {"empty": b"", "one": b"a", "random": os.urandom(100 * KB), "text": b"print('hi')\n" * 100,
             "unicode": "Zdravo, svijete! čćžšđ 漢字 🐍\n".encode() * 40,
             "full-text": (sentence(9, 12) * 9000).encode()[:500 * KB].ljust(500 * KB, b"."),
             "full-random": os.urandom(500 * KB)}
    for name, data in cases.items():
        reply = cloud.file_put(name, data)
        check(f"new app: {name} saves", reply.get("ok") and reply.get("size") == len(data), reply)
        check(f"new app: {name} comes back the same", cloud.file_get(name)["bytes"] == data)
        check(f"old app reads the new app's {name}", old_get(name) == data)
        stored, size, kind = row(name)
        check(f"{name}: a BLOB, at most one byte over", kind == "blob" and len(stored) <= len(data) + 1
              and size == len(data), (kind, len(stored), size))
        code, reply = old_put("old-" + name, data)
        check(f"old app: {name} saves", code == 200, reply)
        check(f"old app: {name} comes back the same",
              old_get("old-" + name) == data and cloud.file_get("old-" + name)["bytes"] == data)
        stored, _, kind = row("old-" + name)
        check(f"{name} from an old app is a BLOB too", kind == "blob" and len(stored) <= len(data) + 1)
        for each in (name, "old-" + name):
            cloud.file_delete(each)
    check("deleting everything leaves nothing counted", used() == 0, used())

    # A row from before: base64 gzip, as TEXT.
    before = b"# written long ago\n" * 30
    db.execute("INSERT INTO pycmd_files SELECT user_id, 'before.py', ?, ?, 1 FROM pycmd_sessions LIMIT 1",
               (b64(gzip.compress(before)), len(before)))
    db.commit()
    check("an old row still reads", cloud.file_get("before.py")["bytes"] == before and old_get("before.py") == before)
    check("and is left as it was", row("before.py")[2] == "text")
    cloud.file_put("before.py", before)
    check("until it is written again", row("before.py")[2] == "blob" and cloud.file_get("before.py")["bytes"] == before)

    # Damaged and hostile packed copies: refused, and the file that was there stays.
    good = b"keep me safe\n" * 100
    cloud.file_put("keep.txt", good)
    new = b"something else entirely\n" * 100
    packed = cloudpack.pack(new)
    bomb = b"\x01" + raw_deflate(bytes(50 * 1024 * KB), 9)
    for why, bad in (("cut short", packed[:-3]), ("another file's", cloudpack.pack(new + b"!")), ("an unknown format", b"\x09" + packed[1:]),
                     ("as-is, which only the server writes", b"\x00" + new), ("noise", os.urandom(200)),
                     ("a bomb", bomb), ("not base64", None)):
        code, reply = old_put("keep.txt", new, packed_b64="%%%" if bad is None else b64(bad))
        check(f"packed copy {why} is refused", code == 400 and reply.get("bad_packed"), (code, reply))
        check(f"after {why}: the old file is still there", cloud.file_get("keep.txt")["bytes"] == good)

    # A client that packs wrongly still gets its file saved.
    real = cloudpack.pack
    cloudpack.pack = lambda data: b"\x02garbage"
    try:
        reply = cloud.file_put("keep.txt", new)
    finally:
        cloudpack.pack = real
    check("a refused packed copy is sent again without it",
          reply.get("ok") and cloud.file_get("keep.txt")["bytes"] == new, reply)

    # A row damaged in the database says so instead of handing out wrong bytes.
    db.execute("UPDATE pycmd_files SET data = ? WHERE path = 'keep.txt'", (row("keep.txt")[0][:-3],))
    db.commit()
    code, reply = raw_call("GET", cloud.SERVER + "/files/keep.txt", token=token)
    check("a damaged row is an error, not a wrong file", code == 500 and "content_b64" not in reply, reply)
    cloud.file_delete("keep.txt")

    # Counted space is the files' own size, through overwrites and deletes.
    cloud.file_delete("before.py")
    cloud.file_put("a", b"a" * 5000)
    cloud.file_put("a", b"a" * 70)
    cloud.file_put("b", b"a" * 70)
    check("overwrite counts the new size", used() == 140, used())
    cloud.file_delete("a")
    check("delete frees it, the twin stays", used() == 70 and cloud.file_get("b")["bytes"] == b"a" * 70, used())
    cloud.file_delete("b")

    # ---- the numbers
    totals = collections.OrderedDict()
    for number, (kind, data) in enumerate(mix()):
        name = f"mix/{number}"
        reply = cloud.file_put(name, data)
        if not reply.get("ok") or cloud.file_get(name)["bytes"] != data:
            check(f"the mix: {kind} file {number}", False, reply)
            continue
        entry = totals.setdefault(kind, [0, 0, 0, 0, 0])
        entry[0] += 1
        entry[1] += len(data)
        entry[2] += stored_today(data)
        entry[3] += len(row(name)[0])
        old_put(name, data)
        entry[4] += len(row(name)[0])
    count = sum(entry[0] for entry in totals.values())
    size = sum(entry[1] for entry in totals.values())
    check("the mix is about 2.5 MB in no more than 500 files", count <= 500 and size > 2300 * KB, (count, size))
    check("every file of the mix came back byte for byte", not any(n.startswith("the mix") for n in FAILED))
    table("2.5 MB mix, what the database holds", totals)
    db.close()


def table(title, totals):
    print(f"\n{title}\n  {'kind':32} {'files':>5} {'original':>9} {'today':>9} {'new app':>9} "
          f"{'factor':>6} {'file/new':>8} {'old app':>9}")
    everything = [sum(column) for column in zip(*totals.values())]
    for kind, (count, original, today, new, old) in list(totals.items()) + [("TOTAL", everything)]:
        print(f"  {kind:32} {count:5} {original / KB:8.1f}K {today / KB:8.1f}K {new / KB:8.1f}K "
              f"{today / new:5.2f}x {original / new:7.2f}x {old / KB:8.1f}K")
    print("  (factor: today / new app. file/new: how much room 1 MB of files now saves. 'old app': no packed copy sent.)")


def outside_table():
    """Files the dictionary cannot have seen: Python's own library."""
    paths = sorted(glob.glob(os.path.join(sysconfig.get_path("stdlib"), "*.py")))
    totals = collections.OrderedDict()
    for low, high, kind in ((1, 2, "under 2 KB"), (2, 8, "2-8 KB"), (8, 32, "8-32 KB")):
        entry = [0, 0, 0, 0, 0]
        for path in paths:
            if low * KB <= os.path.getsize(path) < high * KB and entry[0] < 40:
                with open(path, "rb") as handle:
                    data = handle.read()
                packed = cloudpack.pack(data)
                entry = [entry[0] + 1, entry[1] + len(data), entry[2] + stored_today(data),
                         entry[3] + len(packed), entry[4] + len(raw_deflate(data, 6)) + 1]
        if entry[0]:
            totals[kind] = entry
    if totals:
        table("Python's own library (not ours, not in the dictionary)", totals)


def main():
    pycmd_teach.configure(tempfile.mkdtemp(prefix="pack-"))
    format_checks()
    old_website_checks()
    database = os.path.join(tempfile.mkdtemp(prefix="pack-db-"), "d1.sqlite")
    server = subprocess.Popen(["node", "--no-warnings", os.path.join(ROOT, "website", "test", "serve-local.mjs")],
                              stdout=subprocess.PIPE, text=True, env=dict(os.environ, PYCMD_TEST_DB=database))
    try:
        server_checks(int(server.stdout.readline().strip()), database)
    finally:
        server.terminate()
        server.wait(timeout=30)
    outside_table()
    print(f"\n{PASSED} checks passed")
    if FAILED:
        print(f"{len(FAILED)} FAILED")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
