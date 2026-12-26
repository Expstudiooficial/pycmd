"""PyCmd's terminal: real shells in a real pseudo-terminal, and a whole Linux to run in one.

On Android the Linux is Alpine or Ubuntu, unpacked into the app's own folder and run with proot.
proot is the trick Termux and UserLAnd use: it lets programs think a folder is "/" without root.
Android only lets an app run programs that came inside its APK, so proot and its helper ship as
lib*.so files in jniLibs, and proot loads every Linux program itself instead of asking Android to
start it.

On Windows the choices are WSL (real Linux, when installed), BusyBox (200+ Linux commands in one
small .exe), PowerShell and Command Prompt, in a ConPTY through pywinpty.

The page (web/tools/terminal.html) talks to this through one call, `term`, with an `op`:
kinds, status, install, remove, open, read, write, resize, close, list.
A shell keeps running when the page closes: opening the Terminal again picks it up.
"""

from __future__ import annotations

import codecs
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import threading
import time
import urllib.request

IS_WIN = os.name == "nt"
ANDROID = sys.platform == "android" or hasattr(sys, "getandroidapilevel")
USER_AGENT = "PyCmd-terminal/1.0"
KEEP = 256 * 1024          # scrollback kept per shell, so a reopened page can show what was there
UNREAD_MAX = 2 * 1024 * 1024

_CONF: dict = {"home": None, "native": None, "workspace": None}
_SESS: dict = {}
_LOCK = threading.Lock()
_HOST = None               # Atlarilic OS only: the app's side of Forge, the phone's own engine (ForgeTerminals.kt)
_JOB: dict = {}            # the one download/unpack running now: {distro, pct, msg, error, done}

DISTROS = {
    "alpine": {"title": "Alpine Linux", "about": "Small and fast. apk add <anything>.", "size": "4 MB"},
    "ubuntu": {"title": "Ubuntu 24.04", "about": "The full apt world: apt install <anything>.", "size": "30 MB"},
}
ALPINE_ARCH = {"aarch64": "aarch64", "arm64": "aarch64", "x86_64": "x86_64", "amd64": "x86_64", "armv7l": "armv7", "armv8l": "armv7", "i686": "x86"}
UBUNTU_ARCH = {"aarch64": "arm64", "arm64": "arm64", "x86_64": "amd64", "amd64": "amd64", "armv7l": "armhf", "armv8l": "armhf"}
UBUNTU_DIR = "https://cdimage.ubuntu.com/ubuntu-base/releases/24.04/release/"
PROMPT = r"\[\e[1;32m\]\u@pycmd\[\e[0m\]:\[\e[1;34m\]\w\[\e[0m\]\$ "


# ---------------------------------------------------------------------------------------------- places

def configure(home=None, native=None, workspace=None):
    """The host may say where things are; otherwise they are worked out."""
    if home:
        _CONF["home"] = str(home)
    if native:
        _CONF["native"] = str(native)
    if workspace:
        _CONF["workspace"] = str(workspace)


def set_host(host) -> None:
    """Atlarilic OS: `host.call(op, json) -> json` opens and runs shells in Forge. No other phone ever sets it."""
    global _HOST
    _HOST = host


def _forge(op: str, body: dict) -> dict:
    try:
        return json.loads(str(_HOST.call(op, json.dumps(body))))
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": str(error) or "Forge did not answer"}


def _forge_kinds() -> dict:
    """What Forge can open now, and its terminals. "kinds" is empty when the user switched Forge off."""
    return _forge("kinds", {}) if _HOST is not None else {}


def _home() -> str:
    if _CONF["home"]:
        return _CONF["home"]
    if IS_WIN:
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
        return os.path.join(base, "PyCmd", "terminal")
    if ANDROID:
        base = os.environ.get("HOME") or ""
        if not base or not os.access(base, os.W_OK):
            try:   # the app's own files folder, from Android itself
                from java import jclass

                base = str(jclass("com.chaquo.python.Python").getPlatform().getApplication().getFilesDir().getAbsolutePath())
            except Exception:  # noqa: BLE001
                base = base or os.path.expanduser("~")
        return os.path.join(base, "terminal")
    return os.path.join(os.path.expanduser("~"), ".pycmd", "terminal")


def _native() -> str:
    """Android: where the APK's lib*.so files are unpacked - the only place the app may run programs from."""
    if _CONF["native"]:
        return _CONF["native"]
    if not ANDROID:
        return ""
    try:
        from java import jclass

        app = jclass("com.chaquo.python.Python").getPlatform().getApplication()
        _CONF["native"] = str(app.getApplicationInfo().nativeLibraryDir)
    except Exception:  # noqa: BLE001
        _CONF["native"] = ""
    return _CONF["native"]


def _root(distro: str) -> str:
    return os.path.join(_home(), "linux", distro)


def _machine() -> str:
    try:
        return os.uname().machine.lower()
    except AttributeError:
        import platform

        return platform.machine().lower()


