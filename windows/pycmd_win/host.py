"""The one object the window's JavaScript talks to.

On Android this job is split between Kotlin's `PythonEngine` - which owns the
interpreter and its threads - and `MainViewModel`, which owns what is on
screen. Here they are the same object, because there is no JNI boundary to
justify two, and because the whole UI is a web page: everything crosses as
JSON either way.

The surface is deliberately one method. `call(name, payload)` looks the name up
in [HANDLERS] and returns JSON. That is the same shape the plugin bridge has
always had, it is trivially testable without a window, and it means adding a
screen is adding a function to a dict rather than threading a new method
through two layers.

Three threads matter here:

* **the interpreter thread**, where somebody's Python runs, one at a time,
  because CPython has one GIL and pretending otherwise only moves the problem;
* **the run thread**, where a compiled language's build and execution happen;
* **the UI thread**, which must never wait for either.

Anything that can block gets its own thread and reports back through [emit].
"""

from __future__ import annotations

import json
import os
import queue
import subprocess
import sys
import shutil
import threading
import time
import traceback

from . import (android, builtins, bundle, disk, eol, files, install, known,
               langs, portable, runner, setup_all, store, toolchains, updates)
VERSION = "11.2.0"
BUILD = 39

_engine_ready = False


def _import_engine():
    """Puts the shared engine on the path and imports it.

    The modules are the phone's, unchanged - that is the point of the port.
    They are imported here rather than at module scope so that importing
    `pycmd_win.host` in a test does not drag the whole engine in with it.
    """
    engine = store.engine_path()
    if engine not in sys.path:
        sys.path.insert(0, engine)
    import pycmd_doctor
    import pycmd_download
    import pycmd_music
    import pycmd_packages
    import pycmd_pages
    import pycmd_plugins
    import pycmd_preview
    import pycmd_runtime
    import pycmd_servers
    import pycmd_shell
    import pycmd_tools

    return {
        "doctor": pycmd_doctor, "download": pycmd_download, "music": pycmd_music,
        "packages": pycmd_packages, "pages": pycmd_pages, "plugins": pycmd_plugins,
        "preview": pycmd_preview, "runtime": pycmd_runtime, "servers": pycmd_servers,
        "shell": pycmd_shell, "tools": pycmd_tools,
    }


class Host:
    """Everything the window can ask for."""

    def __init__(self, emit=None):
        # Where events go. The app replaces this with something that reaches
        # the page; until then they queue, so nothing is lost during boot.
        self._pending = queue.Queue(maxsize=8192)
        self._emit = emit
        self.engine = {}
        self.started_at = time.time()
        self._stdin = queue.Queue()
        self._stdin_cancel = threading.Event()   # Stop while a script waits in input()
        self._log = []
        self._log_lock = threading.Lock()

    # -- events ------------------------------------------------------------

    def set_emit(self, emit) -> None:
        """Points events at the page, and flushes whatever waited for it."""
        self._emit = emit
        while True:
            try:
                event = self._pending.get_nowait()
            except queue.Empty:
                break
            self._deliver(event)

    def _deliver(self, event) -> None:
        emit = self._emit
        if emit is None:
            try:
                self._pending.put_nowait(event)
            except queue.Full:
                pass
            return
        try:
            emit(event)
        except Exception:  # noqa: BLE001 - the window may be closing
            pass

    def emit(self, kind: str, **detail) -> None:
        self._deliver({"kind": kind, **detail})

    def drain(self) -> list:
        """Every event waiting, for a UI that polls instead of being pushed to."""
        out = []
        while len(out) < 500:
            try:
                out.append(self._pending.get_nowait())
            except queue.Empty:
                break
        return out

    # -- the sink the engine writes through --------------------------------

    def onOutput(self, stream, text, channel="console"):  # noqa: N802 - engine's name
        self.emit("output", stream=stream, text=text, channel=channel)

    def onReadLine(self, channel="console"):  # noqa: N802
        """input() from somebody's script. Blocks the interpreter thread only - for as long as the
        person takes to answer. Only Stop ends the wait (the script then stops, as with any Stop);
        it used to give up after 10 minutes and hand the script an empty line."""
        self._stdin_cancel.clear()
        self.emit("input-wanted", channel=channel)
        while True:
            if self._stdin_cancel.is_set():
                self._stdin_cancel.clear()
                return None
            try:
                return self._stdin.get(timeout=0.25)
            except queue.Empty:
                continue

    def answers(self, channel="console"):
        """What a running program reads its input() from: the console box."""
        host = self

        class _Answers:
            def wanted(self):
                host.emit("input-wanted", channel=channel)

            def get(self, timeout):
                try:
                    return host._stdin.get(timeout=timeout)
                except queue.Empty:
                    return None

        while not self._stdin.empty():      # nothing typed for an earlier one
            try:
                self._stdin.get_nowait()
            except queue.Empty:
                break
        return _Answers()

    def onFinished(self, run_id, status, millis):  # noqa: N802
        self.emit("finished", run=run_id, status=status, millis=millis)

    # -- the callbacks plugins reach the app through -----------------------

    def onPluginLog(self, level, message, detail):  # noqa: N802
        self.log(level, message, detail)

    def onToast(self, message):  # noqa: N802
        self.emit("toast", text=str(message)[:300])

    def onPluginMessage(self, plugin_id, body):  # noqa: N802
        self.emit("plugin-message", plugin=plugin_id, body=body)

    def onPluginAction(self, plugin_id, action, detail):  # noqa: N802
        try:
            parsed = json.loads(detail) if isinstance(detail, str) else (detail or {})
        except ValueError:
            parsed = {"raw": detail}
        self.emit("plugin-action", plugin=plugin_id, action=action, detail=parsed)

    # -- the debug log -----------------------------------------------------

    def log(self, level, message, detail="") -> None:
        entry = {
            "at": time.time(), "level": str(level), "message": str(message)[:400],
            "detail": str(detail)[:4000],
        }
        with self._log_lock:
            self._log.append(entry)
            # Same ceiling the phone build uses, and the same reason: a chatty
            # server should cost a bounded amount of memory, not all of it.
            if len(self._log) > 3000:
                del self._log[:len(self._log) - 3000]
        self.emit("log", **entry)

    def log_entries(self) -> list:
        with self._log_lock:
            return list(self._log)

    # -- boot --------------------------------------------------------------

    def start(self) -> dict:
        """Wires the engine up. Idempotent."""
        global _engine_ready
        if _engine_ready and self.engine:
            return {"ok": True, "already": True, "version": VERSION,
                    "python": sys.version.split()[0], "root": store.root()}

        store.prepare()
        # Toolchains PyCmd downloaded itself live in its own folder and are put
        # on its own PATH here - nothing about them is written to the registry.
        portable.activate_all()
        _features.apply_run_env()
        self.engine = _import_engine()

        workspace = store.folder("workspace")
        packages = store.folder("site-packages")

        self.engine["runtime"].configure(self, workspace, packages)
        self.engine["packages"].configure(packages)
        self.engine["plugins"].configure(store.folder("plugins"), workspace, self)

        # These grew their signatures at different times and not every build
        # has every one; ask for what exists rather than guessing.
        for name, args in (
            ("pages", (store.folder("pages"), workspace)),
            ("music", (store.folder("music"),)),
        ):
            configure = getattr(self.engine.get(name), "configure", None)
            if configure is None:
                continue
            for attempt in (args, args[:1]):
                try:
                    configure(*attempt)
                    break
                except TypeError:
                    continue
                except Exception as error:  # noqa: BLE001
                    self.log("warn", f"{name} would not configure", str(error))
                    break

        # Bundled plugins go in before anything is loaded, never beside it.
        # Installing replaces a plugin's folder and loading imports out of it;
        # on the phone those once ran at the same time and a plugin was
        # imported while its own files were being moved out from under it.
        # 5.8: Notes is built in. The Board plugin's boards move into the
        # workspace and the plugin is removed - before bundled plugins go in.
        try:
            import pycmd_board

            retired = json.loads(pycmd_board.api("retire", "{}", files.root()))
            if retired.get("retired"):
                self.log("info", "the Board plugin is now the built-in Notes tab", "")
        except Exception as error:  # noqa: BLE001
            self.log("warn", "could not move the Board plugin into Notes", str(error))
        # 7.1: Creator is built in too (Basic blocks + Advanced Studio).
        try:
            import pycmd_creator

            moved = json.loads(pycmd_creator.api("retire", "{}", files.root()))
            if moved.get("retired"):
                self.log("info", "the Creator plugin is now the built-in Creator tab", str(moved.get("moved", 0)))
        except Exception as error:  # noqa: BLE001
            self.log("warn", "could not move the Creator plugin", str(error))
        staged = bundle.install_bundled(self.engine["plugins"], log=self.log)
        if staged.get("installed"):
            self.log("info", "bundled plugins installed",
                     ", ".join(staged["installed"]))
        # 5.0: installed plugins are loaded. Until now nothing ever called
        # load_all on Windows, so a plugin's Python never ran - its panel
        # opened, and every button that needed its own code did nothing
        # (Creator, most visibly).
        load_installed_plugins(self)
        try:
            from . import mcp

            if mcp._settings()["on"]:
                mcp.apply(self)
        except Exception as error:  # noqa: BLE001 - never stop the app over it
            self.log("warn", "the MCP server did not start", str(error))

        _engine_ready = True
        self.log("info", f"PyCmd for Windows {VERSION} ready", store.root())
        return {
            "ok": True,
            "version": VERSION,
            "python": sys.version.split()[0],
            "root": store.root(),
        }


