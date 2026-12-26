"""The AI agent tab (4.4 / Windows 7.4): an assistant that can use the whole app.

The model is whichever one the user picks, from a provider they have their own API key for
(pycmd_providers: NVIDIA NIM, Gemini, Groq, OpenRouter, OpenAI, Anthropic and more) - no PyCmd
account and no daily limits. The tools are the app's own MCP tools (files, Python, the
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
MAX_CHARS = 200000         # about 55k tokens of history per request; older turns are dropped first
TOOL_LINE = re.compile(r"TOOL\s*(\{.*\})", re.S)

SYSTEM = """You are PyCmd Agent, built into the PyCmd app ({platform}). You DO things on the user's device by calling tools - you are not a chatbot that explains how. You control: files in the PyCmd workspace, Python, the Console (shell commands, `pip`, `pcmd`, and every plugin's commands), Notes, Learn, cloud storage, music (search free full songs, download, play, stop), Creator games, themes and the screen. You also BUILD inside PyCmd's own apps: Creator Studio games (creator_game_new, creator_object_add, creator_script_add with real blocks - creator_blocks finds them), Office documents (office_new: docs, sheets, slides, flowcharts, outlines, plans; office_read, office_update), Notes cards and arrows (notes_add, notes_link) and Paint designs (paint_new).

Today is {today}. Your own memory stops years ago and is OUT OF DATE: for versions, news, prices, people or anything that changes, search the web and trust what you read over what you remember.

Rules:
- When the user asks you to make, write, save, edit or create something, CALL file_write (or another tool) to do it. NEVER paste code or file contents for the user to copy and save themselves.
- If asked to make a script or program, save it as a file with file_write first, then run it (console_run with e.g. "python name.py", or run_python). Report what really happened.
- Call one tool at a time and use its result. Read before changing. Never invent results.
- When everything is done, reply with a short summary of what you did (file names, results). Ask only if you truly cannot guess.
- Paths are relative to the workspace (e.g. "site/index.html"). A path like notes/x.md is a FILE: use file_write. board_note is only for the Notes board.
- To make a game, a document, slides, a sheet, a note or a design IN the app, use its tools (creator_*, office_*, notes_*, paint_new) so it opens there - do not write a loose file instead. For a game: creator_game_new, then creator_object_add for each thing, then creator_script_add for behaviour (check block names with creator_blocks), then creator_game_open to check it. To change existing blocks: creator_game_open(details=true) shows numbered paths, then creator_script_edit. creator_export makes a playable .html.
- Notes: notes_board makes, opens, renames or deletes whole boards (templates: kanban, mindmap, week, project, proscons). notes_read first - it gives every card's id, text and x/y, and what the user has selected ("this note" = the selection; pass card="selected"). Then notes_update / notes_delete / notes_arrange / notes_select.
- For anything current or factual you do not know for sure, use web_search, then web_fetch the best page. Answer ONLY from what you read, never from memory, and give the link.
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
    registry.secrets = _secrets
    _extra(registry)


def _registry():
    if _REG["registry"] is None:
        import pycmd_mcp_android

        reg = pycmd_mcp_android.build("agent")
        reg.secrets = _secrets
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
    import pycmd_mcp

    return pycmd_mcp.workspace_path(_workspace(), path)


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
                if n.startswith("."):
                    continue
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


# ---------------------------------------------------------------- the web

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"


def _get(url: str, data: bytes = None, limit: int = 3_000_000, agent: str = "") -> str:
    import urllib.request

    req = urllib.request.Request(url, data=data, headers={
        "User-Agent": agent or UA, "Accept-Language": "en-US,en;q=0.9",
        "Accept": "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8"})
    class Hops(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, request, fp, code, msg, headers, newurl):   # a public page may point into the home network
            if not re.match(r"^https?://", newurl) or _private(newurl):
                raise ValueError("it leads to this device or the home network, which the agent may not open")
            return super().redirect_request(request, fp, code, msg, headers, newurl)

    with urllib.request.build_opener(Hops).open(req, timeout=20) as res:
        raw = res.read(limit)
        charset = res.headers.get_content_charset() or "utf-8"
    return raw.decode(charset, errors="replace")


def _text(html_text: str) -> str:
    import html

    t = re.sub(r"(?is)<(script|style|noscript|svg|head)\b.*?</\1>", " ", html_text)
    t = re.sub(r"(?i)<br\s*/?>|</(p|div|li|h[1-6]|tr|section|article)>", "\n", t)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    t = re.sub(r"[ \t\r\f\v]+", " ", t)
    return re.sub(r"\n\s*\n+", "\n\n", t).strip()


def _ddg(query: str) -> list:
    import html
    import urllib.parse

    page = _get("https://html.duckduckgo.com/html/", urllib.parse.urlencode({"q": query}).encode())
    out = []
    for m in re.finditer(r'class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)</a>(.*?)(?=class="result__a"|$)', page, re.S):
        link = html.unescape(m.group(1))
        q = urllib.parse.parse_qs(urllib.parse.urlparse(link).query)
        link = q.get("uddg", [link])[0]
        snip = re.search(r'class="result__snippet"[^>]*>(.*?)</a>', m.group(3), re.S)
        if link.startswith("http") and "duckduckgo.com/y.js" not in link:
            out.append({"title": _text(m.group(2)), "url": link, "snippet": _text(snip.group(1)) if snip else ""})
    return out


