"""Checks the Terminal engine (pycmd_term) and game export as .exe/.apk (pycmd_export).

    python3 tools/test_term_export.py

The APK checks verify the v2 signature here in Python; when ANDROID_HOME has build-tools, Google's own
apksigner and aapt check it too.
"""

import glob
import hashlib
import io
import json
import os
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import time
import zipfile
import zlib

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app", "src", "main", "python"))

import pycmd_creator  # noqa: E402
import pycmd_export as X  # noqa: E402
import pycmd_term as T  # noqa: E402

passed = failed = 0


def check(cond, what):
    global passed, failed
    if cond:
        passed += 1
    else:
        failed += 1
        print("FAIL", what)


TMP = tempfile.mkdtemp(prefix="pycmd-term-export-")
PAGE = '<!doctype html>\n<html><head><title>Space Dodge</title></head><body><canvas></canvas><script>var x="é✓";</script></body></html>\n'

# ------------------------------------------------------------------ .exe
data = X.exe(PAGE, "Space Dodge ✓")
player = open(os.path.join(HERE, "..", "app", "src", "main", "assets", "web", "export", "player.exe"), "rb").read()
check(player[:2] == b"MZ", "player.exe is a Windows program")
check(data.startswith(player) and data.endswith(b"PYCMDGM1"), "the exe is the player with the game after it")
check(X.exe_page(data) == (PAGE, "Space Dodge ✓"), "the page and title come back out of the exe")
pe = struct.unpack_from("<I", player, 0x3C)[0]
check(player[pe:pe + 4] == b"PE\0\0" and struct.unpack_from("<H", player, pe + 4 + 20 + 68)[0] == 2, "the player is a GUI program (no console window)")

# ------------------------------------------------------------------ .apk
keys = os.path.join(TMP, "keys")
os.makedirs(keys)
t0 = time.time()
key = X.signing_key(keys)
check(key["n"].bit_length() == 2048 and pow(pow(12345, key["e"], key["n"]), key["d"], key["n"]) == 12345, "a 2048-bit RSA key is made")
check(X.signing_key(keys)["n"] == key["n"], "the key is kept and reused")
apk = X.apk(PAGE, "Space Dodge ✓", keys)
z = zipfile.ZipFile(io.BytesIO(apk))
names = z.namelist()
check(z.testzip() is None, "the apk is a sound zip")
check(names[0] == "AndroidManifest.xml" and "classes.dex" in names and "resources.arsc" in names, "manifest, code and resources are in")
check(z.read("assets/game.html").decode() == PAGE, "the game is assets/game.html")
check(not any(n.startswith("META-INF/") for n in names), "the template's old signature is gone")
for info in z.infolist():
    if info.compress_type == 0:
        lnlen, lxlen = struct.unpack_from("<HH", apk, info.header_offset + 26)
        start = info.header_offset + 30 + lnlen + lxlen
        check(start % 4 == 0, f"{info.filename} (stored) starts on a 4-byte boundary")
check(z.getinfo("resources.arsc").compress_type == 0, "resources.arsc is stored, as Android 11+ requires")

man = z.read("AndroidManifest.xml")
pool = X._pool_read(man, 8)["strings"]
check(X.package_name("Space Dodge ✓") in pool and "com.pycmd.game.template" not in pool, "the package is the game's own")
check("Space Dodge ✓" in pool and "PyCmdGameTemplateLabel" not in pool, "the app is called after the game")
check(X.package_name("3D Racer!") == "com.pycmd.game.g3dracer" and X.package_name("") == "com.pycmd.game.game", "package names are valid Java names")
check(X.manifest(man, {}, {}) == man, "rewriting a manifest with no changes gives the same bytes")

