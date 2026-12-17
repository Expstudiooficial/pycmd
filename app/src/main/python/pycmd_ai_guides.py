"""How-to guides for the AI agent (and MCP clients): how to really use Creator, Notes, Office, Paint and
the rest of PyCmd through its tools. Not shown in the Guides tab - people have their own guides there.

The agent's system prompt carries a short cheat sheet and the list below; it calls guide_read(name) for
the full guide before building something. Block and tool names here are checked against the real
catalog and registry by tools/test_ai_guides.py.
"""

GUIDES = {}


def _g(name, title, summary, text):
    GUIDES[name] = {"title": title, "summary": summary, "text": text.strip("\n")}


_g("creator", "Creator Studio: making games", "Make a playable 2D/3D game: objects, events, blocks, recipes, checking, exporting.", r"""
# Creator Studio - making games that work

## The workflow (always in this order)
1. creator_game_new(name, mode="2d", variables={"score": 0}) - a 960x540 game with one scene.
2. creator_object_add for each thing on screen (player, enemies, coins, text, buttons...).
3. creator_script_add for each behaviour: WHEN <event> DO <blocks>, on an object or on the scene.
4. creator_game_open(game, details=true) - read it back and check every script makes sense.
5. Fix with creator_script_edit (set_args / insert / delete / move) or creator_object_set.
6. Tell the user to open Creator > Advanced and press Play.
7. Share it: creator_export(game, format) - "html" (one page, any browser), "exe" (a Windows program) or
   "apk" (an Android app with its own icon). All three work from the phone and from the PC; the user can also
   use File > Export in Creator (on the phone the .apk dialog has Install now).
Unsure of a block? creator_blocks(query="jump") searches all 393 blocks with their arguments.

## The screen (2D)
- x grows to the right, y grows DOWN. (0,0) is top-left; the default size is 960 x 540.
- An object's x, y is its CENTRE. w, h is its size. A new object starts in the middle (480, 270).
- Object types: rect, ellipse, polygon, star, sprite, text, button, particles, line.
  3D games: box, sphere, cylinder, cone, plane, torus, capsule, pyramid, text3d, image3d, light.
- Useful props: x, y, w, h, color ("#22c55e"), text ("Score: {score}"), font (size), radius, tags ("enemy"),
  body: "none" | "solid" (walls/floors) | "platformer" (runs and jumps) | "topdown" (4 directions) | "physics".
- Text in {braces} shows a variable live: a text object with text "Score: {score}" updates by itself.
- "#enemy" in a block's obj argument means "anything tagged enemy"; "me" means this object.

## Events (the "when" of a script)
start, tick (every frame), timer {secs}, after {secs}, key {key: "Space"/"ArrowLeft"/"a", phase: pressed|held|released},
click / press / release / dblclick / hover (object only), touch {phase: starts|keeps, target: "#coin"} (object only),
untouch, land (object only - landed on ground), edge / offscreen (object only), message {msg}, clone (object only),
swipe {dir}, varchange {name}, cond {cond: "score >= 10"}, frames {n}, randtimer {a, b}, combo {k1, k2}.
An object-only event cannot go on the scene (object="" means the scene).

## Blocks by purpose (exact names and arguments)
Variables: set_var {name, v}, change_var {name, v}, set_my {name, v} / change_my {name, v} (per-object, e.g. hp),
  random_var, toggle_var, save_value, save_best {name}.
Moving: move {dx, dy}, goto {x, y}, setx {v}, sety {v}, changex {v}, changey {v}, glide {...}, move_towards {obj, speed},
  follow_mouse {amount}, set_vel {vx, vy}, spin {deg}, point_to {obj}, wander, patrol, bounce_edge, wrap_edge, stay_in, random_pos.
Bodies and physics: make_platformer, make_topdown, make_solid, make_bullet, jump {v: 620}, set_gravity {v},
  set_speed, set_jump, launch, push, knockback, freeze.
Looks: set_color {c}, set_text {t}, say {t, secs}, show, hide, fade, pulse, grow_to, set_size, set_image {img}, flash_color, blink.
Control (these HOLD blocks - give them "do": [...]): if_ {cond}, ifelse {cond} (+ "else": [...]), forever, repeat {n},
  repeat_every {secs}, after_do {secs}, if_touch {obj}, if_key {key}, while_, until, for_i.
  Others: wait {secs}, broadcast {msg}, clone {obj}, spawn_random {obj}, delete_obj {obj}, destroy, die_after {secs}, stop.
Game: show_message {t, secs, where}, end_game {t}, win_game {t}, go_scene {scene}, next_scene, restart, pause, set_bar {v, max}.
Sound: sfx {kind: coin|jump|hit|laser|power|explode|click}, play_sound, beep, note, melody, music_loop, speak.
Effects: explosion {n}, confetti {n}, float_text {t}, sparks, trail, shake {power, secs}, cam_follow {obj, amount}, flash.
Enemies (ai): chase_near {obj, range, speed}, flee, shoot_at {proj, obj, speed}, patrol_points, keep_range.
Conditions are expressions: "score >= 10", "x > 900", "key(\"Space\")", "distance(\"Player\") < 50", "random(1,6) == 6".

## Writing blocks for creator_script_add
blocks = [{"op": "change_var", "args": {"name": "score", "v": "1"}},
          {"op": "if_", "args": {"cond": "score >= 10"}, "do": [{"op": "win_game", "args": {"t": "You win!"}}]}]
Only arguments the block really has are accepted; a wrong name is refused with the right ones listed - read it and retry.

## Recipes
Clicker: variables {"score": 0}. Text "Score" (text "Score: {score}", y 80, font 48). Button "Tap" (text "TAP!").
  Tap: click -> change_var score 1, float_text "+1", sfx click.  Scene: cond "score >= 50" -> win_game.
Platformer: Player rect (w 40, h 60, body "platformer"); Ground rect (y 520, w 960, h 40, body "solid");
  a few platforms (body "solid"); Coin ellipses tagged coin; variables {"score": 0, "lives": 3}.
  Player: key {key: "Space", phase: "pressed"} -> jump {v: 620}.
  Coin: touch {target: "Player"} -> change_var score 1, sfx coin, destroy.
  Enemy rect tagged enemy with patrol. Player: touch {target: "#enemy"} -> change_var lives -1, shake.
  Scene: cond {cond: "lives <= 0"} -> end_game "Game over! Score: {score}"; cond "score >= 10" -> win_game.
Dodge: Player rect near the bottom (y 480); key ArrowLeft held -> changex -8; key ArrowRight held -> changex 8; tick -> stay_in.
  Rock rect tagged rock, placed off screen (y -100) so the original is not in the way.
  Scene: timer {secs: 0.8} -> spawn_random {obj: "Rock"}; timer {secs: 1} -> change_var score 1.
  Rock: clone -> sety -20, set_vel {vx: 0, vy: 300}; offscreen -> destroy.   (copies run "clone", not "start")
  Player: touch {target: "#rock"} -> end_game "Game over! Score: {score}".

## Checking your work
- creator_game_open(details=true) numbers every block: [0] change_var(...), [1.0] inside the first if.
- Every moving thing needs a body or move/set_vel blocks; walls/floors need body "solid".
- Text that should show a number must contain {variable}.
- Something should end the game or keep it fun: win_game / end_game / a score goal.
- Say in one or two lines how to play (keys, goal).
""")