# ---------------------------------------------------------------------------
# The handlers
#
# Each takes (host, payload dict) and returns something JSON can carry.
# ---------------------------------------------------------------------------

def _h_hello(host, payload):
    return {
        "version": VERSION, "build": BUILD,
        "python": sys.version.split()[0],
        "platform": sys.platform,
        "root": store.root(),
        "started": host.started_at,
        "ready": bool(host.engine),
    }


# The shared shell's own commands. These reach the engine, which does them
# well and knows about the workspace - `cd`, `ls`, `pip install`, `serve`. The
# router below must never steal one of these just because a program of the
# same name happens to be on the PATH: `find` and `type` are real Windows
# programs and mean something quite different from what people expect here.
ENGINE_COMMANDS = {
    "cat", "cd", "clear", "cls", "cp", "dir", "du", "echo", "edit", "env",
    "find", "freeze", "head", "help", "install", "kill", "l", "ll", "ls",
    "man", "mkdir", "mv", "open", "packages", "pip", "preview", "pwd",
    "python", "rm", "serve", "servers", "show", "status", "stop", "tail",
    "touch", "tree", "type", "uninstall", "version", "which",
    # 5.7: the ten small tools, the same on the phone
    "calc", "todo", "passgen", "hash", "base64", "wc", "grep", "diff", "cal", "loc", "note",
    # 6.2: PyCmd, the app's own language
    "pcmd",
}


def _find_for_run(wanted: str) -> str:
    """Where `run <this>` means, resolved the way a console user expects.

    The current directory first, because `cd deep` then `run n.py` has to mean
    the one in deep - that is what `cd` is for, and resolving only against the
    workspace root would make the console's own `cd` a lie. The workspace root
    second, so `run app.py` works from anywhere without hunting.

    A *relative* path is checked against the workspace boundary, because a
    relative path is resolved by PyCmd rather than named by the person typing
    it: `run ../../../../etc/passwd` is somebody finding out whether the walk
    can be escaped, and the answer stays no.

    An *absolute* path is run if it is a file. 3.0 opens the whole disk to the
    Files screen and the editor, and a console that refused to run the very
    file you were just editing - because it lives in Documents rather than in
    PyCmd's workspace - would be enforcing a boundary the rest of the app no
    longer has. `python C:\\Users\\you\\thing.py` works at any Windows
    prompt; there is nothing for PyCmd to protect by being stricter than the
    shell it is standing in for.
    """
    if not wanted:
        return ""
    if os.path.isabs(wanted):
        full = os.path.abspath(os.path.expanduser(wanted))
        return full if os.path.isfile(full) else ""

    root = os.path.abspath(store.folder("workspace"))
    here = os.path.abspath(os.getcwd())
    bases = []
    # Only trust the working directory while it is still inside the workspace;
    # the engine's `cd` cannot leave it, but nothing else guarantees that.
    if here == root or here.startswith(root + os.sep):
        bases.append(here)
    bases.append(root)

    for base in bases:
        candidate = os.path.abspath(os.path.join(base, wanted))
        if candidate != root and not candidate.startswith(root + os.sep):
            continue
        if os.path.isfile(candidate):
            return candidate
    return ""