# the v2 signature, checked from the outside in
end = apk.rfind(b"PK\x05\x06")
cd_off = struct.unpack_from("<I", apk, end + 16)[0]
check(apk[cd_off - 16:cd_off] == b"APK Sig Block 42", "an APK Signing Block sits before the central directory")
size = struct.unpack_from("<Q", apk, cd_off - 24)[0]
block_start = cd_off - size - 8
check(struct.unpack_from("<Q", apk, block_start)[0] == size, "the block's two sizes agree")
pid, = struct.unpack_from("<I", apk, block_start + 16)
check(pid == 0x7109871A, "it holds a v2 signature")
value = apk[block_start + 20:cd_off - 24]


def lp(buf, p):
    n = struct.unpack_from("<I", buf, p)[0]
    return buf[p + 4:p + 4 + n], p + 4 + n


signers, _ = lp(value, 0)
signer, _ = lp(signers, 0)
signed, p = lp(signer, 0)
sigs, p = lp(signer, p)
pub, p = lp(signer, p)
sig_entry, _ = lp(sigs, 0)
algo = struct.unpack_from("<I", sig_entry, 0)[0]
signature, _ = lp(sig_entry, 4)
check(algo == 0x0103, "RSA PKCS#1 v1.5 with SHA-256")
em = pow(int.from_bytes(signature, "big"), key["e"], key["n"]).to_bytes(256, "big")
check(em.endswith(hashlib.sha256(signed).digest()) and em.startswith(b"\x00\x01\xff"), "the signature over the signed data is right")
digests, _ = lp(signed, 0)
digest_entry, _ = lp(digests, 0)
digest, _ = lp(digest_entry, 4)
eocd = bytearray(apk[end:])
struct.pack_into("<I", eocd, 16, block_start)
check(digest == X._digest([apk[:block_start], apk[cd_off:end], bytes(eocd)]), "the content digest matches the file")
check(pub == X._public_key(key), "the signer's public key is this device's")

sdk = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or ""
tools = sorted(glob.glob(os.path.join(sdk, "build-tools", "*"))) if sdk else []
if tools:
    path = os.path.join(TMP, "game.apk")
    with open(path, "wb") as handle:
        handle.write(apk)
    out = subprocess.run([os.path.join(tools[-1], "apksigner"), "verify", "-v", path], capture_output=True, text=True)
    check(out.returncode == 0 and "v2 scheme (APK Signature Scheme v2): true" in out.stdout, "apksigner verifies it: " + out.stdout[-300:] + out.stderr[-300:])
    out = subprocess.run([os.path.join(tools[-1], "aapt"), "dump", "badging", path], capture_output=True, text=True)
    check("package: name='com.pycmd.game.spacedodge'" in out.stdout and "application-label:'Space Dodge ✓'" in out.stdout, "aapt reads its name and label")
    check("sdkVersion:'24'" in out.stdout and "targetSdkVersion:'35'" in out.stdout, "it runs on Android 7+ and targets 15")
else:
    print("(no ANDROID_HOME build-tools: apksigner/aapt checks skipped)")

# Creator's own call writes the files
ws = os.path.join(TMP, "ws")
os.makedirs(ws)
os.environ["HOME"] = TMP          # the signing key for this run lands in the temp folder
for kind in ("exe", "apk"):
    r = json.loads(pycmd_creator.api("game_export", json.dumps({"html": PAGE, "name": "Space Dodge", "format": kind}), ws))
    check(r.get("ok") and r.get("path") == f"creator/Space Dodge.{kind}" and os.path.isfile(os.path.join(ws, "creator", f"Space Dodge.{kind}")),
          f"Creator exports .{kind} into creator/: {r}")
r = json.loads(pycmd_creator.api("game_export", json.dumps({"html": "nope", "name": "x", "format": "apk"}), ws))
check(r.get("ok") is False, "a page that is not a page is refused")

# ------------------------------------------------------------------ the terminal
home = os.path.join(TMP, "term")
T.configure(home=home, workspace=ws)
kinds = {k["id"]: k for k in T.kinds()}
check("linux:alpine" in kinds and "linux:ubuntu" in kinds and "sh" in kinds, "the shells are listed")
check(kinds["sh"]["ready"] and not kinds["linux:alpine"]["ready"], "the system shell is ready, Linux is not installed yet")

