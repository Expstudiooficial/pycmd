"""Creator, built in: the Creator tab on the phone and the PC (since 4.1 / 7.1).

Two modes share this module:
  * Basic  - code out of blocks (pycmd_creator_blocks), about a thousand of them
    in eleven languages. Projects live in <workspace>/.pycmd/creator.json.
  * Studio (Advanced) - 2D and 3D games and animations, made in
    assets/web/studio.html. A game is one JSON file, saved by default on the
    device in <workspace>/creator/<name>.pcgame (so the Files tab shows it),
    or in the account's cloud storage, which is small - the page warns first.

Every entry point is `api(name, payload_json, workspace)` returning JSON text:
the same call from Kotlin on the phone and from the Windows host. It used to be
the Creator plugin; `retire` moves that plugin's projects here and removes it.
"""

from __future__ import annotations

import builtins
import hashlib
import json
import os
import re
import sys
import tempfile
import threading
import time
import traceback
import unicodedata

import pycmd_creator_blocks as blocks

MAX_PROJECTS = 60
MAX_GAMES = 200
MAX_GAME_BYTES = 40 * 1024 * 1024
CLOUD_LIMIT = 500 * 1024   # one game in the cloud (an account holds 2.5 MB)
CLOUD_FOLDER = "creator"
GAME_EXT = ".pcgame"
RUN_SECONDS = 10.0
RUN_OUTPUT = 200_000
SAFE_NAME = re.compile(r"[^A-Za-z0-9 _.-]")
# Names Windows will not make a file of, whatever the extension (CON.pcgame is CON).
RESERVED = {"CON", "PRN", "AUX", "NUL", *(f"COM{n}" for n in range(1, 10)), *(f"LPT{n}" for n in range(1, 10))}
MAX_READ = 4 * 1024 * 1024
MAX_EXPORT = 80 * 1024 * 1024
_LOCK = threading.Lock()

DEFAULT_SETTINGS = {"default_language": "python", "open_after_save": True, "save_folder": "",
                    "run_seconds": "10", "mode": "basic", "save_to": "device"}


# ---------------------------------------------------------------- storage

def _store_path(workspace: str) -> str:
    return os.path.join(workspace, ".pycmd", "creator.json")


def _read(workspace: str) -> dict:
    try:
        with open(_store_path(workspace), "r", encoding="utf-8") as handle:
            data = json.load(handle)
        if isinstance(data, dict):
            data.setdefault("projects", {})
            data.setdefault("settings", {})
            return data
    except FileNotFoundError:
        pass
    except (OSError, ValueError):
        # Unreadable is not the same as empty: the next save would write over
        # everything. Set the damaged file aside so it can still be recovered.
        try:
            os.replace(_store_path(workspace), _store_path(workspace) + ".damaged")
        except OSError:
            pass
    return {"projects": {}, "settings": {}}


def _write(workspace: str, data: dict) -> None:
    path = _store_path(workspace)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    _write_text(path, json.dumps(data))


def _setting(workspace: str, name: str):
    return _read(workspace)["settings"].get(name, DEFAULT_SETTINGS.get(name))


def _clean_name(name, fallback="untitled") -> str:
    """A name for a new file: letters and digits of every language stay, marks a file system refuses go."""
    text = unicodedata.normalize("NFC", str(name or ""))
    kept = "".join(c for c in text if c in " _.-()" or unicodedata.category(c)[0] in "LMN")
    return _finish_name(kept, fallback)


def _cloud_name(name, fallback="untitled") -> str:
    """The cloud only takes plain letters: "Čaša" -> "Casa" rather than "aa"."""
    plain = unicodedata.normalize("NFKD", str(name or "")).encode("ascii", "ignore").decode("ascii")
    return _finish_name(re.sub(r"\.{2,}", ".", SAFE_NAME.sub("", plain)), fallback)


def _finish_name(text: str, fallback: str) -> str:
    cleaned = text.strip().strip(".").strip()[:48].strip().strip(".").strip()
    if unicodedata.normalize("NFKC", cleaned.split(".")[0]).strip().upper() in RESERVED:
        cleaned = "_" + cleaned
    return cleaned or fallback


def _write_text(path: str, text: str, newline=None) -> None:
    """Writes beside the file and swaps it in, so a crash never leaves half a file."""
    temp = path + ".tmp"
    try:
        with open(temp, "w", encoding="utf-8", newline=newline) as handle:
            handle.write(text)
        import pycmd_history

        pycmd_history.put_in_place(temp, path)
    except BaseException:
        try:
            os.remove(temp)
        except OSError:
            pass
        raise


def _inside(workspace: str, relative: str) -> str:
    """A path inside the workspace, or '' for anything that tries to leave it."""
    parts = [p for p in str(relative or "").replace("\\", "/").split("/") if p and p not in (".", "..")]
    if not parts:
        return ""
    full = os.path.realpath(os.path.join(workspace, *parts))
    root = os.path.realpath(workspace)
    return full if full == root or full.startswith(root.rstrip(os.sep) + os.sep) else ""


def _count(nodes) -> int:
    total = 0
    for node in nodes or []:
        if isinstance(node, dict):
            total += 1 + _count(node.get("children"))
    return total


