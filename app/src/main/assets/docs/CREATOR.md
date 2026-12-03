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

### Saving
Games are saved **on this device** by default, in the `creator` folder of your workspace
(the Files tab shows them as `.pcgame`). **Save as…** can put a game in your **cloud** so it
opens on your other devices - Creator shows how much room it takes first, because cloud storage
holds only 800 KB for everything and pictures and sounds fill it quickly.

**File › Export as a web page** writes `creator/<name>.html`: the game and its player in one
file that runs in any browser.

### Keys (PC)
Ctrl+S save · Ctrl+Z / Ctrl+Y undo, redo · Ctrl+D duplicate · Ctrl+C / Ctrl+V copy, paste ·
Del delete · arrows nudge · F5 play · F look at the selection · K key (Animator) ·
P play the animation · `,` `.` previous / next key · V / H select / pan (2D) ·
G T R S move / lift / turn / scale (3D) · ? help