def _console_route(host, text, channel):
    """Windows answers first, where Windows has a better one.

    Two things the engine cannot do, because it is the phone's:

    **`run somefile.rb`.** The engine runs files on the interpreters PyCmd
    carries - the ones written in Python because Android forbids an app
    executing code it compiled. On a phone that is the only option. Here it
    meant the console answered "Ruby: editable and servable, but not runnable
    on the device" on a machine with Ruby installed and working, and "Plain
    text files cannot be run" about a Perl script. Windows has real toolchains
    for forty-six languages and the console was using none of them.

    **`go version`.** Any program on the PATH. The line went to the Python
    interpreter, which has no opinion about `go`, and the answer was silence -
    the worst possible one, because nothing tells you it was not understood.

    Returns a reply dict when it took the line, or None to let the engine have
    it.
    """
    import shlex

    stripped = text.strip()
    if not stripped:
        return None
    try:
        words = shlex.split(stripped, posix=(os.name != "nt"))
    except ValueError:
        words = stripped.split()
    if not words:
        return None
    first = words[0].lower()

    def write(line):
        host.onOutput("stdout", line, channel)

    # `run <file>` - through the real toolchains.
    if first == "run" and len(words) > 1:
        path = _find_for_run(words[1])
        if not path:
            return None          # let the engine explain what it cannot find

        def work():
            started = time.monotonic()
            result = runner.run_file(path, write, answers=host.answers(channel))
            host.onFinished(result.get("run", {}).get("id", 0),
                            "ok" if result.get("ok") else "error",
                            int((time.monotonic() - started) * 1000))

        threading.Thread(target=work, name="pycmd-console-run", daemon=True).start()
        return {"queued": True, "routed": "run"}

    # Any other program on the PATH, as long as the engine has no command of
    # that name and it is not something that reads as Python.
    if first in ENGINE_COMMANDS or "=" in stripped or stripped.endswith(":"):
        return None
    if not shutil.which(words[0]):
        return None

    def work_command():
        started = time.monotonic()
        result = runner.run_command(words, write, cwd=os.getcwd())
        host.onFinished(result.get("run", {}).get("id", 0),
                        "ok" if result.get("ok") else "error",
                        int((time.monotonic() - started) * 1000))

    threading.Thread(target=work_command, name="pycmd-console-cmd",
                     daemon=True).start()
    return {"queued": True, "routed": "command"}


def _h_console_run(host, payload):
    """Runs a console line on the interpreter thread and returns at once."""
    text = str(payload.get("text", ""))
    channel = str(payload.get("channel", "console"))

    routed = _console_route(host, text, channel)
    if routed is not None:
        return routed

    def work():
        try:
            # One argument, not two. The channel is the engine's own idea and
            # it tracks it itself; passing one here was a TypeError that only
            # showed up as "nothing happens when I press Run".
            host.engine["runtime"].run_console(text)
        except Exception as error:  # noqa: BLE001 - somebody's code may do anything
            host.onOutput("stderr", f"{type(error).__name__}: {error}\n", channel)
            host.log("error", "console line failed", traceback.format_exc())

    threading.Thread(target=work, name="pycmd-console", daemon=True).start()
    return {"queued": True}


def _h_console_stdin(host, payload):
    host._stdin.put(str(payload.get("text", "")))
    return {}


def _h_console_stop(host, payload):
    host._stdin_cancel.set()                 # a script waiting in input() stops too
    host.engine["runtime"].request_stop()
    runner.stop_all()
    return {}


def _h_console_reset(host, payload):
    host.engine["runtime"].reset_namespace()
    return {}


def _h_completions(host, payload):
    return {"items": host.engine["runtime"].completions(str(payload.get("text", "")))}


def _h_run_file(host, payload):
    """Runs a file with a real toolchain, streaming as it goes.

    The path may be workspace-relative - which is what the Files and Editor
    screens have - or absolute. It used to be handed to the runner as it came,
    and the runner does os.path.abspath, which resolves against the *process
    working directory*. That is wherever the exe was launched from: somebody's
    Downloads folder. So pressing Run in the editor said "opening the console"
    and the console then said the file was not there, which is a baffling
    thing to be told about a file you are looking at.
    """
    path = str(payload.get("path", ""))
    if path and not os.path.isabs(path):
        try:
            path = files.resolve(path)
        except Exception:  # noqa: BLE001 - refused paths fall through as-is
            pass
    prefer = str(payload.get("toolchain", ""))
    channel = str(payload.get("channel", "console"))
    # Arguments and input for the program itself. A string of arguments is
    # split the way a Windows command line is, so quotes group as expected.
    raw_args = payload.get("args") or []
    if isinstance(raw_args, str):
        import shlex

        raw_args = shlex.split(raw_args, posix=False) if raw_args.strip() else []
        raw_args = [a[1:-1] if len(a) > 1 and a[0] == a[-1] == '"' else a for a in raw_args]
    args = [str(a) for a in raw_args]
    stdin = payload.get("stdin")
    stdin = str(stdin) if stdin not in (None, "") else None

    def work():
        def write(text):
            host.onOutput("stdout", text, channel)

        started = time.monotonic()
        result = runner.run_file(path, write, prefer=prefer, args=args, stdin=stdin,
                                 answers=host.answers(channel))
        host.onFinished(
            result.get("run", {}).get("id", 0),
            "ok" if result.get("ok") else "error",
            int((time.monotonic() - started) * 1000),
        )

    threading.Thread(target=work, name="pycmd-run", daemon=True).start()
    return {"queued": True}


def _h_run_stop(host, payload):
    run_id = str(payload.get("id", ""))
    return {"stopped": runner.stop(run_id) if run_id else runner.stop_all()}


def _h_run_active(host, payload):
    return {"runs": runner.active()}


