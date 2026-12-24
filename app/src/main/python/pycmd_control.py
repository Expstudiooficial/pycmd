"""The AI's hands on PyCmd's own apps: it makes and changes things, not only lists them.

The agent (and any MCP client) can build Creator Studio games - objects, events and blocks -,
write Office documents (text, Markdown, sheets, slides, flowcharts, outlines, plans), add cards
and arrows to Notes boards and make Paint designs. Everything is written exactly where those apps
keep it and in the shape they write it themselves, so it opens as if made by hand:

* Creator Studio: <workspace>/creator/<name>.pcgame, through pycmd_creator (its checks and
  limits). Events and blocks are checked against pycmd_studio_catalog - generated from the
  runtime the app ships - so an unknown block is refused with the nearest real names instead of
  producing a game that breaks when played.
* Office and Paint: the tool store (<workspace>/.pycmd/tools-store.json) under the pages' own
  keys, plus a line in 'office.inbox' / 'paint.inbox': an open page picks the change up as soon
  as it is looked at again, a closed one when it opens.
* Notes: through pycmd_board (load, then save).

register(reg, workspace) adds the tools to an MCP registry: the agent's and the MCP servers'.
"""

from __future__ import annotations

import difflib
import html
import json
import os
import re
import time

MAX_TEXT = 400_000          # one document's text: generous, but not unlimited
_B36 = "0123456789abcdefghijklmnopqrstuvwxyz"


def _b36(n: int) -> str:
    out = ""
    while True:
        n, r = divmod(n, 36)
        out = _B36[r] + out
        if not n:
            return out


def _uid(prefix: str = "") -> str:
    """Ids like the pages make: the time and a little randomness, base 36."""
    return prefix + _b36(int(time.time() * 1000))[-6:] + _b36(int.from_bytes(os.urandom(3), "big"))[:4].rjust(4, "0")


def _closest(word: str, options) -> str:
    near = difflib.get_close_matches(str(word), list(options), n=4, cutoff=0.5)
    return (" Did you mean: " + ", ".join(near) + "?") if near else ""


def _jload(text, default):
    try:
        value = json.loads(text) if isinstance(text, str) else None
    except ValueError:
        value = None
    return default if value is None else value


# ============================================================ the tool store (Office, Paint)

class _Raw(str):
    """Text that is already JSON (a document encoded once to measure it): stored as it is."""


class _Store:
    """Read-modify-write of the pages' store, under the same lock the pages' saves take."""

    def __init__(self, workspace):
        self.workspace = workspace

    def path(self) -> str:
        folder = os.path.join(self.workspace(), ".pycmd")
        os.makedirs(folder, exist_ok=True)
        return os.path.join(folder, "tools-store.json")

    def read(self) -> dict:
        try:
            with open(self.path(), encoding="utf-8") as handle:
                data = json.load(handle)
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def get(self, key, default=None):
        return _jload(self.read().get(key), default)

    def change(self, fn) -> dict:
        """fn(store) -> {key: value or None}. Every value is stored as JSON text, exactly like PT.set
        (a plain string too: the pages JSON.parse what they read); _Raw text is already JSON."""
        import pycmd_agent

        with pycmd_agent._store_lock:
            data = self.read()
            for key, value in fn(data).items():
                if value is None:
                    data.pop(key, None)
                else:
                    data[key] = str(value) if isinstance(value, _Raw) else json.dumps(value, separators=(",", ":"))
            size = sum(len(v) for v in data.values())
            if size > pycmd_agent.STORE_MAX:
                return {"ok": False, "error": f"The apps' storage would be {size // 1024} KB, over its limit. "
                                              "Delete a big document or design first."}
            path = self.path()
            with open(path + ".tmp", "w", encoding="utf-8") as handle:
                json.dump(data, handle, separators=(",", ":"))
            os.replace(path + ".tmp", path)
        return {"ok": True}


# ============================================================ Creator Studio

def _catalog() -> dict:
    import pycmd_studio_catalog

    return pycmd_studio_catalog.CATALOG


class _Creator:
    def __init__(self, workspace):
        self.workspace = workspace

    def _call(self, call, **body):
        import pycmd_creator

        return json.loads(pycmd_creator.api(call, json.dumps(body), self.workspace()))

    def load(self, name: str) -> dict:
        wanted = str(name or "").strip()
        for g in self._call("games").get("games", []):       # names are matched without caring about case
            if g["name"].lower() == wanted.lower():
                wanted = g["name"]
                break
        reply = self._call("game_load", name=wanted, where="device")
        if not reply.get("ok"):
            games = [g["name"] for g in self._call("games").get("games", [])]
            raise ValueError(str(reply.get("error") or "That game could not be opened.") + _closest(name, games))
        return reply["game"]

    def save(self, game: dict) -> dict:
        reply = self._call("game_save", game=game, name=game.get("name"), where="device")
        if not reply.get("ok"):
            raise ValueError(reply.get("error") or "The game could not be saved.")
        return reply

    @staticmethod
    def scene(game: dict, which="") -> dict:
        scenes = game["scenes"]
        if not which:
            start = (game.get("settings") or {}).get("startScene")
            return next((s for s in scenes if s.get("id") == start), scenes[0])
        low = str(which).lower()
        for s in scenes:
            if s.get("id") == which or str(s.get("name", "")).lower() == low:
                return s
        raise ValueError(f"There is no scene '{which}'. Scenes: " + ", ".join(s.get("name", "?") for s in scenes))

    @staticmethod
    def obj(scene: dict, which: str) -> dict:
        low = str(which or "").lower()
        for o in scene.get("objects", []):
            if o.get("id") == which or str(o.get("name", "")).lower() == low:
                return o
        names = [o.get("name", "") for o in scene.get("objects", [])]
        raise ValueError(f"There is no object '{which}' in scene '{scene.get('name')}'." + _closest(which, names))

    def new_object(self, game, scene, kind, name, props) -> dict:
        cat = _catalog()
        three = kind in cat["types3d"]
        if kind not in cat["types2d"] and not three:
            raise ValueError(f"'{kind}' is not an object type. 2D: " + ", ".join(cat["types2d"]) +
                             "; 3D: " + ", ".join(cat["types3d"]) + "." + _closest(kind, list(cat["types2d"]) + list(cat["types3d"])))
        if three != (game.get("mode") == "3d"):
            raise ValueError(f"A {kind} is a {'3D' if three else '2D'} object, but this is a {game.get('mode', '2d').upper()} game.")
        d = cat["defaults"].get(kind, {})
        taken = {o.get("name") for o in scene.get("objects", [])}
        base = str(name or cat["types3d" if three else "types2d"][kind]).strip()[:60] or kind
        unique, n = base, 1
        while unique in taken:
            n += 1
            unique = f"{base}{n}"
        layers = scene.get("layers") or [{"id": _uid("l"), "name": "Main"}]
        scene["layers"] = layers
        o = {"id": _uid("o"), "name": unique, "type": kind,
             "x": 0 if three else game.get("width", 960) / 2, "y": (d.get("h") or 1) / 2 if three else game.get("height", 540) / 2,
             "z": 0, "rot": 0, "rx": 0, "ry": 0, "rz": 0, "sx": 1, "sy": 1, "sz": 1, "opacity": 1, "visible": True,
             "layer": layers[0]["id"], "body": "none", "tags": "", "vars": {}, "scripts": []}
        o.update(d)
        self.set_props(o, props)
        return o

    @staticmethod
    def set_props(o: dict, props) -> None:
        for key, value in (props or {}).items():
            if key in ("id", "type", "scripts"):
                raise ValueError(f"'{key}' cannot be set this way" + (" - use creator_script_add." if key == "scripts" else "."))
            o[str(key)] = value

    def blocks(self, game: dict, items, where="") -> list:
        """The AI's block list -> real blocks: known ops, every argument filled, inner lists built."""
        cat = _catalog()
        out = []
        if not isinstance(items, list):
            raise ValueError(f"{where or 'blocks'} must be a list of blocks like {{\"op\": \"change_var\", \"args\": {{\"name\": \"score\", \"v\": \"1\"}}}}.")
        for i, item in enumerate(items):
            here = f"{where}[{i}]" if where else f"block {i + 1}"
            if isinstance(item, str):
                item = {"op": item}
            if not isinstance(item, dict) or not item.get("op"):
                raise ValueError(f"{here} needs an 'op' (a block name; creator_blocks lists them).")
            op = str(item["op"])
            spec = cat["ops"].get(op)
            if spec is None:
                raise ValueError(f"{here}: there is no block '{op}'." + _closest(op, cat["ops"]) +
                                 " Use creator_blocks to search the blocks.")
            given = item.get("args", item.get("a")) or {}
            if not isinstance(given, dict):
                raise ValueError(f"{here}: args must be an object.")
            args = {k: v[1] for k, v in (spec.get("args") or {}).items()}
            for key, value in given.items():
                if key not in args:
                    raise ValueError(f"{here}: block '{op}' has no argument '{key}'. Its arguments: " +
                                     (", ".join(args) or "none") + ".")
                args[key] = value if isinstance(value, (int, float, bool)) else str(value)
            for key, kind in ((k, v[0]) for k, v in (spec.get("args") or {}).items()):
                if kind == "scene" and args.get(key):
                    args[key] = self.scene(game, args[key])["id"]
            block = {"op": op, "a": args}
            inner = item.get("do", item.get("in"))
            if spec.get("wrap"):
                block["in"] = self.blocks(game, inner or [], f"{here}.do")
                if spec.get("wrap") == 2:
                    block["else"] = self.blocks(game, item.get("else") or [], f"{here}.else")
            elif inner:
                raise ValueError(f"{here}: block '{op}' cannot hold other blocks.")
            out.append(block)
        return out

    def script(self, game, event, event_args, blocks, on_object=True) -> dict:
        cat = _catalog()
        spec = cat["events"].get(event)
        if spec is None:
            raise ValueError(f"There is no event '{event}'. Events: " + ", ".join(cat["events"]) + "." + _closest(event, cat["events"]))
        if spec.get("object_only") and not on_object:
            raise ValueError(f"'{event}' only works on an object, not on the scene.")
        args = {k: v[1] for k, v in (spec.get("args") or {}).items()}
        for key, value in (event_args or {}).items():
            if key not in args:
                raise ValueError(f"Event '{event}' has no argument '{key}'. Its arguments: " + (", ".join(args) or "none") + ".")
            args[key] = value if isinstance(value, (int, float, bool)) else str(value)
        return {"id": _uid("s"), "on": {"type": event, "a": args}, "do": self.blocks(game, blocks)}

    @staticmethod
    def summary(game: dict, full=False) -> dict:
        def blocks_text(items, depth=0, path=""):
            lines = []
            for i, b in enumerate(items or []):
                here = f"{path}{i}"
                args = ", ".join(f"{k}={v}" for k, v in (b.get("a") or {}).items())
                lines.append("  " * depth + f"[{here}] {b.get('op')}({args})")
                lines += blocks_text(b.get("in"), depth + 1, here + ".")
                if b.get("else"):
                    lines.append("  " * depth + "else:")
                    lines += blocks_text(b.get("else"), depth + 1, here + ".else.")
            return lines

        def scripts(items):
            rows = []
            for n, s in enumerate(items or []):
                on = s.get("on") or {}
                args = ", ".join(f"{k}={v}" for k, v in (on.get("a") or {}).items())
                rows.append({"script": n, "when": f"{on.get('type')}({args})", "do": blocks_text(s.get("do")) if full else len(s.get("do") or [])})
            return rows

        keys = ("x", "y", "z", "w", "h", "d", "color", "text", "body", "tags", "visible")
        return {"name": game.get("name"), "mode": game.get("mode", "2d"), "size": [game.get("width"), game.get("height")],
                "variables": game.get("globals") or {},
                "scenes": [{"id": s.get("id"), "name": s.get("name"), "background": s.get("bg"), "variables": s.get("vars") or {},
                            "scripts": scripts(s.get("scripts")),
                            "objects": [dict({"name": o.get("name"), "type": o.get("type")},
                                             **{k: o[k] for k in keys if k in o},
                                             scripts=scripts(o.get("scripts"))) for o in s.get("objects", [])]}
                           for s in game.get("scenes", [])]}