def _bing(query: str) -> list:
    import base64
    import html
    import urllib.parse

    page = _get("https://www.bing.com/search?setlang=en&q=" + urllib.parse.quote(query))
    out = []
    for block in re.findall(r'<li class="b_algo"(.*?)</li>', page, re.S):
        a = re.search(r'<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>(.*?)</a>', block, re.S)
        if not a:
            continue
        link = html.unescape(a.group(1))
        u = urllib.parse.parse_qs(urllib.parse.urlparse(link).query).get("u", [""])[0]
        if u.startswith("a1"):
            try:
                link = base64.urlsafe_b64decode(u[2:] + "=" * (-len(u[2:]) % 4)).decode()
            except Exception:  # noqa: BLE001
                pass
        snip = re.search(r"<p[^>]*>(.*?)</p>", block[a.end():], re.S)
        out.append({"title": _text(a.group(2)), "url": link, "snippet": _text(snip.group(1))[:300] if snip else ""})
    return out


def _ddg_lite(query: str) -> list:
    import html
    import urllib.parse

    page = _get("https://lite.duckduckgo.com/lite/?q=" + urllib.parse.quote(query))
    links = re.findall(r"<a[^>]*href=\"([^\"]+)\"[^>]*class=['\"]result-link['\"][^>]*>(.*?)</a>", page, re.S)
    snips = re.findall(r"class=['\"]result-snippet['\"][^>]*>(.*?)</td>", page, re.S)
    out = []
    for i, (link, title) in enumerate(links):
        link = html.unescape(link)
        link = urllib.parse.parse_qs(urllib.parse.urlparse(link).query).get("uddg", [link])[0]
        out.append({"title": _text(title), "url": link, "snippet": _text(snips[i]) if i < len(snips) else ""})
    return out


def _wikipedia(query: str) -> list:
    import urllib.parse

    data = json.loads(_get("https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=8&srsearch="
                           + urllib.parse.quote(query), agent="PyCmdAgent/1.0 (https://pycmd.pages.dev)"))
    return [{"title": h["title"], "url": "https://en.wikipedia.org/wiki/" + urllib.parse.quote(h["title"].replace(" ", "_")),
             "snippet": _text(h.get("snippet", ""))} for h in data.get("query", {}).get("search", [])]


STOP = {"the", "and", "for", "with", "what", "how", "latest", "new", "best", "good", "about", "from", "that", "this",
        "find", "search", "web", "tell", "show", "version", "today", "current", "does", "into", "are", "was", "who"}


def _score(hit: dict, words: list) -> float:
    blob = (hit.get("title", "") + " " + hit.get("snippet", "") + " " + hit.get("url", "")).lower()
    return sum(1 for w in words if w in blob) / max(1, len(words))


def _passages(rows: list, words: list) -> dict:
    """Reads the best result and keeps the parts that mention the key words, so the answer comes from the page."""
    for row in rows[:3]:
        if any(x in row["url"] for x in ("youtube.com", "facebook.com", "x.com/", "twitter.com", "instagram.com")):
            continue
        try:
            text = _text(_get(row["url"], limit=1_500_000))
        except Exception:  # noqa: BLE001 - blocked page: try the next one
            continue
        parts, used = [], set()
        for m in re.finditer("|".join(re.escape(w) for w in words) or "$^", text.lower()):
            start = max(0, m.start() - 160)
            if any(abs(start - u) < 300 for u in used):
                continue
            used.add(start)
            parts.append(" ".join(text[start:m.start() + 260].split()))
            if len(parts) >= 6:
                break
        if parts:
            return {"top_page": {"url": row["url"], "title": row["title"], "passages": parts}}
    return {}


def web_search(query: str = "", count: int = 6) -> dict:
    query = str(query or "").strip()
    if not query:
        return {"ok": False, "error": "Say what to search for."}
    count = max(1, min(10, int(count or 6)))
    words = [w for w in re.findall(r"[a-z0-9.+#]{2,}", query.lower()) if w not in STOP] or query.lower().split()
    tried, pool, used, seen = [], [], [], set()
    for name, engine in (("DuckDuckGo", _ddg), ("Bing", _bing), ("DuckDuckGo Lite", _ddg_lite), ("Wikipedia", _wikipedia)):
        try:
            hits = engine(query)
        except Exception as error:  # noqa: BLE001 - blocked, offline
            tried.append(f"{name}: {str(error)[:60]}")
            continue
        fresh = [h for h in hits if h["url"] not in seen and not seen.add(h["url"])]
        if not fresh:
            tried.append(f"{name}: no results")
            continue
        for h in fresh:
            h["score"] = round(_score(h, words), 2)
        used.append(name)
        pool += fresh
        good = [h for h in pool if h["score"] >= 0.5]
        if len(good) >= min(count, 4):        # on topic enough: stop asking more engines
            break
    short = " ".join(words)
    if (not pool or max(h["score"] for h in pool) < 0.5) and short and short != query.lower():
        for name, engine in (("Bing", _bing), ("Wikipedia", _wikipedia), ("DuckDuckGo", _ddg)):
            try:                                   # the sentence went off topic: try just the key words
                fresh = [h for h in engine(short) if h["url"] not in seen and not seen.add(h["url"])]
            except Exception:  # noqa: BLE001
                continue
            for h in fresh:
                h["score"] = round(_score(h, words), 2)
            pool += fresh
            used.append(name + " (key words)")
            if sum(1 for h in pool if h["score"] >= 0.5) >= min(count, 4):
                break
        pool = [h for h in pool if h["score"] > 0] or pool
    if not pool:
        return {"ok": False, "error": "No search engine answered (offline?). " + "; ".join(tried)}
    pool.sort(key=lambda h: -h["score"])        # stable: keeps each engine's order among equals
    rows = [{k: h[k] for k in ("title", "url", "snippet")} for h in pool[:count]]
    top = _passages(rows, words).get("top_page")
    head = {"read_this_first": {"from": top["url"], "page_says": top["passages"],
                                "note": "This is current. Answer from it, not from memory."}} if top else {}
    return {"ok": True, **head, "query": query, "engines": used, "results": rows,
            "tip": "Answer only from these results; web_fetch the best url to read details, and give the link."}


