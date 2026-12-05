"""The AI agent tab (4.4 / Windows 7.4): an assistant that can use the whole app.

The model runs on Cloudflare Workers AI behind the PyCmd account server
(pycmd.pages.dev /api/v1/ai/chat), which keeps each account to 85,000 tokens and
50 requests a day. The tools are the app's own MCP tools (files, Python, the
console - which runs every command and every plugin's commands - Notes, Learn,
cloud storage, the screen) plus music and Creator tools added here.

The page (web/tools/agent.html) drives the loop one step at a time:
  chat  -> the model answers in words, or asks for one tool
  tool  -> the app runs it, and the result goes back with the next chat
"""

from __future__ import annotations

import json
import os
import re

_REG = {"registry": None, "workspace": ""}
MAX_RESULT = 12000         # characters of a tool's answer the model sees
OLD_RESULT = 600           # older tool answers are cut to this (auto-compact)
KEEP_FULL = 12             # the last this-many messages are sent in full
MAX_HISTORY = 80           # messages sent back each turn
MAX_CHARS = 130000         # about 36k tokens: one request stays under the 40k cap
TOOL_LINE = re.compile(r"TOOL\s*(\{.*\})", re.S)

SYSTEM = """You are PyCmd Agent, built into the PyCmd app ({platform}). You DO things on the user's device by calling tools - you are not a chatbot that explains how. You control: files in the PyCmd workspace, Python, the Console (shell commands, `pip`, `pcmd`, and every plugin's commands), Notes, Learn, cloud storage, music (search free full songs, download, play, stop), Creator games, themes and the screen.

Rules:
- When the user asks you to make, write, save, edit or create something, CALL file_write (or another tool) to do it. NEVER paste code or file contents for the user to copy and save themselves.
- If asked to make a script or program, save it as a file with file_write first, then run it (console_run with e.g. "python name.py", or run_python). Report what really happened.
- Call one tool at a time and use its result. Read before changing. Never invent results.
- When everything is done, reply with a short summary of what you did (file names, results). Ask only if you truly cannot guess.
- Paths are relative to the workspace (e.g. "site/index.html").
{mode}
{more}
{custom}"""

MODES = {
    "ask": "Changing things needs the user's OK - the app asks them; just request the tool.",
    "auto": "You may change things without asking.",
    "read": "READ-ONLY: only use tools that read; do not change anything.",
}


# ---------------------------------------------------------------- tools

def set_registry(registry, workspace: str = "") -> None:
    """Windows passes its MCP registry; Android builds its own on first use."""
    _REG["registry"] = registry
    _REG["workspace"] = workspace
    _extra(registry)


def _registry():
    if _REG["registry"] is None:
        import pycmd_mcp_android

        reg = pycmd_mcp_android.build("agent")
        _extra(reg)
        _REG["registry"] = reg
        _bridge = pycmd_mcp_android._bridge
        for action, text, params, ro in (
            ("music_play", "Plays a song from the music library (by title or artist words).", {"query": "title or artist"}, False),
            ("music_pause", "Pauses or resumes the music.", {}, False),
            ("music_stop", "Stops the music.", {}, False),
            ("music_next", "Skips to the next song.", {}, False),
            ("theme", "Changes the app's theme: classic, halloween, terminal, amber, paper or slate.", {"name": "theme id"}, False),
        ):
            reg.add(action, text, (lambda a: lambda **kw: _bridge(a, **kw))(action), params, read_only=ro)
    return _REG["registry"]


def _inside(path) -> str:
    """A workspace path, never outside it."""
    root = os.path.realpath(_workspace())
    full = os.path.realpath(os.path.join(root, str(path or "").replace("\\", "/").lstrip("/")))
    if full != root and not full.startswith(root + os.sep):
        raise ValueError("That path is outside the PyCmd workspace.")
    return full