def _summary(project_id: str, row: dict) -> dict:
    return {"id": project_id, "name": row.get("name", "untitled"), "language": row.get("language", "python"),
            "blocks": _count(row.get("blocks")), "saved": row.get("saved", 0), "file": row.get("file", "")}


# ---------------------------------------------------------------- running code

def run_python(code: str, stdin_lines=(), seconds: float = RUN_SECONDS) -> dict:
    """Runs Python here, on the app's own interpreter, and returns what it said.

    print and input are the program's own, not the app's: output is collected
    rather than sent to sys.stdout (which on the phone is the app's log), and
    input() reads the lines given in the Input box. A trace function stops a
    loop that never ends, which is the commonest first program there is.
    """
    out = []
    size = [0]
    feed = [str(line) for line in (stdin_lines or [])]

    def say(text):
        if size[0] < RUN_OUTPUT:
            out.append(text[:RUN_OUTPUT - size[0]])
        size[0] += len(text)

    def _print(*values, sep=" ", end="\n", file=None, flush=False):
        text = (" " if sep is None else str(sep)).join(str(v) for v in values) + \
            ("\n" if end is None else str(end))
        if file is not None and file not in (sys.stdout, sys.stderr):
            file.write(text)
            return
        say(text)

    def _input(prompt=""):
        say(str(prompt))
        if not feed:
            raise EOFError("the program asked for input - type what it should read "
                           "in the Input box, one line for each input()")
        line = feed.pop(0)
        say(line + "\n")
        return line

    deadline = time.monotonic() + max(0.5, float(seconds))

    def tracer(frame, event, arg):
        if time.monotonic() > deadline:
            raise TimeoutError(f"stopped after {seconds:g} seconds - is there a loop that never ends?")
        return tracer

    scope = {"__name__": "__main__", "__file__": "creator.py",
             "__builtins__": dict(vars(builtins), print=_print, input=_input)}
    started = time.monotonic()
    error, line = "", 0
    previous = sys.gettrace()
    sys.settrace(tracer)
    try:
        exec(compile(code, "creator.py", "exec"), scope)  # noqa: S102 - the user's own program
        ok = True
    except SystemExit as stop:
        ok = stop.code in (None, 0)
        if not ok:
            error = f"exit {stop.code}"
    except SyntaxError as problem:
        ok, line = False, problem.lineno or 0
        error = f"SyntaxError: {problem.msg}"
    except BaseException as problem:  # noqa: BLE001 - it is somebody's program
        ok = False
        error = f"{type(problem).__name__}: {problem}"
        for frame in traceback.extract_tb(problem.__traceback__):
            if frame.filename == "creator.py":
                line = frame.lineno or 0
    finally:
        sys.settrace(previous)
    return {"ok": ok, "output": "".join(out), "error": error, "line": line,
            "truncated": size[0] > RUN_OUTPUT, "millis": int((time.monotonic() - started) * 1000),
            "engine": f"Python {sys.version.split()[0]}"}


def run_builtin(code: str, extension: str) -> dict:
    """C, Go, Rust and PyCmd, on the engines the app carries - on both apps."""
    try:
        from pycmd_langs import registry
    except ImportError:
        return {"ok": False, "error": "this build has no built-in interpreters", "output": ""}
    out = []

    class Sink:
        def write(self, text):
            if sum(len(t) for t in out) < RUN_OUTPUT:
                out.append(str(text))

        def flush(self):
            pass

    folder = tempfile.mkdtemp(prefix="creator-")
    path = os.path.join(folder, "main" + extension)
    started = time.monotonic()
    try:
        with open(path, "w", encoding="utf-8") as handle:
            handle.write(code)
        result = registry.run_file(path, stdout=Sink())
    except Exception as problem:  # noqa: BLE001
        result = {"ok": False, "error": f"{type(problem).__name__}: {problem}"}
    finally:
        try:
            os.remove(path)
            os.rmdir(folder)
        except OSError:
            pass
    return {"ok": bool(result.get("ok")), "output": "".join(out),
            "error": str(result.get("error", "") or ""), "line": 0,
            "millis": int((time.monotonic() - started) * 1000), "engine": "built-in interpreter"}


# ---------------------------------------------------------------- Studio games

def _games_dir(workspace: str) -> str:
    return os.path.join(workspace, "creator")


def _game_file(workspace: str, name: str) -> str:
    """The file of a name that is already decided (listed, or cleaned for a new save)."""
    return os.path.join(_games_dir(workspace), name + GAME_EXT)


def _exact(name) -> bool:
    """A name as a listing gives it: a file of this folder, not a path and not hidden."""
    return bool(name) and not name.startswith(".") and not any(c in name for c in "/\\\0")


def _listed(workspace: str) -> list:
    """The names of the games on the device, exactly as the files are called."""
    folder = _games_dir(workspace)
    try:
        names = os.listdir(folder)
    except OSError:
        return []
    return [n[: -len(GAME_EXT)] for n in names if n.endswith(GAME_EXT) and _exact(n[: -len(GAME_EXT)])
            and _inside(workspace, f"creator/{n}") and os.path.isfile(os.path.join(folder, n))]


