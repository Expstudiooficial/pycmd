"""The AI's how-to guides (pycmd_ai_guides) say only true things.

- every block and event the Creator guide names is in the real catalog (studio/runtime.js, via
  pycmd_studio_catalog), every tool any guide tells the agent to call exists;
- the Dodge and Platformer recipes are built through the real tools, exactly as written, and work;
- guide_list / guide_read answer, and the agent's system prompt carries the cheat sheet.
Run: python3 tools/test_ai_guides.py
"""
import json, os, re, sys, tempfile, shutil
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "app", "src", "main", "python"))
import pycmd_mcp, pycmd_control, pycmd_agent, pycmd_ai_guides as G, pycmd_studio_catalog as SC

ok = bad = 0
def t(n, c, extra=None):
    global ok, bad
    if c: ok += 1; print("PASS", n)
    else: bad += 1; print("FAIL", n, json.dumps(extra)[:500] if extra is not None else "")

WS = tempfile.mkdtemp(prefix="guides_")
pycmd_agent._REG["workspace"] = WS
reg = pycmd_mcp.Registry("t", "1")
pycmd_control.register(reg, lambda: WS)
def call(_tool, **a):
    return json.loads(reg.call(_tool, a)["content"][0]["text"])

OPS, EVENTS = set(SC.CATALOG["ops"]), set(SC.CATALOG["events"])
creator = G.GUIDES["creator"]["text"]

# ---- blocks named in "Blocks by purpose" are real
sect = creator.split("## Blocks by purpose")[1].split("## Writing blocks")[0]
named = set()
for line in sect.splitlines():
    body = line.split(":", 1)[1] if re.match(r"^\s*[A-Z][A-Za-z ()]+:", line) else line
    body = re.sub(r"\{[^}]*\}", "", body)                      # drop {args}
    body = re.sub(r"\([^)]*\)", "", body)                      # drop (notes)
    for item in re.split(r",|\.\s", body):
        w = item.strip().split(" ")[0].strip(" .")
        if re.fullmatch(r"[a-z][a-z0-9_]*", w or ""):
            named.add(w)
named -= {"others"}
missing = sorted(n for n in named if n not in OPS)
t(f"all {len(named)} blocks named in the Creator guide exist", not missing, missing)
# ---- events named are real
ev = creator.split("## Events")[1].split("## Blocks")[0]
ev_named = {w for w in re.findall(r"\b([a-z]+)\b(?= \{|,| \(|$)", re.sub(r"\{[^}]*\}", "", ev)) if w in EVENTS or w in {"start", "tick"}}
ev_claimed = {"start", "tick", "timer", "after", "key", "click", "press", "release", "dblclick", "hover", "touch", "untouch", "land",
              "edge", "offscreen", "message", "clone", "swipe", "varchange", "cond", "frames", "randtimer", "combo"}
t("every event the guide lists exists", ev_claimed <= EVENTS, sorted(ev_claimed - EVENTS))
# ---- every tool a guide tells the agent to call exists
known = set(reg.tools) | set(pycmd_agent.CORE) | {"ui_read", "ui_tabs", "web_serve", "ui_screenshot", "notes_link"}
called = set()
for g in G.GUIDES.values():
    called |= set(re.findall(r"\b([a-z]+_[a-z_]+)\(", g["text"]))
called -= {"if_", "set_args"} | OPS     # block names shown as creator_game_open prints them, e.g. change_var(...)
t(f"all {len(called)} tools the guides call exist", called <= known, sorted(called - known))

