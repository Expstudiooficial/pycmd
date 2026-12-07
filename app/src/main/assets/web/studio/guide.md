# Creator

Creator is built into PyCmd (More › Creator on the phone, **Creator** in the rail on the PC).
It has two modes - switch at the top left.

## Basic: code out of blocks

About a thousand blocks in eleven languages (PyCmd, Python, JavaScript, C, Go, Rust, Shell,
HTML, CSS, Markdown, JSON). Every block shows the exact line it writes. Run it in the tab,
paste code in to get blocks back, and **Save file** writes real source into your workspace.

## Advanced: Studio - 2D and 3D games

### The screen
- **Scene** in the middle: drag things to move them, the handles resize and turn them.
  Two fingers (or Space + drag, or the middle mouse button) move the view; pinch or the wheel zooms.
- **Objects** on the left: everything in the scene, in folders. 👁 hides, 🔓 locks.
  **Layers** (2D): a layer can be hidden, locked, stuck to the screen (HUD) or have parallax.
- **Properties** on the right: position, size, look, behaviour, tags and variables of what is
  selected - several things at once if several are selected. With nothing selected, the scene's
  and the game's settings.
- **Events**, **Animator** and **Console** at the bottom. On a phone, the bar at the bottom
  switches between Scene, Objects, Props, Events and Animate.

### Events
A script starts with **when…**: the scene starts, every frame, a key is pressed / held / released,
this is tapped, it starts or keeps touching something, every N seconds, a message arrives, it
starts as a clone, a swipe, an animation ends, or a condition becomes true.
Then blocks run one after another: Motion, Looks, Sound, Control, Variables, Physics, Camera,
Animation, Game and (in 3D games) 3D. Drag them in from the palette, or tap one to add it.

Every input takes an **expression**: `10`, `score + 1`, `x > 300 and key("Space")`,
`random(1, 6)`, `distance("Player") < 50`. Text inputs fill in `{braces}`: `Score: {score}`.
**ƒx** puts a function, value, variable or object name into the input you were in.
Objects are named `"Player"`; `"#enemy"` means anything tagged enemy.

**⚡ Quick** adds ready-made behaviours: a platformer player, a coin, an enemy, shooting,
bullets, falling things, following, spinning, bobbing, a countdown, a start button and more.

### Show a variable on screen (and make a clicker)
A **Text** or **Button** whose text has a variable in `{braces}` always shows its current value -
no block needed to update it.
1. Select nothing, then in Properties › **Game variables** add `taps`, starting at `0`.
2. **＋ Add › Text**, and set its text to `Taps: {taps}`. Anything in braces is an expression:
   `{taps * 2}`, `{commas(score)}` (1,234,567), `{round(time, 1)}`.
3. **＋ Add › Button** (or any shape), open **Events** and add
   **when this is clicked or tapped** › Variables › **change `taps` by `1`**.
4. Press **▶ Play** and tap: the text counts up.

Keep the counting block free of **wait** blocks: while a script is still waiting, another tap on
the same object does not start it again. Put a "squish" animation in a second script with the
same event instead. The **Clicker** template does all of this and adds upgrades you buy with
your score and income every second - open it from **File › New game…** to see how it is made.

### Let the AI build it
In the **AI agent** tab, ask for a game in words - "make a clicker where a cookie gives 1 point
per tap and an upgrade costs 10" - and the agent builds it in Creator with real objects, events
and blocks (`creator_game_new`, `creator_object_add`, `creator_script_add`). Open it here to
play and change it; it is an ordinary game. The same tools work from an AI on your PC through
the MCP tab.

### Behaviours (Properties › Behaviour)
- **solid** - walls and floors others stop at
- **falls and bounces** - gravity, with Bounce
- **player: run and jump** - arrows or A/D, jump with Space, Up or W
- **player: move around** - eight directions
- **flies forward** - a bullet
- plus draggable, wrap around the edges, and stay on the screen

On a touch screen, a game that uses keys gets on-screen buttons by itself
(Game › Touch buttons).

### The Animator
A clip animates as many objects as you like at once - one track per property.
- **◆ Key** stores the selected objects' position, turn, size and opacity at the playhead.
- **● Rec**: while it is on, every change you make becomes a key.
- Tap a key to pick it (Shift adds, drag a box for many); drag to move it in time;
  right-click or long-press for easing, copy, paste, reverse and delete. Double-click a lane
  to add a key there.
- Easing: linear, in, out, inout, cubic, back, bounce, elastic, step.
- **Loop**, **Auto** (plays when the scene starts), speed, onion skin, snapping to frames.
- Animate **image** with step keys for frame-by-frame animation.
- In Events: *play animation*, *stop animation*, *set animation speed*, *tween my …*.

### 3D
Boxes, spheres, cylinders, cones, pyramids, planes, rings, capsules, 3D text, pictures and
lights; metal, roughness, glow, wireframe, low-poly and shadows; sky, fog, floor, daylight and
sun per scene. Tools: move along the ground, lift, turn, scale. The camera can follow the player
in third person, first person or from the top. Text, buttons and shapes added "on the screen"
are the HUD.