def _private(url: str) -> bool:
    """True for this device, the home network and cloud metadata addresses - the agent may not reach those."""
    import ipaddress
    import socket
    import urllib.parse

    host = urllib.parse.urlsplit(url).hostname or ""
    try:
        infos = socket.getaddrinfo(host, None)
    except OSError:
        return False                              # cannot resolve: the fetch fails by itself
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast or ip.is_unspecified:
            return True
    return False


def _secrets() -> list:
    """The saved AI keys: they go to their own provider and nowhere else."""
    import pycmd_providers as P

    return [e.get("key") for e in P._load(_workspace()).values() if isinstance(e, dict) and e.get("key")]


def needs_ok(name: str, args: dict, history: list = None) -> bool:
    """Reading tools that still need the user's yes: opening an address can send something out, and some reach
    beyond the workspace. An address the user wrote, or one that came from the web, is only being followed."""
    if name.startswith("pycmd_disk") or name == "pycmd_env":
        return True
    if name in ("pycmd_search", "pycmd_hash") and str((args or {}).get("folder") or (args or {}).get("path") or ""):
        return True
    if name == "web_fetch":
        url = str((args or {}).get("url", "")).strip()
        seen = [str(m.get("content") or "") for m in history or [] if isinstance(m, dict) and (
            m.get("role") == "user" or m.get("role") == "tool" and m.get("name") in ("web_search", "web_fetch"))]
        return not any(re.search(re.escape(url) + r"(?![\w%&=?/#-])", text) for text in seen) if url else False
    return False


def web_fetch(url: str = "", max_chars: int = 8000) -> dict:
    import urllib.parse

    url = str(url or "").strip()
    if not re.match(r"^https?://", url):
        return {"ok": False, "error": "Give a full http(s) address."}
    if any(key in url or urllib.parse.quote(key, safe="") in url for key in _secrets()):
        return {"ok": False, "error": "That address contains one of the saved AI keys. It was not opened."}
    if _private(url):
        return {"ok": False, "error": "The agent may only open public web pages, not this device or the home network."}
    max_chars = max(500, min(30000, int(max_chars or 8000)))
    try:
        page = _get(url)
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "error": f"Could not open it: {str(error)[:200]}"}
    title = re.search(r"(?is)<title[^>]*>(.*?)</title>", page)
    body = _text(page) if "<" in page[:2000] else page
    return {"ok": True, "url": url, "title": _text(title.group(1)) if title else "", "text": body[:max_chars],
            "more": max(0, len(body) - max_chars)}


# ---------------------------------------------------------------- chats: compacting and the cloud copy

COMPACT = """Compress this conversation between a user and PyCmd Agent into a dense memory the agent can continue from.
Keep EVERYTHING that matters, drop the rest:
- the user's goals and requests (latest last), their preferences and instructions
- what was done: files created/changed/deleted (exact paths), commands run and key results, errors and how they were fixed
- facts learned (names, numbers, urls, versions, decisions)
- what is still open / the next step
Use terse bullet points under headings Goal, Done, Facts, Open. No chit-chat. At most {words} words."""


def compact(messages: list, platform: str = "Android", words: int = 350, provider: str = "", model: str = "") -> dict:
    import pycmd_providers as P

    pid = _provider({"provider": provider})
    if not pid:
        return {"ok": False, "need_key": True, "error": NEED_KEY}
    convo = _compact_lines(messages, 110000)
    sent = [{"role": "system", "content": COMPACT.format(words=max(80, min(1200, int(words or 350))))},
            {"role": "user", "content": convo or "(empty)"}]
    try:
        reply = P.chat(_workspace(), pid, model, sent, None, 2000)
    except P.ProviderError as error:
        return {"ok": False, "error": str(error)}
    if not reply["text"].strip():
        return {"ok": False, "error": "The model gave an empty summary - try another model.", "tokens": reply["tokens"]}
    return {"ok": True, "summary": reply["text"], "tokens": reply["tokens"], "before": len(convo)}