def _proot() -> str:
    native = _native()
    if native and os.path.isfile(os.path.join(native, "libproot.so")):
        return os.path.join(native, "libproot.so")
    return shutil.which("proot") or ""


def installed(distro: str) -> bool:
    return os.path.isfile(os.path.join(_root(distro), ".pycmd-ready"))


def _check_file(distro: str) -> str:
    return os.path.join(_root(distro), ".pycmd-check")


def start_problem(distro: str) -> str:
    """What went wrong the last time this Linux was test-started ("" = it started)."""
    try:
        with open(_check_file(distro), encoding="utf-8") as handle:
            return handle.read().strip()
    except OSError:
        return ""


def check(distro: str) -> str:
    """Starts the Linux once and runs echo: "" when it works, else what it said."""
    try:
        out = run("echo pycmd-linux-ok", 40, "linux:" + distro)
    except Exception as error:  # noqa: BLE001
        out = {"ok": False, "error": str(error)}
    text = "" if "pycmd-linux-ok" in str(out.get("output", "")) else (
        (out.get("error") or "") + " " + str(out.get("output", ""))).strip()[-600:] or "it gave no answer"
    try:
        with open(_check_file(distro), "w", encoding="utf-8") as handle:
            handle.write(text)
    except OSError:
        pass
    return text


# ---------------------------------------------------------------------------------------------- what can be opened

def _wsl() -> str:
    path = shutil.which("wsl.exe") or os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "wsl.exe")
    return path if os.path.isfile(path) else ""


def _wsl_distros() -> list:
    exe = _wsl()
    if not exe:
        return []
    try:
        raw = subprocess.run([exe, "-l", "-q"], capture_output=True, timeout=8, creationflags=0x08000000).stdout
        text = raw.decode("utf-16-le", "ignore") if b"\x00" in raw else raw.decode("utf-8", "ignore")
        return [line.strip().strip("\x00") for line in text.splitlines() if line.strip().strip("\x00")]
    except Exception:  # noqa: BLE001
        return []


def _busybox() -> str:
    """BusyBox for Windows: the copy inside the PyCmd build, else one downloaded into the terminal folder."""
    here = os.path.dirname(os.path.abspath(__file__))
    for path in (os.path.join(getattr(sys, "_MEIPASS", "") or "-", "busybox", "busybox.exe"),
                 os.path.join(here, "..", "..", "..", "..", "windows", "build", "busybox.exe"),
                 os.path.join(_home(), "busybox.exe")):
        if os.path.isfile(path):
            return os.path.abspath(path)
    return ""


def kinds() -> list:
    """Every kind of shell this device can open now, best first."""
    out = []
    if IS_WIN:
        names = _wsl_distros()
        out.append({"id": "wsl", "title": "Linux (WSL)" + (f" - {names[0]}" if names else ""), "ready": bool(names),
                    "note": "" if names else ("WSL is on but has no Linux yet - install Ubuntu." if _wsl() else "Install WSL for a real Linux (needs admin and a restart).")})
        out.append({"id": "busybox", "title": "BusyBox - Linux commands", "ready": bool(_busybox()),
                    "note": "" if _busybox() else "One 700 KB download: ls, grep, sed, awk, vi, wget, tar and 200 more."})
        out.append({"id": "powershell", "title": "PowerShell", "ready": True, "note": ""})
        out.append({"id": "cmd", "title": "Command Prompt", "ready": True, "note": ""})
        return out
    can_linux = bool(_proot())
    forge = _forge_kinds().get("kinds") or []
    out += forge
    for distro, info in DISTROS.items():
        have = installed(distro)
        if forge and not have:   # Forge is that phone's Linux; one downloaded into PyCmd before stays usable
            continue
        problem = start_problem(distro) if have else ""
        out.append({"id": "linux:" + distro, "title": info["title"], "ready": can_linux and have, "installed": have,
                    "installable": can_linux, "about": info["about"], "size": info["size"], "problem": problem,
                    "note": ("Installed, but it did not start on this device: " + problem) if problem else
                            ("Installed - ready offline." if have else f"Download {info['size']} once - then it works offline.")})
    out.append({"id": "android" if ANDROID else "sh", "title": "Android shell" if ANDROID else "System shell", "ready": True, "note": ""})
    return out


# ---------------------------------------------------------------------------------------------- getting Linux

def _get(url: str, timeout: int = 30):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=timeout)