# ============================================================ Office

OFFICE_KINDS = {
    "quill": "quill", "doc": "quill", "document": "quill", "word": "quill", "text": "quill", "richtext": "quill",
    "md": "md", "markdown": "md",
    "cells": "cells", "sheet": "cells", "spreadsheet": "cells", "excel": "cells", "table": "cells",
    "deck": "deck", "slides": "deck", "presentation": "deck", "powerpoint": "deck",
    "boxes": "boxes", "flowchart": "boxes", "diagram": "boxes", "flow": "boxes",
    "outline": "outline", "outliner": "outline",
    "planner": "planner", "calendar": "planner", "todo": "planner", "plan": "planner",
}
OFFICE_NAMES = {"quill": "Quill", "md": "Markdown", "cells": "Cells", "deck": "Deck", "boxes": "Boxes",
                "outline": "Outline", "planner": "Planner"}
# the Deck page's themes, in the same order
THEMES = [("Midnight", "#0f172a", "#f8fafc", "#38bdf8"), ("Paper", "#fffdf7", "#1f2937", "#b45309"),
          ("Forest", "#14532d", "#ecfdf5", "#facc15"), ("Sunset", "#7c2d12", "#fff7ed", "#fdba74"),
          ("Mono", "#ffffff", "#000000", "#2563eb")]