# unpacking a root file system: links kept, hard links copied, escapes refused
buf = io.BytesIO()
with tarfile.open(fileobj=buf, mode="w:gz") as tar:
    def add(name, data=b"", kind=tarfile.REGTYPE, link="", mode=0o755):
        info = tarfile.TarInfo(name)
        info.type, info.linkname, info.mode, info.size = kind, link, mode, len(data)
        tar.addfile(info, io.BytesIO(data) if data else None)
    add("./bin", kind=tarfile.DIRTYPE)
    add("./bin/busybox", b"#!/bin/sh\necho hi\n")
    add("./bin/sh", kind=tarfile.SYMTYPE, link="/bin/busybox")
    add("./bin/ash", kind=tarfile.LNKTYPE, link="bin/busybox")
    add("./etc/hostname", b"pycmd\n", mode=0o644)
archive = os.path.join(TMP, "root.tgz")
open(archive, "wb").write(buf.getvalue())
root = os.path.join(TMP, "root")
T.unpack(archive, root)
check(os.readlink(os.path.join(root, "bin", "sh")) == "/bin/busybox", "absolute links are kept for proot to read")
check(open(os.path.join(root, "bin", "ash"), "rb").read() == b"#!/bin/sh\necho hi\n", "hard links become files")
check(os.access(os.path.join(root, "bin", "busybox"), os.X_OK), "programs stay runnable")
bad = io.BytesIO()
with tarfile.open(fileobj=bad, mode="w:gz") as tar:
    info = tarfile.TarInfo("../evil")
    info.size = 1
    tar.addfile(info, io.BytesIO(b"x"))
open(archive, "wb").write(bad.getvalue())
try:
    T.unpack(archive, os.path.join(TMP, "root2"))
    check(False, "a path out of the folder is refused")
except ValueError:
    check(not os.path.exists(os.path.join(TMP, "evil")), "a path out of the folder is refused")
T._settle("alpine", root)
check(os.path.isfile(os.path.join(root, ".pycmd-ready")) and "8.8.8.8" in open(os.path.join(root, "etc", "resolv.conf")).read(), "settling adds DNS and the ready mark")
check("PS1" in open(os.path.join(root, "etc", "profile.d", "pycmd.sh")).read(), "and the PyCmd prompt")

# a real shell in a real pty

# Android's Python has no os.openpty (seen on a real phone), and other builds lack its parts as well: each way in turn.
ALL_WAYS = {n: getattr(os, n) for n in ("openpty", "posix_openpt", "ptsname", "grantpt", "unlockpt") if hasattr(os, n)}
for way, gone in (("as on a PC", ()), ("as on Android", ("openpty",)), ("with the bare kernel", tuple(ALL_WAYS))):
    for name in gone:
        if hasattr(os, name):
            delattr(os, name)
    print("terminal", way)
    if os.name != "nt":
        r = T.api("open", {"kind": "sh", "cols": 90, "rows": 30}, "Windows", ws)
        check(r.get("ok"), f"a shell opens: {r}")
        sid = r["session"]["id"]

        def drain(seconds=2.0, until=None):
            out, end = "", time.time() + seconds
            while time.time() < end:
                out += T.api("read", {"id": sid, "wait": 0.2}, "Windows")["data"]
                if until and until in out:
                    break
            return out
        drain(1.0)
        T.api("write", {"id": sid, "data": "echo ready-$((40+2)); stty size\n"}, "Windows")
        out = drain(3, "30 90")
        check("ready-42" in out and "30 90" in out, "typing runs and the shell knows its size: " + repr(out[-120:]))
        T.api("resize", {"id": sid, "cols": 120, "rows": 40}, "Windows")
        T.api("write", {"id": sid, "data": "stty size\n"}, "Windows")
        check("40 120" in drain(3, "40 120"), "resizing reaches the shell")
        T.api("write", {"id": sid, "data": "sleep 30\n"}, "Windows")
        time.sleep(0.6)
        T.api("write", {"id": sid, "data": "\x03"}, "Windows")
        T.api("write", {"id": sid, "data": "echo back-$((1+1))\n"}, "Windows")
        check("back-2" in drain(4, "back-2"), "Ctrl+C stops a running program")
        check("back-2" in T.api("attach", {"id": sid}, "Windows")["history"], "a reopened page gets the scrollback")
        check(T.api("read", {"id": sid, "wait": 5}, "Android")["ok"], "the phone's read never waits")
        T.api("write", {"id": sid, "data": "exit\n"}, "Windows")
        deadline = time.time() + 5
        while time.time() < deadline and not T.api("read", {"id": sid}, "Windows").get("done"):
            time.sleep(0.1)
        check(T.api("read", {"id": sid}, "Windows").get("done"), "exit ends the shell")
        check(T.api("close", {"id": sid}, "Windows")["ok"] and T.api("read", {"id": sid}, "Windows").get("gone"), "a closed tab is gone")
        out = T.run("echo one-shot && pwd", 20, "sh", ws)
        check(out.get("ok") and "one-shot" in out["output"] and out["code"] == 0, f"run() runs one command: {out}")
        check(T.run("sleep 5", 1, "sh", ws).get("ok") is False, "run() stops at its timeout")
    for name, function in ALL_WAYS.items():
        setattr(os, name, function)
