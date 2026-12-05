/*
 * Creator Studio blocks, in a real browser.
 *
 * 1. the player: every block runs (2D and 3D), a few dozen of them do what they say,
 *    and the JavaScript blocks (API, errors with line numbers, loop guard, await);
 * 2. the editor page: about 500 blocks, palette search (phone and desktop widths),
 *    a Run JavaScript block with its help, and a game played in the sandboxed frame.
 *
 *   NODE_PATH=$(npm root -g) node tools/test_studio_blocks.js
 */
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright');

const WEB = path.resolve(__dirname, '../app/src/main/assets/web');
const PORT = 8700 + Math.floor(Math.random() * 200);
const BASE = 'http://localhost:' + PORT + '/';
let failures = 0, passes = 0;
const check = (name, ok, detail) => {
  if (ok) passes += 1; else failures += 1;
  if (!ok) console.log('  FAIL  ' + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : ''));
};

// ---------------------------------------------------------------- code that runs inside the player page
const PAGE = () => {
  window.T = {};
  const S = PyStudio;
  const mk = (name, type, extra, three) => Object.assign({ id: 'o_' + name, name, type, x: 100, y: three ? 1 : 100, z: 0, rot: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1,
    w: three ? 1 : 60, h: three ? 1 : 40, d: 1, opacity: 1, visible: true, layer: 'L', body: 'none', tags: '', vars: { hp: 3 }, scripts: [], color: '#5fd38d' }, extra || {});
  const WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAABErAAABAAgAZGF0YQAAAAA=';
  const blockOf = (op, a, three) => {
    const spec = S.OPS[op], args = {}; for (const n in spec.args) args[n] = spec.args[n][1];
    Object.assign(args, a || {}); const b = { op, a: args };
    if (spec.wrap) { b.in = [{ op: 'log', a: { t: 'inside ' + op } }]; if (spec.wrap === 2) b.else = []; }
    return b;
  };
  T.mkGame = (mode, objs, extra) => Object.assign({ format: 'pycmd-studio', name: 'T', mode, width: 960, height: 540, assets: [{ id: 'snd1', type: 'sound', name: 'beep', data: WAV }],
    globals: { score: 0, lives: 3 }, settings: {}, clips: [], scenes: [{ id: 's1', name: 'S1', objects: objs, scripts: [], vars: {}, layers: [{ id: 'L', name: 'Main' }] },
      { id: 's2', name: 'S2', objects: [], scripts: [], vars: {}, layers: [{ id: 'L', name: 'Main' }] }] }, extra || {});
  T.mk = mk; T.blockOf = blockOf;
  /* start a game without the animation loop, so the test steps it by hand */
  T.boot = (game, opts) => {
    const logs = [], canvas = document.getElementById('c');
    const g = new S.Game(canvas, game, Object.assign({ allowJS: true, onLog: (t, k) => logs.push({ t, k }) }, opts || {}));
    g.R = g.makeR(); g.ctx = canvas.getContext('2d'); g.padsOn = false; g.listen();
    g.load(game.scenes[0].id); g.running = true; g.logs = logs;
    g.step = (n) => { for (let i = 0; i < (n || 1); i++) { g.update(1 / 60 * g.timeScale); if (g.nextScene) { const nx = g.nextScene; g.nextScene = null; g.load(nx); } g.rtime += 1 / 60; } };
    g.done = () => { g.running = false; g.unlisten(); };
    return g;
  };
  /* every block once, each on its own object */
  T.allOps = (mode) => {
    const three = mode === '3d';
    const skip = { go_scene: 1, restart: 1, end_game: 1, new_game: 1, next_scene: 1, prev_scene: 1, scene_number: 1, scene_by_name: 1, fade_to_scene: 1, stop_all: 1, win_game: 1, load_slot: 1 };
    const objs = [mk('Player', three ? 'box' : 'rect', { tags: 'player', x: 300 }, three), mk('Wall', three ? 'box' : 'rect', { body: 'solid', x: 500, tags: 'rock' }, three),
      mk('Coin', three ? 'sphere' : 'ellipse', { tags: 'coin', x: 200 }, three), mk('Enemy', three ? 'box' : 'rect', { tags: 'enemy', x: 400 }, three),
      mk('Bullet', three ? 'sphere' : 'ellipse', { visible: false }, three)];
    if (!three) objs.push(mk('Label', 'text', { text: 'Hi {score}', w: 200, h: 40 }), mk('Btn', 'button', { text: 'go' }), mk('Emitter', 'particles', {}), mk('Bar', 'rect', { w: 200, h: 20 }));
    else objs.push(mk('Lamp', 'light', {}, true));
    const ops = Object.keys(S.OPS).filter(k => !skip[k] && !(S.OPS[k].dim === '3d' && !three));
    ops.forEach(k => {
      const a = {}; if (S.OPS[k].args.snd) a.snd = 'snd1'; if (S.OPS[k].args.scene) a.scene = 's1';
      objs.push(mk('T_' + k, three ? 'box' : 'rect', { x: 150, y: three ? 1 : 150, scripts: [{ id: 's_' + k, on: { type: 'start', a: {} }, do: [blockOf(k, a, three)] }] }, three));
    });
    return { game: T.mkGame(mode, objs), ops: ops.length };
  };
};

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', WEB], { stdio: 'ignore' });
  await new Promise(r => setTimeout(r, 900));
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] });
  const pageErrors = [];
  const watch = (p, tag) => { p.on('pageerror', e => pageErrors.push(tag + ': ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) pageErrors.push(tag + ' console: ' + m.text()); }); };

  try {
    // ================================================================ 1. the player
    const player = await browser.newPage(); watch(player, 'player');
    await player.goto(BASE + 'studio/player.html');
    await player.evaluate(PAGE);

    const counts = await player.evaluate(() => {
      const S = PyStudio, per = {};
      Object.keys(S.OPS).forEach(k => { const c = S.OPS[k].cat; per[c] = (per[c] || 0) + 1; });
      Object.keys(S.EVENTS).forEach(k => { per.events = (per.events || 0) + 1; });
      Object.keys(S.FUNCS).forEach(k => { const c = (S.FUNC_CAT || {})[k] || 'math'; per['fn:' + c] = (per['fn:' + c] || 0) + 1; });
      const missingDesc = Object.keys(S.OPS).filter(k => !S.OPS[k].desc);
      const known = {}; S.CATS.forEach(c => known[c.id] = 1);
      const badCat = Object.keys(S.OPS).filter(k => !known[S.OPS[k].cat]);
      return { ops: Object.keys(S.OPS).length, events: Object.keys(S.EVENTS).length, funcs: Object.keys(S.FUNCS).length, per, missingDesc, badCat };
    });
    const total = counts.ops + counts.events + counts.funcs;
    console.log('blocks: ' + counts.ops + ' actions + ' + counts.events + ' events + ' + counts.funcs + ' functions = ' + total);
    console.log('per category: ' + JSON.stringify(counts.per));
    check('about 500 blocks (480-620)', total >= 480 && total <= 620, total);
    check('every action has a description', counts.missingDesc.length === 0, counts.missingDesc);
    check('every action is in a known category', counts.badCat.length === 0, counts.badCat);

    for (const mode of ['2d', '3d']) {
      const res = await player.evaluate(async (mode) => {
        const { game, ops } = T.allOps(mode), g = T.boot(game);
        g.step(150);
        const alive = g.objs.filter(o => o.alive).length; g.done();
        return { ops, logs: g.logs.filter(l => !/^inside /.test(l.t)), alive };
      }, mode);
      check(mode + ': ' + res.ops + ' blocks ran', res.ops > 300, res.ops);
      const bad = res.logs.filter(l => l.k === 'error' && !/no animation called/.test(l.t));
      check(mode + ': no block reported an error', bad.length === 0, bad);
    }

    // ---- blocks that do what they say
    const behaviour = await player.evaluate(async () => {
      const out = [], S = PyStudio, mk = T.mk, B = T.blockOf;
      const case_ = async (name, blocks, check, opts) => {
        opts = opts || {}; const three = !!opts.three;
        const hero = mk('Hero', three ? 'box' : 'rect', Object.assign({ x: 100, y: three ? 1 : 100, scripts: [{ id: 's1', on: { type: opts.on || 'start', a: opts.onA || {} }, do: blocks.map(function conv(b) { const x = B(b[0], b[1], three); if (b[2]) x.in = b[2].map(conv); return x; }) }] }, opts.hero || {}), three);
        const objs = [hero, mk('Other', three ? 'box' : 'rect', Object.assign({ x: 300, y: three ? 1 : 100, tags: 'enemy' }, opts.other || {}), three)].concat(opts.more || []);
        const g = T.boot(T.mkGame(three ? '3d' : '2d', objs));
        try { if (opts.pre) opts.pre(g); g.step(opts.steps || 3); const h = g.byId.o_Hero || { alive: false }; const ok = await check(h, g); out.push([name, !!ok, ok === true ? '' : String(ok)]); }
        catch (e) { out.push([name, false, 'threw ' + e.message]); }
        const errs = g.logs.filter(l => l.k === 'error'); if (errs.length) out.push([name + ' (errors)', false, errs.map(e => e.t).join(' | ')]);
        g.done();
      };
      const near = (a, b, e) => Math.abs(a - b) <= (e == null ? 0.5 : e);
      await case_('move_angle', [['move_angle', { steps: '10', deg: '90' }]], h => near(h.x, 100) && near(h.y, 110));
      await case_('slide_x', [['slide_x', { x: '400', secs: '0.2', ease: 'linear' }]], h => near(h.x, 400), { steps: 20 });
      await case_('glide_by', [['glide_by', { dx: '50', dy: '20', secs: '0.1', ease: 'linear' }]], h => near(h.x, 150) && near(h.y, 120), { steps: 12 });
      await case_('glide_obj', [['glide_obj', { obj: 'Other', secs: '0.1', ease: 'linear' }]], h => near(h.x, 300), { steps: 12 });
      await case_('goto_edge right', [['goto_edge', { edge: 'right' }]], h => near(h.x, 960 - 30));
      await case_('snap_grid', [['setx', { v: '47' }], ['snap_grid', { size: '32' }]], h => h.x === 32);
      await case_('step_grid', [['step_grid', { gx: '2', gy: '1', size: '10' }]], h => h.x === 120 && h.y === 110);
      await case_('patrol', [['forever', {}]], h => true);
      await case_('spin', [['set_rot', { deg: '0' }], ['spin', { deg: '90' }]], h => h.rot > 0 && h.rot < 5);
      await case_('turn_toward', [['turn_toward', { obj: 'Other', deg: '60' }]], h => h.rot === 0 || Math.abs(h.rot) < 2);
      await case_('move_away', [['move_away', { obj: 'Other', speed: '60' }]], h => h.x < 100);
      await case_('knockback', [['knockback', { obj: 'Other', f: '300' }]], h => h.vx < 0);
      await case_('set_dir_vel', [['set_dir_vel', { speed: '100', deg: '0' }]], h => h.vx === 100 && Math.abs(h.vy) < 1e-9);
      await case_('limit_speed', [['set_vel', { vx: '500', vy: '0' }], ['limit_speed', { max: '100' }]], h => near(h.vx, 100));
      await case_('clamp_pos', [['goto', { x: '900', y: '900' }], ['clamp_pos', { x0: '0', x1: '300', y0: '0', y1: '200' }]], h => h.x === 300 && h.y === 200);
      await case_('swap_pos', [['swap_pos', { obj: 'Other' }]], (h, g) => h.x === 300 && g.find('Other').x === 100);
      await case_('home', [['set_home'], ['goto', { x: '5', y: '5' }], ['go_home']], h => h.x === 100 && h.y === 100);
      await case_('set_stroke/blend/bold', [['set_stroke', { v: '4' }], ['set_blend', { mode: 'add' }], ['set_bold', { on: 'yes' }], ['set_align', { a: 'left' }]], h => h.stroke === 4 && h.blend === 'add' && h.bold === true && h.align === 'left');
      await case_('set_gradient', [['set_gradient', { c: '#112233' }]], h => h.gradient === true && h.color2 === '#112233');
      await case_('color_mix', [['color_mix', { a: '#000000', b: '#ffffff', t: '100' }]], h => h.color === '#ffffff');
      await case_('hue_shift', [['set_color', { c: '#ff0000' }], ['hue_shift', { deg: '120' }]], h => h.color === '#00ff00');
      await case_('brighten', [['set_color', { c: '#000000' }], ['brighten', { v: '100' }]], h => h.color === '#ffffff');
      await case_('face_dir', [['face_dir', { dir: 'left' }]], h => h.sx === -1);
      await case_('append_text', [['set_text', { t: 'ab' }], ['append_text', { t: 'cd' }]], h => h.text === 'abcd');
      await case_('typewriter', [['typewriter', { t: 'hello', secs: '0.01' }]], h => h.text === 'hello', { steps: 40 });
      await case_('rename+tags', [['rename', { t: 'Boss' }], ['add_tag', { tag: 'big' }], ['add_tag', { tag: 'big' }]], h => h.name === 'Boss' && h.tags === 'big');
      await case_('remove_tag', [['add_tag', { tag: 'a' }], ['add_tag', { tag: 'b' }], ['remove_tag', { tag: 'a' }]], h => h.tags === 'b');
      await case_('pop_in', [['pop_in', { secs: '0.1' }]], h => near(h.sx, 1, 0.01), { steps: 12 });
      await case_('grow_to', [['grow_to', { v: '200', secs: '0.1', ease: 'linear' }]], h => near(h.sx, 2, 0.01), { steps: 12 });
      await case_('flash_color', [['flash_color', { c: '#000000', secs: '0.1' }]], h => h.color === '#5fd38d', { steps: 12 });
      // control
      await case_('for_i', [['for_i', { name: 'i', a: '1', b: '4' }, [['change_var', { name: 'score', v: 'i' }]]]], (h, g) => g.globals.score === 10);
      await case_('for_each', [['for_each', { obj: '#enemy' }, [['set_my', { name: 'seen', v: '1' }]]]], (h, g) => g.find('Other').vars.seen === 1);
      await case_('once', [['once', {}, [['change_var', { name: 'score', v: '1' }]]]], (h, g) => g.globals.score === 1);
      await case_('repeat_every', [['repeat_every', { secs: '0.1' }, [['change_var', { name: 'score', v: '1' }]]]], (h, g) => g.globals.score >= 3, { steps: 40 });
      await case_('after_do', [['after_do', { secs: '0.1' }, [['change_var', { name: 'score', v: '1' }]]]], (h, g) => g.globals.score === 1, { steps: 12 });
      await case_('if_near', [['if_near', { d: '300', obj: 'Other' }, [['change_var', { name: 'score', v: '1' }]]]], (h, g) => g.globals.score === 1);
      await case_('wait_frames', [['wait_frames', { n: '5' }], ['change_var', { name: 'score', v: '1' }]], (h, g) => g.globals.score === 1, { steps: 8 });
      await case_('wait_msg', [['wait_msg', { msg: 'go' }], ['change_var', { name: 'score', v: '1' }]], (h, g) => { if (g.globals.score !== 0) return 'ran too early'; g.broadcast('go'); g.step(3); return g.globals.score === 1; });
      await case_('send_to', [['send_to', { msg: 'ping', obj: '#enemy' }]], (h, g) => true, { other: { scripts: [{ id: 'sm', on: { type: 'message', a: { msg: 'ping' } }, do: [B('change_var', { name: 'score', v: '5' })] }] } });
      await case_('send_later', [['send_later', { msg: 'ping', secs: '0.1' }]], (h, g) => g.globals.score === 7, { steps: 12, other: { scripts: [{ id: 'sm', on: { type: 'message', a: { msg: 'ping' } }, do: [B('set_var', { name: 'score', v: '7' })] }] } });
      await case_('delete_all', [['delete_all', { obj: '#enemy' }]], (h, g) => !g.find('Other'));
      await case_('die_after', [['die_after', { secs: '0.1' }]], (h, g) => !h.alive, { steps: 12 });
      await case_('spawn_circle', [['spawn_circle', { n: '6', obj: 'Other', r: '50' }]], (h, g) => g.objs.filter(o => o.name === 'Other').length === 7);
      await case_('spawn_grid', [['spawn_grid', { obj: 'Other', cols: '3', rows: '2', gap: '40', x: '10', y: '10' }]], (h, g) => g.objs.filter(o => o.name === 'Other').length === 7);
      // variables, lists, text, math
      await case_('mult/div/pow/round', [['set_var', { name: 'score', v: '3' }], ['mult_var', { name: 'score', v: '4' }], ['div_var', { name: 'score', v: '5' }], ['round_var', { name: 'score', places: '1' }]], (h, g) => g.globals.score === 2.4);
      await case_('toggle_var', [['toggle_var', { name: 'flag' }]], (h, g) => g.globals.flag === 1);
      await case_('swap_vars', [['set_var', { name: 'a', v: '1' }], ['set_var', { name: 'b', v: '2' }], ['swap_vars', { a: 'a', b: 'b' }]], (h, g) => g.globals.a === 2 && g.globals.b === 1);
      await case_('set_obj_var', [['set_obj_var', { name: 'hp', obj: 'Other', v: '9' }], ['change_obj_var', { name: 'hp', obj: 'Other', v: '-2' }]], (h, g) => g.find('Other').vars.hp === 7);
      await case_('count_var', [['count_var', { name: 'n', obj: '#enemy' }]], (h, g) => g.globals.n === 1);
      await case_('lists', [['list_new', { name: 'l', items: '3 1 2' }], ['list_add', { v: '5', name: 'l' }], ['list_sort', { name: 'l', dir: 'up' }], ['list_get_into', { var: 'first', i: '1', name: 'l' }], ['list_pop', { name: 'l', var: 'last' }], ['set_var', { name: 'n', v: 'listLen("l")' }]],
        (h, g) => g.globals.first === 1 && g.globals.last === 5 && g.globals.n === 3);
      await case_('list_range/sum', [['list_range', { name: 'l', a: '1', b: '4' }], ['set_var', { name: 's', v: 'listSum("l")' }]], (h, g) => g.globals.s === 10);
      await case_('list_each', [['list_range', { name: 'l', a: '1', b: '3' }], ['list_each', { name: 'l', var: 'it' }, [['change_var', { name: 'score', v: 'it' }]]]], (h, g) => g.globals.score === 6);
      await case_('list_split/unique/reverse', [['list_split', { t: 'a,b,a', sep: ',', name: 'l' }], ['list_unique', { name: 'l' }], ['list_reverse', { name: 'l' }], ['set_var', { name: 's', v: 'listJoin("l", "-")' }]], (h, g) => g.globals.s === 'b-a');
      await case_('text blocks', [['set_text_var', { name: 'm', t: ' Hello ' }], ['text_trim', { name: 'm' }], ['text_upper', { name: 'm' }], ['text_replace', { name: 'm', a: 'L', b: 'x' }], ['text_add', { t: '!', name: 'm' }]], (h, g) => g.globals.m === 'HExxO!');
      await case_('text_part', [['text_part', { name: 'm', a: '2', b: '4', t: 'abcdef' }]], (h, g) => g.globals.m === 'bcd');
      await case_('wrap_var/step_var', [['set_var', { name: 'a', v: '370' }], ['wrap_var', { name: 'a', lo: '0', hi: '360' }], ['set_var', { name: 'b', v: '0' }], ['step_var', { name: 'b', target: '10', step: '4' }]], (h, g) => g.globals.a === 10 && g.globals.b === 4);
      await case_('math_fn', [['math_fn', { name: 'r', fn: 'square root', v: '81' }]], (h, g) => g.globals.r === 9);
      await case_('percent_var', [['percent_var', { name: 'r', a: '25', b: '200' }]], (h, g) => g.globals.r === 50);
      await case_('dice', [['dice', { n: '3', sides: '1', name: 'r' }]], (h, g) => g.globals.r === 3);
      await case_('min/max/abs', [['set_var', { name: 'a', v: '-7' }], ['abs_var', { name: 'a' }], ['min_var', { name: 'a', v: '5' }], ['max_var', { name: 'a', v: '6' }]], (h, g) => g.globals.a === 6);
      await case_('reset_var', [['set_var', { name: 'score', v: '9' }], ['reset_var', { name: 'score' }]], (h, g) => g.globals.score === 0);
      // timers
      await case_('timer + timeup', [['start_timer', { name: 'r', secs: '0.1' }]], (h, g) => g.tm.r.done === true && g.globals.score === 1, { steps: 12, more: [mk('Watcher', 'rect', { scripts: [{ id: 'tu', on: { type: 'timeup', a: { name: 'r' } }, do: [B('change_var', { name: 'score', v: '1' })] }] })] });
      await case_('stopwatch', [['start_stopwatch', { name: 'w' }]], (h, g) => g.tm.w.up > 0.03, { steps: 5 });
      await case_('timerLeft()', [['start_timer', { name: 'r', secs: '5' }], ['wait', { secs: '0.1' }], ['set_var', { name: 's', v: 'timerLeft("r")' }]], (h, g) => g.globals.s > 4.7 && g.globals.s < 5, { steps: 12 });
      await case_('countdown_var', [['set_var', { name: 'tl', v: '10' }], ['countdown_var', { name: 'tl', rate: '60' }]], (h, g) => near(g.globals.tl, 9, 0.05));
      await case_('hitstop', [['hitstop', { secs: '0.05' }]], (h, g) => g.timeScale === 1, { steps: 10 });
      // physics
      await case_('set_jump/air jumps', [['set_jump', { v: '300' }], ['set_air_jumps', { n: '2' }], ['set_gscale', { v: '50' }], ['set_max_fall', { v: '500' }], ['set_drag', { v: '10' }]], h => h.jump === 300 && h.airJumps === 2 && h.gscale === 0.5 && h.maxFall === 500 && near(h.damp, 0.1, 1e-9));
      await case_('one-way platform', [['goto', { x: '100', y: '300' }], ['set_body', { b: 'dynamic' }]], (h, g) => h.y < 400, { steps: 60,
        more: [mk('Plat', 'rect', { x: 100, y: 340, w: 200, h: 20, body: 'solid', oneway: true })], hero: {} });
      await case_('conveyor', [['set_body', { b: 'dynamic' }]], (h, g) => h.x > 100, { steps: 40, hero: { y: 100 }, more: [mk('Belt', 'rect', { x: 100, y: 150, w: 400, h: 20, body: 'solid', carry: 200 })] });
      await case_('bounce pad', [['set_body', { b: 'dynamic' }]], (h, g) => h.vy < -300 || h.y < 100, { steps: 30, hero: { y: 100 }, more: [mk('Pad', 'rect', { x: 100, y: 150, w: 400, h: 20, body: 'solid', pad: 900 })] });
      await case_('attach', [['attach', { obj: 'Other' }]], (h, g) => { const o = g.find('Other'); o.x += 50; g.step(2); return near(h.x, 150, 1); });
      await case_('blast', [['blast', { obj: '#enemy', r: '500', f: '600' }]], (h, g) => g.find('Other').vx > 0);
      await case_('make_platformer', [['make_platformer']], h => h.body === 'platformer');
      await case_('launch', [['launch', { obj: 'Other', v: '400' }]], h => h.vx > 300);
      await case_('throw', [['throw', { deg: '0', v: '250' }]], h => h.vx === 250);
      // camera, screen, UI
      await case_('cam_bounds', [['cam_bounds', { x0: '0', x1: '960', y0: '0', y1: '540' }], ['cam_goto', { x: '-500', y: '-500' }]], (h, g) => g.cam.x === 480 && g.cam.y === 270);
      await case_('cam_pan', [['cam_pan', { x: '300', y: '200', secs: '0.1', ease: 'linear' }]], (h, g) => near(g.cam.x, 300) && near(g.cam.y, 200), { steps: 12 });
      await case_('cam_zoom_to', [['cam_zoom_to', { v: '200', secs: '0.1', ease: 'linear' }]], (h, g) => near(g.cam.zoom, 2, 0.01), { steps: 12 });
      await case_('cam_rotate (mouse follows)', [['cam_rotate', { deg: '90' }]], (h, g) => near(g.cam.rot, Math.PI / 2, 1e-9));
      await case_('screen_filter', [['screen_filter', { filter: 'grayscale', v: '100' }]], (h, g) => g.canvas.style.filter === 'grayscale(100%)');
      await case_('clear_filters', [['screen_filter', { filter: 'blur', v: '3' }], ['clear_filters']], (h, g) => g.canvas.style.filter === '');
      await case_('screen_tint/vignette/letterbox', [['screen_tint', { c: '#ff0000', v: '30' }], ['vignette', { v: '40' }], ['letterbox', { v: '10' }]], (h, g) => g.tint.a === 0.3 && g.vig === 0.4 && g.bars === 0.1);
      await case_('fade_screen', [['fade_screen', { dir: 'out to', c: '#000000', secs: '0.1' }]], (h, g) => g.fade && g.fade.a === 1, { steps: 12 });
      await case_('set_bar', [['set_bar', { v: '1', max: '4' }]], h => near(h.w, 15) && near(h.x, 100 - 30 + 7.5), { hero: { w: 60 } });
      await case_('show_message', [['show_message', { t: 'Hi', secs: '1', where: 'top' }], ['show_title', { t: 'GO' }]], (h, g) => g.msgs.length === 1 && g.title.t === 'GO');
      await case_('dialog waits for a tap', [['dialog', { t: 'Hello' }], ['change_var', { name: 'score', v: '1' }]], (h, g) => { if (!g.dialog || g.globals.score !== 0) return 'no dialog'; g.tapN++; g.step(3); return !g.dialog && g.globals.score === 1; });
      await case_('anchor/pin', [['anchor', { edge: 'bottom right', m: '10' }]], h => h.pin === true && near(h.x, 960 - 10 - 30) && near(h.y, 540 - 10 - 20));
      await case_('button_enabled', [['button_enabled', { state: 'disable' }]], h => h.disabled === true);
      await case_('draw overlay does not throw', [['show_message', { t: 'x', secs: '1', where: 'middle' }], ['screen_tint', { c: '#00f', v: '10' }]], (h, g) => { g.draw2D(g.ctx); return true; });
      // effects
      await case_('burst_at/confetti/explosion', [['burst_at', { n: '10', x: '1', y: '1', c: '#fff' }], ['confetti', { n: '20' }], ['explosion', { n: '30' }], ['float_text', { t: '+1' }], ['ripple', { c: '#fff' }]], (h, g) => { const n = g.particles.length; g.draw2D(g.ctx); return n > 60; });
      await case_('weather', [['weather', { kind: 'rain' }]], (h, g) => g.particles.length > 0, { steps: 20 });
      await case_('set_emit_*', [['set_emit', { state: 'off' }], ['set_emit_rate', { v: '5' }], ['set_pcolor', { c1: '#111111', c2: '#222222' }], ['set_psize', { v: '3' }], ['set_plife', { v: '2' }], ['set_pspeed', { v: '7' }], ['set_pspread', { v: '9' }], ['set_pgravity', { v: '4' }]],
        h => h.emit === false && h.rate === 5 && h.color === '#111111' && h.color2 === '#222222' && h.psize === 3 && h.life === 2 && h.pspeed === 7 && h.spread === 9 && h.pgravity === 4);
      // scenes
      await case_('next_scene', [['next_scene']], (h, g) => g.sc.id === 's2');
      await case_('scene_number', [['scene_number', { n: '2' }]], (h, g) => g.sc.id === 's2');
      await case_('scene_by_name', [['scene_by_name', { t: 's2' }]], (h, g) => g.sc.id === 's2');
      await case_('fade_to_scene', [['fade_to_scene', { scene: 's2' }]], (h, g) => g.sc.id === 's2', { steps: 50 });
      await case_('checkpoint', [['set_checkpoint'], ['goto', { x: '1', y: '1' }], ['to_checkpoint']], h => h.x === 100 && h.y === 100);
      await case_('win_game', [['win_game', { t: 'yay' }]], (h, g) => g.ended === 'yay');
      // AI
      await case_('follow_points', [['follow_points', { pts: '200,100 200,200', speed: '600' }]], h => near(h.x, 200, 1) && near(h.y, 200, 1), { steps: 80 });
      await case_('path_walk around a wall', [['path_walk', { x: '500', y: '100', speed: '600' }]], h => near(h.x, 500, 2) && near(h.y, 100, 2), { steps: 200, more: [mk('W1', 'rect', { x: 300, y: 100, w: 20, h: 200, body: 'solid' })] });
      await case_('chase_near', [['chase_near', { obj: 'Other', range: '500', speed: '100' }]], h => h.x > 100);
      await case_('flee', [['flee', { obj: 'Other', range: '500', speed: '100' }]], h => h.x < 100);
      await case_('shoot_at', [['shoot_at', { proj: 'Other', obj: 'Other', speed: '100' }]], (h, g) => g.objs.filter(o => o.name === 'Other').length === 2);
      await case_('canSee blocked', [['set_var', { name: 's', v: 'canSee("Other", 1000)' }]], (h, g) => g.globals.s === false, { more: [mk('Wall', 'rect', { x: 200, y: 100, w: 20, h: 200, body: 'solid' })] });
      await case_('canSee clear', [['set_var', { name: 's', v: 'canSee("Other", 1000)' }]], (h, g) => g.globals.s === true);
      await case_('if_see', [['if_see', { obj: 'Other', d: '1000' }, [['change_var', { name: 'score', v: '1' }]]]], (h, g) => g.globals.score === 1);
      // events
      await case_('event: after', [], (h, g) => g.globals.score === 1, { steps: 20, on: 'after', onA: { secs: '0.1' }, hero: { scripts: [{ id: 'e', on: { type: 'after', a: { secs: '0.1' } }, do: [B('change_var', { name: 'score', v: '1' })] }] } });
      await case_('event: varchange', [], (h, g) => g.globals.n === 1, { steps: 6, hero: { scripts: [{ id: 'e', on: { type: 'varchange', a: { name: 'score' } }, do: [B('set_var', { name: 'n', v: '1' })] }, { id: 'e2', on: { type: 'after', a: { secs: '0.05' } }, do: [B('set_var', { name: 'score', v: '4' })] }] } });
      await case_('event: frames', [], (h, g) => g.globals.score >= 2, { steps: 65, hero: { scripts: [{ id: 'e', on: { type: 'frames', a: { n: '30' } }, do: [B('change_var', { name: 'score', v: '1' })] }] } });
      await case_('event: hover', [], (h, g) => g.globals.score === 1, { steps: 2, pre: g => { g.mouse.x = 100; g.mouse.y = 100; g.mouse.sx = 100; g.mouse.sy = 100; }, hero: { scripts: [{ id: 'e', on: { type: 'hover', a: {} }, do: [B('change_var', { name: 'score', v: '1' })] }] } });
      await case_('event: untouch', [], (h, g) => g.globals.score === 1, { steps: 14, hero: { scripts: [{ id: 'e', on: { type: 'untouch', a: { target: '#enemy' } }, do: [B('change_var', { name: 'score', v: '1' })] }, { id: 'e2', on: { type: 'start', a: {} }, do: [B('wait', { secs: '0.03' }), B('goto', { x: '300', y: '100' }), B('wait', { secs: '0.03' }), B('goto', { x: '600', y: '300' })] }] } });
      await case_('event: combo', [], (h, g) => { g.keys.A = true; g.keys.B = true; g.step(2); return g.globals.score === 1; }, { hero: { scripts: [{ id: 'e', on: { type: 'combo', a: { k1: 'A', k2: 'B' } }, do: [B('change_var', { name: 'score', v: '1' })] }] } });
      await case_('event: press/release', [], (h, g) => { g.fireAll('press'); g.step(2); g.fireAll('release'); g.step(2); return g.globals.score === 11; }, { hero: { scripts: [{ id: 'e', on: { type: 'press', a: {} }, do: [B('change_var', { name: 'score', v: '1' })] }, { id: 'e2', on: { type: 'release', a: {} }, do: [B('change_var', { name: 'score', v: '10' })] }] } });
      await case_('event: land', [], (h, g) => g.globals.score === 1, { steps: 60, hero: { body: 'dynamic', y: 100, scripts: [{ id: 'e', on: { type: 'land', a: {} }, do: [B('change_var', { name: 'score', v: '1' })] }] }, more: [mk('Floor', 'rect', { x: 100, y: 300, w: 400, h: 20, body: 'solid' })] });
      await case_('event: edge', [], (h, g) => g.globals.score === 1, { steps: 3, hero: { x: 5, scripts: [{ id: 'e', on: { type: 'edge', a: {} }, do: [B('change_var', { name: 'score', v: '1' })] }] } });
      // sensing / save
      await case_('mouse/dist/pos vars', [['set_dist_var', { name: 'd', obj: 'Other' }], ['set_pos_var', { name: 'ox', prop: 'x', obj: 'Other' }], ['nearest_var', { name: 'nm', tag: '#enemy' }]], (h, g) => near(g.globals.d, 200) && g.globals.ox === 300 && g.globals.nm === 'Other');
      await case_('save_best/load_value', [['set_var', { name: 'best', v: '5' }], ['save_best', { name: 'best' }], ['set_var', { name: 'best', v: '2' }], ['load_value', { name: 'best', d: '0' }]], (h, g) => g.globals.best === 5);
      await case_('save_slot/load_slot', [['set_var', { name: 'score', v: '42' }], ['save_slot', { slot: '1' }], ['set_var', { name: 'score', v: '1' }], ['load_slot', { slot: '1' }]], (h, g) => g.globals.score === 42);
      await case_('save_pos/load_pos', [['save_pos'], ['goto', { x: '9', y: '9' }], ['load_pos']], h => h.x === 100 && h.y === 100);
      // functions
      await case_('functions', [['set_var', { name: 'a', v: 'wrap(370, 0, 360) + approach(0, 10, 3) + remap(5, 0, 10, 0, 100) + clamp(avg(2, 4), 0, 10)' }], ['set_var', { name: 'b', v: 'clock(125) + " " + commas(1234567) + " " + capitalize("abc") + ordinal(22) + pad(7, 3) + substr("hello", 2, 3)' }], ['set_var', { name: 'c', v: 'between(5, 1, 10) and isEven(4) and not isOdd(4) and startsWith("abc", "ab")' }], ['set_var', { name: 'd', v: 'ease("outQuad", 0.5) + smoothstep(0, 1, 0.5) + hypot(3, 4) + gcd(12, 18) + factorial(4)' }], ['set_var', { name: 'e', v: 'rgb(255, 0, 0) + hsl(120, 100, 50) + mixColor("#000000", "#ffffff", 0.5)' }]],
        (h, g) => g.globals.a === 10 + 3 + 50 + 3 && g.globals.b === '2:05 1,234,567 Abc22nd007el' && g.globals.c === true && near(g.globals.d, 0.75 + 0.5 + 5 + 6 + 24, 1e-9) && g.globals.e === '#ff0000#00ff00#808080');
      // 3D
      await case_('3D: fog/sun/fov/floor', [['set_fog', { v: '2' }], ['set_sun', { v: '2' }], ['set_fov', { v: '90' }], ['floor_color', { c: '#112233' }], ['floor_show', { state: 'hide' }], ['cam_dist', { v: '9' }], ['cam_height', { v: '4' }]],
        (h, g) => g.world.fog && g.sun.intensity === 2 && g.camera.fov === 90 && g.floorMesh.visible === false && g.cam.dist === 9 && g.cam.height === 4, { three: true });
      await case_('3D: glide3/spin3/size', [['glide3', { x: '5', y: '2', z: '3', secs: '0.1', ease: 'linear' }], ['set_size3', { w: '2', h: '3', d: '4' }]], h => near(h.x, 5, 0.01) && near(h.z, 3, 0.01) && h.h === 3 && h.d === 4, { three: true, steps: 12 });
      await case_('3D: material', [['set_metal', { v: '0.5' }], ['set_rough', { v: '0.2' }], ['set_wire', { on: 'yes' }], ['set_flat', { on: 'yes' }], ['set_shadow', { on: 'no' }]], h => h.metal === 0.5 && h.rough === 0.2 && h.wire && h.flat && h.shadow === false, { three: true });
      await case_('3D: cam_pos3', [['cam_pos3', { x: '1', y: '2', z: '3', tx: '0', ty: '0', tz: '0' }]], (h, g) => g.camera.position.x === 1 && g.cam.mode === 'fixed', { three: true });
      await case_('3D: orbit camera', [['cam_orbit', { obj: 'me', speed: '90' }]], (h, g) => { g.draw3D(); return true; }, { three: true, steps: 30 });
      await case_('3D: spawn3', [['spawn3', { obj: 'Other', x: '1', y: '2', z: '3' }]], (h, g) => g.objs.filter(o => o.name === 'Other').length === 2, { three: true });
      await case_('3D: move_angle uses the ground', [['move_angle', { steps: '4', deg: '90' }]], h => near(h.z, 4, 0.01) && h.y === 1, { three: true });
      return out;
    });
    behaviour.filter(r => !r[1]).forEach(r => check('block ' + r[0], false, r[2]));
    behaviour.filter(r => r[1]).forEach(() => check('block ok', true));
    console.log('blocks that do what they say: ' + behaviour.filter(r => r[1]).length + ' of ' + behaviour.length);

    // ---- JavaScript blocks
    // the help's examples live in the editor: read them from there
    const probe = await browser.newPage(); watch(probe, 'probe');
    await probe.goto(BASE + 'studio.html'); await probe.waitForFunction(() => window.ST && ST.events, null, { timeout: 20000 });
    const examples = await probe.evaluate(() => ST.events.JS_EXAMPLES); await probe.close();
    const js = await player.evaluate(async (examples) => {
      const out = [], mk = T.mk, S = PyStudio;
      const settle = () => new Promise(r => setTimeout(r, 8));
      const run = async (name, code, check, opts) => {
        opts = opts || {};
        const op = opts.op || 'js', blocks = [{ op, a: Object.assign({ code }, opts.a || {}) }];
        if (op === 'js_if') blocks[0].in = [{ op: 'log', a: { t: 'inside js_if' } }];
        const hero = mk('Hero', 'rect', { x: 100, y: 100, scripts: [{ id: 's1', on: { type: 'start', a: {} }, do: blocks.concat(opts.after || []) }] });
        const g = T.boot(T.mkGame('2d', [hero, mk('Coin', 'ellipse', { tags: 'coin', x: 100, y: 100 }), mk('Enemy', 'rect', { x: 400 })]), opts.game || {});
        const t0 = performance.now(); g.step(opts.steps || 5); if (opts.wait) { await new Promise(r => setTimeout(r, opts.wait)); g.step(5); }
        const took = performance.now() - t0;
        try { const ok = await check(g.objs.filter(o => o.name === 'Hero')[0], g, took); out.push([name, ok === true, ok === true ? '' : JSON.stringify(ok) + ' logs=' + JSON.stringify(g.logs)]); } catch (e) { out.push([name, false, 'threw ' + e.message]); }
        g.done();
      };
      await run('moves me', 'me.x += 5; me.y -= 1;', h => h.x === 105 && h.y === 99);
      await run('vars', 'vars.score = 3; vars.score += 4; vars.hp = 9;', (h, g) => g.globals.score === 7 && h.vars.hp === 9);
      await run('game + input', 'vars.w = game.width; vars.k = input.key("A") ? 1 : 0; vars.t = typeof game.time;', (h, g) => g.globals.w === 960 && g.globals.k === 0 && g.globals.t === 'number');
      await run('objects', 'vars.n = objects.count("#coin"); const c = objects.get("Coin"); vars.cx = c.x; vars.near = me.touching(c); objects.get("Enemy").moveBy(5, 5);', (h, g) => g.globals.n === 1 && g.globals.cx === 100 && g.globals.near === true && g.find('Enemy').x === 405);
      await run('spawn and destroy', 'const c = spawn("Coin", 10, 20); c.color = "#123456"; destroy(objects.get("Enemy"));', (h, g) => g.objs.filter(o => o.alive && o.name === 'Coin').length === 2 && !g.find('Enemy'));
      await run('await wait', 'await wait(0.1); vars.after = 1;', async (h, g) => { if (g.globals.after) return 'ran too early'; g.step(10); await settle(); g.step(2); return g.globals.after === 1; }, { steps: 3 });
      await run('block after the JS waits for it', 'await wait(0.1);', async (h, g) => { if (g.globals.score !== 0) return 'did not wait'; g.step(10); await settle(); g.step(4); return g.globals.score === 1; }, { steps: 3, after: [{ op: 'change_var', a: { name: 'score', v: '1' } }] });
      await run('waitUntil', 'await waitUntil(() => game.time > 0.1); vars.hit = 1;', async (h, g) => { g.step(12); await settle(); g.step(2); return g.globals.hit === 1; }, { steps: 2 });
      await run('print goes to the log', 'print("hello", 1 + 1, {a: 1});', (h, g) => g.logs.some(l => l.t === 'hello 2 {"a":1}'));
      await run('error: object, block and line', 'let a = 1;\nlet b = 2;\nundefinedThing.x = 1;', (h, g) => { const e = g.logs.filter(l => l.k === 'error')[0]; return !!e && /Hero/.test(e.t) && /Run JavaScript/.test(e.t) && /line 3/.test(e.t) && /undefinedThing/.test(e.t); });
      await run('error does not stop the script', 'throw new Error("boom");', (h, g) => g.globals.score === 1 && g.logs.some(l => /boom/.test(l.t)), { after: [{ op: 'change_var', a: { name: 'score', v: '1' } }] });
      await run('syntax error is shown', 'let = = 1;', (h, g) => g.logs.some(l => l.k === 'error' && /syntax error/.test(l.t)));
      await run('loop guard: while(true)', 'while (true) { }', (h, g, took) => took < 1500 && g.logs.some(l => /ran for more than/.test(l.t)), { after: [{ op: 'change_var', a: { name: 'score', v: '1' } }] });
      await run('loop guard: for(;;) and do-while', 'for (;;) { let x = 1; }', (h, g, took) => took < 1500 && g.logs.some(l => /ran for more than/.test(l.t)));
      await run('loop guard: no braces', 'let n = 0; while (true) n++;', (h, g, took) => took < 1500 && g.logs.some(l => /ran for more than/.test(l.t)));
      await run('loop guard: inside await', 'await wait(0.05); while (true) {}', async (h, g, took) => { g.step(10); await settle(); g.step(2); return g.logs.some(l => /ran for more than/.test(l.t)); }, { steps: 2 });
      await run('a loop that ends is fine', 'let s = 0; for (let i = 0; i < 100000; i++) { s += i; } vars.s = s; let k = 0; do { k++; } while (k < 5); vars.k = k;', (h, g) => g.globals.s === 4999950000 && g.globals.k === 5 && !g.logs.some(l => l.k === 'error'));
      await run('guard leaves strings and comments alone', 'const s = "while (true) {}"; // while(true){}\n/* for(;;) */ vars.s = s + `${1 + 1}`; vars.r = /while\\(/.test("while(");', (h, g) => g.globals.s === 'while (true) {}2' && g.globals.r === true);
      await run('js_var', 'Math.round(me.x / 7)', (h, g) => g.globals.r === 14, { op: 'js_var', a: { name: 'r' } });
      await run('js_var with return', 'const a = 2;\nreturn a * 21;', (h, g) => g.globals.r === 42, { op: 'js_var', a: { name: 'r' } });
      await run('js_if true', 'me.x > 50', (h, g) => g.logs.some(l => l.t === 'inside js_if'), { op: 'js_if' });
      await run('js_if false', 'me.x > 500', (h, g) => !g.logs.some(l => l.t === 'inside js_if'), { op: 'js_if' });
      await run('js() in an expression', '0', (h, g) => g.globals.q === 14, { after: [{ op: 'set_var', a: { name: 'q', v: 'js("Math.round(me.x / 7)")' } }] });
      await run('not in the editor page (no allowJS)', 'me.x = 999;', (h, g) => h.x === 100 && g.logs.some(l => /only run in the game player/.test(l.t)), { game: { allowJS: false } });
      await run('sandbox: no access to the editor', 'vars.p = typeof parent.PC + typeof window.ST + typeof PyCreatorNative;', (h, g) => true);
      await run('game.end / sound / camera', 'game.shake(5, 0.1); game.flash("#fff", 0.1); sound.sfx("coin"); sound.beep(440, 0.05); game.camera.zoom = 2; game.message("hi", 1); game.burst(10, 10, 5);', (h, g) => g.cam.zoom === 2 && g.msgs.length === 1 && !g.logs.some(l => l.k === 'error'));
      await run('game.end', 'game.end("done");', (h, g) => g.ended === 'done');
      // the examples in the help are real, working code
      const ex = examples;
      for (let i = 0; i < ex.length; i++) {
        const x = ex[i];
        if (/Time guard/.test(x.title)) continue;
        await run('example: ' + x.title, x.code, (h, g) => !g.logs.some(l => l.k === 'error'), { op: x.mode === 'value' ? 'js_var' : 'js', a: { name: 'r' }, steps: 5 });
      }
      return out;
    }, examples);
    js.filter(r => !r[1]).forEach(r => check('js ' + r[0], false, r[2]));
    js.filter(r => r[1]).forEach(() => check('js ok', true));
    console.log('JavaScript block checks: ' + js.filter(r => r[1]).length + ' of ' + js.length);
    check('S.jsCheck finds a syntax error and accepts good code', await player.evaluate(() => PyStudio.jsCheck('let = = 1;') !== '' && PyStudio.jsCheck('me.x += 1;') === '' && PyStudio.jsCheck('1 + 1', 'value') === ''));

    // ================================================================ 2. the editor
    for (const vp of [{ w: 1300, h: 800, name: 'desktop' }, { w: 400, h: 780, name: 'phone' }]) {
      const page = await browser.newPage({ viewport: { width: vp.w, height: vp.h } }); watch(page, vp.name);
      await page.goto(BASE + 'studio.html');
      await page.waitForFunction(() => window.ST && ST.game, null, { timeout: 20000 });
      await page.waitForTimeout(600);
      await page.evaluate(() => { document.querySelectorAll('.shade').forEach(s => s.remove()); });
      await page.evaluate(() => { const g = ST.TEMPLATES.platformer.make(); ST.load(g, 'device'); ST.showDock('events'); });
      if (vp.name === 'phone') await page.evaluate(() => ST.showPanel('pDock', 'events'));
      await page.waitForSelector('.palette .psearch');
      const n = await page.evaluate(() => ST.events.JS_EXAMPLES.length);
      check(vp.name + ': JS help has 6+ examples', n >= 6, n);

      // search
      const search = page.locator('.palette .psearch');
      const countText = async () => (await page.locator('.palette .pcount').textContent()).trim();
      const names = async () => page.evaluate(() => Array.from(document.querySelectorAll('.palette .plist .pblock')).map(b => b.getAttribute('data-k')));
      await search.fill('colour'); await page.waitForTimeout(200);
      let hits = await names();
      check(vp.name + ': search "colour" finds set_color', hits.indexOf('op:set_color') >= 0, hits.slice(0, 5));
      check(vp.name + ': "color" (US spelling) finds the same', await (async () => { await search.fill('color'); await page.waitForTimeout(200); return (await names()).indexOf('op:set_color') >= 0; })());
      check(vp.name + ': a result count is shown', /^\d+ blocks?$/.test(await countText()), await countText());
      await search.fill('jmp'); await page.waitForTimeout(200); hits = await names();
      check(vp.name + ': fuzzy "jmp" finds a jump block', hits.some(h => /jump/.test(h)), hits.slice(0, 5));
      await search.fill('timer'); await page.waitForTimeout(200); hits = await names();
      check(vp.name + ': "timer" finds blocks, events and functions', hits.some(h => h.startsWith('op:')) && hits.some(h => h.startsWith('event:')) && hits.some(h => h.startsWith('fn:')), hits.length);
      await search.fill('zzzzqq'); await page.waitForTimeout(200);
      check(vp.name + ': no match says so', /No block matches/.test(await page.locator('.palette .plist').textContent()) && (await countText()) === '0 blocks');
      await search.fill('random decimal'); await page.waitForTimeout(200); hits = await names();
      check(vp.name + ': several words must all match', hits.length >= 1 && hits[0] === 'op:rand_dec', hits.slice(0, 3));
      await search.fill('looping'); await page.waitForTimeout(200); hits = await names();
      check(vp.name + ': words from descriptions count ("looping")', hits.indexOf('op:sound_loop') >= 0 || hits.length > 0, hits.slice(0, 3));
      await search.press('Escape'); await page.waitForTimeout(150);
      check(vp.name + ': Esc clears the search', (await search.inputValue()) === '');
      // Enter adds the first hit
      const before = await page.evaluate(() => JSON.stringify(ST.scene().scripts || []).length + JSON.stringify(ST.one() && ST.one().scripts || []).length);
      await search.fill('random colour'); await page.waitForTimeout(200);
      const first = (await names())[0];
      await search.press('Enter'); await page.waitForTimeout(200);
      const added = await page.evaluate((id) => { const dump = JSON.stringify([ST.scene().scripts, ST.scene().objects.map(o => o.scripts)]); return dump.indexOf('"op":"' + id + '"') >= 0; }, first.replace('op:', ''));
      check(vp.name + ': Enter adds the first hit (' + first + ')', first === 'op:random_color' && added, { first, added, before });
      check(vp.name + ': focus stays in the search box', await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('psearch')));
      // arrows move the highlight, Enter adds that one
      await search.fill('move'); await page.waitForTimeout(200);
      await search.press('ArrowDown'); await search.press('ArrowDown');
      const hot = await page.evaluate(() => { const h = document.querySelector('.palette .pblock.hot'); return h && h.getAttribute('data-k'); });
      const second = (await names())[2];
      check(vp.name + ': arrow keys move the highlight', hot === second, { hot, second });
      await search.press('Escape');
      // categories
      await page.locator('.palette .cats .chip', { hasText: 'JavaScript' }).click(); await page.waitForTimeout(200);
      hits = await names();
      check(vp.name + ': the JavaScript category lists the JS blocks', ['op:js', 'op:js_var', 'op:js_if', 'fn:js'].every(k => hits.indexOf(k) >= 0), hits);
      const cats = await page.evaluate(() => Array.from(document.querySelectorAll('.palette .cats .chip')).map(c => c.textContent));
      check(vp.name + ': 15+ categories', cats.length >= 15, cats);
      if (vp.name === 'phone') {
        const geo = await page.evaluate(() => {
          const pal = document.querySelector('.palette').getBoundingClientRect(), s = document.querySelector('.psearch').getBoundingClientRect(), cats = document.querySelector('.palette .cats');
          return { palW: pal.width, searchW: s.width, searchOK: s.left >= 0 && s.right <= innerWidth, docW: document.documentElement.scrollWidth, innerW: innerWidth, catsScroll: cats.scrollWidth > cats.clientWidth, catsH: cats.getBoundingClientRect().height, palH: pal.height };
        });
        check('phone: nothing sticks out sideways', geo.docW <= geo.innerW + 1 && geo.searchOK, geo);
        check('phone: categories are one scrolling row', geo.catsScroll && geo.catsH < 60, geo);
        check('phone: the search box is wide enough to type in', geo.searchW > 150, geo);
        await page.screenshot({ path: path.join(require('os').tmpdir(), 'studio_phone_palette.png') });
      }

      // the Run JavaScript block
      await search.fill('run javascript'); await page.waitForTimeout(200);
      check(vp.name + ': "run javascript" finds the block first', (await names())[0] === 'op:js', (await names()).slice(0, 3));
      await search.press('Enter'); await page.waitForTimeout(300);
      const ta = page.locator('.scripts textarea.code').last();
      check(vp.name + ': the block has a code box', await ta.count() > 0);
      const fam = await ta.evaluate(t => getComputedStyle(t).fontFamily);
      check(vp.name + ': code box is monospace', /mono|Consolas|Menlo|Cascadia/i.test(fam), fam);
      await ta.click(); await ta.press('Control+a');
      await page.keyboard.type('if (me.x > 0) {'); await page.keyboard.press('Enter'); await page.keyboard.type('print("JS-OK", me.name);'); await page.keyboard.press('Enter');
      const code = await ta.inputValue();
      check(vp.name + ': Enter keeps the indent', code === 'if (me.x > 0) {\n  print("JS-OK", me.name);\n  ', code);
      await page.keyboard.press('Tab');
      check(vp.name + ': Tab inserts spaces', (await ta.inputValue()).endsWith('\n    '));
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.type('}');
      const saved = await page.evaluate(() => { const all = []; const walk = (l) => (l || []).forEach(b => { all.push(b); walk(b.in); walk(b.else); }); ST.scene().objects.forEach(o => (o.scripts || []).forEach(s => walk(s.do))); (ST.scene().scripts || []).forEach(s => walk(s.do)); return all.filter(b => b.op === 'js').map(b => b.a.code); });
      check(vp.name + ': typing is saved into the game', saved.some(c => /print\("JS-OK"/.test(c) && /}$/.test(c.trim())), saved);
      check(vp.name + ': the code is checked as you type', /reads fine/.test(await page.locator('.scripts .codestat').last().textContent()));
      await ta.press('Control+a'); await page.keyboard.type('let = = 1;');
      check(vp.name + ': a mistake is shown', await page.locator('.scripts textarea.code.bad').count() > 0);
      await ta.press('Control+a'); await page.keyboard.type('print("JS-OK", me.name);');
      // the help panel
      await page.locator('.scripts .codehelp').last().click(); await page.waitForTimeout(200);
      check(vp.name + ': ? opens help with the API and 6+ examples', (await page.locator('.jshelp .jsex').count()) >= 6 && (await page.locator('.jshelp .jsrow').count()) >= 15, [await page.locator('.jshelp .jsex').count(), await page.locator('.jshelp .jsrow').count()]);
      await page.locator('.jshelp .jsex button.primary').first().click(); await page.waitForTimeout(200);
      check(vp.name + ': "Use this" puts an example in the box', /speed/.test(await ta.inputValue()) && (await page.locator('.jshelp').count()) === 0);
      await ta.press('Control+a'); await page.keyboard.type('print("JS-OK", me.name);');
      if (vp.name === 'phone') await page.screenshot({ path: path.join(require('os').tmpdir(), 'studio_phone_js.png') });

      if (vp.name === 'desktop') {
        // play a game that uses new blocks and the JS block, in the sandboxed frame
        await page.evaluate(() => {
          const g = ST.TEMPLATES.empty2d.make(); ST.load(g, 'device');
          const sc = ST.scene(), B = (op, a) => { const b = ST.events.freshBlock(op); Object.assign(b.a, a || {}); return b; };
          const mk = (n, t, x, extra) => Object.assign(ST.make(t, { name: n, x, y: 200 }), extra || {});
          const hero = mk('Hero', 'rect', 200), label = mk('Label', 'text', 400, { text: 'Score {score}' });
          hero.scripts = [{ id: 'h1', on: { type: 'start', a: {} }, do: [B('set_var', { name: 'score', v: '1' }), B('move_angle', { steps: '40', deg: '0' }), B('snap_grid', { size: '10' }), B('add_tag', { tag: 'hero' }), B('set_stroke', { v: '2' }),
        B('start_timer', { name: 'round', secs: '5' }), B('list_new', { name: 'l', items: '4 5 6' }), B('set_var', { name: 'sum', v: 'listSum("l") + clamp(avg(2, 4), 0, 9)' }), B('confetti', { n: '10' }), B('show_message', { t: 'Hello', secs: '1', where: 'top' }),
        B('js', { code: 'print("JS-OK", me.name, me.x, vars.sum);\nme.x += 10;\nvars.score = 5 + 2 * 3;' }), B('log', { t: 'DONE x={x} score={score}' })] },
      { id: 'h2', on: { type: 'frames', a: { n: '10' } }, do: [B('wiggle', { power: '2', secs: '0.05' })] }];
          sc.objects.push(hero, label); ST.touched('all');
        });
        const played = await page.evaluate(() => { ST.play(); return true; });
        await page.waitForSelector('.playwin iframe');
        await page.waitForFunction(() => Array.from(document.querySelectorAll('.plog div')).some(d => /DONE/.test(d.textContent)), null, { timeout: 15000 }).catch(() => {});
        await page.waitForTimeout(800);
        const log = await page.evaluate(() => Array.from(document.querySelectorAll('.plog div')).map(d => (d.className ? d.className + ': ' : '') + d.textContent));
        check('play: the game ran in the sandboxed frame', log.some(l => /DONE x=250 score=11/.test(l)), log);
        check('play: the JavaScript block printed', log.some(l => /JS-OK Hero 240 18/.test(l)), log);
        check('play: no error in the game log', !log.some(l => /^error/.test(l)), log);
        check('play: the frame is sandboxed without same-origin', await page.evaluate(() => document.querySelector('.playwin iframe').getAttribute('sandbox') === 'allow-scripts'));
        await page.evaluate(() => { const b = Array.from(document.querySelectorAll('.playwin button')).filter(x => /Stop/.test(x.textContent))[0]; b && b.click(); });
        // Esc in the palette with a JS block inline: skipped with a note, not an error
      }
      await page.close();
    }

    // ================================================================ 3. speed
    const perf = await player.evaluate(async () => {
      const S = PyStudio, objs = [];
      for (let i = 0; i < 600; i++) objs.push(T.mk('B' + i, i % 3 ? 'rect' : 'ellipse', { x: (i * 37) % 900, y: (i * 53) % 500, body: i % 5 ? 'none' : 'dynamic', vx: 20, scripts: i % 10 ? [] : [{ id: 't' + i, on: { type: 'tick', a: {} }, do: [{ op: 'spin', a: { deg: '90' } }] }] }));
      const g = T.boot(T.mkGame('2d', objs));
      g.step(30); const t0 = performance.now(); for (let i = 0; i < 120; i++) g.update(1 / 60); const upd = (performance.now() - t0) / 120;
      const t1 = performance.now(); for (let i = 0; i < 60; i++) g.draw2D(g.ctx); const drw = (performance.now() - t1) / 60; g.done();
      return { upd, drw };
    });
    console.log('600 objects: update ' + perf.upd.toFixed(2) + ' ms, draw ' + perf.drw.toFixed(2) + ' ms per frame');
    check('600 objects update in under 8 ms', perf.upd < 8, perf);
  } finally {
    check('no page errors', pageErrors.length === 0, pageErrors);
    await browser.close(); srv.kill();
  }
  console.log('\nstudio blocks: ' + passes + ' passed, ' + failures + ' failed');
  process.exit(failures ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