def _twin(names: list, name: str) -> str:
    """The game already called this, capitals aside - the same file on Windows and Android storage."""
    if name in names:
        return name
    key = unicodedata.normalize("NFC", name).casefold()
    return next((n for n in names if unicodedata.normalize("NFC", n).casefold() == key), "")


def _keep_version(workspace: str, reason: str) -> None:
    """Time Machine: what is about to be deleted or replaced can be brought back."""
    try:
        import pycmd_history

        pycmd_history.checkpoint(workspace, reason)
    except Exception:  # noqa: BLE001 - keeping versions never stops the work
        pass


def _games(workspace: str) -> list:
    folder = _games_dir(workspace)
    rows = []
    try:
        names = os.listdir(folder)
    except OSError:
        names = []
    for name in names:
        if not name.endswith(GAME_EXT) or name.startswith("."):
            continue
        full = os.path.join(folder, name)
        try:
            stat = os.stat(full)
        except OSError:
            continue
        info = {"name": name[: -len(GAME_EXT)], "where": "device", "bytes": stat.st_size,
                "saved": int(stat.st_mtime), "path": f"creator/{name}"}
        try:  # the head of the file says what kind of game it is
            with open(full, "r", encoding="utf-8") as handle:
                head = handle.read(2048)
            kind = re.search(r'"mode"\s*:\s*"(2d|3d)"', head)
            info["mode"] = kind.group(1) if kind else "2d"
        except OSError:
            info["mode"] = "2d"
        rows.append(info)
    rows.sort(key=lambda r: -r["saved"])
    return rows


def _cloud():
    try:
        from pycmd_teach import cloud
    except ImportError as error:
        raise RuntimeError("Cloud storage is not part of this build.") from error
    return cloud


def _cloud_games() -> dict:
    try:
        cloud = _cloud()
        if not cloud.status().get("signed_in"):
            return {"signed_in": False, "games": [], "used": 0}
        reply = cloud.files_list()
    except Exception as error:  # noqa: BLE001 - offline, signed out, server down
        return {"signed_in": False, "games": [], "used": 0, "error": str(error)}
    files = reply.get("files") if isinstance(reply, dict) else None
    files = files if isinstance(files, list) else []
    used = sum(int(f.get("size") or 0) for f in files if isinstance(f, dict))
    games = [{"name": f["path"].split("/")[-1][: -len(GAME_EXT)], "where": "cloud",
              "bytes": int(f.get("size") or 0), "saved": int(f.get("updated_at") or f.get("updated") or 0),
              "path": f["path"], "mode": ""}
             for f in files if isinstance(f, dict) and str(f.get("path", "")).startswith(CLOUD_FOLDER + "/")
             and str(f.get("path", "")).endswith(GAME_EXT) and str(f.get("path", "")).count("/") == 1]
    return {"signed_in": True, "games": games, "used": used, "limit": CLOUD_LIMIT}


def _cloud_listing(strict=False) -> dict:
    """{name: bytes} of the games in the cloud."""
    info = _cloud_games()
    if strict and info.get("error"):
        raise RuntimeError(info["error"])
    return {g["name"]: g["bytes"] for g in info.get("games", [])}


def _draft_file(workspace: str, name: str, where: str = "cloud") -> str:
    if where == "device":
        name = "device/" + name      # no game's name has a slash in it
    key = hashlib.sha256(name.encode("utf-8", "replace")).hexdigest()[:24]
    return os.path.join(workspace, ".pycmd", "creator-drafts", key + ".json")


def _draft_call(name: str, body: dict, workspace: str) -> dict:
    """Changes to a game that were not saved yet: of a cloud game, or of any game while autosave is off."""
    where = "device" if body.get("where") == "device" else "cloud"
    path = _draft_file(workspace, str(body.get("name") or ""), where)
    if name == "draft_save":
        game = body.get("game")
        if _check_game(game):
            return {"ok": False, "error": _check_game(game)}
        text = json.dumps({"name": str(body.get("name") or ""), "where": where, "saved": time.time(), "game": game}, separators=(",", ":"))
        if len(text) > MAX_GAME_BYTES:
            return {"ok": False, "error": "Too big to keep a draft of."}
        os.makedirs(os.path.dirname(path), exist_ok=True)
        _write_text(path, text)
        return {"ok": True}
    if name == "draft_delete":
        try:
            os.remove(path)
        except FileNotFoundError:
            pass
        return {"ok": True}
    if name == "draft_get":
        try:
            with open(path, encoding="utf-8") as handle:
                return {"ok": True, **json.load(handle)}
        except (OSError, ValueError, TypeError):
            return {"ok": False, "error": "There are no unsaved changes."}
    drafts = []  # draft_list, newest first
    folder = os.path.dirname(path)
    for file_name in os.listdir(folder) if os.path.isdir(folder) else []:
        if not file_name.endswith(".json"):
            continue
        try:
            with open(os.path.join(folder, file_name), encoding="utf-8") as handle:
                data = json.load(handle)
            drafts.append({"name": str(data["name"]), "where": str(data.get("where") or "cloud"), "saved": float(data["saved"])})
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return {"ok": True, "drafts": sorted(drafts, key=lambda d: -d["saved"])}


