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
    ctx.globalAlpha *= o.opacity == null ? 1 : Math.max(0, Math.min(1, +o.opacity));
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
      var L = mesh.userData.light; L.color.set(o.color || '#fff'); L.intensity = +o.power || 2; L.distance = +o.range || 20;
      mesh.userData.bulb.material.color.set(o.color || '#fff'); mesh.userData.bulb.visible = !!o._editor; return;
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
    mat.color.set(o.color || '#5fd38d');
    mat.metalness = o.metal == null ? 0.1 : +o.metal; mat.roughness = o.rough == null ? 0.6 : +o.rough;
    mat.emissive.set(o.emissive || '#000000'); mat.wireframe = !!o.wire; mat.flatShading = !!o.flat;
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
      a.decodeAudioData(bytes.buffer, function (buf) { sounds[id] = buf; go(buf); }, function () {});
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
    this.scale = 1; this.timeScale = 1; this.running = false; this.errors = {}; this.dt = 0; this.sidN = 0;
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
    this.bg = sc.bg || '#1d2333'; this.sky = sc.sky || '#87b5e8';
    this.gravity = num(sc.gravity != null ? sc.gravity : this.three ? 20 : 1400);
    var cam = sc.camera || {};
    this.cam = { x: num(cam.x != null ? cam.x : game.width / 2), y: num(cam.y != null ? cam.y : game.height / 2), zoom: num(cam.zoom || 1) || 1,
      follow: cam.follow || '', smooth: 0.12, mode: cam.mode || 'third person', z: num(cam.z) };
    var layers = sc.layers || [];
    this.layerOf = {}; layers.forEach(function (l, i) { self.layerOf[l.id] = { i: i, l: l }; });
    (sc.objects || []).forEach(function (o) { self.add(o, false); });
    this.stage = { name: 'stage', id: 'stage', vars: this.sceneVars, alive: true, x: 0, y: 0, z: 0, stage: true, scripts: sc.scripts || [] };
    this.fixIds(this.stage.scripts);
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
    var self = this; msg = String(msg);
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
      case 'front': need(); this.objs.splice(this.objs.indexOf(o), 1); this.objs.push(o); break;
      case 'back': need(); this.objs.splice(this.objs.indexOf(o), 1); this.objs.unshift(o); break;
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
      case 'cam_follow': this.cam.follow = a.obj === 'me' && o ? o.id : (this.find(a.obj, me) || {}).id || ''; this.cam.smooth = Math.max(0.01, Math.min(1, num(A('amount')))); break;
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
      default: throw new Error('this block is not known to this player - update PyCmd');
    }
  };
  G.kill = function (o) {
    var self = this; if (!o.alive) return;
    o.alive = false; this.deadN = (this.deadN || 0) + 1; delete this.byId[o.id];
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
      if (down && !self.keys[k]) self.pressed[k] = true;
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
      ac(); var p = where(e); self.mouse.down = true; self.ptr[e.pointerId] = 1; start = { x: e.clientX, y: e.clientY, t: Date.now() };
      if (self.touchPad(p.sx, p.sy, e.pointerId, true)) return;
      self.click(p.sx, p.sy);
      try { c.setPointerCapture(e.pointerId); } catch (x) {}
    };
    this.onMove = function (e) { where(e); var d = self.dragging; if (d && d.alive) { var hud = self.isHud(d); d.x = (hud ? self.mouse.sx : self.mouse.x) + self.dragOff.x; d.y = (hud ? self.mouse.sy : self.mouse.y) + self.dragOff.y; } };
    this.onUp = function (e) {
      delete self.ptr[e.pointerId]; if (!Object.keys(self.ptr).length) { self.mouse.down = false; self.dragging = null; }
      self.touchPad(0, 0, e.pointerId, false);
      if (start) {
        var dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (Date.now() - start.t < 600 && Math.hypot(dx, dy) > 40) {
          var dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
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
    var layers = this.layerOf, self = this, world = [], hud = [];
    var order = this.objs.map(function (o, i) { return { o: o, i: i, l: layers[o.layer] ? layers[o.layer].i : 0 }; })
      .filter(function (e) { return e.o.alive && !S.is3D(e.o); })
      .sort(function (a, b) { return a.l - b.l || a.i - b.i; });
    order.forEach(function (e) { (self.isHud(e.o) ? hud : world).push(e.o); });
    return { world: world, hud: hud };
  };
  G.clickable = function (o) {
    if (o.visible === false || o.alive === false) return false;
    var L = this.layerOf[o.layer]; if (L && L.l.visible === false) return false;
    if (o.drag) return true;
    var list = o.scripts || []; for (var i = 0; i < list.length; i++) if (!list[i].off && list[i].on && list[i].on.type === 'click') return true;
    return false;
  };
  G.click = function (sx, sy) {
    var hit = null, i, o, ord;
    if (this.ended) { this.ended = null; this.nextScene = this.game.settings && this.game.settings.startScene || this.game.scenes[0].id; this.globals = copy(this.game.globals || {}); return; }
    // the HUD is on top of everything, then the 3D world, then the 2D world; things with nothing to click are see-through
    ord = this.drawOrder();
    for (i = ord.hud.length - 1; i >= 0 && !hit; i--) { o = ord.hud[i]; if (this.clickable(o) && this.contains(o, sx, sy)) hit = o; }
    if (this.three && !hit) hit = this.pick3D(sx, sy);
    for (i = ord.world.length - 1; i >= 0 && !hit; i--) { o = ord.world[i]; if (this.clickable(o) && this.contains(o, this.mouse.x, this.mouse.y)) hit = o; }
    if (hit) {
      this.fire(hit, 'click');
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
  G.isHud = function (o) { var L = this.layerOf[o.layer]; return !!(L && L.l.hud) || (this.three && !S.is3D(o)); };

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
      else o.vx *= Math.pow(0.0005, dt);
      if ((this.pressed.Space || this.pressed.ArrowUp || this.pressed.W) && (o.onGround || o.coyote > 0)) { o.vy = -num(o.jump || 640); o.onGround = false; o.coyote = 0; }
      if (!(this.keys.Space || this.keys.ArrowUp || this.keys.W) && o.vy < -200) o.vy += this.gravity * dt * 1.2;
    } else if (b === 'topdown') {
      var mx = (right ? 1 : 0) - (left ? 1 : 0), my = (down ? 1 : 0) - (up ? 1 : 0), l = Math.hypot(mx, my) || 1;
      o.vx = mx / l * sp; o.vy = my / l * sp;
      if ((mx || my) && o.turnToMove) o.rot = Math.atan2(my, mx) * 180 / Math.PI;
    } else if (b === 'bullet') {
      var rr = num(o.rot) * Math.PI / 180; o.vx = Math.cos(rr) * sp; o.vy = Math.sin(rr) * sp;
    }
    if (b === 'platformer' || b === 'dynamic') { o.vy += this.gravity * dt; o.vy = Math.min(o.vy, 2400); }
    o.coyote = o.onGround ? 0.1 : Math.max(0, num(o.coyote) - dt);
    o.x += o.vx * dt;
    if (b && b !== 'none' && b !== 'bullet' && b !== 'solid') this.pushOut(o, solids, 'x');
    o.y += o.vy * dt;
    o.onGround = false;
    if (b && b !== 'none' && b !== 'bullet' && b !== 'solid') this.pushOut(o, solids, 'y');
    if (b === 'bullet') { var R = this.rect(o); if (R.r < -2000 || R.l > this.game.width + 2000 || R.b < -2000 || R.t > this.game.height + 2000) this.kill(o); }
  };
  G.pushOut = function (o, solids, axis) {
    var P = this.rect(o), E = 0.001;   // E: touching edges (or rounding dust) is not overlapping
    for (var i = 0; i < solids.length; i++) {
      if (solids[i] === o) continue;
      var Q = this.rect(solids[i]);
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
    if (b === 'platformer' || b === 'dynamic') o.vy -= this.gravity * dt;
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
    // events that happen every frame
    this.each(function (o) {
      self.fire(o, 'tick');
      self.fire(o, 'key', keyTest);
      self.fire(o, 'timer', function (a, s) { var key = o.id + s.id, every = Math.max(0.05, num(a.secs)); self.timers[key] = num(self.timers[key]) + dt; if (self.timers[key] >= every) { self.timers[key] -= every; return true; } return false; });
      self.fire(o, 'cond', function (a, s) { var key = o.id + s.id, now = false; try { now = !!S.compile(a.cond)(self.R, o); } catch (e) { self.err({ op: 'cond' }, e); } var was = self.condWas[key]; self.condWas[key] = now; return now && !was; });
    });
    var st = this.stage;
    this.fire(st, 'tick');
    this.fire(st, 'key', keyTest);
    this.fire(st, 'timer', function (a, s) { var key = 'stage' + s.id, every = Math.max(0.05, num(a.secs)); self.timers[key] = num(self.timers[key]) + dt; if (self.timers[key] >= every) { self.timers[key] -= every; return true; } return false; });
    this.fire(st, 'cond', function (a, s) { var key = 'stage' + s.id, now = false; try { now = !!S.compile(a.cond)(self.R, null); } catch (e) { self.err({ op: 'cond' }, e); } var was = self.condWas[key]; self.condWas[key] = now; return now && !was; });
    // touching
    this.each(function (o) {
      (o.scripts || []).forEach(function (s) {
        if (s.off || !s.on || s.on.type !== 'touch') return;
        var a = s.on.a || {}, key = o.id + s.id, now = self.touching(o, a.target || '#enemy'), was = self.touchingNow[key];
        self.touchingNow[key] = now;
        if (now && (a.phase === 'keeps' || !was)) self.startThread(o, s, a.phase !== 'keeps');
      });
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
      if (o.type === 'particles' && o.emit !== false && o.visible !== false) self.emit(o, dt);
      if (self.three && S.is3D(o)) self.physics3D(o, dt, solids3);
      else self.physics2D(o, dt, solids2);
      if (!self.three || !S.is3D(o)) {
        var W = self.game.width, H = self.game.height;
        if (o.wrap) { if (o.x < 0) o.x += W; if (o.x > W) o.x -= W; if (o.y < 0) o.y += H; if (o.y > H) o.y -= H; }
        if (o.stayIn) { var R = self.rect(o); if (R.l < 0) o.x -= R.l; if (R.r > W) o.x -= R.r - W; if (R.t < 0) o.y -= R.t; if (R.b > H) { o.y -= R.b - H; o.vy = Math.min(0, o.vy); o.onGround = true; } }
      }
    });
    for (var j = this.particles.length - 1; j >= 0; j--) {
      var q = this.particles[j]; q.age += dt; if (q.age >= q.life) { this.particles.splice(j, 1); continue; }
      q.vy += q.g * dt; q.x += q.vx * dt; q.y += q.vy * dt;
    }
    if (this.deadN) { this.deadN = 0; this.objs = this.objs.filter(function (q) { return q.alive; }); }
    // the camera
    var f = this.cam.follow && this.byId[this.cam.follow];
    if (f && !this.three) {
      var k = 1 - Math.pow(1 - this.cam.smooth, dt * 60);
      this.cam.x += (f.x - this.cam.x) * k; this.cam.y += (f.y - this.cam.y) * k;
    }
    if (this.shakeT > 0) this.shakeT -= dt;
    if (this.flashT > 0) this.flashT -= dt;
    this.pressed = {}; this.released = {}; this.mouse.clicked = false;
  };

  G.screenToWorld = function (sx, sy) {
    if (this.three) return { x: sx, y: sy };
    var z = this.cam.zoom || 1;
    return { x: (sx - this.game.width / 2) / z + this.cam.x, y: (sy - this.game.height / 2) / z + this.cam.y };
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
    var ord = this.drawOrder(), layers = this.layerOf, hud = ord.hud.filter(function (o) { var L = layers[o.layer]; return !(L && L.l.visible === false); });
    ord.world.forEach(function (o) {
      var L = layers[o.layer]; if (L && L.l.visible === false) return;
      var par = L ? num(L.l.parallax == null ? 1 : L.l.parallax) : 1;
      ctx.save(); ctx.translate(W / 2 + sx, H / 2 + sy); ctx.scale(z, z); ctx.translate(-cam.x * par, -cam.y * par);
      S.draw2D(ctx, o, self.images, self.liveText(o)); self.drawSay(ctx, o); ctx.restore();
    });
    if (!this.three) {
      ctx.save(); ctx.translate(W / 2 + sx, H / 2 + sy); ctx.scale(z, z); ctx.translate(-cam.x, -cam.y);
      this.drawParticles(ctx); ctx.restore();
    }
    hud.forEach(function (o) { S.draw2D(ctx, o, self.images, self.liveText(o)); self.drawSay(ctx, o); });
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
  G.drawParticles = function (ctx) {
    var ps = this.particles;
    for (var i = 0; i < ps.length; i++) {
      var p = ps[i], u = p.age / p.life;
      ctx.globalAlpha = 1 - u; ctx.fillStyle = p.color2 ? S.mixColor(p.color, p.color2, u) : p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(0.5, p.size * (1 - u * 0.6)), 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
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
    world.add(new THREE.HemisphereLight('#ffffff', sc.groundColor || '#445533', num(sc.ambient == null ? 0.8 : sc.ambient)));
    var sun = new THREE.DirectionalLight('#ffffff', num(sc.sun == null ? 1.6 : sc.sun));
    sun.position.set(8, 14, 6); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    var cam = sun.shadow.camera; cam.left = -25; cam.right = 25; cam.top = 25; cam.bottom = -25; cam.far = 80;
    world.add(sun); this.sun = sun;
    if (sc.floor !== false) {
      var floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: sc.floorColor || '#6aa84f', roughness: 0.95 }));
      floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; world.add(floor);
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
      var mode = this.cam.mode, dist = num((this.sc.camera || {}).dist || 7), height = num((this.sc.camera || {}).height || 3.5);
      if (mode === 'first person') {
        var r = num(f.ry) * Math.PI / 180;
        camera.position.set(f.x, f.y + Math.abs(num(f.h || 1)) * 0.35, f.z);
        camera.lookAt(f.x + Math.sin(r), f.y + Math.abs(num(f.h || 1)) * 0.3, f.z + Math.cos(r));
        if (f.mesh) f.mesh.visible = false;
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
    this.padsOn = touch === 'on' || (touch === 'auto' && ('ontouchstart' in root || (root.navigator && navigator.maxTouchPoints > 0)) && this.usesKeys());
    this.listen();
    try { this.load(sceneId || (game.settings && game.settings.startScene) || game.scenes[0].id); }
    catch (e) { this.stop(); throw e; }   // do not leave listeners and a canvas behind
    this.running = true;
    var last = performance.now(), acc = 0;
    function loop(now) {
      if (!self.running) return;
      var dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); last = now;
      self.fps = self.fps ? self.fps * 0.95 + (dt > 0 ? 1 / dt : 60) * 0.05 : 60;
      // a mistake inside a frame is reported (once) but must not freeze the game
      try {
        if (!self.ended) self.update(dt * self.timeScale);
        if (self.nextScene) { var next = self.nextScene; self.nextScene = null; self.load(next); }
        if (self.three) self.draw3D();
        self.draw2D(self.ctx);
      } catch (e) { self.err(null, e); self.nextScene = null; }
      if (self.running) self.raf = requestAnimationFrame(loop);
      void acc;
    }
    this.raf = requestAnimationFrame(loop);
    return this;
  };
  G.stop = function () {
    this.running = false; cancelAnimationFrame(this.raf); this.unlisten(); S.stopSounds();
    if (this.world) this.disposeWorld();
    if (this.renderer) { this.renderer.dispose(); try { this.renderer.forceContextLoss(); } catch (e) {} this.renderer = null; }
    if (this.canvas3 && this.canvas3.parentNode) this.canvas3.parentNode.removeChild(this.canvas3);
    this.canvas3 = null;
  };

  root.PyStudio = S;
}(typeof window !== 'undefined' ? window : this));