### The block library and the search box
Events has about 570 blocks in 20 categories (Motion, Looks, Sound, Control, Variables, Physics,
Camera, Animation, Game, 3D, Sensing, Timers, Lists, Text, Math, Effects, UI and HUD, Scenes,
AI and paths, Save data, JavaScript). Pick a category chip, or type in **Search blocks**: it
matches names, categories and descriptions, forgives typos (`jmp` finds jump), and every word
you type must match. **Esc** clears it, **Enter** adds the first hit, the up and down arrows
move the highlight. Events and functions show up in the results too: tap an event to start a
script with it, tap a function (ƒ) to put it into the input you last used. On a phone the
categories are one row you swipe sideways.

### Run JavaScript
Three blocks in the **JavaScript** category let you write normal JavaScript:
- **run JavaScript** - statements, run every time the script reaches the block;
- **set [variable] to the JavaScript value** - one expression (or code that ends in `return`);
- **if the JavaScript value is true** - holds blocks, like "if".
Inside any input you can also use the function `js("Math.round(x / 32)")`.

The code runs **inside the game only** (the sandboxed player frame or an exported page), never in
the editor, and it cannot reach your files or the internet. In the editor's quick-test mode
that runs a game in the page itself, JavaScript blocks are skipped with a note - press Play.
Mistakes show in the play log as `on "Player": Run JavaScript - line 3: message` and the game
keeps going. Every `while` / `for` loop has a stopwatch: code that runs more than 100 ms in one
go is stopped (after 3 stops the block switches itself off). A frame that takes over 120 ms is
reported. The box has a monospace font, Tab / Shift+Tab indent, Enter keeps the indent, and
a **? Help** button with this reference and copy-or-use examples.

| You can use | What it is |
|---|---|
| `game` | `time dt frame fps width height scene over gravity timeScale is3D`, `broadcast(msg)`, `goScene(name or number)`, `restart()`, `end(text)`, `shake(power, secs)`, `flash(colour, secs)`, `burst(x, y, n, colour)`, `message(text, secs)`, `save(name, value)`, `load(name, fallback)`, `background(colour)`, `camera.x/y/zoom`, `camera.follow(name)` |
| `me` / `self` | this object: `x y z rot w h sx sy opacity visible color text vx vy name tags vars`, `moveBy moveTo say show hide destroy touching distanceTo angleTo lookAt hasTag addTag clone push jump` |
| `objects` | `get(name)`, `all(name or "#tag")`, `count(...)`, `tagged(tag)`, `nearest(x, y, name)`, `list()` - what they return has the same helpers as `me` |
| `vars` | `vars.score` reads or writes a variable (mine, then the scene's, then the game's) |
| `input` | `key(k) pressed(k) released(k)`, `x y down screenX screenY lastKey tiltX tiltY any` |
| `sound` | `beep(freq, secs, wave)`, `note("C5", secs)`, `sfx("coin")`, `play(name)`, `stop()`, `volume(0-100)`, `speak(text)` |
| `spawn(name, x, y, props)` `destroy(objOrName)` | make and remove objects |
| `await wait(secs)` `await waitUntil(fn)` `await nextFrame()` | pause this code, not the game. Code with `await` makes its script wait. |
| `random randint choose clamp lerp dist rad deg print` | small helpers; `print` writes to the log |

Examples (the same ones are in the ? panel):
```js
// every frame: arrow keys
const speed = 220;
if (input.key("ArrowLeft"))  me.x -= speed * game.dt;
if (input.key("ArrowRight")) me.x += speed * game.dt;

// every frame: collect coins
for (const coin of objects.all("#coin")) {
  if (me.touching(coin)) { destroy(coin); vars.score += 1; sound.sfx("coin"); }
}

// when the scene starts: an enemy every 1-3 seconds
while (true) {
  const e = spawn("Enemy", random(40, game.width - 40), -30);
  e.vy = random(80, 200);
  await wait(randint(1, 3));
}

// every frame: chase the player
const p = objects.get("Player");
if (p) { const a = Math.atan2(p.y - me.y, p.x - me.x); me.x += Math.cos(a) * 90 * game.dt; me.y += Math.sin(a) * 90 * game.dt; }

// every frame: shoot with Space (needs an object called Bullet)
if (input.pressed("Space")) { const b = spawn("Bullet", me.x, me.y - 30); b.vy = -600; sound.sfx("laser"); }

// game over with a saved best score
if (vars.lives <= 0) {
  if (vars.score > game.load("best", 0)) game.save("best", vars.score);
  game.end("Game over! Score: " + vars.score);
}
```
Tips: put code in **every frame** to run it all the time, or in **when the scene starts** for a
loop with `await`. Keep blocks short; use `print(...)` to see values.

### Speed
The editor draws once per frame however many changes come in, sharpens canvases less on phones
(at most 1.5 dots per pixel), skips redrawing panels you cannot see, redraws 3D shadows only when
something moved, and does not copy pictures and sounds on every autosave.

### Saving
Games are saved **on this device** by default, in the `creator` folder of your workspace
(the Files tab shows them as `.pcgame`). **Save as…** can put a game in your **cloud** so it
opens on your other devices - Creator shows how much room it takes first, because cloud storage
holds only 450 KB for everything and pictures and sounds fill it quickly.

**File › Export as a web page** writes `creator/<name>.html`: the game and its player in one
file that runs in any browser.

### Keys (PC)
Ctrl+S save · Ctrl+Z / Ctrl+Y undo, redo · Ctrl+D duplicate · Ctrl+C / Ctrl+V copy, paste ·
Del delete · arrows nudge · F5 play · F look at the selection · K key (Animator) ·
P play the animation · `,` `.` previous / next key · V / H select / pan (2D) ·
G T R S move / lift / turn / scale (3D) · ? help