def _check_game(game) -> str:
    if not isinstance(game, dict) or game.get("format") != "pycmd-studio":
        return "That is not a Creator Studio game."
    if not isinstance(game.get("scenes"), list) or not game["scenes"]:
        return "A game needs at least one scene."
    return ""


def _game_call(name: str, body: dict, workspace: str) -> dict:
    if name == "games":
        cloud = _cloud_games() if body.get("cloud") else {"signed_in": None, "games": [], "used": 0}
        return {"ok": True, "games": _games(workspace), "cloud": cloud, "cloud_limit": CLOUD_LIMIT,
                "folder": "creator", "save_to": _setting(workspace, "save_to")}
    if name.startswith("draft_"):
        return _draft_call(name, body, workspace)
    if name == "game_load":
        where, game_name = body.get("where", "device"), str(body.get("name") or "")
        if where == "cloud":
            if not _exact(game_name):
                return {"ok": False, "error": "which game?"}
            reply = _cloud().file_get(f"{CLOUD_FOLDER}/{game_name}{GAME_EXT}")
            if reply.get("ok") is False:
                return {"ok": False, "error": str(reply.get("error") or "That game could not be fetched.")}
            text = reply.get("text")
        else:
            if game_name:
                path = _game_file(workspace, game_name) if game_name in _listed(workspace) else ""
            else:
                path = _inside(workspace, body.get("path", ""))
                if not path.lower().endswith((GAME_EXT, ".json")):
                    path = ""  # a path may only open a game file, never any file in the workspace
            if not path or not os.path.isfile(path):
                return {"ok": False, "error": f"There is no game called {game_name or body.get('path')}."}
            if os.path.getsize(path) > MAX_GAME_BYTES:
                return {"ok": False, "error": "That file is too big to be a game."}
            try:
                with open(path, "r", encoding="utf-8") as handle:
                    text = handle.read()
            except UnicodeDecodeError:
                return {"ok": False, "error": "That file is damaged - it is not a game any more."}
        try:
            game = json.loads(text or "")
        except ValueError:
            return {"ok": False, "error": "That file is damaged - it is not a game any more."}
        problem = _check_game(game)
        if problem:
            return {"ok": False, "error": problem}
        if game_name:
            game["name"] = game_name  # a renamed file keeps its old name inside
        return {"ok": True, "game": game}
    if name == "game_name":
        # what a save under this name would be called, and whether that replaces something - asked before anything is written
        where, asked, mine = body.get("where") or "device", str(body.get("name") or ""), str(body.get("mine") or "")
        sizes = _cloud_listing() if where == "cloud" else {n: os.path.getsize(_game_file(workspace, n)) for n in _listed(workspace)}
        if asked == mine and mine in sizes:
            return {"ok": True, "name": mine, "exists": "", "bytes": 0}
        final = (_cloud_name if where == "cloud" else _clean_name)(asked, "game")
        twin = _twin(list(sizes), final)
        if twin == mine:
            final, twin = twin or final, ""
        return {"ok": True, "name": final, "exists": twin, "bytes": sizes.get(twin, 0)}
    if name == "game_save":
        game = body.get("game")
        problem = _check_game(game)
        if problem:
            return {"ok": False, "error": problem}
        where = body.get("where") or "device"
        asked, mine = str(body.get("name") or game.get("name") or ""), str(body.get("mine") or "")
        # an existing game keeps its file's name exactly; only a new one is cleaned
        names = [] if where == "cloud" else _listed(workspace)
        if asked == mine and _exact(mine) and (where == "cloud" or mine in names):
            game_name = mine
        else:
            if where == "cloud":
                names = list(_cloud_listing(strict=True))
            clean = _cloud_name if where == "cloud" else _clean_name
            game_name = clean(asked, "game")
            twin = _twin(names, game_name)
            if twin and (twin == mine or body.get("replace") in (True, twin)):
                game_name = twin
            elif twin and body.get("unique"):
                base, number = game_name, 1
                while _twin(names, game_name):
                    number += 1
                    game_name = f"{base[:44]} {number}"
            elif twin:
                return {"ok": False, "exists": twin, "name": game_name, "error": f"There is already a game called {twin}."}
        game["name"] = game_name
        game["saved"] = int(time.time())
        text = json.dumps(game, separators=(",", ":"))
        size = len(text.encode("utf-8"))
        if where == "cloud":
            if size > CLOUD_LIMIT:
                return {"ok": False, "error": f"This game is {size // 1024} KB, more than all of cloud storage "
                                              f"({CLOUD_LIMIT // 1024} KB). Save it on the device instead."}
            reply = _cloud().file_put(f"{CLOUD_FOLDER}/{game_name}{GAME_EXT}", text.encode("utf-8"))
            if reply.get("ok") is False:
                return reply
            return {"ok": True, "where": "cloud", "name": game_name, "bytes": size}
        if size > MAX_GAME_BYTES:
            return {"ok": False, "error": f"This game is {size // (1024 * 1024)} MB; the limit is "
                                          f"{MAX_GAME_BYTES // (1024 * 1024)} MB. Use smaller pictures or sounds."}
        folder = _games_dir(workspace)
        os.makedirs(folder, exist_ok=True)
        path = _game_file(workspace, game_name)
        if not os.path.exists(path):
            if sum(1 for n in os.listdir(folder) if n.endswith(GAME_EXT)) >= MAX_GAMES:
                return {"ok": False, "error": f"That is {MAX_GAMES} games - delete one to make room."}
        else:
            _keep_version(workspace, "save" if game_name == mine else "before replacing")
        _write_text(path, text)
        return {"ok": True, "where": "device", "name": game_name, "bytes": size, "path": f"creator/{game_name}{GAME_EXT}"}
    if name == "game_delete":
        game_name = str(body.get("name") or "")
        if not _exact(game_name):
            return {"ok": False, "error": "which game?"}
        if body.get("where") == "cloud":
            return _cloud().file_delete(f"{CLOUD_FOLDER}/{game_name}{GAME_EXT}")
        if game_name not in _listed(workspace):
            return {"ok": False, "error": f"There is no game called {game_name}."}
        _keep_version(workspace, "before deleting")
        os.remove(_game_file(workspace, game_name))
        return {"ok": True}
    if name == "game_rename":
        old, wanted = str(body.get("name") or ""), str(body.get("to") or "")
        new = _clean_name(wanted, "")
        if body.get("where") == "cloud":
            return {"ok": False, "error": "A game in the cloud cannot be renamed - save it again under the new name."}
        names = _listed(workspace)
        if old not in names or not new:
            return {"ok": False, "error": "Nothing to rename."}
        if wanted == old:
            return {"ok": True, "name": old}
        if _twin([n for n in names if n != old], new):
            return {"ok": False, "error": f"There is already a game called {new}."}
        os.replace(_game_file(workspace, old), _game_file(workspace, new))
        return {"ok": True, "name": new}
    if name == "game_export":
        # The page builds a standalone .html (the player and the game in one
        # file); this only writes it where the Files tab will show it.
        html = str(body.get("html") or "")
        if "<html" not in html[:400].lower():
            return {"ok": False, "error": "nothing to export"}
        if len(html) > MAX_EXPORT:
            return {"ok": False, "error": "This game is too big to export as one file."}
        folder = _games_dir(workspace)
        kind = str(body.get("format") or "html")
        if kind in ("exe", "apk"):
            # 11.0.1: the same page inside a Windows program or an Android app (pycmd_export)
            import pycmd_export

            out = pycmd_export.export(html, str(body.get("name") or "game"), kind, folder)
            if out.get("ok"):
                out["path"] = "creator/" + out.pop("name")
                out.pop("file", None)
            return out
        file_name = _clean_name(body.get("name"), "game") + ".html"
        os.makedirs(folder, exist_ok=True)
        _write_text(os.path.join(folder, file_name), html)
        return {"ok": True, "path": f"creator/{file_name}", "bytes": len(html.encode("utf-8"))}
    if name == "game_reveal":
        # the PC: Explorer with the exported file selected
        target = os.path.join(_games_dir(workspace), os.path.basename(str(body.get("path") or "")))
        if os.name != "nt" or not os.path.isfile(target):
            return {"ok": False, "error": "Find it in Files › creator."}
        import subprocess

        subprocess.Popen(["explorer", "/select,", target])
        return {"ok": True}
    if name == "cloud_usage":
        info = _cloud_games()
        return {"ok": True, **info, "limit": CLOUD_LIMIT}
    return {"ok": False, "error": f"no Creator call '{name}'"}