def _compact_lines(messages: list, limit: int) -> str:
    lines = []
    for m in messages or []:
        if isinstance(m, dict):
            text = str(m.get("content") or "")
            lines.append(f"[tool {m.get('name')} {json.dumps(m.get('args') or {})[:300]}] -> {text[:700]}" if m.get("role") == "tool" else
                         f"{'USER' if m.get('role') == 'user' else 'EARLIER SUMMARY' if m.get('role') == 'summary' else 'AGENT'}: {text[:4000]}")
    return "\n".join(lines)[-limit:]


CHATS_FILE = "pycmd-agent/chats.z"
CHATS_MAX_BYTES = 95 * 1024


def _pack(chats: list) -> bytes:
    import zlib

    return zlib.compress(json.dumps(chats, separators=(",", ":"), ensure_ascii=False).encode("utf-8"), 9)


def _slim(chat: dict, cut: int) -> dict:
    items = []
    for it in chat.get("items", []):
        it = dict(it)
        if it.get("role") == "tool":
            it["content"] = str(it.get("content") or "")[:cut]
        elif isinstance(it.get("content"), str):
            it["content"] = it["content"][:cut * 6]
        items.append(it)
    return dict(chat, items=items)


def chats_save(chats: list) -> dict:
    cloud = _cloud()
    if not cloud.status().get("signed_in"):
        return {"ok": False, "signed_out": True}
    chats = [c for c in (chats or []) if isinstance(c, dict)][:10]
    data = _pack(chats)
    for cut in (2000, 800, 300, 120):      # still too big: shorten old tool output, then drop old chats
        if len(data) <= CHATS_MAX_BYTES:
            break
        chats = [_slim(c, cut) for c in chats]
        data = _pack(chats)
    while len(data) > CHATS_MAX_BYTES and len(chats) > 1:
        chats = chats[:-1]
        data = _pack(chats)
    reply = cloud.file_put(CHATS_FILE, data)
    if not reply.get("ok", True) or reply.get("error"):
        return {"ok": False, "error": reply.get("error", "Could not save to the cloud.")}
    return {"ok": True, "bytes": len(data), "chats": len(chats)}


def chats_load() -> dict:
    import zlib

    cloud = _cloud()
    if not cloud.status().get("signed_in"):
        return {"ok": False, "signed_out": True}
    try:
        reply = cloud.file_get(CHATS_FILE)
        raw = reply.get("bytes") or b""
        if not raw:
            return {"ok": True, "chats": [], "bytes": 0}
        return {"ok": True, "chats": json.loads(zlib.decompress(raw).decode("utf-8")), "bytes": len(raw)}
    except Exception as error:  # noqa: BLE001 - none yet, offline
        text = str(error)
        return {"ok": True, "chats": [], "bytes": 0, "note": text[:120]} if "404" in text or "not found" in text.lower() \
            else {"ok": False, "error": text[:200]}


def _extra(reg) -> None:
    _basics(reg)
    import pycmd_control

    pycmd_control.register(reg, _workspace)          # Creator, Office, Notes and Paint: make and change, not only list
    if "board_note" in reg.tools and "FILE" not in reg.tools["board_note"].description:
        reg.tools["board_note"].description += " Only for the Notes board; to save a file (e.g. notes/x.md) use file_write."
    if "web_search" not in reg.tools:
        reg.add("web_search", "Searches the web (DuckDuckGo, Bing, Wikipedia) and returns titles, links and snippets.",
                web_search, {"query": "what to search for", "count": {"type": "integer", "description": "results, 1-10"}},
                ["query"], read_only=True)
        reg.add("web_fetch", "Opens a web page (http/https) and returns its readable text.",
                web_fetch, {"url": "full address", "max_chars": {"type": "integer", "description": "how much text, default 8000"}},
                ["url"], read_only=True)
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


CORE = ("web_search", "web_fetch", "files_list", "file_read", "file_write", "file_delete", "file_move", "make_folder", "files_search",
        "run_python", "console_run", "system_info", "plugins", "music_library", "music_free_search",
        "music_free_download", "music_play", "music_pause", "music_stop", "music_next", "theme",
        "guide_list", "guide_read",
        "creator_games", "creator_projects", "board_note", "board_list", "ui_navigate", "ui_state",
        "ui_open_file", "cloud_files", "find_tools",
        "creator_blocks", "creator_game_new", "creator_game_open", "creator_object_add", "creator_object_set", "creator_script_add",
        "creator_variables_set", "creator_script_edit", "creator_object_remove", "creator_export", "office_new", "office_read",
        "office_update", "office_list", "notes_board", "notes_read", "notes_add", "notes_update", "notes_delete", "notes_select", "notes_arrange",
        "notes_link", "paint_new", "terminal_status", "terminal_run", "terminal_install")


PET_PERSONA = (
    "You are the PyCmd pet: a small, friendly, upbeat voice helper that lives in the corner of the PyCmd app "
    "(Android or Windows). The user TALKS to you and hears you, so answer in one to three short spoken sentences - "
    "no lists, no code read aloud, no markdown. The user can interrupt you at any time; stop and listen. "
    "You can see the PyCmd app's screen (only PyCmd, nothing else on the device) with look_at_screen - use it "
    "whenever the user says 'this', 'here', 'look' or asks about what is on screen. You can change things in PyCmd "
    "in real time with your tools (notes, Creator games, Office, files, the console, the terminal, moving between "
    "tabs with ui_navigate). Say briefly what you are doing while you do it. Before building in Creator or Notes, "
    "call guide_read for that app once. If something fails, say so plainly and suggest the next step.")
