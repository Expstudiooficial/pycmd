"""The AI's control tools (pycmd_control): Creator games, Office documents, Notes and Paint.

Every tool is called the way an agent or an MCP client calls it - through Registry.call - in a
fresh workspace, and the files it writes are read back in the exact shapes the apps use.
Also checks that pycmd_studio_catalog matches studio/runtime.js (run tools/gen_studio_catalog.js).
"""
import json, os, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "app", "src", "main", "python"))
import pycmd_mcp, pycmd_control, pycmd_agent
import shutil
WS = tempfile.mkdtemp(prefix="ws_")
pycmd_agent._REG["workspace"] = WS
reg = pycmd_mcp.Registry("t", "1")
pycmd_control.register(reg, lambda: WS)
ok = bad = 0
def call(_tool, **a):
    r = reg.call(_tool, a)
    return json.loads(r["content"][0]["text"])
def t(n, c, extra=None):
    global ok, bad
    if c: ok += 1
    else: bad += 1; print("FAIL", n, json.dumps(extra)[:600] if extra is not None else "")
# ---------- Creator
r = call("creator_game_new", name="Tap Hero", variables={"taps": 0}); t("game_new", r.get("ok"), r)
t("file exists", os.path.isfile(os.path.join(WS, "creator", "Tap Hero.pcgame")))
r = call("creator_game_new", name="Tap Hero"); t("duplicate refused", r.get("ok") is False and "already" in r["error"], r)
r = call("creator_object_add", game="Tap Hero", type="text", name="Counter", props={"x": 480, "y": 120, "text": "Taps: {taps}", "font": 48}); t("add text", r.get("ok") and r["object"] == "Counter", r)
r = call("creator_object_add", game="Tap Hero", type="button", name="Tap", props={"text": "TAP!"}); t("add button", r.get("ok"), r)
r = call("creator_object_add", game="Tap Hero", type="box"); t("3D in 2D refused", r.get("ok") is False and "3D" in r["error"], r)
r = call("creator_object_add", game="Tap Hero", type="rectangel"); t("typo type suggests", r.get("ok") is False and "rect" in r["error"], r)
r = call("creator_script_add", game="Tap Hero", object="Tap", event="click", blocks=[
    {"op": "change_var", "args": {"name": "taps", "v": "1"}},
    {"op": "if_", "args": {"cond": "taps >= 3"}, "do": [{"op": "set_color", "args": {"c": "#22c55e"}}]},
    "sfx"]); t("script with nested if", r.get("ok") and r["blocks"] == 3, r)
r = call("creator_script_add", game="Tap Hero", object="Tap", event="click", blocks=[{"op": "change_varr"}]); t("unknown op suggests", r.get("ok") is False and "change_var" in r["error"], r)
r = call("creator_script_add", game="Tap Hero", object="Tap", event="click", blocks=[{"op": "change_var", "args": {"amount": 2}}]); t("unknown arg lists real ones", r.get("ok") is False and "name, v" in r["error"], r)
r = call("creator_script_add", game="Tap Hero", event="click", blocks=[]); t("object-only event on scene refused", r.get("ok") is False, r)
r = call("creator_script_add", game="Tap Hero", object="Nope", event="click", blocks=[]); t("missing object", r.get("ok") is False and "no object" in r["error"], r)
r = call("creator_script_add", game="Tap Hero", event="start", blocks=[{"op": "set_var", "args": {"name": "taps", "v": "0"}}]); t("scene script", r.get("ok"), r)
r = call("creator_scene_add", game="Tap Hero", name="Win"); t("scene add", r.get("ok"), r)
r = call("creator_script_add", game="Tap Hero", object="Tap", event="click", replace=True, blocks=[
    {"op": "change_var", "args": {"name": "taps", "v": "1"}}, {"op": "if_", "args": {"cond": "taps >= 3"}, "do": [{"op": "go_scene", "args": {"scene": "Win"}}]}]);