# ---------------------------------------------------------------- retiring the plugin

def _legacy_plugin():
    try:
        import pycmd_plugins

        if not getattr(pycmd_plugins, "_plugins_dir", ""):
            return {}, ""  # the runtime was never pointed at a plugins folder: plugin_dir would be relative
        folder = pycmd_plugins.plugin_dir("pycmd.creator")
    except Exception:  # noqa: BLE001 - no plugin runtime here
        return {}, ""
    try:
        with open(os.path.join(folder, ".state.json"), "r", encoding="utf-8") as handle:
            data = json.load(handle)
        return (data if isinstance(data, dict) else {}), folder
    except FileNotFoundError:
        return {}, folder
    except (OSError, ValueError):
        return None, folder  # there is a state file, but it cannot be read


def retire_plugin(workspace: str) -> dict:
    """Moves projects and settings out of the old Creator plugin, then removes it."""
    state, folder = _legacy_plugin()
    if not folder or not os.path.isdir(folder):
        return {"ok": True, "retired": False}
    if state is None:
        # Somebody's projects are in a file that will not read. Keep a copy
        # next to the new store rather than deleting the only one.
        try:
            import shutil

            os.makedirs(os.path.dirname(_store_path(workspace)), exist_ok=True)
            shutil.copyfile(os.path.join(folder, ".state.json"),
                            os.path.join(os.path.dirname(_store_path(workspace)), "creator-plugin-state.damaged"))
        except OSError as error:
            return {"ok": False, "error": f"The old Creator's projects could not be kept: {error}"}
        state = {}
    moved = 0
    data = _read(workspace)
    rows = state.get("projects") if isinstance(state.get("projects"), dict) else {}
    for key, row in rows.items():
        if key not in data["projects"] and isinstance(row, dict):
            data["projects"][key] = row
            moved += 1
    # a plugin's own settings are kept under "__settings__" in its store
    old_settings = state.get("__settings__") if isinstance(state.get("__settings__"), dict) else {}
    for key in ("default_language", "open_after_save", "save_folder", "run_seconds"):
        if key in old_settings and key not in data["settings"]:
            data["settings"][key] = old_settings[key]
    if moved or old_settings:
        _write(workspace, data)
    try:
        import pycmd_plugins

        pycmd_plugins.unload("pycmd.creator")
        reply = json.loads(pycmd_plugins.remove("pycmd.creator"))
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": str(error), "moved": moved}
    return {"ok": bool(reply.get("ok", True)), "retired": True, "moved": moved}