def _source(distro: str) -> dict:
    """Where the newest small Linux for this phone's processor is, and its checksum."""
    machine = _machine()
    if distro == "alpine":
        arch = ALPINE_ARCH.get(machine)
        if not arch:
            raise ValueError(f"Alpine has no build for this processor ({machine}).")
        base = f"https://dl-cdn.alpinelinux.org/alpine/latest-stable/releases/{arch}/"
        with _get(base + "latest-releases.yaml") as response:
            text = response.read().decode("utf-8", "replace")
        for block in text.split("\n-"):
            if "flavor: alpine-minirootfs" in block:
                file = re.search(r"\bfile:\s*(\S+)", block).group(1)
                sha = re.search(r"\bsha256:\s*([0-9a-f]{64})", block).group(1)
                size = re.search(r"\bsize:\s*(\d+)", block)
                return {"url": base + file, "sha256": sha, "size": int(size.group(1)) if size else 0}
        raise ValueError("Alpine's download list did not name a minirootfs.")
    if distro == "ubuntu":
        arch = UBUNTU_ARCH.get(machine)
        if not arch:
            raise ValueError(f"Ubuntu has no build for this processor ({machine}).")
        with _get(UBUNTU_DIR + "SHA256SUMS") as response:
            sums = response.read().decode("utf-8", "replace")
        best = None
        for line in sums.splitlines():
            m = re.match(r"([0-9a-f]{64})\s+\*?(ubuntu-base-24\.04(?:\.(\d+))?-base-" + arch + r"\.tar\.gz)$", line.strip())
            if m and (best is None or int(m.group(3) or 0) > best[0]):
                best = (int(m.group(3) or 0), m.group(2), m.group(1))
        if not best:
            raise ValueError("Ubuntu's download list has no base system for this processor.")
        return {"url": UBUNTU_DIR + best[1], "sha256": best[2], "size": 0}
    raise ValueError(f"no Linux called {distro}")


def _download(src: dict, dest: str, report) -> None:
    digest = hashlib.sha256()
    with _get(src["url"], timeout=60) as response, open(dest, "wb") as handle:
        total = int(response.headers.get("Content-Length") or src.get("size") or 0)
        got = 0
        while True:
            chunk = response.read(256 * 1024)
            if not chunk:
                break
            handle.write(chunk)
            digest.update(chunk)
            got += len(chunk)
            report(5 + (60 * got / total if total else 30), f"Downloading… {got / 1048576:.1f} MB" + (f" of {total / 1048576:.1f} MB" if total else ""))
    if src.get("sha256") and digest.hexdigest() != src["sha256"]:
        raise ValueError("The download did not match its checksum - try again.")


def _safe_name(name: str) -> str:
    parts = [p for p in name.replace("\\", "/").split("/") if p not in ("", ".")]
    if any(p == ".." for p in parts):
        raise ValueError(f"unsafe path in the archive: {name}")
    return "/".join(parts)


def unpack(archive: str, root: str, report=lambda pct, msg: None) -> int:
    """Unpacks a Linux root file system. Links are kept as they are (an absolute link means a path inside
    that Linux, and proot reads it that way). Hard links become copies: Android does not allow them."""
    os.makedirs(root, exist_ok=True)
    count = 0
    links = []
    with tarfile.open(archive, "r:*") as tar:
        members = tar.getmembers()
        total = max(1, len(members))
        for i, m in enumerate(members):
            name = _safe_name(m.name)
            if not name:
                continue
            dest = os.path.join(root, *name.split("/"))
            if m.isdir():
                os.makedirs(dest, exist_ok=True)
                os.chmod(dest, (m.mode & 0o7777) | 0o700)
            elif m.issym():
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                if os.path.lexists(dest):
                    os.remove(dest)
                os.symlink(m.linkname, dest)
            elif m.islnk():
                links.append((m, dest))
                continue
            elif m.isfile():
                os.makedirs(os.path.dirname(dest), exist_ok=True)
                if os.path.lexists(dest):
                    os.remove(dest)
                with tar.extractfile(m) as source, open(dest, "wb") as out:
                    shutil.copyfileobj(source, out, 1024 * 1024)
                os.chmod(dest, (m.mode & 0o777) | 0o600)
            else:
                continue   # device files and pipes: proot gives the real /dev
            count += 1
            if i % 200 == 0:
                report(65 + 30 * i / total, f"Unpacking… {i} of {total} files")
    for m, dest in links:
        source = os.path.join(root, *_safe_name(m.linkname).split("/"))
        try:
            if os.path.lexists(dest):
                os.remove(dest)
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            try:
                os.link(source, dest)
            except OSError:
                shutil.copy2(source, dest, follow_symlinks=False)
            count += 1
        except OSError:
            pass
    return count


def _write(root: str, rel: str, text: str, mode: int = 0o644) -> None:
    path = os.path.join(root, *rel.split("/"))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.islink(path):
        os.remove(path)
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)
    os.chmod(path, mode)