_g("notes", "Notes: boards and cards", "Make boards, add/move/edit/arrange cards, read the user's selection, link cards.", r"""
# Notes - boards of cards you control live

The open Notes page updates within about 1.5 s when you change something; one Undo there takes a change back.

## Read first
notes_read() - every card on the open board: id, type, text, x, y, w, h, colour, to-do items, arrows, and
`selected` (what the user picked: "this note" / "these" means the selection - pass card="selected").

## Boards
notes_board(action="new", name="Trip", template="kanban") - templates: blank, kanban, mindmap, week, project, proscons.
notes_board(action="list" | "open" | "rename" | "delete", board="...", name="...").

## Cards
notes_add(text, kind, board, color, x, y, items, url, due) - kinds: note, heading, todo (items = list), link (url),
  code, frame (a section that groups cards). Colours: none, yellow, green, blue, pink, purple, orange, red, gray.
  Without x/y a card goes under the others. Typical sizes: note 220x140, heading 320x60, todo 240x150, frame 420x320.
notes_update(card, text|x|y|dx|dy|w|h|color|items|add_items|check|uncheck|due|url|locked|pinned) - card is an id,
  text, or "selected"; several cards at once with a list.
notes_delete(cards), notes_link(source, target, label), notes_select(cards) (shows them to the user),
notes_arrange(cards, layout="grid"|"row"|"column"|"align-left"|"align-top"|"align-center"|"align-middle", gap, columns).

## Layout
x grows right, y grows down; x,y is a card's TOP-LEFT corner. Leave 30-40 px between cards.
A heading over a group, cards in a grid under it, a frame around a group to make a section.

## Recipes
Plan a trip: notes_board new "Trip" (blank) -> heading "Trip to Rome" at (40,40) -> todo "Pack" with items ->
  notes on hotel/flights -> notes_arrange the notes in a grid under the heading -> notes_link plan steps.
Kanban: template "kanban" gives To do / Doing / Done frames; add notes inside the frames' areas (x within them).
Clean up: notes_read -> group by topic -> notes_arrange per group -> notes_update colours by topic.
""")