# ---------------------------------------------------------------- the one entry point

def api(name: str, payload: str = "{}", workspace: str = "") -> str:
    try:
        body = json.loads(payload or "{}")
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    workspace = workspace or os.getcwd()
    try:
        if name == "run":  # may take seconds; never hold the lock while a program runs
            return json.dumps(_run(body, workspace))
        with _LOCK:
            return json.dumps(_call(name, body, workspace))
    except Exception as error:  # noqa: BLE001 - the page shows it
        if type(error).__name__ == "CloudError":  # already a sentence: "Sign in to use cloud storage."
            return json.dumps({"ok": False, "error": str(error), "cloud": True})
        return json.dumps({"ok": False, "error": f"{type(error).__name__}: {error}"})


def _run(body: dict, workspace: str) -> dict:
    built = blocks.compile_project(body.get("project") or {})
    if not built.get("ok"):
        return built
    stdin = str(body.get("input", "") or "").replace("\r\n", "\n")
    lines = stdin.split("\n") if stdin else []
    try:
        seconds = float(_setting(workspace, "run_seconds") or RUN_SECONDS)
    except (TypeError, ValueError):
        seconds = RUN_SECONDS
    if not 0.5 <= seconds <= 120:  # also catches nan and inf
        seconds = RUN_SECONDS if seconds != seconds or seconds < 0.5 else 120.0
    language = built["language"]
    if language == "python":
        result = run_python(built["code"], lines, seconds)
    elif language in ("c", "go", "rust", "pycmd"):
        result = run_builtin(built["code"], built["extension"])
    else:
        return {"ok": False, "error": f"{language} runs in the page, not here"}
    result["code"] = built["code"]
    result["problems"] = built.get("problems", [])
    return result