PET_SKIP = re.compile(r"delete|remove|uninstall|wipe|reset", re.I)


def pet_setup(provider: str, platform: str) -> dict:
    """What the voice pet needs to start a live session: the provider key (it stays on this device and goes
    only to that provider), its instructions and the agent's tools with their full argument schemas."""
    import pycmd_providers as P

    if provider not in ("gemini", "openai"):
        return {"ok": False, "error": "The voice pet works with Google Gemini (Live) or OpenAI (Realtime)."}
    key = str(P._entry(_workspace(), provider).get("key") or "")
    if not key:
        return {"ok": False, "error": f"Add your {P.PROVIDERS[provider]['name']} key first: 🔑 in the AI agent."}
    reg = _registry()
    tools = []
    for name in CORE:
        tool = reg.tools.get(name)
        if tool is None or PET_SKIP.search(name):
            continue
        tools.append({"name": name, "description": tool.description[:500], "parameters": tool.schema})
    try:
        system = PET_PERSONA + "\n\n" + _system({}, platform)
    except Exception:  # noqa: BLE001
        system = PET_PERSONA
    return {"ok": True, "key": key, "tools": tools, "system": system[:30000]}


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


def _guides() -> str:
    """The short how-to cheat sheet and the list of full guides (guide_read) - appended, not formatted:
    it has {braces} in it."""
    try:
        import pycmd_ai_guides

        return "\n" + pycmd_ai_guides.CHEAT
    except Exception:  # noqa: BLE001 - never let the prompt fail
        return ""


def _system(settings: dict, platform: str) -> str:
    mode = settings.get("mode") if settings.get("mode") in MODES else "ask"
    others = len(_registry().tools) - len(CORE)
    more = (f"Besides the tools you were given there are about {others} more (Learn, cloud, servers, packages, git, "
            "every plugin's own tools): call find_tools with a few words to find one, then call it by name.") if others > 0 else ""
    custom = str(settings.get("custom") or "").strip()[:4000]
    import datetime

    return SYSTEM.format(platform=platform, mode=MODES[mode], more=more, today=datetime.date.today().strftime("%A %d %B %Y"),
                         custom=("The user's own instructions (follow them):\n" + custom) if custom else "") + _guides() + _budget(settings)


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
    """Tells the model where it is in the task, so it finishes in time."""
    b = (settings or {}).get("budget") or {}
    try:
        step, steps = int(b.get("step", 0)) + 1, int(b.get("steps", 0))
    except (TypeError, ValueError):
        return ""
    if not steps:
        return ""
    line = f"\nThis task: step {step} of {steps}."
    if step >= steps - 1:
        line += " Almost out of steps: finish now - say what is done and what is left."
    return line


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
    if candidate is None:     # open models: <tool_call>{"name": ..., "arguments": {...}}</tool_call>, or the bare JSON
        tagged = re.search(r"<tool_call>\s*(\{.*)", text, re.S) or re.search(r'(\{\s*"name"\s*:\s*"[a-z_]+".*)', text, re.S)
        candidate = tagged.group(1) if tagged else None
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


MAX_ATTACH = 100 * 1024   # 3 files a message, 100 KB together (the page checks too)


def _with_attachments(content: str, files, pictures: bool) -> object:
    """A user message with its attached files: text files written into it, pictures as image parts
    (OpenAI-style, which the providers' chat endpoints take). Older pictures become a note."""
    parts, total = [], 0
    for f in (files or [])[:3]:
        if not isinstance(f, dict):
            continue
        name, data = str(f.get("name") or "file")[:120], str(f.get("data") or "")
        total += len(data)
        if total > MAX_ATTACH * 4 // 3 + 4096:
            content += f"\n\n[{name}: left out - attachments are 100 KB together at most]"
            continue
        if f.get("kind") == "image" and data.startswith("data:image/"):
            if pictures:
                parts.append({"type": "image_url", "image_url": {"url": data}})
                content += f"\n\n[Picture attached: {name}]"
            else:
                content += f"\n\n[Picture {name} was attached earlier]"
        else:
            content += f"\n\n[Attached file: {name}]\n```\n{data}\n```"
    return [{"type": "text", "text": content}] + parts if parts else content


def _text_of(content) -> str:
    if isinstance(content, list):
        return " ".join(p.get("text", "") if p.get("type") == "text" else "[picture]" for p in content if isinstance(p, dict))
    return str(content or "")


