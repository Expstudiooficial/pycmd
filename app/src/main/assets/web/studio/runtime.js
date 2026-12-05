/* PyCmd Creator Studio - the game player.
   One file that runs a Studio game: the editor's Play button (inside a sandboxed
   frame), and every game exported as a standalone .html. It also holds what the
   editor and the player must agree on: the blocks, the events, the expression
   language, easing, animation clips and how objects are drawn.
   2D draws on a canvas; 3D uses three.js (window.THREE) when it is there. */
(function (root) {
  'use strict';
  var S = {};

  // ================================================================ blocks
  S.CATS = [
    { id: 'events', name: 'Events', color: '#f5b11b' }, { id: 'motion', name: 'Motion', color: '#4c97ff' },
    { id: 'looks', name: 'Looks', color: '#9966ff' }, { id: 'sound', name: 'Sound', color: '#cf63cf' },
    { id: 'control', name: 'Control', color: '#ffab19' }, { id: 'vars', name: 'Variables', color: '#ff8c1a' },
    { id: 'physics', name: 'Physics', color: '#e0543f' }, { id: 'camera', name: 'Camera', color: '#2eb8a6' },
    { id: 'anim', name: 'Animation', color: '#59c059' }, { id: 'game', name: 'Game', color: '#5cb1d6' },
    { id: 'd3', name: '3D', color: '#ff6680' }
  ];
  S.EVENTS = {
    start: { label: 'when the scene starts' },
    tick: { label: 'every frame' },
    key: { label: 'when key {key} is {phase}', args: { key: ['key', 'Space'], phase: ['choice:pressed|held|released', 'pressed'] } },
    click: { label: 'when this is clicked or tapped' },
    touch: { label: 'when it {phase} touching {target}', args: { phase: ['choice:starts|keeps', 'starts'], target: ['obj', '#enemy'] } },
    timer: { label: 'every {secs} seconds', args: { secs: ['num', '1'] } },
    message: { label: 'when I receive {msg}', args: { msg: ['msg', 'go'] } },
    clone: { label: 'when I start as a clone' },
    swipe: { label: 'when swiped {dir}', args: { dir: ['choice:left|right|up|down', 'up'] } },
    clipend: { label: 'when animation {clip} ends', args: { clip: ['clip', ''] } },
    cond: { label: 'when {cond} becomes true', args: { cond: ['cond', 'score >= 10'] } }
  };
  function op(cat, label, args, extra) { var o = { cat: cat, label: label, args: args || {} }; for (var k in extra || {}) o[k] = extra[k]; return o; }
  var N = function (d) { return ['num', String(d)]; };
  var T = function (d) { return ['str', d]; };
  S.OPS = {
    // motion
    move: op('motion', 'change position by x {dx} y {dy}', { dx: N(10), dy: N(0) }),
    goto: op('motion', 'go to x {x} y {y}', { x: N(0), y: N(0) }),
    goto_obj: op('motion', 'go to {obj}', { obj: ['obj', 'mouse'] }),
    glide: op('motion', 'glide to x {x} y {y} in {secs} s {ease}', { x: N(100), y: N(100), secs: N(1), ease: ['ease', 'inout'] }),
    setx: op('motion', 'set x to {v}', { v: N(0) }), sety: op('motion', 'set y to {v}', { v: N(0) }),
    changex: op('motion', 'change x by {v}', { v: N(10) }), changey: op('motion', 'change y by {v}', { v: N(10) }),
    turn: op('motion', 'turn {deg} degrees', { deg: N(15) }),
    set_rot: op('motion', 'point in direction {deg}', { deg: N(0) }),
    point_to: op('motion', 'point towards {obj}', { obj: ['obj', 'mouse'] }),
    forward: op('motion', 'move {steps} steps forward', { steps: N(10) }),
    move_towards: op('motion', 'move towards {obj} at speed {speed}', { obj: ['obj', 'Player'], speed: N(100) }),
    set_vel: op('motion', 'set speed x {vx} y {vy}', { vx: N(0), vy: N(0) }),
    change_vel: op('motion', 'change speed by x {vx} y {vy}', { vx: N(0), vy: N(0) }),
    bounce_edge: op('motion', 'if on edge, bounce'),
    wrap_edge: op('motion', 'wrap around the edges'),
    follow_mouse: op('motion', 'follow the pointer smoothly {amount}', { amount: N(0.2) }),
    flip: op('motion', 'flip {axis}', { axis: ['choice:horizontally|vertically', 'horizontally'] }),
    // looks
    show: op('looks', 'show'), hide: op('looks', 'hide'),
    set_color: op('looks', 'set colour to {c}', { c: ['color', '#ff5577'] }),
    set_opacity: op('looks', 'set opacity to {v} %', { v: N(100) }),
    change_opacity: op('looks', 'change opacity by {v} %', { v: N(-10) }),
    set_text: op('looks', 'set text to {t}', { t: T('Score: {score}') }),
    say: op('looks', 'say {t} for {secs} s', { t: T('Hello!'), secs: N(2) }),
    set_image: op('looks', 'switch picture to {img}', { img: ['image', ''] }),
    set_scale: op('looks', 'set size to {v} %', { v: N(100) }),
    change_scale: op('looks', 'change size by {v} %', { v: N(10) }),
    front: op('looks', 'bring to front'), back: op('looks', 'send to back'),
    fade: op('looks', 'fade {dir} over {secs} s', { dir: ['choice:out|in', 'out'], secs: N(0.5) }),
    blink: op('looks', 'blink for {secs} s', { secs: N(1) }),
    burst: op('looks', 'burst {n} particles of colour {c}', { n: N(20), c: ['color', '#ffd166'] }),
    // sound
    beep: op('sound', 'beep {freq} Hz for {secs} s, {wave}', { freq: N(440), secs: N(0.15), wave: ['choice:square|sine|triangle|sawtooth', 'square'] }),
    note: op('sound', 'play note {note} for {secs} s', { note: ['str', 'C5'], secs: N(0.25) }),
    sfx: op('sound', 'play effect {kind}', { kind: ['choice:coin|jump|hit|laser|power|explode|click', 'coin'] }),
    play_sound: op('sound', 'play sound {snd}', { snd: ['sound', ''] }),
    stop_sounds: op('sound', 'stop all sounds'),
    volume: op('sound', 'set volume to {v} %', { v: N(80) }),
    speak: op('sound', 'speak {t}', { t: T('Hello!') }),
    // control
    wait: op('control', 'wait {secs} seconds', { secs: N(1) }),
    wait_until: op('control', 'wait until {cond}', { cond: ['cond', 'key("Space")'] }),
    repeat: op('control', 'repeat {n} times', { n: N(10) }, { wrap: 1 }),
    repeat_fast: op('control', 'repeat {n} times at once', { n: N(10) }, { wrap: 1 }),
    forever: op('control', 'forever', {}, { wrap: 1 }),
    if_: op('control', 'if {cond}', { cond: ['cond', 'x > 100'] }, { wrap: 1 }),
    ifelse: op('control', 'if {cond}', { cond: ['cond', 'x > 100'] }, { wrap: 2 }),
    while_: op('control', 'while {cond}', { cond: ['cond', 'x < 300'] }, { wrap: 1 }),
    until: op('control', 'repeat until {cond}', { cond: ['cond', 'y > 400'] }, { wrap: 1 }),
    stop: op('control', 'stop this script'),
    broadcast: op('control', 'send message {msg}', { msg: ['msg', 'go'] }),
    clone: op('control', 'create a clone of {obj}', { obj: ['obj', 'me'] }),
    spawn: op('control', 'create a clone of {obj} at x {x} y {y}', { obj: ['obj', 'me'], x: N(0), y: N(0) }),
    destroy: op('control', 'delete this one'),
    comment: op('control', '// {t}', { t: ['text', 'a note to yourself'] }),
    // variables
    set_var: op('vars', 'set {name} to {v}', { name: ['var', 'score'], v: N(0) }),
    change_var: op('vars', 'change {name} by {v}', { name: ['var', 'score'], v: N(1) }),
    set_my: op('vars', 'set my {name} to {v}', { name: ['var', 'hp'], v: N(3) }),
    change_my: op('vars', 'change my {name} by {v}', { name: ['var', 'hp'], v: N(-1) }),
    save_value: op('vars', 'remember {name} on this device', { name: ['var', 'best'] }),
    log: op('vars', 'log {t}', { t: T('x is {x}') }),
    // physics
    jump: op('physics', 'jump with power {v}', { v: N(620) }),
    push: op('physics', 'push by x {fx} y {fy}', { fx: N(0), fy: N(-300) }),
    set_gravity: op('physics', 'set gravity to {v}', { v: N(1400) }),
    set_body: op('physics', 'set behaviour to {b}', { b: ['choice:none|solid|dynamic|platformer|topdown|bullet', 'dynamic'] }),
    set_speed: op('physics', 'set move speed to {v}', { v: N(260) }),
    stay_in: op('physics', 'keep inside the screen'),
    // camera
    cam_follow: op('camera', 'camera follows {obj} smoothly {amount}', { obj: ['obj', 'me'], amount: N(0.12) }),
    cam_goto: op('camera', 'camera to x {x} y {y}', { x: N(0), y: N(0) }),
    cam_zoom: op('camera', 'camera zoom {v} %', { v: N(100) }),
    shake: op('camera', 'shake the screen {power} for {secs} s', { power: N(8), secs: N(0.3) }),
    flash: op('camera', 'flash the screen {c} for {secs} s', { c: ['color', '#ffffff'], secs: N(0.2) }),
    // animation
    play_clip: op('anim', 'play animation {clip} {mode}', { clip: ['clip', ''], mode: ['choice:once|loop', 'once'] }),
    stop_clip: op('anim', 'stop animation {clip}', { clip: ['clip', ''] }),
    clip_speed: op('anim', 'set animation {clip} speed to {v} %', { clip: ['clip', ''], v: N(100) }),
    tween: op('anim', 'tween my {prop} to {v} in {secs} s {ease}', { prop: ['prop', 'opacity'], v: N(0), secs: N(0.5), ease: ['ease', 'out'] }),
    // game
    go_scene: op('game', 'go to scene {scene}', { scene: ['scene', ''] }),
    restart: op('game', 'restart the scene'),
    end_game: op('game', 'end the game saying {t}', { t: T('Game over! Score: {score}') }),
    set_bg: op('game', 'set background to {c}', { c: ['color', '#203040'] }),
    pause: op('game', 'slow time to {v} %', { v: N(100) }),
    // 3D
    move3: op('d3', 'move by x {dx} y {dy} z {dz}', { dx: N(0), dy: N(0), dz: N(1) }, { dim: '3d' }),
    goto3: op('d3', 'go to x {x} y {y} z {z}', { x: N(0), y: N(1), z: N(0) }, { dim: '3d' }),
    rotate3: op('d3', 'rotate {axis} by {deg} degrees', { axis: ['choice:y|x|z', 'y'], deg: N(15) }, { dim: '3d' }),
    look_at: op('d3', 'face towards {obj}', { obj: ['obj', 'Player'] }, { dim: '3d' }),
    forward3: op('d3', 'walk {steps} forward', { steps: N(0.2) }, { dim: '3d' }),
    cam_mode: op('d3', 'camera mode {mode}', { mode: ['choice:third person|first person|top down|fixed', 'third person'] }, { dim: '3d' }),
    set_sky: op('d3', 'set sky to {c}', { c: ['color', '#87b5e8'] }, { dim: '3d' }),
    set_glow: op('d3', 'set glow to {c}', { c: ['color', '#000000'] }, { dim: '3d' }),
    // 4.2
    random_pos: op('motion', 'go to a random place'),
    stop_moving: op('motion', 'stop moving'),
    orbit: op('motion', 'circle around {obj} at distance {r} speed {speed}', { obj: ['obj', 'Player'], r: N(100), speed: N(90) }),
    set_size: op('looks', 'set width {w} height {h}', { w: N(100), h: N(100) }),
    toggle: op('looks', 'show or hide (switch)'),
    set_font: op('looks', 'set text size to {v}', { v: N(32) }),
    set_glow2d: op('looks', 'set glow to {v}', { v: N(20) }),
    melody: op('sound', 'play notes {notes} each {secs} s', { notes: ['str', 'C4 E4 G4 C5'], secs: N(0.2) }),
    vibrate: op('sound', 'vibrate the phone {ms} ms', { ms: N(80) }),
    wait_random: op('control', 'wait between {a} and {b} seconds', { a: N(0.5), b: N(2) }),
    stop_all: op('control', 'stop every script'),
    random_var: op('vars', 'set {name} to a random number from {a} to {b}', { name: ['var', 'n'], a: N(1), b: N(10) }),
    clamp_var: op('vars', 'keep {name} between {lo} and {hi}', { name: ['var', 'score'], lo: N(0), hi: N(100) }),
    freeze: op('physics', 'freeze (stop all movement)'),
    set_bounce: op('physics', 'set bounciness to {v} %', { v: N(50) }),
    cam_reset: op('camera', 'camera back to the start'),
    new_game: op('game', 'start the whole game again')
  };
  S.PROPS = { x: 'num', y: 'num', z: 'num', rot: 'num', rx: 'num', ry: 'num', rz: 'num', sx: 'num', sy: 'num', sz: 'num',
    w: 'num', h: 'num', d: 'num', opacity: 'num', color: 'color', visible: 'bool', image: 'asset', text: 'text', emissive: 'color' };
  S.KEYS = ['Space', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Shift', 'any']
    .concat('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split(''));

  // ================================================================ easing
  S.EASE = {
    linear: function (t) { return t; }, 'in': function (t) { return t * t; },
    out: function (t) { return t * (2 - t); }, inout: function (t) { return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; },
    cubic: function (t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; },
    back: function (t) { var c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); },
    bounce: function (t) { var n = 7.5625, d = 2.75; if (t < 1 / d) return n * t * t; if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75; if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375; return n * (t -= 2.625 / d) * t + 0.984375; },
    elastic: function (t) { return t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1; },
    step: function (t) { return t < 1 ? 0 : 1; }
  };
  S.EASES = Object.keys(S.EASE);

  // ================================================================ more blocks
  /* A second wave of blocks. They live in tables: D() says what a block looks like and what it does
     (its words, its inputs, a short description); S.IMPL / S.GEN further down say how it runs.
     Old blocks keep their names, so saved games keep working. */
  var C = function (d) { return ['color', d]; }, V = function (d) { return ['var', d]; }, O = function (d) { return ['obj', d]; },
    CH = function (l, d) { return ['choice:' + l, d]; }, X = function (d) { return ['cond', d]; }, W = function (d) { return ['text', d]; },
    EZ = function (d) { return ['ease', d]; };
  [{ id: 'sense', name: 'Sensing', color: '#29a8c4' }, { id: 'time', name: 'Timers', color: '#d99a00' }, { id: 'list', name: 'Lists', color: '#e8590c' },
    { id: 'text', name: 'Text', color: '#a05fd0' }, { id: 'math', name: 'Math', color: '#3fae49' }, { id: 'fx', name: 'Effects', color: '#f0599e' },
    { id: 'ui', name: 'UI and HUD', color: '#3d8fe0' }, { id: 'scene', name: 'Scenes', color: '#2fa89a' }, { id: 'ai', name: 'AI and paths', color: '#7a6ff0' },
    { id: 'save', name: 'Save data', color: '#8d6e63' }, { id: 'js', name: 'JavaScript', color: '#b8960a' }].forEach(function (c) { S.CATS.push(c); });
  function D(id, cat, label, args, desc, extra) { var o = op(cat, label, args, extra); o.desc = desc || ''; S.OPS[id] = o; }
  var D3 = { dim: '3d' };

  // ---- motion
  D('move_angle', 'motion', 'move {steps} steps in direction {deg}', { steps: N(10), deg: N(0) }, 'Move along any angle (0 = right, 90 = down).');
  D('slide_x', 'motion', 'slide to x {x} in {secs} s {ease}', { x: N(300), secs: N(1), ease: EZ('inout') }, 'Glide sideways only.');
  D('slide_y', 'motion', 'slide to y {y} in {secs} s {ease}', { y: N(300), secs: N(1), ease: EZ('inout') }, 'Glide up or down only.');
  D('glide_by', 'motion', 'glide by x {dx} y {dy} in {secs} s {ease}', { dx: N(100), dy: N(0), secs: N(1), ease: EZ('inout') }, 'Glide a set distance from where you are.');
  D('glide_obj', 'motion', 'glide to {obj} in {secs} s {ease}', { obj: O('Player'), secs: N(1), ease: EZ('inout') }, 'Glide to where another object is.');
  D('rand_x', 'motion', 'go to a random x', {}, 'Jump to a random place across the screen.');
  D('rand_y', 'motion', 'go to a random y', {}, 'Jump to a random height on the screen.');
  D('goto_edge', 'motion', 'go to the {edge} of the screen', { edge: CH('left|right|top|bottom|middle', 'left') }, 'Jump to a side of the screen.');
  D('snap_grid', 'motion', 'snap to a grid of {size}', { size: N(32) }, 'Round the position to the nearest grid point.');
  D('step_grid', 'motion', 'step {gx} across and {gy} down on a grid of {size}', { gx: N(1), gy: N(0), size: N(32) }, 'Move whole cells, like a board game.');
  D('patrol', 'motion', 'patrol between x {x1} and x {x2} at speed {speed}', { x1: N(100), x2: N(500), speed: N(120) }, 'Walk back and forth. Put it in a forever loop.');
  D('bob', 'motion', 'bob up and down by {amp} at speed {speed}', { amp: N(10), speed: N(3) }, 'Float up and down smoothly. Put it in a forever loop.');
  D('sway', 'motion', 'sway left and right by {amp} at speed {speed}', { amp: N(10), speed: N(2) }, 'Swing sideways smoothly. Put it in a forever loop.');
  D('spin', 'motion', 'spin {deg} degrees per second', { deg: N(90) }, 'Keep turning. Put it in a forever loop.');
  D('turn_toward', 'motion', 'turn towards {obj} by up to {deg} degrees per second', { obj: O('Player'), deg: N(120) }, 'Turn slowly to face something.');
  D('move_away', 'motion', 'move away from {obj} at speed {speed}', { obj: O('Player'), speed: N(100) }, 'Run away from something.');
  D('wander', 'motion', 'wander about at speed {speed}', { speed: N(60) }, 'Drift in random directions. Put it in a forever loop.');
  D('ease_to', 'motion', 'drift towards x {x} y {y} by {amount}', { x: N(300), y: N(200), amount: N(0.1) }, 'Slow down smoothly as you arrive. Put it in a forever loop.');
  D('wiggle', 'motion', 'wiggle {power} for {secs} s', { power: N(6), secs: N(0.4) }, 'Shake this object in place for a moment.');
  D('knockback', 'motion', 'get knocked back from {obj} with force {f}', { obj: O('#enemy'), f: N(400) }, 'Push away from something that hit you.');
  D('set_dir_vel', 'motion', 'set speed to {speed} in direction {deg}', { speed: N(200), deg: N(0) }, 'Start moving at a speed along an angle.');
  D('limit_speed', 'motion', 'limit speed to {max}', { max: N(300) }, 'Never go faster than this.');
  D('friction', 'motion', 'slow down by {amount} % each second', { amount: N(50) }, 'Smoothly lose speed. Put it in a forever loop.');
  D('accelerate', 'motion', 'speed up by {a} the way I face', { a: N(200) }, 'Thrust forward. Put it in a forever loop.');
  D('face_move', 'motion', 'point the way I am moving', {}, 'Turn to face the direction of travel.');
  D('clamp_pos', 'motion', 'keep x between {x0} and {x1}, y between {y0} and {y1}', { x0: N(0), x1: N(960), y0: N(0), y1: N(540) }, 'Stop an object leaving an area.');
  D('swap_pos', 'motion', 'swap places with {obj}', { obj: O('Player') }, 'Trade positions with another object.');
  D('set_home', 'motion', 'remember this place as home', {}, 'Mark where to come back to.');
  D('go_home', 'motion', 'go back home', {}, 'Return to where you started (or the place you marked).');

  // ---- looks
  D('set_stroke', 'looks', 'set outline width to {v}', { v: N(3) }, 'Draw an outline around the shape or text.');
  D('set_stroke_color', 'looks', 'set outline colour to {c}', { c: C('#000000') }, 'Colour of the outline.');
  D('set_blend', 'looks', 'set blend mode to {mode}', { mode: CH('normal|add|multiply|screen|overlay|difference', 'add') }, 'How this mixes with what is behind it.');
  D('set_bold', 'looks', 'make text bold: {on}', { on: CH('yes|no', 'yes') }, 'Bold or normal text.');
  D('set_align', 'looks', 'align text {a}', { a: CH('left|center|right', 'left') }, 'Text alignment.');
  D('set_font_family', 'looks', 'set font to {f}', { f: CH('plain|serif|mono|cursive|fantasy', 'mono') }, 'Pick a font style.');
  D('set_text_color', 'looks', 'set text colour to {c}', { c: C('#ffffff') }, 'Colour of the words.');
  D('set_radius', 'looks', 'round the corners by {v}', { v: N(12) }, 'Rounded rectangles and buttons.');
  D('set_sides', 'looks', 'set number of sides to {v}', { v: N(6) }, 'For polygons and stars.');
  D('set_gradient', 'looks', 'fade the colour to {c} from top to bottom', { c: C('#ff5577') }, 'Two-colour gradient fill.');
  D('no_gradient', 'looks', 'use a single colour', {}, 'Turn the gradient off.');
  D('color_mix', 'looks', 'set colour to a mix of {a} and {b}, {t} % of the way', { a: C('#ff0000'), b: C('#0000ff'), t: N(50) }, 'Blend two colours.');
  D('hue_shift', 'looks', 'shift the colour hue by {deg} degrees', { deg: N(30) }, 'Rotate the colour around the wheel.');
  D('brighten', 'looks', 'make the colour {v} % lighter', { v: N(20) }, 'Use a negative number to darken.');
  D('random_color', 'looks', 'set a random colour', {}, 'A new bright colour every time.');
  D('rainbow', 'looks', 'cycle through rainbow colours at speed {speed}', { speed: N(90) }, 'Colour changes over time. Put it in a forever loop.');
  D('pulse', 'looks', 'pulse the size by {amp} % at speed {speed}', { amp: N(10), speed: N(4) }, 'Grow and shrink like a heartbeat. Put it in a forever loop.');
  D('squash', 'looks', 'squash and stretch by {amount} for {secs} s', { amount: N(0.3), secs: N(0.3) }, 'A cartoon bounce.');
  D('pop_in', 'looks', 'pop in over {secs} s', { secs: N(0.4) }, 'Appear by growing with a little overshoot.');
  D('grow_to', 'looks', 'grow to {v} % in {secs} s {ease}', { v: N(150), secs: N(0.5), ease: EZ('out') }, 'Animate the size.');
  D('face_dir', 'looks', 'face {dir}', { dir: CH('left|right', 'left') }, 'Mirror a picture to face a side.');
  D('append_text', 'looks', 'add {t} to the end of the text', { t: T('!') }, 'Make the text longer.');
  D('clear_text', 'looks', 'clear the text', {}, 'Empty the text.');
  D('typewriter', 'looks', 'type out {t} one letter every {secs} s', { t: T('Hello, hero!'), secs: N(0.05) }, 'Show text slowly, letter by letter.');
  D('flash_color', 'looks', 'flash colour {c} for {secs} s', { c: C('#ffffff'), secs: N(0.15) }, 'Briefly change colour, then go back.');
  D('rename', 'looks', 'rename this to {t}', { t: T('Boss') }, 'Change the name other blocks use to find it.');
  D('add_tag', 'looks', 'add the tag {tag}', { tag: W('enemy') }, 'Tags group objects, like #enemy.');
  D('remove_tag', 'looks', 'remove the tag {tag}', { tag: W('enemy') }, 'Take a tag off.');
  D('say_stay', 'looks', 'say {t} until I stop', { t: T('Hmm...') }, 'A speech bubble that stays.');
  D('shut_up', 'looks', 'stop saying', {}, 'Hide the speech bubble.');

  // ---- sound
  D('sfx_more', 'sound', 'play effect {kind}', { kind: CH('blip|pickup|shoot|bounce|step|whoosh|alarm|win|lose|powerdown|error|spring|heal|teleport', 'pickup') }, 'More ready-made sound effects.');
  D('slide_tone', 'sound', 'slide a tone from {f1} to {f2} Hz for {secs} s', { f1: N(200), f2: N(800), secs: N(0.4) }, 'A rising or falling whistle.');
  D('noise', 'sound', 'play {kind} noise for {secs} s', { kind: CH('white|wind|crash|rumble', 'wind'), secs: N(0.6) }, 'Hiss, wind or crash sounds.');
  D('chord', 'sound', 'play chord {notes} for {secs} s', { notes: ['str', 'C4 E4 G4'], secs: N(0.8) }, 'Several notes at once.');
  D('drum', 'sound', 'play drum {kind}', { kind: CH('kick|snare|hat|clap|tom', 'kick') }, 'A drum hit.');
  D('music_loop', 'sound', 'play tune {notes} on repeat, each {secs} s', { notes: ['str', 'C4 E4 G4 E4'], secs: N(0.25) }, 'Background tune. Use "-" for a rest.');
  D('stop_music', 'sound', 'stop the tune', {}, 'Stop the repeating tune.');
  D('sound_rate', 'sound', 'play sound {snd} at speed {rate} %', { snd: ['sound', ''], rate: N(100) }, 'Higher speed makes it higher pitched.');
  D('sound_loop', 'sound', 'loop sound {snd}', { snd: ['sound', ''] }, 'Repeat a sound until stopped.');
  D('sound_stop', 'sound', 'stop sound {snd}', { snd: ['sound', ''] }, 'Stop one looping sound.');
  D('fade_volume', 'sound', 'fade volume to {v} % over {secs} s', { v: N(0), secs: N(2) }, 'Slowly turn the sound up or down.');
  D('mute', 'sound', '{state} all sound', { state: CH('mute|unmute', 'mute') }, 'Switch sound off or on.');
  D('vibrate_pattern', 'sound', 'vibrate the phone in a pattern {pattern}', { pattern: W('100 50 100') }, 'Buzz, pause, buzz (milliseconds).');

  // ---- control
  D('for_each', 'control', 'for each {obj}, do', { obj: O('#enemy') }, 'Run the blocks inside once for every matching object, as that object.', { wrap: 1 });
  D('for_i', 'control', 'count {name} from {a} to {b}', { name: V('i'), a: N(1), b: N(5) }, 'Repeat with a counter variable.', { wrap: 1 });
  D('once', 'control', 'only the first time', {}, 'The blocks inside run once, then never again.', { wrap: 1 });
  D('repeat_every', 'control', 'every {secs} seconds, do', { secs: N(1) }, 'Run the blocks inside again and again.', { wrap: 1 });
  D('cooldown', 'control', 'at most once every {secs} s, do', { secs: N(0.5) }, 'Skip the blocks inside if they ran too recently.', { wrap: 1 });
  D('after_do', 'control', 'after {secs} s, do', { secs: N(1) }, 'Wait, then run the blocks inside.', { wrap: 1 });
  D('if_random', 'control', 'with a {p} % chance', { p: N(50) }, 'Sometimes run the blocks inside.', { wrap: 1 });
  D('if_key', 'control', 'if key {key} is held', { key: ['key', 'Space'] }, 'Run the blocks inside while a key is down.', { wrap: 1 });
  D('if_touch', 'control', 'if touching {obj}', { obj: O('#enemy') }, 'Run the blocks inside when touching something.', { wrap: 1 });
  D('if_near', 'control', 'if within {d} of {obj}', { d: N(150), obj: O('Player') }, 'Run the blocks inside when something is close.', { wrap: 1 });
  D('if_see', 'control', 'if I can see {obj} within {d}', { obj: O('Player'), d: N(300) }, 'Close and not behind a solid wall.', { wrap: 1 });
  D('wait_frames', 'control', 'wait {n} frames', { n: N(10) }, 'A very short wait.');
  D('wait_msg', 'control', 'wait for message {msg}', { msg: ['msg', 'go'] }, 'Pause until that message is sent.');
  D('wait_key', 'control', 'wait until key {key} is pressed', { key: ['key', 'Space'] }, 'Pause until a key goes down.');
  D('wait_tap', 'control', 'wait until the screen is tapped', {}, 'Pause until a click or tap.');
  D('wait_touch', 'control', 'wait until touching {obj}', { obj: O('#enemy') }, 'Pause until it touches something.');
  D('wait_near', 'control', 'wait until within {d} of {obj}', { d: N(100), obj: O('Player') }, 'Pause until something comes close.');
  D('wait_see', 'control', 'wait until I can see {obj}', { obj: O('Player') }, 'Pause until there is a clear line to it.');
  D('send_to', 'control', 'send message {msg} to {obj}', { msg: ['msg', 'go'], obj: O('#enemy') }, 'Only that object (or tag) hears it.');
  D('send_later', 'control', 'send message {msg} after {secs} s', { msg: ['msg', 'go'], secs: N(1) }, 'Send it later without waiting here.');
  D('stop_scripts_of', 'control', 'stop the scripts of {obj}', { obj: O('#enemy') }, 'Stop what another object is doing.');
  D('delete_obj', 'control', 'delete {obj}', { obj: O('Coin') }, 'Remove one object.');
  D('delete_all', 'control', 'delete every {obj}', { obj: O('#enemy') }, 'Remove everything with that name or tag.');
  D('die_after', 'control', 'delete this after {secs} s', { secs: N(2) }, 'Disappear after a while.');
  D('spawn_random', 'control', 'create a clone of {obj} at a random place', { obj: O('me') }, 'Copy it somewhere on the screen.');
  D('spawn_circle', 'control', 'create {n} clones of {obj} in a circle of radius {r}', { n: N(8), obj: O('me'), r: N(100) }, 'Copies around this object.');
  D('spawn_grid', 'control', 'make a grid of {obj}: {cols} by {rows}, gap {gap}, from x {x} y {y}', { obj: O('me'), cols: N(5), rows: N(3), gap: N(60), x: N(100), y: N(80) }, 'Rows of copies, like bricks.');

  // ---- variables
  D('swap_vars', 'vars', 'swap {a} and {b}', { a: V('a'), b: V('b') }, 'Exchange two variables.');
  D('toggle_var', 'vars', 'flip {name} between 0 and 1', { name: V('flag') }, 'Switch something on or off.');
  D('mult_var', 'vars', 'multiply {name} by {v}', { name: V('score'), v: N(2) }, 'Scale a variable.');
  D('div_var', 'vars', 'divide {name} by {v}', { name: V('score'), v: N(2) }, 'Divide a variable (never by zero).');
  D('pow_var', 'vars', 'raise {name} to the power {v}', { name: V('score'), v: N(2) }, 'Squares, cubes and so on.');
  D('round_var', 'vars', 'round {name} to {places} places', { name: V('score'), places: N(0) }, 'Tidy up a number.');
  D('abs_var', 'vars', 'make {name} positive', { name: V('score') }, 'Drop the minus sign.');
  D('min_var', 'vars', 'make {name} at most {v}', { name: V('score'), v: N(100) }, 'Cap a variable from above.');
  D('max_var', 'vars', 'make {name} at least {v}', { name: V('score'), v: N(0) }, 'Cap a variable from below.');
  D('reset_var', 'vars', 'reset {name} to its start value', { name: V('score') }, 'Back to what the game started with.');
  D('set_obj_var', 'vars', 'set {name} of {obj} to {v}', { name: V('hp'), obj: O('Player'), v: N(3) }, 'Change another object\'s variable.');
  D('change_obj_var', 'vars', 'change {name} of {obj} by {v}', { name: V('hp'), obj: O('Player'), v: N(-1) }, 'Add to another object\'s variable.');
  D('set_text_var', 'vars', 'set {name} to the text {t}', { name: V('msg'), t: T('hello') }, 'Store words in a variable.');
  D('count_var', 'vars', 'set {name} to how many {obj} there are', { name: V('n'), obj: O('#enemy') }, 'Count objects by name or tag.');

  // ---- timers
  D('start_timer', 'time', 'start timer {name} for {secs} s', { name: W('round'), secs: N(30) }, 'A countdown. Use timerLeft("round") or the "timer ends" event.');
  D('stop_timer', 'time', 'stop timer {name}', { name: W('round') }, 'Cancel a countdown.');
  D('pause_timer', 'time', 'pause timer {name}', { name: W('round') }, 'Hold a countdown.');
  D('resume_timer', 'time', 'resume timer {name}', { name: W('round') }, 'Carry on a paused countdown.');
  D('add_timer', 'time', 'add {secs} s to timer {name}', { secs: N(5), name: W('round') }, 'Give more time (or take some).');
  D('start_stopwatch', 'time', 'start stopwatch {name}', { name: W('run') }, 'Count up. Read it with stopwatch("run").');
  D('stop_stopwatch', 'time', 'stop stopwatch {name}', { name: W('run') }, 'Freeze the stopwatch.');
  D('reset_stopwatch', 'time', 'reset stopwatch {name}', { name: W('run') }, 'Back to zero.');
  D('countdown_var', 'time', 'count {name} down by {rate} each second', { name: V('timeLeft'), rate: N(1) }, 'Put it in a forever loop.');
  D('countup_var', 'time', 'count {name} up by {rate} each second', { name: V('seconds'), rate: N(1) }, 'Put it in a forever loop.');
  D('slowmo', 'time', 'slow motion {v} % for {secs} s', { v: N(30), secs: N(1.5) }, 'Slow time down, then go back to normal.');
  D('hitstop', 'time', 'freeze the game for {secs} s', { secs: N(0.08) }, 'A tiny pause that makes hits feel strong.');
  D('time_tween', 'time', 'change the speed of time to {v} % over {secs} s', { v: N(100), secs: N(1) }, 'Smoothly speed up or slow down time.');

  // ---- sensing
  D('set_dist_var', 'sense', 'set {name} to the distance to {obj}', { name: V('d'), obj: O('Player') }, 'Store how far away something is.');
  D('set_angle_var', 'sense', 'set {name} to the angle to {obj}', { name: V('a'), obj: O('Player') }, 'Store the direction to something.');
  D('set_pos_var', 'sense', 'set {name} to the {prop} of {obj}', { name: V('px'), prop: CH('x|y|z|rot|w|h|opacity', 'x'), obj: O('Player') }, 'Copy a property of another object.');
  D('nearest_var', 'sense', 'set {name} to the name of the nearest {tag}', { name: V('target'), tag: O('#enemy') }, 'Find the closest one.');
  D('mouse_to_vars', 'sense', 'put the pointer x in {nx} and y in {ny}', { nx: V('mx'), ny: V('my') }, 'Remember where the pointer is.');
  D('key_to_var', 'sense', 'put the last key pressed in {name}', { name: V('lastKey') }, 'Which key was pressed most recently.');
  D('set_cursor', 'sense', 'set the pointer to {cursor}', { cursor: CH('default|pointer|crosshair|none|grab|move|text|wait', 'crosshair') }, 'Change the mouse cursor.');
  D('tilt_to_vars', 'sense', 'put phone tilt left-right in {nx} and forward-back in {ny}', { nx: V('tiltX'), ny: V('tiltY') }, 'Steer with the phone. Values are about -90 to 90.');
  D('wait_swipe', 'sense', 'wait for a swipe and put its direction in {name}', { name: V('swipe') }, 'left, right, up or down.');

  // ---- physics
  D('set_jump', 'physics', 'set jump power to {v}', { v: N(640) }, 'How high a platformer jumps.');
  D('set_air_jumps', 'physics', 'allow {n} extra jumps in the air', { n: N(1) }, 'Double jump and more.');
  D('set_max_fall', 'physics', 'limit falling speed to {v}', { v: N(900) }, 'Slow the fall.');
  D('set_gscale', 'physics', 'set my gravity to {v} % of normal', { v: N(50) }, 'Floaty or heavy.');
  D('set_drag', 'physics', 'set air drag to {v} %', { v: N(30) }, 'Lose speed as you move.');
  D('set_oneway', 'physics', 'one-way platform: {on}', { on: CH('yes|no', 'yes') }, 'Solid only from above.');
  D('set_slip', 'physics', 'slippery floor: {on}', { on: CH('yes|no', 'yes') }, 'Things slide on it, like ice.');
  D('set_conveyor', 'physics', 'make this a conveyor moving things at {v}', { v: N(120) }, 'Carries what stands on it.');
  D('set_pad', 'physics', 'make this a bounce pad with power {v}', { v: N(900) }, 'Throws up whatever lands on it.');
  D('launch', 'physics', 'launch towards {obj} with power {v}', { obj: O('Player'), v: N(500) }, 'Fire yourself at a target.');
  D('throw', 'physics', 'throw at {deg} degrees with power {v}', { deg: N(-45), v: N(500) }, 'Give a push along an angle.');
  D('blast', 'physics', 'blast {obj} away from here, radius {r}, force {f}', { obj: O('#enemy'), r: N(200), f: N(600) }, 'An explosion that pushes.');
  D('pull', 'physics', 'pull {obj} towards me, radius {r}, force {f}', { obj: O('#coin'), r: N(200), f: N(300) }, 'A magnet. Put it in a forever loop.');
  D('attach', 'physics', 'stick to {obj}', { obj: O('Player') }, 'Follow another object, keeping the gap.');
  D('detach', 'physics', 'stop sticking', {}, 'Let go.');
  D('make_solid', 'physics', 'make this a solid wall or floor', {}, 'Things bump into it.');
  D('make_platformer', 'physics', 'make this a platformer hero', {}, 'Arrow keys run, Space jumps.');
  D('make_topdown', 'physics', 'make this move in 4 directions', {}, 'Arrow keys move it, no gravity.');
  D('make_bullet', 'physics', 'make this fly forward like a bullet', {}, 'Moves the way it points.');
  D('bounce_off', 'physics', 'bounce off {obj}', { obj: O('Wall') }, 'Reverse speed when you hit it.');

  // ---- camera and screen
  D('cam_axis', 'camera', 'camera follows {obj} on {axis} only', { obj: O('me'), axis: CH('x|y|both', 'x') }, 'Follow just one direction.');
  D('cam_offset', 'camera', 'camera looks {x} across and {y} down from its target', { x: N(0), y: N(-40) }, 'Look ahead of the target.');
  D('cam_move', 'camera', 'move the camera by x {dx} y {dy}', { dx: N(50), dy: N(0) }, 'Nudge the view.');
  D('cam_pan', 'camera', 'pan the camera to x {x} y {y} over {secs} s {ease}', { x: N(480), y: N(270), secs: N(1), ease: EZ('inout') }, 'A smooth camera move.');
  D('cam_zoom_to', 'camera', 'zoom the camera to {v} % over {secs} s {ease}', { v: N(150), secs: N(1), ease: EZ('inout') }, 'A smooth zoom.');
  D('cam_rotate', 'camera', 'tilt the camera to {deg} degrees', { deg: N(10) }, 'Rotate the whole view.');
  D('cam_bounds', 'camera', 'keep the camera inside x {x0}..{x1}, y {y0}..{y1}', { x0: N(0), x1: N(960), y0: N(0), y1: N(540) }, 'The view never leaves this area.');
  D('cam_unfollow', 'camera', 'camera stops following', {}, 'Leave the view where it is.');
  D('cam_kick', 'camera', 'kick the camera zoom by {v} % for {secs} s', { v: N(8), secs: N(0.2) }, 'A quick zoom punch.');
  D('screen_filter', 'camera', 'apply {filter} to the screen: {v}', { filter: CH('blur|grayscale|sepia|invert|brightness|contrast|saturate|hue-rotate', 'grayscale'), v: N(100) }, 'Blur px, hue degrees, the rest in %.');
  D('clear_filters', 'camera', 'clear screen effects', {}, 'Remove all filters, tint and bars.');
  D('screen_tint', 'camera', 'tint the screen {c} at {v} %', { c: C('#ff0000'), v: N(25) }, 'A colour wash over everything.');
  D('fade_screen', 'camera', 'fade the screen {dir} {c} over {secs} s', { dir: CH('out to|in from', 'out to'), c: C('#000000'), secs: N(0.6) }, 'Fade to or from a colour.');
  D('letterbox', 'camera', 'show cinema bars {v} % tall', { v: N(12) }, 'Black bars top and bottom.');
  D('vignette', 'camera', 'darken the screen edges {v} %', { v: N(50) }, 'A moody frame.');

  // ---- effects
  D('burst_at', 'fx', 'burst {n} particles at x {x} y {y} colour {c}', { n: N(20), x: N(480), y: N(270), c: C('#ffd166') }, 'Sparks at any spot.');
  D('burst_dir', 'fx', 'spray {n} particles towards {deg} degrees, colour {c}', { n: N(15), deg: N(-90), c: C('#9ad1ff') }, 'A jet from this object.');
  D('confetti', 'fx', 'throw confetti {n}', { n: N(60) }, 'Party time.');
  D('sparks', 'fx', 'make {n} sparks', { n: N(14) }, 'Quick yellow sparks.');
  D('smoke', 'fx', 'puff of smoke {n}', { n: N(12) }, 'Grey puffs that rise.');
  D('fire_fx', 'fx', 'burst of fire {n}', { n: N(20) }, 'Orange flames that rise.');
  D('ring_fx', 'fx', 'ring of {n} particles colour {c}', { n: N(24), c: C('#ffffff') }, 'An even circle that flies outward.');
  D('explosion', 'fx', 'explosion with {n} pieces', { n: N(40) }, 'Bang, with a shake and a flash.');
  D('float_text', 'fx', 'pop up the text {t} here', { t: T('+1') }, 'Words that float up and fade.');
  D('ripple', 'fx', 'ripple ring {c}', { c: C('#ffffff') }, 'An expanding circle.');
  D('trail', 'fx', 'leave a trail of {c}', { c: C('#ffd166') }, 'Particles behind it. Put it in a forever loop.');
  D('weather', 'fx', 'make it {kind}', { kind: CH('rain|snow|stars|leaves|clear', 'rain') }, 'Falling particles over the whole screen.');
  D('set_emit', 'fx', 'turn the emitter {state}', { state: CH('on|off', 'on') }, 'For a Particles object.');
  D('set_emit_rate', 'fx', 'set particles per second to {v}', { v: N(40) }, 'For a Particles object.');
  D('set_pcolor', 'fx', 'set particle colours {c1} to {c2}', { c1: C('#ffd166'), c2: C('#ff5577') }, 'Start and end colour.');
  D('set_psize', 'fx', 'set particle size to {v}', { v: N(6) }, 'For a Particles object.');
  D('set_plife', 'fx', 'set particle life to {v} s', { v: N(1.2) }, 'How long each one lives.');
  D('set_pspeed', 'fx', 'set particle speed to {v}', { v: N(140) }, 'For a Particles object.');
  D('set_pspread', 'fx', 'set particle spread to {v} degrees', { v: N(60) }, 'Narrow or wide.');
  D('set_pgravity', 'fx', 'set particle gravity to {v}', { v: N(0) }, 'Negative floats up.');

  // ---- UI
  D('set_bar', 'ui', 'fill this bar {v} out of {max}', { v: X('hp'), max: N(3) }, 'Make a health bar from a rectangle. It shrinks from the right.');
  D('show_message', 'ui', 'show the message {t} for {secs} s at the {where}', { t: T('Level 1'), secs: N(2), where: CH('top|middle|bottom', 'top') }, 'A message on the screen.');
  D('show_title', 'ui', 'show the big title {t}', { t: T('GO!') }, 'Large text that fades out.');
  D('dialog', 'ui', 'show the dialog {t} and wait for a tap', { t: T('Welcome!') }, 'A box with words. The script waits.');
  D('pin_hud', 'ui', 'keep this on the screen: {on}', { on: CH('yes|no', 'yes') }, 'It stays put while the camera moves.');
  D('anchor', 'ui', 'put this at the {edge} with a gap of {m}', { edge: CH('top left|top|top right|left|middle|right|bottom left|bottom|bottom right', 'top left'), m: N(16) }, 'Place it on the edge of the screen.');
  D('button_enabled', 'ui', '{state} this button', { state: CH('enable|disable', 'disable') }, 'A disabled button ignores taps.');
  D('fullscreen', 'ui', 'toggle full screen', {}, 'Where the device allows it.');
  D('show_pads', 'ui', '{state} the on-screen buttons', { state: CH('show|hide', 'show') }, 'Touch controls.');
  D('show_fps', 'ui', '{state} the speed counter', { state: CH('show|hide', 'show') }, 'Frames per second.');

  // ---- scenes
  D('next_scene', 'scene', 'go to the next scene', {}, 'The scene after this one, or back to the first.');
  D('prev_scene', 'scene', 'go to the previous scene', {}, 'One step back.');
  D('scene_number', 'scene', 'go to scene number {n}', { n: N(1) }, 'Scenes count from 1.');
  D('scene_by_name', 'scene', 'go to the scene called {t}', { t: T('Level 2') }, 'Find a scene by its name.');
  D('fade_to_scene', 'scene', 'fade out and go to scene {scene}', { scene: ['scene', ''] }, 'A smooth change.');
  D('set_checkpoint', 'scene', 'set a checkpoint here', {}, 'Remember this place.');
  D('to_checkpoint', 'scene', 'go back to the checkpoint', {}, 'Return to the last checkpoint.');
  D('win_game', 'scene', 'win the game saying {t}', { t: T('You win! Score: {score}') }, 'Ends the game with a message.');

  // ---- AI
  D('path_walk', 'ai', 'walk to x {x} y {y} around obstacles at speed {speed}', { x: N(800), y: N(400), speed: N(160) }, 'Finds a route around solid objects.');
  D('follow_points', 'ai', 'follow the points {pts} at speed {speed}', { pts: ['str', '100,100 400,100 400,300'], speed: N(120) }, 'x,y pairs separated by spaces.');
  D('patrol_points', 'ai', 'patrol the points {pts} at speed {speed}', { pts: ['str', '100,100 400,100 400,300'], speed: N(100) }, 'Walk the route again and again.');
  D('flee', 'ai', 'run away from {obj} if within {range} at speed {speed}', { obj: O('Player'), range: N(200), speed: N(150) }, 'Put it in a forever loop.');
  D('chase_near', 'ai', 'chase {obj} if within {range} at speed {speed}', { obj: O('Player'), range: N(250), speed: N(110) }, 'Put it in a forever loop.');
  D('keep_range', 'ai', 'keep {d} away from {obj} at speed {speed}', { d: N(200), obj: O('Player'), speed: N(100) }, 'Stay at a distance.');
  D('shoot_at', 'ai', 'shoot {proj} at {obj} with speed {speed}', { proj: O('Bullet'), obj: O('Player'), speed: N(300) }, 'Creates a clone that flies to the target.');
  D('shoot_angle', 'ai', 'shoot {proj} at {deg} degrees with speed {speed}', { proj: O('Bullet'), deg: N(0), speed: N(400) }, 'Creates a clone that flies along an angle.');
  D('separate', 'ai', 'keep apart from {obj} within {r}', { obj: O('#enemy'), r: N(50) }, 'Crowds spread out. Put it in a forever loop.');
  D('steer_avoid', 'ai', 'steer away from {obj} within {r}', { obj: O('#rock'), r: N(80) }, 'Dodge obstacles. Put it in a forever loop.');

  // ---- save data
  D('load_value', 'save', 'load {name} from this device, or {d} if there is nothing', { name: V('best'), d: N(0) }, 'Read a saved number.');
  D('save_best', 'save', 'save {name} if it beats the saved one', { name: V('best') }, 'A high score.');
  D('delete_saved', 'save', 'forget the saved {name}', { name: V('best') }, 'Erase one saved value.');
  D('save_slot', 'save', 'save all variables in slot {slot}', { slot: W('1') }, 'A save game.');
  D('load_slot', 'save', 'load all variables from slot {slot}', { slot: W('1') }, 'Restore a save game.');
  D('delete_slot', 'save', 'erase slot {slot}', { slot: W('1') }, 'Delete a save game.');
  D('save_pos', 'save', 'save my position', {}, 'Remember where this object is.');
  D('load_pos', 'save', 'load my saved position', {}, 'Go back to the saved place.');
  D('clear_saves', 'save', 'forget everything this game saved', {}, 'Erase all saved values.');

  // ---- lists
  D('list_new', 'list', 'make the list {name} with {items}', { name: V('items'), items: ['str', 'apple banana cherry'] }, 'Words or numbers separated by spaces or commas.');
  D('list_add', 'list', 'add {v} to the list {name}', { v: N(1), name: V('items') }, 'Put an item at the end.');
  D('list_insert', 'list', 'insert {v} at place {i} of {name}', { v: N(1), i: N(1), name: V('items') }, 'Places count from 1.');
  D('list_remove_at', 'list', 'remove item {i} of {name}', { i: N(1), name: V('items') }, 'Places count from 1.');
  D('list_remove_val', 'list', 'remove {v} from {name}', { v: N(1), name: V('items') }, 'Take out the first matching item.');
  D('list_set', 'list', 'set item {i} of {name} to {v}', { i: N(1), name: V('items'), v: N(0) }, 'Replace an item.');
  D('list_clear', 'list', 'clear the list {name}', { name: V('items') }, 'Empty it.');
  D('list_shuffle', 'list', 'shuffle the list {name}', { name: V('items') }, 'Random order.');
  D('list_sort', 'list', 'sort the list {name} {dir}', { name: V('items'), dir: CH('up|down', 'up') }, 'Numbers and words.');
  D('list_reverse', 'list', 'reverse the list {name}', { name: V('items') }, 'Flip the order.');
  D('list_unique', 'list', 'remove repeats from {name}', { name: V('items') }, 'Keep one of each.');
  D('list_range', 'list', 'make the list {name} of numbers {a} to {b}', { name: V('items'), a: N(1), b: N(10) }, 'Counting up or down.');
  D('list_split', 'list', 'split the text {t} by {sep} into {name}', { t: T('a,b,c'), sep: W(','), name: V('items') }, 'Cut words into a list.');
  D('list_get_into', 'list', 'set {var} to item {i} of {name}', { var: V('item'), i: N(1), name: V('items') }, 'Read one item.');
  D('list_random_into', 'list', 'set {var} to a random item of {name}', { var: V('item'), name: V('items') }, 'Pick any item.');
  D('list_pop', 'list', 'take the last item of {name} into {var}', { name: V('items'), var: V('item') }, 'Remove and keep the last one.');
  D('list_shift', 'list', 'take the first item of {name} into {var}', { name: V('items'), var: V('item') }, 'Remove and keep the first one.');
  D('list_each', 'list', 'for each item in {name} call it {var}', { name: V('items'), var: V('item') }, 'Repeat for every item.', { wrap: 1 });

  // ---- text
  D('text_upper', 'text', 'make {name} UPPER CASE', { name: V('msg') }, 'Capital letters.');
  D('text_lower', 'text', 'make {name} lower case', { name: V('msg') }, 'Small letters.');
  D('text_replace', 'text', 'in {name} replace {a} with {b}', { name: V('msg'), a: T('a'), b: T('b') }, 'Swap words or letters.');
  D('text_trim', 'text', 'trim spaces from {name}', { name: V('msg') }, 'Remove extra spaces at both ends.');
  D('text_reverse', 'text', 'reverse the letters of {name}', { name: V('msg') }, 'Backwards.');
  D('text_part', 'text', 'set {name} to letters {a} to {b} of {t}', { name: V('msg'), a: N(1), b: N(3), t: T('hello world') }, 'Letters count from 1.');
  D('text_add', 'text', 'add {t} to the end of {name}', { t: T('!'), name: V('msg') }, 'Make a variable\'s text longer.');

  // ---- math
  D('wrap_var', 'math', 'wrap {name} around between {lo} and {hi}', { name: V('angle'), lo: N(0), hi: N(360) }, 'Going past the top starts at the bottom.');
  D('step_var', 'math', 'move {name} towards {target} by {step}', { name: V('speed'), target: N(10), step: N(1) }, 'Approach a value without overshooting.');
  D('lerp_var', 'math', 'ease {name} towards {target} by {amount}', { name: V('speed'), target: N(10), amount: N(0.1) }, 'A fraction of the way each time.');
  D('rand_dec', 'math', 'set {name} to a random decimal from {a} to {b}', { name: V('r'), a: N(0), b: N(1) }, 'Not just whole numbers.');
  D('gauss_var', 'math', 'set {name} to a bell-curve random around {mean} spread {spread}', { name: V('r'), mean: N(0), spread: N(1) }, 'Most values near the middle.');
  D('noise_var', 'math', 'set {name} to smooth noise at {t}', { name: V('n'), t: X('time') }, 'Wobbles gently between 0 and 1.');
  D('dice', 'math', 'roll {n} dice with {sides} sides into {name}', { n: N(2), sides: N(6), name: V('roll') }, 'The total of all the dice.');
  D('math_fn', 'math', 'set {name} to the {fn} of {v}', { name: V('r'), fn: CH('square root|square|sine|cosine|tangent|absolute|floor|ceiling|round|logarithm|exponent|sign|negative', 'square root'), v: N(16) }, 'One-step maths. Angles in degrees.');
  D('percent_var', 'math', 'set {name} to {a} % of {b}', { name: V('r'), a: N(25), b: N(200) }, 'Percentages.');

  // ---- 3D
  D('set_fog', 'd3', 'set fog to {v}', { v: N(1) }, 'More fog hides the distance. 0 is none.', D3);
  D('set_ambient', 'd3', 'set ambient light to {v}', { v: N(0.8) }, 'Overall brightness.', D3);
  D('set_sun', 'd3', 'set sun power to {v}', { v: N(1.6) }, 'Strength of the sun.', D3);
  D('set_fov', 'd3', 'set field of view to {v} degrees', { v: N(60) }, 'Wide angle or zoomed in.', D3);
  D('cam_dist', 'd3', 'camera distance {v}', { v: N(7) }, 'How far behind in third person.', D3);
  D('cam_height', 'd3', 'camera height {v}', { v: N(3.5) }, 'How high above in third person.', D3);
  D('cam_pos3', 'd3', 'put the camera at x {x} y {y} z {z} looking at x {tx} y {ty} z {tz}', { x: N(0), y: N(6), z: N(10), tx: N(0), ty: N(0), tz: N(0) }, 'A fixed camera.', D3);
  D('cam_orbit', 'd3', 'orbit the camera around {obj} at {speed} degrees per second', { obj: O('me'), speed: N(30) }, 'The camera circles it.', D3);
  D('glide3', 'd3', 'glide to x {x} y {y} z {z} in {secs} s {ease}', { x: N(0), y: N(1), z: N(0), secs: N(1), ease: EZ('inout') }, 'A smooth move in 3D.', D3);
  D('spin3', 'd3', 'spin {axis} {deg} degrees per second', { axis: CH('y|x|z', 'y'), deg: N(90) }, 'Keep turning. Put it in a forever loop.', D3);
  D('billboard', 'd3', 'turn to face the camera', {}, 'Good for signs and sprites. Put it in a forever loop.', D3);
  D('set_metal', 'd3', 'set shininess (metal) to {v}', { v: N(0.8) }, '0 to 1.', D3);
  D('set_rough', 'd3', 'set roughness to {v}', { v: N(0.3) }, '0 is a mirror, 1 is chalk.', D3);
  D('set_wire', 'd3', 'wireframe: {on}', { on: CH('yes|no', 'yes') }, 'Show only the edges.', D3);
  D('set_flat', 'd3', 'flat shading: {on}', { on: CH('yes|no', 'yes') }, 'A low-poly look.', D3);
  D('set_shadow', 'd3', 'casts a shadow: {on}', { on: CH('yes|no', 'no') }, 'Turn this object\'s shadow on or off.', D3);
  D('floor_color', 'd3', 'set the ground colour to {c}', { c: C('#6aa84f') }, 'Colour of the floor.', D3);
  D('floor_show', 'd3', 'ground: {state}', { state: CH('show|hide', 'hide') }, 'Hide the floor to fall forever.', D3);
  D('light_power', 'd3', 'set light power to {v}', { v: N(3) }, 'For a Light object.', D3);
  D('fall_respawn', 'd3', 'if I fall below y {y}, go back home', { y: N(-10) }, 'Put it in a forever loop.', D3);
  D('set_size3', 'd3', 'set size width {w} height {h} depth {d}', { w: N(1), h: N(1), d: N(1) }, 'In metres.', D3);
  D('spawn3', 'd3', 'create a clone of {obj} at x {x} y {y} z {z}', { obj: O('me'), x: N(0), y: N(1), z: N(0) }, 'A copy anywhere in 3D.', D3);

  // ---- JavaScript
  D('js', 'js', 'run JavaScript {code}', { code: ['code', '// game, me, vars, input, sound... (see the ? help)\nme.x += 5;'] }, 'Write your own code. It runs inside the game, safely.');
  D('js_var', 'js', 'set {name} to the JavaScript value {code}', { name: V('result'), code: ['code', 'Math.round(me.x / 10)'] }, 'Store what a line of JavaScript gives.');
  D('js_if', 'js', 'if the JavaScript value {code} is true', { code: ['code', 'me.x > 400'] }, 'Run the blocks inside when your code says yes.', { wrap: 1 });

  S.OPS.js.codeMode = 'run'; S.OPS.js_var.codeMode = 'value'; S.OPS.js_if.codeMode = 'value';

  // ---- events
  var EV = function (id, label, args, desc, obj) { var e = { label: label, desc: desc }; if (args) e.args = args; if (obj) e.obj = true; S.EVENTS[id] = e; };
  EV('hover', 'when the pointer moves onto this', null, 'Pointer enters the object.', 1);
  EV('unhover', 'when the pointer leaves this', null, 'Pointer leaves the object.', 1);
  EV('dblclick', 'when this is double-clicked', null, 'Two quick taps.', 1);
  EV('press', 'when the screen is pressed', null, 'Any press anywhere.');
  EV('release', 'when the screen is released', null, 'Finger or button lifted.');
  EV('land', 'when I land on the ground', null, 'Lands after a jump or fall.', 1);
  EV('offscreen', 'when I leave the screen', null, 'Completely outside the view.', 1);
  EV('edge', 'when I touch the edge of the screen', null, 'Reaches a screen edge.', 1);
  EV('untouch', 'when it stops touching {target}', { target: ['obj', '#enemy'] }, 'Touch ends.', 1);
  EV('varchange', 'when {name} changes', { name: ['var', 'score'] }, 'A variable gets a new value.');
  EV('after', 'once, {secs} seconds after the scene starts', { secs: ['num', '3'] }, 'A one-time delay.');
  EV('randtimer', 'every {a} to {b} seconds (random)', { a: ['num', '1'], b: ['num', '3'] }, 'Unpredictable timer.');
  EV('frames', 'every {n} frames', { n: ['num', '30'] }, 'Counts frames, not seconds.');
  EV('timeup', 'when timer {name} runs out', { name: ['text', 'round'] }, 'A countdown reached zero.');
  EV('combo', 'when {k1} and {k2} are both held', { k1: ['key', 'ArrowRight'], k2: ['key', 'Space'] }, 'Two keys at once.');
  S.EVENTS.start.desc = 'Runs once when the scene begins.'; S.EVENTS.tick.desc = 'Runs on every frame.'; S.EVENTS.key.desc = 'A key goes down, is held or comes up.';
  S.EVENTS.click.desc = 'This object is clicked or tapped.'; S.EVENTS.touch.desc = 'Touching another object or tag.'; S.EVENTS.timer.desc = 'Repeats every few seconds.';
  S.EVENTS.message.desc = 'Another script sent a message.'; S.EVENTS.clone.desc = 'A new copy starts life.'; S.EVENTS.swipe.desc = 'A quick drag in a direction.';
  S.EVENTS.clipend.desc = 'An animation finished.'; S.EVENTS.cond.desc = 'An expression turns from false to true.';
  S.OBJ_ONLY = ['click', 'touch', 'clone', 'hover', 'unhover', 'dblclick', 'land', 'offscreen', 'edge', 'untouch'];

  // words for the old blocks, so the palette search can find them
  S.DESC = {
    move: 'Shift by an amount.', goto: 'Jump to a place.', goto_obj: 'Jump onto another object.', glide: 'Slide smoothly to a place.', setx: 'Set the x position.', sety: 'Set the y position.',
    changex: 'Add to x.', changey: 'Add to y.', turn: 'Rotate.', set_rot: 'Set the angle.', point_to: 'Face something.', forward: 'Move along the direction you face.',
    move_towards: 'Chase something.', set_vel: 'Set the velocity.', change_vel: 'Add to the velocity.', bounce_edge: 'Bounce off the screen edge.', wrap_edge: 'Leave one side and come back on the other.',
    follow_mouse: 'Follow the pointer.', flip: 'Mirror.', show: 'Make visible.', hide: 'Make invisible.', set_color: 'Change colour.', set_opacity: 'Make see-through.', change_opacity: 'Fade a bit.',
    set_text: 'Change the words.', say: 'Speech bubble.', set_image: 'Change the picture.', set_scale: 'Size in percent.', change_scale: 'Grow or shrink.', front: 'Draw on top.', back: 'Draw behind.',
    fade: 'Fade in or out.', blink: 'Flicker.', burst: 'Particles burst out.', beep: 'A simple tone.', note: 'A musical note.', sfx: 'Ready-made effect.', play_sound: 'Play an uploaded sound.',
    stop_sounds: 'Silence.', volume: 'Loudness.', speak: 'Read aloud.', wait: 'Pause the script.', wait_until: 'Pause until true.', repeat: 'Loop a number of times.', repeat_fast: 'Loop without waiting between turns.',
    forever: 'Loop forever.', if_: 'Only if true.', ifelse: 'This or that.', while_: 'Loop while true.', until: 'Loop until true.', stop: 'End this script.', broadcast: 'Tell all scripts.',
    clone: 'Copy an object.', spawn: 'Copy at a place.', destroy: 'Remove this object.', comment: 'A note.', set_var: 'Store a value.', change_var: 'Add to a variable.', set_my: 'Own variable.',
    change_my: 'Add to own variable.', save_value: 'Keep a value after closing.', log: 'Print to the log.', jump: 'Jump up.', push: 'Give a shove.', set_gravity: 'Pull strength.', set_body: 'How it moves and collides.',
    set_speed: 'Move speed.', stay_in: 'Do not leave the screen.', cam_follow: 'Camera tracks an object.', cam_goto: 'Move the camera.', cam_zoom: 'Zoom in or out.', shake: 'Screen shake.', flash: 'Screen flash.',
    play_clip: 'Start an animation.', stop_clip: 'Stop an animation.', clip_speed: 'Animation speed.', tween: 'Animate any property.', go_scene: 'Change scene.', restart: 'Start the scene over.',
    end_game: 'Show game over.', set_bg: 'Background colour.', pause: 'Slow down time.', move3: 'Move in 3D.', goto3: 'Place in 3D.', rotate3: 'Turn in 3D.', look_at: 'Face in 3D.', forward3: 'Walk forward in 3D.',
    cam_mode: 'Camera style.', set_sky: 'Sky colour.', set_glow: 'Glow colour.', random_pos: 'A random spot.', stop_moving: 'Zero speed.', orbit: 'Circle around.', set_size: 'Width and height.',
    toggle: 'Show or hide.', set_font: 'Text size.', set_glow2d: 'Glow amount.', melody: 'A short tune.', vibrate: 'Buzz the phone.', wait_random: 'A random pause.', stop_all: 'End every script.',
    random_var: 'A random whole number.', clamp_var: 'Limit a variable.', freeze: 'Stop all movement.', set_bounce: 'Bounciness.', cam_reset: 'Original camera.', new_game: 'Start over.'
  };
  Object.keys(S.DESC).forEach(function (k) { if (S.OPS[k] && !S.OPS[k].desc) S.OPS[k].desc = S.DESC[k]; });

  // ---- easing: the usual family, so tweens and glides have plenty to choose from
  (function () {
    var P = Math.PI, fam = {
      Sine: function (t) { return 1 - Math.cos(t * P / 2); }, Quad: function (t) { return t * t; }, Cubic: function (t) { return t * t * t; },
      Quart: function (t) { return t * t * t * t; }, Quint: function (t) { return t * t * t * t * t; },
      Expo: function (t) { return t === 0 ? 0 : Math.pow(2, 10 * t - 10); }, Circ: function (t) { return 1 - Math.sqrt(1 - t * t); },
      Back: function (t) { var c = 1.70158; return (c + 1) * t * t * t - c * t * t; },
      Elastic: function (t) { return t === 0 || t === 1 ? t : -Math.pow(2, 10 * t - 10) * Math.sin((t * 10 - 10.75) * (2 * P / 3)); }
    };
    Object.keys(fam).forEach(function (k) {
      var f = fam[k];
      S.EASE['in' + k] = f; S.EASE['out' + k] = function (t) { return 1 - f(1 - t); };
      S.EASE['inout' + k] = function (t) { return t < 0.5 ? f(t * 2) / 2 : 1 - f((1 - t) * 2) / 2; };
    });
    S.EASE.inBounce = function (t) { return 1 - S.EASE.bounce(1 - t); };
    S.EASE.inoutBounce = function (t) { return t < 0.5 ? (1 - S.EASE.bounce(1 - 2 * t)) / 2 : (1 + S.EASE.bounce(2 * t - 1)) / 2; };
    S.EASE.outBounce = S.EASE.bounce; S.EASE.smooth = function (t) { return t * t * (3 - 2 * t); }; S.EASE.smoother = function (t) { return t * t * t * (t * (t * 6 - 15) + 10); };
    S.EASES = Object.keys(S.EASE);
  }());

  // ================================================================ colours
  function hex(c) { c = String(c || '#000000'); if (c.length === 4) c = '#' + c[1] + c[1] + c[2] + c[2] + c[3] + c[3]; var n = parseInt(c.slice(1, 7), 16); return isNaN(n) ? [0, 0, 0] : [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function toHex(r) { return '#' + r.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? '0' : '') + v.toString(16); }).join(''); }
  S.mixColor = function (a, b, t) { var x = hex(a), y = hex(b); return toHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]); };
  S.hex = hex;

  // ================================================================ animation clips
  /* A clip: {id, name, len, loop, auto, speed, scene, tracks:[{id, obj, prop, keys:[{t, v, e}], mute}]}.
     Every track of a clip plays at once, so one clip moves as many objects as it has. */
  S.trackValue = function (track, t) {
    var k = track.keys; if (!k || !k.length) return undefined;
    if (t <= k[0].t) return k[0].v;
    var last = k[k.length - 1]; if (t >= last.t) return last.v;
    for (var i = 0; i < k.length - 1; i++) {
      var a = k[i], b = k[i + 1];
      if (t >= a.t && t <= b.t) {
        var kind = S.PROPS[track.prop] || 'num', u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1;
        var w = (S.EASE[a.e || 'linear'] || S.EASE.linear)(u);
        if (kind === 'num') return +a.v + (+b.v - +a.v) * w;
        if (kind === 'color') return S.mixColor(a.v, b.v, w);
        return u >= 1 ? b.v : a.v;
      }
    }
    return last.v;
  };
  S.sortKeys = function (track) { track.keys.sort(function (a, b) { return a.t - b.t; }); };
  /* The pose a clip gives at time t: {objectId: {prop: value}}. */
  S.pose = function (clip, t, into) {
    into = into || {};
    (clip.tracks || []).forEach(function (tr) {
      if (tr.mute) return;
      var v = S.trackValue(tr, t); if (v === undefined) return;
      (into[tr.obj] = into[tr.obj] || {})[tr.prop] = v;
    });
    return into;
  };

  // ================================================================ expressions
  /* A small, safe expression language for block inputs:
       score + 1   x > 300 and key("Space")   random(1, 6)   distance("Player") < 50
     Names are variables (mine, then the scene's, then the game's) or my own
     properties (x, y, rot...). Only the functions listed here can be called,
     and nothing else in the page can be reached. */
  S.FUNCS = {
    random: 'random(a, b) - a number between a and b', randint: 'randint(a, b) - a whole number from a to b',
    chance: 'chance(p) - true p% of the time', choose: 'choose(a, b, ...) - one of them',
    abs: 'abs(n)', min: 'min(a, b)', max: 'max(a, b)', round: 'round(n, places)', floor: 'floor(n)', ceil: 'ceil(n)',
    sqrt: 'sqrt(n)', pow: 'pow(a, b)', sin: 'sin(degrees)', cos: 'cos(degrees)', tan: 'tan(degrees)',
    atan2: 'atan2(y, x) - in degrees', clamp: 'clamp(n, lo, hi)', lerp: 'lerp(a, b, t)', sign: 'sign(n)', mod: 'mod(a, b)',
    dist: 'dist(x1, y1, x2, y2)', key: 'key("Space") - is that key held down?', mouseDown: 'mouseDown() - is the pointer pressed?',
    touching: 'touching("Name" or "#tag" or "edge") - am I touching it?', distance: 'distance("Name") - how far away it is',
    angleTo: 'angleTo("Name") - the direction to it', xOf: 'xOf("Name")', yOf: 'yOf("Name")', zOf: 'zOf("Name")',
    varOf: 'varOf("Name", "hp") - another object\'s variable', count: 'count("#tag") - how many there are',
    exists: 'exists("Name")', onGround: 'onGround() - standing on something?', isClone: 'isClone()',
    str: 'str(v)', num: 'num(v)', len: 'len(text)', join: 'join(a, b, ...)', upper: 'upper(text)', lower: 'lower(text)',
    contains: 'contains(text, part)', load: 'load("name") - a value remembered on this device', fmt: 'fmt(n, places)'
  };
  S.CONSTS = { time: 'seconds since the scene started', dt: 'seconds since the last frame', mouseX: 'pointer x', mouseY: 'pointer y',
    width: 'game width', height: 'game height', pi: '3.14159', fps: 'frames per second', frame: 'frame number', scene: 'scene name' };
  S.MINE = { x: 1, y: 1, z: 1, rot: 1, rx: 1, ry: 1, rz: 1, w: 1, h: 1, d: 1, sx: 1, sy: 1, sz: 1, vx: 1, vy: 1, vz: 1,
    opacity: 1, name: 1, text: 1, visible: 1, color: 1 };
  var TOKEN = /\s+|\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[A-Za-z_][A-Za-z_0-9]*|\*\*|==|!=|<=|>=|&&|\|\||[-+*\/%<>!?:(),=]/y;
  var cache = Object.create(null), own = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  S.compile = function (src) {
    src = String(src == null ? '' : src).trim(); if (src === '') src = '0';
    if (cache[src]) return cache[src];
    var toks = [], i = 0, m;
    while (i < src.length) {
      TOKEN.lastIndex = i; m = TOKEN.exec(src);
      if (!m || !m[0]) throw new Error('I do not understand "' + src.slice(i, i + 14) + '"');
      i = TOKEN.lastIndex; if (!/^\s/.test(m[0])) toks.push(m[0]);
    }
    var out = '', depth = 0;
    for (var k = 0; k < toks.length; k++) {
      var t = toks[k], nx = toks[k + 1];
      if (/^[0-9.]/.test(t)) out += t;
      else if (t[0] === '"' || t[0] === "'") out += JSON.stringify(t.slice(1, -1).replace(/\\(.)/g, '$1'));
      else if (/^[A-Za-z_]/.test(t)) {
        if (t === 'and') out += '&&'; else if (t === 'or') out += '||'; else if (t === 'not') out += '!';
        else if (t === 'true' || t === 'false') out += t;
        else if (nx === '(') {
          if (!own(S.FUNCS, t)) throw new Error('there is no function called ' + t + '()');
          out += 'R.f.' + t + '(me'; k++; depth++;
          if (toks[k + 1] !== ')') out += ',';
        } else if (own(S.MINE, t)) out += 'R.my(me,' + JSON.stringify(t) + ')';
        else if (own(S.CONSTS, t)) out += 'R.k(' + JSON.stringify(t) + ')';
        else out += 'R.v(me,' + JSON.stringify(t) + ')';
      } else if (t === '=') out += '==';
      else if (t === '(') { out += t; depth++; }
      else if (t === ')') { out += t; if (--depth < 0) throw new Error('the brackets do not match'); }
      else out += t;
      out += ' ';
    }
    if (depth !== 0) throw new Error('the brackets do not match');
    var fn;
    try { fn = new Function('R', 'me', '"use strict";return (' + out + ');'); }
    catch (e) { throw new Error('that is not a whole expression'); }
    cache[src] = fn; return fn;
  };
  /* Text with {expressions} in it: "Score: {score}". */
  S.compileText = function (src) {
    src = String(src == null ? '' : src);
    var key = '\u0001' + src; if (cache[key]) return cache[key];
    var parts = [], re = /\{([^{}]*)\}/g, last = 0, m;
    while ((m = re.exec(src))) { parts.push(src.slice(last, m.index)); parts.push(S.compile(m[1])); last = re.lastIndex; }
    parts.push(src.slice(last));
    var fn = parts.length === 1 ? function () { return src; } : function (R, me) {
      var s = ''; for (var i = 0; i < parts.length; i++) s += typeof parts[i] === 'string' ? parts[i] : S.fmt(parts[i](R, me)); return s;
    };
    cache[key] = fn; return fn;
  };
  S.fmt = function (v) { return typeof v === 'number' ? (Math.round(v) === v ? String(v) : String(Math.round(v * 100) / 100)) : String(v); };
  /* '' if it compiles, else why not - for the editor to show under an input. */
  S.check = function (src, text) { try { (text ? S.compileText : S.compile)(src); return ''; } catch (e) { return e.message; } };

  // ================================================================ shapes
  S.TYPES2D = { rect: 'Rectangle', ellipse: 'Circle', polygon: 'Polygon', star: 'Star', sprite: 'Picture', text: 'Text',
    button: 'Button', particles: 'Particles', line: 'Line' };
  S.TYPES3D = { box: 'Box', sphere: 'Sphere', cylinder: 'Cylinder', cone: 'Cone', plane: 'Plane', torus: 'Ring',
    capsule: 'Capsule', pyramid: 'Pyramid', text3d: 'Text', image3d: 'Picture', light: 'Light' };
  S.is3D = function (o) { return !!S.TYPES3D[o.type]; };

  S.loadImages = function (game, done) {
    var map = {}, waiting = 0;
    (game.assets || []).forEach(function (a) {
      if (a.type !== 'image') return;
      var img = new Image(); waiting++;
      img.onload = img.onerror = function () { if (--waiting === 0 && done) done(map); };
      img.src = a.data; map[a.id] = img;
    });
    if (!waiting && done) setTimeout(function () { done(map); }, 0);
    return map;
  };

  function shapePath(ctx, o, w, h) {
    var t = o.type;
    ctx.beginPath();
    if (t === 'ellipse') ctx.ellipse(0, 0, Math.abs(w / 2), Math.abs(h / 2), 0, 0, Math.PI * 2);
    else if (t === 'polygon' || t === 'star') {
      var n = Math.max(3, Math.min(24, +o.sides || (t === 'star' ? 5 : 6))), pts = t === 'star' ? n * 2 : n;
      for (var i = 0; i < pts; i++) {
        var a = -Math.PI / 2 + i * Math.PI * 2 / pts, r = t === 'star' && i % 2 ? 0.45 : 1;
        var px = Math.cos(a) * w / 2 * r, py = Math.sin(a) * h / 2 * r;
        if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py);
      }
      ctx.closePath();
    } else {
      var rad = Math.min(+o.radius || 0, Math.abs(w) / 2, Math.abs(h) / 2);
      if (rad > 0 && ctx.roundRect) ctx.roundRect(-w / 2, -h / 2, w, h, rad); else ctx.rect(-w / 2, -h / 2, w, h);
    }
  }
  /* Draws one 2D object, centred on its x, y. `text` is what it says (already filled in). */
  S.draw2D = function (ctx, o, images, text) {
    if (o.visible === false || (o.opacity != null && o.opacity <= 0)) return;
    var w = (+o.w || 0) * (o.sx == null ? 1 : +o.sx), h = (+o.h || 0) * (o.sy == null ? 1 : +o.sy);
    ctx.save();
    ctx.translate(+o.x || 0, +o.y || 0);
    if (o.rot) ctx.rotate((+o.rot) * Math.PI / 180);
    ctx.globalAlpha *= o.opacity == null ? 1 : Math.max(0, Math.min(1, +o.opacity)); if (o.disabled) ctx.globalAlpha *= 0.45;
    if (o.blend && o.blend !== 'normal') ctx.globalCompositeOperation = o.blend === 'add' ? 'lighter' : o.blend;
    if (o.glow > 0) { ctx.shadowColor = o.color || '#fff'; ctx.shadowBlur = +o.glow; }
    var t = o.type;
    if (t === 'sprite') {
      var img = images && images[o.image];
      if (img && img.complete && img.naturalWidth) {
        ctx.save(); if (w < 0 || h < 0) ctx.scale(w < 0 ? -1 : 1, h < 0 ? -1 : 1);
        ctx.drawImage(img, -Math.abs(w) / 2, -Math.abs(h) / 2, Math.abs(w), Math.abs(h)); ctx.restore();
      } else { ctx.fillStyle = 'rgba(128,128,128,.35)'; ctx.fillRect(-w / 2, -h / 2, w, h); ctx.strokeStyle = '#888'; ctx.strokeRect(-w / 2, -h / 2, w, h); }
    } else if (t === 'text') {
      ctx.fillStyle = o.color || '#fff';
      ctx.font = (o.bold ? 'bold ' : '') + Math.max(4, +o.font || 24) + 'px ' + (o.fontFamily || 'system-ui, sans-serif');
      ctx.textAlign = o.align || 'center'; ctx.textBaseline = 'middle';
      var lines = String(text == null ? o.text || '' : text).split('\n'), lh = (+o.font || 24) * 1.2;
      var ax = ctx.textAlign === 'left' ? -w / 2 : ctx.textAlign === 'right' ? w / 2 : 0;
      if (o.stroke > 0) { ctx.lineWidth = +o.stroke; ctx.strokeStyle = o.strokeColor || '#000'; }
      lines.forEach(function (line, i) {
        var y = (i - (lines.length - 1) / 2) * lh;
        if (o.stroke > 0) ctx.strokeText(line, ax, y);
        ctx.fillText(line, ax, y);
      });
    } else if (t === 'button') {
      ctx.fillStyle = o.color || '#4c97ff'; shapePath(ctx, { radius: o.radius == null ? 12 : o.radius }, w, h); ctx.fill();
      ctx.fillStyle = o.textColor || '#fff'; ctx.font = 'bold ' + Math.max(8, +o.font || 22) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(text == null ? o.text || '' : text), 0, 1);
    } else if (t === 'line') {
      ctx.strokeStyle = o.color || '#fff'; ctx.lineWidth = Math.max(1, +o.stroke || 4); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-w / 2, 0); ctx.lineTo(w / 2, 0); ctx.stroke();
    } else if (t === 'particles') {
      if (!o._p) { ctx.strokeStyle = o.color || '#ffd166'; ctx.setLineDash([4, 4]); ctx.strokeRect(-w / 2, -h / 2, w, h); ctx.setLineDash([]); ctx.fillStyle = o.color || '#ffd166'; ctx.beginPath(); ctx.arc(0, 0, 4, 0, 7); ctx.fill(); }
    } else {
      if (o.gradient && o.color2) {
        var g = ctx.createLinearGradient(0, -h / 2, 0, h / 2); g.addColorStop(0, o.color || '#5fd38d'); g.addColorStop(1, o.color2); ctx.fillStyle = g;
      } else ctx.fillStyle = o.color || '#5fd38d';
      shapePath(ctx, o, w, h); ctx.fill();
      if (o.stroke > 0) { ctx.shadowBlur = 0; ctx.lineWidth = +o.stroke; ctx.strokeStyle = o.strokeColor || '#000'; ctx.stroke(); }
    }
    ctx.restore();
  };

  /* three.js: one mesh for one 3D object, and keeping it in step. */
  S.mesh3D = function (THREE, o, images) {
    var g, t = o.type, mat;
    if (t === 'light') {
      var light = new THREE.PointLight(o.color || '#fff', +o.power || 2, +o.range || 20, 1.5);
      light.castShadow = false; var holder = new THREE.Group(); holder.add(light); holder.userData.light = light;
      var bulb = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), new THREE.MeshBasicMaterial({ color: o.color || '#fff' }));
      holder.add(bulb); holder.userData.bulb = bulb; return holder;
    }
    if (t === 'text3d' || t === 'image3d') {
      var canvas = document.createElement('canvas'), tex;
      if (t === 'image3d' && images && images[o.image]) tex = new THREE.Texture(images[o.image]);
      else { canvas.width = 512; canvas.height = 128; tex = new THREE.CanvasTexture(canvas); }
      tex.needsUpdate = true; if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
      var m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide }));
      m.userData.canvas = t === 'text3d' ? canvas : null; m.userData.image = o.image; return m;
    }
    if (t === 'sphere') g = new THREE.SphereGeometry(0.5, 32, 20);
    else if (t === 'cylinder') g = new THREE.CylinderGeometry(0.5, 0.5, 1, 32);
    else if (t === 'cone') g = new THREE.ConeGeometry(0.5, 1, 32);
    else if (t === 'pyramid') g = new THREE.ConeGeometry(0.6, 1, 4);
    else if (t === 'plane') { g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2); }
    else if (t === 'torus') g = new THREE.TorusGeometry(0.4, 0.12, 16, 48);
    else if (t === 'capsule') g = THREE.CapsuleGeometry ? new THREE.CapsuleGeometry(0.3, 0.4, 8, 16) : new THREE.CylinderGeometry(0.3, 0.3, 1, 16);
    else g = new THREE.BoxGeometry(1, 1, 1);
    mat = new THREE.MeshStandardMaterial({ color: o.color || '#5fd38d' });
    var mesh = new THREE.Mesh(g, mat); mesh.castShadow = true; mesh.receiveShadow = true;
    return mesh;
  };
  S.sync3D = function (THREE, mesh, o, text, images) {
    var rad = Math.PI / 180;
    mesh.position.set(+o.x || 0, +o.y || 0, +o.z || 0);
    mesh.rotation.set((+o.rx || 0) * rad, (+o.ry || 0) * rad, (+o.rz || 0) * rad);
    var sx = o.sx == null ? 1 : +o.sx, sy = o.sy == null ? 1 : +o.sy, sz = o.sz == null ? 1 : +o.sz;
    mesh.visible = o.visible !== false;
    if (o.type === 'light') {
      var L = mesh.userData.light, lc = o.color || '#fff'; L.intensity = +o.power || 2; L.distance = +o.range || 20;
      if (mesh.userData._lc !== lc) { mesh.userData._lc = lc; L.color.set(lc); mesh.userData.bulb.material.color.set(lc); }
      mesh.userData.bulb.visible = !!o._editor; return;
    }
    mesh.scale.set((+o.w || 1) * sx, (+o.h || 1) * sy, o.type === 'text3d' || o.type === 'image3d' ? 1 : (+o.d || 1) * sz);
    if (o.type === 'plane') mesh.scale.set((+o.w || 1) * sx, 1, (+o.d || +o.h || 1) * sz);
    var mat = mesh.material, op = o.opacity == null ? 1 : +o.opacity;
    mat.transparent = op < 1 || o.type === 'text3d' || o.type === 'image3d'; mat.opacity = op;
    if (o.type === 'text3d') {
      var c = mesh.userData.canvas, say = String(text == null ? o.text || '' : text);
      if (c && mesh.userData.said !== say + o.color) {
        var x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
        x.fillStyle = o.color || '#fff'; x.font = 'bold 72px system-ui, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
        x.fillText(say, 256, 64); mat.map.needsUpdate = true; mesh.userData.said = say + o.color;
      }
      return;
    }
    if (o.type === 'image3d') {
      if (mesh.userData.image !== o.image && images && images[o.image]) { mat.map.image = images[o.image]; mat.map.needsUpdate = true; mesh.userData.image = o.image; mat.map.userData.loaded = false; }
      var im = mat.map.image;   // a picture that was still loading when the mesh was made needs uploading again
      if (!mat.map.userData.loaded && im && im.complete && im.naturalWidth) { mat.map.userData.loaded = true; mat.map.needsUpdate = true; }
      return;
    }
    var cc = o.color || '#5fd38d', ce = o.emissive || '#000000', ud = mesh.userData;
    if (ud._c !== cc) { ud._c = cc; mat.color.set(cc); }
    if (ud._e !== ce) { ud._e = ce; mat.emissive.set(ce); }
    mat.metalness = o.metal == null ? 0.1 : +o.metal; mat.roughness = o.rough == null ? 0.6 : +o.rough;
    mat.wireframe = !!o.wire; mat.flatShading = !!o.flat;
    if (mat._flat !== !!o.flat) { mat._flat = !!o.flat; mat.needsUpdate = true; }
    mesh.castShadow = o.shadow !== false;
  };

  // ================================================================ sound
  var audio = null, master = null, volume = 0.8, sounds = {}, playing = [];
  function ac() {
    if (!audio) { var A = root.AudioContext || root.webkitAudioContext; if (!A) return null; audio = new A(); master = audio.createGain(); master.gain.value = volume; master.connect(audio.destination); }
    if (audio.state === 'suspended') audio.resume();
    return audio;
  }
  function keep(n) { playing.push(n); n.onended = function () { var i = playing.indexOf(n); if (i >= 0) playing.splice(i, 1); }; }
  S.beep = function (freq, secs, wave, slide) {
    var a = ac(); if (!a) return;
    var o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
    o.type = wave || 'square'; o.frequency.setValueAtTime(Math.max(20, +freq || 440), t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, slide), t + Math.max(0.02, secs));
    g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + Math.max(0.02, secs));
    o.connect(g); g.connect(master); o.start(t); o.stop(t + Math.max(0, secs) + 0.05); keep(o);
  };
  S.noteFreq = function (n) {
    var m = /^([A-Ga-g])(#|b)?(\d)?$/.exec(String(n).trim()); if (!m) return +n || 440;
    var semi = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }[m[1].toUpperCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
    return 440 * Math.pow(2, (semi + ((m[3] == null ? 4 : +m[3]) - 4) * 12) / 12);
  };
  S.sfx = function (kind) {
    var a = ac(); if (!a) return;
    if (kind === 'coin') { S.beep(988, 0.08, 'square'); setTimeout(function () { S.beep(1319, 0.25, 'square'); }, 70); }
    else if (kind === 'jump') S.beep(300, 0.25, 'square', 700);
    else if (kind === 'hit') S.beep(200, 0.2, 'sawtooth', 60);
    else if (kind === 'laser') S.beep(1500, 0.18, 'sawtooth', 200);
    else if (kind === 'power') { [523, 659, 784, 1047].forEach(function (f, i) { setTimeout(function () { S.beep(f, 0.12, 'triangle'); }, i * 70); }); }
    else if (kind === 'click') S.beep(1200, 0.03, 'square');
    else if (kind === 'explode') {
      var len = a.sampleRate * 0.5, buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
      var s = a.createBufferSource(), g = a.createGain(); g.gain.value = 0.5; s.buffer = buf; s.connect(g); g.connect(master); s.start(); keep(s);
    }
  };
  S.playSound = function (game, id) {
    var a = ac(); if (!a) return;
    var asset = (game.assets || []).filter(function (x) { return x.id === id; })[0]; if (!asset) return;
    function go(buf) { var s = a.createBufferSource(); s.buffer = buf; s.connect(master); s.start(); keep(s); }
    if (sounds[id]) return go(sounds[id]);
    try {
      var bin = atob(asset.data.split(',')[1]), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var pr = a.decodeAudioData(bytes.buffer, function (buf) { sounds[id] = buf; go(buf); }, function () {}); if (pr && pr.catch) pr.catch(function () {});
    } catch (e) { /* not a sound */ }
  };
  S.stopSounds = function () { playing.forEach(function (p) { try { p.stop(); } catch (e) {} }); playing = []; if (root.speechSynthesis) root.speechSynthesis.cancel(); };
  S.setVolume = function (v) { volume = Math.max(0, Math.min(1, v)); if (master) master.gain.value = volume; };

  // ================================================================ the game
  var memory = {};
  function remember(k, v) { try { if (v === undefined) { var x = root.localStorage.getItem('studio.' + k); return x == null ? memory[k] : JSON.parse(x); } root.localStorage.setItem('studio.' + k, JSON.stringify(v)); } catch (e) { if (v === undefined) return memory[k]; } memory[k] = v; return v; }
  function copy(x) { return JSON.parse(JSON.stringify(x)); }
  function num(v) { v = +v; return isFinite(v) ? v : 0; }
  function tags(o) { return ' ' + (o.tags || '') + ' '; }

  /* new S.Game(canvas, game, {scene, onLog(text, kind), onEnd()}) - then .start() */
  function Game(canvas, game, opts) {
    this.canvas = canvas; this.game = game; this.opts = opts || {};
    this.three = game.mode === '3d' && root.THREE;
    this.globals = copy(game.globals || {});
    this.keys = {}; this.pressed = {}; this.released = {};
    this.mouse = { x: 0, y: 0, sx: 0, sy: 0, down: false, clicked: false };
    this.images = S.loadImages(game);
    this.scale = 1; this.timeScale = 1; this.running = false; this.errors = {}; this.dt = 0; this.sidN = 0; this.rtime = 0; this.orderV = 0; this.tapN = 0; this.swipeN = 0; this.bTick = 0;
    this.overlay = null;
  }
  S.Game = Game;
  var G = Game.prototype;

  G.log = function (text, kind) { if (this.opts.onLog) this.opts.onLog(String(text), kind || 'log'); else if (root.console) console.log(text); };
  G.err = function (b, e) {
    var key = (b && b.op) + ':' + e.message; if (this.errors[key]) return; this.errors[key] = 1;
    this.log((b ? String((S.OPS[b.op] || S.EVENTS[b.op] || { label: b.op }).label).replace(/\{\w+\}/g, '…') + ': ' : '') + e.message, 'error');
  };
  G.scene = function () { return this.sc; };

  // ---------------------------------------------------------------- loading a scene
  G.load = function (sceneId) {
    var game = this.game, sc = game.scenes.filter(function (s) { return s.id === sceneId; })[0] || game.scenes[0];
    var self = this;
    if (this.world) this.disposeWorld();
    this.timeScale = 1; this.dragging = null; this.pressed = {}; this.released = {}; this.particles = [];
    this.sc = sc; this.sceneVars = copy(sc.vars || {}); this.time = 0; this.frame = 0;
    this.objs = []; this.byId = {}; this.threads = []; this.touchingNow = {}; this.timers = {}; this.particles = [];
    this.clips = []; this.condWas = {}; this.ended = null; this.flashT = 0; this.shakeT = 0; this.nextScene = null;
    this.tm = {}; this.later = []; this.waiters = []; this.msgs = []; this.title = null; this.dialog = null; this.music = null; this.weather = null; this.evState = {}; this.onceSet = {};
    this.cool = {}; this.msgAt = {}; this.apis = new Map(); this.wraps = null; this.tint = null; this.bars = 0; this.vig = 0; this.filters = {}; this.lastClickAt = {}; this.orderV++;
    if (this.fadeIn) { this.fadeIn = false; this.fadeRun = { t0: this.rtime }; this.fade = { c: '#000000', a: 1 }; } else { this.fade = null; this.fadeRun = null; }
    if (this.pendingVars) { this.sceneVars = copy(this.pendingVars); this.pendingVars = null; }
    this.bg = sc.bg || '#1d2333'; this.sky = sc.sky || '#87b5e8';
    this.gravity = num(sc.gravity != null ? sc.gravity : this.three ? 20 : 1400);
    var cam = sc.camera || {};
    this.cam = { x: num(cam.x != null ? cam.x : game.width / 2), y: num(cam.y != null ? cam.y : game.height / 2), zoom: num(cam.zoom || 1) || 1,
      follow: cam.follow || '', smooth: 0.12, mode: cam.mode || 'third person', z: num(cam.z), rot: 0, axis: '', ox: 0, oy: 0, bounds: null, dist: null, height: null, ang: 0 };
    var layers = sc.layers || [];
    this.layerOf = {}; layers.forEach(function (l, i) { self.layerOf[l.id] = { i: i, l: l }; });
    (sc.objects || []).forEach(function (o) { self.add(o, false); });
    this.stage = { name: 'stage', id: 'stage', vars: this.sceneVars, alive: true, x: 0, y: 0, z: 0, stage: true, scripts: sc.scripts || [] };
    this.fixIds(this.stage.scripts); this.stage._ev = S.evFlags(this.stage.scripts);
    if (this.three) this.build3D();
    else if (this.cam.follow && this.byId[this.cam.follow]) { this.cam.x = this.byId[this.cam.follow].x; this.cam.y = this.byId[this.cam.follow].y; }
    // scripts that start the scene
    this.each(function (inst) { self.fire(inst, 'start'); });
    this.fire(this.stage, 'start');
    (game.clips || []).forEach(function (c) { if (c.auto && (!c.scene || c.scene === sc.id)) self.playClip(c, c.loop ? 'loop' : 'once'); });
  };
  /* Scripts made by hand may lack ids; timers and 'touching' bookkeeping are keyed by them. */
  G.fixIds = function (list) { for (var i = 0; i < list.length; i++) if (list[i] && !list[i].id) list[i].id = 'auto' + (++this.sidN); };
  G.add = function (o, clone, from, origin) {
    var keepScripts = o.scripts, inst; o.scripts = undefined;
    try { inst = copy(o); } finally { o.scripts = keepScripts; }
    inst._src = origin || o; inst.vars = copy(o.vars || {}); inst.vx = 0; inst.vy = 0; inst.vz = 0; inst.alive = true; inst.clone = !!clone;
    inst.scripts = keepScripts || []; inst.homeId = o.id; this.fixIds(inst.scripts);
    inst.x = num(inst.x); inst.y = num(inst.y); inst.z = num(inst.z);
    if (clone) inst.id = o.id + '~' + (this.cloneN = (this.cloneN || 0) + 1);
    inst._ev = S.evFlags(inst.scripts); inst._hx = inst.x; inst._hy = inst.y; inst._hz = inst.z; this.orderV++;
    if (inst.type === 'particles') inst._p = [];
    if (from) { var i = this.objs.indexOf(from); this.objs.splice(i + 1, 0, inst); } else this.objs.push(inst);
    this.byId[inst.id] = inst;
    if (this.three && this.world) this.addMesh(inst);
    return inst;
  };
  G.each = function (fn) { var list = this.objs.slice(); for (var i = 0; i < list.length; i++) if (list[i].alive) fn(list[i]); };
  G.find = function (name, me) {
    if (name == null) return null; name = String(name);
    if (name === 'me' || name === '') return me && !me.stage ? me : null;
    if (name === 'mouse') return { x: this.mouse.x, y: this.mouse.y, z: 0, w: 1, h: 1, alive: true, mouse: true };
    var all = this.objs, i;
    if (name[0] === '#') { var tag = ' ' + name.slice(1) + ' '; for (i = 0; i < all.length; i++) if (all[i].alive && tags(all[i]).indexOf(tag) >= 0 && all[i] !== me) return all[i]; return null; }
    for (i = 0; i < all.length; i++) if (all[i].alive && !all[i].clone && all[i].name === name) return all[i];
    for (i = 0; i < all.length; i++) if (all[i].alive && all[i].name === name) return all[i];
    return null;
  };
  G.findAll = function (name, me) {
    name = String(name || '');
    if (name[0] === '#') { var tag = ' ' + name.slice(1) + ' '; return this.objs.filter(function (o) { return o.alive && o !== me && tags(o).indexOf(tag) >= 0; }); }
    if (name === 'me') return me ? [me] : [];
    return this.objs.filter(function (o) { return o.alive && o.name === name && o !== me; });
  };

  // ---------------------------------------------------------------- scripts
  G.fire = function (inst, type, test) {
    var list = inst.scripts; if (!list || !list.length) return;
    for (var i = 0; i < list.length; i++) {
      var s = list[i]; if (s.off || !s.on || s.on.type !== type) continue;
      if (test && !test(s.on.a || {}, s)) continue;
      this.startThread(inst, s);
    }
  };
  G.startThread = function (inst, s, restart) {
    for (var i = 0; i < this.threads.length; i++) {
      var th = this.threads[i];
      if (th.me === inst && th.s === s) { if (!restart) return th; th.done = true; this.threads.splice(i, 1); break; }
    }
    var t = { me: inst, s: s, gen: this.run(inst, s.do || []) };
    this.threads.push(t); return t;
  };
  G.broadcast = function (msg) {
    var self = this; msg = String(msg); this.msgAt[msg] = ++this.bTick;
    this.each(function (inst) { self.fire(inst, 'message', function (a) { return String(a.msg) === msg; }); });
    this.fire(this.stage, 'message', function (a) { return String(a.msg) === msg; });
  };
  G.run = function* (me, list) {
    for (var i = 0; i < list.length; i++) {
      var b = list[i]; if (!b || b.off) continue;
      var r = yield* this.exec(me, b);
      if (r) return r;
      if (!me.alive || this.ended) return 'stop';
    }
  };
  G.arg = function (me, b, name) {
    var spec = (S.OPS[b.op] || S.EVENTS[b.op] || {}).args || {}, kind = (spec[name] || ['num'])[0];
    var src = b.a && b.a[name] != null ? b.a[name] : (spec[name] || [, ''])[1];
    if (kind === 'num' || kind === 'cond') { try { return S.compile(src)(this.R, me); } catch (e) { this.err(b, e); return 0; } }
    if (kind === 'str') { try { return S.compileText(src)(this.R, me); } catch (e) { this.err(b, e); return ''; } }
    return src;
  };
  G.exec = function* (me, b) {
    var self = this, A = function (n) { return self.arg(me, b, n); }, i, until, n;
    var target = me.stage ? null : me;
    switch (b.op) {
      case 'wait_random': { var lo = num(A('a')), hi = num(A('b')); until = this.time + lo + Math.random() * Math.max(0, hi - lo); do { yield; } while (this.time < until); return; }
      case 'melody': {
        var notes = String(A('notes')).split(/[\s,]+/).filter(Boolean).slice(0, 64), each = Math.max(0.03, num(A('secs')));
        for (var ni = 0; ni < notes.length; ni++) { if (notes[ni] !== '-') S.beep(S.noteFreq(notes[ni]), each * 0.9, 'triangle'); until = this.time + each; do { yield; } while (this.time < until); }
        return;
      }
      case 'stop_all': this.threads = this.threads.filter(function (t) { return t.me === me; }); return 'stop';
      case 'wait': until = this.time + num(A('secs')); do { yield; } while (this.time < until); return;
      case 'wait_until': while (!A('cond')) yield; return;
      case 'repeat': n = Math.floor(num(A('n'))); for (i = 0; i < n; i++) { var r1 = yield* this.run(me, b.in || []); if (r1) return r1; yield; } return;
      case 'repeat_fast': n = Math.min(100000, Math.floor(num(A('n')))); for (i = 0; i < n; i++) { if (++this.fastOps > 300000) throw new Error('too many repeats at once in one frame'); var r2 = yield* this.run(me, b.in || []); if (r2) return r2; } return;
      case 'forever': for (;;) { var r3 = yield* this.run(me, b.in || []); if (r3) return r3; yield; }
      case 'if_': if (A('cond')) return yield* this.run(me, b.in || []); return;
      case 'ifelse': return yield* this.run(me, A('cond') ? b.in || [] : b.else || []);
      case 'while_': while (A('cond')) { var r4 = yield* this.run(me, b.in || []); if (r4) return r4; yield; } return;
      case 'until': while (!A('cond')) { var r5 = yield* this.run(me, b.in || []); if (r5) return r5; yield; } return;
      case 'stop': return 'stop';
      case 'glide': {
        if (!target) return;
        var sx = target.x, sy = target.y, tx = num(A('x')), ty = num(A('y')), secs = Math.max(0.001, num(A('secs'))), ease = S.EASE[(b.a && b.a.ease) || 'inout'] || S.EASE.inout, t0 = this.time;
        while (this.time - t0 < secs) { var u = ease((this.time - t0) / secs); target.x = sx + (tx - sx) * u; target.y = sy + (ty - sy) * u; yield; }
        target.x = tx; target.y = ty; return;
      }
      case 'tween': {
        if (!target) return;
        var ta = b.a || {}, prop = ta.prop || 'opacity', kind = S.PROPS[prop] || 'num', from = target[prop];
        if (!Object.prototype.hasOwnProperty.call(S.PROPS, prop) && !/^v[xyz]$/.test(prop)) throw new Error('cannot tween "' + prop + '"');
        var to = kind === 'color' ? String(ta.v || '#ffffff') : kind === 'bool' ? !!num(A('v')) : kind === 'num' ? num(A('v')) : String(ta.v == null ? '' : ta.v);
        var dur = Math.max(0.001, num(A('secs'))), ez = S.EASE[ta.ease] || S.EASE.out, s0 = this.time;
        if (kind !== 'num' && kind !== 'color') { while (this.time - s0 < dur) yield; target[prop] = to; return; }
        if (from == null || (kind === 'num' && !isFinite(+from))) from = kind === 'color' ? '#ffffff' : prop === 'opacity' || prop[0] === 's' ? 1 : 0;
        while (this.time - s0 < dur) { var w = ez((this.time - s0) / dur); target[prop] = kind === 'color' ? S.mixColor(from, to, w) : +from + (to - from) * w; yield; }
        target[prop] = to; return;
      }
      case 'fade': {
        if (!target) return;
        var out = (b.a && b.a.dir) !== 'in', d = Math.max(0.001, num(A('secs'))), f0 = this.time; if (!out) { target.visible = true; target.opacity = 0; }
        while (this.time - f0 < d) { var p = (this.time - f0) / d; target.opacity = out ? 1 - p : p; yield; }
        target.opacity = out ? 0 : 1; return;
      }
      case 'blink': {
        if (!target) return; var b0 = this.time, bl = num(A('secs'));
        while (this.time - b0 < bl) { target.visible = Math.floor((this.time - b0) * 10) % 2 === 1; yield; }
        target.visible = true; return;
      }
      default:
        if (S.GEN[b.op]) {
          try { return yield* S.GEN[b.op].call(this, me, target, A, this.argsOf(b), b); } catch (e) { this.err(b, e); return; }
        }
        try { this.act(me, target, b, A); } catch (e) { this.err(b, e); }
    }
  };
  G.act = function (me, o, b, A) {
    var a = {}, spec = (S.OPS[b.op] || {}).args || {}, self = this, three = this.three, k0;
    for (k0 in spec) a[k0] = spec[k0][1];            // a block saved without an input still has its default
    for (k0 in (b.a || {})) if (b.a[k0] != null) a[k0] = b.a[k0];
    var need = function () { if (!o) throw new Error('only an object can do this, not the scene'); return o; };
    switch (b.op) {
      case 'move': need(); o.x = num(o.x) + num(A('dx')); o.y = num(o.y) + num(A('dy')); break;
      case 'goto': need(); o.x = num(A('x')); o.y = num(A('y')); break;
      case 'goto_obj': { need(); var t = this.find(a.obj, me); if (t) { o.x = t.x; o.y = t.y; if (three && !t.mouse) o.z = t.z; } break; }
      case 'setx': need().x = num(A('v')); break;
      case 'sety': need().y = num(A('v')); break;
      case 'changex': need(); o.x = num(o.x) + num(A('v')); break;
      case 'changey': need(); o.y = num(o.y) + num(A('v')); break;
      case 'turn': need(); if (three) o.ry = num(o.ry) + num(A('deg')); else o.rot = num(o.rot) + num(A('deg')); break;
      case 'set_rot': need(); if (three) o.ry = num(A('deg')); else o.rot = num(A('deg')); break;
      case 'point_to': { need(); var p = this.find(a.obj, me); if (p) { if (three) o.ry = Math.atan2(p.x - o.x, p.z - o.z) * 180 / Math.PI; else o.rot = Math.atan2(p.y - o.y, p.x - o.x) * 180 / Math.PI; } break; }
      case 'forward': { need(); var r = num(o.rot) * Math.PI / 180, st = num(A('steps')); o.x += Math.cos(r) * st; o.y += Math.sin(r) * st; break; }
      case 'move_towards': {
        need(); var q = this.find(a.obj, me); if (!q) break;
        var dx = q.x - o.x, dy = (three ? q.z - o.z : q.y - o.y), dd = Math.hypot(dx, dy), sp = num(A('speed')) * this.dt;
        if (dd > 0.0001) { var k = Math.min(1, sp / dd); o.x += dx * k; if (three) o.z += dy * k; else o.y += dy * k; }
        break;
      }
      case 'set_vel': need(); o.vx = num(A('vx')); o.vy = num(A('vy')); break;
      case 'change_vel': need(); o.vx = num(o.vx) + num(A('vx')); o.vy = num(o.vy) + num(A('vy')); break;
      case 'bounce_edge': { need(); var R = this.rect(o); if (R.l < 0 || R.r > this.game.width) { o.vx = -o.vx; if (o.body === 'bullet') o.rot = 180 - num(o.rot); o.x = Math.max(o.x - R.l, Math.min(o.x, o.x - (R.r - this.game.width))); } if (R.t < 0 || R.b > this.game.height) { o.vy = -o.vy; if (o.body === 'bullet') o.rot = -num(o.rot); o.y = Math.max(o.y - R.t, Math.min(o.y, o.y - (R.b - this.game.height))); } break; }
      case 'wrap_edge': need(); o.wrap = true; break;
      case 'stay_in': need(); o.stayIn = true; break;
      case 'follow_mouse': { need(); var am = Math.max(0, Math.min(1, num(A('amount')))); o.x += (this.mouse.x - o.x) * am; o.y += (this.mouse.y - o.y) * am; break; }
      case 'flip': need(); if (a.axis === 'vertically') o.sy = -num(o.sy == null ? 1 : o.sy); else o.sx = -num(o.sx == null ? 1 : o.sx); break;
      case 'show': need().visible = true; break;
      case 'hide': need().visible = false; break;
      case 'set_color': need().color = String(a.c || '#ffffff'); break;
      case 'set_glow': need().emissive = String(a.c || '#000000'); break;
      case 'set_opacity': need().opacity = Math.max(0, Math.min(1, num(A('v')) / 100)); break;
      case 'change_opacity': need(); o.opacity = Math.max(0, Math.min(1, num(o.opacity == null ? 1 : o.opacity) + num(A('v')) / 100)); break;
      case 'set_text': need().text = String(A('t')); o._live = false; break;
      case 'say': need(); o.say = { text: String(A('t')), until: this.time + num(A('secs')) }; break;
      case 'set_image': need().image = a.img; break;
      case 'set_scale': { need(); var s = num(A('v')) / 100; o.sx = (o.sx < 0 ? -1 : 1) * s; o.sy = (o.sy < 0 ? -1 : 1) * s; o.sz = s; break; }
      case 'change_scale': { need(); var c = num(A('v')) / 100; o.sx = num(o.sx == null ? 1 : o.sx) + (o.sx < 0 ? -c : c); o.sy = num(o.sy == null ? 1 : o.sy) + (o.sy < 0 ? -c : c); o.sz = num(o.sz == null ? 1 : o.sz) + c; break; }
      case 'front': need(); this.objs.splice(this.objs.indexOf(o), 1); this.objs.push(o); this.orderV++; break;
      case 'back': need(); this.objs.splice(this.objs.indexOf(o), 1); this.objs.unshift(o); this.orderV++; break;
      case 'burst': this.burst(o || { x: this.mouse.x, y: this.mouse.y, z: 0 }, Math.min(400, num(A('n'))), String(a.c || '#ffd166')); break;
      case 'beep': S.beep(num(A('freq')), num(A('secs')), a.wave); break;
      case 'note': S.beep(S.noteFreq(A('note')), num(A('secs')), 'triangle'); break;
      case 'sfx': S.sfx(a.kind || 'coin'); break;
      case 'play_sound': S.playSound(this.game, a.snd); break;
      case 'stop_sounds': S.stopSounds(); break;
      case 'volume': S.setVolume(num(A('v')) / 100); break;
      case 'speak': if (root.speechSynthesis && root.SpeechSynthesisUtterance) root.speechSynthesis.speak(new root.SpeechSynthesisUtterance(String(A('t')))); break;
      case 'broadcast': this.broadcast(a.msg); break;
      case 'clone': case 'spawn': {
        var src = this.find(a.obj || 'me', me); if (!src || src.mouse) throw new Error('there is nothing called ' + a.obj + ' to copy');
        if (this.objs.filter(function (q) { return q.alive; }).length > 1500) throw new Error('that is too many clones (1500)');
        var base = src._src || src, now = {};
        ['x', 'y', 'z', 'rot', 'rx', 'ry', 'rz', 'color', 'sx', 'sy', 'sz', 'w', 'h', 'd', 'visible', 'opacity', 'text', 'image', 'body', 'speed', 'emissive'].forEach(function (k) { if (src[k] !== undefined) now[k] = src[k]; });
        var copyOf = this.add(Object.assign({}, base, now), true, src, base);
        copyOf.vars = copy(src.vars); copyOf.vx = src.vx; copyOf.vy = src.vy; copyOf.vz = src.vz; copyOf.name = src.name;
        if (b.op === 'spawn') { copyOf.x = num(A('x')); copyOf.y = num(A('y')); }
        this.fire(copyOf, 'clone');
        break;
      }
      case 'destroy': if (o) this.kill(o); break;
      case 'comment': break;
      case 'set_var': this.setVar(me, a.name, A('v'), false); break;
      case 'change_var': this.setVar(me, a.name, num(this.getVar(me, a.name)) + num(A('v')), false); break;
      case 'set_my': need(); o.vars[String(a.name)] = A('v'); break;
      case 'change_my': need(); o.vars[a.name] = num(o.vars[a.name]) + num(A('v')); break;
      case 'save_value': remember(this.game.name + '.' + a.name, this.getVar(me, a.name)); break;
      case 'log': this.log(A('t')); break;
      case 'jump': need(); if (three) o.vy = num(A('v')) / 60; else o.vy = -num(A('v')); o.onGround = false; break;
      case 'push': need(); o.vx += three ? num(A('fx')) / 60 : num(A('fx')); o.vy += three ? -num(A('fy')) / 60 : num(A('fy')); break;
      case 'set_gravity': this.gravity = num(A('v')); break;
      case 'set_body': need().body = a.b; break;
      case 'set_speed': need().speed = num(A('v')); break;
      case 'cam_follow': this.cam.axis = ''; this.cam.follow = a.obj === 'me' && o ? o.id : (this.find(a.obj, me) || {}).id || ''; this.cam.smooth = Math.max(0.01, Math.min(1, num(A('amount')))); break;
      case 'cam_goto': this.cam.follow = ''; this.cam.x = num(A('x')); this.cam.y = num(A('y')); break;
      case 'cam_zoom': this.cam.zoom = Math.max(0.05, num(A('v')) / 100); break;
      case 'shake': this.shakeT = num(A('secs')); this.shakeP = num(A('power')); break;
      case 'flash': this.flashT = this.flashD = Math.max(0.01, num(A('secs'))); this.flashC = String(a.c || '#ffffff'); break;
      case 'play_clip': { var clip = this.clip(a.clip); if (clip) this.playClip(clip, a.mode); else throw new Error('there is no animation called ' + a.clip); break; }
      case 'stop_clip': this.clips = this.clips.filter(function (c) { return c.clip.name !== a.clip && c.clip.id !== a.clip; }); break;
      case 'clip_speed': { var sp2 = num(A('v')) / 100; this.clips.forEach(function (c) { if (c.clip.name === a.clip || c.clip.id === a.clip) c.speed = sp2; }); break; }
      case 'go_scene': if (!a.scene) throw new Error('pick a scene'); if (!this.game.scenes.some(function (q) { return q.id === a.scene; })) throw new Error('that scene does not exist any more'); this.nextScene = a.scene; break;
      case 'restart': this.nextScene = this.sc.id; break;
      case 'end_game': if (this.ended) break; this.ended = String(A('t')); this.log('the game ended: ' + this.ended); if (this.opts.onEnd) this.opts.onEnd(this.ended); break;
      case 'set_bg': this.bg = String(a.c || '#203040'); break;
      case 'set_sky': this.sky = String(a.c || '#87b5e8'); if (this.world) { this.world.background.set(this.sky); if (this.world.fog) this.world.fog.color.set(this.sky); } break;
      case 'pause': this.timeScale = Math.max(0, num(A('v')) / 100); break;
      case 'move3': need(); o.x = num(o.x) + num(A('dx')); o.y = num(o.y) + num(A('dy')); o.z = num(o.z) + num(A('dz')); break;
      case 'goto3': need(); o.x = num(A('x')); o.y = num(A('y')); o.z = num(A('z')); break;
      case 'rotate3': need(); var ax = 'r' + (a.axis === 'x' || a.axis === 'z' ? a.axis : 'y'); o[ax] = num(o[ax]) + num(A('deg')); break;
      case 'look_at': { need(); var la = this.find(a.obj, me); if (la) o.ry = Math.atan2(la.x - o.x, la.z - o.z) * 180 / Math.PI; break; }
      case 'forward3': { need(); var ry = num(o.ry) * Math.PI / 180, f = num(A('steps')); o.x += Math.sin(ry) * f; o.z += Math.cos(ry) * f; break; }
      case 'cam_mode': this.cam.mode = a.mode || 'third person'; break;
      case 'random_pos': need(); o.x = Math.random() * this.game.width; o.y = Math.random() * this.game.height; break;
      case 'stop_moving': need(); o.vx = 0; o.vy = 0; o.vz = 0; break;
      case 'orbit': { need(); var c = this.find(a.obj, me); if (!c) break; o._ang = num(o._ang) + num(A('speed')) * Math.PI / 180 * (this.dt || 0.016); var rr = num(A('r')); o.x = c.x + Math.cos(o._ang) * rr; if (three) o.z = num(c.z) + Math.sin(o._ang) * rr; else o.y = c.y + Math.sin(o._ang) * rr; break; }
      case 'set_size': need(); o.w = Math.max(0, num(A('w'))); o.h = Math.max(0, num(A('h'))); break;
      case 'toggle': need(); o.visible = o.visible === false; break;
      case 'set_font': need().font = Math.max(4, num(A('v'))); break;
      case 'set_glow2d': need().glow = Math.max(0, num(A('v'))); break;
      case 'vibrate': try { if (root.navigator && navigator.vibrate) navigator.vibrate(Math.min(2000, num(A('ms')))); } catch (e) {} break;
      case 'random_var': { var r1 = Math.ceil(num(A('a'))), r2 = Math.floor(num(A('b'))); if (r2 < r1) { var t0 = r1; r1 = r2; r2 = t0; } this.setVar(me, a.name, r1 + Math.floor(Math.random() * (r2 - r1 + 1))); break; }
      case 'clamp_var': this.setVar(me, a.name, Math.max(num(A('lo')), Math.min(num(A('hi')), num(this.getVar(me, a.name))))); break;
      case 'freeze': need(); o.vx = 0; o.vy = 0; o.vz = 0; o.body = 'none'; break;
      case 'set_bounce': need().bounce = Math.max(0, num(A('v')) / 100); break;
      case 'cam_reset': { var cc = this.sc.camera || {}; this.cam.follow = ''; this.cam.zoom = num(cc.zoom || 1) || 1; this.cam.x = num(cc.x != null ? cc.x : this.game.width / 2); this.cam.y = num(cc.y != null ? cc.y : this.game.height / 2); break; }
      case 'new_game': this.globals = copy(this.game.globals || {}); this.nextScene = (this.game.settings && this.game.settings.startScene) || this.game.scenes[0].id; break;
      default: { var impl = S.IMPL[b.op]; if (!impl) throw new Error('this block is not known to this player - update PyCmd'); impl.call(this, me, o, A, a, b, need); }
    }
  };
  G.kill = function (o) {
    var self = this; if (!o.alive) return;
    o.alive = false; this.deadN = (this.deadN || 0) + 1; delete this.byId[o.id]; this.orderV++; if (this.apis) this.apis.delete(o);
    if (o.mesh) { if (this.world) this.world.remove(o.mesh); this.disposeMesh(o.mesh); o.mesh = null; }
    (o.scripts || []).forEach(function (s) { var key = o.id + s.id; delete self.timers[key]; delete self.condWas[key]; delete self.touchingNow[key]; });
    this.threads = this.threads.filter(function (t) { if (t.me === o) t.done = true; return t.me !== o; });
    if (this.cam.follow === o.id) { var next = this.find(o.name); self.cam.follow = next ? next.id : ''; }
  };
  G.getVar = function (me, name) {
    if (me && me.vars && Object.prototype.hasOwnProperty.call(me.vars, name)) return me.vars[name];
    if (Object.prototype.hasOwnProperty.call(this.sceneVars, name)) return this.sceneVars[name];
    if (Object.prototype.hasOwnProperty.call(this.globals, name)) return this.globals[name];
    var saved = remember(this.game.name + '.' + name); return saved === undefined ? 0 : saved;
  };
  G.setVar = function (me, name, value) {
    name = String(name || 'score');
    if (me && me.vars && Object.prototype.hasOwnProperty.call(me.vars, name)) me.vars[name] = value;
    else if (Object.prototype.hasOwnProperty.call(this.sceneVars, name)) this.sceneVars[name] = value;
    else this.globals[name] = value;
  };
  G.clip = function (name) { return (this.game.clips || []).filter(function (c) { return c.name === name || c.id === name; })[0]; };
  G.playClip = function (clip, mode) {
    this.clips = this.clips.filter(function (c) { return c.clip !== clip; });
    this.clips.push({ clip: clip, t: 0, loop: mode === 'loop', speed: num(clip.speed || 1) || 1 });
  };

  // ---------------------------------------------------------------- the R the expressions see
  G.makeR = function () {
    var g = this;
    var f = {
      random: function (me, a, b) { a = num(a); b = b == null ? 1 : num(b); return a + Math.random() * (b - a); },
      randint: function (me, a, b) { a = Math.ceil(num(a)); b = Math.floor(num(b)); if (b < a) { var t = a; a = b; b = t; } return a + Math.floor(Math.random() * (b - a + 1)); },
      chance: function (me, p) { return Math.random() * 100 < num(p); },
      choose: function (me) { var xs = [].slice.call(arguments, 1); return xs[Math.floor(Math.random() * xs.length)]; },
      abs: function (me, n) { return Math.abs(num(n)); }, min: function (me) { return Math.min.apply(null, [].slice.call(arguments, 1).map(num)); },
      max: function (me) { return Math.max.apply(null, [].slice.call(arguments, 1).map(num)); },
      round: function (me, n, p) { var m = Math.pow(10, num(p)); return Math.round(num(n) * m) / m; },
      floor: function (me, n) { return Math.floor(num(n)); }, ceil: function (me, n) { return Math.ceil(num(n)); },
      sqrt: function (me, n) { return Math.sqrt(num(n)); }, pow: function (me, a, b) { return Math.pow(num(a), num(b)); },
      sin: function (me, d) { return Math.sin(num(d) * Math.PI / 180); }, cos: function (me, d) { return Math.cos(num(d) * Math.PI / 180); },
      tan: function (me, d) { return Math.tan(num(d) * Math.PI / 180); }, atan2: function (me, y, x) { return Math.atan2(num(y), num(x)) * 180 / Math.PI; },
      clamp: function (me, n, lo, hi) { return Math.max(num(lo), Math.min(num(hi), num(n))); },
      lerp: function (me, a, b, t) { return num(a) + (num(b) - num(a)) * num(t); }, sign: function (me, n) { return Math.sign(num(n)); },
      mod: function (me, a, b) { b = num(b); return b ? ((num(a) % b) + b) % b : 0; },
      dist: function (me, a, b, c, d) { return Math.hypot(num(c) - num(a), num(d) - num(b)); },
      key: function (me, k) { return g.isKey(k); }, mouseDown: function () { return g.mouse.down; },
      touching: function (me, what) { return g.touching(me, what); },
      distance: function (me, name) { var o = g.find(name, me); return o && me ? Math.hypot(o.x - me.x, o.y - me.y, g.three ? num(o.z) - num(me.z) : 0) : 0; },
      angleTo: function (me, name) { var o = g.find(name, me); return o && me ? Math.atan2(o.y - me.y, o.x - me.x) * 180 / Math.PI : 0; },
      xOf: function (me, n) { var o = g.find(n, me); return o ? o.x : 0; }, yOf: function (me, n) { var o = g.find(n, me); return o ? o.y : 0; },
      zOf: function (me, n) { var o = g.find(n, me); return o ? num(o.z) : 0; },
      varOf: function (me, n, v) { var o = g.find(n, me); return o && o.vars && Object.prototype.hasOwnProperty.call(o.vars, v) && o.vars[v] != null ? o.vars[v] : 0; },
      count: function (me, n) { return g.findAll(n, null).length; }, exists: function (me, n) { return !!g.find(n, me); },
      onGround: function (me) { return !!(me && me.onGround); }, isClone: function (me) { return !!(me && me.clone); },
      str: function (me, v) { return S.fmt(v); }, num: function (me, v) { return num(v); }, len: function (me, v) { return String(v).length; },
      join: function (me) { return [].slice.call(arguments, 1).map(S.fmt).join(''); },
      upper: function (me, v) { return String(v).toUpperCase(); }, lower: function (me, v) { return String(v).toLowerCase(); },
      contains: function (me, a, b) { return String(a).indexOf(String(b)) >= 0; },
      load: function (me, k) { var v = remember(g.game.name + '.' + k); return v === undefined ? 0 : v; },
      fmt: function (me, n, p) { return num(n).toFixed(Math.max(0, Math.min(10, num(p)))); }
    };
    Object.keys(S.XF).forEach(function (k) { if (!f[k]) f[k] = function () { var a = [g]; for (var i = 0; i < arguments.length; i++) a.push(arguments[i]); return S.XF[k].apply(null, a); }; });
    return {
      f: f,
      v: function (me, name) { return g.getVar(me, name); },
      my: function (me, p) {
        if (!me || me.stage) return p === 'name' ? 'stage' : p === 'text' ? '' : p === 'visible' ? true : p === 'opacity' || p === 'sx' || p === 'sy' || p === 'sz' ? 1 : 0;
        var v = me[p]; if (v != null) return v;
        return p === 'opacity' || p === 'sx' || p === 'sy' || p === 'sz' ? 1 : p === 'visible' ? true : p === 'text' || p === 'name' ? '' : 0;
      },
      k: function (name) {
        switch (name) {
          case 'time': return g.time; case 'dt': return g.dt || 0; case 'mouseX': return g.mouse.x; case 'mouseY': return g.mouse.y;
          case 'width': return g.game.width; case 'height': return g.game.height; case 'pi': return Math.PI;
          case 'fps': return Math.round(g.fps || 60); case 'frame': return g.frame; case 'scene': return g.sc.name;
        }
        return 0;
      }
    };
  };

  // ---------------------------------------------------------------- input
  function keyName(e) { var k = e.key; if (k == null) k = e.code || ''; if (k === ' ' || k === 'Spacebar') return 'Space'; if (k && k.length === 1) return k.toUpperCase(); return k; }
  function kn(k) { k = String(k == null || k === '' ? 'Space' : k); return k.length === 1 ? k.toUpperCase() : k; }
  G.keyEvent = function (a, map, any) {
    var k = kn(a.key); if (k === 'any') { for (var x in map) return true; return false; }
    return !!map[k];
  };
  G.isKey = function (k) { k = String(k); if (k === 'any') { for (var x in this.keys) if (this.keys[x]) return true; return false; } return !!this.keys[k.length === 1 ? k.toUpperCase() : k]; };
  G.listen = function () {
    var self = this, c = this.canvas, target = this.opts.keyTarget || root;
    this.onKey = function (e) {
      var k = keyName(e), down = e.type === 'keydown';
      if (/^(Arrow|Space)/.test(k) || k === ' ') e.preventDefault();
      if (down && !self.keys[k]) { self.pressed[k] = true; self.lastKey = k; }
      if (!down) self.released[k] = true;
      self.keys[k] = down;
    };
    target.addEventListener('keydown', this.onKey); target.addEventListener('keyup', this.onKey);
    this.onBlur = function () { for (var k in self.keys) if (self.keys[k]) { self.keys[k] = false; self.released[k] = true; } self.mouse.down = false; self.ptr = {}; };
    root.addEventListener('blur', this.onBlur);
    var start = null; this.ptr = {};
    function where(e) {
      var r = c.getBoundingClientRect(), sx = (e.clientX - r.left) / r.width * self.game.width, sy = (e.clientY - r.top) / r.height * self.game.height;
      self.mouse.sx = sx; self.mouse.sy = sy;
      var w = self.screenToWorld(sx, sy); self.mouse.x = w.x; self.mouse.y = w.y;
      return { sx: sx, sy: sy };
    }
    this.onDown = function (e) {
      ac(); var p = where(e); self.mouse.down = true; self.fireAll('press'); self.ptr[e.pointerId] = 1; start = { x: e.clientX, y: e.clientY, t: Date.now() };
      if (self.touchPad(p.sx, p.sy, e.pointerId, true)) return;
      self.click(p.sx, p.sy);
      try { c.setPointerCapture(e.pointerId); } catch (x) {}
    };
    this.onMove = function (e) { where(e); var d = self.dragging; if (d && d.alive) { var hud = self.isHud(d); d.x = (hud ? self.mouse.sx : self.mouse.x) + self.dragOff.x; d.y = (hud ? self.mouse.sy : self.mouse.y) + self.dragOff.y; } };
    this.onUp = function (e) {
      delete self.ptr[e.pointerId]; if (!Object.keys(self.ptr).length) { self.mouse.down = false; self.dragging = null; } self.fireAll('release');
      self.touchPad(0, 0, e.pointerId, false);
      if (start) {
        var dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (Date.now() - start.t < 600 && Math.hypot(dx, dy) > 40) {
          var dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'); self.swipeN++; self.swipeDir = dir;
          self.each(function (o) { self.fire(o, 'swipe', function (a) { return a.dir === dir; }); });
          self.fire(self.stage, 'swipe', function (a) { return a.dir === dir; });
        }
      }
      start = null;
    };
    c.addEventListener('pointerdown', this.onDown); c.addEventListener('pointermove', this.onMove);
    c.addEventListener('pointerup', this.onUp); c.addEventListener('pointercancel', this.onUp);
    c.style.touchAction = 'none';
  };
  G.unlisten = function () {
    var target = this.opts.keyTarget || root, c = this.canvas;
    target.removeEventListener('keydown', this.onKey); target.removeEventListener('keyup', this.onKey); root.removeEventListener('blur', this.onBlur);
    c.removeEventListener('pointerdown', this.onDown); c.removeEventListener('pointermove', this.onMove);
    c.removeEventListener('pointerup', this.onUp); c.removeEventListener('pointercancel', this.onUp);
  };
  /* On a touch screen, a game that listens for keys gets buttons for them. */
  G.usesKeys = function () {
    var found = false;
    function walk(list) { (list || []).forEach(function (b) { if (/key\(/.test(JSON.stringify(b.a || {}))) found = true; walk(b.in); walk(b.else); }); }
    this.game.scenes.forEach(function (sc) {
      (sc.objects || []).concat([{ scripts: sc.scripts }]).forEach(function (o) {
        if (o.body === 'platformer' || o.body === 'topdown') found = true;
        (o.scripts || []).forEach(function (s) { if (s.on && s.on.type === 'key') found = true; walk(s.do); });
      });
    });
    return found;
  };
  G.pads = function () {
    var W = this.game.width, H = this.game.height, s = Math.min(W, H) * 0.13;
    return [
      { k: 'ArrowLeft', x: s * 0.9, y: H - s * 1.1, r: s * 0.5, t: '◀' }, { k: 'ArrowRight', x: s * 2.3, y: H - s * 1.1, r: s * 0.5, t: '▶' },
      { k: 'ArrowUp', x: s * 1.6, y: H - s * 2.1, r: s * 0.45, t: '▲' }, { k: 'ArrowDown', x: s * 1.6, y: H - s * 0.4, r: s * 0.4, t: '▼' },
      { k: 'Space', x: W - s * 1.1, y: H - s * 1.2, r: s * 0.65, t: 'A' }
    ];
  };
  G.touchPad = function (sx, sy, id, down) {
    if (!this.padsOn) return false;
    this.padTouch = this.padTouch || {};
    var self = this;
    if (!down) { var k = this.padTouch[id]; if (k) { this.keys[k] = false; this.released[k] = true; delete this.padTouch[id]; } return false; }
    var hit = this.pads().filter(function (p) { return Math.hypot(p.x - sx, p.y - sy) < p.r * 1.25; })[0];
    if (!hit) return false;
    if (!self.keys[hit.k]) self.pressed[hit.k] = true;
    this.keys[hit.k] = true; this.padTouch[id] = hit.k; return true;
  };
  /* The 2D objects back to front, the way they are drawn: the world first (layer by layer), then the HUD on top. */
  G.drawOrder = function () {
    if (this._ord && this._ordV === this.orderV) return this._ord;
    var layers = this.layerOf, self = this, world = [], hud = [];
    var order = this.objs.map(function (o, i) { return { o: o, i: i, l: layers[o.layer] ? layers[o.layer].i : 0 }; })
      .filter(function (e) { return e.o.alive && !S.is3D(e.o); })
      .sort(function (a, b) { return a.l - b.l || a.i - b.i; });
    order.forEach(function (e) { (self.isHud(e.o) ? hud : world).push(e.o); });
    this._ordV = this.orderV;
    return (this._ord = { world: world, hud: hud, hudShown: hud.filter(function (o) { var L = layers[o.layer]; return !(L && L.l.visible === false); }) });
  };
  G.clickable = function (o) {
    if (o.visible === false || o.alive === false || o.disabled) return false;
    var L = this.layerOf[o.layer]; if (L && L.l.visible === false) return false;
    if (o.drag) return true;
    var list = o.scripts || []; for (var i = 0; i < list.length; i++) if (!list[i].off && list[i].on && list[i].on.type === 'click') return true;
    return false;
  };
  G.click = function (sx, sy) {
    var hit = null, i, o, ord; this.tapN++;
    if (this.ended) { this.ended = null; this.nextScene = this.game.settings && this.game.settings.startScene || this.game.scenes[0].id; this.globals = copy(this.game.globals || {}); return; }
    // the HUD is on top of everything, then the 3D world, then the 2D world; things with nothing to click are see-through
    ord = this.drawOrder();
    for (i = ord.hud.length - 1; i >= 0 && !hit; i--) { o = ord.hud[i]; if (this.clickable(o) && this.contains(o, sx, sy)) hit = o; }
    if (this.three && !hit) hit = this.pick3D(sx, sy);
    for (i = ord.world.length - 1; i >= 0 && !hit; i--) { o = ord.world[i]; if (this.clickable(o) && this.contains(o, this.mouse.x, this.mouse.y)) hit = o; }
    if (hit) {
      this.fire(hit, 'click');
      var lc = this.lastClickAt[hit.id]; this.lastClickAt[hit.id] = this.time; if (lc != null && this.time - lc < 0.4 && hit._ev.dblclick) { this.fire(hit, 'dblclick'); this.lastClickAt[hit.id] = null; }
      if (hit.drag) { var hd = this.isHud(hit); this.dragging = hit; this.dragOff = { x: hit.x - (hd ? sx : this.mouse.x), y: hit.y - (hd ? sy : this.mouse.y) }; }
    }
    this.fire(this.stage, 'click');
  };
  G.contains = function (o, x, y) {
    var w = Math.abs(num(o.w) * (o.sx == null ? 1 : o.sx)), h = Math.abs(num(o.h) * (o.sy == null ? 1 : o.sy));
    var r = -num(o.rot) * Math.PI / 180, dx = x - o.x, dy = y - o.y, lx = dx * Math.cos(r) - dy * Math.sin(r), ly = dx * Math.sin(r) + dy * Math.cos(r);
    if (o.type === 'ellipse') return (lx * lx) / (w * w / 4) + (ly * ly) / (h * h / 4) <= 1;
    return Math.abs(lx) <= w / 2 && Math.abs(ly) <= h / 2;
  };
  G.isHud = function (o) { var L = this.layerOf[o.layer]; return !!(L && L.l.hud) || !!o.pin || (this.three && !S.is3D(o)); };

  // ---------------------------------------------------------------- physics
  G.rect = function (o) {
    var w = Math.abs(num(o.w) * (o.sx == null ? 1 : o.sx)), h = Math.abs(num(o.h) * (o.sy == null ? 1 : o.sy));
    return { l: o.x - w / 2, r: o.x + w / 2, t: o.y - h / 2, b: o.y + h / 2, w: w, h: h };
  };
  G.box = function (o) {
    var w = Math.abs(num(o.w || 1) * (o.sx == null ? 1 : o.sx)), h = Math.abs(num(o.h || 1) * (o.sy == null ? 1 : o.sy)), d = Math.abs(num(o.d || 1) * (o.sz == null ? 1 : o.sz));
    if (o.type === 'plane') h = 0.02;
    return { x0: o.x - w / 2, x1: o.x + w / 2, y0: o.y - h / 2, y1: o.y + h / 2, z0: o.z - d / 2, z1: o.z + d / 2 };
  };
  G.touching = function (me, what) {
    if (!me || me.stage) return false;
    what = String(what || '');
    if (what === 'edge') { var R = this.rect(me); return R.l < 0 || R.t < 0 || R.r > this.game.width || R.b > this.game.height; }
    if (what === 'mouse') return this.contains(me, this.mouse.x, this.mouse.y);
    var list = what[0] === '#' || what === 'me' ? this.findAll(what, me) : this.objs.filter(function (o) { return o.alive && o.name === what && o !== me; });
    for (var i = 0; i < list.length; i++) if (list[i].visible !== false && this.overlap(me, list[i])) return true;
    return false;
  };
  G.overlap = function (a, b) {
    if (this.three && S.is3D(a) && S.is3D(b)) {
      var A = this.box(a), B = this.box(b);
      return A.x0 < B.x1 && A.x1 > B.x0 && A.y0 < B.y1 && A.y1 > B.y0 && A.z0 < B.z1 && A.z1 > B.z0;
    }
    if (a.type === 'ellipse' && b.type === 'ellipse') {
      var ra = Math.abs(num(a.w) * (a.sx == null ? 1 : a.sx)) / 2, rb = Math.abs(num(b.w) * (b.sx == null ? 1 : b.sx)) / 2;
      return Math.hypot(a.x - b.x, a.y - b.y) < ra + rb;
    }
    var P = this.rect(a), Q = this.rect(b);
    return P.l < Q.r && P.r > Q.l && P.t < Q.b && P.b > Q.t;
  };
  G.solids = function (me) { return this.objs.filter(function (o) { return o.alive && o !== me && o.body === 'solid' && o.visible !== false; }); };
  G.physics2D = function (o, dt, solids) {
    var b = o.body, sp = o.speed == null || o.speed === '' ? 260 : num(o.speed);
    var left = this.isKey('ArrowLeft') || this.isKey('A'), right = this.isKey('ArrowRight') || this.isKey('D');
    var up = this.isKey('ArrowUp') || this.isKey('W'), down = this.isKey('ArrowDown') || this.isKey('S');
    if (b === 'platformer') {
      var target = (right ? 1 : 0) - (left ? 1 : 0);
      if (target) { o.vx = target * sp; if (o.faceFlip !== false) o.sx = Math.abs(o.sx == null ? 1 : o.sx) * (target < 0 ? -1 : 1); }
      else o.vx *= Math.pow(o.onGround && o.ground && o.ground.slip ? 0.35 : 0.0005, dt);
      if (o.onGround) o._jl = num(o.airJumps);
      if (this.pressed.Space || this.pressed.ArrowUp || this.pressed.W) {
        if (o.onGround || o.coyote > 0) { o.vy = -num(o.jump || 640); o.onGround = false; o.coyote = 0; }
        else if (o._jl > 0) { o._jl--; o.vy = -num(o.jump || 640); }
      }
      if (!(this.keys.Space || this.keys.ArrowUp || this.keys.W) && o.vy < -200) o.vy += this.gravity * dt * 1.2;
    } else if (b === 'topdown') {
      var mx = (right ? 1 : 0) - (left ? 1 : 0), my = (down ? 1 : 0) - (up ? 1 : 0), l = Math.hypot(mx, my) || 1;
      o.vx = mx / l * sp; o.vy = my / l * sp;
      if ((mx || my) && o.turnToMove) o.rot = Math.atan2(my, mx) * 180 / Math.PI;
    } else if (b === 'bullet') {
      var rr = num(o.rot) * Math.PI / 180; o.vx = Math.cos(rr) * sp; o.vy = Math.sin(rr) * sp;
    }
    if (b === 'platformer' || b === 'dynamic') { o.vy += this.gravity * (o.gscale == null ? 1 : o.gscale) * dt; o.vy = Math.min(o.vy, o.maxFall || 2400); }
    if (o.damp) { var dk = Math.pow(1 - o.damp, dt); o.vx *= dk; if (b === 'dynamic' || b === 'bullet') o.vy *= dk; }
    o._pb = o.y + Math.abs(num(o.h) * (o.sy == null ? 1 : o.sy)) / 2;
    o.coyote = o.onGround ? 0.1 : Math.max(0, num(o.coyote) - dt);
    o.x += o.vx * dt;
    if (b && b !== 'none' && b !== 'bullet' && b !== 'solid') this.pushOut(o, solids, 'x');
    o.y += o.vy * dt;
    o.onGround = false;
    if (b && b !== 'none' && b !== 'bullet' && b !== 'solid') this.pushOut(o, solids, 'y');
    if (o.onGround && o.ground && o.ground.alive !== false) { if (o.ground.carry) o.x += num(o.ground.carry) * dt; if (o.ground.pad) { o.vy = -num(o.ground.pad); o.onGround = false; } }
    if (b === 'bullet') { var R = this.rect(o); if (R.r < -2000 || R.l > this.game.width + 2000 || R.b < -2000 || R.t > this.game.height + 2000) this.kill(o); }
  };
  G.pushOut = function (o, solids, axis) {
    var P = this.rect(o), E = 0.001;   // E: touching edges (or rounding dust) is not overlapping
    for (var i = 0; i < solids.length; i++) {
      if (solids[i] === o) continue;
      var Q = this.rect(solids[i]);
      if (solids[i].oneway && (axis === 'x' || !(o.vy >= 0 && o._pb != null && o._pb <= Q.t + 6))) continue;
      if (!(P.l < Q.r - E && P.r > Q.l + E && P.t < Q.b - E && P.b > Q.t + E)) continue;
      if (axis === 'x') { if (o.vx > 0) o.x -= P.r - Q.l; else if (o.vx < 0) o.x += Q.r - P.l; else o.x += (o.x < solids[i].x ? -(P.r - Q.l) : Q.r - P.l); o.vx = o.body === 'dynamic' ? -o.vx * num(o.bounce) : 0; }
      else {
        if (o.vy > 0) { o.y -= P.b - Q.t; o.onGround = true; o.ground = solids[i]; }
        else if (o.vy < 0) o.y += Q.b - P.t;
        o.vy = o.body === 'dynamic' && Math.abs(o.vy) > 60 ? -o.vy * num(o.bounce) : 0;
      }
      P = this.rect(o);
    }
  };
  G.physics3D = function (o, dt, solids) {
    var b = o.body, sp = o.speed == null || o.speed === '' ? 5 : num(o.speed);
    var left = this.isKey('ArrowLeft') || this.isKey('A'), right = this.isKey('ArrowRight') || this.isKey('D');
    var up = this.isKey('ArrowUp') || this.isKey('W'), down = this.isKey('ArrowDown') || this.isKey('S');
    if (b === 'platformer' || b === 'topdown') {
      var yaw = this.camYaw || 0, fx = (up ? 1 : 0) - (down ? 1 : 0), sx = (right ? 1 : 0) - (left ? 1 : 0);
      var vx = -Math.sin(yaw) * fx + Math.cos(yaw) * sx, vz = -Math.cos(yaw) * fx - Math.sin(yaw) * sx, l = Math.hypot(vx, vz);
      if (this.cam.mode === 'first person') { var ry = num(o.ry) * Math.PI / 180; vx = Math.sin(ry) * fx - Math.cos(ry) * sx; vz = Math.cos(ry) * fx + Math.sin(ry) * sx; l = Math.hypot(vx, vz); }
      if (l > 0) { o.vx = vx / l * sp; o.vz = vz / l * sp; if (this.cam.mode !== 'first person') o.ry = Math.atan2(vx, vz) * 180 / Math.PI; }
      else { o.vx *= Math.pow(0.001, dt); o.vz *= Math.pow(0.001, dt); }
      if (this.pressed.Space && o.onGround) { o.vy = num(o.jump || 8); o.onGround = false; }
    } else if (b === 'bullet') { var r = num(o.ry) * Math.PI / 180; o.vx = Math.sin(r) * sp; o.vz = Math.cos(r) * sp; }
    if (b === 'platformer' || b === 'dynamic') o.vy -= this.gravity * (o.gscale == null ? 1 : o.gscale) * dt;
    o.x += o.vx * dt; if (b && b !== 'none' && b !== 'bullet' && b !== 'solid') this.push3(o, solids, 'x');
    o.z += num(o.vz) * dt; if (b && b !== 'none' && b !== 'bullet' && b !== 'solid') this.push3(o, solids, 'z');
    o.y += o.vy * dt; o.onGround = false;
    if (b && b !== 'none' && b !== 'bullet' && b !== 'solid') {
      this.push3(o, solids, 'y');
      var half = Math.abs(num(o.h || 1) * (o.sy == null ? 1 : o.sy)) / 2;
      if (this.sc.floor !== false && o.y - half < 0) { o.y = half; if (o.vy < 0) o.vy = o.body === 'dynamic' && o.vy < -2 ? -o.vy * num(o.bounce) : 0; o.onGround = true; }
    }
    if (o.y < -60 || (b === 'bullet' && (Math.abs(o.x) > 2000 || Math.abs(o.z) > 2000))) this.kill(o);
  };
  G.push3 = function (o, solids, axis) {
    var E = 0.0005;   // touching faces (or rounding dust) is not overlapping
    for (var i = 0; i < solids.length; i++) {
      if (solids[i] === o) continue;
      var A = this.box(o), B = this.box(solids[i]);
      if (!(A.x0 < B.x1 - E && A.x1 > B.x0 + E && A.y0 < B.y1 - E && A.y1 > B.y0 + E && A.z0 < B.z1 - E && A.z1 > B.z0 + E)) continue;
      var v = axis === 'x' ? o.vx : axis === 'y' ? o.vy : o.vz, p0 = axis + '0', p1 = axis + '1';
      if (v > 0) o[axis] -= A[p1] - B[p0]; else o[axis] += B[p1] - A[p0];
      if (axis === 'y' && v <= 0) o.onGround = true;
      if (axis === 'x') o.vx = 0; else if (axis === 'z') o.vz = 0; else o.vy = 0;
    }
  };

  // ---------------------------------------------------------------- particles
  G.burst = function (at, n, color) {
    for (var i = 0; i < n && this.particles.length < 3000; i++) {
      var a = Math.random() * Math.PI * 2, s = 60 + Math.random() * 260;
      this.particles.push({ x: at.x, y: at.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 60, life: 0.5 + Math.random() * 0.6, age: 0, size: 3 + Math.random() * 4, color: color, g: 500 });
    }
  };
  G.emit = function (o, dt) {
    var rate = num(o.rate || 30); o._acc = num(o._acc) + rate * dt;
    while (o._acc >= 1 && this.particles.length < 3000) {
      o._acc -= 1;
      var spread = num(o.spread == null ? 360 : o.spread) * Math.PI / 180, dir = num(o.rot) * Math.PI / 180 - Math.PI / 2 + (Math.random() - 0.5) * spread, s = num(o.pspeed || 120) * (0.5 + Math.random());
      this.particles.push({ x: o.x + (Math.random() - 0.5) * num(o.w) * 0.5, y: o.y + (Math.random() - 0.5) * num(o.h) * 0.5, vx: Math.cos(dir) * s, vy: Math.sin(dir) * s,
        life: num(o.life || 1.2) * (0.6 + Math.random() * 0.8), age: 0, size: num(o.psize || 6), color: o.color || '#ffd166', color2: o.color2, g: num(o.pgravity || 0), glow: o.glow > 0 });
    }
  };

  // ---------------------------------------------------------------- the frame
  G.update = function (dt) {
    var self = this;
    this.dt = dt; this.time += dt; this.frame++; this.fastOps = 0;
    var keyTest = function (a) { var ph = a.phase || 'pressed'; return ph === 'held' ? self.isKey(kn(a.key)) : self.keyEvent(a, ph === 'released' ? self.released : self.pressed); };
    if (this.mouse.sx != null) { var mw = this.screenToWorld(this.mouse.sx, this.mouse.sy); this.mouse.x = mw.x; this.mouse.y = mw.y; }
    this.tickExtras(dt);
    // events that happen every frame (an object only pays for the kinds its scripts use)
    var timerTest = function (o) {
      return function (a, s) { var key = o.id + s.id, every = Math.max(0.05, num(a.secs)); self.timers[key] = num(self.timers[key]) + dt; if (self.timers[key] >= every) { self.timers[key] -= every; return true; } return false; };
    }, condTest = function (o) {
      return function (a, s) { var key = o.id + s.id, now = false; try { now = !!S.compile(a.cond)(self.R, o.stage ? null : o); } catch (e) { self.err({ op: 'cond' }, e); } var was = self.condWas[key]; self.condWas[key] = now; return now && !was; };
    };
    this.each(function (o) {
      var ev = o._ev;
      if (ev.tick) self.fire(o, 'tick');
      if (ev.key) self.fire(o, 'key', keyTest);
      if (ev.timer) self.fire(o, 'timer', timerTest(o));
      if (ev.cond) self.fire(o, 'cond', condTest(o));
      if (ev.x) self.extraEvents(o, dt);
    });
    var st = this.stage, sev = st._ev;
    if (sev.tick) this.fire(st, 'tick');
    if (sev.key) this.fire(st, 'key', keyTest);
    if (sev.timer) this.fire(st, 'timer', function (a, s) { var key = 'stage' + s.id, every = Math.max(0.05, num(a.secs)); self.timers[key] = num(self.timers[key]) + dt; if (self.timers[key] >= every) { self.timers[key] -= every; return true; } return false; });
    if (sev.cond) this.fire(st, 'cond', function (a, s) { var key = 'stage' + s.id, now = false; try { now = !!S.compile(a.cond)(self.R, null); } catch (e) { self.err({ op: 'cond' }, e); } var was = self.condWas[key]; self.condWas[key] = now; return now && !was; });
    if (sev.x) this.extraEvents(st, dt);
    // touching
    this.each(function (o) {
      if (!o._ev.touch && !o._ev.untouch) return;
      var list = o.scripts;
      for (var si = 0; si < list.length; si++) {
        var s = list[si]; if (s.off || !s.on || (s.on.type !== 'touch' && s.on.type !== 'untouch')) continue;
        var a = s.on.a || {}, key = o.id + s.id, now = self.touching(o, a.target || '#enemy'), was = self.touchingNow[key];
        self.touchingNow[key] = now;
        if (s.on.type === 'untouch') { if (was && !now) self.startThread(o, s); }
        else if (now && (a.phase === 'keeps' || !was)) self.startThread(o, s, a.phase !== 'keeps');
      }
    });
    // run every script one step
    var threads = this.threads.slice();
    for (var i = 0; i < threads.length; i++) {
      var th = threads[i];
      if (!th.me.alive) { th.done = true; continue; }
      try { if (th.gen.next().done) th.done = true; }
      catch (e) { th.done = true; this.err(null, e); }
    }
    this.threads = this.threads.filter(function (t) { return !t.done; });
    // animation clips
    for (var c = 0; c < this.clips.length; c++) {
      var run = this.clips[c], clip = run.clip, len = Math.max(0.01, num(clip.len || 1));
      run.t += dt * run.speed;
      if (run.t >= len) { if (run.loop) run.t %= len; else { run.t = len; run.done = true; } }
      else if (run.t < 0) { if (run.loop) run.t = len + run.t % len; else { run.t = 0; run.done = true; } }
      var pose = S.pose(clip, run.t);
      for (var id in pose) { var o = this.byId[id]; if (o) for (var p in pose[id]) o[p] = pose[id][p]; }
    }
    this.clips = this.clips.filter(function (r) {
      if (!r.done) return true;
      self.each(function (o) { self.fire(o, 'clipend', function (a) { return a.clip === r.clip.name || a.clip === r.clip.id; }); });
      self.fire(self.stage, 'clipend', function (a) { return a.clip === r.clip.name || a.clip === r.clip.id; });
      return false;
    });
    // movement and collisions
    var solids = this.solids(null), solids3 = this.three ? solids.filter(S.is3D) : [], solids2 = this.three ? solids.filter(function (q) { return !S.is3D(q); }) : solids;
    this.each(function (o) {
      if (o.dieAt && self.time >= o.dieAt) { self.kill(o); return; }
      if (o.type === 'particles' && o.emit !== false && o.visible !== false) self.emit(o, dt);
      if (self.three && S.is3D(o)) self.physics3D(o, dt, solids3);
      else self.physics2D(o, dt, solids2);
      if (o.att) { var par = self.byId[o.att.id]; if (par && par.alive) { o.x = par.x + o.att.dx; o.y = par.y + o.att.dy; if (self.three) o.z = num(par.z) + o.att.dz; } else o.att = null; }
      if (!self.three || !S.is3D(o)) {
        var W = self.game.width, H = self.game.height;
        if (o.wrap) { if (o.x < 0) o.x += W; if (o.x > W) o.x -= W; if (o.y < 0) o.y += H; if (o.y > H) o.y -= H; }
        if (o.stayIn) { var R = self.rect(o); if (R.l < 0) o.x -= R.l; if (R.r > W) o.x -= R.r - W; if (R.t < 0) o.y -= R.t; if (R.b > H) { o.y -= R.b - H; o.vy = Math.min(0, o.vy); o.onGround = true; } }
      }
    });
    for (var j = this.particles.length - 1; j >= 0; j--) {
      var q = this.particles[j]; q.age += dt;
      if (q.age >= q.life) { var lastP = this.particles.pop(); if (j < this.particles.length) this.particles[j] = lastP; continue; }
      q.vy += q.g * dt; q.x += q.vx * dt; q.y += q.vy * dt;
    }
    if (this.deadN) { this.deadN = 0; this.objs = this.objs.filter(function (q) { return q.alive; }); }
    // the camera
    var f = this.cam.follow && this.byId[this.cam.follow];
    if (f && !this.three) {
      var k = 1 - Math.pow(1 - this.cam.smooth, dt * 60), cm = this.cam;
      if (cm.axis !== 'y') cm.x += (f.x + (cm.ox || 0) - cm.x) * k;
      if (cm.axis !== 'x') cm.y += (f.y + (cm.oy || 0) - cm.y) * k;
    }
    if (this.cam.bounds && !this.three) {
      var bd = this.cam.bounds, hw = this.game.width / 2 / (this.cam.zoom || 1), hh = this.game.height / 2 / (this.cam.zoom || 1);
      this.cam.x = bd.x1 - bd.x0 <= hw * 2 ? (bd.x0 + bd.x1) / 2 : Math.max(bd.x0 + hw, Math.min(bd.x1 - hw, this.cam.x));
      this.cam.y = bd.y1 - bd.y0 <= hh * 2 ? (bd.y0 + bd.y1) / 2 : Math.max(bd.y0 + hh, Math.min(bd.y1 - hh, this.cam.y));
    }
    if (this.shakeT > 0) this.shakeT -= dt;
    if (this.flashT > 0) this.flashT -= dt;
    this.pressed = {}; this.released = {}; this.mouse.clicked = false;
  };

  G.screenToWorld = function (sx, sy) {
    if (this.three) return { x: sx, y: sy };
    var z = this.cam.zoom || 1, dx = (sx - this.game.width / 2) / z, dy = (sy - this.game.height / 2) / z, r = this.cam.rot;
    if (r) { var c = Math.cos(-r), s = Math.sin(-r), t = dx * c - dy * s; dy = dx * s + dy * c; dx = t; }
    return { x: dx + this.cam.x, y: dy + this.cam.y };
  };

  G.liveText = function (o) {
    if (o.type !== 'text' && o.type !== 'button' && o.type !== 'text3d') return undefined;
    if (String(o.text || '').indexOf('{') < 0) return o.text;
    try { return S.compileText(o.text)(this.R, o); } catch (e) { return o.text; }
  };

  G.draw2D = function (ctx) {
    var W = this.game.width, H = this.game.height, self = this, cam = this.cam, z = cam.zoom || 1;
    if (!this.three) { ctx.fillStyle = this.bg; ctx.fillRect(0, 0, W, H); }
    else ctx.clearRect(0, 0, W, H);
    var sx = 0, sy = 0;
    if (this.shakeT > 0) { sx = (Math.random() - 0.5) * 2 * this.shakeP; sy = (Math.random() - 0.5) * 2 * this.shakeP; }
    var ord = this.drawOrder(), layers = this.layerOf, hud = ord.hudShown;
    ord.world.forEach(function (o) {
      if (!o.alive) return; var L = layers[o.layer]; if (L && L.l.visible === false) return;
      var par = L ? num(L.l.parallax == null ? 1 : L.l.parallax) : 1;
      ctx.save(); ctx.translate(W / 2 + sx, H / 2 + sy); if (cam.rot) ctx.rotate(cam.rot); ctx.scale(z, z); ctx.translate(-cam.x * par, -cam.y * par);
      S.draw2D(ctx, o, self.images, self.liveText(o)); self.drawSay(ctx, o); ctx.restore();
    });
    if (!this.three) {
      ctx.save(); ctx.translate(W / 2 + sx, H / 2 + sy); if (cam.rot) ctx.rotate(cam.rot); ctx.scale(z, z); ctx.translate(-cam.x, -cam.y);
      this.drawParticles(ctx, false); ctx.restore();
    }
    hud.forEach(function (o) { if (o.alive) { S.draw2D(ctx, o, self.images, self.liveText(o)); self.drawSay(ctx, o); } });
    this.drawParticles(ctx, true); this.drawOverlays(ctx);
    if (this.flashT > 0) { ctx.save(); ctx.globalAlpha = Math.max(0, this.flashT / this.flashD) * 0.8; ctx.fillStyle = this.flashC; ctx.fillRect(0, 0, W, H); ctx.restore(); }
    if (this.padsOn) {
      ctx.save(); ctx.font = 'bold 20px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      this.pads().forEach(function (p) { ctx.globalAlpha = self.keys[p.k] ? 0.55 : 0.28; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 7); ctx.fill(); ctx.globalAlpha = 0.8; ctx.fillStyle = '#111'; ctx.fillText(p.t, p.x, p.y); });
      ctx.restore();
    }
    if (this.game.settings && this.game.settings.showFps) { ctx.fillStyle = '#0008'; ctx.fillRect(4, 4, 70, 20); ctx.fillStyle = '#fff'; ctx.font = '12px monospace'; ctx.textAlign = 'left'; ctx.fillText(Math.round(this.fps || 0) + ' fps', 10, 15); }
    if (this.ended) {
      ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(0, 0, W, H); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = 'bold ' + Math.round(Math.min(W, H) / 12) + 'px system-ui'; ctx.fillText(this.ended, W / 2, H / 2 - 10);
      ctx.font = Math.round(Math.min(W, H) / 28) + 'px system-ui'; ctx.globalAlpha = 0.7; ctx.fillText('tap to play again', W / 2, H / 2 + Math.min(W, H) / 10); ctx.restore();
    }
  };
  G.drawSay = function (ctx, o) {
    if (!o.say || this.time > o.say.until) return;
    var text = o.say.text, h = Math.abs(num(o.h) * (o.sy == null ? 1 : o.sy));
    ctx.save(); ctx.font = '16px system-ui, sans-serif'; var w = ctx.measureText(text).width + 20, x = o.x, y = o.y - h / 2 - 30;
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#333'; ctx.lineWidth = 2; ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x - w / 2, y - 16, w, 30, 12); else ctx.rect(x - w / 2, y - 16, w, 30);
    ctx.fill(); ctx.stroke(); ctx.fillStyle = '#222'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y); ctx.restore();
  };
  G.drawParticles = function (ctx, screen) {
    var ps = this.particles, any = false;
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i]; if (!!p.hud !== screen) continue;
      var u = p.age / p.life, col = p.color2 ? S.mixColor(p.color, p.color2, u) : p.color; any = true;
      ctx.globalAlpha = 1 - u * u * (p.shape === 'text' ? 0.9 : 1); ctx.fillStyle = col;
      var size = Math.max(0.5, p.size * (1 - u * 0.6));
      if (p.shape === 'square') ctx.fillRect(p.x - size, p.y - size, size * 2, size * 2);
      else if (p.shape === 'text') { ctx.font = 'bold ' + Math.round(p.size) + 'px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.strokeStyle = '#0008'; ctx.lineWidth = 3; ctx.strokeText(p.text, p.x, p.y); ctx.fillText(p.text, p.x, p.y); }
      else if (p.shape === 'ring') { ctx.strokeStyle = col; ctx.lineWidth = 3 * (1 - u) + 0.5; ctx.beginPath(); ctx.arc(p.x, p.y, p.size + (p.grow || 60) * u, 0, 7); ctx.stroke(); }
      else if (p.shape === 'streak') { ctx.strokeStyle = col; ctx.lineWidth = p.size; ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); ctx.stroke(); }
      else { ctx.beginPath(); ctx.arc(p.x, p.y, size, 0, 7); ctx.fill(); }
    }
    if (any) ctx.globalAlpha = 1;
  };
  /* tint, vignette, cinema bars, fades, messages and dialogs, over everything but the end screen */
  G.drawOverlays = function (ctx) {
    var W = this.game.width, H = this.game.height, i;
    if (this.tint) { ctx.save(); ctx.globalAlpha = this.tint.a; ctx.fillStyle = this.tint.c; ctx.fillRect(0, 0, W, H); ctx.restore(); }
    if (this.vig > 0) {
      var g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.55);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,' + (this.vig * 0.9) + ')'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
    if (this.bars > 0) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H * this.bars); ctx.fillRect(0, H * (1 - this.bars), W, H * this.bars); }
    if (this.msgs.length) {
      ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = 'bold ' + Math.round(Math.min(W, H) / 20) + 'px system-ui, sans-serif';
      for (i = 0; i < this.msgs.length; i++) {
        var m = this.msgs[i], y = m.where === 'bottom' ? H * 0.88 : m.where === 'middle' ? H * 0.5 : H * 0.12, k = Math.min(1, (m.until - this.time) * 3);
        y += (m.where === 'bottom' ? -1 : 1) * i * Math.min(W, H) / 14; ctx.globalAlpha = Math.max(0, k);
        var w = ctx.measureText(m.t).width + 28, h = Math.min(W, H) / 12;
        ctx.fillStyle = 'rgba(0,0,0,.65)'; if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(W / 2 - w / 2, y - h / 2, w, h, 12); ctx.fill(); } else ctx.fillRect(W / 2 - w / 2, y - h / 2, w, h);
        ctx.fillStyle = '#fff'; ctx.fillText(m.t, W / 2, y);
      }
      ctx.restore();
    }
    if (this.title) {
      var u = (this.time - this.title.t0) / 2.2;
      if (u >= 1) this.title = null;
      else { ctx.save(); ctx.globalAlpha = u < 0.15 ? u / 0.15 : u > 0.7 ? (1 - u) / 0.3 : 1; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; var fs = Math.round(Math.min(W, H) / 7) * (1 + (u < 0.15 ? (0.15 - u) : 0));
        ctx.font = 'bold ' + fs + 'px system-ui, sans-serif'; ctx.lineWidth = 8; ctx.strokeStyle = 'rgba(0,0,0,.6)'; ctx.strokeText(this.title.t, W / 2, H / 2); ctx.fillStyle = '#fff'; ctx.fillText(this.title.t, W / 2, H / 2); ctx.restore(); }
    }
    if (this.fade && this.fade.a > 0) { ctx.save(); ctx.globalAlpha = Math.min(1, this.fade.a); ctx.fillStyle = this.fade.c; ctx.fillRect(0, 0, W, H); ctx.restore(); }
    if (this.dialog) {
      ctx.save(); ctx.fillStyle = 'rgba(0,0,0,.5)'; ctx.fillRect(0, 0, W, H);
      var bw = W * 0.78, bh = H * 0.32, bx = (W - bw) / 2, by = (H - bh) / 2; ctx.fillStyle = '#fff'; ctx.strokeStyle = '#222'; ctx.lineWidth = 4;
      if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(bx, by, bw, bh, 18); ctx.fill(); ctx.stroke(); } else { ctx.fillRect(bx, by, bw, bh); ctx.strokeRect(bx, by, bw, bh); }
      ctx.fillStyle = '#111'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; var fs2 = Math.round(Math.min(W, H) / 18); ctx.font = fs2 + 'px system-ui, sans-serif';
      var words = this.dialog.t.split(' '), line = '', lines = []; words.forEach(function (w) { var t = line ? line + ' ' + w : w; if (ctx.measureText(t).width > bw - 40 && line) { lines.push(line); line = w; } else line = t; }); lines.push(line);
      lines.slice(0, 5).forEach(function (l, j, all) { ctx.fillText(l, W / 2, H / 2 + (j - (all.length - 1) / 2) * fs2 * 1.3 - 8); });
      ctx.globalAlpha = 0.5; ctx.font = Math.round(fs2 * 0.6) + 'px system-ui, sans-serif'; ctx.fillText('tap to continue', W / 2, by + bh - 18); ctx.restore();
    }
  };

  // ---------------------------------------------------------------- 3D
  G.build3D = function () {
    var THREE = root.THREE, sc = this.sc, self = this;
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas3, antialias: true });
      this.renderer.shadowMap.enabled = this.game.settings ? this.game.settings.shadows !== false : true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }
    var world = new THREE.Scene(); this.world = world;
    world.background = new THREE.Color(this.sky);
    if (sc.fog > 0) world.fog = new THREE.Fog(this.sky, 5, 5 + 200 / num(sc.fog));
    this.hemi = new THREE.HemisphereLight('#ffffff', sc.groundColor || '#445533', num(sc.ambient == null ? 0.8 : sc.ambient)); world.add(this.hemi);
    var sun = new THREE.DirectionalLight('#ffffff', num(sc.sun == null ? 1.6 : sc.sun));
    sun.position.set(8, 14, 6); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    var cam = sun.shadow.camera; cam.left = -25; cam.right = 25; cam.top = 25; cam.bottom = -25; cam.far = 80;
    world.add(sun); this.sun = sun;
    if (sc.floor !== false) {
      var floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: sc.floorColor || '#6aa84f', roughness: 0.95 }));
      floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; world.add(floor); this.floorMesh = floor;
    }
    this.camera = new THREE.PerspectiveCamera(num(sc.fov || 60), this.game.width / this.game.height, 0.05, 1000);
    var c = sc.camera || {};
    this.camera.position.set(num(c.x != null ? c.x : 0), num(c.y != null ? c.y : 6), num(c.z != null ? c.z : 10));
    this.camera.lookAt(num(c.tx), num(c.ty), num(c.tz));
    this.camYaw = 0;
    this.each(function (o) { self.addMesh(o); });
  };
  /* three.js does not free geometry, materials and textures by itself. */
  G.disposeMesh = function (m) {
    if (!m || !m.traverse) return;
    m.traverse(function (n) {
      if (n.geometry) n.geometry.dispose();
      if (n.shadow && n.shadow.map) { n.shadow.map.dispose(); n.shadow.map = null; }
      var ms = n.material ? (Array.isArray(n.material) ? n.material : [n.material]) : [];
      ms.forEach(function (mt) { if (mt.map) mt.map.dispose(); mt.dispose(); });
    });
  };
  G.disposeWorld = function () {
    var w = this.world; this.world = null; if (!w) return;
    this.disposeMesh(w);
    this.each(function (o) { o.mesh = null; });
  };
  G.addMesh = function (o) { if (!S.is3D(o)) return; o.mesh = S.mesh3D(root.THREE, o, this.images); this.world.add(o.mesh); };
  G.pick3D = function (sx, sy) {
    var THREE = root.THREE, ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(sx / this.game.width * 2 - 1, -(sy / this.game.height * 2 - 1)), this.camera);
    var meshes = this.objs.filter(function (o) { return o.alive && o.mesh && o.visible !== false && o.mesh.visible && o.type !== 'light'; }).map(function (o) { return o.mesh; });
    var hit = ray.intersectObjects(meshes, true)[0];
    if (!hit) return null;
    var m = hit.object; while (m.parent && meshes.indexOf(m) < 0) m = m.parent;
    return this.objs.filter(function (o) { return o.mesh === m; })[0] || null;
  };
  G.draw3D = function () {
    var self = this, THREE = root.THREE;
    this.each(function (o) { if (o.mesh) S.sync3D(THREE, o.mesh, o, self.liveText(o), self.images); });
    var f = this.cam.follow && this.byId[this.cam.follow], camera = this.camera;
    if (f) {
      var mode = this.cam.mode, dist = num(this.cam.dist != null ? this.cam.dist : (this.sc.camera || {}).dist || 7), height = num(this.cam.height != null ? this.cam.height : (this.sc.camera || {}).height || 3.5);
      if (mode === 'first person') {
        var r = num(f.ry) * Math.PI / 180;
        camera.position.set(f.x, f.y + Math.abs(num(f.h || 1)) * 0.35, f.z);
        camera.lookAt(f.x + Math.sin(r), f.y + Math.abs(num(f.h || 1)) * 0.3, f.z + Math.cos(r));
        if (f.mesh) f.mesh.visible = false;
      } else if (mode === 'orbit') {
        this.cam.ang += num(this.cam.orbitSpeed) * RAD * (this.dt || 0.016);
        camera.position.set(f.x + Math.sin(this.cam.ang) * dist, f.y + height, f.z + Math.cos(this.cam.ang) * dist); camera.lookAt(f.x, f.y + 0.8, f.z);
      } else if (mode === 'top down') {
        camera.position.lerp(new THREE.Vector3(f.x, f.y + dist * 2, f.z + 0.01), 0.15); camera.lookAt(f.x, f.y, f.z);
      } else if (mode === 'third person') {
        var want = new THREE.Vector3(f.x, f.y + height, f.z + dist);
        camera.position.lerp(want, 1 - Math.pow(1 - this.cam.smooth, (this.dt || 0.016) * 60)); camera.lookAt(f.x, f.y + 0.8, f.z);
      }
      this.sun.position.set(f.x + 8, f.y + 14, f.z + 6); this.sun.target.position.set(f.x, f.y, f.z); this.sun.target.updateMatrixWorld();
    }
    // which way is "up the screen" on the ground: the way the camera looks (a top-down camera always looks towards -z)
    if (f && (this.cam.mode === 'top down' || this.cam.mode === 'third person')) this.camYaw = 0;   // these cameras always sit on the +z side of the target (their lag must not turn the controls)
    else { var dir = new THREE.Vector3(); camera.getWorldDirection(dir); this.camYaw = Math.hypot(dir.x, dir.z) > 0.01 ? Math.atan2(-dir.x, -dir.z) : 0; }
    var shook = null;
    if (this.shakeT > 0) { shook = new THREE.Vector3((Math.random() - 0.5) * num(this.shakeP) / 40, (Math.random() - 0.5) * num(this.shakeP) / 40, 0); camera.position.add(shook); }
    this.renderer.render(this.world, camera);
    if (shook) camera.position.sub(shook);
  };

  // ---------------------------------------------------------------- running
  G.start = function (sceneId) {
    var self = this, game = this.game;
    this.R = this.makeR();
    var c = this.canvas;
    c.width = game.width; c.height = game.height;
    this.ctx = c.getContext('2d');
    if (this.three) {
      // three.js draws on its own canvas, under the 2D one that carries the HUD.
      this.canvas3 = document.createElement('canvas'); this.canvas3.width = game.width; this.canvas3.height = game.height;
      this.canvas3.className = c.className; this.canvas3.style.cssText = c.style.cssText;
      if (c.parentNode) c.parentNode.insertBefore(this.canvas3, c); c.style.background = 'transparent';
    }
    var touch = game.settings && game.settings.touchControls || 'auto';
    this.canvas.style.cursor = 'default'; this.padsOn = touch === 'on' || (touch === 'auto' && ('ontouchstart' in root || (root.navigator && navigator.maxTouchPoints > 0)) && this.usesKeys());
    this.listen();
    try { this.load(sceneId || (game.settings && game.settings.startScene) || game.scenes[0].id); }
    catch (e) { this.stop(); throw e; }   // do not leave listeners and a canvas behind
    this.running = true;
    var last = performance.now(), acc = 0;
    function loop(now) {
      if (!self.running) return;
      var dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now; self.rtime += dt; var f0 = performance.now();
      self.fps = self.fps ? self.fps * 0.95 + (dt > 0 ? 1 / dt : 60) * 0.05 : 60;
      // a mistake inside a frame is reported (once) but must not freeze the game
      try {
        if (!self.ended) self.update(dt * self.timeScale);
        if (self.nextScene) { var next = self.nextScene; self.nextScene = null; self.load(next); }
        if (self.three) self.draw3D();
        self.draw2D(self.ctx);
      } catch (e) { self.err(null, e); self.nextScene = null; }
      var took = performance.now() - f0;
      if (took > 120 && !self.errors.slowframe) { self.errors.slowframe = 1; self.log('A frame took ' + Math.round(took) + ' ms. Something in the game is slow (too many objects, a heavy loop, or a long JavaScript block).', 'info'); }
      if (self.running) self.raf = requestAnimationFrame(loop);
      void acc;
    }
    this.raf = requestAnimationFrame(loop);
    return this;
  };
  G.stop = function () {
    this.running = false; cancelAnimationFrame(this.raf); this.unlisten(); S.stopSounds(); this.music = null;
    if (this.onTilt) { try { root.removeEventListener('deviceorientation', this.onTilt); } catch (e) {} this.onTilt = null; this.tilt = null; }
    if (this.world) this.disposeWorld();
    if (this.renderer) { this.renderer.dispose(); try { this.renderer.forceContextLoss(); } catch (e) {} this.renderer = null; }
    if (this.canvas3 && this.canvas3.parentNode) this.canvas3.parentNode.removeChild(this.canvas3);
    this.canvas3 = null;
  };


  // ================================================================ how the new blocks run
  S.IMPL = {};   // instant blocks:  function (me, o, A, a, b, need) { this = the game }
  S.GEN = {};    // blocks that take time (or hold blocks):  function* (me, o, A, a, b)
  var I = S.IMPL, GN = S.GEN;
  var RAD = Math.PI / 180;
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function yes(v) { return String(v) === 'yes' || String(v) === 'on' || String(v) === 'show' || String(v) === 'enable'; }
  function rgbToHsl(c) {
    var x = hex(c), r = x[0] / 255, g = x[1] / 255, b = x[2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), h = 0, s = 0, l = (mx + mn) / 2;
    if (mx !== mn) {
      var d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
      h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60;
    }
    return [h, s, l];
  }
  function hslToHex(h, s, l) {
    h = ((h % 360) + 360) % 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1);
    var k = function (n) { return (n + h / 30) % 12; }, a = s * Math.min(l, 1 - l), f = function (n) { return l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))); };
    return toHex([f(0) * 255, f(8) * 255, f(4) * 255]);
  }
  S.hsl = hslToHex;
  function ownKeysOf(o) { return Object.keys(o || {}); }
  function parsePoints(text) {
    return String(text).trim().split(/\s+/).filter(Boolean).map(function (p) { var m = p.split(','); return { x: num(m[0]), y: num(m[1]) }; });
  }
  function noise1(x) {
    var i = Math.floor(x), f = x - i, h = function (n) { var s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
    var u = f * f * (3 - 2 * f); return h(i) * (1 - u) + h(i + 1) * u;
  }
  function noise2(x, y) {
    var ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, h = function (a, b) { var s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
    var ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    return (h(ix, iy) * (1 - ux) + h(ix + 1, iy) * ux) * (1 - uy) + (h(ix, iy + 1) * (1 - ux) + h(ix + 1, iy + 1) * ux) * uy;
  }
  S.noise = function (x, y) { return y == null ? noise1(num(x)) : noise2(num(x), num(y)); };

  // ---------------------------------------------------------------- extra sounds
  S.sfx2 = function (kind) {
    var B = S.beep, later = function (ms, fn) { setTimeout(fn, ms); };
    switch (kind) {
      case 'blip': B(880, 0.06, 'square'); break;
      case 'pickup': B(660, 0.07, 'square'); later(60, function () { B(990, 0.14, 'square'); }); break;
      case 'shoot': B(900, 0.2, 'sawtooth', 120); break;
      case 'bounce': B(180, 0.18, 'sine', 420); break;
      case 'step': B(110, 0.05, 'triangle', 70); break;
      case 'whoosh': S.noise2(0.3, 'wind'); break;
      case 'alarm': [0, 220].forEach(function (d) { later(d, function () { B(880, 0.18, 'square'); }); }); break;
      case 'win': [523, 659, 784, 1047, 1319].forEach(function (f, i) { later(i * 90, function () { B(f, 0.2, 'triangle'); }); }); break;
      case 'lose': [440, 392, 349, 262].forEach(function (f, i) { later(i * 140, function () { B(f, 0.25, 'sawtooth'); }); }); break;
      case 'powerdown': B(600, 0.5, 'square', 80); break;
      case 'error': B(140, 0.12, 'square'); later(130, function () { B(110, 0.2, 'square'); }); break;
      case 'spring': B(250, 0.3, 'sine', 900); break;
      case 'heal': [523, 659, 784].forEach(function (f, i) { later(i * 80, function () { B(f, 0.18, 'sine'); }); }); break;
      case 'teleport': B(1200, 0.35, 'sine', 200); later(120, function () { B(200, 0.3, 'sine', 1200); }); break;
      default: throw new Error('there is no effect called ' + kind);
    }
  };
  S.noise2 = function (secs, kind) {
    var a = ac(); if (!a) return;
    secs = clamp(num(secs) || 0.3, 0.02, 10);
    var len = Math.max(1, Math.floor(a.sampleRate * secs)), buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0), last = 0;
    for (var i = 0; i < len; i++) {
      var w = Math.random() * 2 - 1, e = kind === 'crash' ? Math.pow(1 - i / len, 3) : Math.sin(Math.PI * i / len);
      if (kind === 'wind' || kind === 'rumble') { last = last + (w - last) * (kind === 'rumble' ? 0.02 : 0.12); w = last * (kind === 'rumble' ? 6 : 3); }
      d[i] = w * e * 0.6;
    }
    var s = a.createBufferSource(), g = a.createGain(); g.gain.value = 0.5; s.buffer = buf; s.connect(g); g.connect(master); s.start(); keep(s);
  };
  S.drum = function (kind) {
    var a = ac(); if (!a) return;
    if (kind === 'kick') S.beep(150, 0.18, 'sine', 40);
    else if (kind === 'tom') S.beep(220, 0.2, 'sine', 90);
    else if (kind === 'snare') { S.noise2(0.14, 'crash'); S.beep(220, 0.08, 'triangle'); }
    else if (kind === 'clap') { S.noise2(0.05, 'crash'); setTimeout(function () { S.noise2(0.08, 'crash'); }, 35); }
    else S.noise2(0.04, 'crash');
  };
  var loops = {};
  S.playSound2 = function (game, id, rate, loop) {
    var a = ac(); if (!a) return;
    var asset = (game.assets || []).filter(function (x) { return x.id === id; })[0]; if (!asset) throw new Error('pick a sound first');
    function go(buf) {
      var s = a.createBufferSource(); s.buffer = buf; s.playbackRate.value = clamp(rate / 100, 0.1, 4); s.loop = !!loop; s.connect(master); s.start(); keep(s);
      if (loop) { if (loops[id]) { try { loops[id].stop(); } catch (e) {} } loops[id] = s; }
    }
    if (sounds[id]) return go(sounds[id]);
    try {
      var bin = atob(asset.data.split(',')[1]), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var pr = a.decodeAudioData(bytes.buffer, function (buf) { sounds[id] = buf; go(buf); }, function () {}); if (pr && pr.catch) pr.catch(function () {});
    } catch (e) { /* not a sound */ }
  };
  S.stopLoop = function (id) { if (loops[id]) { try { loops[id].stop(); } catch (e) {} delete loops[id]; } };
  S.getVolume = function () { return volume; };

  // ---------------------------------------------------------------- game helpers
  G.argsOf = function (b) {
    var spec = (S.OPS[b.op] || {}).args || {}, a = {}, k;
    for (k in spec) a[k] = spec[k][1];
    for (k in (b.a || {})) if (b.a[k] != null) a[k] = b.a[k];
    return a;
  };
  /* The ground plane: x and y in 2D, x and z in 3D. */
  G.gx = function (o) { return num(o.x); };
  G.gy = function (o) { return this.three ? num(o.z) : num(o.y); };
  G.setGY = function (o, v) { if (this.three) o.z = v; else o.y = v; };
  G.nearest = function (me, name) {
    var best = null, bd = 1e18, list = this.findAll(name, me), self = this;
    list.forEach(function (q) { var d = Math.hypot(q.x - me.x, q.y - me.y, self.three ? num(q.z) - num(me.z) : 0); if (d < bd) { bd = d; best = q; } });
    return best;
  };
  G.listOf = function (me, name) {
    name = String(name || 'items'); var v = this.getVar(me, name);
    if (!Array.isArray(v)) { v = []; this.setVar(me, name, v); }
    return v;
  };
  G.timerOf = function (name) { name = String(name); return this.tm[name] || (this.tm[name] = { left: 0, dur: 0, run: false, done: false, up: 0, watch: false }); };
  G.sees = function (me, t, range) {
    if (!me || !t) return false;
    var x0 = me.x, y0 = this.gy(me), x1 = t.x, y1 = this.gy(t), dist = Math.hypot(x1 - x0, y1 - y0);
    if (range != null && dist > range) return false;
    var self = this, three = this.three, solids = this.solids(me).filter(function (s) { return s !== t; });
    for (var i = 0; i < solids.length; i++) {
      var s = solids[i], l, r, tp, bt;
      if (three) { var B = this.box(s); if (B.y1 < me.y - 0.5 || B.y0 > me.y + 1.5) continue; l = B.x0; r = B.x1; tp = B.z0; bt = B.z1; }
      else { var R = this.rect(s); l = R.l; r = R.r; tp = R.t; bt = R.b; }
      // does the segment cross this box? (slab test)
      var dx = x1 - x0, dy = y1 - y0, tmin = 0, tmax = 1, ok = true;
      [[dx, x0, l, r], [dy, y0, tp, bt]].forEach(function (e) {
        if (!ok) return;
        if (Math.abs(e[0]) < 1e-9) { if (e[1] < e[2] || e[1] > e[3]) ok = false; return; }
        var t1 = (e[2] - e[1]) / e[0], t2 = (e[3] - e[1]) / e[0]; if (t1 > t2) { var q = t1; t1 = t2; t2 = q; }
        tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2); if (tmin > tmax) ok = false;
      });
      if (ok) return false;
    }
    return true;
  };
  G.screenPos = function (at) {
    if (this.three && S.is3D(at) && this.camera) {
      var v = new root.THREE.Vector3(num(at.x), num(at.y), num(at.z)).project(this.camera);
      if (v.z > 1) return null;
      return { x: (v.x + 1) / 2 * this.game.width, y: (1 - v.y) / 2 * this.game.height, hud: true };
    }
    return { x: at.x, y: at.y, hud: this.three || this.isHud(at) };
  };
  /* The one place particles are made. opts: dir (degrees, or none = any), spread, speed, life, size, g (gravity), shape, text, color2, up */
  G.puff = function (at, n, color, opts) {
    opts = opts || {}; var sp = this.screenPos(at); if (!sp) return;
    for (var i = 0; i < n && this.particles.length < 3000; i++) {
      var spread = opts.spread == null ? 360 : opts.spread, base = opts.dir == null ? Math.random() * 360 : opts.dir + (Math.random() - 0.5) * spread;
      var a = base * RAD, s = (opts.speed || 200) * (0.3 + Math.random() * 0.9);
      this.particles.push({ x: sp.x, y: sp.y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - (opts.up || 0), life: (opts.life || 0.8) * (0.6 + Math.random() * 0.8), age: 0,
        size: (opts.size || 5) * (0.6 + Math.random() * 0.8), color: Array.isArray(opts.colors) ? opts.colors[i % opts.colors.length] : color, color2: opts.color2, g: opts.g == null ? 400 : opts.g,
        shape: opts.shape || 'dot', text: opts.text, hud: sp.hud, grow: opts.grow });
    }
  };
  G.cloneOf = function (srcName, me, props) {
    var src = this.find(srcName || 'me', me); if (!src || src.mouse) throw new Error('there is nothing called ' + srcName + ' to copy');
    if (this.objs.filter(function (q) { return q.alive; }).length > 1500) throw new Error('that is too many clones (1500)');
    var base = src._src || src, now = {};
    ['x', 'y', 'z', 'rot', 'rx', 'ry', 'rz', 'color', 'sx', 'sy', 'sz', 'w', 'h', 'd', 'visible', 'opacity', 'text', 'image', 'body', 'speed', 'emissive'].forEach(function (k) { if (src[k] !== undefined) now[k] = src[k]; });
    var c = this.add(Object.assign({}, base, now), true, src, base);
    c.vars = copy(src.vars); c.vx = src.vx; c.vy = src.vy; c.vz = src.vz; c.name = src.name;
    if (props) Object.keys(props).forEach(function (k) { c[k] = props[k]; });
    this.fire(c, 'clone');
    return c;
  };
  /* tween some properties of any object (or the camera) over time */
  G.tweenObj = function* (obj, to, secs, ease) {
    var from = {}, k;
    for (k in to) from[k] = num(obj[k] == null ? (k[0] === 's' && k.length === 2 ? 1 : 0) : obj[k]);
    var ez = S.EASE[ease] || S.EASE.inout, t0 = this.time, d = Math.max(0.001, num(secs));
    while (this.time - t0 < d) { var u = ez((this.time - t0) / d); for (k in to) obj[k] = from[k] + (to[k] - from[k]) * u; yield; }
    for (k in to) obj[k] = to[k];
  };
  G.waitReal = function* (secs) { var until = this.rtime + num(secs); while (this.rtime < until) yield; };
  G.goScene = function (id) {
    if (!this.game.scenes.some(function (q) { return q.id === id; })) throw new Error('that scene does not exist');
    this.nextScene = id;
  };
  G.sceneIndex = function () { var id = this.sc.id; return this.game.scenes.map(function (s) { return s.id; }).indexOf(id); };
  G.setFilters = function () {
    var f = this.filters || {}, text = Object.keys(f).map(function (k) { var v = f[k]; return k + '(' + v + (k === 'blur' ? 'px' : k === 'hue-rotate' ? 'deg' : '%') + ')'; }).join(' ');
    [this.canvas, this.canvas3].forEach(function (c) { if (c) c.style.filter = text; });
  };
  G.lineCells = null;
  /* A* over a grid of the ground: finds a way round the solid objects. Returns points {x, y} or null. */
  G.findPath = function (o, tx, ty) {
    var three = this.three, W = three ? 200 : this.game.width, H = three ? 200 : this.game.height, cs = three ? 1 : 24;
    var ox = three ? -100 : 0, oy = three ? -100 : 0, cols = Math.ceil(W / cs), rows = Math.ceil(H / cs);
    var half = Math.min(Math.abs(num(o.w) * num(o.sx == null ? 1 : o.sx)), Math.abs(num(three ? o.d : o.h) * num(o.sz == null ? (o.sy == null ? 1 : o.sy) : o.sz))) * 0.4, self = this;
    var blocks = this.solids(o).map(function (s) {
      if (three) { var B = self.box(s); return { l: B.x0, r: B.x1, t: B.z0, b: B.z1 }; }
      return self.rect(s);
    });
    var blocked = function (cx, cy) {
      if (Math.abs(cx - sx) <= 1 && Math.abs(cy - sy) <= 1) return false;   // wherever it stands now is free
      var px = ox + cx * cs + cs / 2, py = oy + cy * cs + cs / 2;
      for (var i = 0; i < blocks.length; i++) { var q = blocks[i]; if (px > q.l - half && px < q.r + half && py > q.t - half && py < q.b + half) return true; }
      return false;
    };
    var sx = clamp(Math.floor((this.gx(o) - ox) / cs), 0, cols - 1), sy = clamp(Math.floor((this.gy(o) - oy) / cs), 0, rows - 1);
    var gx = clamp(Math.floor((tx - ox) / cs), 0, cols - 1), gy = clamp(Math.floor((ty - oy) / cs), 0, rows - 1);
    if (blocked(gx, gy)) { // aim for the nearest free cell
      var found = false;
      for (var rad = 1; rad < 8 && !found; rad++) for (var ax = -rad; ax <= rad && !found; ax++) for (var ay = -rad; ay <= rad && !found; ay++) {
        var nx = gx + ax, ny = gy + ay; if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && !blocked(nx, ny)) { gx = nx; gy = ny; found = true; }
      }
      if (!found) return null;
    }
    var key = function (cx, cy) { return cy * cols + cx; }, open = [{ x: sx, y: sy, g: 0, f: 0 }], came = {}, gs = {}, closed = {}, steps = 0;
    gs[key(sx, sy)] = 0;
    while (open.length && steps++ < 5000) {
      var bi = 0; for (var i = 1; i < open.length; i++) if (open[i].f < open[bi].f) bi = i;
      var cur = open.splice(bi, 1)[0], ck = key(cur.x, cur.y); if (closed[ck]) continue; closed[ck] = 1;
      if (cur.x === gx && cur.y === gy) {
        var pts = [], k = ck;
        while (k !== undefined) { pts.unshift({ x: ox + (k % cols) * cs + cs / 2, y: oy + Math.floor(k / cols) * cs + cs / 2 }); k = came[k]; }
        pts.shift(); pts.push({ x: tx, y: ty }); return pts;
      }
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        var nx2 = cur.x + dx, ny2 = cur.y + dy; if (nx2 < 0 || ny2 < 0 || nx2 >= cols || ny2 >= rows) continue;
        if (blocked(nx2, ny2) || (dx && dy && (blocked(cur.x + dx, cur.y) || blocked(cur.x, cur.y + dy)))) continue;
        var nk = key(nx2, ny2), ng = cur.g + (dx && dy ? 1.414 : 1);
        if (gs[nk] == null || ng < gs[nk]) { gs[nk] = ng; came[nk] = ck; open.push({ x: nx2, y: ny2, g: ng, f: ng + Math.hypot(gx - nx2, gy - ny2) }); }
      }
    }
    return null;
  };
  /* walk an object to a point on the ground, one frame at a time; true when it has arrived */
  G.walkStep = function (o, tx, ty, speed) {
    var dx = tx - this.gx(o), dy = ty - this.gy(o), d = Math.hypot(dx, dy), st = num(speed) * (this.dt || 0.016);
    if (d <= st || d < 0.0001) { o.x = tx; this.setGY(o, ty); return true; }
    o.x += dx / d * st; this.setGY(o, this.gy(o) + dy / d * st); return false;
  };

  // ================================================================ more functions for expressions
  var XF = S.XF = {};      // name -> function (game, me, ...args)
  S.FUNC_CAT = {};
  function F(name, cat, doc, impl) { S.FUNCS[name] = doc; S.FUNC_CAT[name] = cat; if (impl) XF[name] = impl; }
  ['random', 'randint', 'chance', 'choose', 'abs', 'min', 'max', 'round', 'floor', 'ceil', 'sqrt', 'pow', 'sin', 'cos', 'tan', 'atan2', 'clamp', 'lerp', 'sign', 'mod', 'dist'].forEach(function (k) { S.FUNC_CAT[k] = 'math'; });
  ['key', 'mouseDown', 'touching', 'distance', 'angleTo', 'xOf', 'yOf', 'zOf', 'varOf', 'count', 'exists', 'onGround', 'isClone'].forEach(function (k) { S.FUNC_CAT[k] = 'sense'; });
  ['str', 'num', 'len', 'join', 'upper', 'lower', 'contains', 'fmt'].forEach(function (k) { S.FUNC_CAT[k] = 'text'; });
  S.FUNC_CAT.load = 'save';
  // the old functions already live inside makeR; these are new
  XF.random = function (g, me, a, b) { a = num(a); b = b == null ? 1 : num(b); return a + Math.random() * (b - a); };
  XF.randint = function (g, me, a, b) { a = Math.ceil(num(a)); b = Math.floor(num(b)); if (b < a) { var t = a; a = b; b = t; } return a + Math.floor(Math.random() * (b - a + 1)); };
  XF.choose = function (g, me) { var xs = [].slice.call(arguments, 2); return xs[Math.floor(Math.random() * xs.length)]; };
  var list = function (g, me, n) { var v = g.getVar(me, String(n)); return Array.isArray(v) ? v : []; };
  var rad = function (d) { return num(d) * RAD; };

  // math
  F('asin', 'math', 'asin(n) - inverse sine, in degrees', function (g, me, n) { return Math.asin(clamp(num(n), -1, 1)) / RAD; });
  F('acos', 'math', 'acos(n) - inverse cosine, in degrees', function (g, me, n) { return Math.acos(clamp(num(n), -1, 1)) / RAD; });
  F('atan', 'math', 'atan(n) - inverse tangent, in degrees', function (g, me, n) { return Math.atan(num(n)) / RAD; });
  F('exp', 'math', 'exp(n) - e to the power n', function (g, me, n) { return Math.exp(num(n)); });
  F('ln', 'math', 'ln(n) - natural logarithm', function (g, me, n) { n = num(n); return n > 0 ? Math.log(n) : 0; });
  F('log10', 'math', 'log10(n) - logarithm base 10', function (g, me, n) { n = num(n); return n > 0 ? Math.log10(n) : 0; });
  F('hypot', 'math', 'hypot(a, b) - length of the diagonal', function (g, me, a, b) { return Math.hypot(num(a), num(b)); });
  F('trunc', 'math', 'trunc(n) - drop the decimals', function (g, me, n) { return Math.trunc(num(n)); });
  F('fract', 'math', 'fract(n) - only the decimals', function (g, me, n) { n = num(n); return n - Math.floor(n); });
  F('cbrt', 'math', 'cbrt(n) - cube root', function (g, me, n) { return Math.cbrt(num(n)); });
  F('radians', 'math', 'radians(deg) - degrees to radians', function (g, me, d) { return rad(d); });
  F('degrees', 'math', 'degrees(rad) - radians to degrees', function (g, me, r) { return num(r) / RAD; });
  F('smoothstep', 'math', 'smoothstep(lo, hi, n) - 0 to 1 with soft ends', function (g, me, lo, hi, n) { lo = num(lo); hi = num(hi); var t = clamp((num(n) - lo) / ((hi - lo) || 1), 0, 1); return t * t * (3 - 2 * t); });
  F('remap', 'math', 'remap(n, a, b, c, d) - move n from range a..b to range c..d', function (g, me, n, a, b, c, d) { a = num(a); b = num(b); return num(c) + (num(n) - a) / ((b - a) || 1) * (num(d) - num(c)); });
  F('wrap', 'math', 'wrap(n, lo, hi) - loop n around between lo and hi', function (g, me, n, lo, hi) { lo = num(lo); var r = num(hi) - lo; return r > 0 ? lo + (((num(n) - lo) % r) + r) % r : lo; });
  F('approach', 'math', 'approach(a, b, step) - move a towards b by at most step', function (g, me, a, b, s) { a = num(a); b = num(b); s = Math.abs(num(s)); return Math.abs(b - a) <= s ? b : a + (b > a ? s : -s); });
  F('pingpong', 'math', 'pingpong(t, len) - bounces between 0 and len', function (g, me, t, len) { len = Math.abs(num(len)) || 1; var m = ((num(t) % (len * 2)) + len * 2) % (len * 2); return m > len ? len * 2 - m : m; });
  F('angleDiff', 'math', 'angleDiff(a, b) - shortest turn from a to b, in degrees', function (g, me, a, b) { return ((num(b) - num(a) + 540) % 360 + 360) % 360 - 180; });
  F('lerpAngle', 'math', 'lerpAngle(a, b, t) - blend two angles the short way', function (g, me, a, b, t) { var d = ((num(b) - num(a) + 540) % 360 + 360) % 360 - 180; return num(a) + d * num(t); });
  F('avg', 'math', 'avg(a, b, ...) - the average', function (g, me) { var x = [].slice.call(arguments, 2).map(num); return x.length ? x.reduce(function (p, c) { return p + c; }, 0) / x.length : 0; });
  F('sum', 'math', 'sum(a, b, ...) - add them all', function (g, me) { return [].slice.call(arguments, 2).map(num).reduce(function (p, c) { return p + c; }, 0); });
  F('between', 'math', 'between(n, lo, hi) - is n in that range?', function (g, me, n, lo, hi) { n = num(n); return n >= Math.min(num(lo), num(hi)) && n <= Math.max(num(lo), num(hi)); });
  F('isEven', 'math', 'isEven(n)', function (g, me, n) { return Math.floor(num(n)) % 2 === 0; });
  F('isOdd', 'math', 'isOdd(n)', function (g, me, n) { return Math.abs(Math.floor(num(n)) % 2) === 1; });
  F('factorial', 'math', 'factorial(n) - 1 x 2 x ... x n', function (g, me, n) { n = clamp(Math.floor(num(n)), 0, 170); var r = 1; for (var i = 2; i <= n; i++) r *= i; return r; });
  F('gcd', 'math', 'gcd(a, b) - biggest number that divides both', function (g, me, a, b) { a = Math.abs(Math.floor(num(a))); b = Math.abs(Math.floor(num(b))); while (b) { var t = b; b = a % b; a = t; } return a; });
  F('snap', 'math', 'snap(n, step) - round to the nearest step', function (g, me, n, s) { s = num(s) || 1; return Math.round(num(n) / s) * s; });
  F('noise', 'math', 'noise(x, y) - smooth random between 0 and 1', function (g, me, x, y) { return S.noise(x, y); });
  F('gauss', 'math', 'gauss(mean, spread) - a bell-curve random number', function (g, me, m, s) { var u = 1 - Math.random(), v = Math.random(); return num(m) + num(s) * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); });
  F('srandom', 'math', 'srandom(seed) - the same 0..1 number for the same seed', function (g, me, seed) { var s = Math.sin(num(seed) * 12.9898 + 78.233) * 43758.5453; return s - Math.floor(s); });
  F('pct', 'math', 'pct(a, b) - a as a percentage of b', function (g, me, a, b) { b = num(b); return b ? num(a) / b * 100 : 0; });
  F('wave', 'math', 'wave(speed, amp) - swings between -amp and amp, speed times a second', function (g, me, sp, amp) { return Math.sin(g.time * num(sp) * Math.PI * 2) * num(amp == null ? 1 : amp); });
  F('ease', 'math', 'ease("outQuad", t) - shape t (0 to 1) with an easing curve', function (g, me, name, t) { var f = S.EASE[String(name)] || S.EASE.linear; return f(clamp(num(t), 0, 1)); });
  F('dice', 'math', 'dice(n, sides) - total of rolling n dice', function (g, me, n, s) { var t = 0; n = clamp(Math.floor(num(n)), 0, 1000); s = Math.max(1, Math.floor(num(s))); for (var i = 0; i < n; i++) t += 1 + Math.floor(Math.random() * s); return t; });
  F('coinFlip', 'math', 'coinFlip() - true or false', function () { return Math.random() < 0.5; });
  F('randomSign', 'math', 'randomSign() - 1 or -1', function () { return Math.random() < 0.5 ? -1 : 1; });
  F('shuffleWord', 'text', 'shuffleWord(text) - mix up the letters', function (g, me, t) { var a = String(t).split(''); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), x = a[i]; a[i] = a[j]; a[j] = x; } return a.join(''); });

  // text
  F('substr', 'text', 'substr(text, from, to) - letters from..to (count from 1)', function (g, me, t, a, b) { return String(t).slice(Math.max(1, Math.floor(num(a))) - 1, Math.floor(num(b))); });
  F('replace', 'text', 'replace(text, old, new) - swap every old part for new', function (g, me, t, a, b) { return String(t).split(String(a)).join(String(b)); });
  F('trim', 'text', 'trim(text) - remove spaces at the ends', function (g, me, t) { return String(t).trim(); });
  F('repeat', 'text', 'repeat(text, n) - n copies', function (g, me, t, n) { return String(t).repeat(clamp(Math.floor(num(n)), 0, 500)); });
  F('pad', 'text', 'pad(n, width) - 7 becomes 007', function (g, me, n, w) { var s = String(Math.floor(num(n))); while (s.length < num(w) && s.length < 40) s = '0' + s; return s; });
  F('startsWith', 'text', 'startsWith(text, part)', function (g, me, t, p) { return String(t).indexOf(String(p)) === 0; });
  F('endsWith', 'text', 'endsWith(text, part)', function (g, me, t, p) { t = String(t); p = String(p); return t.length >= p.length && t.slice(t.length - p.length) === p; });
  F('indexOf', 'text', 'indexOf(text, part) - place of part (from 1, 0 if not there)', function (g, me, t, p) { return String(t).indexOf(String(p)) + 1; });
  F('charAt', 'text', 'charAt(text, n) - the nth letter', function (g, me, t, n) { return String(t).charAt(Math.floor(num(n)) - 1); });
  F('reverse', 'text', 'reverse(text) - backwards', function (g, me, t) { return String(t).split('').reverse().join(''); });
  F('capitalize', 'text', 'capitalize(text) - first letter big', function (g, me, t) { t = String(t); return t.charAt(0).toUpperCase() + t.slice(1); });
  F('words', 'text', 'words(text) - how many words', function (g, me, t) { return String(t).trim() === '' ? 0 : String(t).trim().split(/\s+/).length; });
  F('commas', 'text', 'commas(n) - 1234567 becomes 1,234,567', function (g, me, n) { return String(Math.round(num(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ','); });
  F('clock', 'text', 'clock(seconds) - 125 becomes 2:05', function (g, me, s) { s = Math.max(0, Math.floor(num(s))); var m = Math.floor(s / 60), r = s % 60; return m + ':' + (r < 10 ? '0' : '') + r; });
  F('ordinal', 'text', 'ordinal(n) - 1st, 2nd, 3rd', function (g, me, n) { n = Math.floor(num(n)); var v = n % 100, s = ['th', 'st', 'nd', 'rd']; return n + (s[(v - 20) % 10] || s[v] || s[0]); });
  F('isEmpty', 'text', 'isEmpty(text)', function (g, me, t) { return String(t).trim() === ''; });
  F('splitPart', 'text', 'splitPart(text, sep, n) - the nth piece (from 1)', function (g, me, t, sep, n) { return String(t).split(String(sep))[Math.floor(num(n)) - 1] || ''; });

  // lists (a list is a variable made with the list blocks)
  F('listLen', 'list', 'listLen("items") - how many items', function (g, me, n) { return list(g, me, n).length; });
  F('listGet', 'list', 'listGet("items", 1) - the item at that place (from 1)', function (g, me, n, i) { var v = list(g, me, n)[Math.floor(num(i)) - 1]; return v === undefined ? 0 : v; });
  F('listHas', 'list', 'listHas("items", v) - is v in the list?', function (g, me, n, v) { return list(g, me, n).indexOf(v) >= 0; });
  F('listIndex', 'list', 'listIndex("items", v) - its place from 1, or 0', function (g, me, n, v) { return list(g, me, n).indexOf(v) + 1; });
  F('listJoin', 'list', 'listJoin("items", ", ") - all items as one text', function (g, me, n, sep) { return list(g, me, n).map(S.fmt).join(sep == null ? ', ' : String(sep)); });
  F('listSum', 'list', 'listSum("items") - add the numbers up', function (g, me, n) { return list(g, me, n).reduce(function (p, c) { return p + num(c); }, 0); });
  F('listMax', 'list', 'listMax("items") - biggest number', function (g, me, n) { var l = list(g, me, n).map(num); return l.length ? Math.max.apply(null, l) : 0; });
  F('listMin', 'list', 'listMin("items") - smallest number', function (g, me, n) { var l = list(g, me, n).map(num); return l.length ? Math.min.apply(null, l) : 0; });
  F('listAvg', 'list', 'listAvg("items") - the average', function (g, me, n) { var l = list(g, me, n).map(num); return l.length ? l.reduce(function (p, c) { return p + c; }, 0) / l.length : 0; });
  F('listRandom', 'list', 'listRandom("items") - a random item', function (g, me, n) { var l = list(g, me, n); return l.length ? l[Math.floor(Math.random() * l.length)] : 0; });
  F('listFirst', 'list', 'listFirst("items")', function (g, me, n) { var l = list(g, me, n); return l.length ? l[0] : 0; });
  F('listLast', 'list', 'listLast("items")', function (g, me, n) { var l = list(g, me, n); return l.length ? l[l.length - 1] : 0; });

  // sensing
  F('nearestDist', 'sense', 'nearestDist("#tag") - how far the nearest one is', function (g, me, n) { var t = me && g.nearest(me, n); return t ? Math.hypot(t.x - me.x, t.y - me.y, g.three ? num(t.z) - num(me.z) : 0) : 99999; });
  F('nearestX', 'sense', 'nearestX("#tag") - x of the nearest one', function (g, me, n) { var t = me && g.nearest(me, n); return t ? t.x : 0; });
  F('nearestY', 'sense', 'nearestY("#tag") - y of the nearest one', function (g, me, n) { var t = me && g.nearest(me, n); return t ? t.y : 0; });
  F('keyPressed', 'sense', 'keyPressed("Space") - went down this frame?', function (g, me, k) { return !!g.pressed[kn(k)]; });
  F('keyReleased', 'sense', 'keyReleased("Space") - came up this frame?', function (g, me, k) { return !!g.released[kn(k)]; });
  F('speed', 'sense', 'speed() - how fast I am moving', function (g, me) { return me ? Math.hypot(num(me.vx), num(g.three ? me.vz : me.vy)) * (g.three ? 1 : 1) : 0; });
  F('heading', 'sense', 'heading() - the direction I am moving, in degrees', function (g, me) { return me ? Math.atan2(num(g.three ? me.vz : me.vy), num(me.vx)) / RAD : 0; });
  F('pointerOver', 'sense', 'pointerOver() - is the pointer on me?', function (g, me) { return !!(me && !me.stage && (g.isHud(me) ? g.contains(me, g.mouse.sx, g.mouse.sy) : g.contains(me, g.mouse.x, g.mouse.y))); });
  F('onScreen', 'sense', 'onScreen() - am I inside the screen?', function (g, me) { if (!me || me.stage) return false; var R = g.rect(me); return R.r > 0 && R.l < g.game.width && R.b > 0 && R.t < g.game.height; });
  F('hasTag', 'sense', 'hasTag("enemy") - do I have that tag?', function (g, me, t) { return !!me && tags(me).indexOf(' ' + String(t).replace(/#/g, '') + ' ') >= 0; });
  F('inside', 'sense', 'inside(px, py, x, y, w, h) - is a point in a box?', function (g, me, px, py, x, y, w, h) { return Math.abs(num(px) - num(x)) <= num(w) / 2 && Math.abs(num(py) - num(y)) <= num(h) / 2; });
  F('distBetween', 'sense', 'distBetween("A", "B") - distance between two objects', function (g, me, a, b) { var p = g.find(a, me), q = g.find(b, me); return p && q ? Math.hypot(p.x - q.x, p.y - q.y, g.three ? num(p.z) - num(q.z) : 0) : 0; });
  F('angleBetween', 'sense', 'angleBetween("A", "B") - direction from A to B', function (g, me, a, b) { var p = g.find(a, me), q = g.find(b, me); return p && q ? Math.atan2(q.y - p.y, q.x - p.x) / RAD : 0; });
  F('canSee', 'sense', 'canSee("Name", range) - clear line to it, nothing solid between?', function (g, me, n, r) { return g.sees(me, g.find(n, me), r == null ? null : num(r)); });
  F('inRange', 'sense', 'inRange("Name", r) - is it within r of me?', function (g, me, n, r) { var t = g.find(n, me); return !!(t && me && Math.hypot(t.x - me.x, t.y - me.y, g.three ? num(t.z) - num(me.z) : 0) <= num(r)); });
  F('facing', 'sense', 'facing("Name", tolerance) - am I pointing at it (degrees)?', function (g, me, n, tol) { var t = g.find(n, me); if (!t || !me) return false; var want = Math.atan2(t.y - me.y, t.x - me.x) / RAD; return Math.abs(((want - num(me.rot) + 540) % 360 + 360) % 360 - 180) <= num(tol == null ? 15 : tol); });
  F('touchingCount', 'sense', 'touchingCount("#tag") - how many of them I touch', function (g, me, w) { if (!me || me.stage) return 0; var l = g.findAll(w, me), n = 0; l.forEach(function (q) { if (q.visible !== false && g.overlap(me, q)) n++; }); return n; });
  F('tiltX', 'sense', 'tiltX() - phone tilt left/right, about -90..90', function (g) { g.tiltOn(); return g.tilt.x; });
  F('tiltY', 'sense', 'tiltY() - phone tilt forward/back, about -90..90', function (g) { g.tiltOn(); return g.tilt.y; });
  F('isTouch', 'sense', 'isTouch() - is this a touch screen?', function () { return !!(root.navigator && navigator.maxTouchPoints > 0); });
  F('sceneNumber', 'sense', 'sceneNumber() - which scene this is (from 1)', function (g) { return g.sceneIndex() + 1; });
  F('sceneCount', 'sense', 'sceneCount() - how many scenes there are', function (g) { return g.game.scenes.length; });

  // colours
  F('rgb', 'looks', 'rgb(r, g, b) - a colour from 0..255 values', function (g, me, r, gg, b) { return toHex([num(r), num(gg), num(b)]); });
  F('hsl', 'looks', 'hsl(h, s, l) - a colour: hue 0..360, s and l 0..100', function (g, me, h, s, l) { return hslToHex(num(h), num(s) / 100, num(l) / 100); });
  F('mixColor', 'looks', 'mixColor(a, b, t) - blend two colours, t 0..1', function (g, me, a, b, t) { return S.mixColor(a, b, clamp(num(t), 0, 1)); });
  F('lighten', 'looks', 'lighten(c, percent) - lighter (negative: darker)', function (g, me, c, p) { var v = clamp(num(p) / 100, -1, 1); return S.mixColor(c, v >= 0 ? '#ffffff' : '#000000', Math.abs(v)); });
  F('randomColor', 'looks', 'randomColor() - a bright random colour', function () { return hslToHex(Math.random() * 360, 0.8, 0.6); });

  // timers, date and saved data
  F('timerLeft', 'time', 'timerLeft("round") - seconds left', function (g, me, n) { var t = g.tm[String(n)]; return t ? Math.max(0, t.left) : 0; });
  F('timerDone', 'time', 'timerDone("round") - has it run out?', function (g, me, n) { var t = g.tm[String(n)]; return !!(t && t.done); });
  F('timerRunning', 'time', 'timerRunning("round") - is it counting?', function (g, me, n) { var t = g.tm[String(n)]; return !!(t && t.run); });
  F('timerPct', 'time', 'timerPct("round") - how much has gone, 0..100', function (g, me, n) { var t = g.tm[String(n)]; return t && t.dur ? (1 - t.left / t.dur) * 100 : 0; });
  F('stopwatch', 'time', 'stopwatch("run") - seconds counted', function (g, me, n) { var t = g.tm[String(n)]; return t ? t.up : 0; });
  F('year', 'time', 'year() - today\'s year', function () { return new Date().getFullYear(); });
  F('month', 'time', 'month() - 1 to 12', function () { return new Date().getMonth() + 1; });
  F('day', 'time', 'day() - day of the month', function () { return new Date().getDate(); });
  F('hour', 'time', 'hour() - 0 to 23', function () { return new Date().getHours(); });
  F('minute', 'time', 'minute() - 0 to 59', function () { return new Date().getMinutes(); });
  F('second', 'time', 'second() - 0 to 59', function () { return new Date().getSeconds(); });
  F('weekday', 'time', 'weekday() - 1 (Monday) to 7 (Sunday)', function () { return (new Date().getDay() + 6) % 7 + 1; });
  F('timestamp', 'time', 'timestamp() - seconds since 1970', function () { return Math.floor(Date.now() / 1000); });
  F('hasSaved', 'save', 'hasSaved("best") - is something saved?', function (g, me, n) { return remember(g.game.name + '.' + n) !== undefined; });
  F('loadOr', 'save', 'loadOr("best", 0) - the saved value, or this if none', function (g, me, n, d) { var v = remember(g.game.name + '.' + n); return v === undefined ? d : v; });
  F('js', 'js', 'js("Math.abs(me.x - 100)") - the value of a JavaScript expression', function (g, me, code) { return g.jsValue(me, code); });

  // ---------------------------------------------------------------- things that run every frame for the new blocks
  function forget(k) { try { root.localStorage.removeItem('studio.' + k); } catch (e) {} delete memory[k]; }
  function forgetAll(prefix) {
    try { Object.keys(root.localStorage).forEach(function (k) { if (k.indexOf(prefix) === 0) root.localStorage.removeItem(k); }); } catch (e) {}
    Object.keys(memory).forEach(function (k) { if (('studio.' + k).indexOf(prefix) === 0) delete memory[k]; });
  }
  var XEV = { hover: 1, unhover: 1, land: 1, offscreen: 1, edge: 1, varchange: 1, after: 1, randtimer: 1, frames: 1, combo: 1 };
  /* which kinds of event an object's scripts listen for, so a frame can skip the ones nobody uses */
  S.evFlags = function (list) {
    var f = {};
    (list || []).forEach(function (s) { if (!s || !s.on || s.off) return; var t = s.on.type; f[t] = true; if (XEV[t]) f.x = true; });
    return f;
  };
  G.extraEvents = function (o, dt) {
    var list = o.scripts, self = this, three = this.three;
    for (var i = 0; i < list.length; i++) {
      var s = list[i]; if (s.off || !s.on) continue;
      var t = s.on.type; if (!XEV[t]) continue;
      var a = s.on.a || {}, key = (o.id || 'stage') + s.id, st = this.evState[key] || (this.evState[key] = {}), now;
      switch (t) {
        case 'hover': case 'unhover':
          if (o.stage) break;
          now = this.isHud(o) ? this.contains(o, this.mouse.sx, this.mouse.sy) : this.contains(o, this.mouse.x, this.mouse.y);
          if (t === 'hover' ? now && !st.on : !now && st.on) this.startThread(o, s);
          st.on = now; break;
        case 'land': now = !!o.onGround; if (now && !st.on) this.startThread(o, s); st.on = now; break;
        case 'offscreen':
          if (o.stage || (three && S.is3D(o))) break;
          var R = this.rect(o); now = R.r < 0 || R.l > this.game.width || R.b < 0 || R.t > this.game.height; if (now && !st.on) this.startThread(o, s); st.on = now; break;
        case 'edge': if (o.stage || (three && S.is3D(o))) break; now = this.touching(o, 'edge'); if (now && !st.on) this.startThread(o, s); st.on = now; break;
        case 'varchange':
          now = this.getVar(o, a.name); if (st.init && now !== st.v) this.startThread(o, s, true); st.v = now; st.init = true; break;
        case 'after': st.t = num(st.t) + dt; if (!st.done && st.t >= num(a.secs)) { st.done = true; this.startThread(o, s); } break;
        case 'randtimer':
          if (st.next == null) st.next = num(a.a) + Math.random() * Math.max(0, num(a.b) - num(a.a));
          st.t = num(st.t) + dt; if (st.t >= Math.max(0.05, st.next)) { st.t = 0; st.next = num(a.a) + Math.random() * Math.max(0, num(a.b) - num(a.a)); this.startThread(o, s, true); } break;
        case 'frames': if (this.frame % Math.max(1, Math.floor(num(a.n))) === 0) this.startThread(o, s, true); break;
        case 'combo': now = this.isKey(kn(a.k1)) && this.isKey(kn(a.k2)); if (now && !st.on) this.startThread(o, s); st.on = now; break;
      }
    }
  };
  G.fireTimeup = function (name) {
    var self = this, test = function (a) { return String(a.name) === String(name); };
    this.each(function (o) { if (o._ev.timeup) self.fire(o, 'timeup', test); });
    if (this.stage._ev.timeup) this.fire(this.stage, 'timeup', test);
  };
  G.fireAll = function (type) {
    var self = this;
    this.each(function (o) { if (o._ev[type]) self.fire(o, type); });
    if (this.stage._ev[type]) this.fire(this.stage, type);
  };
  G.tickExtras = function (dt) {
    var i, w, name, t;
    if (this.waiters.length) {
      var ws = this.waiters; this.waiters = [];
      for (i = 0; i < ws.length; i++) {
        w = ws[i];
        try { if (w.test ? w.test() : (w.t < 0 || this.time >= w.t)) w.res(); else this.waiters.push(w); } catch (e) { if (w.rej) w.rej(e); }
      }
    }
    if (this.later.length) for (i = this.later.length - 1; i >= 0; i--) if (this.time >= this.later[i].t) { var m = this.later.splice(i, 1)[0]; this.broadcast(m.msg); }
    for (name in this.tm) {
      t = this.tm[name]; if (!t.run) continue;
      if (t.watch) t.up += dt;
      else { t.left -= dt; if (t.left <= 0) { t.left = 0; t.run = false; t.done = true; this.fireTimeup(name); } }
    }
    if (this.music) {
      var mu = this.music; if (mu.next < this.time - 1) mu.next = this.time;
      while (this.time >= mu.next) { var n = mu.notes[mu.i % mu.notes.length]; if (n !== '-') S.beep(S.noteFreq(n), mu.each * 0.9, 'triangle'); mu.i++; mu.next += mu.each; }
    }
    if (this.weather) {
      var wt = this.weather, W = this.game.width, H = this.game.height; wt.acc += (wt.kind === 'stars' ? 25 : 70) * dt;
      while (wt.acc >= 1 && this.particles.length < 2500) {
        wt.acc -= 1; var px = Math.random() * W;
        if (wt.kind === 'rain') this.particles.push({ x: px, y: -10, vx: -40, vy: 700 + Math.random() * 200, life: H / 800 + 0.2, age: 0, size: 2, color: '#9ad1ff', g: 0, shape: 'streak', hud: true });
        else if (wt.kind === 'snow') this.particles.push({ x: px, y: -10, vx: (Math.random() - 0.5) * 40, vy: 50 + Math.random() * 60, life: H / 60, age: 0, size: 2 + Math.random() * 2.5, color: '#ffffff', g: 0, hud: true });
        else if (wt.kind === 'leaves') this.particles.push({ x: px, y: -10, vx: 30 + Math.random() * 60, vy: 60 + Math.random() * 50, life: H / 70, age: 0, size: 3 + Math.random() * 3, color: '#e8a33d', color2: '#8b5a2b', g: 0, shape: 'square', hud: true });
        else this.particles.push({ x: px, y: Math.random() * H, vx: 0, vy: 0, life: 1.5 + Math.random(), age: 0, size: 1.5 + Math.random() * 2, color: '#ffffff', g: 0, hud: true });
      }
    }
    if (this.fadeRun) { var u = (this.rtime - this.fadeRun.t0) / 0.5; if (u >= 1) { this.fade = null; this.fadeRun = null; } else this.fade = { c: '#000000', a: 1 - u }; }
    if (this.msgs.length) { var tt = this.time; this.msgs = this.msgs.filter(function (q) { return q.until > tt; }); }
  };

  // ---------------------------------------------------------------- instant blocks
  // motion
  I.move_angle = function (me, o, A, a, b, need) { need(); var r = num(A('deg')) * RAD, s = num(A('steps')); o.x = num(o.x) + Math.cos(r) * s; this.setGY(o, this.gy(o) + Math.sin(r) * s); };
  I.rand_x = function (me, o, A, a, b, need) { need().x = Math.random() * (this.three ? 20 : this.game.width) - (this.three ? 10 : 0); };
  I.rand_y = function (me, o, A, a, b, need) { need(); if (this.three) o.z = Math.random() * 20 - 10; else o.y = Math.random() * this.game.height; };
  I.goto_edge = function (me, o, A, a, b, need) {
    need(); var R = this.rect(o), W = this.game.width, H = this.game.height;
    if (a.edge === 'left') o.x = R.w / 2; else if (a.edge === 'right') o.x = W - R.w / 2; else if (a.edge === 'top') o.y = R.h / 2; else if (a.edge === 'bottom') o.y = H - R.h / 2; else { o.x = W / 2; o.y = H / 2; }
  };
  I.snap_grid = function (me, o, A, a, b, need) { need(); var s = Math.max(0.0001, num(A('size'))); o.x = Math.round(o.x / s) * s; this.setGY(o, Math.round(this.gy(o) / s) * s); };
  I.step_grid = function (me, o, A, a, b, need) { need(); var s = num(A('size')); o.x += num(A('gx')) * s; this.setGY(o, this.gy(o) + num(A('gy')) * s); };
  I.patrol = function (me, o, A, a, b, need) {
    need(); var x1 = num(A('x1')), x2 = num(A('x2')), lo = Math.min(x1, x2), hi = Math.max(x1, x2); if (!o._pd) o._pd = 1;
    o.x += o._pd * num(A('speed')) * this.dt;
    if (o.x >= hi) { o.x = hi; o._pd = -1; } else if (o.x <= lo) { o.x = lo; o._pd = 1; }
    if (!this.three) o.sx = Math.abs(o.sx == null ? 1 : o.sx) * o._pd;
  };
  I.bob = function (me, o, A, a, b, need) { need(); if (o._by == null) o._by = o.y; o.y = o._by + Math.sin(this.time * num(A('speed'))) * num(A('amp')); };
  I.sway = function (me, o, A, a, b, need) { need(); if (o._bx == null) o._bx = o.x; o.x = o._bx + Math.sin(this.time * num(A('speed'))) * num(A('amp')); };
  I.spin = function (me, o, A, a, b, need) { need(); var k = this.three ? 'ry' : 'rot'; o[k] = num(o[k]) + num(A('deg')) * this.dt; };
  I.turn_toward = function (me, o, A, a, b, need) {
    need(); var t = this.find(a.obj, me); if (!t) return;
    var want = this.three ? Math.atan2(t.x - o.x, t.z - o.z) / RAD : Math.atan2(t.y - o.y, t.x - o.x) / RAD, k = this.three ? 'ry' : 'rot';
    var diff = ((want - num(o[k]) + 540) % 360 + 360) % 360 - 180, st = num(A('deg')) * this.dt;
    o[k] = num(o[k]) + clamp(diff, -st, st);
  };
  I.move_away = function (me, o, A, a, b, need) {
    need(); var q = this.find(a.obj, me); if (!q) return;
    var dx = o.x - q.x, dy = this.gy(o) - this.gy(q), d = Math.hypot(dx, dy) || 1, st = num(A('speed')) * this.dt;
    o.x += dx / d * st; this.setGY(o, this.gy(o) + dy / d * st);
  };
  I.wander = function (me, o, A, a, b, need) {
    need(); o._wt = num(o._wt) - this.dt;
    if (o._wt <= 0 || o._wa == null) { o._wa = Math.random() * Math.PI * 2; o._wt = 0.5 + Math.random() * 1.5; }
    var st = num(A('speed')) * this.dt; o.x += Math.cos(o._wa) * st; this.setGY(o, this.gy(o) + Math.sin(o._wa) * st);
    if (!this.three) { var R = this.rect(o); if (R.l < 0 || R.r > this.game.width || R.t < 0 || R.b > this.game.height) { o.x = clamp(o.x, R.w / 2, this.game.width - R.w / 2); o.y = clamp(o.y, R.h / 2, this.game.height - R.h / 2); o._wa += Math.PI; } }
  };
  I.ease_to = function (me, o, A, a, b, need) {
    need(); var k = 1 - Math.pow(1 - clamp(num(A('amount')), 0, 1), this.dt * 60);
    o.x += (num(A('x')) - o.x) * k; o.y += (num(A('y')) - o.y) * k;
  };
  I.knockback = function (me, o, A, a, b, need) {
    need(); var q = this.find(a.obj, me); if (!q) return;
    var dx = o.x - q.x, dy = this.gy(o) - this.gy(q), d = Math.hypot(dx, dy) || 1, f = num(A('f')) / (this.three ? 60 : 1);
    o.vx = num(o.vx) + dx / d * f; if (this.three) o.vz = num(o.vz) + dy / d * f; else o.vy = num(o.vy) + dy / d * f;
  };
  I.set_dir_vel = function (me, o, A, a, b, need) {
    need(); var r = num(A('deg')) * RAD, s = num(A('speed')) / (this.three ? 60 : 1); o.vx = Math.cos(r) * s;
    if (this.three) o.vz = Math.sin(r) * s; else o.vy = Math.sin(r) * s;
  };
  I.limit_speed = function (me, o, A, a, b, need) {
    need(); var m = Math.max(0, num(A('max'))) / (this.three ? 60 : 1), v = Math.hypot(num(o.vx), num(this.three ? o.vz : o.vy));
    if (v > m && v > 0) { var k = m / v; o.vx *= k; if (this.three) o.vz *= k; else o.vy *= k; }
  };
  I.friction = function (me, o, A, a, b, need) {
    need(); var k = Math.pow(1 - clamp(num(A('amount')) / 100, 0, 1), this.dt);
    o.vx = num(o.vx) * k; if (this.three) o.vz = num(o.vz) * k; else if (o.body !== 'platformer' && o.body !== 'dynamic') o.vy = num(o.vy) * k;
  };
  I.accelerate = function (me, o, A, a, b, need) {
    need(); var s = num(A('a')) * this.dt;
    if (this.three) { var r = num(o.ry) * RAD; o.vx = num(o.vx) + Math.sin(r) * s / 60; o.vz = num(o.vz) + Math.cos(r) * s / 60; }
    else { var q = num(o.rot) * RAD; o.vx = num(o.vx) + Math.cos(q) * s; o.vy = num(o.vy) + Math.sin(q) * s; }
  };
  I.face_move = function (me, o, A, a, b, need) {
    need(); var vx = num(o.vx), vy = this.three ? num(o.vz) : num(o.vy); if (Math.hypot(vx, vy) < (this.three ? 0.01 : 1)) return;
    if (this.three) o.ry = Math.atan2(vx, vy) / RAD; else o.rot = Math.atan2(vy, vx) / RAD;
  };
  I.clamp_pos = function (me, o, A, a, b, need) {
    need(); o.x = clamp(o.x, Math.min(num(A('x0')), num(A('x1'))), Math.max(num(A('x0')), num(A('x1'))));
    var y0 = Math.min(num(A('y0')), num(A('y1'))), y1 = Math.max(num(A('y0')), num(A('y1'))); this.setGY(o, clamp(this.gy(o), y0, y1));
  };
  I.swap_pos = function (me, o, A, a, b, need) {
    need(); var q = this.find(a.obj, me); if (!q || q.mouse) return; var x = o.x, y = o.y, z = o.z; o.x = q.x; o.y = q.y; o.z = q.z; q.x = x; q.y = y; q.z = z;
  };
  I.set_home = function (me, o, A, a, b, need) { need(); o._hx = o.x; o._hy = o.y; o._hz = o.z; };
  I.go_home = function (me, o, A, a, b, need) { need(); if (o._hx != null) { o.x = o._hx; o.y = o._hy; o.z = o._hz; o.vx = 0; o.vy = 0; o.vz = 0; } };

  // looks
  I.set_stroke = function (me, o, A, a, b, need) { need().stroke = Math.max(0, num(A('v'))); };
  I.set_stroke_color = function (me, o, A, a, b, need) { need().strokeColor = String(a.c || '#000000'); };
  I.set_blend = function (me, o, A, a, b, need) { need().blend = String(a.mode || 'normal'); };
  I.set_bold = function (me, o, A, a, b, need) { need().bold = yes(a.on); };
  I.set_align = function (me, o, A, a, b, need) { need().align = String(a.a || 'center'); };
  I.set_font_family = function (me, o, A, a, b, need) {
    need().fontFamily = { plain: 'system-ui, sans-serif', serif: 'Georgia, serif', mono: 'ui-monospace, Menlo, Consolas, monospace', cursive: 'cursive', fantasy: 'fantasy' }[a.f] || 'system-ui, sans-serif';
  };
  I.set_text_color = function (me, o, A, a, b, need) { need(); if (o.type === 'button') o.textColor = String(a.c); else o.color = String(a.c); };
  I.set_radius = function (me, o, A, a, b, need) { need().radius = Math.max(0, num(A('v'))); };
  I.set_sides = function (me, o, A, a, b, need) { need().sides = clamp(Math.round(num(A('v'))), 3, 24); };
  I.set_gradient = function (me, o, A, a, b, need) { need(); o.color2 = String(a.c); o.gradient = true; };
  I.no_gradient = function (me, o, A, a, b, need) { need().gradient = false; };
  I.color_mix = function (me, o, A, a, b, need) { need().color = S.mixColor(a.a, a.b, clamp(num(A('t')) / 100, 0, 1)); };
  I.hue_shift = function (me, o, A, a, b, need) { need(); var h = rgbToHsl(o.color || '#ffffff'); o.color = hslToHex(h[0] + num(A('deg')), h[1], h[2]); };
  I.brighten = function (me, o, A, a, b, need) { need(); var v = clamp(num(A('v')) / 100, -1, 1); o.color = S.mixColor(o.color || '#888888', v >= 0 ? '#ffffff' : '#000000', Math.abs(v)); };
  I.random_color = function (me, o, A, a, b, need) { need().color = hslToHex(Math.random() * 360, 0.8, 0.6); };
  I.rainbow = function (me, o, A, a, b, need) { need().color = hslToHex(this.time * num(A('speed')), 0.8, 0.6); };
  I.pulse = function (me, o, A, a, b, need) {
    need(); if (!o._pb) o._pb = { x: o.sx == null ? 1 : o.sx, y: o.sy == null ? 1 : o.sy, z: o.sz == null ? 1 : o.sz };
    var k = 1 + num(A('amp')) / 100 * Math.sin(this.time * num(A('speed'))); o.sx = o._pb.x * k; o.sy = o._pb.y * k; o.sz = o._pb.z * k;
  };
  I.face_dir = function (me, o, A, a, b, need) { need(); o.sx = Math.abs(o.sx == null ? 1 : o.sx) * (a.dir === 'left' ? -1 : 1); };
  I.append_text = function (me, o, A, a, b, need) { need().text = String(o.text == null ? '' : o.text) + String(A('t')); };
  I.clear_text = function (me, o, A, a, b, need) { need().text = ''; };
  I.rename = function (me, o, A, a, b, need) { need().name = String(A('t')); };
  I.add_tag = function (me, o, A, a, b, need) { need(); var t = String(a.tag).replace(/#/g, '').trim(); if (t && tags(o).indexOf(' ' + t + ' ') < 0) o.tags = ((o.tags || '') + ' ' + t).trim(); };
  I.remove_tag = function (me, o, A, a, b, need) { need(); var t = String(a.tag).replace(/#/g, '').trim(); o.tags = (o.tags || '').split(/\s+/).filter(function (x) { return x && x !== t; }).join(' '); };
  I.say_stay = function (me, o, A, a, b, need) { need().say = { text: String(A('t')), until: Infinity }; };
  I.shut_up = function (me, o, A, a, b, need) { need().say = null; };

  // sound
  I.sfx_more = function (me, o, A, a) { S.sfx2(a.kind || 'pickup'); };
  I.slide_tone = function (me, o, A) { S.beep(num(A('f1')), num(A('secs')), 'sine', Math.max(20, num(A('f2')))); };
  I.noise = function (me, o, A, a) { S.noise2(num(A('secs')), a.kind); };
  I.chord = function (me, o, A) { String(A('notes')).split(/[\s,]+/).filter(Boolean).slice(0, 8).forEach(function (n) { S.beep(S.noteFreq(n), num(A('secs')), 'triangle'); }); };
  I.drum = function (me, o, A, a) { S.drum(a.kind); };
  I.music_loop = function (me, o, A) {
    var notes = String(A('notes')).split(/[\s,]+/).filter(Boolean).slice(0, 64);
    this.music = notes.length ? { notes: notes, each: Math.max(0.05, num(A('secs'))), i: 0, next: this.time } : null;
  };
  I.stop_music = function () { this.music = null; };
  I.sound_rate = function (me, o, A, a) { S.playSound2(this.game, a.snd, num(A('rate')), false); };
  I.sound_loop = function (me, o, A, a) { S.playSound2(this.game, a.snd, 100, true); };
  I.sound_stop = function (me, o, A, a) { S.stopLoop(a.snd); };
  I.mute = function (me, o, A, a) {
    if (a.state === 'mute') { if (this.premute == null) this.premute = S.getVolume(); S.setVolume(0); }
    else { S.setVolume(this.premute == null ? 0.8 : this.premute); this.premute = null; }
  };
  I.vibrate_pattern = function (me, o, A, a) { try { if (root.navigator && navigator.vibrate) navigator.vibrate(String(a.pattern).split(/[\s,]+/).map(num).slice(0, 20)); } catch (e) {} };

  // control
  I.send_to = function (me, o, A, a) {
    var self = this, m = String(a.msg), list = a.obj === 'me' && me ? [me] : this.findAll(a.obj, null);
    list.forEach(function (t) { self.fire(t, 'message', function (x) { return String(x.msg) === m; }); });
  };
  I.send_later = function (me, o, A, a) { this.later.push({ t: this.time + num(A('secs')), msg: String(a.msg) }); };
  I.delete_obj = function (me, o, A, a) { var t = this.find(a.obj, me); if (t && !t.mouse) this.kill(t); };
  I.delete_all = function (me, o, A, a) { var self = this; (a.obj === 'me' ? (me ? [me] : []) : this.findAll(a.obj, null)).forEach(function (t) { self.kill(t); }); };
  I.die_after = function (me, o, A, a, b, need) { need().dieAt = this.time + num(A('secs')); };
  I.spawn_random = function (me, o, A, a) {
    var c = this.cloneOf(a.obj, me); if (this.three) { c.x = Math.random() * 20 - 10; c.z = Math.random() * 20 - 10; } else { c.x = Math.random() * this.game.width; c.y = Math.random() * this.game.height; }
  };
  I.spawn_circle = function (me, o, A, a, b, need) {
    need(); var n = clamp(Math.floor(num(A('n'))), 0, 200), r = num(A('r'));
    for (var i = 0; i < n; i++) { var c = this.cloneOf(a.obj, me), ang = i / n * Math.PI * 2; c.x = o.x + Math.cos(ang) * r; this.setGY(c, this.gy(o) + Math.sin(ang) * r); }
  };
  I.spawn_grid = function (me, o, A, a) {
    var cols = clamp(Math.floor(num(A('cols'))), 0, 60), rows = clamp(Math.floor(num(A('rows'))), 0, 60), gap = num(A('gap')), x = num(A('x')), y = num(A('y'));
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) { var q = this.cloneOf(a.obj, me); q.x = x + c * gap; q.y = y + r * gap; }
  };

  // variables
  I.swap_vars = function (me, o, A, a) { var x = this.getVar(me, a.a); this.setVar(me, a.a, this.getVar(me, a.b)); this.setVar(me, a.b, x); };
  I.toggle_var = function (me, o, A, a) { this.setVar(me, a.name, num(this.getVar(me, a.name)) ? 0 : 1); };
  I.mult_var = function (me, o, A, a) { this.setVar(me, a.name, num(this.getVar(me, a.name)) * num(A('v'))); };
  I.div_var = function (me, o, A, a) { var d = num(A('v')); this.setVar(me, a.name, d ? num(this.getVar(me, a.name)) / d : 0); };
  I.pow_var = function (me, o, A, a) { this.setVar(me, a.name, num(Math.pow(num(this.getVar(me, a.name)), num(A('v'))))); };
  I.round_var = function (me, o, A, a) { var m = Math.pow(10, clamp(num(A('places')), 0, 10)); this.setVar(me, a.name, Math.round(num(this.getVar(me, a.name)) * m) / m); };
  I.abs_var = function (me, o, A, a) { this.setVar(me, a.name, Math.abs(num(this.getVar(me, a.name)))); };
  I.min_var = function (me, o, A, a) { this.setVar(me, a.name, Math.min(num(this.getVar(me, a.name)), num(A('v')))); };
  I.max_var = function (me, o, A, a) { this.setVar(me, a.name, Math.max(num(this.getVar(me, a.name)), num(A('v')))); };
  I.reset_var = function (me, o, A, a) {
    var n = String(a.name), g0 = this.game.globals || {}, s0 = this.sc.vars || {}, own = me && me._src && me._src.vars;
    var from = own && Object.prototype.hasOwnProperty.call(own, n) && me.vars && Object.prototype.hasOwnProperty.call(me.vars, n) ? own : Object.prototype.hasOwnProperty.call(s0, n) ? s0 : g0;
    this.setVar(me, n, Object.prototype.hasOwnProperty.call(from, n) ? copy(from[n]) : 0);
  };
  I.set_obj_var = function (me, o, A, a) {
    var t = this.find(a.obj, me); if (!t || t.mouse) throw new Error('there is nothing called ' + a.obj); t.vars = t.vars || {}; t.vars[String(a.name)] = A('v');
  };
  I.change_obj_var = function (me, o, A, a) {
    var t = this.find(a.obj, me); if (!t || t.mouse) throw new Error('there is nothing called ' + a.obj); t.vars = t.vars || {}; t.vars[String(a.name)] = num(t.vars[String(a.name)]) + num(A('v'));
  };
  I.set_text_var = function (me, o, A, a) { this.setVar(me, a.name, String(A('t'))); };
  I.count_var = function (me, o, A, a) { this.setVar(me, a.name, this.findAll(a.obj, null).length); };

  // timers
  I.start_timer = function (me, o, A, a) { var t = this.timerOf(a.name); t.dur = t.left = Math.max(0, num(A('secs'))); t.run = true; t.done = false; t.watch = false; };
  I.stop_timer = function (me, o, A, a) { var t = this.timerOf(a.name); t.run = false; t.left = 0; t.done = false; };
  I.pause_timer = function (me, o, A, a) { this.timerOf(a.name).run = false; };
  I.resume_timer = function (me, o, A, a) { var t = this.timerOf(a.name); if (t.left > 0 && !t.watch) t.run = true; };
  I.add_timer = function (me, o, A, a) { var t = this.timerOf(a.name); t.left = Math.max(0, t.left + num(A('secs'))); t.dur = Math.max(t.dur, t.left); };
  I.start_stopwatch = function (me, o, A, a) { var t = this.timerOf(a.name); t.watch = true; t.run = true; };
  I.stop_stopwatch = function (me, o, A, a) { this.timerOf(a.name).run = false; };
  I.reset_stopwatch = function (me, o, A, a) { this.timerOf(a.name).up = 0; };
  I.countdown_var = function (me, o, A, a) { this.setVar(me, a.name, num(this.getVar(me, a.name)) - num(A('rate')) * this.dt); };
  I.countup_var = function (me, o, A, a) { this.setVar(me, a.name, num(this.getVar(me, a.name)) + num(A('rate')) * this.dt); };

  // sensing
  I.set_dist_var = function (me, o, A, a) { var t = this.find(a.obj, me); this.setVar(me, a.name, t && me ? Math.hypot(t.x - me.x, t.y - me.y, this.three ? num(t.z) - num(me.z) : 0) : 0); };
  I.set_angle_var = function (me, o, A, a) { var t = this.find(a.obj, me); this.setVar(me, a.name, t && me ? Math.atan2(t.y - me.y, t.x - me.x) / RAD : 0); };
  I.set_pos_var = function (me, o, A, a) {
    var t = this.find(a.obj, me), p = String(a.prop), v = t ? t[p] : 0; this.setVar(me, a.name, v == null ? (p === 'opacity' ? 1 : 0) : v);
  };
  I.nearest_var = function (me, o, A, a) { var t = me && this.nearest(me, a.tag); this.setVar(me, a.name, t ? t.name : ''); };
  I.mouse_to_vars = function (me, o, A, a) { this.setVar(me, a.nx, this.mouse.x); this.setVar(me, a.ny, this.mouse.y); };
  I.key_to_var = function (me, o, A, a) { this.setVar(me, a.name, this.lastKey || ''); };
  I.set_cursor = function (me, o, A, a) { this.canvas.style.cursor = String(a.cursor || 'default'); };
  I.tilt_to_vars = function (me, o, A, a) { this.tiltOn(); this.setVar(me, a.nx, this.tilt.x); this.setVar(me, a.ny, this.tilt.y); };

  // physics
  I.set_jump = function (me, o, A, a, b, need) { need().jump = num(A('v')); };
  I.set_air_jumps = function (me, o, A, a, b, need) { need().airJumps = Math.max(0, Math.floor(num(A('n')))); };
  I.set_max_fall = function (me, o, A, a, b, need) { need().maxFall = Math.max(1, num(A('v'))); };
  I.set_gscale = function (me, o, A, a, b, need) { need().gscale = num(A('v')) / 100; };
  I.set_drag = function (me, o, A, a, b, need) { need().damp = clamp(num(A('v')) / 100, 0, 1); };
  I.set_oneway = function (me, o, A, a, b, need) { need().oneway = yes(a.on); };
  I.set_slip = function (me, o, A, a, b, need) { need().slip = yes(a.on); };
  I.set_conveyor = function (me, o, A, a, b, need) { need().carry = num(A('v')); };
  I.set_pad = function (me, o, A, a, b, need) { need().pad = num(A('v')); };
  I.launch = function (me, o, A, a, b, need) {
    need(); var t = this.find(a.obj, me); if (!t) return;
    var dx = t.x - o.x, dy = this.gy(t) - this.gy(o), d = Math.hypot(dx, dy) || 1, p = num(A('v')) / (this.three ? 60 : 1);
    o.vx = dx / d * p; if (this.three) { o.vz = dy / d * p; o.vy = p * 0.5; } else o.vy = dy / d * p; o.onGround = false;
  };
  I.throw = function (me, o, A, a, b, need) {
    need(); var r = num(A('deg')) * RAD, p = num(A('v')) / (this.three ? 60 : 1);
    if (this.three) { o.vx += Math.cos(r) * p; o.vy += -Math.sin(r) * p; } else { o.vx += Math.cos(r) * p; o.vy += Math.sin(r) * p; }
    o.onGround = false;
  };
  I.blast = function (me, o, A, a) {
    var self = this, at = me || { x: 0, y: 0, z: 0 }, r = num(A('r')), f = num(A('f')) / (this.three ? 60 : 1);
    (a.obj === 'me' ? [] : this.findAll(a.obj, me)).forEach(function (t) {
      var dx = t.x - at.x, dy = self.gy(t) - self.gy(at), d = Math.hypot(dx, dy); if (d > r) return; d = d || 1;
      var k = f * (1 - d / r * 0.6); t.vx = num(t.vx) + dx / d * k; if (self.three) t.vz = num(t.vz) + dy / d * k; else t.vy = num(t.vy) + dy / d * k;
    });
  };
  I.pull = function (me, o, A, a, b, need) {
    need(); var self = this, r = num(A('r')), f = num(A('f')) / (this.three ? 60 : 1), dt = this.dt;
    this.findAll(a.obj, me).forEach(function (t) {
      var dx = o.x - t.x, dy = self.gy(o) - self.gy(t), d = Math.hypot(dx, dy); if (d > r || d < 1) return;
      t.vx = num(t.vx) + dx / d * f * dt; if (self.three) t.vz = num(t.vz) + dy / d * f * dt; else t.vy = num(t.vy) + dy / d * f * dt;
    });
  };
  I.attach = function (me, o, A, a, b, need) { need(); var t = this.find(a.obj, me); if (!t || t.mouse || t === o) return; o.att = { id: t.id, dx: o.x - t.x, dy: o.y - t.y, dz: num(o.z) - num(t.z) }; };
  I.detach = function (me, o, A, a, b, need) { need().att = null; };
  I.make_solid = function (me, o, A, a, b, need) { need().body = 'solid'; };
  I.make_platformer = function (me, o, A, a, b, need) { need().body = 'platformer'; };
  I.make_topdown = function (me, o, A, a, b, need) { need().body = 'topdown'; };
  I.make_bullet = function (me, o, A, a, b, need) { need().body = 'bullet'; };
  I.bounce_off = function (me, o, A, a, b, need) {
    need(); var t = this.find(a.obj, me); if (!t || t.mouse) return;
    var dx = o.x - t.x, dy = this.gy(o) - this.gy(t);
    var wx = (Math.abs(num(t.w)) * Math.abs(t.sx == null ? 1 : t.sx) + Math.abs(num(o.w)) * Math.abs(o.sx == null ? 1 : o.sx)) / 2, wy = (Math.abs(num(this.three ? t.d : t.h)) + Math.abs(num(this.three ? o.d : o.h))) / 2 || 1;
    if (Math.abs(dx) / (wx || 1) > Math.abs(dy) / wy) o.vx = Math.abs(num(o.vx)) * (dx >= 0 ? 1 : -1) || (dx >= 0 ? 1 : -1) * 50;
    else if (this.three) o.vz = Math.abs(num(o.vz)) * (dy >= 0 ? 1 : -1); else o.vy = Math.abs(num(o.vy)) * (dy >= 0 ? 1 : -1) || (dy >= 0 ? 1 : -1) * 50;
  };

  // camera and screen
  I.cam_axis = function (me, o, A, a) { var t = this.find(a.obj, me); this.cam.follow = a.obj === 'me' && o ? o.id : t ? t.id : ''; this.cam.axis = a.axis === 'both' ? '' : a.axis; };
  I.cam_offset = function (me, o, A) { this.cam.ox = num(A('x')); this.cam.oy = num(A('y')); };
  I.cam_move = function (me, o, A) { this.cam.follow = ''; this.cam.x += num(A('dx')); this.cam.y += num(A('dy')); };
  I.cam_rotate = function (me, o, A) { this.cam.rot = num(A('deg')) * RAD; };
  I.cam_bounds = function (me, o, A) { this.cam.bounds = { x0: Math.min(num(A('x0')), num(A('x1'))), x1: Math.max(num(A('x0')), num(A('x1'))), y0: Math.min(num(A('y0')), num(A('y1'))), y1: Math.max(num(A('y0')), num(A('y1'))) }; };
  I.cam_unfollow = function () { this.cam.follow = ''; };
  I.screen_filter = function (me, o, A, a) { this.filters = this.filters || {}; this.filters[a.filter] = num(A('v')); this.setFilters(); };
  I.clear_filters = function () { this.filters = {}; this.setFilters(); this.tint = null; this.fade = null; this.bars = 0; this.vig = 0; };
  I.screen_tint = function (me, o, A, a) { this.tint = num(A('v')) > 0 ? { c: String(a.c), a: clamp(num(A('v')) / 100, 0, 1) } : null; };
  I.letterbox = function (me, o, A) { this.bars = clamp(num(A('v')) / 100, 0, 0.5); };
  I.vignette = function (me, o, A) { this.vig = clamp(num(A('v')) / 100, 0, 1); };

  // effects
  I.burst_at = function (me, o, A, a) { this.puff({ x: num(A('x')), y: num(A('y')), z: 0 }, Math.min(400, num(A('n'))), String(a.c), { speed: 260, g: 500, up: 60, life: 0.8, size: 5 }); };
  I.burst_dir = function (me, o, A, a) { this.puff(o || { x: this.mouse.x, y: this.mouse.y, z: 0 }, Math.min(300, num(A('n'))), String(a.c), { dir: num(A('deg')), spread: 40, speed: 300, g: 300, life: 0.7 }); };
  I.confetti = function (me, o, A) {
    this.puff(o || { x: this.game.width / 2, y: this.game.height / 3, z: 0 }, Math.min(300, num(A('n'))), '#ff5577', { colors: ['#ff5577', '#ffd166', '#4c97ff', '#5fd38d', '#9966ff'], speed: 380, g: 450, up: 220, life: 1.6, size: 5, shape: 'square' });
  };
  I.sparks = function (me, o, A) { this.puff(o || { x: this.mouse.x, y: this.mouse.y, z: 0 }, Math.min(200, num(A('n'))), '#ffe08a', { color2: '#ff8844', speed: 340, g: 700, life: 0.45, size: 3 }); };
  I.smoke = function (me, o, A) { this.puff(o || { x: this.mouse.x, y: this.mouse.y, z: 0 }, Math.min(100, num(A('n'))), '#9aa0a8', { color2: '#3a3f46', speed: 40, g: -50, life: 1.4, size: 9, spread: 360 }); };
  I.fire_fx = function (me, o, A) { this.puff(o || { x: this.mouse.x, y: this.mouse.y, z: 0 }, Math.min(100, num(A('n'))), '#ffcf3a', { color2: '#d13b1b', dir: -90, spread: 70, speed: 120, g: -120, life: 0.9, size: 8 }); };
  I.ring_fx = function (me, o, A, a) {
    var at = o || { x: this.mouse.x, y: this.mouse.y, z: 0 }, n = clamp(Math.floor(num(A('n'))), 1, 200);
    for (var i = 0; i < n; i++) this.puff(at, 1, String(a.c), { dir: i / n * 360, spread: 0, speed: 260, g: 0, life: 0.7, size: 4 });
  };
  I.explosion = function (me, o, A) {
    var at = o || { x: this.mouse.x, y: this.mouse.y, z: 0 }, n = Math.min(300, num(A('n')));
    this.puff(at, n, '#ffd166', { color2: '#d13b1b', speed: 420, g: 300, life: 0.9, size: 6 }); this.puff(at, Math.floor(n / 3), '#555555', { speed: 140, g: -30, life: 1.3, size: 10 });
    this.shakeT = 0.3; this.shakeP = 10; this.flashT = this.flashD = 0.15; this.flashC = '#ffffff'; S.sfx('explode');
  };
  I.float_text = function (me, o, A) {
    var at = o || { x: this.mouse.x, y: this.mouse.y, z: 0 };
    this.puff(at, 1, '#ffffff', { speed: 0, g: -60, life: 1.1, size: 22, shape: 'text', text: String(A('t')) });
  };
  I.ripple = function (me, o, A, a) { this.puff(o || { x: this.mouse.x, y: this.mouse.y, z: 0 }, 1, String(a.c), { speed: 0, g: 0, life: 0.7, size: 6, shape: 'ring', grow: 90 }); };
  I.trail = function (me, o, A, a) { this.puff(o || { x: this.mouse.x, y: this.mouse.y, z: 0 }, 1, String(a.c), { speed: 20, g: 0, life: 0.5, size: 5 }); };
  I.weather = function (me, o, A, a) { this.weather = a.kind === 'clear' ? null : { kind: a.kind, acc: 0 }; };
  I.set_emit = function (me, o, A, a, b, need) { need().emit = yes(a.state); };
  I.set_emit_rate = function (me, o, A, a, b, need) { need().rate = Math.max(0, num(A('v'))); };
  I.set_pcolor = function (me, o, A, a, b, need) { need(); o.color = String(a.c1); o.color2 = String(a.c2); };
  I.set_psize = function (me, o, A, a, b, need) { need().psize = Math.max(0.5, num(A('v'))); };
  I.set_plife = function (me, o, A, a, b, need) { need().life = Math.max(0.05, num(A('v'))); };
  I.set_pspeed = function (me, o, A, a, b, need) { need().pspeed = num(A('v')); };
  I.set_pspread = function (me, o, A, a, b, need) { need().spread = num(A('v')); };
  I.set_pgravity = function (me, o, A, a, b, need) { need().pgravity = num(A('v')); };

  // UI
  I.set_bar = function (me, o, A, a, b, need) {
    need(); if (o._w0 == null) { o._w0 = Math.abs(num(o.w)) || 100; o._left = o.x - o._w0 / 2; }
    var mx = num(A('max')) || 1, k = clamp(num(A('v')) / mx, 0, 1); o.w = o._w0 * k; o.x = o._left + o.w / 2;
  };
  I.show_message = function (me, o, A, a) { this.msgs.push({ t: String(A('t')), until: this.time + num(A('secs')), where: a.where }); if (this.msgs.length > 6) this.msgs.shift(); };
  I.show_title = function (me, o, A) { this.title = { t: String(A('t')), t0: this.time }; };
  I.pin_hud = function (me, o, A, a, b, need) { need().pin = yes(a.on); this.orderV++; };
  I.anchor = function (me, o, A, a, b, need) {
    need(); var W = this.game.width, H = this.game.height, R = this.rect(o), m = num(A('m')), e = String(a.edge), x = o.x, y = o.y;
    if (/left/.test(e)) x = m + R.w / 2; else if (/right/.test(e)) x = W - m - R.w / 2; else x = W / 2;
    if (/top/.test(e)) y = m + R.h / 2; else if (/bottom/.test(e)) y = H - m - R.h / 2; else y = H / 2;
    if (e === 'top' || e === 'bottom') x = W / 2; if (e === 'left') y = H / 2; if (e === 'right') y = H / 2;
    o.pin = true; this.orderV++; o.x = x; o.y = y;
  };
  I.button_enabled = function (me, o, A, a, b, need) { need().disabled = !yes(a.state); };
  I.fullscreen = function () {
    try { var d = root.document; if (d.fullscreenElement) d.exitFullscreen(); else if (d.documentElement.requestFullscreen) d.documentElement.requestFullscreen().catch(function () {}); } catch (e) {}
  };
  I.show_pads = function (me, o, A, a) { this.padsOn = yes(a.state); };
  I.show_fps = function (me, o, A, a) { this.game.settings = this.game.settings || {}; this.game.settings.showFps = yes(a.state); };

  // scenes
  I.next_scene = function () { var l = this.game.scenes, i = this.sceneIndex(); this.nextScene = l[(i + 1) % l.length].id; };
  I.prev_scene = function () { var l = this.game.scenes, i = this.sceneIndex(); this.nextScene = l[(i - 1 + l.length) % l.length].id; };
  I.scene_number = function (me, o, A) { var l = this.game.scenes, n = Math.floor(num(A('n'))); if (n < 1 || n > l.length) throw new Error('there is no scene number ' + n); this.nextScene = l[n - 1].id; };
  I.scene_by_name = function (me, o, A) {
    var t = String(A('t')).toLowerCase(), s = this.game.scenes.filter(function (q) { return String(q.name).toLowerCase() === t; })[0]; if (!s) throw new Error('there is no scene called ' + A('t')); this.nextScene = s.id;
  };
  I.set_checkpoint = function (me, o, A, a, b, need) { need(); this.cp = { x: o.x, y: o.y, z: o.z, scene: this.sc.id }; };
  I.to_checkpoint = function (me, o, A, a, b, need) {
    need(); if (!this.cp) return; if (this.cp.scene !== this.sc.id) { this.nextScene = this.cp.scene; return; }
    o.x = this.cp.x; o.y = this.cp.y; o.z = this.cp.z; o.vx = o.vy = o.vz = 0;
  };
  I.win_game = function (me, o, A) { if (this.ended) return; this.ended = String(A('t')); this.log('the game ended: ' + this.ended); if (this.opts.onEnd) this.opts.onEnd(this.ended); };

  // AI
  I.flee = function (me, o, A, a, b, need) { need(); var t = this.find(a.obj, me); if (t && Math.hypot(t.x - o.x, this.gy(t) - this.gy(o)) < num(A('range'))) I.move_away.call(this, me, o, function () { return num(A('speed')); }, a, b, need); };
  I.chase_near = function (me, o, A, a, b, need) {
    need(); var t = this.find(a.obj, me); if (!t || Math.hypot(t.x - o.x, this.gy(t) - this.gy(o)) > num(A('range'))) return;
    this.walkStep(o, t.x, this.gy(t), num(A('speed')));
  };
  I.keep_range = function (me, o, A, a, b, need) {
    need(); var t = this.find(a.obj, me); if (!t) return; var d = Math.hypot(t.x - o.x, this.gy(t) - this.gy(o)), want = num(A('d')), st = num(A('speed')) * this.dt;
    if (Math.abs(d - want) < st || d < 0.001) return; var dir = d > want ? 1 : -1, ux = (t.x - o.x) / d, uy = (this.gy(t) - this.gy(o)) / d;
    o.x += ux * st * dir; this.setGY(o, this.gy(o) + uy * st * dir);
  };
  I.shoot_at = function (me, o, A, a, b, need) {
    need(); var t = this.find(a.obj, me); if (!t) return; var c = this.cloneOf(a.proj, me); c.x = o.x; c.y = o.y; c.z = o.z; c.visible = true;
    var ang = Math.atan2(this.gy(t) - this.gy(o), t.x - o.x); this.aimClone(c, ang, num(A('speed')));
  };
  I.shoot_angle = function (me, o, A, a, b, need) {
    need(); var c = this.cloneOf(a.proj, me); c.x = o.x; c.y = o.y; c.z = o.z; c.visible = true; this.aimClone(c, num(A('deg')) * RAD, num(A('speed')));
  };
  G.aimClone = function (c, ang, speed) {
    c.body = 'bullet'; c.speed = speed;
    if (this.three) c.ry = Math.atan2(Math.cos(ang), Math.sin(ang)) / RAD; else c.rot = ang / RAD;
  };
  I.separate = function (me, o, A, a, b, need) {
    need(); var self = this, r = num(A('r')), dt = this.dt;
    this.findAll(a.obj, me).forEach(function (t) {
      var dx = o.x - t.x, dy = self.gy(o) - self.gy(t), d = Math.hypot(dx, dy); if (d >= r || d < 0.001) return;
      var push = (r - d) * 6 * dt; o.x += dx / d * push; self.setGY(o, self.gy(o) + dy / d * push);
    });
  };
  I.steer_avoid = function (me, o, A, a, b, need) {
    need(); var self = this, r = num(A('r')), dt = this.dt;
    this.findAll(a.obj, me).forEach(function (t) {
      var dx = o.x - t.x, dy = self.gy(o) - self.gy(t), d = Math.hypot(dx, dy); if (d >= r || d < 0.001) return;
      var push = (1 - d / r) * 200 * dt; o.x += dx / d * push; self.setGY(o, self.gy(o) + dy / d * push);
    });
  };

  // save data
  I.load_value = function (me, o, A, a) { var v = remember(this.game.name + '.' + a.name); this.setVar(me, a.name, v === undefined ? num(A('d')) : v); };
  I.save_best = function (me, o, A, a) {
    var k = this.game.name + '.' + a.name, old = remember(k), now = this.getVar(me, a.name);
    if (old === undefined || num(now) > num(old)) remember(k, now);
  };
  I.delete_saved = function (me, o, A, a) { forget(this.game.name + '.' + a.name); };
  I.save_slot = function (me, o, A, a) { remember(this.game.name + '.#slot' + a.slot, { g: copy(this.globals), s: copy(this.sceneVars), scene: this.sc.id }); };
  I.load_slot = function (me, o, A, a) {
    var d = remember(this.game.name + '.#slot' + a.slot); if (!d) { this.log('slot ' + a.slot + ' is empty'); return; }
    this.globals = copy(d.g || {}); if (d.scene && d.scene !== this.sc.id && this.game.scenes.some(function (s) { return s.id === d.scene; })) { this.nextScene = d.scene; this.pendingVars = d.s; } else this.sceneVars = copy(d.s || {});
    this.stage.vars = this.sceneVars;
  };
  I.delete_slot = function (me, o, A, a) { forget(this.game.name + '.#slot' + a.slot); };
  I.save_pos = function (me, o, A, a, b, need) { need(); remember(this.game.name + '.#pos.' + o.name, { x: o.x, y: o.y, z: o.z }); };
  I.load_pos = function (me, o, A, a, b, need) { need(); var p = remember(this.game.name + '.#pos.' + o.name); if (p) { o.x = p.x; o.y = p.y; o.z = p.z; } };
  I.clear_saves = function () { forgetAll('studio.' + this.game.name + '.'); };

  // lists
  function toItems(text) { return String(text).split(/[\s,]+/).filter(function (x) { return x !== ''; }).map(function (x) { return x !== '' && isFinite(+x) ? +x : x; }); }
  I.list_new = function (me, o, A, a) { this.setVar(me, a.name, toItems(A('items'))); this.listOf(me, a.name); };
  I.list_add = function (me, o, A, a) { var l = this.listOf(me, a.name); if (l.length >= 5000) throw new Error('that list is too long (5000)'); l.push(A('v')); };
  I.list_insert = function (me, o, A, a) { var l = this.listOf(me, a.name); l.splice(clamp(Math.floor(num(A('i'))) - 1, 0, l.length), 0, A('v')); };
  I.list_remove_at = function (me, o, A, a) { var l = this.listOf(me, a.name), i = Math.floor(num(A('i'))) - 1; if (i >= 0 && i < l.length) l.splice(i, 1); };
  I.list_remove_val = function (me, o, A, a) { var l = this.listOf(me, a.name), i = l.indexOf(A('v')); if (i >= 0) l.splice(i, 1); };
  I.list_set = function (me, o, A, a) { var l = this.listOf(me, a.name), i = Math.floor(num(A('i'))) - 1; if (i >= 0 && i < 5000) { while (l.length < i) l.push(0); l[i] = A('v'); } };
  I.list_clear = function (me, o, A, a) { this.listOf(me, a.name).length = 0; };
  I.list_shuffle = function (me, o, A, a) { var l = this.listOf(me, a.name); for (var i = l.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = l[i]; l[i] = l[j]; l[j] = t; } };
  I.list_sort = function (me, o, A, a) {
    var l = this.listOf(me, a.name), dir = a.dir === 'down' ? -1 : 1;
    l.sort(function (x, y) { return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x) < String(y) ? -1 : String(x) > String(y) ? 1 : 0) * dir; });
  };
  I.list_reverse = function (me, o, A, a) { this.listOf(me, a.name).reverse(); };
  I.list_unique = function (me, o, A, a) { var l = this.listOf(me, a.name), u = l.filter(function (x, i) { return l.indexOf(x) === i; }); l.length = 0; u.forEach(function (x) { l.push(x); }); };
  I.list_range = function (me, o, A, a) {
    var x = Math.floor(num(A('a'))), y = Math.floor(num(A('b'))), l = [], step = x <= y ? 1 : -1; for (var i = x, n = 0; (step > 0 ? i <= y : i >= y) && n < 5000; i += step, n++) l.push(i); this.setVar(me, a.name, l);
  };
  I.list_split = function (me, o, A, a) { var sep = String(a.sep); this.setVar(me, a.name, String(A('t')).split(sep === '' ? '' : sep).map(function (x) { return x !== '' && isFinite(+x) ? +x : x; })); };
  I.list_get_into = function (me, o, A, a) { var l = this.listOf(me, a.name), v = l[Math.floor(num(A('i'))) - 1]; this.setVar(me, a.var, v === undefined ? 0 : v); };
  I.list_random_into = function (me, o, A, a) { var l = this.listOf(me, a.name); this.setVar(me, a.var, l.length ? l[Math.floor(Math.random() * l.length)] : 0); };
  I.list_pop = function (me, o, A, a) { var l = this.listOf(me, a.name); this.setVar(me, a.var, l.length ? l.pop() : 0); };
  I.list_shift = function (me, o, A, a) { var l = this.listOf(me, a.name); this.setVar(me, a.var, l.length ? l.shift() : 0); };

  // text
  I.text_upper = function (me, o, A, a) { this.setVar(me, a.name, String(this.getVar(me, a.name)).toUpperCase()); };
  I.text_lower = function (me, o, A, a) { this.setVar(me, a.name, String(this.getVar(me, a.name)).toLowerCase()); };
  I.text_replace = function (me, o, A, a) { this.setVar(me, a.name, String(this.getVar(me, a.name)).split(String(A('a'))).join(String(A('b')))); };
  I.text_trim = function (me, o, A, a) { this.setVar(me, a.name, String(this.getVar(me, a.name)).trim()); };
  I.text_reverse = function (me, o, A, a) { this.setVar(me, a.name, String(this.getVar(me, a.name)).split('').reverse().join('')); };
  I.text_part = function (me, o, A, a) { var s = String(A('t')), x = Math.max(1, Math.floor(num(A('a')))), y = Math.floor(num(A('b'))); this.setVar(me, a.name, s.slice(x - 1, y)); };
  I.text_add = function (me, o, A, a) { this.setVar(me, a.name, String(this.getVar(me, a.name)) + String(A('t'))); };

  // math
  I.wrap_var = function (me, o, A, a) { var lo = num(A('lo')), hi = num(A('hi')), r = hi - lo; if (r <= 0) return; var v = num(this.getVar(me, a.name)); this.setVar(me, a.name, lo + ((v - lo) % r + r) % r); };
  I.step_var = function (me, o, A, a) { var v = num(this.getVar(me, a.name)), t = num(A('target')), s = Math.abs(num(A('step'))); this.setVar(me, a.name, Math.abs(t - v) <= s ? t : v + (t > v ? s : -s)); };
  I.lerp_var = function (me, o, A, a) { var v = num(this.getVar(me, a.name)); this.setVar(me, a.name, v + (num(A('target')) - v) * clamp(num(A('amount')), 0, 1)); };
  I.rand_dec = function (me, o, A, a) { var x = num(A('a')), y = num(A('b')); this.setVar(me, a.name, x + Math.random() * (y - x)); };
  I.gauss_var = function (me, o, A, a) { this.setVar(me, a.name, XF.gauss(this, me, A('mean'), A('spread'))); };
  I.noise_var = function (me, o, A, a) { this.setVar(me, a.name, noise1(num(A('t')))); };
  I.dice = function (me, o, A, a) { var n = clamp(Math.floor(num(A('n'))), 0, 1000), s = Math.max(1, Math.floor(num(A('sides')))), t = 0; for (var i = 0; i < n; i++) t += 1 + Math.floor(Math.random() * s); this.setVar(me, a.name, t); };
  I.math_fn = function (me, o, A, a) {
    var v = num(A('v')), r;
    switch (a.fn) {
      case 'square root': r = Math.sqrt(Math.max(0, v)); break; case 'square': r = v * v; break; case 'sine': r = Math.sin(v * RAD); break;
      case 'cosine': r = Math.cos(v * RAD); break; case 'tangent': r = Math.tan(v * RAD); break; case 'absolute': r = Math.abs(v); break;
      case 'floor': r = Math.floor(v); break; case 'ceiling': r = Math.ceil(v); break; case 'round': r = Math.round(v); break;
      case 'logarithm': r = v > 0 ? Math.log(v) : 0; break; case 'exponent': r = Math.exp(v); break; case 'sign': r = Math.sign(v); break; case 'negative': r = -v; break;
      default: throw new Error('unknown maths function ' + a.fn);
    }
    this.setVar(me, a.name, isFinite(r) ? r : 0);
  };
  I.percent_var = function (me, o, A, a) { this.setVar(me, a.name, num(A('a')) / 100 * num(A('b'))); };

  // 3D
  I.set_fog = function (me, o, A) {
    var v = num(A('v')); this.sc.fog = v; if (!this.world) return;
    this.world.fog = v > 0 ? new root.THREE.Fog(this.sky, 5, 5 + 200 / v) : null;
  };
  I.set_ambient = function (me, o, A) { if (this.hemi) this.hemi.intensity = num(A('v')); };
  I.set_sun = function (me, o, A) { if (this.sun) this.sun.intensity = num(A('v')); };
  I.set_fov = function (me, o, A) { if (this.camera) { this.camera.fov = clamp(num(A('v')), 10, 150); this.camera.updateProjectionMatrix(); } };
  I.cam_dist = function (me, o, A) { this.cam.dist = Math.max(0.5, num(A('v'))); };
  I.cam_height = function (me, o, A) { this.cam.height = num(A('v')); };
  I.cam_pos3 = function (me, o, A) {
    if (!this.camera) return; this.cam.mode = 'fixed'; this.camera.position.set(num(A('x')), num(A('y')), num(A('z'))); this.camera.lookAt(num(A('tx')), num(A('ty')), num(A('tz')));
  };
  I.cam_orbit = function (me, o, A, a) { var t = this.find(a.obj, me); if (!t || t.mouse) return; this.cam.follow = t.id; this.cam.mode = 'orbit'; this.cam.orbitSpeed = num(A('speed')); };
  I.billboard = function (me, o, A, a, b, need) {
    need(); if (!this.camera) return; var p = this.camera.position; o.ry = Math.atan2(p.x - o.x, p.z - num(o.z)) / RAD;
  };
  I.set_metal = function (me, o, A, a, b, need) { need().metal = clamp(num(A('v')), 0, 1); };
  I.set_rough = function (me, o, A, a, b, need) { need().rough = clamp(num(A('v')), 0, 1); };
  I.set_wire = function (me, o, A, a, b, need) { need().wire = yes(a.on); };
  I.set_flat = function (me, o, A, a, b, need) { need().flat = yes(a.on); };
  I.set_shadow = function (me, o, A, a, b, need) { need().shadow = yes(a.on); };
  I.floor_color = function (me, o, A, a) { this.sc.floorColor = String(a.c); if (this.floorMesh) this.floorMesh.material.color.set(String(a.c)); };
  I.floor_show = function (me, o, A, a) { this.sc.floor = yes(a.state); if (this.floorMesh) this.floorMesh.visible = this.sc.floor; };
  I.light_power = function (me, o, A, a, b, need) { need().power = Math.max(0, num(A('v'))); };
  I.fall_respawn = function (me, o, A, a, b, need) { need(); if (num(o.y) < num(A('y')) && o._hx != null) { o.x = o._hx; o.y = o._hy; o.z = o._hz; o.vx = o.vy = o.vz = 0; } };
  I.set_size3 = function (me, o, A, a, b, need) { need(); o.w = Math.max(0.01, num(A('w'))); o.h = Math.max(0.01, num(A('h'))); o.d = Math.max(0.01, num(A('d'))); };
  I.spawn3 = function (me, o, A, a) { var c = this.cloneOf(a.obj, me); c.x = num(A('x')); c.y = num(A('y')); c.z = num(A('z')); };

  // ---------------------------------------------------------------- blocks that take time or hold other blocks
  GN.slide_x = function* (me, o, A, a) { if (!o) return; yield* this.tweenObj(o, { x: num(A('x')) }, A('secs'), a.ease); };
  GN.slide_y = function* (me, o, A, a) { if (!o) return; yield* this.tweenObj(o, this.three ? { z: num(A('y')) } : { y: num(A('y')) }, A('secs'), a.ease); };
  GN.glide_by = function* (me, o, A, a) {
    if (!o) return; var to = { x: num(o.x) + num(A('dx')) }; if (this.three) to.z = num(o.z) + num(A('dy')); else to.y = num(o.y) + num(A('dy'));
    yield* this.tweenObj(o, to, A('secs'), a.ease);
  };
  GN.glide_obj = function* (me, o, A, a) {
    if (!o) return; var t = this.find(a.obj, me); if (!t) return; var to = { x: t.x }; if (this.three) { to.y = t.y; to.z = t.z; } else to.y = t.y;
    yield* this.tweenObj(o, to, A('secs'), a.ease);
  };
  GN.wiggle = function* (me, o, A) {
    if (!o) return; var bx = o.x, by = o.y, p = num(A('power')), t0 = this.time, d = Math.max(0.01, num(A('secs'))), dt0 = this.dt;
    while (this.time - t0 < d) { var k = 1 - (this.time - t0) / d; o.x = bx + (Math.random() - 0.5) * 2 * p * k; o.y = by + (Math.random() - 0.5) * 2 * p * k; yield; }
    o.x = bx; o.y = by; void dt0;
  };
  GN.squash = function* (me, o, A) {
    if (!o) return; var sx = o.sx == null ? 1 : o.sx, sy = o.sy == null ? 1 : o.sy, am = num(A('amount')), t0 = this.time, d = Math.max(0.02, num(A('secs')));
    while (this.time - t0 < d) { var k = Math.sin(Math.PI * (this.time - t0) / d); o.sx = sx * (1 + am * k); o.sy = sy * (1 - am * k); yield; }
    o.sx = sx; o.sy = sy;
  };
  GN.pop_in = function* (me, o, A) {
    if (!o) return; var sx = o.sx == null ? 1 : o.sx, sy = o.sy == null ? 1 : o.sy, sz = o.sz == null ? 1 : o.sz; o.visible = true;
    var t0 = this.time, d = Math.max(0.02, num(A('secs')));
    while (this.time - t0 < d) { var k = S.EASE.back((this.time - t0) / d); o.sx = sx * k; o.sy = sy * k; o.sz = sz * k; yield; }
    o.sx = sx; o.sy = sy; o.sz = sz;
  };
  GN.grow_to = function* (me, o, A, a) {
    if (!o) return; var k = num(A('v')) / 100; yield* this.tweenObj(o, { sx: (o.sx < 0 ? -1 : 1) * k, sy: (o.sy < 0 ? -1 : 1) * k, sz: k }, A('secs'), a.ease);
  };
  GN.typewriter = function* (me, o, A) {
    if (!o) return; var full = String(A('t')), d = Math.max(0.005, num(A('secs')));
    for (var i = 1; i <= full.length; i++) { o.text = full.slice(0, i); var until = this.time + d; do { yield; } while (this.time < until); }
  };
  GN.flash_color = function* (me, o, A, a) {
    if (!o) return; var was = o.color; o.color = String(a.c); var until = this.time + num(A('secs')); do { yield; } while (this.time < until); o.color = was;
  };
  GN.fade_volume = function* (me, o, A) {
    var v0 = S.getVolume(), v1 = clamp(num(A('v')) / 100, 0, 1), d = Math.max(0.01, num(A('secs'))), t0 = this.rtime;
    while (this.rtime - t0 < d) { S.setVolume(v0 + (v1 - v0) * (this.rtime - t0) / d); yield; }
    S.setVolume(v1);
  };

  // holding blocks
  GN.for_each = function* (me, o, A, a, b) {
    var list = a.obj === 'me' ? (me && !me.stage ? [me] : []) : this.findAll(a.obj, null).slice(0, 1500);
    for (var i = 0; i < list.length; i++) {
      if (!list[i].alive) continue;
      if (++this.fastOps > 300000) throw new Error('too much work in one frame');
      var r = yield* this.run(list[i], b.in || []); if (r && list[i].alive) return r;
    }
  };
  GN.for_i = function* (me, o, A, a, b) {
    var x = Math.floor(num(A('a'))), y = Math.floor(num(A('b'))), step = x <= y ? 1 : -1, n = 0;
    for (var i = x; (step > 0 ? i <= y : i >= y) && n < 100000; i += step, n++) {
      this.setVar(me, a.name, i); if (++this.fastOps > 300000) throw new Error('too much work in one frame');
      var r = yield* this.run(me, b.in || []); if (r) return r;
    }
  };
  GN.once = function* (me, o, A, a, b) {
    var key = (me.id || 'stage') + '|' + (b._oid || (b._oid = ++this.sidN)); if (this.onceSet[key]) return; this.onceSet[key] = 1;
    return yield* this.run(me, b.in || []);
  };
  GN.repeat_every = function* (me, o, A, a, b) {
    for (;;) { var until = this.time + Math.max(0.02, num(A('secs'))); do { yield; } while (this.time < until); var r = yield* this.run(me, b.in || []); if (r) return r; }
  };
  GN.cooldown = function* (me, o, A, a, b) {
    var key = (me.id || 'stage') + '|' + (b._oid || (b._oid = ++this.sidN)), last = this.cool[key];
    if (last != null && this.time - last < num(A('secs'))) return; this.cool[key] = this.time;
    return yield* this.run(me, b.in || []);
  };
  GN.after_do = function* (me, o, A, a, b) { var until = this.time + num(A('secs')); do { yield; } while (this.time < until); return yield* this.run(me, b.in || []); };
  GN.if_random = function* (me, o, A, a, b) { if (Math.random() * 100 < num(A('p'))) return yield* this.run(me, b.in || []); };
  GN.if_key = function* (me, o, A, a, b) { if (this.isKey(kn(a.key))) return yield* this.run(me, b.in || []); };
  GN.if_touch = function* (me, o, A, a, b) { if (this.touching(me, a.obj)) return yield* this.run(me, b.in || []); };
  GN.if_near = function* (me, o, A, a, b) {
    var t = this.find(a.obj, me); if (t && me && Math.hypot(t.x - me.x, t.y - me.y, this.three ? num(t.z) - num(me.z) : 0) <= num(A('d'))) return yield* this.run(me, b.in || []);
  };
  GN.if_see = function* (me, o, A, a, b) { if (this.sees(me, this.find(a.obj, me), num(A('d')))) return yield* this.run(me, b.in || []); };
  GN.wait_frames = function* (me, o, A) { var n = Math.max(1, Math.floor(num(A('n')))); for (var i = 0; i < n; i++) yield; };
  GN.wait_msg = function* (me, o, A, a) { var t0 = this.bTick, m = String(a.msg); while (!(this.msgAt[m] > t0)) yield; };
  GN.wait_key = function* (me, o, A, a) { var k = kn(a.key); while (!(k === 'any' ? Object.keys(this.pressed).length : this.pressed[k])) yield; };
  GN.wait_tap = function* () { var t0 = this.tapN; while (this.tapN === t0) yield; };
  GN.wait_touch = function* (me, o, A, a) { while (!this.touching(me, a.obj)) yield; };
  GN.wait_near = function* (me, o, A, a) {
    for (;;) { var t = this.find(a.obj, me); if (t && me && Math.hypot(t.x - me.x, t.y - me.y, this.three ? num(t.z) - num(me.z) : 0) <= num(A('d'))) return; yield; }
  };
  GN.wait_see = function* (me, o, A, a) { while (!this.sees(me, this.find(a.obj, me))) yield; };
  GN.stop_scripts_of = function* (me, o, A, a) {
    var set = a.obj === 'me' ? (me ? [me] : []) : this.findAll(a.obj, null); this.threads = this.threads.filter(function (t) { return set.indexOf(t.me) < 0; });
    if (set.indexOf(me) >= 0) return 'stop';
  };
  GN.wait_swipe = function* (me, o, A, a) { var t0 = this.swipeN; while (this.swipeN === t0) yield; this.setVar(me, a.name, this.swipeDir); };

  // timers and time
  GN.slowmo = function* (me, o, A) { var was = this.timeScale; this.timeScale = Math.max(0, num(A('v')) / 100); yield* this.waitReal(A('secs')); this.timeScale = was; };
  GN.hitstop = function* (me, o, A) { var was = this.timeScale; this.timeScale = 0; yield* this.waitReal(A('secs')); this.timeScale = was; };
  GN.time_tween = function* (me, o, A) {
    var v0 = this.timeScale, v1 = Math.max(0, num(A('v')) / 100), d = Math.max(0.01, num(A('secs'))), t0 = this.rtime;
    while (this.rtime - t0 < d) { this.timeScale = v0 + (v1 - v0) * (this.rtime - t0) / d; yield; }
    this.timeScale = v1;
  };

  // camera and screen
  GN.cam_pan = function* (me, o, A, a) { this.cam.follow = ''; yield* this.tweenObj(this.cam, { x: num(A('x')), y: num(A('y')) }, A('secs'), a.ease); };
  GN.cam_zoom_to = function* (me, o, A, a) { yield* this.tweenObj(this.cam, { zoom: Math.max(0.05, num(A('v')) / 100) }, A('secs'), a.ease); };
  GN.cam_kick = function* (me, o, A) {
    var z0 = this.cam.zoom, k = 1 + num(A('v')) / 100, t0 = this.time, d = Math.max(0.02, num(A('secs')));
    while (this.time - t0 < d) { this.cam.zoom = z0 * (1 + (k - 1) * Math.sin(Math.PI * (this.time - t0) / d)); yield; }
    this.cam.zoom = z0;
  };
  GN.fade_screen = function* (me, o, A, a) {
    var out = a.dir === 'out to', t0 = this.rtime, d = Math.max(0.01, num(A('secs')));
    while (this.rtime - t0 < d) { var u = (this.rtime - t0) / d; this.fade = { c: String(a.c), a: out ? u : 1 - u }; yield; }
    this.fade = out ? { c: String(a.c), a: 1 } : null;
  };

  // UI and scenes
  GN.dialog = function* (me, o, A) {
    this.dialog = { t: String(A('t')) }; var t0 = this.tapN; yield; while (this.tapN === t0) yield; this.dialog = null;
  };
  GN.fade_to_scene = function* (me, o, A, a) {
    if (!a.scene) throw new Error('pick a scene');
    var t0 = this.rtime, d = 0.5; while (this.rtime - t0 < d) { this.fade = { c: '#000000', a: (this.rtime - t0) / d }; yield; }
    this.fade = { c: '#000000', a: 1 }; this.fadeIn = true; this.goScene(a.scene);
  };

  // AI
  GN.path_walk = function* (me, o, A) {
    if (!o) return; var path = this.findPath(o, num(A('x')), this.three ? num(A('y')) : num(A('y')));
    if (!path) throw new Error('there is no way there');
    for (var i = 0; i < path.length; i++) { while (!this.walkStep(o, path[i].x, path[i].y, num(A('speed')))) yield; }
  };
  GN.follow_points = function* (me, o, A) {
    if (!o) return; var pts = parsePoints(A('pts')); for (var i = 0; i < pts.length; i++) { while (!this.walkStep(o, pts[i].x, pts[i].y, num(A('speed')))) yield; }
  };
  GN.patrol_points = function* (me, o, A) {
    if (!o) return; var pts = parsePoints(A('pts')); if (!pts.length) return;
    for (;;) for (var i = 0; i < pts.length; i++) { while (!this.walkStep(o, pts[i].x, pts[i].y, num(A('speed')))) yield; }
  };

  // 3D
  GN.glide3 = function* (me, o, A, a) { if (!o) return; yield* this.tweenObj(o, { x: num(A('x')), y: num(A('y')), z: num(A('z')) }, A('secs'), a.ease); };
  GN.spin3 = function* (me, o, A, a) { if (!o) return; var k = 'r' + (a.axis === 'x' || a.axis === 'z' ? a.axis : 'y'); o[k] = num(o[k]) + num(A('deg')) * this.dt; };

  // JavaScript blocks
  GN.js = function* (me, o, A, a, b) { yield* this.runJS(me, b, a.code, 'run'); };
  GN.js_var = function* (me, o, A, a, b) { var v = yield* this.runJS(me, b, a.code, 'value'); this.setVar(me, a.name, v === undefined ? 0 : v); };
  GN.js_if = function* (me, o, A, a, b) { var v = yield* this.runJS(me, b, a.code, 'value'); if (v) return yield* this.run(me, b.in || []); };
  GN.list_each = function* (me, o, A, a, b) {
    var l = this.listOf(me, a.name).slice(0, 5000);
    for (var i = 0; i < l.length; i++) { this.setVar(me, a.var, l[i]); if (++this.fastOps > 300000) throw new Error('too much work in one frame'); var r = yield* this.run(me, b.in || []); if (r) return r; }
  };

  // ================================================================ JavaScript blocks
  /* The code a person types in a "Run JavaScript" block. It only runs where the game runs by itself: in the
     sandboxed player frame (no way to reach the app) or in an exported page - never in the editor page.
     Every loop in the code gets a stopwatch check, so a loop that never ends stops with a message instead
     of freezing the game. */
  S.JS_LIMIT = 100;       // milliseconds one piece of code may run before it is stopped
  S.JS_PARAMS = ['__g', 'game', 'me', 'self', 'objects', 'vars', 'input', 'sound', 'spawn', 'destroy', 'wait', 'waitUntil', 'nextFrame',
    'random', 'randint', 'choose', 'clamp', 'lerp', 'dist', 'print', 'rad', 'deg'];
  var jsClock = { t0: 0, last: 0, n: 0, fresh: true };
  function jsGuard() {
    var now = performance.now();
    if (jsClock.fresh || now - jsClock.last > 30) { jsClock.fresh = false; jsClock.t0 = now; jsClock.n = 0; }
    else if (++jsClock.n % 8 === 0 && now - jsClock.t0 > S.JS_LIMIT) { jsClock.fresh = true; throw new Error('your code ran for more than ' + S.JS_LIMIT + ' ms in one go - is there a loop that never ends?'); }
    jsClock.last = now;
  }
  /* Put a stopwatch into every while/for loop: while (c) becomes while (__g() || (c)). */
  S.guardLoops = function (src) {
    var out = '', i = 0, n = src.length, prev = '';
    function copyString(q) {
      var s = i; i++;
      while (i < n && src[i] !== q) { if (src[i] === '\\') i++; i++; }
      i++; return src.slice(s, i);
    }
    function copyTemplate() {
      var s = i; i++;
      while (i < n && src[i] !== '`') {
        if (src[i] === '\\') i += 2;
        else if (src[i] === '$' && src[i + 1] === '{') { var d = 1; i += 2; while (i < n && d > 0) { if (src[i] === '{') d++; else if (src[i] === '}') d--; else if (src[i] === '"' || src[i] === "'") { copyString(src[i]); continue; } i++; } }
        else i++;
      }
      i++; return src.slice(s, i);
    }
    function closeOf(from) {   // index of the ")" that matches the "(" at from, or -1
      var d = 0, j = from;
      for (; j < n; j++) {
        var c = src[j];
        if (c === '"' || c === "'") { var s0 = i; i = j; copyString(c); j = i - 1; i = s0; }
        else if (c === '`') { var s1 = i; i = j; copyTemplate(); j = i - 1; i = s1; }
        else if (c === '/' && src[j + 1] === '/') { while (j < n && src[j] !== '\n') j++; }
        else if (c === '/' && src[j + 1] === '*') { j = src.indexOf('*/', j + 2); if (j < 0) return -1; j++; }
        else if (c === '(') d++;
        else if (c === ')') { d--; if (d === 0) return j; }
      }
      return -1;
    }
    function splitTop(text) {   // split at top-level ";"
      var parts = [], d = 0, s = 0, j, save = [src, n, i];
      src = text; n = text.length;
      for (j = 0; j < n; j++) {
        var c = src[j];
        if (c === '"' || c === "'") { i = j; copyString(c); j = i - 1; }
        else if (c === '`') { i = j; copyTemplate(); j = i - 1; }
        else if (c === '(' || c === '[' || c === '{') d++;
        else if (c === ')' || c === ']' || c === '}') d--;
        else if (c === ';' && d === 0) { parts.push(src.slice(s, j)); s = j + 1; }
      }
      parts.push(src.slice(s)); src = save[0]; n = save[1]; i = save[2];
      return parts;
    }
    while (i < n) {
      var c = src[i], d2 = src[i + 1];
      if (c === '/' && d2 === '/') { var e = src.indexOf('\n', i); if (e < 0) e = n; out += src.slice(i, e); i = e; }
      else if (c === '/' && d2 === '*') { var e2 = src.indexOf('*/', i + 2); e2 = e2 < 0 ? n : e2 + 2; out += src.slice(i, e2); i = e2; }
      else if (c === '"' || c === "'") { out += copyString(c); prev = 'v'; }
      else if (c === '`') { out += copyTemplate(); prev = 'v'; }
      else if (c === '/' && !/[\w)\]]/.test(prev)) {   // a regular expression
        var s2 = i; i++; var cls = false; while (i < n && (src[i] !== '/' || cls) && src[i] !== '\n') { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; i++; }
        i++; while (i < n && /[a-z]/i.test(src[i])) i++; out += src.slice(s2, i); prev = 'v';
      }
      else if (/[A-Za-z_$]/.test(c)) {
        var s3 = i; while (i < n && /[\w$]/.test(src[i])) i++;
        var word = src.slice(s3, i), before = out.replace(/\s+$/, '').slice(-1);
        if ((word === 'while' || word === 'for') && before !== '.') {
          var j = i, extra = ''; while (j < n && /\s/.test(src[j])) j++;
          if (word === 'for' && src.slice(j, j + 5) === 'await') { j += 5; extra = ' await'; while (j < n && /\s/.test(src[j])) j++; }
          if (src[j] === '(') {
            var close = closeOf(j);
            if (close > 0) {
              var inner = src.slice(j + 1, close);
              if (word === 'while') out += 'while' + extra + '(__g()||(' + inner + '))';
              else {
                var parts = splitTop(inner);
                if (parts.length === 3) out += 'for' + extra + '(' + parts[0] + ';' + (parts[1].trim() === '' ? '__g()||true' : '__g()||(' + parts[1] + ')') + ';' + parts[2] + ')';
                else out += 'for' + extra + '(' + inner + ')';
              }
              i = close + 1; prev = ')'; continue;
            }
          }
        }
        out += word; prev = /^(return|typeof|case|in|of|new|delete|void|throw|else|do)$/.test(word) ? '' : 'v';
      }
      else { out += c; if (!/\s/.test(c)) prev = c; i++; }
    }
    return out;
  };
  var jsCache = Object.create(null), AsyncFn = null;
  try { AsyncFn = Object.getPrototypeOf(async function () {}).constructor; } catch (e) { AsyncFn = null; }
  /* mode "run": a block of statements; "value": one expression, or statements that return a value */
  S.jsCompile = function (code, mode) {
    code = String(code == null ? '' : code); var key = mode + '\u0001' + code; if (jsCache[key]) return jsCache[key];
    var isAsync = /\bawait\b/.test(code), Ctor = isAsync && AsyncFn ? AsyncFn : Function, body = S.guardLoops(code), fn = null, lastErr = null;
    if (mode === 'value') { try { fn = new Ctor(S.JS_PARAMS.join(','), '"use strict";return (' + body + '\n);'); } catch (e) { lastErr = e; fn = null; } }
    if (!fn) {
      try { fn = new Ctor(S.JS_PARAMS.join(','), '"use strict";' + body); }
      catch (e2) { throw new Error('syntax error: ' + (e2.message || e2)); }
    }
    return (jsCache[key] = { fn: fn, async: isAsync && !!AsyncFn });
  };
  /* '' if it parses, else why not (nothing is run) - for the editor to show under the box. */
  S.jsCheck = function (code, mode) { try { S.jsCompile(code, mode || 'run'); return ''; } catch (e) { return e.message; } };
  function jsLine(e) {
    var m = /eval at [^\n]*?<anonymous>:(\d+):(\d+)\)?/.exec(String(e && e.stack || '')) || /<anonymous>:(\d+):(\d+)/.exec(String(e && e.stack || ''));
    return m ? Math.max(1, +m[1] - 2) : 0;
  }
  G.jsErr = function (me, b, e, mode) {
    var line = jsLine(e), what = (b && b.op === 'js_var' ? 'JavaScript value' : b && b.op === 'js_if' ? 'JavaScript condition' : mode === 'expr' ? 'js() expression' : 'Run JavaScript');
    var msg = (me && me.name ? 'on "' + me.name + '": ' : '') + what + (line ? ' - line ' + line : '') + ': ' + String(e && e.message || e);
    var key = 'js:' + (b && b._oid || '') + msg; if (this.errors[key]) return; this.errors[key] = 1;
    this.log(msg, 'error');
  };
  G.waitFor = function (fn) { var self = this; return new Promise(function (res, rej) { self.waiters.push({ test: fn, res: res, rej: rej }); }); };
  /* run one JavaScript block (a generator, so code with "await" can pause the script) */
  G.runJS = function* (me, b, code, mode) {
    if (b._dead) return undefined;
    if (!this.opts.allowJS) {
      this.errors.nojs || (this.errors.nojs = 1, this.log('JavaScript blocks only run in the game player. This test runs in the editor page, so they were skipped - press Play to use them.', 'error'));
      return undefined;
    }
    var comp;
    try { comp = S.jsCompile(code, mode); } catch (e) { this.jsErr(me, b, e); b._dead = true; return undefined; }
    var t0 = performance.now(), api = this.jsApi(me), result;
    jsClock.fresh = true;
    try {
      result = comp.fn.apply(null, api);
      if (comp.async && result && typeof result.then === 'function') {
        var done = false, failed = null, value;
        result.then(function (v) { done = true; value = v; }, function (e) { done = true; failed = e; });
        while (!done) yield;
        if (failed) throw failed;
        result = value;
      } else if (comp.async) result = undefined;
    } catch (e) {
      this.jsErr(me, b, e);
      if (/ran for more than/.test(String(e && e.message))) { b._slow = (b._slow || 0) + 1; if (b._slow >= 3) { b._dead = true; this.log('That JavaScript block was switched off because it kept running too long.', 'error'); } }
      return undefined;
    }
    var took = performance.now() - t0; if (took > 40 && !this.errors['slow' + (b._oid || '')]) { this.errors['slow' + (b._oid || '')] = 1; this.log('JavaScript block took ' + Math.round(took) + ' ms - keep it short, it runs every time the script reaches it.', 'info'); }
    return result;
  };
  /* js("...") inside an expression */
  G.jsValue = function (me, code) {
    if (!this.opts.allowJS) { this.errors.nojs || (this.errors.nojs = 1, this.log('js() only runs in the game player, not in the editor page.', 'error')); return 0; }
    var comp; try { comp = S.jsCompile(code, 'value'); } catch (e) { this.jsErr(me, null, e, 'expr'); return 0; }
    if (comp.async) { this.jsErr(me, null, new Error('js() cannot use await - use a Run JavaScript block'), 'expr'); return 0; }
    jsClock.fresh = true;
    try { var v = comp.fn.apply(null, this.jsApi(me)); return v === undefined ? 0 : v; } catch (e) { this.jsErr(me, null, e, 'expr'); return 0; }
  };
  /* The small set of things the code can use. Built once for each object, then reused. */
  G.wrapObj = function (o) {
    if (!o || typeof o !== 'object') return o;
    if (!this.wraps) this.wraps = new WeakMap();
    var w = this.wraps.get(o); if (w) return w;
    var g = this, methods = {
      moveBy: function (dx, dy, dz) { o.x = num(o.x) + num(dx); o.y = num(o.y) + num(dy); if (dz) o.z = num(o.z) + num(dz); return w; },
      moveTo: function (x, y, z) { o.x = num(x); o.y = num(y); if (z != null) o.z = num(z); return w; },
      say: function (text, secs) { o.say = { text: String(text), until: g.time + (secs == null ? 2 : num(secs)) }; },
      show: function () { o.visible = true; }, hide: function () { o.visible = false; },
      destroy: function () { g.kill(o); },
      touching: function (what) { var t = what && typeof what === 'object' ? (what.__raw || what) : null; return t ? !!(t.alive && t.visible !== false && g.overlap(o, t)) : g.touching(o, what); },
      distanceTo: function (name) { var t = typeof name === 'object' ? name.__raw || name : g.find(name, o); return t ? Math.hypot(t.x - o.x, t.y - o.y, g.three ? num(t.z) - num(o.z) : 0) : Infinity; },
      angleTo: function (name) { var t = typeof name === 'object' ? name.__raw || name : g.find(name, o); return t ? Math.atan2(t.y - o.y, t.x - o.x) / RAD : 0; },
      lookAt: function (name) { var t = g.find(name, o); if (t) { if (g.three) o.ry = Math.atan2(t.x - o.x, num(t.z) - num(o.z)) / RAD; else o.rot = Math.atan2(t.y - o.y, t.x - o.x) / RAD; } },
      hasTag: function (t) { return tags(o).indexOf(' ' + String(t).replace(/#/g, '') + ' ') >= 0; },
      addTag: function (t) { t = String(t).replace(/#/g, ''); if (t && tags(o).indexOf(' ' + t + ' ') < 0) o.tags = ((o.tags || '') + ' ' + t).trim(); },
      clone: function (x, y) { var c = g.cloneOf('me', o); if (x != null) c.x = num(x); if (y != null) c.y = num(y); return g.wrapObj(c); },
      push: function (fx, fy) { o.vx = num(o.vx) + num(fx); o.vy = num(o.vy) + num(fy); },
      jump: function (power) { o.vy = g.three ? num(power == null ? 8 : power) : -num(power == null ? 620 : power); o.onGround = false; }
    };
    w = new Proxy(o, {
      get: function (t, k) { if (k === '__raw') return t; if (typeof k === 'string' && Object.prototype.hasOwnProperty.call(methods, k)) return methods[k]; return t[k]; },
      set: function (t, k, v) { if (k === 'alive' || k === 'id' || k === 'vars' || k === 'scripts') return true; t[k] = v; return true; },
      has: function (t, k) { return k in t || k in methods; }
    });
    this.wraps.set(o, w); return w;
  };
  G.jsApi = function (me) {
    if (!this.apis) this.apis = new Map();
    var cached = this.apis.get(me); if (cached) return cached;
    var g = this, W = function (o) { return g.wrapObj(o); }, raw = function (x) { return x && typeof x === 'object' ? (x.__raw || x) : x; };
    var self = W(me);
    var vars = new Proxy({}, {
      get: function (t, k) { return typeof k === 'string' ? g.getVar(me, k) : undefined; },
      set: function (t, k, v) { if (typeof k === 'string') g.setVar(me, k, v); return true; },
      has: function (t, k) { return typeof k === 'string'; }
    });
    var cam = { get x() { return g.cam.x; }, set x(v) { g.cam.x = num(v); g.cam.follow = ''; }, get y() { return g.cam.y; }, set y(v) { g.cam.y = num(v); g.cam.follow = ''; },
      get zoom() { return g.cam.zoom; }, set zoom(v) { g.cam.zoom = Math.max(0.05, num(v)); }, follow: function (name) { var t = g.find(name, me); g.cam.follow = t ? t.id : ''; } };
    var game = {
      get time() { return g.time; }, get dt() { return g.dt; }, get frame() { return g.frame; }, get fps() { return Math.round(g.fps || 60); },
      get width() { return g.game.width; }, get height() { return g.game.height; }, get scene() { return g.sc.name; }, get over() { return !!g.ended; },
      get gravity() { return g.gravity; }, set gravity(v) { g.gravity = num(v); }, get timeScale() { return g.timeScale; }, set timeScale(v) { g.timeScale = Math.max(0, num(v)); },
      get is3D() { return !!g.three; }, camera: cam,
      broadcast: function (m) { g.broadcast(String(m)); },
      goScene: function (n) { var l = g.game.scenes, s = typeof n === 'number' ? l[n - 1] : l.filter(function (q) { return q.name === n || q.id === n; })[0]; if (!s) throw new Error('there is no scene ' + n); g.nextScene = s.id; },
      restart: function () { g.nextScene = g.sc.id; },
      end: function (t) { if (!g.ended) { g.ended = String(t == null ? 'Game over' : t); if (g.opts.onEnd) g.opts.onEnd(g.ended); } },
      shake: function (p, s) { g.shakeP = num(p == null ? 8 : p); g.shakeT = num(s == null ? 0.3 : s); },
      flash: function (c, s) { g.flashC = String(c || '#ffffff'); g.flashT = g.flashD = Math.max(0.01, num(s == null ? 0.2 : s)); },
      background: function (c) { g.bg = String(c); },
      burst: function (x, y, n, c) { g.puff({ x: num(x), y: num(y), z: 0 }, Math.min(400, num(n == null ? 20 : n)), String(c || '#ffd166'), { speed: 260, g: 500, up: 60 }); },
      save: function (k, v) { remember(g.game.name + '.' + k, v); }, load: function (k, d) { var v = remember(g.game.name + '.' + k); return v === undefined ? d : v; },
      message: function (t, s) { g.msgs.push({ t: String(t), until: g.time + num(s == null ? 2 : s), where: 'top' }); }
    };
    var objects = {
      get: function (name) { var o = g.find(name, me); return o && !o.mouse ? W(o) : null; },
      all: function (name) { return g.findAll(name, null).map(W); },
      count: function (name) { return g.findAll(name, null).length; },
      tagged: function (tag) { return g.findAll('#' + String(tag).replace(/#/g, ''), null).map(W); },
      nearest: function (x, y, name) { var best = null, bd = 1e18; (name ? g.findAll(name, null) : g.objs.filter(function (q) { return q.alive; })).forEach(function (q) { var d = Math.hypot(q.x - x, q.y - y); if (d < bd) { bd = d; best = q; } }); return best ? W(best) : null; },
      list: function () { return g.objs.filter(function (q) { return q.alive; }).map(W); }
    };
    var input = {
      key: function (k) { return g.isKey(kn(k)); }, pressed: function (k) { return !!g.pressed[kn(k)]; }, released: function (k) { return !!g.released[kn(k)]; },
      get any() { return g.isKey('any'); }, get x() { return g.mouse.x; }, get y() { return g.mouse.y; }, get down() { return !!g.mouse.down; },
      get screenX() { return g.mouse.sx || 0; }, get screenY() { return g.mouse.sy || 0; }, get lastKey() { return g.lastKey || ''; },
      get tiltX() { g.tiltOn(); return g.tilt.x; }, get tiltY() { g.tiltOn(); return g.tilt.y; }
    };
    var sound = {
      beep: function (f, s, w) { S.beep(num(f == null ? 440 : f), num(s == null ? 0.15 : s), w || 'square'); }, note: function (n, s) { S.beep(S.noteFreq(n), num(s == null ? 0.25 : s), 'triangle'); },
      sfx: function (k) { try { S.sfx(k); } catch (e) {} if (['coin', 'jump', 'hit', 'laser', 'power', 'explode', 'click'].indexOf(k) < 0) S.sfx2(k); },
      play: function (name) { var a = (g.game.assets || []).filter(function (x) { return x.type === 'sound' && (x.name === name || x.id === name); })[0]; if (!a) throw new Error('there is no sound called ' + name); S.playSound(g.game, a.id); },
      stop: function () { S.stopSounds(); }, volume: function (v) { S.setVolume(num(v) / 100); }, speak: function (t) { if (root.speechSynthesis && root.SpeechSynthesisUtterance) root.speechSynthesis.speak(new root.SpeechSynthesisUtterance(String(t))); }
    };
    var spawn = function (name, x, y, props) { var c = g.cloneOf(raw(name) && typeof raw(name) === 'object' ? raw(name).name : name, me); if (x != null) c.x = num(x); if (y != null) c.y = num(y); if (props) Object.keys(props).forEach(function (k) { if (k !== 'vars' && k !== 'scripts') c[k] = props[k]; }); return W(c); };
    var destroy = function (x) { var t = x === undefined ? me : typeof x === 'string' ? g.find(x, me) : raw(x); if (t && !t.mouse) g.kill(t); };
    var fresh = function (res) { return function (v) { jsClock.fresh = true; res(v); }; };
    var wait = function (secs) { return new Promise(function (res) { g.waiters.push({ t: g.time + Math.max(0, num(secs)), res: fresh(res) }); }); };
    var waitUntil = function (fn) { return new Promise(function (res, rej) { g.waiters.push({ test: fn, res: fresh(res), rej: rej }); }); };
    var nextFrame = function () { return new Promise(function (res) { g.waiters.push({ t: -1, res: fresh(res) }); }); };
    var api = [jsGuard, game, self, self, objects, vars, input, sound, spawn, destroy, wait, waitUntil, nextFrame,
      function (a, b) { return XF.random(g, me, a, b); }, function (a, b) { return XF.randint(g, me, a, b); }, function () { return XF.choose.apply(null, [g, me].concat([].slice.call(arguments))); },
      clamp, function (a, b, t) { return num(a) + (num(b) - num(a)) * num(t); }, function (a, b, c, d) { return Math.hypot(num(c) - num(a), num(d) - num(b)); },
      function () { g.log([].slice.call(arguments).map(function (x) { return typeof x === 'object' ? JSON.stringify(x) : String(x); }).join(' ')); },
      function (d) { return num(d) * RAD; }, function (r) { return num(r) / RAD; }];
    this.apis.set(me, api); return api;
  };
  G.tiltOn = function () {
    if (this.tilt) return; var self = this; this.tilt = { x: 0, y: 0 };
    try { root.addEventListener('deviceorientation', this.onTilt = function (e) { self.tilt.x = Math.round(num(e.gamma)); self.tilt.y = Math.round(num(e.beta)); }); } catch (e) {}
  };

  root.PyStudio = S;
}(typeof window !== 'undefined' ? window : this));
