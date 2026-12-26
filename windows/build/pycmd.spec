# PyInstaller recipe for PyCmd.exe
#
# One file, no console window, everything the app needs inside it: the shared
# engine, the web assets, the bundled plugins, the guides and the UI.
#
# Run it from the repository root on Windows:
#
#     pip install -r windows/build/requirements.txt
#     pyinstaller windows/build/pycmd.spec --noconfirm
#
# What comes out is dist\PyCmd.exe and nothing else - no folder of DLLs to
# keep beside it, no installer, no registry. That is deliberate: the phone
# build is one APK you can hand somebody, and this should be one exe.
#
# It is not signed here. Signing needs a certificate, which is not something a
# repository can hold, so a downloaded PyCmd.exe will show Windows SmartScreen
# the first time until enough people have run it. FORKING.md says how to sign
# your own build if you have a certificate.

import os
import sys

block_cipher = None

ROOT = os.path.abspath(os.getcwd())
ENGINE = os.path.join(ROOT, "app", "src", "main", "python")
ASSETS = os.path.join(ROOT, "app", "src", "main", "assets")
WINDOWS = os.path.join(ROOT, "windows")

# Shipped as data rather than imported, because the plugin runtime finds them
# on disk by path - it is the same code the phone runs, and it expects files.
datas = [
    (ENGINE, "engine"),
    (os.path.join(ASSETS, "web"), "assets/web"),
    (os.path.join(ASSETS, "plugins"), "assets/plugins"),
    (os.path.join(ASSETS, "docs"), "assets/docs"),
    (os.path.join(ASSETS, "examples"), "assets/examples"),
    (os.path.join(WINDOWS, "ui"), "ui"),
    (os.path.join(WINDOWS, "docs"), "windows/docs"),
    # 7.0: PyCmd 2's fast engine - pcmd.jar and the small Java runtime that
    # runs it, made by the CI from lang/ (see windows.yml).
    (os.path.join(ROOT, "pcmd-engine"), "pcmd-engine"),
    # 11.0.1: BusyBox for Windows (busybox-w32, GPL-2.0, source at github.com/rmyorston/busybox-w32):
    # the Terminal's "Linux commands" shell, fetched by the CI (windows.yml) so it works offline at once.
    (os.path.join(WINDOWS, "build", "busybox.exe"), "busybox"),
]
datas = [(source, target) for source, target in datas if os.path.exists(source)]

# The engine imports these lazily or by name, so PyInstaller's scanner does
# not always see them. Missing one shows up as a screen that is empty on a
# built exe and fine from a checkout, which is a miserable bug to chase.
hiddenimports = [
    "pycmd_cloud", "pycmd_cloudflare", "pycmd_doctor", "pycmd_download",
    "pycmd_music", "pycmd_packages", "pycmd_pages", "pycmd_plugins",
    "pycmd_preview", "pycmd_runtime", "pycmd_servers", "pycmd_shell",
    "pycmd_tools", "pycmd_tunnel", "pycmd_term", "pycmd_export", "winpty",
    "pycmd_langs", "pycmd_langs.registry",
    "pycmd_langs.c_interp", "pycmd_langs.c_lexer", "pycmd_langs.c_parser",
    "pycmd_langs.c_stdlib", "pycmd_langs.clike_lexer",
    "pycmd_langs.go_interp", "pycmd_langs.go_parser", "pycmd_langs.go_stdlib",
    "pycmd_langs.go_values",
    "pycmd_langs.rust_interp", "pycmd_langs.rust_parser",
    "pycmd_langs.rust_stdlib", "pycmd_langs.rust_values",
    "pycmd_langs.pcmd", "pycmd_langs.pcmd_engine", "pycmd_creator", "pycmd_creator_blocks", "pycmd_agent", "pycmd_providers", "pycmd_optimize", "pycmd_steps", "pycmd_find", "pycmd_data", "pycmd_check", "pycmd_explain", "pycmd_tests", "pycmd_history", "pycmd_control", "pycmd_studio_catalog", "pycmd_ai_guides",
    "pycmd_win.tidy",
    # PyCmd Learn: the engine loads its course modules by name, and the
    # Windows-only courses are loaded the same way from pycmd_win.courses.
    "pycmd_teach",
    "pycmd_teach.courses_core", "pycmd_teach.courses_systems",
    "pycmd_teach.courses_script", "pycmd_teach.courses_markup",
    "pycmd_teach.extra_core", "pycmd_teach.extra_systems",
    "pycmd_teach.extra_script", "pycmd_teach.extra_markup",
    # 4.5: practice rounds and accounts. Imported inside functions and behind
    # try/except ImportError, so a build without them would not fail - it
    # would quietly ship 14,700 lessons instead of 90,000 and no sign-in.
    "pycmd_teach.practice", "pycmd_teach.practice_docs", "pycmd_teach.cloud", "pycmd_teach.cloudpack", "pycmd_teach.pack_dict",
    "pycmd_win.courses.practice_more", "pycmd_mcp", "pycmd_win.mcp",
    "pycmd_win.courses", "pycmd_win.courses.functional", "pycmd_win.courses.dotnet",
    "pycmd_win.courses.beam", "pycmd_win.courses.jvm", "pycmd_win.courses.data",
    "pycmd_win.courses.classic", "pycmd_win.courses.scripting",
    "pycmd_win.features", "pycmd_win.learn", "pycmd_win.fetch", "pycmd_win.portable",
    "xml.etree.ElementTree",
    # Standard library corners the engine reaches for at runtime.
    "sqlite3", "ssl", "hashlib", "zipfile", "tarfile", "email.mime.text",
    "http.server", "socketserver", "webbrowser", "ctypes.wintypes",
]