# -- languages and toolchains ----------------------------------------------

def _h_languages(host, payload):
    return {"languages": langs.catalogue(), "stats": langs.stats()}


def _h_toolchains(host, payload):
    refresh = bool(payload.get("refresh"))
    return {
        "toolchains": toolchains.detect_all(refresh=refresh),
        "summary": toolchains.summary(refresh=False),
    }


def _h_toolchain_check(host, payload):
    return {"found": toolchains.detect(str(payload.get("id", "")), refresh=True)}


def _h_toolchain_install(host, payload):
    """Installs one toolchain through the route that was asked for.

    This used to split the install line and run it - `["scoop", "install",
    "go"]` - which never worked for scoop on Windows: scoop is a .cmd shim, and
    Windows only finds .exe files by bare name. It goes through the installer
    now, which runs the full path, adds scoop's buckets and git when they are
    needed, and checks the program actually arrived.
    """
    chain = toolchains.by_id(str(payload.get("id", "")))
    if chain is None:
        return {"ok": False, "error": "no such toolchain"}
    manager = str(payload.get("with", ""))

    def work():
        result = install.install(
            chain.id, lambda text: host.onOutput("stdout", text, "console"),
            prefer=manager)
        host.emit("install-done", toolchain=chain.id, ok=bool(result.get("ok")),
                  error=result.get("error", ""))
        host.emit("toolchains-changed", id=chain.id)

    threading.Thread(target=work, name="pycmd-install", daemon=True).start()
    return {"queued": True, "toolchain": chain.id, "with": manager or "best"}


# -- everything else delegates ---------------------------------------------

def _json_call(module, name, *args):
    """Calls an engine function that answers with a JSON string."""
    function = getattr(module, name, None)
    if function is None:
        return {"ok": False, "error": f"{name} is not in this build"}
    reply = function(*args)
    if isinstance(reply, str):
        try:
            return json.loads(reply)
        except ValueError:
            return {"ok": True, "text": reply}
    return reply if isinstance(reply, (dict, list)) else {"ok": True, "value": reply}


def _h_shell(host, payload):
    return _json_call(host.engine["shell"], "handle",
                      str(payload.get("line", "")), str(payload.get("channel", "console")))


def _h_plugins(host, payload):
    """Both halves of the Plugins tab: the thirteen built in, and the installed."""
    installed = _json_call(host.engine["plugins"], "listing")
    return {
        "builtin": builtins.listing(),
        "installed": [dict(row, on=row.get("id") not in set(_plugins_off()))
                      for row in installed.get("plugins", [])],
        "enabled": builtins.enabled_ids(),
    }


def _plugins_off() -> list:
    from .features import _settings_get

    return _settings_get("pluginsOff", [])


def load_installed_plugins(host) -> dict:
    """Loads every installed plugin that is not switched off; unloads the rest."""
    listing = _json_call(host.engine["plugins"], "listing")
    off = set(_plugins_off())
    wanted = [row["id"] for row in listing.get("plugins", [])
              if row.get("id") and row["id"] not in off and not row.get("broken")]
    reply = _json_call(host.engine["plugins"], "load_all", ",".join(wanted))
    for row in reply.get("results", []):
        if not row.get("ok"):
            host.log("warn", f"plugin {row.get('id')} did not load", row.get("error", ""))
    return reply


# -- updates (5.9) -----------------------------------------------------------

def _h_update_status(host, payload):
    """Current version, whether this copy is the installed one, the update setting."""
    return updates.status(VERSION, BUILD)


def _h_update_check(host, payload):
    """Looks for a newer PyCmd now."""
    result = updates.check_now(BUILD)
    if result.get("ok"):
        result.pop("manifest", None)
    return result


def _h_update_install(host, payload):
    """Downloads the newest installer, checks its SHA-256 and runs it."""
    result = updates.check_now(BUILD)
    if not result.get("ok"):
        return result
    if not result.get("newer") and not payload.get("force"):
        return {"ok": False, "error": f"PyCmd {VERSION} is already the newest"}
    return updates.install(result, silent=bool(payload.get("silent")))


def _h_update_settings(host, payload):
    """Off, notify (a pop-up) or auto (installs by itself)."""
    if payload.get("skip"):
        return updates.skip(str(payload["skip"]))
    return updates.set_mode(str(payload.get("mode", "")))


def _h_plugin_set(host, payload):
    """Switches an installed plugin on or off, and loads or unloads it now."""
    from .features import _settings_put

    plugin_id = str(payload.get("id", ""))
    off = [i for i in _plugins_off() if i != plugin_id]
    if not payload.get("on"):
        off.append(plugin_id)
    _settings_put("pluginsOff", off)
    reply = load_installed_plugins(host)
    failed = [r for r in reply.get("results", []) if r.get("id") == plugin_id and not r.get("ok")]
    return {"ok": not failed, "error": failed[0].get("error", "") if failed else ""}


def _h_builtin_set(host, payload):
    return builtins.set_enabled(str(payload.get("id", "")), bool(payload.get("on")))


def _h_builtin_reset(host, payload):
    return builtins.reset()


def _h_plugin_inspect(host, payload):
    """Reads a plugin before installing it - used by the mobile-import button."""
    return bundle.inspect_mobile(str(payload.get("path", "")))


def _h_plugin_install(host, payload):
    """Installs a plugin folder or zip, from anywhere on the disk."""
    path = str(payload.get("path", ""))
    if not path:
        return {"ok": False, "error": "nothing to install"}
    name = os.path.basename(path.rstrip("\\/")) or "plugin"
    reply = _json_call(host.engine["plugins"], "install", path, name, "")
    if reply.get("ok"):
        host.log("info", "plugin installed", reply.get("manifest", {}).get("id", name))
    return reply


def _h_plugin_load(host, payload):
    return _json_call(host.engine["plugins"], "load_all",
                      ",".join(payload.get("enabled", []) or []))


def _h_plugin_panel(host, payload):
    return {"html": host.engine["plugins"].panel_html(
        str(payload.get("id", "")), str(payload.get("panel", "")))}


def _h_plugin_export(host, payload):
    return _json_call(host.engine["plugins"], "call_export",
                      str(payload.get("id", "")), str(payload.get("name", "")),
                      json.dumps(payload.get("payload")))