_g("office", "Office: documents, sheets, slides", "Content formats for docs, sheets (formulas, workbooks), slides, flowcharts, outlines, plans.", r"""
# Office - documents people can open and keep editing

office_new(kind, content, name, theme) / office_update(doc, content, mode="replace"|"append") / office_read(doc) / office_list().

## Kinds and content
- doc (Quill word processor): Markdown or HTML. # Title, ## Heading, **bold**, - lists, | tables |. Real documents:
  a title, short intro, headed sections - not one long paragraph.
- sheet (Cells): rows = [["Item","Qty","Price","Total"],["Pens","3","1.5","=B2*C2"],["Total","","","=SUM(D2:D3)"]].
  Formulas start with = (110+ functions: SUM, AVERAGE, IF, IFS, VLOOKUP, XLOOKUP, SUMIF(S), COUNTIF(S), TEXT,
  DATE, EOMONTH, NETWORKDAYS, PMT, PERCENTILE, CORREL...). The user's workbook may have several sheets;
  office_read shows each; other sheets are referenced as Sheet2!A1 or 'My sheet'!A1:B9.
  In Cells the user also has merge, borders, dropdown lists, notes, templates (budget, invoice, grade book,
  habit tracker, loan calculator, schedule) and Excel .xlsx in and out.
- slides (Deck): [{"title": "...", "bullets": ["...", "..."]}] or Markdown with '---' between slides.
  Themes: Midnight, Paper, Forest, Sunset, Mono. 5-10 slides, 3-5 short bullets each.
- flowchart (Boxes): lines like "Start -> Check ticket?", "Check ticket? -> Board: yes".
- outline: indented lines. planner: {"events": [{"date": "2026-12-24", "time": "18:00", "title": "Dinner"}], "tasks": [{"text": "...", "due": "..."}]}.

## Tips
Read before you change (office_read). Append to add, replace to rewrite. Keep names short and clear.
""")

_g("paint", "Paint: designs and animation", "Make posters and social posts with paint_new; explain the bones animator.", r"""
# Paint - designs (and what the animator does)

paint_new(name, shapes, width=1080, height=1080, background="#ffffff", background2="" (gradient)).
shapes: [{"type": "rect"|"ellipse"|"star"|"text", "x", "y", "w", "h", "color", "radius" (rect), "points" (star),
          "rotation", "opacity", "stroke", "stroke_width"; text: "text", "size", "font", "bold", "italic", "align"}].
x, y is the TOP-LEFT corner; y grows down. Common sizes: square post 1080x1080, story 1080x1920, poster 1240x1754,
banner 1500x500.

## Make it look designed
- A background (or two colours for a gradient), one big title (size 90-140, bold), one subtitle (40-60),
  shapes behind text as panels (rect with radius 24-40, slightly transparent), 2-3 colours that go together.
- Keep 60-80 px margins from the edges. Centre text with align "center" and w = canvas width - margins.
- Stars and ellipses as decoration, not on top of text.

## The animator (Simple mode) - for explaining to the user
Simple mode draws a skeleton of bones. Each bone has three handles: the white end dot turns and stretches it,
the blue middle diamond bends it into a curve, and tapping a dot shows a green + that grows a new bone from it.
Pose, Add keyframe, move to a later frame, pose again, Play. Motion styles (smooth, bounce...), onion skin,
GIF / sprite sheet / video export. The AI cannot pose bones yet - guide the user through it.
""")

_g("files", "Files, Python and the console", "Write files, run Python and commands, servers, packages.", r"""
# Files, Python, the console

- Paths are relative to the PyCmd workspace ("site/index.html"). file_write(path, text) makes folders as needed.
- files_list, file_read, file_move, file_delete, make_folder, files_search.
- run_python(code) runs Python and returns its output - use it to compute, test or transform data.
- console_run(command) types into PyCmd's console (shell commands, pip install, plugins' commands).
- A program that asks for input() waits in the console until the user answers - tell them to look there.
- A website: write index.html (+ css/js) in a folder, then serve it from the Servers tab or web_serve if available.
- To make something IN an app (game, document, note, design) use that app's tools, not a loose file.
""")