def _settle(distro: str, root: str) -> None:
    """What a Linux needs to work inside an app: DNS, a hosts file, a prompt, and apt that does not drop to a user that cannot exist here."""
    _write(root, "etc/resolv.conf", "nameserver 8.8.8.8\nnameserver 1.1.1.1\n")
    _write(root, "etc/hosts", "127.0.0.1 localhost\n::1 localhost ip6-localhost ip6-loopback\n")
    _write(root, "etc/profile.d/pycmd.sh",
           f"export PS1='{PROMPT}'\nexport PYCMD=1\nalias ll='ls -la'\ncd \"$HOME\" 2>/dev/null\n")
    if distro == "ubuntu":
        _write(root, "etc/apt/apt.conf.d/01pycmd", 'APT::Sandbox::User "root";\nDpkg::Use-Pty "0";\n')
        bashrc = os.path.join(root, "root", ".bashrc")
        if os.path.isfile(bashrc):
            with open(bashrc, encoding="utf-8") as handle:
                text = handle.read()
            text = "\n".join("# " + line if "lesspipe)" in line else line for line in text.split("\n"))   # not in ubuntu-base
            with open(bashrc, "w", encoding="utf-8") as handle:
                handle.write(text + f"\nexport PS1='{PROMPT}'\n")
    for rel in ("tmp", "root", "root/PyCmd", "dev/shm"):
        os.makedirs(os.path.join(root, *rel.split("/")), exist_ok=True)
    os.chmod(os.path.join(root, "tmp"), 0o1777)
    # Android gives the app groups (inet, ...) that Linux has no names for; name them so `id` and apt do not complain.
    try:
        groups = sorted(set(os.getgroups()) | {os.getgid()})
        path = os.path.join(root, "etc", "group")
        known = open(path, encoding="utf-8").read() if os.path.isfile(path) else ""
        have = {line.split(":")[2] for line in known.splitlines() if line.count(":") >= 2}
        extra = "".join(f"aid_{g}:x:{g}:root\n" for g in groups if str(g) not in have)
        if extra:
            with open(path, "a", encoding="utf-8") as handle:
                handle.write(extra)
    except Exception:  # noqa: BLE001
        pass
    _fake_proc(root)
    with open(os.path.join(root, ".pycmd-ready"), "w", encoding="utf-8") as handle:
        handle.write(json.dumps({"distro": distro, "at": int(time.time())}))


FAKE_PROC = {
    "loadavg": "0.12 0.07 0.02 2/165 765\n",
    "stat": "cpu  1957 0 2877 93280 262 342 254 87 0 0\ncpu0 31 0 226 12027 82 10 4 9 0 0\nintr 0\nctxt 0\nbtime 0\nprocesses 0\nprocs_running 1\nprocs_blocked 0\n",
    "uptime": "124.08 932.80\n",
    "version": "Linux version 6.1.0-pycmd (proot) #1 SMP PREEMPT\n",
    "vmstat": "nr_free_pages 136341\n",
}


def _fake_proc(root: str) -> None:
    folder = os.path.join(root, ".proc")
    os.makedirs(folder, exist_ok=True)
    for name, text in FAKE_PROC.items():
        with open(os.path.join(folder, name), "w", encoding="utf-8") as handle:
            handle.write(text)


def _install(distro: str, archive: str | None) -> None:
    def report(pct, msg):
        _JOB.update(pct=round(min(99.0, pct), 1), msg=msg)

    root = _root(distro)
    tmp = os.path.join(_home(), "download.part")
    try:
        os.makedirs(_home(), exist_ok=True)
        if os.path.isdir(root):
            remove(distro)
        if archive is None:
            report(2, "Finding the newest version…")
            src = _source(distro)
            _download(src, tmp, report)
            archive = tmp
        report(65, "Unpacking…")
        unpack(archive, root, report)
        report(97, "Setting up…")
        _settle(distro, root)
        report(98, "Starting it once to check…")
        problem = check(distro)
        if problem:
            _JOB.update(pct=100, done=True, installed=True,
                        error="Linux is downloaded, but it did not start on this device. What it said: " + problem)
        else:
            _JOB.update(pct=100, msg="Ready", done=True)
    except Exception as error:  # noqa: BLE001
        _JOB.update(error=str(error) or error.__class__.__name__, done=True)
        if not installed(distro):
            shutil.rmtree(root, ignore_errors=True)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def install(distro: str, archive: str | None = None, wait: bool = False) -> dict:
    if distro not in DISTROS:
        return {"ok": False, "error": f"no Linux called {distro}"}
    if not _proot():
        return {"ok": False, "error": "This device cannot run Linux here (proot is missing)."}
    if _JOB and not _JOB.get("done"):
        return {"ok": False, "error": "A download is already running."}
    _JOB.clear()
    _JOB.update(distro=distro, pct=0, msg="Starting…", done=False)
    worker = threading.Thread(target=_install, args=(distro, archive), daemon=True)
    worker.start()
    if wait:
        worker.join()
    return {"ok": True, "job": dict(_JOB)}


def _rm_error(func, path, _exc):
    try:
        os.chmod(os.path.dirname(path), 0o700)
        os.chmod(path, 0o700)
        func(path)
    except OSError:
        pass


def remove(distro: str) -> dict:
    root = _root(distro)
    for sid, s in list(_SESS.items()):
        if s.kind == "linux:" + distro:
            close(sid)
    if os.path.isdir(root):
        shutil.rmtree(root, onerror=_rm_error)
    return {"ok": not os.path.exists(root)}