def _h_plugin_remove(host, payload):
    return _json_call(host.engine["plugins"], "remove", str(payload.get("id", "")))


def _h_plugin_settings(host, payload):
    return _json_call(host.engine["plugins"], "plugin_settings", str(payload.get("id", "")))


def _h_plugin_set_setting(host, payload):
    return _json_call(host.engine["plugins"], "set_plugin_setting",
                      str(payload.get("id", "")), str(payload.get("name", "")),
                      str(payload.get("value", "")))


def _h_plugin_guide(host, payload):
    return _json_call(host.engine["plugins"], "guide_text",
                      str(payload.get("id", "")), str(payload.get("file", "")))


# -- files -----------------------------------------------------------------

def _h_files(host, payload):
    return files.listing(str(payload.get("path", "")))


def _h_file_read(host, payload):
    return files.read(str(payload.get("path", "")))


def _h_file_write(host, payload):
    path = str(payload.get("path", ""))
    try:
        stop = eol.in_the_way(files.resolve(path), payload)
    except files.Refused as error:
        return {"ok": False, "error": str(error)}
    return stop or files.write(path, str(payload.get("text", "")))


def _h_file_create(host, payload):
    return files.create(
        str(payload.get("path", "")),
        str(payload.get("language", "")),
        bool(payload.get("folder")),
    )


def _h_file_rename(host, payload):
    return files.rename(str(payload.get("path", "")), str(payload.get("name", "")))


def _h_file_remove(host, payload):
    return files.remove(str(payload.get("path", "")))


def _h_file_import(host, payload):
    return files.bring_in(str(payload.get("source", "")), str(payload.get("into", "")))


def _h_disk(host, payload):
    return disk.listing(str(payload.get("path", "")),
                        bool(payload.get("hidden")))


def _h_disk_read(host, payload):
    return disk.read(str(payload.get("path", "")))


def _h_disk_write(host, payload):
    path = str(payload.get("path", ""))
    stop = eol.in_the_way(os.path.abspath(os.path.expanduser(path)), payload) if path.strip() else None
    return stop or disk.write(path, str(payload.get("text", "")))


def _h_disk_folder(host, payload):
    return disk.make_folder(str(payload.get("path", "")))


def _h_disk_rename(host, payload):
    return disk.rename(str(payload.get("path", "")), str(payload.get("name", "")))


def _h_disk_remove(host, payload):
    return disk.remove(str(payload.get("path", "")),
                       bool(payload.get("recursive")))


def _h_disk_copy(host, payload):
    return disk.copy(str(payload.get("source", "")),
                     str(payload.get("into", "")))


def _h_disk_move(host, payload):
    return disk.move(str(payload.get("source", "")),
                     str(payload.get("into", "")))


def _h_disk_reveal(host, payload):
    return disk.reveal(str(payload.get("path", "")))


def _h_disk_open(host, payload):
    return disk.open_with_system(str(payload.get("path", "")))


def _h_disk_runnable(host, payload):
    root = str(payload.get("root", "")) or files.root()
    return disk.find_runnable(root)


def _h_folders(host, payload):
    return files.tree(str(payload.get("path", "")), int(payload.get("depth", 3)))


# -- servers ---------------------------------------------------------------

def _h_servers(host, payload):
    module = host.engine["servers"]
    rows = module.listing()
    return {
        "servers": rows,
        "count": len(rows),
        "ip": _quiet(module, "local_ip", default=""),
        "suggested": _quiet(module, "suggest_port", default=0),
    }


def _quiet(module, name, default=None, *args):
    """Asks for something optional. A build without it is not an error."""
    function = getattr(module, name, None)
    if function is None:
        return default
    try:
        return function(*args)
    except Exception:  # noqa: BLE001
        return default


def _h_server_start(host, payload):
    """Serves or runs whatever the path turns out to be."""
    try:
        path = files.resolve(str(payload.get("path", "")))
    except files.Refused as error:
        return {"ok": False, "error": str(error)}
    if not os.path.exists(path):
        return {"ok": False, "error": "there is nothing at that path"}

    port = int(payload.get("port", 0) or 0)
    label = str(payload.get("label", "")) or os.path.basename(path)
    # Loopback unless asked otherwise. A server reachable from the network is
    # a decision somebody should make on purpose, not a default.
    listen = "0.0.0.0" if payload.get("network") else "127.0.0.1"
    return _json_call(host.engine["servers"], "start_file", path, port, listen, label)


def _h_server_plan(host, payload):
    """What pressing Start on this would do, before doing it.

    The engine works out the shape - script, program, folder, page - but its
    note about *what runs it* is the phone's, and says things like "runs on the
    built-in Go interpreter" on a machine with the real Go installed. So the
    shape comes from the engine and the toolchain comes from ours, which is the
    half that differs here.
    """
    try:
        path = files.resolve(str(payload.get("path", "")))
    except files.Refused as error:
        return {"ok": False, "error": str(error)}

    plan = dict(_quiet(host.engine["servers"], "how_to_run", {}, path) or {})
    if os.path.isfile(path):
        language = langs.for_path(path)
        chosen = toolchains.plan_for(path, language["id"])
        if chosen.get("ok"):
            plan["toolchain"] = chosen["name"]
            plan["note"] = (f"{language['name']} through {chosen['name']}"
                            + (f" {chosen['version']}" if chosen.get("version") else ""))
        elif language["id"] in runner.BUILT_IN:
            plan["toolchain"] = "built-in"
            plan["note"] = (f"No {language['name']} toolchain here, so PyCmd's own "
                            f"{language['name']} interpreter would run it.")
        elif chosen.get("reason") == "missing":
            plan["toolchain"] = ""
            plan["note"] = chosen.get("error", "")
    return {"plan": plan}


def _h_server_stop(host, payload):
    module = host.engine["servers"]
    handle = str(payload.get("handle", ""))
    if not handle:
        return _json_call(module, "stop_all")
    name = "kill" if payload.get("force") else "stop"
    return _json_call(module, name, handle)


def _h_server_log(host, payload):
    return {"lines": _quiet(host.engine["servers"], "log_lines", [],
                            str(payload.get("handle", "")))}