def _call(name: str, body: dict, workspace: str) -> dict:
    if name in ("games", "game_load", "game_name", "game_save", "game_delete", "game_rename", "game_export", "game_reveal",
                "cloud_usage") or name.startswith("draft_"):
        return _game_call(name, body, workspace)
    if name == "retire":
        return retire_plugin(workspace)
    if name == "settings":
        data = _read(workspace)
        changes = body.get("set") if isinstance(body.get("set"), dict) else {}
        changed = False
        for key, value in changes.items():
            if key in DEFAULT_SETTINGS and isinstance(value, (str, bool, int, float)) and len(str(value)) <= 200:
                data["settings"][key] = value
                changed = True
        if changed:
            _write(workspace, data)
        return {"ok": True, "settings": {**DEFAULT_SETTINGS, **data["settings"]}}
    if name == "languages":
        return {"ok": True, "total": len(blocks.BY_ID),
                "languages": [dict(row, blocks=len(blocks.BLOCKS[row["id"]])) for row in blocks.LANGUAGES]}
    if name == "catalogue":
        return blocks.catalogue(body.get("language", "python"))
    if name == "build":
        return blocks.compile_project(body.get("project") or {})
    if name == "projects":
        rows = _read(workspace)["projects"]
        listing = sorted((_summary(k, v) for k, v in rows.items()), key=lambda r: -r["saved"])
        return {"ok": True, "projects": listing, "max": MAX_PROJECTS}
    if name == "open_project":
        project_id = str(body.get("id", ""))
        row = _read(workspace)["projects"].get(project_id)
        return {"ok": True, "id": project_id, "project": row} if row else {"ok": False, "error": "no project with that id"}
    if name == "save_project":
        project = body.get("project")
        if not isinstance(project, dict):
            return {"ok": False, "error": "There is no project to save."}
        data = _read(workspace)
        rows = data["projects"]
        project_id = str(body.get("id") or "")
        if project_id and not re.fullmatch(r"[A-Za-z0-9_-]{1,40}", project_id):
            return {"ok": False, "error": "That is not a project id."}
        if project_id not in rows:  # a new project, whatever id the page brought along
            if len(rows) >= MAX_PROJECTS:
                return {"ok": False, "error": f"That is {MAX_PROJECTS} projects, which is the limit. Delete one to make room."}
            if not project_id:
                project_id = f"cr{int(time.time() * 1000) % 100000000}{len(rows)}"
                while project_id in rows:
                    project_id += "x"
        language = str(project.get("language") or "python")
        if language not in blocks.BLOCKS:
            return {"ok": False, "error": f"'{language}' is not one of the languages here."}
        if _count(project.get("blocks") if isinstance(project.get("blocks"), list) else []) > blocks.MAX_BLOCKS:
            return {"ok": False, "error": f"A project stops at {blocks.MAX_BLOCKS} blocks."}
        rows[project_id] = {"name": _clean_name(project.get("name")), "language": language,
                            "blocks": project["blocks"] if isinstance(project.get("blocks"), list) else [],
                            "file": str(project.get("file") or "")[:300],
                            "saved": int(time.time())}
        _write(workspace, data)
        return {"ok": True, "id": project_id, "project": _summary(project_id, rows[project_id])}
    if name == "delete_project":
        data = _read(workspace)
        row = data["projects"].pop(str(body.get("id", "")), None)
        if row is None:
            return {"ok": False, "error": "no project with that id"}
        _write(workspace, data)
        return {"ok": True, "name": row.get("name", "")}
    if name == "save_file":
        project = body.get("project") or {}
        built = blocks.compile_project(project)
        if not built.get("ok"):
            return built
        if not built["code"].strip():
            return {"ok": False, "error": "There are no blocks to save yet."}
        file_name = _clean_name(body.get("name") or project.get("name"), "untitled")
        if "." not in file_name:
            file_name += built["extension"]
        folder = str(body.get("folder") if body.get("folder") is not None else _setting(workspace, "save_folder") or "")
        relative = "/".join(p for p in (folder.replace("\\", "/").split("/") + [file_name]) if p and p not in (".", ".."))
        full = _inside(workspace, relative)
        if not full:
            return {"ok": False, "error": "That folder is outside the workspace."}
        if _inside(workspace, ".pycmd") and (full == _inside(workspace, ".pycmd") or
                                             full.startswith(_inside(workspace, ".pycmd") + os.sep)):
            return {"ok": False, "error": "That folder belongs to PyCmd itself - pick another."}
        os.makedirs(os.path.dirname(full), exist_ok=True)
        _write_text(full, built["code"], newline="\n")
        return {"ok": True, "path": relative, "full": full, "lines": built["lines"], "blocks": built["blocks"],
                "problems": built["problems"], "open": bool(_setting(workspace, "open_after_save"))}
    if name == "starter":
        language = str(body.get("language") or "").strip().lower()
        if language not in STARTERS:
            language = str(_setting(workspace, "default_language") or "python")
        if language not in STARTERS:
            language = "python"
        return {"ok": True, "project": json.loads(json.dumps(STARTERS[language])),
                "folder": str(_setting(workspace, "save_folder") or "")}
    if name == "from_code":
        code, language, path = body.get("code"), str(body.get("language") or ""), str(body.get("path") or "")
        if code is None and path:
            full = _inside(workspace, path)
            if not full or not os.path.isfile(full):
                return {"ok": False, "error": f"could not read {path}"}
            if os.path.getsize(full) > MAX_READ:
                return {"ok": False, "error": f"{path} is too big to turn into blocks."}
            with open(full, "r", encoding="utf-8", errors="replace") as handle:
                code = handle.read()
            if not language:
                extension = os.path.splitext(path)[1].lower()
                language = next((r["id"] for r in blocks.LANGUAGES if r["extension"] == extension), "python")
        if code is not None and len(str(code)) > MAX_READ:
            return {"ok": False, "error": "That is too much code to turn into blocks."}
        return blocks.blocks_from_code(language or "python", str(code or ""))
    if name == "workspace_files":
        wanted = {r["extension"] for r in blocks.LANGUAGES}
        found = []
        for root, dirs, files in os.walk(workspace):
            dirs[:] = [d for d in dirs if not d.startswith(".") and d not in ("node_modules", "__pycache__")]
            for file_name in files:
                if os.path.splitext(file_name)[1].lower() in wanted:
                    found.append(os.path.relpath(os.path.join(root, file_name), workspace).replace(os.sep, "/"))
                    if len(found) >= 300:
                        break
            if len(found) >= 300:
                break
        return {"ok": True, "files": sorted(found)}
    return {"ok": False, "error": f"no Creator call '{name}'"}


# ---------------------------------------------------------------- what a new project starts as