def _windows_busybox() -> dict:
    """BusyBox for Windows (frippery.org): one .exe with ls, grep, sed, awk, vi, wget, tar and 200 more."""
    import platform

    name = "busybox64a.exe" if "arm" in platform.machine().lower() else "busybox64.exe"
    os.makedirs(_home(), exist_ok=True)
    dest, tmp = os.path.join(_home(), "busybox.exe"), os.path.join(_home(), "busybox.part")
    _JOB.clear()
    _JOB.update(distro="busybox", pct=5, msg="Downloading BusyBox…", done=False)
    try:
        try:
            _download({"url": "https://frippery.org/files/busybox/" + name}, tmp, lambda p, m: _JOB.update(pct=min(95, p * 1.4), msg=m))
        except Exception as error:  # noqa: BLE001
            raise ValueError(f"frippery.org (BusyBox's home) did not send it ({error}). Try again later - "
                             "PowerShell, Command Prompt and WSL work meanwhile.") from None
        with open(tmp, "rb") as handle:
            if handle.read(2) != b"MZ" or os.path.getsize(tmp) < 200_000:
                raise ValueError("The BusyBox download was not a Windows program.")
        os.replace(tmp, dest)
        _JOB.update(pct=100, msg="Ready", done=True)
        return {"ok": True}
    except Exception as error:  # noqa: BLE001
        _JOB.update(error=str(error), done=True)
        if os.path.exists(tmp):
            os.remove(tmp)
        return {"ok": False, "error": str(error)}


def install_wsl() -> dict:
    """Asks Windows (with its admin prompt) to install WSL and Ubuntu. Windows says when to restart."""
    if not IS_WIN:
        return {"ok": False, "error": "WSL is a Windows feature."}
    cmd = "Start-Process wsl.exe -ArgumentList '--install','-d','Ubuntu' -Verb RunAs"
    try:
        subprocess.Popen(["powershell.exe", "-NoProfile", "-WindowStyle", "Hidden", "-Command", cmd], creationflags=0x08000000)
        return {"ok": True}
    except OSError as error:
        return {"ok": False, "error": str(error)}


# ---------------------------------------------------------------------------------------------- the command to run

def _linux_argv(distro: str, inner: list, workspace: str, tty: bool = True) -> tuple:
    root = _root(distro)
    proot = _proot()
    native = _native()
    termux = bool(native) and proot.startswith(native)
    argv = [proot]
    if termux:   # Termux's proot (the one in the APK) has these; a desktop proot may not
        argv += ["--kill-on-exit", "--link2symlink"]
    argv += ["-0", "-r", root, "-b", "/dev", "-b", "/proc", "-b", "/sys", "-b", "/proc/self/fd:/dev/fd",
             "-b", os.path.join(root, "tmp") + ":/dev/shm"]
    if tty:
        argv += ["-b", "/proc/self/fd/0:/dev/stdin", "-b", "/proc/self/fd/1:/dev/stdout", "-b", "/proc/self/fd/2:/dev/stderr"]
    for name in FAKE_PROC:
        real = "/proc/" + name
        try:
            with open(real, "rb") as handle:
                handle.read(1)
        except OSError:
            argv += ["-b", os.path.join(root, ".proc", name) + ":" + real]
    if workspace and os.path.isdir(workspace):
        argv += ["-b", workspace + ":/root/PyCmd"]
    if ANDROID and os.access("/sdcard", os.R_OK):
        argv += ["-b", "/sdcard"]
    argv += ["-w", "/root", "/usr/bin/env", "-i", "HOME=/root", "USER=root", "LOGNAME=root",
             "TERM=xterm-256color", "COLORTERM=truecolor", "LANG=C.UTF-8", "TMPDIR=/tmp",
             "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"] + inner
    env = {k: v for k, v in os.environ.items() if k in ("PATH", "ANDROID_ROOT", "ANDROID_DATA", "SYSTEMROOT")}
    tmp = os.path.join(_home(), "proot-tmp")
    os.makedirs(tmp, exist_ok=True)
    env["PROOT_TMP_DIR"] = tmp
    if termux:
        env["LD_LIBRARY_PATH"] = native
        env["PROOT_LOADER"] = os.path.join(native, "libproot-loader.so")
        if os.path.isfile(os.path.join(native, "libproot-loader32.so")):
            env["PROOT_LOADER_32"] = os.path.join(native, "libproot-loader32.so")
    return argv, env


def _shell_inner(distro: str) -> list:
    if distro == "ubuntu":
        return ["/usr/bin/setsid", "-c", "/bin/bash", "-l"]
    return ["/bin/busybox", "setsid", "-c", "/bin/sh", "-l"]