# -- packages --------------------------------------------------------------

def _h_packages(host, payload):
    module = host.engine["packages"]
    return {
        "packages": _quiet(module, "installed", []),
        "bundled": _quiet(module, "bundled", []),
    }


def _h_package_info(host, payload):
    """Asks PyPI what something is before downloading it."""
    return _json_call(host.engine["packages"], "info", str(payload.get("name", "")))


def _h_package_install(host, payload):
    name = str(payload.get("name", "")).strip()
    if not name:
        return {"ok": False, "error": "which package?"}
    version = str(payload.get("version", "")) or None

    def work():
        module = host.engine["packages"]
        host.onOutput("system", f"[PyCmd] installing {name}...\n", "console")

        def progress(text, *rest):
            host.onOutput("stdout", f"{text}\n", "console")

        try:
            reply = module.install(name, version, progress)
        except Exception as error:  # noqa: BLE001 - PyPI can do anything
            host.onOutput("stderr", f"[PyCmd] {type(error).__name__}: {error}\n", "console")
            host.emit("packages-changed")
            return
        if reply.get("ok"):
            host.onOutput("system", f"[PyCmd] {name} installed.\n", "console")
        else:
            host.onOutput("stderr", f"[PyCmd] {reply.get('error', 'that failed')}\n", "console")
        host.emit("packages-changed")

    threading.Thread(target=work, name="pycmd-pip", daemon=True).start()
    return {"queued": True}


def _h_package_remove(host, payload):
    return _json_call(host.engine["packages"], "uninstall", str(payload.get("name", "")))


# -- pages -----------------------------------------------------------------

def _h_pages(host, payload):
    module = host.engine["pages"]
    rows = module.listing()
    return {
        "pages": rows,
        "count": len(rows),
        "active": sum(1 for row in rows if row.get("active") or row.get("running")),
        "max": getattr(module, "MAX_PROJECTS", 70),
        "max_active": getattr(module, "MAX_ACTIVE", 25),
        "templates": _quiet(module, "templates", []),
        "folders": files.tree("", 2).get("folders", []),
    }


def _h_page_create(host, payload):
    """A page from a template, or one pointed at a folder you already have."""
    module = host.engine["pages"]
    name = str(payload.get("name", "")).strip()
    if not name:
        return {"ok": False, "error": "a name is needed"}
    folder = str(payload.get("folder", "")).strip()
    if folder:
        try:
            resolved = files.resolve(folder)
        except files.Refused as error:
            return {"ok": False, "error": str(error)}
        return _json_call(module, "adopt", name, resolved)
    return _json_call(module, "create", name, str(payload.get("template", "static")),
                      files.root())


def _h_page_start(host, payload):
    return _json_call(host.engine["pages"], "start", str(payload.get("id", "")))


def _h_page_stop(host, payload):
    page_id = str(payload.get("id", ""))
    if not page_id:
        return _json_call(host.engine["pages"], "stop_all")
    return _json_call(host.engine["pages"], "stop", page_id)


def _h_page_rename(host, payload):
    return _json_call(host.engine["pages"], "rename",
                      str(payload.get("id", "")), str(payload.get("name", "")))


def _h_page_remove(host, payload):
    return _json_call(host.engine["pages"], "remove", str(payload.get("id", "")),
                      bool(payload.get("delete_files")))


def _h_system(host, payload):
    return {
        "store": store.describe(),
        "version": VERSION,
        "python": sys.version.split()[0],
        "languages": langs.stats(),
        "toolchains": toolchains.summary(),
    }


def _h_log(host, payload):
    return {"entries": host.log_entries()}


def _h_drain(host, payload):
    return {"events": host.drain()}


# ---------------------------------------------------------------------------
# Installing things, and remembering what is already here
# ---------------------------------------------------------------------------

def _h_managers(host, payload):
    return {"ok": True, "managers": install.available(),
            "preference": list(install.PREFERENCE)}


def _h_manager_install(host, payload):
    which = str(payload.get("manager", ""))

    def work():
        host.onOutput("stdout", "", "console")
        result = install.bootstrap(
            which, lambda text: host.onOutput("stdout", text, "console"))
        host.emit("manager-done", manager=which, ok=bool(result.get("ok")),
                  error=result.get("error", ""))

    threading.Thread(target=work, name="pycmd-manager", daemon=True).start()
    return {"queued": True}


def _h_install_plan(host, payload):
    return install.plan(str(payload.get("toolchain", "")))


def _h_install_one(host, payload):
    which = str(payload.get("toolchain", ""))

    def work():
        result = install.install(
            which, lambda text: host.onOutput("stdout", text, "console"))
        host.emit("install-done", toolchain=which, ok=bool(result.get("ok")),
                  error=result.get("error", ""))

    threading.Thread(target=work, name="pycmd-install", daemon=True).start()
    return {"queued": True, "toolchain": which}


def _h_known(host, payload):
    return {"ok": True, "memory": known.summary()}


def _h_known_forget(host, payload):
    toolchains.clear_cache(forget_machine=True)
    return {"ok": True, "note": "PyCmd will look the machine over again."}


def _h_setup_state(host, payload):
    return {"ok": True, "setup": setup_all.state(), "lines": setup_all.lines()}


def _h_setup_start(host, payload):
    return setup_all.start(only_missing=bool(payload.get("onlyMissing", True)))


def _h_setup_stop(host, payload):
    return setup_all.stop()


# ---------------------------------------------------------------------------
# The birthday
# ---------------------------------------------------------------------------

# Typed into the console. Not hidden behind anything clever - the point of an
# easter egg is that somebody who has been told the word can use it.
SECRETS = {
    "pycmd1monthbirthday": "one-month",
}