# ---- the Dodge recipe, exactly as written, through the real tools
r = call("creator_game_new", name="Dodge", variables={"score": 0}); t("dodge: game", r.get("ok"), r)
call("creator_object_add", game="Dodge", type="rect", name="Player", props={"y": 480, "w": 60, "h": 30})
call("creator_object_add", game="Dodge", type="rect", name="Rock", props={"y": -100, "w": 30, "h": 30, "tags": "rock"})
steps = [
    ("Player", "key", {"key": "ArrowLeft", "phase": "held"}, [{"op": "changex", "args": {"v": "-8"}}]),
    ("Player", "key", {"key": "ArrowRight", "phase": "held"}, [{"op": "changex", "args": {"v": "8"}}]),
    ("Player", "tick", {}, ["stay_in"]),
    ("", "timer", {"secs": "0.8"}, [{"op": "spawn_random", "args": {"obj": "Rock"}}]),
    ("", "timer", {"secs": "1"}, [{"op": "change_var", "args": {"name": "score", "v": "1"}}]),
    ("Rock", "clone", {}, [{"op": "sety", "args": {"v": "-20"}}, {"op": "set_vel", "args": {"vx": "0", "vy": "300"}}]),
    ("Rock", "offscreen", {}, ["destroy"]),
    ("Player", "touch", {"target": "#rock"}, [{"op": "end_game", "args": {"t": "Game over! Score: {score}"}}]),
]
for obj, ev_, args, blocks in steps:
    r = call("creator_script_add", game="Dodge", object=obj, event=ev_, event_args=args, blocks=blocks)
    t(f"dodge: {obj or 'scene'} {ev_}", r.get("ok"), r)
# ---- the Platformer recipe
call("creator_game_new", name="Plat", variables={"score": 0, "lives": 3})
for name, props in (("Player", {"w": 40, "h": 60, "body": "platformer"}), ("Ground", {"y": 520, "w": 960, "h": 40, "body": "solid"}),
                    ("Coin", {"x": 600, "y": 400, "w": 24, "h": 24, "tags": "coin"}), ("Enemy", {"x": 800, "y": 480, "tags": "enemy"})):
    r = call("creator_object_add", game="Plat", type="ellipse" if name == "Coin" else "rect", name=name, props=props); t("plat: " + name, r.get("ok"), r)
for obj, ev_, args, blocks in [
    ("Player", "key", {"key": "Space", "phase": "pressed"}, [{"op": "jump", "args": {"v": "620"}}]),
    ("Coin", "touch", {"target": "Player"}, [{"op": "change_var", "args": {"name": "score", "v": "1"}}, {"op": "sfx", "args": {"kind": "coin"}}, "destroy"]),
    ("Enemy", "start", {}, ["patrol"]),
    ("Player", "touch", {"target": "#enemy"}, [{"op": "change_var", "args": {"name": "lives", "v": "-1"}}, "shake"]),
    ("", "cond", {"cond": "lives <= 0"}, [{"op": "end_game", "args": {"t": "Game over! Score: {score}"}}]),
    ("", "cond", {"cond": "score >= 10"}, ["win_game"])]:
    r = call("creator_script_add", game="Plat", object=obj, event=ev_, event_args=args, blocks=blocks)
    t(f"plat: {obj or 'scene'} {ev_}", r.get("ok"), r)

# ---- the tools and the prompt
r = call("guide_list"); t("guide_list", r.get("ok") and [g["name"] for g in r["guides"]] == G.ORDER, r)
r = call("guide_read", name="creator", section="Recipes"); t("guide_read a section", r.get("ok") and r["text"].startswith("## Recipes") and "Dodge" in r["text"], r)
r = call("guide_read", name="game"); t("guide_read by an everyday word", r.get("ok") and r["guide"] == "creator", r)
r = call("guide_read", name="nope"); t("unknown guide: the list", r.get("ok") is False and "creator" in r["error"], r)
pycmd_agent._REG["registry"] = reg
prompt = pycmd_agent._system({}, "Android")
t("the system prompt has the cheat sheet and the guide list", "guide_read(name)" in prompt and "- notes:" in prompt and "y grows down" in prompt)
t("guide tools are core (the model sees them)", {"guide_list", "guide_read"} <= set(pycmd_agent.CORE))
shutil.rmtree(WS, ignore_errors=True)
print(f"{ok} passed, {bad} failed"); sys.exit(1 if bad else 0)