def _command(kind: str, workspace: str) -> tuple:
    """(argv, env, cwd) for a kind of shell."""
    ws = workspace if workspace and os.path.isdir(workspace) else _home()
    if kind.startswith("linux:"):
        distro = kind.split(":", 1)[1]
        if not installed(distro):
            raise ValueError(f"{DISTROS.get(distro, {}).get('title', distro)} is not installed yet.")
        argv, env = _linux_argv(distro, _shell_inner(distro), workspace)
        return argv, env, _home()
    env = dict(os.environ)
    env.update(TERM="xterm-256color", COLORTERM="truecolor")
    if IS_WIN:
        if kind == "wsl":
            return [_wsl() or "wsl.exe", "--cd", "~"], env, ws
        if kind == "busybox":
            if not _busybox():
                raise ValueError("BusyBox is not downloaded yet.")
            env["HOME"] = ws
            env["PS1"] = PROMPT.replace("pycmd", "pycmd-bb")
            return [_busybox(), "sh", "-l"], env, ws
        if kind == "powershell":
            return ["powershell.exe", "-NoLogo"], env, ws
        return [os.path.join(os.environ.get("SystemRoot", r"C:\Windows"), "System32", "cmd.exe")], env, ws
    if kind == "android":
        sh = "/system/bin/sh"
        env.update(HOME=ws, PS1="$ ")
        setsid = "/system/bin/setsid"
        if os.path.exists(setsid) and _setsid_has_c(setsid):
            return [setsid, "-c", sh, "-l"], env, ws
        return [sh, "-i"], env, ws
    shell = os.environ.get("SHELL") or "/bin/sh"
    setsid = shutil.which("setsid")
    return ([setsid, "-c", shell, "-l"] if setsid else [shell, "-i"]), env, ws


def _setsid_has_c(path: str) -> bool:
    try:
        out = subprocess.run([path, "--help"], capture_output=True, timeout=3)
        return b"-c" in (out.stdout + out.stderr)
    except Exception:  # noqa: BLE001
        return False


# ---------------------------------------------------------------------------------------------- shells

_LOCK_STD = threading.Lock()


def _std_handles(values):
    """Windows: sets this process's stdin/stdout/stderr handles (None clears them) and returns the old ones."""
    try:
        import ctypes

        k32 = ctypes.windll.kernel32
        k32.GetStdHandle.restype = ctypes.c_void_p
        k32.SetStdHandle.argtypes = (ctypes.c_uint32, ctypes.c_void_p)
        ids = (0xFFFFFFF6, 0xFFFFFFF5, 0xFFFFFFF4)          # STD_INPUT, STD_OUTPUT, STD_ERROR
        old = [k32.GetStdHandle(i) for i in ids]
        for i, value in zip(ids, values or (None, None, None)):
            k32.SetStdHandle(i, value)
        return old
    except Exception:  # noqa: BLE001
        return values


def _ctrl_c_works():
    """A program started with Ctrl+C ignored passes that on to every shell it starts, and then Ctrl+C
    stops nothing. If this process ignores it, it stops ignoring it (nothing here relies on that)."""
    try:
        import signal

        if signal.getsignal(signal.SIGINT) == signal.SIG_IGN:
            try:
                signal.signal(signal.SIGINT, signal.SIG_DFL)
            except ValueError:   # not the main thread: the C library does not mind
                import ctypes

                ctypes.CDLL(None).signal(int(signal.SIGINT), 0)
    except Exception:  # noqa: BLE001
        pass


def _open_pty() -> tuple:
    """(our end, the shell's end) of a new pseudo-terminal. Android's Python has no os.openpty, only its parts."""
    if hasattr(os, "openpty"):
        return os.openpty()
    flags = os.O_RDWR | getattr(os, "O_NOCTTY", 0) | getattr(os, "O_CLOEXEC", 0)
    if hasattr(os, "posix_openpt"):
        master = os.posix_openpt(flags)
    else:
        master = os.open("/dev/ptmx", flags)
    try:
        os.set_inheritable(master, False)
        if hasattr(os, "ptsname"):
            os.grantpt(master)
            os.unlockpt(master)
            name = os.ptsname(master)
        else:                      # older Pythons: ask the kernel (TIOCSPTLCK, TIOCGPTN)
            import fcntl
            import struct

            fcntl.ioctl(master, 0x40045431, struct.pack("i", 0))
            name = "/dev/pts/%d" % struct.unpack("I", fcntl.ioctl(master, 0x80045430, struct.pack("I", 0)))
        return master, os.open(name, flags)
    except BaseException:
        os.close(master)
        raise