STARTERS = {
    "pycmd": {
        "name": "hello",
        "language": "pycmd",
        "blocks": [
            {"block": "pc.comment", "values": {"text": "built with blocks, in PyCmd"}},
            {"block": "pc.print", "values": {"text": "Hello from PyCmd"}},
            {"block": "pc.var", "values": {"name": "total", "value": "0"}},
            {"block": "pc.for_range", "values": {"var": "i", "from": "1", "to": "3"},
             "children": [
                 {"block": "pc.increase", "values": {"name": "total", "amount": "i"}},
             ]},
            {"block": "pc.print_labelled", "values": {"label": "total:", "value": "total"}},
        ],
    },
    "python": {
        "name": "hello",
        "language": "python",
        "blocks": [
            {"block": "py.comment", "values": {"text": "built with blocks"}},
            {"block": "py.print", "values": {"text": "Hello from PyCmd"}},
            {"block": "py.repeat", "values": {"var": "i", "times": "3"},
             "children": [
                 {"block": "py.print_value", "values": {"value": "i"}},
             ]},
        ],
    },
    "javascript": {
        "name": "hello",
        "language": "javascript",
        "blocks": [
            {"block": "js.comment", "values": {"text": "built with blocks"}},
            {"block": "js.log", "values": {"text": "Hello from PyCmd"}},
            {"block": "js.repeat", "values": {"var": "i", "times": "3"},
             "children": [
                 {"block": "js.log_value", "values": {"value": "i"}},
             ]},
        ],
    },
    "html": {
        "name": "index",
        "language": "html",
        "blocks": [
            {"block": "html.doctype"},
            {"block": "html.page", "values": {"lang": "en"}, "children": [
                {"block": "html.head", "children": [
                    {"block": "html.charset"},
                    {"block": "html.viewport"},
                    {"block": "html.title", "values": {"text": "My page"}},
                    {"block": "html.stylesheet", "values": {"href": "style.css"}},
                ]},
                {"block": "html.body", "children": [
                    {"block": "html.h1", "values": {"text": "Hello"}},
                    {"block": "html.p", "values": {"text": "Built out of blocks, on a phone."}},
                ]},
            ]},
        ],
    },
    "css": {
        "name": "style",
        "language": "css",
        "blocks": [
            {"block": "css.rule", "values": {"selector": "body"}, "children": [
                {"block": "css.background", "values": {"value": "#0B0F14"}},
                {"block": "css.color", "values": {"value": "#DCE3EC"}},
                {"block": "css.font_family", "values": {"value": "system-ui, sans-serif"}},
                {"block": "css.padding", "values": {"value": "32px"}},
            ]},
        ],
    },
    "markdown": {
        "name": "notes",
        "language": "markdown",
        "blocks": [
            {"block": "md.h1", "values": {"text": "Notes"}},
            {"block": "md.blank"},
            {"block": "md.text", "values": {"text": "Written by stacking blocks."}},
        ],
    },
    # The five added in 2.6.0. Each one is a whole program rather than a
    # fragment, because the first thing anybody does with a starter is press
    # Run, and a starter that does not run teaches the wrong lesson about
    # whether any of this works.
    "c": {
        "name": "hello",
        "language": "c",
        "blocks": [
            {"block": "c.include", "values": {"name": "stdio.h"}},
            {"block": "c.blank"},
            {"block": "c.main", "children": [
                {"block": "c.print", "values": {"text": "Hello from PyCmd"}},
                {"block": "c.int", "values": {"name": "total", "value": "0"}},
                {"block": "c.for", "values": {"name": "i", "from": "1", "to": "4"},
                 "children": [
                     {"block": "c.increase", "values": {"name": "total", "amount": "i"}},
                 ]},
                {"block": "c.print_labelled",
                 "values": {"label": "total:", "value": "total"}},
                {"block": "c.return_zero"},
            ]},
        ],
    },
    "go": {
        "name": "hello",
        "language": "go",
        "blocks": [
            {"block": "go.package"},
            {"block": "go.blank"},
            {"block": "go.import", "values": {"name": "fmt"}},
            {"block": "go.blank"},
            {"block": "go.main", "children": [
                {"block": "go.print", "values": {"text": "Hello from PyCmd"}},
                {"block": "go.short_number", "values": {"name": "total", "value": "0"}},
                {"block": "go.for", "values": {"name": "i", "from": "1", "to": "4"},
                 "children": [
                     {"block": "go.increase", "values": {"name": "total", "amount": "i"}},
                 ]},
                {"block": "go.print_labelled",
                 "values": {"label": "total:", "value": "total"}},
            ]},
        ],
    },
    "rust": {
        "name": "hello",
        "language": "rust",
        "blocks": [
            {"block": "rs.main", "children": [
                {"block": "rs.print", "values": {"text": "Hello from PyCmd"}},
                {"block": "rs.let_mut", "values": {"name": "total", "value": "0"}},
                {"block": "rs.for_range_inclusive",
                 "values": {"name": "i", "from": "1", "to": "3"},
                 "children": [
                     {"block": "rs.increase", "values": {"name": "total", "amount": "i"}},
                 ]},
                {"block": "rs.print_labelled",
                 "values": {"label": "total:", "value": "total"}},
            ]},
        ],
    },
    "shell": {
        "name": "hello",
        "language": "shell",
        "blocks": [
            {"block": "sh.shebang"},
            {"block": "sh.blank"},
            {"block": "sh.set", "values": {"name": "who", "value": "PyCmd"}},
            {"block": "sh.echo_labelled", "values": {"label": "Hello from", "name": "who"}},
            {"block": "sh.set_number", "values": {"name": "count", "value": "0"}},
            {"block": "sh.for_list", "values": {"name": "item", "items": "one two three"},
             "children": [
                 {"block": "sh.increase", "values": {"name": "count", "amount": "1"}},
             ]},
            {"block": "sh.echo_labelled", "values": {"label": "counted", "name": "count"}},
        ],
    },
    "json": {
        "name": "settings",
        "language": "json",
        "blocks": [
            {"block": "json.object", "children": [
                {"block": "json.text", "values": {"name": "name", "value": "My settings"}},
                {"block": "json.number", "values": {"name": "version", "value": "1"}},
                {"block": "json.bool", "values": {"name": "enabled", "value": "true"}},
                {"block": "json.named_array", "values": {"name": "tags"}, "children": [
                    {"block": "json.item_text", "values": {"value": "one"}},
                    {"block": "json.item_text", "values": {"value": "two"}},
                ]},
            ]},
        ],
    },
}