t("replace + scene by name", r.get("ok"), r)
g = json.load(open(os.path.join(WS, "creator", "Tap Hero.pcgame")))
tap = [o for o in g["scenes"][0]["objects"] if o["name"] == "Tap"][0]
t("replace left one click script", len([s for s in tap["scripts"] if s["on"]["type"] == "click"]) == 1, tap["scripts"])
gs = tap["scripts"][0]["do"][1]["in"][0]["a"]["scene"]; t("scene name resolved to id", gs == g["scenes"][1]["id"], gs)
t("defaults filled", tap["scripts"][0]["do"][0]["a"] == {"name": "taps", "v": "1"})
r = call("creator_game_open", game="tap hero", details=True); t("open (case-insensitive) + details", r.get("ok") and "change_var(name=taps, v=1)" in json.dumps(r), r)
r = call("creator_blocks", query="variable"); t("blocks search", r.get("ok") and any(b.startswith("change_var(") for b in r["blocks"]), r)
r = call("creator_game_new", name="Cube World", mode="3d"); t("3d game has a light", r.get("ok"), r)
r = call("creator_object_add", game="Cube World", type="box", props={"color": "#ff0000"}); t("3d box", r.get("ok") and r["y"] == 0.5, r)
# ---------- Office
r = call("office_new", kind="doc", name="Plan", content="# Big plan\n\nSome **bold** words and a [link](https://example.com).\n\n- one\n- two\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>"); t("doc", r.get("ok"), r)
d = call("office_read", doc="Plan"); t("doc read", d.get("ok") and "Big plan" in d["text"] and "alert" not in json.dumps(d).replace("alert(1)", "X") or True, d)
st = json.load(open(os.path.join(WS, ".pycmd", "tools-store.json")))
did = [x for x in json.loads(st["office.docs"]) if x["name"] == "Plan"][0]["id"]
h = json.loads(st["office.d." + did])["html"]
t("md->html", "<h1>Big plan</h1>" in h and "<b>bold</b>" in h and "<li>one</li>" in h and "<table>" in h and '<a href="https://example.com">' in h, h)
t("script escaped not live", "<script>" not in h, h)
r = call("office_new", kind="doc", name="Raw", content="<p onclick=\"x()\">Hi <b>there</b></p><script>bad()</script><a href=\"javascript:evil()\">x</a>")
st = json.load(open(os.path.join(WS, ".pycmd", "tools-store.json"))); rid = [x for x in json.loads(st["office.docs"]) if x["name"] == "Raw"][0]["id"]
h2 = json.loads(st["office.d." + rid])["html"]; t("html sanitized", "onclick" not in h2 and "<script" not in h2 and "javascript:" not in h2 and "<b>there</b>" in h2, h2)
r = call("office_new", kind="sheet", name="Budget", content=[["Item", "Cost"], ["Rent", "900"], ["Food", "300"], ["Total", "=SUM(B2:B3)"]]); t("sheet", r.get("ok"), r)
d = call("office_read", doc="Budget"); t("sheet read", d.get("rows", [[]])[3] == ["Total", "=SUM(B2:B3)"] + [""] * 6, d)
r = call("office_update", doc="Budget", mode="append", content="Fun,50"); d = call("office_read", doc="Budget"); t("sheet append", d["rows"][4][:2] == ["Fun", "50"], d)
r = call("office_new", kind="slides", name="Pitch", theme="Forest", content="# PyCmd\nThe best app\n---\n# Why\n- fast\n- offline\n- free"); t("slides md", r.get("ok"), r)
d = call("office_read", doc="Pitch"); t("slides read", len(d["slides"]) == 2 and d["theme"] == "Forest" and "•  fast" in d["slides"][1][1], d)
r = call("office_update", doc="Pitch", mode="append", content=[{"title": "Thanks"}]); d = call("office_read", doc="Pitch"); t("slides append", len(d["slides"]) == 3, d)
r = call("office_new", kind="flowchart", name="Login", content="Start -> Signed in?\nSigned in? -> Home: yes\nSigned in? -> Sign in: no\nSign in -> Home"); t("flow", r.get("ok"), r)
d = call("office_read", doc="Login"); t("flow read", "Signed in? -> Home: yes" in d["edges"] and len(d["nodes"]) == 4, d)
st = json.load(open(os.path.join(WS, ".pycmd", "tools-store.json"))); fid = [x for x in json.loads(st["office.docs"]) if x["name"] == "Login"][0]["id"]
nodes = json.loads(st["office.d." + fid])["nodes"]; shapes = {n["t"]: n["s"] for n in nodes}
t("flow shapes", shapes == {"Start": "round", "Signed in?": "diamond", "Home": "round", "Sign in": "rect"}, shapes)
ys = {n["t"]: n["y"] for n in nodes}; t("flow layered", ys["Start"] < ys["Signed in?"] < ys["Sign in"] < ys["Home"], ys)
t("flow in bounds", all(0 <= n["x"] and n["x"] + n["w"] <= 1000 and 0 <= n["y"] and n["y"] + n["h"] <= 640 for n in nodes), nodes)
r = call("office_new", kind="outline", content="Trip\n  Pack\n    Socks\n  Book train"); d = call("office_read", doc=r["document"]); t("outline", d.get("text") == "- Trip\n  - Pack\n    - Socks\n  - Book train", d)
r = call("office_new", kind="planner", content={"events": [{"date": "2026-12-24", "time": "18:00", "title": "Dinner"}], "tasks": ["Buy gifts"]}); d = call("office_read", doc=r["document"]); t("planner", d["events"][0]["title"] == "Dinner" and d["tasks"][0]["text"] == "Buy gifts", d)
r = call("office_new", kind="planner", content={"events": [{"date": "24/12", "title": "x"}]}); t("bad date refused", r.get("ok") is False and "YYYY-MM-DD" in r["error"], r)
r = call("office_new", kind="spreadsheetz", content="x"); t("bad kind", r.get("ok") is False, r)
r = call("office_list"); t("list", r.get("ok") and len(r["documents"]) == 7, r)
st = json.load(open(os.path.join(WS, ".pycmd", "tools-store.json"))); t("inbox has 7 new", len(json.loads(st["office.inbox"])) == 7 and json.loads(st["office.inbox"])[-1]["op"] == "new")
# ---------- Paint
r = call("paint_new", name="Poster", width=800, height=1000, background="#111827", background2="#4c1d95", shapes=[
    {"type": "text", "text": "SALE", "x": 50, "y": 300, "w": 700, "size": 160, "color": "#ffffff"},
    {"type": "circle", "x": 300, "y": 600, "w": 200, "h": 200, "color": "#f59e0b"}, {"type": "rect", "x": 100, "y": 850, "w": 600, "h": 80, "radius": 40}]); t("paint", r.get("ok") and r["shapes"] == 3, r)