class Session:
    """One shell in one pseudo-terminal. A thread reads it into a buffer the page drains."""

    def __init__(self, sid: str, kind: str, title: str, cols: int, rows: int, workspace: str):
        self.id, self.kind, self.title = sid, kind, title
        self.cols, self.rows = cols, rows
        self.unread: list = []
        self.unread_size = 0
        self.history = ""
        self.done = False
        self.code = None
        self.cond = threading.Condition()
        self.started = time.time()
        argv, env, cwd = _command(kind, workspace)
        if IS_WIN:
            self._start_windows(argv, env, cwd)
        else:
            self._start_posix(argv, env, cwd)

    # -- POSIX: a pty pair; the shell gets the far end as its terminal
    def _start_posix(self, argv, env, cwd):
        _ctrl_c_works()
        master, slave = _open_pty()
        self._winsize(slave)
        try:
            self.proc = subprocess.Popen(argv, stdin=slave, stdout=slave, stderr=slave, env=env, cwd=cwd,
                                         start_new_session=True, close_fds=True)
        finally:
            os.close(slave)
        self.fd = master
        threading.Thread(target=self._pump_posix, daemon=True).start()

    def _winsize(self, fd):
        try:
            import fcntl
            import struct
            import termios

            fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", self.rows, self.cols, 0, 0))
        except Exception:  # noqa: BLE001
            pass

    def _pump_posix(self):
        decoder = codecs.getincrementaldecoder("utf-8")("replace")
        while True:
            try:
                data = os.read(self.fd, 65536)
            except OSError:
                data = b""
            if not data:
                break
            self._push(decoder.decode(data))
        self._push(decoder.decode(b"", final=True))
        code = self.proc.wait()
        try:
            os.close(self.fd)
        except OSError:
            pass
        self._finish(code)

    # -- Windows: ConPTY through pywinpty
    def _start_windows(self, argv, env, cwd):
        try:
            from winpty import PtyProcess
        except ImportError:
            raise ValueError("The terminal needs pywinpty, which this copy of PyCmd does not have.") from None
        # A shell takes this process's standard handles over the pseudo-console when there are any (PyCmd
        # started with its output redirected): it then reads an empty input and quits at once. So for the
        # moment of starting it, there are none.
        with _LOCK_STD:
            saved = _std_handles(None)
            try:
                self.proc = PtyProcess.spawn(subprocess.list2cmdline(argv), cwd=cwd, env=env, dimensions=(self.rows, self.cols))
            finally:
                _std_handles(saved)
        threading.Thread(target=self._pump_windows, daemon=True).start()

    def _pump_windows(self):
        while True:
            try:
                data = self.proc.read(65536)
            except EOFError:
                break
            except Exception:  # noqa: BLE001
                break
            if data:
                self._push(data)
            elif not self.proc.isalive():
                break
        code = None
        try:
            code = self.proc.exitstatus
        except Exception:  # noqa: BLE001
            pass
        self._finish(code)

    # -- shared
    def _push(self, text: str):
        if not text:
            return
        with self.cond:
            self.unread.append(text)
            self.unread_size += len(text)
            while self.unread_size > UNREAD_MAX and len(self.unread) > 1:
                self.unread_size -= len(self.unread.pop(0))
            self.history = (self.history + text)[-KEEP:]
            self.cond.notify_all()

    def _finish(self, code):
        with self.cond:
            self.done, self.code = True, code
            self.cond.notify_all()

    def read(self, wait: float = 0.0) -> dict:
        with self.cond:
            if not self.unread and not self.done and wait > 0:
                self.cond.wait(wait)
            data = "".join(self.unread)
            self.unread, self.unread_size = [], 0
            return {"ok": True, "data": data, "done": self.done, "code": self.code}

    def write(self, text: str):
        if self.done:
            return
        if IS_WIN:
            self.proc.write(text)
        else:
            data = text.encode("utf-8")
            while data:
                n = os.write(self.fd, data)
                data = data[n:]

    def resize(self, cols: int, rows: int):
        self.cols, self.rows = max(10, min(500, cols)), max(4, min(300, rows))
        if self.done:
            return
        if IS_WIN:
            try:
                self.proc.setwinsize(self.rows, self.cols)
            except Exception:  # noqa: BLE001
                pass
        else:
            self._winsize(self.fd)

    def kill(self):
        if self.done:
            return
        try:
            if IS_WIN:
                self.proc.terminate(force=True)
            else:
                import signal

                try:
                    os.killpg(self.proc.pid, signal.SIGHUP)
                except OSError:
                    pass
                try:
                    self.proc.wait(timeout=1.5)
                except subprocess.TimeoutExpired:
                    os.killpg(self.proc.pid, signal.SIGKILL)
        except Exception:  # noqa: BLE001
            pass

    def info(self) -> dict:
        return {"id": self.id, "kind": self.kind, "title": self.title, "done": self.done, "code": self.code}


def open_shell(kind: str, cols: int = 80, rows: int = 24, workspace: str = "") -> dict:
    titles = {k["id"]: k["title"] for k in kinds()}
    if kind not in titles:
        return {"ok": False, "error": f"no shell called {kind} here"}
    with _LOCK:
        n = 1
        while f"t{n}" in _SESS:
            n += 1
        sid = f"t{n}"
        try:
            _SESS[sid] = Session(sid, kind, titles[kind].split(" - ")[0], int(cols or 80), int(rows or 24), workspace or _CONF.get("workspace") or "")
        except Exception as error:  # noqa: BLE001
            return {"ok": False, "error": str(error) or error.__class__.__name__}
    return {"ok": True, "session": _SESS[sid].info()}