def _h_secret(host, payload):
    """Whether a console line is one of the words, and what it unlocks."""
    word = str(payload.get("text", "")).strip().lower().replace(" ", "")
    which = SECRETS.get(word)
    if not which:
        return {"ok": False, "secret": False}

    state = store.settings()
    already = bool(state.get("secret." + which))
    state["secret." + which] = True
    store.save_settings(state)
    return {
        "ok": True, "secret": True, "which": which, "already": already,
        "title": "Thank you for the first month",
        "message": (
            "One month of PyCmd. Thank you - genuinely.\n\n"
            "Here is the present: PyCmd will set this machine up for every "
            "language it knows, on its own. No hunting for installers, no "
            "package manager to pick, no fifty downloads to babysit. It puts "
            "Scoop in place if there is nothing here yet, works through all "
            f"{len(toolchains.TOOLCHAINS)} toolchains smallest-first, and keeps "
            "going when one of them will not play.\n\n"
            "It is on the Toolchains screen from now on, as 'Set this machine "
            "up'. Start it whenever - it can be stopped, and running it twice "
            "is not running it twice."
        ),
        "unlocks": "setup-everything",
    }


def _h_secrets_known(host, payload):
    """What has been unlocked, so screens can show what they should."""
    state = store.settings()
    return {"ok": True,
            "unlocked": {which: bool(state.get("secret." + which))
                         for which in SECRETS.values()}}


# ---------------------------------------------------------------------------
# Android Lab
# ---------------------------------------------------------------------------

def _h_android(host, payload):
    return android.state()


def _h_android_plan(host, payload):
    return android.plan()


def _h_android_start(host, payload):
    return android.start(str(payload.get("apk", "")), wipe=bool(payload.get("wipe")),
                         skip_apk=bool(payload.get("skipApk")))


def _h_android_job(host, payload):
    return {"ok": True, "job": android.job_state(), "lines": android.job_lines()}


def _h_android_stop(host, payload):
    return android.shutdown()


def _h_android_cancel(host, payload):
    return android.cancel()


def _h_android_config(host, payload):
    changes = payload.get("set")
    if isinstance(changes, dict):
        return android.set_config(changes)
    return {"ok": True, "config": android.config()}


def _h_android_accel(host, payload):
    return android.accel_check()


def _h_android_fix_accel(host, payload):
    return android.fix_accel(str(payload.get("how", "whpx")))


def _h_android_screenshot(host, payload):
    return android.screenshot(str(payload.get("serial", "")))


def _h_android_logcat(host, payload):
    return android.logcat(str(payload.get("serial", "")), int(payload.get("lines", 400) or 400),
                          bool(payload.get("onlyPycmd")))


def _h_android_delete(host, payload):
    return android.delete_avd()


def _h_android_devices(host, payload):
    return {"ok": True, "devices": android.devices()}


def _h_android_install_to(host, payload):
    serial = str(payload.get("serial", ""))
    apk = str(payload.get("apk", ""))

    def work():
        result = android.install_to(serial, apk)
        host.emit("android-installed", serial=serial, ok=bool(result.get("ok")),
                  error=result.get("error", ""))

    threading.Thread(target=work, name="pycmd-apk", daemon=True).start()
    return {"ok": True, "queued": True}


def _h_android_open(host, payload):
    return android.open_app(str(payload.get("serial", "")) or next(iter(android.running()), ""))


def _h_android_key(host, payload):
    return android.key(str(payload.get("serial", "")), str(payload.get("key", "")))


def _h_android_text(host, payload):
    return android.send_text(str(payload.get("serial", "")), str(payload.get("text", "")))


def _h_android_diagnose(host, payload):
    return android.diagnose()


HANDLERS = {
    "hello": _h_hello,
    "console.run": _h_console_run,
    "console.stdin": _h_console_stdin,
    "console.stop": _h_console_stop,
    "console.reset": _h_console_reset,
    "console.completions": _h_completions,
    "console.secret": _h_secret,
    "secrets": _h_secrets_known,
    "managers": _h_managers,
    "manager.install": _h_manager_install,
    "install.plan": _h_install_plan,
    "install.one": _h_install_one,
    "known": _h_known,
    "known.forget": _h_known_forget,
    "setup.state": _h_setup_state,
    "setup.start": _h_setup_start,
    "setup.stop": _h_setup_stop,
    "android": _h_android,
    "android.plan": _h_android_plan,
    "android.start": _h_android_start,
    "android.job": _h_android_job,
    "android.stop": _h_android_stop,
    "android.cancel": _h_android_cancel,
    "android.config": _h_android_config,
    "android.accel": _h_android_accel,
    "android.fixAccel": _h_android_fix_accel,
    "android.screenshot": _h_android_screenshot,
    "android.logcat": _h_android_logcat,
    "android.delete": _h_android_delete,
    "android.devices": _h_android_devices,
    "android.installTo": _h_android_install_to,
    "android.open": _h_android_open,
    "android.key": _h_android_key,
    "android.text": _h_android_text,
    "android.diagnose": _h_android_diagnose,
    "run.file": _h_run_file,
    "run.stop": _h_run_stop,
    "run.active": _h_run_active,
    "languages": _h_languages,
    "toolchains": _h_toolchains,
    "toolchain.check": _h_toolchain_check,
    "toolchain.install": _h_toolchain_install,
    "shell": _h_shell,
    "plugins": _h_plugins,
    "builtin.set": _h_builtin_set,
    "plugin.set": _h_plugin_set,
    "builtin.reset": _h_builtin_reset,
    "plugin.inspect": _h_plugin_inspect,
    "plugin.install": _h_plugin_install,
    "plugin.load": _h_plugin_load,
    "plugin.panel": _h_plugin_panel,
    "plugin.export": _h_plugin_export,
    "update.status": _h_update_status,
    "update.check": _h_update_check,
    "update.install": _h_update_install,
    "update.settings": _h_update_settings,
    "plugin.remove": _h_plugin_remove,
    "plugin.settings": _h_plugin_settings,
    "plugin.setting.set": _h_plugin_set_setting,
    "plugin.guide": _h_plugin_guide,
    "files": _h_files,
    "file.read": _h_file_read,
    "file.write": _h_file_write,
    "file.create": _h_file_create,
    "file.rename": _h_file_rename,
    "file.remove": _h_file_remove,
    "file.import": _h_file_import,
    "disk": _h_disk,
    "disk.read": _h_disk_read,
    "disk.write": _h_disk_write,
    "disk.folder": _h_disk_folder,
    "disk.rename": _h_disk_rename,
    "disk.remove": _h_disk_remove,
    "disk.copy": _h_disk_copy,
    "disk.move": _h_disk_move,
    "disk.reveal": _h_disk_reveal,
    "disk.open": _h_disk_open,
    "disk.runnable": _h_disk_runnable,
    "folders": _h_folders,
    "servers": _h_servers,
    "server.start": _h_server_start,
    "server.plan": _h_server_plan,
    "server.stop": _h_server_stop,
    "server.log": _h_server_log,
    "packages": _h_packages,
    "package.info": _h_package_info,
    "package.install": _h_package_install,
    "package.remove": _h_package_remove,
    "pages": _h_pages,
    "page.create": _h_page_create,
    "page.start": _h_page_start,
    "page.stop": _h_page_stop,
    "page.rename": _h_page_rename,
    "page.remove": _h_page_remove,
    "system": _h_system,
    "log": _h_log,
    "drain": _h_drain,
}