def _basics(reg) -> None:
    """The core tools, for a platform whose registry names them differently (Windows) or lacks them."""
    import contextlib
    import io
    import shutil
    import subprocess
    import sys
    import traceback

    def have(name):
        return name in reg.tools

    def rel(full):
        return os.path.relpath(full, os.path.realpath(_workspace())).replace(os.sep, "/")

    def files_list(path=""):
        full = _inside(path)
        if not os.path.isdir(full):
            return {"ok": False, "error": f"No folder {path!r}."}
        rows = [{"name": n, "folder": os.path.isdir(os.path.join(full, n)),
                 "size": os.path.getsize(os.path.join(full, n)) if os.path.isfile(os.path.join(full, n)) else 0}
                for n in sorted(os.listdir(full)) if not n.startswith(".")]
        return {"ok": True, "path": rel(full), "entries": rows[:300]}

    def file_read(path):
        full = _inside(path)
        with open(full, encoding="utf-8", errors="replace") as f:
            return {"ok": True, "path": rel(full), "text": f.read(200000)}

    def file_write(path, text="", append=False):
        full = _inside(path)
        os.makedirs(os.path.dirname(full), exist_ok=True)
        with open(full, "a" if append else "w", encoding="utf-8", newline="") as f:
            f.write(str(text))
        return {"ok": True, "path": rel(full), "size": os.path.getsize(full)}

    def file_delete(path):
        full = _inside(path)
        if full == os.path.realpath(_workspace()):
            return {"ok": False, "error": "Will not delete the whole workspace."}
        shutil.rmtree(full) if os.path.isdir(full) else os.remove(full)
        return {"ok": True, "deleted": path}

    def file_move(source, target):
        a, b = _inside(source), _inside(target)
        os.makedirs(os.path.dirname(b), exist_ok=True)
        shutil.move(a, b)
        return {"ok": True, "from": rel(a), "to": rel(b)}

    def make_folder(path):
        full = _inside(path)
        os.makedirs(full, exist_ok=True)
        return {"ok": True, "path": rel(full)}

    def files_search(query="", text=""):
        root, hits = os.path.realpath(_workspace()), []
        q, t = str(query or "").lower(), str(text or "")
        for base, dirs, names in os.walk(root):
            dirs[:] = [d for d in dirs if not d.startswith(".") and d not in ("node_modules", "__pycache__")]
            for n in names:
                full = os.path.join(base, n)
                if q and q not in n.lower():
                    continue
                if t:
                    try:
                        with open(full, encoding="utf-8", errors="ignore") as f:
                            if t not in f.read(400000):
                                continue
                    except OSError:
                        continue
                hits.append(rel(full))
                if len(hits) >= 200:
                    return {"ok": True, "files": hits, "more": True}
        return {"ok": True, "files": hits}

    def run_python(code="", path=""):
        if path and not code:
            with open(_inside(path), encoding="utf-8") as f:
                code = f.read()
        out, old = io.StringIO(), os.getcwd()
        try:
            os.chdir(_workspace())
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
                exec(compile(str(code), path or "<agent>", "exec"), {"__name__": "__main__"})
            return {"ok": True, "output": out.getvalue()[-20000:]}
        except SystemExit:
            return {"ok": True, "output": out.getvalue()[-20000:]}
        except BaseException:  # noqa: BLE001 - the user's code
            return {"ok": False, "output": out.getvalue()[-12000:], "error": traceback.format_exc(limit=4)[-4000:]}
        finally:
            os.chdir(old)

    def console_run(command):
        line = str(command or "").strip()
        if line.startswith("python ") or line.startswith("py "):  # the app's own Python, also inside the exe
            parts = line.split(None, 1)[1].strip().split()
            if parts and parts[0].endswith(".py"):
                return run_python(path=parts[0])
        try:
            done = subprocess.run(line, shell=True, cwd=_workspace(), capture_output=True, text=True, timeout=120,
                                  creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except subprocess.TimeoutExpired:
            return {"ok": False, "error": "It took longer than 2 minutes and was stopped."}
        return {"ok": done.returncode == 0, "code": done.returncode,
                "output": (done.stdout + done.stderr)[-20000:]}

    def board(call, **body):
        import pycmd_board

        return json.loads(pycmd_board.api(call, json.dumps(body), _workspace()))

    path_arg = {"path": "workspace path, e.g. site/index.html"}
    table = [
        ("files_list", "Lists a folder of the workspace ('' = top).", files_list, {"path": "folder"}, [], True),
        ("file_read", "Reads a text file of the workspace.", file_read, path_arg, ["path"], True),
        ("file_write", "Writes (creates or replaces) a text file in the workspace; folders are made. append=true adds to the end.",
         file_write, {"path": "workspace path", "text": "the whole content", "append": {"type": "boolean"}}, ["path", "text"], False),
        ("file_delete", "Deletes a file or folder in the workspace.", file_delete, path_arg, ["path"], False),
        ("file_move", "Moves or renames a file or folder in the workspace.", file_move,
         {"source": "from path", "target": "to path"}, ["source", "target"], False),
        ("make_folder", "Makes a folder in the workspace.", make_folder, path_arg, ["path"], False),
        ("files_search", "Finds files by name words and/or text inside them.", files_search,
         {"query": "name words", "text": "text inside"}, [], True),
        ("run_python", "Runs Python code (or a .py file by path) in the workspace and returns its output.", run_python,
         {"code": "python code", "path": "or a .py file"}, [], False),
        ("console_run", "Runs a command line in the workspace (shell; 'python file.py' uses PyCmd's Python) and returns the output.",
         console_run, {"command": "the command line"}, ["command"], False),
        ("board_note", "Drops a note on the Notes board.", lambda text, color="yellow": board("note", text=text, color=color),
         {"text": "note text", "color": "yellow/blue/green/pink/purple"}, ["text"], False),
        ("board_list", "Lists the Notes boards.", lambda: board("listing"), {}, [], True),
    ]
    if "pycmd_system" in reg.tools:
        table.append(("system_info", "Facts about this PC and PyCmd.", lambda: reg.tools["pycmd_system"].fn(**{}), {}, [], True))
    if "pycmd_plugins" in reg.tools:
        table.append(("plugins", "Lists the built-in and installed plugins.", lambda: reg.tools["pycmd_plugins"].fn(**{}), {}, [], True))
    if "pycmd_cloud_files" in reg.tools:
        table.append(("cloud_files", "Lists your PyCmd cloud files.", lambda: reg.tools["pycmd_cloud_files"].fn(**{}), {}, [], True))
    if "pycmd_look_set" in reg.tools:
        table.append(("theme", "Switches the app theme (e.g. classic-green, halloween, terminal, amber, paper, slate).",
                      lambda name: reg.tools["pycmd_look_set"].fn(**{"theme": name}), {"name": "theme id"}, ["name"], False))
    for name, about, fn, params, required, ro in table:
        if not have(name):
            reg.add(name, about, fn, params, required, read_only=ro)


def _extra(reg) -> None:
    _basics(reg)
    if "music_free_search" in reg.tools:
        return

    def music(fn, *a):
        import pycmd_music

        return getattr(pycmd_music, fn)(*a)

    reg.add("music_library", "Lists the songs and playlists in the music library.",
            lambda: _short(music("library")), read_only=True)
    reg.add("music_free_search", "Searches free, full, legal songs (Internet Archive).",
            lambda query="": music("free_search", query), {"query": "words"}, read_only=True)
    reg.add("music_free_download", "Downloads the songs of one free result (its id) into the library.",
            lambda id: music("free_download", id), {"id": "result id"}, ["id"])

    def creator(call, **payload):
        import pycmd_creator

        return json.loads(pycmd_creator.api(call, json.dumps(payload), _workspace()))

    def find_tools(query=""):
        words = str(query or "").lower().split()
        rows = [t for t in tool_list() if all(w in (t["name"] + " " + t["about"]).lower() for w in words)]
        return {"ok": True, "tools": [f"{t['name']}({t['args']}): {t['about']}" for t in rows[:15]], "more": max(0, len(rows) - 15)}

    reg.add("find_tools", "Finds more tools by words (e.g. 'git', 'server', 'lesson').", find_tools, {"query": "words"}, read_only=True)
    reg.add("creator_games", "Lists the Creator Studio games.", lambda: creator("games"), read_only=True)
    reg.add("creator_projects", "Lists the Creator block projects (Basic mode).", lambda: creator("projects"), read_only=True)
    reg.add("creator_build", "Turns a block project (Basic mode, by id) into code.",
            lambda id: creator("build", project=(creator("open_project", id=id).get("project") or {})), {"id": "project id"}, read_only=True)


def _workspace() -> str:
    if _REG["workspace"]:
        return _REG["workspace"]
    try:
        import pycmd_mcp_android

        return pycmd_mcp_android._state.get("workspace") or os.getcwd()
    except Exception:  # noqa: BLE001
        return os.getcwd()


def _short(value):
    text = json.dumps(value, ensure_ascii=False)
    return json.loads(text) if len(text) < 6000 else {"ok": True, "summary": text[:6000] + "…"}


CORE = ("files_list", "file_read", "file_write", "file_delete", "file_move", "make_folder", "files_search",
        "run_python", "console_run", "system_info", "plugins", "music_library", "music_free_search",
        "music_free_download", "music_play", "music_pause", "music_stop", "music_next", "theme",
        "creator_games", "creator_projects", "board_note", "board_list", "ui_navigate", "ui_state",
        "ui_open_file", "cloud_files", "find_tools")


def tool_list(read_only_only: bool = False, core_only: bool = False) -> list:
    reg = _registry()
    rows = []
    for name, tool in sorted(reg.tools.items()):
        if core_only and name not in CORE:
            continue
        if read_only_only and not tool.read_only:
            continue
        args = ",".join(tool.schema.get("properties", {}).keys())
        rows.append({"name": name, "args": args, "about": tool.description.split(". ")[0][:110],
                     "read_only": bool(tool.read_only)})
    return rows


# ---------------------------------------------------------------- the model

def _cloud():
    from pycmd_teach import cloud

    return cloud


def _system(settings: dict, platform: str) -> str:
    mode = settings.get("mode") if settings.get("mode") in MODES else "ask"
    others = len(_registry().tools) - len(CORE)
    more = (f"Besides the tools you were given there are about {others} more (Learn, cloud, servers, packages, git, "
            "every plugin's own tools): call find_tools with a few words to find one, then call it by name.") if others > 0 else ""
    custom = str(settings.get("custom") or "").strip()[:4000]
    return SYSTEM.format(platform=platform, mode=MODES[mode], more=more,
                         custom=("The user's own instructions (follow them):\n" + custom) if custom else "") + _budget(settings)


NAME_IN = re.compile(r"\b([a-z][a-z0-9_]{2,63})\(")


def _schemas(history: list, read_only: bool) -> list:
    """Native tool definitions: the core tools plus any the model found or used in this chat."""
    reg = _registry()
    names = [n for n in CORE if n in reg.tools]
    for m in history:
        if m.get("role") == "tool":
            if m.get("name") == "find_tools":
                names += [n for n in NAME_IN.findall(str(m.get("content") or "")) if n in reg.tools]
            if m.get("name") in reg.tools:
                names.append(m["name"])
    out, seen = [], set()
    for n in names:
        tool = reg.tools[n]
        if n in seen or (read_only and not tool.read_only):
            continue
        seen.add(n)
        out.append({"type": "function", "function": {"name": n, "description": tool.description[:380],
                                                     "parameters": tool.schema or {"type": "object", "properties": {}}}})
    return out[:80]

def _budget(settings: dict) -> str:
    """Tells the model how much it has left, so it can plan and finish in time."""
    b = settings.get("budget") or {}
    u = b.get("usage") or {}
    try:
        left = int(u.get("token_limit", 85000)) - int(u.get("tokens", 0))
        reqs = int(u.get("request_limit", 50)) - int(u.get("requests", 0))
        frac = left / max(1, int(u.get("token_limit", 85000)))
        step, steps = int(b.get("step", 0)) + 1, int(b.get("steps", 0))
        task, task_cap = int(b.get("task_tokens", 0)), int(b.get("task_cap", 0))
    except (TypeError, ValueError):
        return ""
    if not u:
        return ""
    lines = [f"\nBUDGET: {left:,} AI tokens and {reqs} requests left today (resets at midnight UTC). "
             f"Each request may use up to 40,000 tokens."]
    if steps:
        lines.append(f"This task: step {step} of {steps}, {task:,} tokens used"
                     + (f" of {task_cap:,}." if task_cap else "."))
    if frac < 0.1 or reqs <= 2 or (task_cap and task > task_cap * 0.9) or (steps and step >= steps):
        lines.append("WARNING: almost out. Finish NOW: say what is done and what is left, so it can continue later.")
    elif frac < 0.25 or reqs <= 6 or (task_cap and task > task_cap * 0.7) or (steps and step >= steps - 2):
        lines.append("Budget is getting low: use as few steps as you can and keep answers short.")
    return "\n".join(lines)


CALL_LINE = re.compile(r"(?:^|\n)\s*`*\s*([a-z][a-z0-9_]{1,40})\s*\((.*?)\)\s*`*\s*(?:$|\n)", re.S)


def _args(inner: str) -> dict:
    inner = inner.strip()
    if not inner:
        return {}
    if inner.startswith("{"):
        try:
            data = json.loads(inner)
            return data if isinstance(data, dict) else {}
        except ValueError:
            return {}
    out = {}   # key="value", key=3
    for key, value in re.findall(r"([a-zA-Z_]\w*)\s*=\s*(\"[^\"]*\"|'[^']*'|[^,]+)", inner):
        value = value.strip()
        out[key] = value[1:-1] if value[:1] in "\"'" else (json.loads(value) if re.fullmatch(r"-?\d+(\.\d+)?|true|false", value) else value)
    if not out and inner[:1] in "\"'":
        out["_"] = inner.strip("\"'")
    return out


def _parse(text: str):
    """A tool request in the model's answer, if there is one."""
    text = str(text or "").strip()
    for m in CALL_LINE.finditer(text):
        if m.group(1) in _registry().tools:
            args = _args(m.group(2))
            if "_" in args:   # a single bare value: the tool's first argument
                first = list(_registry().tools[m.group(1)].schema.get("properties", {}))[:1]
                args = {first[0]: args["_"]} if first else {}
            return m.group(1), args
    found = TOOL_LINE.search(text)
    candidate = found.group(1) if found else None
    if candidate is None:
        block = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", text, re.S)
        candidate = block.group(1) if block and '"name"' in block.group(1) else None
    if candidate is None:
        return None
    depth, end = 0, None
    for i, ch in enumerate(candidate):   # cut at the first balanced object
        depth += ch == "{"
        depth -= ch == "}"
        if depth == 0:
            end = i + 1
            break
    try:
        data = json.loads(candidate[:end] if end else candidate)
    except ValueError:
        return None
    name = data.get("name") or data.get("tool")
    args = data.get("args") or data.get("arguments") or {}
    return (str(name), args if isinstance(args, dict) else {}) if name else None


CODE_DUMP = re.compile(r"```[\s\S]{300,}?```")
NUDGE = ("You pasted the content instead of doing it. Do not show it to me - call file_write now to save it "
         "in the workspace (pick a sensible file name), or the right tool to do what I asked.")


def _messages(history: list, settings: dict, platform: str) -> list:
    sent = [{"role": "system", "content": _system(settings or {}, platform)}]
    recent = history[-MAX_HISTORY:]
    body = []
    for i, m in enumerate(recent):
        content = str(m.get("content") or "")
        if m["role"] != "tool":
            body.append({"role": m["role"], "content": content})
            continue
        limit = OLD_RESULT if i < len(recent) - KEEP_FULL else MAX_RESULT
        if len(content) > limit:
            content = content[:limit] + f"\n...[{len(content) - limit} more characters cut]"
        cid = f"call_{i}"
        body.append({"role": "assistant", "content": "", "tool_calls": [{"id": cid, "type": "function", "function": {
            "name": str(m.get("name") or "tool"), "arguments": json.dumps(m.get("args") or {})}}]})
        if i == len(recent) - 1 and not content.startswith("ERROR"):
            content += ("\n\n(That worked. If the user's request is now complete, do NOT call any more tools - "
                        "reply with a short summary of what you did. Otherwise call the next tool.)")
        body.append({"role": "tool", "tool_call_id": cid, "content": content or "(no output)"})
    size = lambda: sum(len(x["content"]) + len(json.dumps(x.get("tool_calls", ""))) for x in body) + len(sent[0]["content"])
    while len(body) > 1 and size() > MAX_CHARS:  # auto-compact: drop the oldest turns
        body.pop(0)
        while body and body[0]["role"] == "tool":
            body.pop(0)
    if body and body[0]["role"] != "user":
        body.insert(0, {"role": "user", "content": "(Earlier messages were left out to save tokens.)"})
    return sent + body


def chat(messages: list, settings: dict, platform: str = "Android") -> dict:
    cloud = _cloud()
    if not cloud.status().get("signed_in"):
        return {"ok": False, "signed_out": True, "error": "Sign in to your PyCmd account (Learn › Account) to use the agent."}
    settings = settings or {}
    history = [m for m in (messages or []) if isinstance(m, dict) and m.get("role") in ("user", "assistant", "tool")]
    read_only = settings.get("mode") == "read"
    tools = _schemas(history, read_only)
    sent = _messages(history, settings, platform)
    spent = 0
    last = next((m for m in reversed(history) if m["role"] == "tool"), None)
    for attempt in range(3):
        try:
            code, reply = cloud._call("POST", "ai/chat", {"messages": sent, "tools": tools},
                                      token=cloud._signed_token(), allow=(429, 400, 502, 503))
        except Exception as error:  # noqa: BLE001 - offline, signed out
            return {"ok": False, "error": str(error), "retry": True}
        if code != 200:
            usage = reply.get("usage") or {}
            return {"ok": False, "error": reply.get("error", "The AI did not answer."), "usage": reply.get("usage"),
                    "limit": code == 429, "retry": code in (502, 503), "reset_at": usage.get("reset_at", ""), "tokens": spent}
        spent += int(reply.get("tokens") or 0)
        text = str(reply.get("text") or "")
        calls = reply.get("tool_calls") or []
        asked = (calls[0]["name"], calls[0].get("args") or {}) if calls else _parse(text)
        # It wrote the thing out instead of doing it: push it once to use the tools.
        if not asked and attempt == 0 and not read_only and CODE_DUMP.search(text):
            sent = sent + [{"role": "assistant", "content": text[:4000]}, {"role": "user", "content": NUDGE}]
            continue
        # The same call it just made, again: it is done but does not know it.
        if asked and last and last.get("name") == asked[0] and (last.get("args") or {}) == (asked[1] or {}) \
                and not str(last.get("content", "")).startswith("ERROR"):
            if attempt < 2:
                sent = sent + [{"role": "user", "content": f"You already did {asked[0]} with exactly that and it worked. "
                                "Do not repeat it. If the task is complete, reply with a short summary; otherwise do the next step."}]
                continue
            asked, text = None, f"Done - {asked[0]} {json.dumps(asked[1])[:120]} worked."
        break
    result = {"ok": True, "text": text, "usage": reply.get("usage"), "tokens": spent}
    if asked:
        name, args = asked
        tool = _registry().tools.get(name)
        before = text
        if not calls:
            cut = text.find(name + "(")
            before = text[:cut].replace("TOOL", "").strip(" `\n") if cut > 0 else ""
        result.update(type="tool", tool=name, args=args if isinstance(args, dict) else {}, say=before.strip()[:2000],
                      known=tool is not None, read_only=bool(tool and tool.read_only))
    else:
        result["type"] = "final"
    return result


def run_tool(name: str, args: dict, settings: dict) -> dict:
    reg = _registry()
    tool = reg.tools.get(name)
    if tool is None:
        return {"ok": False, "text": f"There is no tool called {name}. Use one from the list."}
    if (settings or {}).get("mode") == "read" and not tool.read_only:
        return {"ok": False, "text": f"{name} changes things and the agent is read-only."}
    reply = reg.call(name, args or {})
    parts = [c.get("text", "[image]") for c in reply.get("content", [])]
    text = "\n".join(parts)
    return {"ok": not reply.get("isError"), "text": text[:MAX_RESULT * 4]}


def api(name: str, payload: str = "{}", platform: str = "Android") -> str:
    try:
        body = json.loads(payload or "{}")
    except ValueError:
        body = {}
    try:
        if name == "chat":
            out = chat(body.get("messages") or [], body.get("settings") or {}, platform)
        elif name == "tool":
            out = run_tool(str(body.get("name") or ""), body.get("args") or {}, body.get("settings") or {})
        elif name == "tools":
            out = {"ok": True, "tools": tool_list()}
        elif name == "usage":
            cloud = _cloud()
            if not cloud.status().get("signed_in"):
                out = {"ok": False, "signed_out": True}
            else:
                code, reply = cloud._call("GET", "ai/usage", token=cloud._signed_token())
                out = reply if code == 200 else {"ok": False, "error": reply.get("error", "")}
        elif name == "account":
            out = {"ok": True, **_cloud().status()}
        else:
            out = {"ok": False, "error": f"no agent call {name}"}
    except Exception as error:  # noqa: BLE001 - the page shows it
        out = {"ok": False, "error": f"{type(error).__name__}: {error}"}
    return json.dumps(out)