def _inline(text: str) -> str:
    t = html.escape(text, quote=False)
    t = re.sub(r"`([^`]+)`", r"<code>\1</code>", t)
    t = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", t)
    t = re.sub(r"(?<![*\w])\*(?!\s)(.+?)(?<!\s)\*(?!\w)", r"<i>\1</i>", t)
    t = re.sub(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", lambda m: f'<a href="{html.escape(m.group(2))}">{m.group(1)}</a>', t)
    return t


def markdown_html(text: str) -> str:
    """Markdown -> the simple HTML Quill keeps: headings, paragraphs, lists, quotes, code, tables."""
    out, para, lines, i = [], [], str(text).replace("\r\n", "\n").split("\n"), 0

    def flush():
        if para:
            out.append("<p>" + "<br>".join(_inline(p) for p in para) + "</p>")
            para.clear()

    while i < len(lines):
        line = lines[i]
        s = line.strip()
        if s.startswith("```"):
            flush()
            code = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code.append(lines[i])
                i += 1
            out.append("<pre><code>" + html.escape("\n".join(code)) + "</code></pre>")
        elif re.match(r"#{1,6}\s", s):
            flush()
            level = len(s) - len(s.lstrip("#"))
            out.append(f"<h{level}>{_inline(s[level:].strip())}</h{level}>")
        elif re.match(r"[-*+]\s", s) or re.match(r"\d+[.)]\s", s):
            flush()
            ordered = bool(re.match(r"\d", s))
            items = []
            while i < len(lines) and (re.match(r"\s*[-*+]\s", lines[i]) if not ordered else re.match(r"\s*\d+[.)]\s", lines[i])):
                item = re.sub(r"^\s*(?:[-*+]|\d+[.)])\s", "", lines[i])
                box = re.match(r"\[( |x|X)\]\s*(.*)", item)
                items.append(("☑ " if box.group(1).strip() else "☐ ") + _inline(box.group(2)) if box else _inline(item))
                i += 1
            tag = "ol" if ordered else "ul"
            out.append(f"<{tag}>" + "".join(f"<li>{x}</li>" for x in items) + f"</{tag}>")
            continue
        elif s.startswith(">"):
            flush()
            quote = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                quote.append(_inline(lines[i].strip()[1:].strip()))
                i += 1
            out.append("<blockquote>" + "<br>".join(quote) + "</blockquote>")
            continue
        elif s.startswith("|") and i + 1 < len(lines) and re.match(r"\s*\|?\s*:?-{2,}", lines[i + 1]):
            flush()
            head = [c.strip() for c in s.strip("|").split("|")]
            i += 2
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                rows.append([c.strip() for c in lines[i].strip().strip("|").split("|")])
                i += 1
            out.append("<table><tr>" + "".join(f"<th>{_inline(c)}</th>" for c in head) + "</tr>" +
                       "".join("<tr>" + "".join(f"<td>{_inline(c)}</td>" for c in r) + "</tr>" for r in rows) + "</table>")
            continue
        elif re.fullmatch(r"(-{3,}|\*{3,}|_{3,})", s):
            flush()
            out.append("<hr>")
        elif not s:
            flush()
        else:
            para.append(s)
        i += 1
    flush()
    return "".join(out) or "<p></p>"


_HTML_HINT = re.compile(r"<(p|h[1-6]|ul|ol|li|table|div|br|b|i|strong|em|span|blockquote|pre)\b", re.I)


def clean_html(text: str) -> str:
    """HTML from the AI, without anything that runs: scripts, frames, event handlers, javascript: links."""
    t = re.sub(r"<(script|style|iframe|object|embed|link|meta)\b[\s\S]*?(</\1\s*>|$)", "", str(text), flags=re.I)
    t = re.sub(r"<(script|style|iframe|object|embed|link|meta)\b[^>]*>", "", t, flags=re.I)
    t = re.sub(r"\s+on[a-z]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", "", t, flags=re.I)
    t = re.sub(r"(href|src)\s*=\s*([\"']?)\s*javascript:[^\"'>\s]*\2", r'\1="#"', t, flags=re.I)
    return t


def _col(i: int) -> str:
    s = ""
    i += 1
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


def _rows(content) -> list:
    if isinstance(content, str):
        import csv
        import io

        text = content.strip("\n")
        delimiter = "\t" if "\t" in text.split("\n", 1)[0] else ";" if text.split("\n", 1)[0].count(";") > text.split("\n", 1)[0].count(",") else ","
        return [list(r) for r in csv.reader(io.StringIO(text), delimiter=delimiter)]
    if isinstance(content, list):
        return [[("" if c is None else str(c)) for c in (r if isinstance(r, list) else [r])] for r in content]
    raise ValueError("A sheet's content is a list of rows (each a list of cells) or CSV text. Formulas start with =, e.g. '=SUM(B2:B9)'.")


def _slides(content, theme_index, first_is_title=True) -> list:
    _, bg, fg, ac = THEMES[theme_index]
    if isinstance(content, str):
        parts = [p for p in re.split(r"\n\s*-{3,}\s*\n", "\n" + content.strip() + "\n") if p.strip()]
        content = []
        for part in parts:
            lines = [l for l in part.strip().split("\n")]
            title = ""
            if lines and lines[0].lstrip().startswith("#"):
                title = lines.pop(0).lstrip("# ").strip()
            bullets = [re.sub(r"^\s*(?:[-*+]|\d+[.)])\s+", "", l) for l in lines if re.match(r"\s*(?:[-*+]|\d+[.)])\s+", l)]
            rest = [l for l in lines if l.strip() and not re.match(r"\s*(?:[-*+]|\d+[.)])\s+", l)]
            content.append({"title": title, "bullets": bullets, "text": "\n".join(rest)})
    if not isinstance(content, list) or not content:
        raise ValueError("Slides are a list like [{\"title\": \"...\", \"bullets\": [\"...\"]}] or Markdown with '---' between slides.")
    slides = []
    for n, s in enumerate(content):
        s = {"title": s} if isinstance(s, str) else (s if isinstance(s, dict) else {})
        title = str(s.get("title") or "").strip()
        body = str(s.get("text") or s.get("subtitle") or "").strip()
        bullets = [str(b).strip() for b in (s.get("bullets") or s.get("points") or []) if str(b).strip()]
        els = []
        if n == 0 and first_is_title and not bullets and len(body) <= 140:   # a title slide
            els.append({"t": "text", "x": 80, "y": 170, "w": 800, "h": 120, "text": title or "Title", "size": 72 if len(title) < 22 else 54, "c": fg, "b": 1, "al": "left"})
            els.append({"t": "rect", "x": 80, "y": 296, "w": 140, "h": 8, "fill": ac})
            if body:
                els.append({"t": "text", "x": 80, "y": 322, "w": 800, "h": 90, "text": body, "size": 32, "c": ac, "al": "left"})
        else:
            if title:
                els.append({"t": "text", "x": 60, "y": 40, "w": 840, "h": 80, "text": title, "size": 46 if len(title) < 34 else 36, "c": fg, "b": 1, "al": "left"})
                els.append({"t": "rect", "x": 60, "y": 122, "w": 110, "h": 6, "fill": ac})
            lines = ([body] if body else []) + ["•  " + b for b in bullets]
            text = "\n".join(lines)
            count = max(1, len(lines) + sum(len(l) // 52 for l in lines))
            size = 32 if count <= 6 else 26 if count <= 9 else 21
            els.append({"t": "text", "x": 70, "y": 152, "w": 820, "h": 360, "text": text, "size": size, "c": fg, "al": "left"})
        slides.append({"bg": bg, "els": els})
    return slides


def _flow(content) -> dict:
    """Nodes and arrows, laid out top to bottom by how many steps from the start each one is."""
    if isinstance(content, str):
        nodes, edges = [], []
        for line in content.splitlines():
            m = re.match(r"\s*(.+?)\s*-+>\s*(.+?)\s*(?::\s*(.+))?$", line)
            if m:
                edges.append({"from": m.group(1), "to": m.group(2), "label": m.group(3) or ""})
            elif line.strip():
                nodes.append({"text": line.strip()})
        content = {"nodes": nodes, "edges": edges}
    if not isinstance(content, dict):
        raise ValueError("A flowchart is {\"nodes\": [{\"text\": \"Start\", \"shape\": \"round\"}], \"edges\": [{\"from\": \"Start\", \"to\": \"Next\", \"label\": \"\"}]} or lines like 'Start -> Next: label'.")
    shapes = {"rect": "rect", "box": "rect", "round": "round", "rounded": "round", "start": "round", "end": "round",
              "diamond": "diamond", "decision": "diamond", "question": "diamond", "ellipse": "ellipse", "oval": "ellipse", "circle": "ellipse"}
    colors = {"round": "#bbf7d0", "diamond": "#fde68a", "rect": "#bfdbfe", "ellipse": "#e9d5ff"}
    nodes, by_key = [], {}

    def node(key, spec=None):
        key = str(key).strip()
        if key.lower() in by_key:
            return by_key[key.lower()]
        spec = spec or {}
        text = str(spec.get("text") or spec.get("label") or key)
        shape = shapes.get(str(spec.get("shape") or "").lower()) or ("diamond" if text.rstrip().endswith("?") else "rect")
        n = {"id": _uid(), "x": 0, "y": 0, "w": 200 if shape == "diamond" else 180, "h": 100 if shape == "diamond" else 70,
             "t": text, "s": shape, "c": str(spec.get("color") or colors[shape])}
        nodes.append(n)
        by_key[key.lower()] = n
        if spec.get("id"):
            by_key[str(spec["id"]).lower()] = n
        return n

    for spec in content.get("nodes") or []:
        spec = {"text": spec} if isinstance(spec, str) else spec
        node(spec.get("id") or spec.get("text") or "?", spec)
    edges = []
    for e in content.get("edges") or content.get("arrows") or []:
        a, b = node(e.get("from") or e.get("a")), node(e.get("to") or e.get("b"))
        edges.append({"a": a["id"], "b": b["id"], "l": str(e.get("label") or e.get("l") or "")})
    explicit = any(isinstance(spec, dict) and spec.get("shape") for spec in content.get("nodes") or [])
    if not explicit:                      # no shapes given: where it starts and where it ends are rounded
        ins, outs = {e["b"] for e in edges}, {e["a"] for e in edges}
        for n in nodes:
            if n["s"] == "rect" and (n["id"] not in ins or n["id"] not in outs) and edges:
                n["s"], n["c"] = "round", colors["round"]
    # levels: the longest path from a node nothing points at (cycles are cut)
    level = {n["id"]: 0 for n in nodes}
    for _ in range(len(nodes)):
        moved = False
        for e in edges:
            if level[e["b"]] < level[e["a"]] + 1 and level[e["a"]] + 1 < len(nodes):
                level[e["b"]] = level[e["a"]] + 1
                moved = True
        if not moved:
            break
    rows = {}
    for n in nodes:
        rows.setdefault(level[n["id"]], []).append(n)
    depth = max(rows) + 1 if rows else 1
    step = min(140, (640 - 120) / max(1, depth - 1)) if depth > 1 else 0
    for lv, row in rows.items():
        gap = min(260, 1000 / (len(row) + 1))
        for k, n in enumerate(row):
            n["w"] = min(n["w"], int(gap - 20)) if len(row) > 4 else n["w"]
            n["x"] = int(round(gap * (k + 1) - n["w"] / 2))
            n["y"] = int(round(30 + lv * step))
    return {"nodes": nodes, "edges": edges}


def _outline(content) -> dict:
    if isinstance(content, list):
        def tree(items):
            out = []
            for it in items:
                if isinstance(it, dict):
                    out.append({"id": _uid(), "t": str(it.get("text") or it.get("t") or ""), "k": tree(it.get("children") or it.get("k") or [])})
                else:
                    out.append({"id": _uid(), "t": str(it), "k": []})
            return out
        return {"nodes": tree(content)}
    root, stack = [], [(-1, None)]
    for line in str(content).splitlines():
        if not line.strip():
            continue
        indent = len(line) - len(line.lstrip(" \t"))
        node = {"id": _uid(), "t": re.sub(r"^(?:[-*+]|\d+[.)])\s+", "", line.strip()), "k": []}
        while stack and stack[-1][0] >= indent:
            stack.pop()
        (stack[-1][1]["k"] if stack[-1][1] else root).append(node)
        stack.append((indent, node))
    return {"nodes": root}


def _planner(content) -> dict:
    if not isinstance(content, dict):
        raise ValueError("A plan is {\"events\": [{\"date\": \"2026-12-24\", \"time\": \"18:00\", \"title\": \"...\"}], \"tasks\": [{\"text\": \"...\", \"due\": \"2026-12-20\"}]}.")
    ev, tk = [], []
    for e in content.get("events") or []:
        date = str(e.get("date") or "")
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
            raise ValueError(f"Event dates are YYYY-MM-DD, not '{date}'.")
        ev.append({"id": _uid(), "d": date, "t": str(e.get("time") or ""), "title": str(e.get("title") or "Event"),
                   "rm": str(e.get("remind_minutes") or e.get("remind") or "")})
    for t in content.get("tasks") or []:
        t = {"text": t} if isinstance(t, str) else t
        tk.append({"id": _uid(), "t": str(t.get("text") or t.get("t") or "Task"), "done": bool(t.get("done")), "due": str(t.get("due") or "")})
    return {"ev": ev, "tk": tk}


def _theme(theme) -> int:
    if theme in (None, ""):
        return 0
    if isinstance(theme, int) or str(theme).isdigit():
        return max(0, min(len(THEMES) - 1, int(theme)))
    names = [t[0].lower() for t in THEMES]
    if str(theme).lower() not in names:
        raise ValueError("Themes: " + ", ".join(t[0] for t in THEMES) + ".")
    return names.index(str(theme).lower())


def office_data(kind: str, content, theme=None) -> dict:
    if kind == "quill":
        text = str(content or "")
        return {"html": clean_html(text) if _HTML_HINT.search(text) else markdown_html(text)}
    if kind == "md":
        return {"t": str(content or "")}
    if kind == "cells":
        rows = _rows(content)
        v = {}
        for r, row in enumerate(rows):
            for c, cell in enumerate(row):
                if cell != "":
                    v[_col(c) + str(r + 1)] = cell
        return {"rows": max(30, len(rows) + 5), "cols": max(8, max((len(r) for r in rows), default=0)), "v": v, "f": {}}
    if kind == "deck":
        t = _theme(theme)
        return {"theme": t, "tr": "fade", "slides": _slides(content, t)}
    if kind == "boxes":
        return _flow(content)
    if kind == "outline":
        return _outline(content)
    if kind == "planner":
        return _planner(content)
    raise ValueError(f"Unknown kind {kind}")


def _strip_tags(text: str) -> str:
    t = re.sub(r"<(br|/p|/h[1-6]|/li|/tr|/div|/blockquote)\s*/?>", "\n", str(text), flags=re.I)
    return html.unescape(re.sub(r"<[^>]+>", "", t)).strip()


def office_text(kind: str, data: dict) -> dict:
    """A document as something an AI can read."""
    if kind == "quill":
        return {"text": _strip_tags(data.get("html", ""))[:60000]}
    if kind == "md":
        return {"text": str(data.get("t", ""))[:60000]}
    if kind == "cells":
        def grid_of(sd):
            v = sd.get("v") or {}
            rows = min(int(sd.get("rows") or 0), 200)
            cols = min(int(sd.get("cols") or 0), 26)
            grid = [[str(v.get(_col(c) + str(r + 1), "")) for c in range(cols)] for r in range(rows)]
            while grid and not any(grid[-1]):
                grid.pop()
            return grid
        out = {"rows": grid_of(data), "note": "Cells are A1, B1... Formulas are shown as written (=...). Other sheets: Sheet2!A1."}
        sheets = data.get("sheets") if isinstance(data.get("sheets"), list) else []
        if len(sheets) > 1:            # a workbook: the open sheet is in data itself, the others in sheets[i]
            cur = int(data.get("cur") or 0)
            out["sheets"] = [{"name": str(sh.get("name") or f"Sheet{i + 1}"), "open": i == cur,
                              "rows": grid_of(data) if i == cur else grid_of(sh)} for i, sh in enumerate(sheets)]
            out["note"] += f" This workbook has {len(sheets)} sheets; 'rows' is the open one."
        return out
    if kind == "deck":
        return {"slides": [[e.get("text") for e in s.get("els", []) if e.get("t") == "text"] for s in data.get("slides", [])],
                "theme": THEMES[_theme(data.get("theme", 0))][0]}
    if kind == "boxes":
        names = {n["id"]: n.get("t") for n in data.get("nodes", [])}
        return {"nodes": [n.get("t") for n in data.get("nodes", [])],
                "edges": [f"{names.get(e.get('a'), '?')} -> {names.get(e.get('b'), '?')}" + (f": {e['l']}" if e.get("l") else "") for e in data.get("edges", [])]}
    if kind == "outline":
        lines = []

        def walk(items, depth):
            for n in items or []:
                lines.append("  " * depth + "- " + str(n.get("t", "")))
                walk(n.get("k"), depth + 1)
        walk(data.get("nodes"), 0)
        return {"text": "\n".join(lines)}
    if kind == "planner":
        return {"events": [{"date": e.get("d"), "time": e.get("t"), "title": e.get("title")} for e in data.get("ev", [])],
                "tasks": [{"text": t.get("t"), "done": t.get("done"), "due": t.get("due")} for t in data.get("tk", [])]}
    return {"data": data}


# ============================================================ Paint

def _paint_objects(shapes) -> list:
    if not isinstance(shapes, list):
        raise ValueError("shapes is a list like [{\"type\": \"text\", \"text\": \"Hello\", \"x\": 100, \"y\": 80, \"w\": 600, \"size\": 64, \"color\": \"#222\"}].")
    out = []
    for i, s in enumerate(shapes):
        if not isinstance(s, dict):
            raise ValueError(f"shape {i + 1} must be an object")
        kind = str(s.get("type") or s.get("t") or "rect").lower()
        kind = {"circle": "ellipse", "oval": "ellipse", "rectangle": "rect", "box": "rect", "label": "text"}.get(kind, kind)
        if kind not in ("rect", "ellipse", "star", "text"):
            raise ValueError(f"shape {i + 1}: type is rect, ellipse, star or text, not '{kind}'.")
        num = lambda k, d: float(s.get(k, d)) if s.get(k, d) not in (None, "") else d  # noqa: E731
        o = {"id": _uid(), "t": kind, "x": num("x", 0), "y": num("y", 0), "w": num("w", 200), "h": num("h", 200),
             "rot": num("rotation", 0), "fill": str(s.get("color") or s.get("fill") or ("#111111" if kind == "text" else "#4c97ff")),
             "stroke": str(s.get("stroke") or "#111111"), "sw": num("stroke_width", 0), "op": max(0.0, min(1.0, num("opacity", 1)))}
        if kind == "rect":
            o["r"] = num("radius", 0)
        elif kind == "star":
            o["n"], o["ir"] = int(num("points", 5)), max(0.1, min(0.95, num("inner", 0.45)))
        else:
            size = num("size", 48)
            o.update({"text": str(s.get("text") or "Text"), "size": size, "h": size * 1.2, "font": str(s.get("font") or "Arial"),
                      "b": 1 if s.get("bold", True) else 0, "i": 1 if s.get("italic") else 0,
                      "al": str(s.get("align") or "center"), "ls": 0, "lh": 1.2, "curve": 0})
        out.append(o)
    return out


def _paint_thumb(w, h, bg, objs) -> str:
    """A small SVG preview for the gallery (Paint makes a real one the first time it opens the design)."""
    import base64

    k = min(1.0, 240 / w, 200 / h)
    parts = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{int(w * k)}" height="{int(h * k)}" viewBox="0 0 {int(w)} {int(h)}">',
             f'<rect width="100%" height="100%" fill="{html.escape(bg)}"/>']
    for o in objs:
        fill = html.escape(o.get("fill") or "none")
        if o["t"] == "rect":
            parts.append(f'<rect x="{o["x"]}" y="{o["y"]}" width="{o["w"]}" height="{o["h"]}" rx="{o.get("r", 0)}" fill="{fill}"/>')
        elif o["t"] == "ellipse":
            parts.append(f'<ellipse cx="{o["x"] + o["w"] / 2}" cy="{o["y"] + o["h"] / 2}" rx="{o["w"] / 2}" ry="{o["h"] / 2}" fill="{fill}"/>')
        elif o["t"] == "star":
            parts.append(f'<circle cx="{o["x"] + o["w"] / 2}" cy="{o["y"] + o["h"] / 2}" r="{min(o["w"], o["h"]) / 2.6}" fill="{fill}"/>')
        elif o["t"] == "text":
            anchor = {"left": "start", "right": "end"}.get(o.get("al"), "middle")
            x = o["x"] if anchor == "start" else o["x"] + o["w"] if anchor == "end" else o["x"] + o["w"] / 2
            parts.append(f'<text x="{x}" y="{o["y"] + o["size"]}" font-size="{o["size"]}" font-family="Arial" '
                         f'font-weight="{"bold" if o.get("b") else "normal"}" text-anchor="{anchor}" fill="{fill}">{html.escape(o["text"][:60])}</text>')
    parts.append("</svg>")
    return "data:image/svg+xml;base64," + base64.b64encode("".join(parts).encode("utf-8")).decode("ascii")


# ============================================================ the tools

def register(reg, workspace) -> None:
    """Adds the control tools to an MCP registry. workspace() -> the workspace folder."""
    store = _Store(workspace)
    creator = _Creator(workspace)

    def add(name, description, fn, params=None, required=(), read_only=False):
        if name not in reg.tools:
            reg.add(name, description, fn, params or {}, list(required), read_only=read_only)

    def safe(fn):
        def run(**kw):
            try:
                return fn(**kw)
            except ValueError as error:
                return {"ok": False, "error": str(error)}
        run.__name__ = fn.__name__
        return run

    # ---------------- Creator Studio
    def creator_blocks(query="", category=""):
        cat = _catalog()
        words = str(query or "").lower().split()

        def match(name, spec):
            text = (name + " " + spec.get("label", "") + " " + spec.get("desc", "")).lower()
            return all(w in text for w in words) and (not category or spec.get("cat") == category)

        def show(name, spec):
            args = ", ".join(f"{k}={v[1]!r}" for k, v in (spec.get("args") or {}).items())
            return f"{name}({args}) - {spec.get('label')}" + (" [holds blocks: give 'do'" + (" and 'else'" if spec.get("wrap") == 2 else "") + "]" if spec.get("wrap") else "")
        ops = [show(k, v) for k, v in cat["ops"].items() if match(k, v)]
        events = [show(k, v) + (" [objects only]" if v.get("object_only") else "") for k, v in cat["events"].items() if not category and match(k, v)]
        return {"ok": True, "events": events[:30], "blocks": ops[:60], "more_blocks": max(0, len(ops) - 60), "categories": cat["cats"],
                "object_types_2d": list(cat["types2d"]), "object_types_3d": list(cat["types3d"]),
                "tips": "Arguments are expressions: numbers, variable names (score), maths (score * 2), text in {braces} "
                        "inside text like 'Score: {score}'. Objects are named, tags start with #."}

    def creator_game_new(name, mode="2d", width=0, height=0, background="", variables=None, overwrite=False):
        mode = "3d" if str(mode).lower() == "3d" else "2d"
        import pycmd_creator

        clean = pycmd_creator._clean_name(str(name or "").strip() or "My game", "game")   # the file name Creator will use
        existing = [g["name"] for g in creator._call("games").get("games", [])]
        if not overwrite and any(g.lower() == clean.lower() for g in existing):
            return {"ok": False, "error": f"There is already a game called '{clean}'. Pick another name, or pass overwrite=true."}
        scene = {"id": _uid("s"), "name": "Level 1", "bg": str(background or ("#87ceeb" if mode == "3d" else "#1d2333")),
                 "objects": [], "scripts": [], "vars": {}, "layers": [{"id": _uid("l"), "name": "Main"}]}
        game = {"format": "pycmd-studio", "version": 1, "name": clean, "mode": mode,
                "width": int(width or 960), "height": int(height or 540),
                "settings": {"touchControls": "auto"}, "assets": [], "globals": dict(variables or {}), "clips": [], "scenes": [scene]}
        if mode == "3d":
            scene["objects"].append(creator.new_object(game, scene, "light", "Sun", {"x": 4, "y": 8, "z": 4}))
        saved = creator.save(game)
        return {"ok": True, "game": saved["name"], "path": saved.get("path"), "mode": mode, "scene": scene["name"],
                "next": "Add objects with creator_object_add, then behaviour with creator_script_add. Open it in Creator (Advanced) to play."}

    def creator_game_open(game, details=False):
        return {"ok": True, **creator.summary(creator.load(game), bool(details))}

    def creator_object_add(game, type, name="", props=None, scene=""):
        g = creator.load(game)
        sc = creator.scene(g, scene)
        o = creator.new_object(g, sc, str(type), name, props if isinstance(props, dict) else {})
        sc["objects"].append(o)
        creator.save(g)
        return {"ok": True, "object": o["name"], "type": o["type"], "x": o.get("x"), "y": o.get("y"), "scene": sc["name"]}

    def creator_object_set(game, object, props, scene=""):
        g = creator.load(game)
        o = creator.obj(creator.scene(g, scene), object)
        creator.set_props(o, props if isinstance(props, dict) else {})
        creator.save(g)
        return {"ok": True, "object": o["name"], "now": {k: o.get(k) for k in (props or {})}}

    def creator_object_remove(game, object, scene=""):
        g = creator.load(game)
        sc = creator.scene(g, scene)
        o = creator.obj(sc, object)
        sc["objects"] = [x for x in sc["objects"] if x is not o]
        creator.save(g)
        return {"ok": True, "removed": o["name"]}

    def creator_script_add(game, event, blocks, object="", event_args=None, scene="", replace=False):
        g = creator.load(game)
        sc = creator.scene(g, scene)
        target = creator.obj(sc, object) if object else sc
        script = creator.script(g, str(event), event_args if isinstance(event_args, dict) else {}, blocks, bool(object))
        if replace:
            target["scripts"] = [s for s in target.get("scripts", []) if (s.get("on") or {}).get("type") != script["on"]["type"]]
        target.setdefault("scripts", []).append(script)
        creator.save(g)
        return {"ok": True, "on": object or f"scene {sc['name']}", "when": event, "blocks": len(script["do"])}

    def creator_variables_set(game, variables):
        g = creator.load(game)
        if not isinstance(variables, dict):
            return {"ok": False, "error": "variables is an object like {\"score\": 0, \"lives\": 3}"}
        g.setdefault("globals", {}).update(variables)
        creator.save(g)
        return {"ok": True, "variables": g["globals"]}

    def creator_scene_add(game, name, background=""):
        g = creator.load(game)
        sc = {"id": _uid("s"), "name": str(name or "Scene").strip()[:60], "bg": str(background or "#1d2333"),
              "objects": [], "scripts": [], "vars": {}, "layers": [{"id": _uid("l"), "name": "Main"}]}
        g["scenes"].append(sc)
        creator.save(g)
        return {"ok": True, "scene": sc["name"], "scenes": [s["name"] for s in g["scenes"]]}

    def _block_list(script, path):
        """'2' -> (script do-list, 2); '1.0' -> (block 1's inner list, 0); '1.else.0' -> its else list."""
        parts = [p for p in str(path).strip().split(".") if p != ""]
        if not parts:
            raise ValueError("path is a block number from creator_game_open(details=true), e.g. 2, 1.0 or 1.else.0")
        items, i = script["do"], 0
        while True:
            head = parts.pop(0)
            if not head.lstrip("-").isdigit():
                raise ValueError(f"'{path}' is not a block path (numbers joined by dots, 'else' for an else-branch).")
            i = int(head)
            if not parts:
                return items, i
            if not 0 <= i < len(items):
                raise ValueError(f"There is no block {i} at '{path}'.")
            block = items[i]
            if parts[0] == "else":
                parts.pop(0)
                items = block.setdefault("else", [])
            else:
                if "in" not in block:
                    raise ValueError(f"Block {block.get('op')} at '{path}' holds no other blocks.")
                items = block["in"]
            if not parts:
                raise ValueError(f"'{path}' must end with a block number.")

    def creator_script_edit(game, action, script=0, path="", args=None, blocks=None, to="", object="", scene="", event="", event_args=None):
        g = creator.load(game)
        sc = creator.scene(g, scene)
        target = creator.obj(sc, object) if object else sc
        scripts = target.setdefault("scripts", [])
        if not scripts:
            return {"ok": False, "error": f"{object or 'The scene'} has no scripts yet - use creator_script_add."}
        pick = next((n for n, x in enumerate(scripts) if x.get("id") == script), None)
        if pick is None:
            try:
                pick = int(script)
            except (TypeError, ValueError):
                pick = -1
        if not 0 <= pick < len(scripts):
            return {"ok": False, "error": f"There is no script {script}; {object or 'the scene'} has {len(scripts)} (numbered from 0)."}
        sx = scripts[pick]
        action = str(action or "").lower()
        if action == "delete_script":
            scripts.pop(pick)
        elif action == "set_event":
            new = creator.script(g, str(event or sx["on"]["type"]), event_args if isinstance(event_args, dict) else {}, [], bool(object))
            sx["on"] = new["on"]
        elif action == "set_args":
            items, i = _block_list(sx, path)
            if not 0 <= i < len(items):
                return {"ok": False, "error": f"There is no block at '{path}'."}
            b = items[i]
            spec = _catalog()["ops"].get(b.get("op"), {})
            known = spec.get("args") or {}
            for key, value in (args or {}).items():
                if key not in known:
                    return {"ok": False, "error": f"Block '{b.get('op')}' has no argument '{key}'. Its arguments: " + (", ".join(known) or "none") + "."}
                if known[key][0] == "scene" and value:
                    value = creator.scene(g, value)["id"]
                b.setdefault("a", {})[key] = value if isinstance(value, (int, float, bool)) else str(value)
        elif action == "insert":
            items, i = _block_list(sx, path) if path != "" else (sx["do"], len(sx["do"]))
            new = creator.blocks(g, blocks if isinstance(blocks, list) else [blocks] if blocks else [])
            if not new:
                return {"ok": False, "error": "insert needs blocks."}
            items[max(0, min(i, len(items))):max(0, min(i, len(items)))] = new
        elif action == "delete":
            items, i = _block_list(sx, path)
            if not 0 <= i < len(items):
                return {"ok": False, "error": f"There is no block at '{path}'."}
            items.pop(i)
        elif action == "move":
            items, i = _block_list(sx, path)
            if not 0 <= i < len(items):
                return {"ok": False, "error": f"There is no block at '{path}'."}
            block = items.pop(i)
            dest, j = _block_list(sx, to) if str(to) != "" else (sx["do"], len(sx["do"]))
            dest.insert(max(0, min(j, len(dest))), block)
        else:
            return {"ok": False, "error": "action is set_args, insert, delete, move, set_event or delete_script."}
        creator.save(g)
        left = creator.summary(g, True)
        where = next(x for x in left["scenes"] if x["id"] == sc["id"])
        rows = (next(o for o in where["objects"] if o["name"] == target.get("name"))["scripts"] if object else where["scripts"])
        return {"ok": True, "scripts_now": rows}

    def _asset_text(rel):
        """A file shipped with the app (assets/web/...): on disk on the PC and in a checkout, inside the APK on Android."""
        roots = [os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets")]
        try:
            from pycmd_win import store as _wstore

            roots.insert(0, _wstore.assets_path())
        except Exception:  # noqa: BLE001 - not the PC app
            pass
        for root in roots:
            path = os.path.join(root, rel)
            if os.path.isfile(path):
                with open(path, encoding="utf-8") as handle:
                    return handle.read()
        try:
            from java import jclass

            app = jclass("com.chaquo.python.Python").getPlatform().getApplication()
            stream = app.getAssets().open(rel)
            try:
                return str(jclass("java.util.Scanner")(stream, "UTF-8").useDelimiter("\\A").next())
            finally:
                stream.close()
        except Exception as error:  # noqa: BLE001
            raise ValueError(f"The game player ({rel}) could not be read: {error}") from None

    def creator_export(game, format="html"):
        import html as _html
        import pycmd_creator

        g = creator.load(game)
        if not g.get("scenes"):
            return {"ok": False, "error": "This game has no scene to export."}
        three = g.get("mode") == "3d"
        runtime = _asset_text("web/studio/runtime.js")
        lib = _asset_text("web/lib/three.min.js") if three else ""

        def safe_js(t):
            return re.sub(r"</script", r"<\\/script", str(t), flags=re.I).replace("<!--", "<\\!--")
        data = json.dumps(g, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
        pixel = "#b canvas{image-rendering:pixelated}" if (g.get("settings") or {}).get("pixelArt") else ""
        page = ('<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">'
                f'<title>{_html.escape(str(g.get("name") or "Game"))}</title><style>html,body{{margin:0;height:100%;background:#000;overflow:hidden;touch-action:none}}'
                '#w{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}#b{position:relative}#b canvas{position:absolute;left:0;top:0;width:100%;height:100%;outline:none}'
                + pixel + '</style></head><body><div id="w"><div id="b"><canvas id="c" tabindex="0"></canvas></div></div>\n'
                + (f"<script>{safe_js(lib)}</script>\n" if lib else "") + f"<script>{safe_js(runtime)}</script>\n"
                + '<script>var GAME=' + data + ';var b=document.getElementById("b");function fit(){var s=Math.min(innerWidth/GAME.width,innerHeight/GAME.height);'
                'b.style.width=Math.floor(GAME.width*s)+"px";b.style.height=Math.floor(GAME.height*s)+"px"}addEventListener("resize",fit);fit();'
                'new PyStudio.Game(document.getElementById("c"),GAME,{allowJS:true}).start();document.getElementById("c").focus();</script>\n<!-- made with PyCmd Creator Studio --></body></html>\n')
        kind = str(format or "html").lower().lstrip(".")
        reply = json.loads(pycmd_creator.api("game_export", json.dumps({"html": page, "name": g.get("name"), "format": kind}), workspace()))
        if reply.get("ok") and kind == "exe":
            reply["note"] = "A Windows program (Windows 10/11): it opens the game in its own window. Unsigned, so Windows may say 'unknown publisher' (More info > Run anyway)."
            return reply
        if reply.get("ok") and kind == "apk":
            reply["note"] = "An Android app (7.0+) with no permissions, signed with this device's key. On the phone the user installs it from Files > creator (or Creator's File > Export > Android app, which has an Install button)."
            return reply
        if reply.get("ok"):
            reply["note"] = "One .html file with the player inside: it runs in any browser, offline. preview_file or web_serve can show it."
        return reply

    games = "the game's name (creator_games lists them)"
    add("creator_blocks", "Searches Creator Studio's events and blocks (393 blocks) and object types, with each block's arguments and defaults. "
        "Use it before creator_script_add.", safe(creator_blocks),
        {"query": "words, e.g. 'variable', 'move', 'sound'", "category": "optional: events, motion, looks, sound, control, vars, physics, camera, anim, game, d3..."},
        read_only=True)
    add("creator_game_new", "Makes a new Creator Studio game (2D or 3D) the user can open, edit and play in Creator (Advanced).",
        safe(creator_game_new), {"name": "game name", "mode": "2d or 3d", "width": {"type": "integer"}, "height": {"type": "integer"},
                                 "background": "scene colour, e.g. #1d2333", "variables": {"type": "object", "description": "game variables, e.g. {\"score\": 0}"},
                                 "overwrite": {"type": "boolean"}}, ["name"])
    add("creator_game_open", "Shows a Creator Studio game: its scenes, objects, variables and (details=true) every script's blocks.",
        safe(creator_game_open), {"game": games, "details": {"type": "boolean"}}, ["game"], read_only=True)
    add("creator_object_add", "Adds an object to a game's scene: rect, ellipse, polygon, star, sprite, text, button, particles, line "
        "(2D) or box, sphere, cylinder, cone, plane, torus, capsule, pyramid, text3d, image3d, light (3D). "
        "props sets x, y, w, h, color, text, font, radius, body ('none', 'solid', 'platformer', 'topdown', 'physics'), tags...",
        safe(creator_object_add), {"game": games, "type": "object type", "name": "its name (unique)",
                                   "props": {"type": "object", "description": "e.g. {\"x\": 270, \"y\": 400, \"text\": \"Score: {score}\"}"},
                                   "scene": "scene name (default: the first)"}, ["game", "type"])
    add("creator_object_set", "Changes an object's properties (position, size, colour, text, body, tags...).", safe(creator_object_set),
        {"game": games, "object": "object name", "props": {"type": "object"}, "scene": "scene name"}, ["game", "object", "props"])
    add("creator_object_remove", "Removes an object from a scene.", safe(creator_object_remove),
        {"game": games, "object": "object name", "scene": "scene name"}, ["game", "object"])
    add("creator_script_add", "Gives an object (or the scene) behaviour: when <event> do <blocks>. Events: start, tick, click, key, "
        "touch, timer, message, clone... Blocks: [{\"op\": \"change_var\", \"args\": {\"name\": \"score\", \"v\": \"1\"}}, "
        "{\"op\": \"if_\", \"args\": {\"cond\": \"score > 9\"}, \"do\": [...]}]. Unknown blocks are refused with suggestions.",
        safe(creator_script_add), {"game": games, "event": "event name, e.g. click", "blocks": {"type": "array", "items": {"type": "object"}},
                                   "object": "object name ('' = the scene itself)", "event_args": {"type": "object", "description": "e.g. {\"key\": \"Space\", \"phase\": \"pressed\"}"},
                                   "scene": "scene name", "replace": {"type": "boolean", "description": "remove this object's scripts for the same event first"}},
        ["game", "event", "blocks"])
    add("creator_variables_set", "Sets a game's variables and their starting values, e.g. {\"score\": 0, \"lives\": 3}.",
        safe(creator_variables_set), {"game": games, "variables": {"type": "object"}}, ["game", "variables"])
    add("creator_scene_add", "Adds a scene (a level, a menu, a game-over screen) to a game.", safe(creator_scene_add),
        {"game": games, "name": "scene name", "background": "colour"}, ["game", "name"])
    add("creator_script_edit", "Edits one script of an object (or the scene) block by block. creator_game_open(details=true) numbers "
        "scripts and blocks: path '2' = block 2, '1.0' = first block inside block 1, '1.else.0' = its else. actions: set_args "
        "(change a block's values), insert (blocks before path; no path = at the end), delete, move (path -> to), set_event, delete_script.",
        safe(creator_script_edit), {"game": games, "action": "set_args, insert, delete, move, set_event or delete_script",
                                    "script": "script number (or id)", "path": "block path, e.g. 0, 2.1, 1.else.0", "args": {"type": "object", "description": "set_args: e.g. {\"v\": \"5\"}"},
                                    "blocks": {"type": "array", "items": {"type": "object"}, "description": "insert: blocks as in creator_script_add"},
                                    "to": "move: destination path", "object": "object name ('' = the scene)", "scene": "scene name",
                                    "event": "set_event: new event", "event_args": {"type": "object"}}, ["game", "action"])
    add("creator_export", "Exports a Creator game into creator/: format html (default) = ONE standalone .html that plays in any browser, "
        "offline; exe = a Windows program; apk = an Android app (its own icon on the home screen). Works on the phone and the PC.",
        safe(creator_export), {"game": games, "format": {"type": "string", "enum": ["html", "exe", "apk"], "description": "html, exe or apk"}}, ["game"])

    # ---------------- Terminal (11.0.1): a real Linux on the phone, WSL/BusyBox on the PC
    def terminal_status():
        import pycmd_term

        st = pycmd_term.status()
        return {"ok": True, "platform": st["platform"], "installing": st["job"],
                "shells": [{"id": k["id"], "title": k["title"], "ready": k["ready"]} for k in st["kinds"]],
                "open_tabs": len(st["sessions"])}

    def terminal_run(command, timeout=60):
        import pycmd_term

        try:
            seconds = float(timeout or 60)
        except (TypeError, ValueError):
            seconds = 60.0
        return pycmd_term.run(str(command or ""), seconds, "", workspace())

    def terminal_install(distro="alpine"):
        import pycmd_term

        return pycmd_term.install(str(distro or "alpine"))

    add("terminal_status", "Which shells the Terminal tab can open here (Linux: alpine/ubuntu on the phone; wsl, busybox, powershell, cmd on Windows) "
        "and whether each is installed.", terminal_status, read_only=True)
    add("terminal_run", "Runs ONE shell command to the end in PyCmd's Linux (Alpine or Ubuntu in proot on Android; WSL or BusyBox on Windows) "
        "and returns its output. The user's PyCmd files are at ~/PyCmd there. Install tools with 'apk add X' (Alpine) or "
        "'apt-get install -y X' (Ubuntu). On Atlarilic OS it runs in Forge instead, in a copy of the PyCmd folder (the result says so). Not for programs that wait for typing - tell the user to use Console > Terminal for those.",
        terminal_run, {"command": "the shell command", "timeout": "seconds to wait, default 60, at most 600"}, ["command"])
    add("terminal_install", "Downloads a Linux for the Terminal: alpine (4 MB, apk) or ubuntu (30 MB, apt). Ask the user first; "
        "poll terminal_status until it is ready.", terminal_install, {"distro": {"type": "string", "enum": ["alpine", "ubuntu"]}})

    # ---------------- Office
    def _docs(data=None):
        data = data if data is not None else store.read()
        docs = _jload(data.get("office.docs"), [])
        known = {d.get("id") for d in docs}
        for it in _jload(data.get("office.inbox"), []):
            if it.get("id") not in known:
                docs.insert(0, {k: it.get(k) for k in ("id", "type", "name", "mod", "size")})
                known.add(it.get("id"))
        return [d for d in docs if isinstance(d, dict) and d.get("id")]

    def _find(doc, data=None):
        docs = _docs(data)
        low = str(doc or "").strip().lower()
        for d in docs:
            if d["id"] == doc or str(d.get("name", "")).lower() == low:
                return d
        hits = [d for d in docs if low and low in str(d.get("name", "")).lower()]
        if len(hits) == 1:
            return hits[0]
        raise ValueError(f"There is no Office document '{doc}'." + _closest(doc, [d.get("name", "") for d in docs]) + " office_list lists them.")

    def _put(meta, data, op):
        text = json.dumps(data, separators=(",", ":"))
        if len(text) > MAX_TEXT * 4:
            raise ValueError("That document is too big.")
        meta = dict(meta, mod=int(time.time() * 1000), size=len(text.encode("utf-8")))

        def change(st):
            docs = _jload(st.get("office.docs"), [])
            row = next((d for d in docs if d.get("id") == meta["id"]), None)
            if row is None:
                docs.insert(0, dict(meta))
            else:
                row.update(name=meta["name"], mod=meta["mod"], size=meta["size"])
            inbox = [i for i in _jload(st.get("office.inbox"), []) if i.get("id") != meta["id"]] + [dict(meta, op=op)]
            return {"office.d." + meta["id"]: _Raw(text), "office.docs": docs, "office.inbox": inbox[-50:]}

        reply = store.change(change)
        if not reply.get("ok"):
            raise ValueError(reply["error"])
        return meta

    def office_list():
        return {"ok": True, "documents": [{"name": d.get("name"), "kind": OFFICE_NAMES.get(d.get("type"), d.get("type")), "id": d["id"],
                                           "size": d.get("size"), "changed": d.get("mod")} for d in _docs()]}

    def office_new(kind, content, name="", theme=""):
        k = OFFICE_KINDS.get(str(kind or "").lower())
        if not k:
            return {"ok": False, "error": "kind is one of: doc (Quill), markdown, sheet (Cells), slides (Deck), flowchart (Boxes), outline, planner."}
        data = office_data(k, content, theme)
        existing = [d for d in _docs() if d.get("type") == k]
        meta = {"id": _uid(), "type": k, "name": str(name or "").strip()[:80] or f"{OFFICE_NAMES[k]} {len(existing) + 1}"}
        meta = _put(meta, data, "new")
        return {"ok": True, "document": meta["name"], "kind": OFFICE_NAMES[k], "id": meta["id"], "size": meta["size"],
                "tip": "It is in Office > My files (it opens there straight away if Office is open)."}

    def office_read(doc):
        data = store.read()
        meta = _find(doc, data)
        body = _jload(data.get("office.d." + meta["id"]), None)
        if body is None:
            return {"ok": False, "error": "That document has no saved content yet."}
        return {"ok": True, "document": meta.get("name"), "kind": OFFICE_NAMES.get(meta.get("type"), meta.get("type")), **office_text(meta.get("type"), body)}

    def office_update(doc, content, mode="replace", name="", theme=""):
        data = store.read()
        meta = _find(doc, data)
        kind = meta.get("type")
        if kind not in OFFICE_NAMES:
            return {"ok": False, "error": f"The AI can change Quill, Markdown, Cells, Deck, Boxes, Outline and Planner documents, not {kind}."}
        old = _jload(data.get("office.d." + meta["id"]), None) or {}
        append = str(mode).lower() == "append"
        new = office_data(kind, content, theme if theme != "" else old.get("theme"))
        if append:
            if kind == "quill":
                new = {"html": str(old.get("html", "")) + new["html"]}
            elif kind == "md":
                new = {"t": str(old.get("t", "")).rstrip("\n") + "\n\n" + new["t"]}
            elif kind == "cells":
                used = max([int(re.sub(r"\D", "", k) or 0) for k in (old.get("v") or {})] or [0])
                v = dict(old.get("v") or {})
                for key, value in new["v"].items():
                    col, row = re.match(r"([A-Z]+)(\d+)", key).groups()
                    v[col + str(int(row) + used)] = value
                new = dict(old, v=v, rows=max(int(old.get("rows") or 30), used + new["rows"]), cols=max(int(old.get("cols") or 8), new["cols"]))
            elif kind == "deck":
                new = dict(old, slides=(old.get("slides") or []) + _slides(content if isinstance(content, (list, str)) else [content],
                                                                          _theme(old.get("theme", 0)), first_is_title=False))
            elif kind in ("boxes",):
                new = {"nodes": (old.get("nodes") or []) + new["nodes"], "edges": (old.get("edges") or []) + new["edges"]}
            elif kind == "outline":
                new = {"nodes": (old.get("nodes") or []) + new["nodes"]}
            elif kind == "planner":
                new = {"ev": (old.get("ev") or []) + new["ev"], "tk": (old.get("tk") or []) + new["tk"]}
        elif kind == "cells":           # keep column widths, and number formats of cells that still have a value
            new = dict(old, **dict(new, f={k: f for k, f in (old.get("f") or {}).items() if k in new["v"]}))
        meta = _put(dict(meta, name=str(name or meta.get("name"))[:80]), new, "update")
        return {"ok": True, "document": meta["name"], "mode": "append" if append else "replace", "size": meta["size"]}

    add("office_list", "Lists the Office documents (Quill docs, sheets, slides, flowcharts...).", safe(office_list), read_only=True)
    add("office_new", "Makes an Office document the user can open and edit. content by kind - doc: Markdown or HTML; "
        "markdown: text; sheet: rows [[\"Item\",\"Qty\"],[\"Pens\",\"3\"]] or CSV, =SUM(B2:B9) works; "
        "slides: [{\"title\":\"..\",\"bullets\":[\"..\"]}] or Markdown, '---' between slides; flowchart: lines 'A -> B?: yes'; "
        "outline: indented lines; planner: {events:[{date,time,title}],tasks:[{text,due}]}.",
        safe(office_new), {"kind": "doc, markdown, sheet, slides, flowchart, outline or planner", "content": "the content (see the description)",
                           "name": "document name", "theme": "slides only: Midnight, Paper, Forest, Sunset or Mono"}, ["kind", "content"])
    add("office_read", "Reads an Office document (by name or id) as text, rows, slides, nodes...", safe(office_read),
        {"doc": "document name or id"}, ["doc"], read_only=True)
    add("office_update", "Changes an Office document: mode 'replace' rewrites it, 'append' adds to the end (text, rows, slides, "
        "boxes, outline items, events/tasks). Content is shaped as for office_new.", safe(office_update),
        {"doc": "document name or id", "content": "new content", "mode": "replace or append", "name": "optional new name", "theme": "slides only"},
        ["doc", "content"])

    # ---------------- Notes boards
    def _board(board_id=""):
        import pycmd_board

        if not board_id:                       # the board open in Notes right now, else the current one
            board_id = pycmd_board.live_ui().get("board", "")
            if board_id:
                reply = json.loads(pycmd_board.api("load", json.dumps({"id": board_id, "peek": True}), workspace()))
                if reply.get("ok") and reply.get("id") == board_id:
                    return reply["id"], reply["board"]
                board_id = ""
        if board_id:
            listing = json.loads(pycmd_board.api("listing", "{}", workspace()))
            low = str(board_id).lower()
            row = next((b for b in listing.get("boards", []) if b["id"] == board_id or str(b["name"]).lower() == low), None)
            if row is None:
                raise ValueError(f"There is no board '{board_id}'." + _closest(board_id, [b["name"] for b in listing.get("boards", [])]))
            board_id = row["id"]
        reply = json.loads(pycmd_board.api("load", json.dumps({"id": board_id, "peek": True}), workspace()))
        if not reply.get("ok"):
            raise ValueError(reply.get("error") or "The board could not be opened.")
        return reply["id"], reply["board"]

    def _board_save(board_id, board):
        import pycmd_board

        reply = json.loads(pycmd_board.api("save", json.dumps({"id": board_id, "board": board}), workspace()))
        if not reply.get("ok"):
            raise ValueError(reply.get("error") or "The board could not be saved.")

    sizes = {"note": (220, 140), "heading": (320, 60), "todo": (240, 150), "link": (240, 90), "code": (320, 170), "frame": (420, 320)}
    colours = ["none", "yellow", "green", "blue", "pink", "purple", "orange", "red", "gray"]

    def notes_add(text="", kind="note", board="", items=None, url="", color="", x=None, y=None, due=""):
        kind = str(kind or "note").lower()
        if kind not in sizes:
            return {"ok": False, "error": "kind is note, heading, todo, link, code or frame."}
        colour = str(color or ("none" if kind in ("heading", "frame", "code") else "yellow")).lower()
        if colour not in colours:
            return {"ok": False, "error": "color is one of: " + ", ".join(colours) + "."}
        board_id, b = _board(board)
        cards = b.setdefault("cards", [])
        w, h = sizes[kind]
        if x is None or y is None:            # under everything already there, left-aligned with it
            x = min([c.get("x", 40) for c in cards] or [40])
            y = max([c.get("y", 0) + c.get("h", 0) for c in cards] or [20]) + 30
        card = {"id": f"c{int(time.time() * 1000):x}{os.urandom(2).hex()}", "type": kind, "x": int(x), "y": int(y), "w": w, "h": h,
                "text": str(text), "color": colour}
        if kind == "todo":
            card["items"] = [{"t": str(i.get("text") if isinstance(i, dict) else i), "done": bool(i.get("done")) if isinstance(i, dict) else False}
                             for i in (items or [])]
            card["h"] = max(h, 60 + 30 * len(card["items"]))
        if kind == "link":
            if not re.match(r"https?://", str(url)):
                return {"ok": False, "error": "A link card needs a url starting with http:// or https://"}
            card["url"] = str(url)
        if due:
            card["due"] = str(due)
        cards.append(card)
        _board_save(board_id, b)
        return {"ok": True, "card": card["id"], "board": b.get("name"), "kind": kind}

    def _card_find(cards, which):
        """A card by id, by its exact text, or by a piece of text only one card has."""
        low = str(which).strip().lower()
        for c in cards:
            if c.get("id") == which or str(c.get("text", "")).strip().lower() == low:
                return c
        hits = [c for c in cards if low and low in str(c.get("text", "")).lower()]
        if len(hits) == 1:
            return hits[0]
        if hits:
            raise ValueError(f"{len(hits)} cards match '{which}': " + ", ".join(f"{c['id']} ({str(c.get('text', ''))[:30]!r})" for c in hits[:6]) + " - use the id.")
        raise ValueError(f"No card matches '{which}'. notes_read lists the cards with their ids.")

    def _cards_arg(cards, value):
        if value in (None, "", []):
            return []
        items = value if isinstance(value, list) else [value]
        if items == ["selected"] or items == ["selection"]:
            import pycmd_board

            chosen = set(pycmd_board.live_ui().get("selected") or [])
            return [c for c in cards if c.get("id") in chosen]
        out = []
        for w in items:
            c = _card_find(cards, w)
            if c not in out:
                out.append(c)
        return out

    def _show(c, full=False):
        row = {"id": c.get("id"), "type": c.get("type"), "x": c.get("x"), "y": c.get("y"), "w": c.get("w"), "h": c.get("h"),
               "color": c.get("color"), "text": str(c.get("text", ""))[: 4000 if full else 240]}
        if c.get("items"):
            row["items"] = [{"text": i.get("t", ""), "done": bool(i.get("done"))} for i in c["items"]]
        for k in ("url", "due", "locked", "pinned"):
            if c.get(k):
                row[k] = c[k]
        if c.get("type") == "image":
            row["image"] = True
            row.pop("text", None) if not row["text"] else None
        return row

    def notes_read(board="", card="", query=""):
        import pycmd_board

        board_id, b = _board(board)
        cards = b.get("cards", [])
        ui = pycmd_board.live_ui()
        selected = ui.get("selected", []) if ui.get("board") == board_id else []
        if card:
            c = _card_find(cards, card)
            links = [l for l in b.get("links", []) if c["id"] in (l.get("from"), l.get("to"))]
            return {"ok": True, "board": b.get("name"), "card": _show(c, True), "links": links, "selected": c["id"] in selected}
        rows = [c for c in cards if not query or str(query).lower() in str(c.get("text", "")).lower()]
        names = {c.get("id"): str(c.get("text", ""))[:30] for c in cards}
        out = {"ok": True, "board": b.get("name"), "board_id": board_id, "open_in_notes": ui.get("board") == board_id,
               "selected": selected, "cards": [_show(c) for c in rows[:200]], "count": len(rows),
               "links": [{"id": l.get("id"), "from": l.get("from"), "to": l.get("to"), "from_text": names.get(l.get("from")),
                          "to_text": names.get(l.get("to")), "label": l.get("label", "")} for l in b.get("links", [])][:200],
               "note": "x,y is a card's top-left corner on the board (y grows downward); w,h its size."}
        if ui.get("board") == board_id and ui.get("view"):
            out["view"] = ui["view"]
        return out

    def notes_update(card, board="", text=None, x=None, y=None, w=None, h=None, dx=None, dy=None, color=None, items=None,
                     check=None, uncheck=None, add_items=None, due=None, url=None, locked=None, pinned=None):
        board_id, b = _board(board)
        targets = _cards_arg(b.get("cards", []), card)
        if not targets:
            return {"ok": False, "error": "Say which card (id or text), or 'selected' for what is selected in Notes."}
        if color is not None and str(color).lower() not in colours:
            return {"ok": False, "error": "color is one of: " + ", ".join(colours) + "."}
        for c in targets:
            if text is not None and len(targets) == 1:
                c["text"] = str(text)
            if x is not None:
                c["x"] = int(x)
            if y is not None:
                c["y"] = int(y)
            if dx:
                c["x"] = int(c.get("x", 0) + float(dx))
            if dy:
                c["y"] = int(c.get("y", 0) + float(dy))
            if w is not None:
                c["w"] = max(60, int(w))
            if h is not None:
                c["h"] = max(40, int(h))
            if color is not None:
                c["color"] = str(color).lower()
            if items is not None and c.get("type") == "todo":
                c["items"] = [{"t": str(i.get("text") if isinstance(i, dict) else i), "done": bool(i.get("done")) if isinstance(i, dict) else False} for i in items]
            if add_items and c.get("type") == "todo":
                c.setdefault("items", []).extend({"t": str(i), "done": False} for i in (add_items if isinstance(add_items, list) else [add_items]))
            for flag, value in ((True, check), (False, uncheck)):
                for want in (value if isinstance(value, list) else [value]) if value not in (None, "") else []:
                    rows = c.get("items") or []
                    hit = rows[int(want)] if str(want).isdigit() and int(want) < len(rows) else next((r for r in rows if str(want).lower() in r.get("t", "").lower()), None)
                    if hit is None:
                        raise ValueError(f"No to-do item matches '{want}'.")
                    hit["done"] = flag
            if c.get("type") == "todo":
                c["h"] = max(int(c.get("h", 150)), 60 + 30 * len(c.get("items") or []))
            if due is not None:
                c["due"] = str(due) if due else ""
                if not due:
                    c.pop("due", None)
            if url is not None and c.get("type") == "link":
                if not re.match(r"https?://", str(url)):
                    return {"ok": False, "error": "url must start with http:// or https://"}
                c["url"] = str(url)
            if locked is not None:
                c["locked"] = bool(locked)
            if pinned is not None:
                c["pinned"] = bool(pinned)
        _board_save(board_id, b)
        return {"ok": True, "changed": [_show(c) for c in targets]}

    def notes_delete(cards, board="", links_only=False):
        board_id, b = _board(board)
        gone = _cards_arg(b.get("cards", []), cards)
        if not gone:
            return {"ok": False, "error": "Say which cards (ids or text), or 'selected'."}
        ids = {c["id"] for c in gone}
        before = len(b.get("links", []))
        b["links"] = [l for l in b.get("links", []) if l.get("from") not in ids and l.get("to") not in ids]
        if not links_only:
            b["cards"] = [c for c in b.get("cards", []) if c["id"] not in ids]
        _board_save(board_id, b)
        return {"ok": True, "deleted": 0 if links_only else len(ids), "links_removed": before - len(b["links"]),
                "texts": [str(c.get("text", ""))[:40] for c in gone]}

    def notes_select(cards, board="", show=True):
        import pycmd_board

        board_id, b = _board(board)
        chosen = _cards_arg(b.get("cards", []), cards) if cards not in ("none", "nothing") else []
        pycmd_board.ask_page(board_id, [c["id"] for c in chosen], bool(show))
        open_now = pycmd_board.live_ui().get("board") is not None and bool(pycmd_board.live_ui())
        return {"ok": True, "selected": [c["id"] for c in chosen], "board": b.get("name"),
                "note": "Selected in Notes." if open_now else "Notes is not open right now: it selects them when the user opens Notes (within 30 s)."}

    def notes_arrange(cards, layout="grid", gap=30, columns=0, x=None, y=None, board=""):
        board_id, b = _board(board)
        group = _cards_arg(b.get("cards", []), cards)
        if len(group) < 2:
            return {"ok": False, "error": "Arrange needs two or more cards."}
        layout = str(layout or "grid").lower()
        if layout not in ("grid", "row", "column", "align-left", "align-top", "align-center", "align-middle"):
            return {"ok": False, "error": "layout is grid, row, column, align-left, align-top, align-center or align-middle."}
        gap = int(gap if gap is not None else 30)
        left = int(x if x is not None else min(c.get("x", 0) for c in group))
        top = int(y if y is not None else min(c.get("y", 0) for c in group))
        if layout == "row":
            group.sort(key=lambda c: c.get("x", 0))
            at = left
            for c in group:
                c["x"], c["y"], at = at, top, at + c.get("w", 200) + gap
        elif layout == "column":
            group.sort(key=lambda c: c.get("y", 0))
            at = top
            for c in group:
                c["x"], c["y"], at = left, at, at + c.get("h", 120) + gap
        elif layout == "grid":
            group.sort(key=lambda c: (c.get("y", 0), c.get("x", 0)))
            cols = int(columns) or max(1, round(len(group) ** 0.5 + 0.49))
            cw = max(c.get("w", 200) for c in group) + gap
            rows = [group[i:i + cols] for i in range(0, len(group), cols)]
            at = top
            for row in rows:
                for i, c in enumerate(row):
                    c["x"], c["y"] = left + i * cw, at
                at += max(c.get("h", 120) for c in row) + gap
        elif layout == "align-left":
            for c in group:
                c["x"] = left
        elif layout == "align-top":
            for c in group:
                c["y"] = top
        elif layout == "align-center":
            mid = sum(c.get("x", 0) + c.get("w", 0) / 2 for c in group) / len(group)
            for c in group:
                c["x"] = int(mid - c.get("w", 0) / 2)
        else:
            mid = sum(c.get("y", 0) + c.get("h", 0) / 2 for c in group) / len(group)
            for c in group:
                c["y"] = int(mid - c.get("h", 0) / 2)
        _board_save(board_id, b)
        return {"ok": True, "cards": [{"id": c["id"], "x": c["x"], "y": c["y"]} for c in group]}

    def notes_board(action="list", board="", name="", template="blank"):
        """Whole boards: list, new (blank or a template), open (shows it in Notes), rename, delete."""
        import pycmd_board

        action = str(action or "list").lower()
        call = lambda op, body: json.loads(pycmd_board.api(op, json.dumps(body), workspace()))
        if action == "list":
            listing = call("listing", {})
            ui = pycmd_board.live_ui()
            return {"ok": True, "boards": [{"id": b["id"], "name": b["name"], "cards": b["cards"]} for b in listing.get("boards", [])],
                    "current": listing.get("current"), "open_in_notes": ui.get("board", "")}
        if action == "new":
            kinds = ("blank", "kanban", "mindmap", "week", "project", "proscons")
            if template not in kinds:
                return {"ok": False, "error": "template is one of: " + ", ".join(kinds) + "."}
            made = call("create", {"name": str(name or "").strip()[:60], "template": template})
            if not made.get("ok"):
                return made
            if name:
                made["board"]["name"] = str(name).strip()[:60]
                _board_save(made["id"], made["board"])
            pycmd_board.ask_page(made["id"], [], False)
            return {"ok": True, "board": made["board"].get("name"), "board_id": made["id"], "cards": len(made["board"].get("cards", [])),
                    "note": "It is the current board now (and opens in Notes if Notes is on screen). Add cards with notes_add."}
        if action not in ("open", "rename", "delete"):
            return {"ok": False, "error": "action is list, new, open, rename or delete."}
        board_id, b = _board(board)
        if action == "open":
            pycmd_board.ask_page(board_id, [], False)
            call("load", {"id": board_id})          # also the current board for next time
            return {"ok": True, "board": b.get("name"), "board_id": board_id}
        if action == "rename":
            if not str(name or "").strip():
                return {"ok": False, "error": "rename needs a name."}
            old = b.get("name")
            b["name"] = str(name).strip()[:60]
            _board_save(board_id, b)
            return {"ok": True, "renamed": old, "to": b["name"]}
        gone = call("remove", {"id": board_id})
        return {"ok": bool(gone.get("ok")), "deleted": b.get("name"), "cards": len(b.get("cards", []))}

    def notes_link(source, target, label="", board=""):
        board_id, b = _board(board)
        cards = b.get("cards", [])
        a, z = _card_find(cards, source), _card_find(cards, target)
        b.setdefault("links", []).append({"id": f"l{int(time.time() * 1000):x}{os.urandom(2).hex()}", "from": a["id"], "to": z["id"],
                                          "label": str(label), "style": "arrow"})
        _board_save(board_id, b)
        return {"ok": True, "from": a.get("text", "")[:40], "to": z.get("text", "")[:40]}

    add("notes_add", "Adds a card to a Notes board (default: the current one): a sticky note, a heading, a to-do list (items), "
        "a link (url), code or a frame. It is placed under the cards already there.", safe(notes_add),
        {"text": "what the card says (a to-do list's title)", "kind": "note, heading, todo, link, code or frame", "board": "board name (optional)",
         "items": {"type": "array", "items": {"type": "string"}, "description": "to-do items"}, "url": "link cards",
         "color": "none, yellow, green, blue, pink, purple, orange, red, gray", "x": {"type": "number"}, "y": {"type": "number"},
         "due": "YYYY-MM-DD (optional)"}, ["text"])
    add("notes_link", "Draws an arrow between two cards on a Notes board (cards by id or by their text).", safe(notes_link),
        {"source": "first card", "target": "second card", "label": "optional label", "board": "board name (optional)"}, ["source", "target"])
    add("notes_board", "Notes boards themselves: list them, make a new one (blank or a template: kanban, mindmap, week, project, "
        "proscons), open one in Notes, rename or delete one. Then notes_add / notes_update work on it.", safe(notes_board),
        {"action": "list, new, open, rename or delete", "board": "the board (name or id) for open/rename/delete", "name": "new or renamed board's name",
         "template": "for new: blank, kanban, mindmap, week, project or proscons"}, ["action"])
    cards_param = {"description": "card ids or texts (a list or one), or \"selected\" for what the user selected in Notes"}
    add("notes_read", "Reads a Notes board (default: the one open in Notes): every card with id, type, text, x/y position, size, "
        "colour and to-do items, the arrows, and which cards the user has selected right now. card= reads one card in full.",
        safe(notes_read), {"board": "board name (optional)", "card": "one card (id or text) to read in full", "query": "only cards containing this text"},
        read_only=True)
    add("notes_update", "Changes Notes cards: text, position (x,y or move by dx,dy), size (w,h), colour, to-do items (items replaces, "
        "add_items adds, check/uncheck by index or text), due date, url, lock, pin. Use card=\"selected\" for the user's selection.",
        safe(notes_update), {"card": cards_param, "board": "board name (optional)", "text": "new text (one card)", "x": {"type": "number"}, "y": {"type": "number"},
                              "w": {"type": "number"}, "h": {"type": "number"}, "dx": {"type": "number"}, "dy": {"type": "number"},
                              "color": "none, yellow, green, blue, pink, purple, orange, red, gray",
                              "items": {"type": "array", "items": {"type": "string"}}, "add_items": {"type": "array", "items": {"type": "string"}},
                              "check": "item index or text (or a list)", "uncheck": "item index or text (or a list)", "due": "YYYY-MM-DD, or empty to clear",
                              "url": "link cards", "locked": {"type": "boolean"}, "pinned": {"type": "boolean"}}, ["card"])
    add("notes_delete", "Deletes Notes cards (and their arrows); links_only=true removes only the arrows touching them.", safe(notes_delete),
        {"cards": cards_param, "board": "board name (optional)", "links_only": {"type": "boolean"}}, ["cards"])
    add("notes_select", "Selects cards in the Notes page the user sees and scrolls them into view (opens that board). cards=\"none\" clears it.",
        safe(notes_select), {"cards": cards_param, "board": "board name (optional)", "show": {"type": "boolean", "description": "scroll to them (default true)"}},
        ["cards"], read_only=True)
    add("notes_arrange", "Lays out Notes cards: grid, row, column, or aligns them (align-left, align-top, align-center, align-middle).",
        safe(notes_arrange), {"cards": cards_param, "layout": "grid, row, column, align-left, align-top, align-center, align-middle",
                              "gap": {"type": "number"}, "columns": {"type": "number"}, "x": {"type": "number"}, "y": {"type": "number"},
                              "board": "board name (optional)"}, ["cards"])

    # ---------------- Paint
    def paint_new(name, shapes, width=1080, height=1080, background="#ffffff", background2=""):
        w, h = int(width or 1080), int(height or 1080)
        if not (16 <= w <= 8000 and 16 <= h <= 8000):
            return {"ok": False, "error": "width and height are 16 to 8000 pixels."}
        objs = _paint_objects(shapes)
        bg1, bg2 = str(background or "#ffffff"), str(background2 or "")
        bg = {"mode": "grad", "c": bg1, "g": {"c1": bg1, "c2": bg2, "a": 90}} if bg2 else {"mode": "color", "c": bg1, "g": {"c1": bg1, "c2": bg1, "a": 0}}
        layer = {"id": _uid(), "name": "Layer 1", "vis": True, "lock": False, "op": 1, "objs": objs, "r": None}
        rec = {"v": 1, "id": _uid(), "name": str(name or "AI design")[:80], "w": w, "h": h, "bg": bg, "guides": [], "act": layer["id"],
               "rig": None, "assets": {}, "layers": [layer]}
        entry = {"id": rec["id"], "name": rec["name"], "w": w, "h": h, "t": int(time.time() * 1000), "th": _paint_thumb(w, h, bg1, objs)}

        def change(st):
            index = [i for i in _jload(st.get("paint.index"), []) if i.get("id") != rec["id"]] + [entry]
            inbox = (_jload(st.get("paint.inbox"), []) + [rec["id"]])[-20:]
            return {"paint.d." + rec["id"]: rec, "paint.index": index, "paint.cur": rec["id"], "paint.inbox": inbox}
        reply = store.change(change)
        if not reply.get("ok"):
            return reply
        return {"ok": True, "design": rec["name"], "size": [w, h], "shapes": len(objs),
                "tip": "Open the Paint tab: the design opens there, ready to edit."}

    def paint_list():
        return {"ok": True, "designs": [{"name": i.get("name"), "size": [i.get("w"), i.get("h")], "id": i.get("id")}
                                        for i in sorted(store.get("paint.index", []), key=lambda i: -int(i.get("t") or 0))]}

    add("paint_new", "Makes a Paint design (a poster, a social post, a card...) from shapes: rect, ellipse, star and text, each with "
        "x, y, w, h, color and (text) text, size, font, bold, italic, align (left/center/right). The user can keep editing it in Paint.",
        safe(paint_new), {"name": "design name", "shapes": {"type": "array", "items": {"type": "object"}},
                          "width": {"type": "integer"}, "height": {"type": "integer"}, "background": "colour", "background2": "optional second colour for a gradient"},
        ["name", "shapes"])
    add("paint_list", "Lists the Paint designs.", safe(paint_list), read_only=True)

    # ---------------- how-to guides for the AI (not the user's Guides tab)
    import pycmd_ai_guides

    add("guide_list", "Lists the how-to guides for using PyCmd's apps through these tools (Creator, Notes, Office, Paint, files, the app).",
        lambda: pycmd_ai_guides.listing(), read_only=True)
    add("guide_read", "Reads a how-to guide: exact steps, tool arguments, block names and recipes. Read the app's guide BEFORE building "
        "in it (games: 'creator', boards: 'notes', documents: 'office', designs: 'paint').", safe(pycmd_ai_guides.read),
        {"name": "creator, notes, office, paint, files or app", "section": "optional: only the part whose heading starts with this, e.g. 'Recipes'"},
        ["name"], read_only=True)