def close(sid: str) -> dict:
    s = _SESS.pop(sid, None)
    if s:
        s.kill()
    return {"ok": True}


def run(command: str, timeout: float = 60, kind: str = "", workspace: str = "") -> dict:
    """One command, start to finish, output returned - what the AI agent uses."""
    workspace = workspace or _CONF.get("workspace") or ""
    if not kind:
        ready = [k["id"] for k in kinds() if k["ready"]]
        if "forge" in ready:
            return _forge("run", {"command": command, "timeout": int(max(1, min(600, float(timeout))))})
        kind = next((k for k in ready if k.startswith("linux:") or k in ("wsl", "busybox")), ready[0] if ready else "")
    if kind.startswith("linux:"):
        argv, env = _linux_argv(kind.split(":", 1)[1], ["/bin/sh", "-lc", command], workspace, tty=False)
        cwd = _home()
    elif IS_WIN and kind == "wsl":
        argv, env, cwd = [_wsl(), "--cd", "~", "-e", "sh", "-lc", command], None, None
    elif IS_WIN and kind == "busybox":
        argv, env, cwd = [_busybox(), "sh", "-c", command], None, workspace or None
    elif IS_WIN:
        argv, env, cwd = ["powershell.exe", "-NoProfile", "-Command", command], None, workspace or None
    else:
        argv, env, cwd = ["/system/bin/sh" if ANDROID else "/bin/sh", "-c", command], None, workspace or None
    try:
        out = subprocess.run(argv, input=b"", capture_output=True, timeout=max(1, min(600, float(timeout))), env=env, cwd=cwd,
                             creationflags=0x08000000 if IS_WIN else 0)
        text = (out.stdout + out.stderr).decode("utf-8", "replace")
        return {"ok": True, "kind": kind, "code": out.returncode, "output": text[-20000:], "cut": len(text) > 20000}
    except subprocess.TimeoutExpired as error:
        text = ((error.stdout or b"") + (error.stderr or b"")).decode("utf-8", "replace")
        return {"ok": False, "kind": kind, "error": f"still running after {timeout} s - stopped", "output": text[-20000:]}
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "kind": kind, "error": str(error)}


def status() -> dict:
    for sid in [sid for sid, s in _SESS.items() if s.done]:   # a shell that ended is not brought back
        _SESS.pop(sid, None)
    return {"ok": True, "kinds": kinds(), "job": dict(_JOB) if _JOB else None,
            "sessions": [s.info() for s in _SESS.values()] + (_forge_kinds().get("sessions") or []), "platform": "Windows" if IS_WIN else ("Android" if ANDROID else sys.platform)}


# ---------------------------------------------------------------------------------------------- the page's one call

def api(op: str, body: dict, platform: str = "", workspace: str = "") -> dict:
    if workspace:
        _CONF["workspace"] = str(workspace)
    if op in ("kinds", "status"):
        return status()
    if op == "install":
        if body.get("distro") == "busybox" and IS_WIN:
            threading.Thread(target=_windows_busybox, daemon=True).start()
            return {"ok": True}
        if body.get("distro") == "wsl":
            return install_wsl()
        return install(str(body.get("distro") or "alpine"))
    if op == "remove":
        return remove(str(body.get("distro") or ""))
    if _HOST is not None and (str(body.get("kind") or "").startswith("forge") if op == "open" else str(body.get("id") or "").startswith("f")):
        return _forge(op, body)
    if op == "open":
        return open_shell(str(body.get("kind") or ""), body.get("cols") or 80, body.get("rows") or 24, workspace)
    if op == "list":
        return {"ok": True, "sessions": [s.info() for s in _SESS.values()]}
    if op == "dismiss":   # the page read the finished download's message
        if _JOB.get("done"):
            _JOB.clear()
        return {"ok": True}
    if op == "check":
        distro = str(body.get("distro") or "alpine")
        return {"ok": True, "problem": check(distro) if installed(distro) else "not installed"}
    s = _SESS.get(str(body.get("id") or ""))
    if s is None:
        return {"ok": False, "error": "That terminal is closed.", "gone": True}
    if op == "read":
        # The phone's bridge is synchronous - waiting there would freeze the page - so only the PC waits for output.
        wait = 0.0 if platform == "Android" else max(0.0, min(2.0, float(body.get("wait") or 0)))
        return s.read(wait)
    if op == "attach":
        return {"ok": True, "session": s.info(), "history": s.history}
    if op == "write":
        s.write(str(body.get("data") or ""))
        return {"ok": True}
    if op == "resize":
        s.resize(int(body.get("cols") or 80), int(body.get("rows") or 24))
        return {"ok": True}
    if op == "close":
        return close(s.id)
    if op == "signal":
        s.write("\x03")
        return {"ok": True}
    return {"ok": False, "error": f"no terminal call '{op}'"}