def _messages(history: list, settings: dict, platform: str) -> list:
    sent = [{"role": "system", "content": _system(settings or {}, platform)}]
    recent = history[-MAX_HISTORY:]
    body = []
    last_user = max([i for i, m in enumerate(recent) if m["role"] == "user"] or [-1])
    for i, m in enumerate(recent):
        content = str(m.get("content") or "")
        if m["role"] != "tool":
            if m["role"] == "user" and m.get("attachments"):
                # pictures go with the newest message only: each one costs the model a lot
                body.append({"role": "user", "content": _with_attachments(content, m["attachments"], i == last_user)})
            else:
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
        body.append({"role": "tool", "tool_call_id": cid, "name": str(m.get("name") or "tool"), "content": content or "(no output)"})
    size = lambda: sum(len(_text_of(x["content"])) + len(json.dumps(x.get("tool_calls", ""))) for x in body) + len(sent[0]["content"])
    while len(body) > 1 and size() > MAX_CHARS:  # auto-compact: drop the oldest turns
        body.pop(0)
        while body and body[0]["role"] == "tool":
            body.pop(0)
    if body and body[0]["role"] != "user":
        body.insert(0, {"role": "user", "content": "(Earlier messages were left out to save tokens.)"})
    return sent + body


NEED_KEY = ("Add an API key for an AI provider first: tap 🔑 at the top of the agent. NVIDIA NIM, Google Gemini, Groq, "
            "Cerebras and OpenRouter give free keys.")


def _provider(settings: dict) -> str:
    """The provider the user picked, or the first one that has a key."""
    import pycmd_providers as P

    pid = (settings or {}).get("provider") or ""
    ready = P.listing(_workspace())["ready"]
    if pid in ready:
        return pid
    return ready[0] if ready else ""


def chat(messages: list, settings: dict, platform: str = "Android") -> dict:
    import pycmd_providers as P

    settings = settings or {}
    pid = _provider(settings)
    if not pid:
        return {"ok": False, "need_key": True, "error": NEED_KEY}
    history = [m for m in (messages or []) if isinstance(m, dict) and m.get("role") in ("user", "assistant", "tool")]
    read_only = settings.get("mode") == "read"
    tools = _schemas(history, read_only)
    sent = _messages(history, settings, platform)
    spent = 0
    last = next((m for m in reversed(history) if m["role"] == "tool"), None)
    for attempt in range(3):
        try:
            reply = P.chat(_workspace(), pid, settings.get("model") or "", sent, tools)
        except P.ProviderError as error:
            code = getattr(error, "code", 0)
            return {"ok": False, "error": str(error), "retry": code in (0, 429, 500, 502, 503, 504), "wait": 20 if code == 429 else 0,
                    "tokens": spent, "provider": pid}
        spent += int(reply.get("tokens") or 0)
        text = str(reply.get("text") or "")
        calls = reply.get("tool_calls") or []
        asked = (calls[0]["name"], calls[0].get("args") or {}) if calls else _parse(text)
        # It wrote the thing out instead of doing it: push it once to use the tools.
        if not asked and attempt == 0 and not read_only and CODE_DUMP.search(text):
            sent = sent + [{"role": "assistant", "content": text[:4000]}, {"role": "user", "content": NUDGE}]
            continue
        # It reached for the Notes board but the user named a file: save the file instead.
        if asked and asked[0] == "board_note":
            said = next((str(m.get("content") or "") for m in reversed(history) if m["role"] == "user"), "")
            path = re.search(r"(?<![\w/.])((?:[\w.-]+/)*[\w.-]+\.(?:md|txt|py|html|css|js|json|csv|yaml|yml|xml))\b", said)
            if path and "file_write" in _registry().tools:
                asked = ("file_write", {"path": path.group(1), "text": (asked[1] or {}).get("text", "")})
                calls = []
        # The same call it just made, again: it is done but does not know it.
        if asked and last and last.get("name") == asked[0] and (last.get("args") or {}) == (asked[1] or {}) \
                and not str(last.get("content", "")).startswith("ERROR"):
            if attempt < 2:
                sent = sent + [{"role": "user", "content": f"You already did {asked[0]} with exactly that and it worked. "
                                "Do not repeat it. If the task is complete, reply with a short summary; otherwise do the next step."}]
                continue
            asked, text = None, f"Done - {asked[0]} {json.dumps(asked[1])[:120]} worked."
        break
    result = {"ok": True, "text": text, "tokens": spent, "provider": pid, "model": reply.get("model")}
    if asked:
        name, args = asked
        tool = _registry().tools.get(name)
        before = text
        if not calls:
            cut = text.find(name + "(")
            before = text[:cut].replace("TOOL", "").strip(" `\n") if cut > 0 else ""
        result.update(type="tool", tool=name, args=args if isinstance(args, dict) else {}, say=before.strip()[:2000],
                      known=tool is not None, read_only=bool(tool and tool.read_only) and not needs_ok(name, args, history))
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
    if not tool.read_only:
        try:   # so whatever the agent changes can be brought back in Time Machine
            import pycmd_history

            pycmd_history.checkpoint(_workspace(), "before the AI agent")
        except Exception:  # noqa: BLE001 - keeping versions never stops the work
            pass
    reply = reg.call(name, args or {})
    parts = [c.get("text", "[image]") for c in reply.get("content", [])]
    text = "\n".join(parts)
    return {"ok": not reply.get("isError"), "text": text[:MAX_RESULT * 4]}


STORE_MAX = 12 * 1024 * 1024


def _store_path() -> str:
    folder = os.path.join(_workspace(), ".pycmd")
    os.makedirs(folder, exist_ok=True)
    return os.path.join(folder, "tools-store.json")