# The whole standard library, so `PyCmd.exe --python` - what Run uses when
# the machine has no Python - is the same Python a PC coder has, not just the
# corner of it the app itself imports.
from PyInstaller.utils.hooks import collect_submodules

_SKIP_STDLIB = {"tkinter", "turtle", "turtledemo", "idlelib", "test", "lib2to3",
                "ensurepip", "venv", "pydoc_data", "this", "antigravity",
                "curses", "readline", "pty", "tty", "termios", "fcntl", "grp",
                "pwd", "resource", "posix", "syslog", "crypt", "nis", "spwd"}
for _name in sorted(getattr(sys, "stdlib_module_names", ())):
    if _name.startswith("_") or _name in _SKIP_STDLIB:
        continue
    try:
        hiddenimports += collect_submodules(
            _name, filter=lambda n: ".test" not in n and ".tests" not in n)
    except Exception:  # noqa: BLE001 - a module this platform lacks
        hiddenimports.append(_name)

# 11.0.1: the Terminal's ConPTY. pywinpty is a compiled module with DLLs next to it;
# a build without them opens the Terminal tab to "needs pywinpty".
from PyInstaller.utils.hooks import collect_dynamic_libs

try:
    _binaries = collect_dynamic_libs("winpty")
except Exception:  # noqa: BLE001 - pywinpty not installed: the build still works, the Terminal says why
    _binaries = []
# ...and the programs next to them: conpty.dll starts OpenConsole.exe beside itself, and a shell
# in a build without it prints its banner and then nothing. collect_dynamic_libs takes only DLLs.
try:
    import importlib.util as _ilu

    _wp = os.path.dirname(_ilu.find_spec("winpty").origin)
    for _name in ("OpenConsole.exe", "winpty-agent.exe", "conpty.dll", "winpty.dll"):
        if os.path.isfile(os.path.join(_wp, _name)):
            _binaries.append((os.path.join(_wp, _name), "winpty"))
except Exception:  # noqa: BLE001
    pass

a = Analysis(
    [os.path.join(WINDOWS, "build", "entry.py")],
    pathex=[ROOT, WINDOWS, ENGINE],
    binaries=_binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    runtime_hooks=[],
    # Nothing here needs a GUI toolkit of its own: the window is WebView2
    # through pywebview, and dragging tkinter or PyQt in would add tens of
    # megabytes for nothing.
    excludes=["tkinter", "PyQt5", "PyQt6", "PySide2", "PySide6",
              "matplotlib", "numpy", "test", "pydoc_data"],
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

# Two builds from one analysis. PYCMD_ONEDIR=1 makes the installed one: a
# folder (PyCmd.exe + _internal), which starts faster and never unpacks into
# %TEMP%\_MEI... - so "Failed to load Python DLL" from a vanished temp folder
# cannot happen to it. Without it, the single portable PyCmd.exe.
ONEDIR = os.environ.get("PYCMD_ONEDIR") == "1"
_icon = os.path.join(WINDOWS, "build", "pycmd.ico")
_icon = _icon if os.path.exists(_icon) else None
_version = os.path.join(WINDOWS, "build", "version.txt")
_version = _version if os.path.exists(_version) else None

if ONEDIR:
    exe = EXE(
        pyz, a.scripts, [], exclude_binaries=True, name="PyCmd", debug=False,
        bootloader_ignore_signals=False, strip=False, upx=False, console=False,
        disable_windowed_traceback=False, icon=_icon, version=_version,
    )
    coll = COLLECT(exe, a.binaries, a.zipfiles, a.datas, strip=False, upx=False, name="PyCmd")
else:
    exe = EXE(
        pyz, a.scripts, a.binaries, a.zipfiles, a.datas, [], name="PyCmd", debug=False,
        bootloader_ignore_signals=False, strip=False, upx=False, runtime_tmpdir=None,
        console=False, disable_windowed_traceback=False, icon=_icon, version=_version,
    )
