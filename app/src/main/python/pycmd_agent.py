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

SYSTEM = """You are PyCmd Agent, built into the PyCmd app ({platform}). You help the user by using tools that control the app on their device: files in the workspace, Python, the Console (which runs shell commands, `pip`, `pcmd`, and every plugin's commands), Notes, Learn, cloud storage (450 KB), music (search free full songs, download, play, stop), Creator games, themes and the screen.

To use a tool, reply with ONLY one line like:
files_list({{"path": ""}})
(the tool's name, then its arguments as JSON in brackets; tool_name() if it needs none)
You will get the result, then continue. Use one tool at a time. When the task is done, or you need to ask something, reply in plain short words (no TOOL line). Never invent results. Prefer reading before changing. Be brief.
{mode}
Tools (name(args): what it does):
{tools}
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


def _extra(reg) -> None:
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
    core = tool_list(mode == "read", core_only=True)
    tools = "\n".join(f"{t['name']}({t['args']}): {t['about']}" for t in core)
    others = len(_registry().tools) - len(core)
    if others > 0:
        tools += f"\n...and {others} more tools (Learn, cloud, servers, packages, git, plugins' own tools...): call find_tools({{\"query\": \"words\"}}) to see them."
    custom = str(settings.get("custom") or "").strip()[:4000]
    return SYSTEM.format(platform=platform, mode=MODES[mode], tools=tools,
                         custom=("The user's own instructions:\n" + custom) if custom else "") + _budget(settings)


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


def chat(messages: list, settings: dict, platform: str = "Android") -> dict:
    cloud = _cloud()
    if not cloud.status().get("signed_in"):
        return {"ok": False, "signed_out": True, "error": "Sign in to your PyCmd account (Learn › Account) to use the agent."}
    history = [m for m in (messages or []) if isinstance(m, dict) and m.get("role") in ("user", "assistant", "tool")]
    sent = [{"role": "system", "content": _system(settings or {}, platform)}]
    recent = history[-MAX_HISTORY:]
    body = []
    for i, m in enumerate(recent):
        role = "user" if m["role"] == "tool" else m["role"]
        content = str(m.get("content") or "")
        if m["role"] == "tool":
            old = i < len(recent) - KEEP_FULL
            limit = OLD_RESULT if old else MAX_RESULT
            cut = content[:limit] + (f"\n...[{len(content) - limit} more characters cut]" if len(content) > limit else "")
            content = "Result of " + str(m.get("name") or "the tool") + ":\n" + cut
        body.append({"role": role, "content": content})
    # auto-compact: drop the oldest turns until the request fits
    while len(body) > 1 and sum(len(m["content"]) for m in body) + len(sent[0]["content"]) > MAX_CHARS:
        body.pop(0)
    if body and body[0]["role"] == "assistant":
        body.insert(0, {"role": "user", "content": "(Earlier messages were left out to save tokens.)"})
    sent.extend(body)
    try:
        code, reply = cloud._call("POST", "ai/chat", {"messages": sent}, token=cloud._signed_token(), allow=(429, 400, 502, 503))
    except Exception as error:  # noqa: BLE001 - offline, signed out
        return {"ok": False, "error": str(error)}
    if code != 200:
        usage = reply.get("usage") or {}
        return {"ok": False, "error": reply.get("error", "The AI did not answer."), "usage": reply.get("usage"),
                "limit": code == 429, "retry": code in (502, 503) and "binding" not in str(reply.get("error", "")),
                "reset_at": usage.get("reset_at", "")}
    text = reply.get("text", "")
    asked = _parse(text)
    result = {"ok": True, "text": text, "usage": reply.get("usage"), "tokens": reply.get("tokens", 0)}
    if asked:
        name, args = asked
        tool = _registry().tools.get(name)
        cut = text.find(name + "(")
        before = text[:cut].replace("TOOL", "").strip(" `\n") if cut > 0 else ""
        result.update(type="tool", tool=name, args=args, say=before,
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