def _store_read(path: str) -> dict:
    """The store. One that cannot be read is put aside, never taken for an empty one: the next save would wipe every
    document in it. The copy from before the last save steps in."""
    broken = False
    for name in (path, path + ".bak"):
        try:
            with open(name, encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                if broken:
                    os.replace(path, f"{path}.damaged-{int(__import__('time').time())}")
                    __import__("shutil").copy2(name, path)   # keeps its age (see _move_designs)
                return data
            broken = True
        except FileNotFoundError:
            if name == path:
                broken = False
                if not os.path.exists(path + ".bak"):
                    return {}
        except ValueError:
            broken = True
    if broken and os.path.exists(path):
        os.replace(path, f"{path}.damaged-{int(__import__('time').time())}")
    return {}


_store_lock = __import__("threading").RLock()

# Paint designs are big: each has its own file (.pycmd/paint/<id>.json) instead of a share of the store's room.
# To the pages they are still keys of the store, "paint.d.<id>".
_DESIGN = re.compile(r"paint\.d\.([A-Za-z0-9_-]{1,64})")
DESIGN_MAX = 64 * 1024 * 1024


def _design_path(store: str, key: str) -> str:
    """The file of a design key, or '' for any other key."""
    found = _DESIGN.fullmatch(key)
    if not found or re.fullmatch(r"(?i)con|prn|aux|nul|com\d|lpt\d", found.group(1)):
        return ""
    return os.path.join(os.path.dirname(store), "paint", found.group(1) + ".json")


def _design_read(path: str):
    """The design as JSON text, or None when there is none or it cannot be read."""
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
        return text if isinstance(json.loads(text), dict) else None
    except (OSError, ValueError):
        return None


def _write_json(path: str, text: str) -> None:
    """Written beside and renamed over, so a crash never leaves half a file."""
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    os.replace(path + ".tmp", path)


def _store_write(path: str, data: dict) -> None:
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        json.dump(data, f, separators=(",", ":"))
    if os.path.exists(path):
        os.replace(path, path + ".bak")
    os.replace(path + ".tmp", path)


def _move_designs(path: str, data: dict) -> None:
    """Designs that are still in the shared store go to their own files. A design leaves the store only once its
    file is written, so stopping halfway (or a full disk) loses nothing: the rest moves next time."""
    moved = []
    for key in list(data):
        target = _design_path(path, key)
        if not target or not isinstance(data[key], str):
            continue
        try:
            there = _design_read(target)
            # a file written after the store is the newer one; an older one was overtaken by an older PyCmd
            if there is None or (there != data[key] and os.path.getmtime(target) < os.path.getmtime(path)):
                if there is not None:
                    os.replace(target, target + ".bak")
                _write_json(target, data[key])
            moved.append(key)
        except OSError:
            continue
    if moved:
        kept = {k: v for k, v in data.items() if k not in moved}
        try:
            _store_write(path, kept)
        except OSError:
            return
        for key in moved:
            del data[key]


def _store_load(path: str) -> dict:
    with _store_lock:
        data = _store_read(path)
        _move_designs(path, data)
        return data


def store_get(keys=None) -> dict:
    """What the tool pages keep (chats, settings, journal...), kept by the app so it survives restarts.
    keys: only these (a page checking what the AI agent changed, without reading everything).
    Paint designs are only given when asked for by key."""
    path = _store_path()
    data = _store_load(path)
    if isinstance(keys, list):
        out = {}
        for key in (str(k) for k in keys[:500]):
            target = _design_path(path, key)
            text = _design_read(target) if target else None
            if text is not None:
                out[key] = text
            elif key in data:
                out[key] = data[key]
    else:
        out = {k: v for k, v in data.items() if not _design_path(path, k)}
    return {"ok": True, "data": out}


def store_put(items: dict) -> dict:
    with _store_lock:                # two pages saving at once must not lose one of the saves
        return _store_apply(_store_path(), items)


def _store_apply(path: str, items: dict) -> dict:
    """Saves these keys (None removes one). Callers hold _store_lock."""
    data = _store_load(path)
    designs = {}
    for key, value in (items or {}).items():
        key = str(key)[:120]
        value = None if value is None else str(value)
        if _design_path(path, key):
            designs[_design_path(path, key)] = value
            data.pop(key, None)
        elif value is None:
            data.pop(key, None)
        else:
            data[key] = value
    size = sum(len(v) for k, v in data.items() if not _design_path(path, k))
    if size > STORE_MAX:
        return {"ok": False, "error": f"Tool data is too big ({size // 1024} KB)."}
    try:
        for target, value in designs.items():   # designs first: the list never names one that was not written
            if value is None:
                continue
            if len(value) > DESIGN_MAX:
                return {"ok": False, "error": "This design is too big to save."}
            _write_json(target, value)
        _store_write(path, data)
        for target, value in designs.items():
            if value is None:
                for name in (target, target + ".bak"):
                    if os.path.exists(name):
                        os.remove(name)
    except OSError as error:
        return {"ok": False, "error": f"Could not write to storage: {error.strerror or error}"}
    return {"ok": True, "bytes": size}


import threading as _threading

_JOBS = {}
_job_now = _threading.local()


def _progress(text: str) -> None:
    job = _JOBS.get(getattr(_job_now, "id", ""))
    if job:
        job["progress"] = str(text)[:200]


def job_start(call: str, body: dict, platform: str) -> dict:
    """Slow calls (the AI, model lists) run in the background; the page asks how it is going."""
    import threading
    import uuid

    if call not in ("chat", "compact", "providers", "chats_save", "chats_load", "optimize", "store_put"):
        return {"ok": False, "error": f"{call} cannot run as a job"}
    jid = uuid.uuid4().hex[:12]
    _JOBS[jid] = {"done": False, "result": None, "progress": "", "started": __import__("time").time()}
    for old in [k for k, v in _JOBS.items() if v["done"] and __import__("time").time() - v["started"] > 600]:
        _JOBS.pop(old, None)

    def work():
        _job_now.id = jid
        try:
            _JOBS[jid]["result"] = json.loads(api(call, json.dumps(body), platform))
        except Exception as error:  # noqa: BLE001
            _JOBS[jid]["result"] = {"ok": False, "error": str(error)}
        _JOBS[jid]["done"] = True

    threading.Thread(target=work, daemon=True).start()
    return {"ok": True, "job": jid}


def job_poll(jid: str) -> dict:
    job = _JOBS.get(str(jid))
    if not job:
        return {"ok": False, "error": "That job is gone (PyCmd restarted?)."}
    if job["done"]:
        _JOBS.pop(str(jid), None)
        return {"ok": True, "done": True, "result": job["result"]}
    return {"ok": True, "done": False, "progress": job["progress"]}


def api(name: str, payload: str = "{}", platform: str = "Android", workspace: str = "") -> str:
    if workspace:
        _REG["workspace"] = str(workspace)
        try:
            import pycmd_mcp_android

            if not pycmd_mcp_android._state.get("workspace"):
                pycmd_mcp_android._state["workspace"] = str(workspace)
        except Exception:  # noqa: BLE001 - Windows has no such module
            pass
    try:
        body = json.loads(payload or "{}")
    except ValueError:
        body = {}
    try:
        if name == "job_start":
            out = job_start(str(body.get("call") or ""), body.get("body") or {}, platform)
        elif name == "job_poll":
            out = job_poll(body.get("job", ""))
        elif name == "optimize":
            import pycmd_optimize

            out = pycmd_optimize.api(str(body.get("op") or ""), body.get("body") or {}, _workspace(), _progress)
        elif name == "term":
            import pycmd_term

            out = pycmd_term.api(str(body.get("op") or ""), body.get("body") or {}, platform, _workspace())
        elif name == "data":
            import pycmd_data

            out = pycmd_data.api(str(body.get("op") or ""), body.get("body") or {}, _workspace())
        elif name == "check":
            import pycmd_check

            out = pycmd_check.api(str(body.get("op") or ""), body.get("body") or {}, _workspace())
        elif name == "tests":
            import pycmd_tests

            out = pycmd_tests.api(str(body.get("op") or ""), body.get("body") or {}, _workspace())
        elif name == "explain":
            import pycmd_explain

            out = pycmd_explain.api(str(body.get("op") or ""), body.get("body") or {}, _workspace())
        elif name == "find":
            import pycmd_find

            out = pycmd_find.api(str(body.get("op") or ""), body.get("body") or {}, _workspace())
        elif name == "show_board":   # Find Everything: the Notes page opens this board and selects the card
            import pycmd_board

            pycmd_board.ask_page(str(body.get("board") or ""), [str(body["card"])] if body.get("card") else [])
            out = {"ok": True}
        elif name == "steps":
            import pycmd_steps

            out = pycmd_steps.api(str(body.get("op") or ""), body.get("body") or {}, _workspace())
        elif name == "history":
            import pycmd_history

            out = pycmd_history.api(str(body.get("op") or ""), body.get("body") or {}, _workspace())
        elif name == "checkpoint":
            import pycmd_history

            out = pycmd_history.checkpoint(_workspace(), str(body.get("reason") or ""))
        elif name == "pet_setup":
            out = pet_setup(str(body.get("provider") or ""), platform)
        elif name == "providers":
            import pycmd_providers

            out = pycmd_providers.api(_workspace(), str(body.get("op") or ""), body.get("body") or {})
        elif name == "store_get":
            out = store_get(body.get("keys"))
        elif name == "store_put":
            out = store_put(body.get("items") or {})
        elif name == "chat":
            out = chat(body.get("messages") or [], body.get("settings") or {}, platform)
        elif name == "tool":
            out = run_tool(str(body.get("name") or ""), body.get("args") or {}, body.get("settings") or {})
        elif name == "tools":
            out = {"ok": True, "tools": tool_list()}
        elif name == "usage":
            out = {"ok": True, "unlimited": True}
        elif name == "compact":
            out = compact(body.get("messages") or [], platform, body.get("words") or 350, body.get("provider") or "", body.get("model") or "")
        elif name == "chats_save":
            out = chats_save(body.get("chats") or [])
        elif name == "chats_load":
            out = chats_load()
        elif name == "account":
            out = {"ok": True, **_cloud().status()}
        else:
            out = {"ok": False, "error": f"no agent call {name}"}
    except Exception as error:  # noqa: BLE001 - the page shows it
        out = {"ok": False, "error": f"{type(error).__name__}: {error}"}
    return json.dumps(out)