# The handlers 4.0 added live in features.py, grouped by screen.
from . import features as _features  # noqa: E402

HANDLERS.update(_features.HANDLERS)


# 5.0: the MCP server, so AI agents can drive PyCmd (see mcp.py).
def _h_mcp(host, payload):
    from . import mcp

    return mcp.status(host)


def _h_mcp_set(host, payload):
    from . import mcp

    return mcp.set_options(host, payload)


def _h_mcp_ui_result(host, payload):
    from . import mcp

    return mcp.ui_result(payload)


HANDLERS.update({"mcp": _h_mcp, "mcp.set": _h_mcp_set, "mcp.ui.result": _h_mcp_ui_result})


def _h_window_fullscreen(host: Host, payload: dict) -> dict:
    """A page went full screen (an Office slide show, a Creator game): the window follows it
    so it fills the monitor, and comes back when the page leaves full screen.

    pywebview only offers a toggle, so the state is kept here; asking twice is harmless."""
    want = bool(payload.get("on"))
    window = getattr(host, "window", None)
    if window is None:
        return {"ok": False, "error": "the window is not ready"}
    if bool(getattr(host, "fullscreen", False)) != want:
        window.toggle_fullscreen()
        host.fullscreen = want
    return {"ok": True, "on": want}


HANDLERS["window.fullscreen"] = _h_window_fullscreen


def _png(width: int, height: int, rgb: bytes) -> bytes:
    """A PNG from raw RGB rows, without any imaging library."""
    import struct
    import zlib

    stride = width * 3
    raw = b"".join(b"\x00" + rgb[y * stride:(y + 1) * stride] for y in range(height))

    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def _h_pet_screen(host, payload):
    """11.1: what the voice pet sees - the PyCmd window only (PrintWindow of its own window), as a small PNG."""
    if os.name != "nt":
        return {"ok": False, "error": "The pet can see the screen in the Windows app."}
    import base64
    import ctypes
    from ctypes import wintypes

    user32, gdi32 = ctypes.windll.user32, ctypes.windll.gdi32
    user32.FindWindowW.restype = wintypes.HWND
    hwnd = user32.FindWindowW(None, "PyCmd")
    if not hwnd:
        return {"ok": False, "error": "The PyCmd window was not found."}
    rect = wintypes.RECT()
    user32.GetClientRect(hwnd, ctypes.byref(rect))
    w, h = rect.right - rect.left, rect.bottom - rect.top
    if w <= 0 or h <= 0:
        return {"ok": False, "error": "The PyCmd window is minimised."}
    hdc = user32.GetDC(hwnd)
    mem = gdi32.CreateCompatibleDC(hdc)
    bmp = gdi32.CreateCompatibleBitmap(hdc, w, h)
    old = gdi32.SelectObject(mem, bmp)
    try:
        user32.PrintWindow(hwnd, mem, 3)   # client area, with what WebView2 renders (PW_RENDERFULLCONTENT)

        class BMIH(ctypes.Structure):
            _fields_ = [("biSize", wintypes.DWORD), ("biWidth", wintypes.LONG), ("biHeight", wintypes.LONG),
                        ("biPlanes", wintypes.WORD), ("biBitCount", wintypes.WORD), ("biCompression", wintypes.DWORD),
                        ("biSizeImage", wintypes.DWORD), ("biXPelsPerMeter", wintypes.LONG), ("biYPelsPerMeter", wintypes.LONG),
                        ("biClrUsed", wintypes.DWORD), ("biClrImportant", wintypes.DWORD)]

        info = BMIH(ctypes.sizeof(BMIH), w, -h, 1, 32, 0, 0, 0, 0, 0, 0)
        buf = ctypes.create_string_buffer(w * h * 4)
        gdi32.GetDIBits(mem, bmp, 0, h, buf, ctypes.byref(info), 0)
    finally:
        gdi32.SelectObject(mem, old)
        gdi32.DeleteObject(bmp)
        gdi32.DeleteDC(mem)
        user32.ReleaseDC(hwnd, hdc)
    step = max(1, -(-max(w, h) // 900))          # every n-th pixel: at most ~900 px across
    raw = buf.raw
    rows = []
    for y in range(0, h, step):
        line = raw[y * w * 4:(y + 1) * w * 4]
        px = line[0::4 * step], line[1::4 * step], line[2::4 * step]   # B, G, R
        rows.append(bytes(b for trio in zip(px[2], px[1], px[0]) for b in trio))
    sw, sh = len(range(0, w, step)), len(rows)
    return {"ok": True, "mime": "image/png", "data": base64.b64encode(_png(sw, sh, b"".join(rows))).decode("ascii")}


HANDLERS["pet.screen"] = _h_pet_screen


def call(host: Host, name: str, payload=None) -> dict:
    """The whole API. Never raises: the page gets an answer either way."""
    handler = HANDLERS.get(name)
    if handler is None:
        return {"ok": False, "error": f"{name!r} is not something PyCmd can do"}
    try:
        result = handler(host, payload or {})
    except Exception as error:  # noqa: BLE001 - one bad call must not end the app
        host.log("error", f"{name} failed", traceback.format_exc())
        return {"ok": False, "error": f"{type(error).__name__}: {error}"}
    if isinstance(result, dict):
        result.setdefault("ok", True)
        return result
    return {"ok": True, "result": result}