_g("app", "PyCmd itself", "Tabs, navigation, themes, music, the web, plugins, MCP.", r"""
# PyCmd itself

- ui_navigate(tab) opens a tab (phone: console, editor, files, servers, packages, downloads, plugins, guides,
  pages, music, teach, appearance, system, mcp, more; PC: the rail's ids, e.g. learn, toolchains, creator).
  ui_state / ui_read tell you what is on screen.
- theme(name): classic, halloween, terminal, amber, paper (light, the default), slate.
- Music: music_library, music_free_search / music_free_download, music_play / pause / stop / next.
- The web: web_search for anything current, then web_fetch the best page; answer from what you read and give the link.
- find_tools(words) finds the other ~100 tools (Learn, cloud, servers, packages, git, plugins).
- The user's guides (Guides tab): Creator, Notes, the AI agent, Tutorial, Plugins.
""")

_g("terminal", "Terminal: Linux on the phone, shells on the PC", "Run Linux commands, install packages, use CLIs (terminal_run / terminal_status / terminal_install).", r"""
# Terminal - a real Linux

## What it is
- Android: Alpine Linux (4 MB, `apk add`) or Ubuntu 24.04 (30 MB, `apt-get install -y`), downloaded once and run
  in proot inside PyCmd's own folder. No root on the phone is needed or used. You are "root" only inside it.
- Windows: WSL (real Linux, when the user installed it), BusyBox (200+ Linux commands in one .exe), PowerShell, cmd.
- The user's PyCmd files are at ~/PyCmd inside Linux (on the phone, shared storage is /sdcard when allowed).

## Tools
- terminal_status() - which shells exist and which are installed. Always check first.
- terminal_install(distro="alpine"|"ubuntu") - ask the user before downloading; poll terminal_status until ready.
- terminal_run(command, timeout=60) - runs one command to the end and returns its output and exit code.
  Use non-interactive flags: `apk add --no-cache X`, `apt-get install -y X`, `pip install --break-system-packages X`.
  Chain with && and keep each call under the timeout (max 600 s). Long installs: one call per package group.
- Interactive programs (vim, htop, a REPL, a TUI like opencode) need the Terminal: tell the user to open the
  Console tab and switch it to Terminal at the top (both phone and PC), and what to type.

## Recipes
- Python with packages (Alpine): `apk add --no-cache python3 py3-pip` then `pip install --break-system-packages requests`.
- Node.js: `apk add --no-cache nodejs npm` / Ubuntu: `apt-get update && apt-get install -y nodejs npm`.
- C/C++: `apk add --no-cache build-base` / `apt-get install -y build-essential`, then gcc ~/PyCmd/main.c -o ~/PyCmd/main.
- git: `apk add --no-cache git`, clone into ~/PyCmd/<name> so the Files tab sees it.
- Results the user should see go in ~/PyCmd (that is their Files tab).
""")

ORDER = ["creator", "notes", "office", "paint", "files", "terminal", "app"]

# What every chat starts with (the system prompt): one line per area, and where the full guide is.
CHEAT = "\n".join([
    "HOW-TO GUIDES - before you build in an app, call guide_read(name) once and follow it:",
    *[f"- {n}: {GUIDES[n]['summary']}" for n in ORDER],
    "Quick facts: Creator 2D games are 960x540, y grows down, an object's x,y is its centre; text \"Score: {score}\" shows a "
    "variable; walls need body \"solid\", the player body \"platformer\" or \"topdown\". Notes: notes_read first, x,y is a card's "
    "top-left, \"selected\" = the user's selection. Check games with creator_game_open(details=true).",
])


def listing() -> dict:
    return {"ok": True, "guides": [{"name": n, "title": GUIDES[n]["title"], "about": GUIDES[n]["summary"]} for n in ORDER]}


def read(name: str = "", section: str = "") -> dict:
    key = str(name or "").strip().lower()
    aliases = {"game": "creator", "games": "creator", "studio": "creator", "note": "notes", "board": "notes",
               "docs": "office", "sheet": "office", "cells": "office", "slides": "office", "quill": "office",
               "design": "paint", "animator": "paint", "python": "files", "console": "files", "file": "files", "pycmd": "app"}
    key = aliases.get(key, key)
    if key not in GUIDES:
        return {"ok": False, "error": f"No guide '{name}'. Guides: " + ", ".join(ORDER) + "."}
    text = GUIDES[key]["text"]
    if section:
        parts = text.split("\n## ")
        hit = [p for p in parts[1:] if p.lower().startswith(str(section).lower())]
        if hit:
            text = "## " + hit[0]
    return {"ok": True, "guide": key, "title": GUIDES[key]["title"], "text": text}