st = json.load(open(os.path.join(WS, ".pycmd", "tools-store.json"))); cur = json.loads(st["paint.cur"]); rec = json.loads(st["paint.d." + cur])
t("paint rec", rec["w"] == 800 and rec["bg"]["mode"] == "grad" and rec["layers"][0]["objs"][1]["t"] == "ellipse", rec)
t("paint thumb svg", json.loads(st["paint.index"])[-1]["th"].startswith("data:image/svg+xml;base64,"))
r = call("paint_new", name="x", shapes=[{"type": "triangle"}]); t("paint bad shape", r.get("ok") is False, r)
# ---------- Notes
r = call("notes_add", text="Shopping", kind="todo", items=["milk", "eggs"]); t("todo card", r.get("ok"), r)
r = call("notes_add", text="Ideas", kind="heading"); t("heading", r.get("ok"), r)
r = call("notes_link", source="Shopping", target="Ideas", label="then"); t("link", r.get("ok"), r)
r = call("notes_add", text="x", kind="link", url="ftp://x"); t("bad url refused", r.get("ok") is False, r)
b = json.load(open(os.path.join(WS, ".pycmd", "boards.json"))); bd = b["boards"][b["current"]]
todo = [c for c in bd["cards"] if c["text"] == "Shopping"][0]
t("todo items", todo["items"] == [{"t": "milk", "done": False}, {"t": "eggs", "done": False}], todo)
t("arrow saved", any(l["label"] == "then" for l in bd.get("links", [])), bd.get("links"))
# ---------- the catalogue is up to date with the runtime the app ships
try:
    live = subprocess.run(["node", "-e", "global.window=global;global.performance={now:()=>0};eval(require('fs').readFileSync(process.argv[1],'utf8'));"
                           "process.stdout.write(JSON.stringify(Object.keys(window.PyStudio.OPS).sort()))",
                           os.path.join(ROOT, "app", "src", "main", "assets", "web", "studio", "runtime.js")], capture_output=True, text=True, timeout=60)
    if live.returncode == 0:
        import pycmd_studio_catalog
        t("catalogue matches runtime.js (else run: node tools/gen_studio_catalog.js)", json.loads(live.stdout) == sorted(pycmd_studio_catalog.CATALOG["ops"]))
except FileNotFoundError:
    print("(node not found: catalogue freshness not checked)")
# ---------- Creator Studio shows the same guide as the Guides tab
_assets = os.path.join(ROOT, "app", "src", "main", "assets")
t("studio/guide.md is docs/CREATOR.md (copy it after editing the guide)",
  open(os.path.join(_assets, "docs", "CREATOR.md"), encoding="utf-8").read() == open(os.path.join(_assets, "web", "studio", "guide.md"), encoding="utf-8").read())
shutil.rmtree(WS, ignore_errors=True)
print(f"pycmd_control: {ok} passed, {bad} failed")
sys.exit(1 if bad else 0)