check(T.api("open", {"kind": "linux:alpine"}, "Windows", ws).get("ok") is False, "Linux that is not installed does not open")
check(T.api("nope", {}, "Windows").get("ok") is False, "an unknown call is refused")


# ------------------------------------------------------------------ Forge, on Atlarilic OS (its app side is ForgeTerminals.kt)
class Host:
    """Stands in for the Kotlin side: remembers what it was asked."""

    def __init__(self):
        self.on, self.asked = True, []

    def call(self, op, body):
        self.asked.append((op, json.loads(body)))
        if op == "kinds":
            return json.dumps({"ok": True, "kinds": [{"id": "forge", "title": "Forge", "ready": True}] if self.on else [],
                               "sessions": [{"id": "f1", "kind": "forge", "title": "Forge", "done": False, "code": None}]})
        return json.dumps({"ok": True, "op": op, "output": "from forge"})


before = [k["id"] for k in T.kinds()]
check(not any(k.startswith("forge") for k in before), "a phone without Forge never lists it")
check(T.api("open", {"kind": "forge"}, "Android", TMP).get("ok") is False, "and cannot open it")
host = Host()
T.set_host(host)
st = T.api("status", {}, "Android", TMP)
check(st["kinds"][0]["id"] == "forge" and st["sessions"][-1]["id"] == "f1", "Forge comes first, and its running terminals are listed")
check(not any(k["id"].startswith("linux:") for k in st["kinds"]), "no Linux is offered for download into PyCmd's folder there")
check(T.api("open", {"kind": "forge:net", "cols": 90, "rows": 30}, "Android", TMP).get("op") == "open"
      and host.asked[-1] == ("open", {"kind": "forge:net", "cols": 90, "rows": 30}), "open goes to Forge")
for op in ("read", "write", "resize", "attach", "signal", "close"):
    check(T.api(op, {"id": "f1", "data": "x"}, "Android", TMP).get("op") == op, f"{op} of a Forge terminal goes to Forge")
check(T.api("read", {"id": "t99"}, "Android", TMP).get("gone"), "PyCmd's own terminals do not")
check(T.run("ls", 30).get("output") == "from forge" and host.asked[-1] == ("run", {"command": "ls", "timeout": 30}), "the agent's command runs in Forge")
host.on = False
check([k["id"] for k in T.kinds()] == before, "switched off: exactly the shells of any other phone")
if os.name != "nt" and os.path.exists("/bin/sh"):
    check("one" in T.run("echo one", 20, "", TMP)["output"], "switched off: the command runs in PyCmd's own shell")
T.set_host(None)

shutil.rmtree(TMP, ignore_errors=True)
print(f"terminal + export: {passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
