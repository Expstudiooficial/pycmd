"""On a real Windows machine (the CI runner): the Terminal's shells in a ConPTY and an exported game .exe.

    python tools/test_win_terminal.py

Needs pywinpty (windows/build/requirements.txt). Downloads BusyBox from frippery.org once.
"""

import os
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "app", "src", "main", "python"))

import pycmd_export as X  # noqa: E402
import pycmd_term as T  # noqa: E402

passed = failed = 0


def check(cond, what):
    global passed, failed
    if cond:
        passed += 1
        print("ok  ", what)
    else:
        failed += 1
        print("FAIL", what)


if os.name != "nt":
    print("Windows only - skipped")
    sys.exit(0)

TMP = tempfile.mkdtemp(prefix="pycmd-win-term-")
T.configure(home=os.path.join(TMP, "term"), workspace=TMP)
kinds = {k["id"]: k for k in T.kinds()}
check({"wsl", "busybox", "powershell", "cmd"} <= set(kinds), "the PC's shells are listed: " + ", ".join(kinds))


def session(kind, command, expect, seconds=25):
    r = T.api("open", {"kind": kind, "cols": 100, "rows": 30}, "Windows", TMP)
    if not r.get("ok"):
        return False, r.get("error")
    sid = r["session"]["id"]
    out, end = "", time.time() + seconds
    time.sleep(1.5)
    T.api("write", {"id": sid, "data": command + "\r"}, "Windows")
    while time.time() < end and expect not in out:
        out += T.api("read", {"id": sid, "wait": 0.5}, "Windows").get("data", "")
    T.api("resize", {"id": sid, "cols": 120, "rows": 40}, "Windows")
    T.api("close", {"id": sid}, "Windows")
    return expect in out, out[-400:]


ok, out = session("cmd", "echo hello-cmd-%COMPUTERNAME:~0,0%42", "hello-cmd-42")
check(ok, "Command Prompt runs in a ConPTY: " + repr(out[-160:]))
ok, out = session("powershell", "Write-Output ('ps-' + (6*7))", "ps-42")
check(ok, "PowerShell runs: " + repr(out[-160:]))

bundled = T._busybox()
print("note", "BusyBox in the build:", bundled or "no - downloading it")
if not bundled:
    T._windows_busybox()
if not T._busybox() and "frippery.org" in str(T._JOB.get("error")):
    # the only source of BusyBox for Windows sometimes refuses cloud machines; that is the site, not PyCmd
    print("note", "frippery.org refused this runner - the BusyBox shell is not checked this time:", T._JOB.get("error"))
else:
    check(bool(T._busybox()), "BusyBox is there (in the build, or downloaded): " + str(T._JOB))
if T._busybox():
    ok, out = session("busybox", "echo bb-$((6*7)); uname -s", "bb-42")
    check(ok, "BusyBox's shell runs Linux commands: " + repr(out[-160:]))
    r = T.run("echo run-$((40+2))", 30, "busybox", TMP)
    check(r.get("ok") and "run-42" in r.get("output", ""), f"run() works with BusyBox: {r}")
r = T.run("Write-Output ('ok-' + (2+2))", 30, "powershell", TMP)
check(r.get("ok") and "ok-4" in r.get("output", ""), f"run() works with PowerShell: {r}")

# an exported game: the player finds the page at its own end and writes it out
page = "<!doctype html>\n<html><head><title>CI game</title></head><body>é✓ game</body></html>\n"
exe = os.path.join(TMP, "CI game.exe")
with open(exe, "wb") as handle:
    handle.write(X.exe(page, "CI game ✓"))
out_html = os.path.join(TMP, "out.html")
code = subprocess.run([exe, "--extract", out_html], timeout=30).returncode
check(code == 0 and open(out_html, encoding="utf-8").read() == page, f"an exported .exe gives its game back (exit {code})")
empty = os.path.join(TMP, "player.exe")
with open(empty, "wb") as handle:
    handle.write(X._asset("web/export/player.exe"))
check(os.path.getsize(empty) > 20000, "the player ships with the app")

print(f"windows terminal + export: {passed} passed, {failed} failed")
sys.exit(1 if failed else 0)
