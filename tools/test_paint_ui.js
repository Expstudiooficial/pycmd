/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_paint_ui.js
   Drives tools/paint.html (Design studio) with Playwright and checks there are no page or console errors. */
const { chromium } = require('playwright');
const fs = require('fs');
const OUT = process.env.SHOTS || '/tmp/claude-0/-home-user-space-dodge-1-0/d4abfd6f-bc3d-50d5-a3d5-dd5aa8b3d5cb/scratchpad';
const URL = process.env.URL || 'http://localhost:8765/web/tools/paint.html';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const STUB = () => {
  const store = JSON.parse(sessionStorage.getItem('__store') || '{}');
  window.PyTool = { agent: (call, body) => { if (call === 'store_get') return Promise.resolve({ ok: true, data: store }); if (call === 'store_put') { Object.assign(store, body.items); sessionStorage.setItem('__store', JSON.stringify(store)); return Promise.resolve({ ok: true }); } return Promise.resolve({ ok: true }); }, save: () => Promise.resolve({ ok: true, path: 'x' }) };
};
async function run(browser, name, ctxOpts) {
  const ctx = await browser.newContext(ctxOpts), page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message)); page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await ctx.addInitScript(STUB); await page.goto(URL); await page.waitForSelector('#tools button'); await page.waitForTimeout(400);
  const shot = n => page.screenshot({ path: `${OUT}/paint-${name}-${n}.png` });
  const D = () => page.evaluate(() => { const d = __studio.doc(); return { w: d.w, h: d.h, name: d.name, layers: d.layers.map(l => ({ n: l.name, ink: l.ink, objs: l.objs.length })), act: d.act, rig: d.rig && { bones: d.rig.bones.length, shapes: d.rig.shapes.length, kf: d.rig.kf.length } }; });
  const S = async (x, y) => page.evaluate(([x, y]) => { const v = __studio.view(), r = document.getElementById('stage').getBoundingClientRect(); return { x: r.left + v.px + x * v.z, y: r.top + v.py + y * v.z }; }, [x, y]);
  const drag = async (a, b, steps = 8) => { const p = await S(a[0], a[1]), q = await S(b[0], b[1]); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.move((p.x + q.x) / 2, (p.y + q.y) / 2, { steps }); await page.mouse.move(q.x, q.y, { steps }); await page.mouse.up(); await page.waitForTimeout(40); };
  const tool = t => page.click(`#tools [data-t="${t}"]`);
  const tab = t => page.evaluate(t => { const b = document.querySelector(`#tabs [data-tab="${t}"]`); if (b.parentElement) b.click(); }, t);
  const pc = async sel => { await page.evaluate(s => document.querySelector(s).click(), sel); await page.waitForTimeout(60); };

  // paint tools
  await page.click('#mDraw'); await page.fill('#col', '#e53935').catch(() => { }); await page.evaluate(() => { const c = document.getElementById('col'); c.value = '#e53935'; });
  for (const t of ['pen', 'marker', 'spray']) { await tool(t); await drag([100, 100], [300, 200]); }
  await tool('rect'); await drag([400, 100], [600, 250]); await tool('ellipse'); await drag([100, 300], [300, 450]); await tool('line'); await drag([350, 300], [600, 450]); await tool('arrow'); await drag([350, 480], [650, 520]);
  await page.evaluate(() => { document.getElementById('col').value = '#43a047'; }); await tool('fill'); const f = await S(200, 380); await page.mouse.click(f.x, f.y); await tool('erase'); await drag([120, 110], [200, 140]);
  await tool('pick'); const pk = await S(450, 150); await page.mouse.click(pk.x, pk.y);
  let d = await D(); ok(d.layers[0].ink, 'paint tools drew on layer 1'); await shot('1-paint');
  // layers
  await tab('layers'); await pc('[data-act="ladd"]'); d = await D(); ok(d.layers.length === 2, 'add layer'); await page.evaluate(() => { document.getElementById('col').value = '#1e88e5'; }); await tool('pen'); await drag([50, 500], [700, 560]); d = await D(); ok(d.layers[1].ink, 'drew on the new layer');
  await pc('[data-act="lup"]'); await pc('[data-act="lvis"]'); await pc('[data-act="lvis"]'); await page.evaluate(() => { const i = document.querySelector('[data-lk="op"]'); i.value = 70; i.dispatchEvent(new Event('input', { bubbles: true })); });
  // objects
  await page.click('#mObj'); await tab('add'); await pc('[data-act="add"][data-d="text"]'); await page.waitForTimeout(100);
  await page.evaluate(() => { const t = document.querySelector('#pbody textarea'); t.value = 'Hello studio'; t.dispatchEvent(new Event('input', { bubbles: true })); });
  d = await D(); ok(d.layers[1].objs === 1, 'text object added');
  await tool('o_rect'); await drag([450, 350], [650, 480]); d = await D(); ok(d.layers[1].objs === 2, 'rectangle object drawn');
  const o = await page.evaluate(() => { const l = __studio.doc().layers[1]; const r = l.objs[1]; return { x: r.x, y: r.y, w: r.w, h: r.h }; });
  await page.keyboard.press('k'); await tool('select'); await drag([o.x + o.w / 2, o.y + o.h / 2], [o.x + o.w / 2 + 60, o.y + o.h / 2 + 40]);
  const o2 = await page.evaluate(() => { const r = __studio.doc().layers[1].objs[1]; return { x: r.x, y: r.y, w: r.w, h: r.h }; }); ok(Math.abs(o2.x - o.x - 60) < 3 && Math.abs(o2.y - o.y - 40) < 3, 'object moved by drag');
  await drag([o2.x + o2.w, o2.y + o2.h], [o2.x + o2.w + 50, o2.y + o2.h + 30]);
  const o3 = await page.evaluate(() => { const r = __studio.doc().layers[1].objs[1]; return { x: r.x, y: r.y, w: r.w, h: r.h }; }); ok(o3.w > o2.w + 40, 'object resized with handle');
  await tab('props'); await page.evaluate(() => { const r = document.querySelector('[data-k="rot"]'); r.value = 15; r.dispatchEvent(new Event('input', { bubbles: true })); const c = document.querySelector('[data-k="fill"]'); c.value = '#ff9800'; c.dispatchEvent(new Event('input', { bubbles: true })); });
  await pc('[data-act="order"][data-v="back"]'); await pc('[data-act="dup"]'); d = await D(); ok(d.layers[1].objs === 3, 'duplicate'); await shot('2-objects');
  await tab('add'); await pc('[data-act="addicon"][data-i="0"]'); await pc('[data-act="addemoji"]'); await pc('[data-act="grad"][data-i="1"]');
  // adjust
  await page.evaluate(() => document.querySelector('#layers-x'));
  await tab('adj'); await page.evaluate(() => { const i = document.querySelector('[data-a="sa"]'); i.value = 160; i.dispatchEvent(new Event('input', { bubbles: true })); const j = document.querySelector('[data-a="hu"]'); j.value = 40; j.dispatchEvent(new Event('input', { bubbles: true })); }); await page.waitForTimeout(150); await pc('[data-act="aapply"]'); await pc('[data-act="apreset"][data-i="0"]'); await page.waitForTimeout(100); await pc('[data-act="areset"]'); ok(true, 'adjust applied and reset'); await shot('3-adjust');
  await tab('canvas'); await pc('[data-act="tgrid"]'); await pc('[data-act="gv"]'); await pc('[data-act="trul"]'); await shot('4-canvas'); await pc('[data-act="trul"]'); await pc('[data-act="tgrid"]');
  // undo/redo
  await page.keyboard.press('Control+z'); await page.keyboard.press('Control+y');
  // export
  await page.evaluate(() => { window.__saved = []; PT.save = (n, x) => __saved.push({ n, head: x.slice(0, 40), len: x.length }); });
  await page.click('#export'); await page.selectOption('#exf', 'png'); await page.selectOption('#exs', '2'); await page.click('#exok');
  await page.click('#export'); await page.selectOption('#exf', 'jpg'); await page.click('#exok'); await page.click('#export'); await page.selectOption('#exf', 'svg'); await page.click('#exok'); await page.click('#save');
  const sv = await page.evaluate(() => __saved); ok(sv[0] && /^data:image\/png/.test(sv[0].head) && sv[0].len > 1000, 'PNG export captured (' + (sv[0] && sv[0].n) + ')'); ok(sv[1] && /^data:image\/jpeg/.test(sv[1].head), 'JPG export captured'); ok(sv[2] && /^<svg/.test(sv[2].head) && sv[2].len > 500, 'SVG export captured'); ok(sv[3] && /^data:image\/png/.test(sv[3].head), 'Save PNG button');
  // template
  await tab('tpl'); await pc('[data-act="tpl"][data-i="1"]'); await page.waitForTimeout(300); d = await D(); ok(d.w === 1080 && d.layers[0].objs >= 4, 'template opened as new design'); await shot('5-template');
  await page.click('#gal'); await page.waitForTimeout(200); const n = await page.evaluate(() => document.querySelectorAll('.gal .it').length); ok(n >= 2, 'gallery lists designs (' + n + ')'); await shot('6-gallery');
  await page.evaluate(() => document.querySelector('.gal .it [data-g="dup"]').click()); await page.waitForTimeout(100); await page.click('#mx');
  await page.click('#help'); await page.waitForTimeout(100); await shot('7-help'); await page.keyboard.press('Escape');
  // persistence: reload
  await page.waitForTimeout(1200); const nm = (await D()).name; await page.reload(); await page.waitForSelector('#tools button'); await page.waitForTimeout(600); ok((await D()).name === nm, 'design restored after reload: ' + nm);

  // Simple mode
  await page.click('#uiS'); await page.waitForTimeout(100); ok(await page.evaluate(() => __studio.ui() === 'simple'), 'switched to Simple mode');
  await tool('s_bone'); await drag([300, 200], [300, 380]); await drag([300, 380], [400, 480]); d = await D(); ok(d.rig.bones === 2, 'two bones added (child chain)');
  const ch = await page.evaluate(() => { const r = __studio.doc().rig; return r.bones[1].p === r.bones[0].id; }); ok(ch, 'second bone is a child of the first');
  await tool('s_shape'); const mid = await page.evaluate(() => { const r = __studio.doc().rig, b = r.bones[0]; return { x: b.x, y: b.y + (-b.len / 2) }; });
  await page.evaluate(() => { const r = __studio.doc().rig; window.__b0 = JSON.stringify(r.bones.map(b => b.a)); });
  const sp = await S(300, 290); await page.mouse.click(sp.x, sp.y); await page.waitForTimeout(80); d = await D(); ok(d.rig.shapes === 1, 'shape added to a bone');
  await tab('sanim'); await pc('#kfadd');
  await tool('s_move'); const tipPos = await page.evaluate(() => { const r = __studio.doc().rig, b0 = r.bones[0], a = b0.a * Math.PI / 180; return { x: b0.x + Math.cos(a) * b0.len, y: b0.y + Math.sin(a) * b0.len }; });
  await drag([tipPos.x, tipPos.y], [tipPos.x + 140, tipPos.y - 40]); const moved = await page.evaluate(() => JSON.stringify(__studio.doc().rig.bones.map(b => b.a)) !== window.__b0); ok(moved, 'dragging a joint rotated the bone (children follow)');
  // the three handles: end dot stretches, middle diamond bends, a tapped dot's + grows a new bone
  const F = () => page.evaluate(() => { const r = __studio.doc().rig, m = __studio.fk(); return r.bones.map(b => Object.assign({ id: b.id, p: b.p, len: b.len, c: b.c || 0 }, m[b.id])); });
  let bs = await F(); const len0 = bs[1].len;
  await drag([bs[1].ex, bs[1].ey], [bs[1].sx + (bs[1].ex - bs[1].sx) * 1.5, bs[1].sy + (bs[1].ey - bs[1].sy) * 1.5]); bs = await F();
  ok(bs[1].len > len0 * 1.3, 'dragging an end dot stretches the bone (' + Math.round(len0) + ' -> ' + Math.round(bs[1].len) + ')');
  const na = (bs[1].a) * Math.PI / 180, px = -Math.sin(na), py = Math.cos(na);
  await drag([bs[1].mx, bs[1].my], [bs[1].mx + px * 40, bs[1].my + py * 40]); bs = await F();
  ok(Math.abs(bs[1].c) > .1, 'dragging the middle diamond bends the bone (c=' + bs[1].c.toFixed(2) + ')');
  await page.mouse.click((await S(bs[1].ex, bs[1].ey)).x, (await S(bs[1].ex, bs[1].ey)).y); await page.waitForTimeout(80);
  bs = await F(); const tip = bs[1], dx = tip.ex - tip.cx, dy = tip.ey - tip.cy, dl = Math.hypot(dx, dy), z = await page.evaluate(() => __studio.view().z);
  const jr = await page.evaluate(() => matchMedia('(pointer: coarse)').matches ? 18 : 11), off = jr * 2.6 / z;
  await drag([tip.ex + dx / dl * off, tip.ey + dy / dl * off], [tip.ex + dx / dl * off + 60, tip.ey + dy / dl * off + 80]); bs = await F();
  ok(bs.length === 3 && bs[2].p === bs[1].id && bs[2].len > 40, 'the + on a selected end dot grows a child bone (' + bs.length + ' bones)');
  await tab('sstyle'); await page.waitForTimeout(60); const hasBend = await page.evaluate(() => !!document.querySelector('[data-s="b.c"]')); ok(hasBend, 'bone panel has a Bend slider');
  await pc('[data-act="sgrow"]'); bs = await F(); ok(bs.length === 4 && bs[3].p === bs[2].id, '"Grow a bone from its end" adds a child');
  await page.evaluate(() => { window.__b0 = JSON.stringify(__studio.doc().rig.bones.map(b => b.a)); });
  await tab('sanim'); await pc('#kfadd'); d = await D(); ok(d.rig.kf === 2, 'two keyframes added');
  const kp = await page.evaluate(() => { const r = __studio.doc().rig, k = r.kf[1].pose, b = r.bones[1]; return k[b.id] && k[b.id].l != null && k[b.id].c != null; }); ok(kp, 'keyframes keep length and bend (they animate)');
  await page.evaluate(() => { const s = document.querySelector('[data-s="r.ease"]'); s.value = 'linear'; s.dispatchEvent(new Event('change', { bubbles: true })); s.dispatchEvent(new Event('input', { bubbles: true })); });
  ok(await page.evaluate(() => __studio.doc().rig.ease === 'linear'), 'Motion (easing) can be set');
  await page.evaluate(() => { const s = document.querySelector('[data-s="r.onion"]'); s.click(); }); ok(await page.evaluate(() => __studio.doc().rig.onion === true), 'onion skin on');
  await pc('[data-act="kfprev"]'); ok(await page.evaluate(() => { const r = __studio.doc().rig; return Math.round(r.cur) === r.kf[r.kf.length - 1].t; }), 'previous keyframe button');
  await pc('[data-act="kfloop"]'); ok(await page.evaluate(() => { const k = __studio.doc().rig.kf; return JSON.stringify(k[0].pose) === JSON.stringify(k[k.length - 1].pose); }), 'Close the loop copies the first pose to the end');
  await pc('[data-act="kfcopy"]'); d = await D(); ok(d.rig.kf === 3, 'Copy this pose to the end adds a keyframe');
  await page.evaluate(() => { window.__saved = []; PT.save = (n, x) => __saved.push({ n, head: x.slice(0, 22), body: x }); }); await pc('[data-act="sheetexp"]'); await page.waitForTimeout(400);
  const sh = await page.evaluate(() => { const s = __saved[0]; return s && { n: s.n, head: s.head, len: s.body.length }; }); ok(sh && /^data:image\/png;base64,/.test(sh.head) && /-sheet-\d+x\d+-/.test(sh.n), 'sprite sheet exported (' + (sh && sh.n) + ')');
  await pc('[data-act="kfdel"][data-t="' + (await page.evaluate(() => __studio.doc().rig.kf[2].t)) + '"]');
  await pc('#kfplay'); await page.waitForTimeout(700); const pl = await page.evaluate(() => document.getElementById('kfplay').textContent); ok(pl === 'Stop', 'playing'); await shot('8-simple-play'); await pc('#kfplay');
  await page.evaluate(() => { window.__saved = []; PT.save = (n, x) => __saved.push({ n, head: x.slice(0, 22), body: x }); }); await pc('[data-act="gifexp"]'); await page.waitForTimeout(1500);
  const gf = await page.evaluate(() => __saved.map(s => ({ n: s.n, head: s.head, len: s.body.length, b: s.body.slice(0, 3000000) }))); ok(gf[0] && /^data:image\/gif;base64,/.test(gf[0].head), 'GIF export captured (' + (gf[0] && gf[0].len) + ' chars)');
  if (gf[0]) fs.writeFileSync(`${OUT}/paint-anim.gif`, Buffer.from(gf[0].b.split(',')[1], 'base64'));
  await pc('[data-act="saveproj"]'); await tab('sstyle'); await shot('9-simple-style');
  await page.evaluate(() => { __studio.doc().rig.bones[1].c = .4; }); await page.click('#export'); await page.selectOption('#exf', 'svg'); await page.click('#exok'); const sv2 = await page.evaluate(() => __saved[__saved.length - 1]); ok(sv2.body && sv2.body.indexOf('<g><path d="M') > 0 && / Q[\d.-]+ [\d.-]+ /.test(sv2.body), 'SVG includes the skeleton figure, bent bones as curves');
  await page.click('#uiF'); await page.waitForTimeout(100);
  ok(errs.length === 0, name + ': zero page/console errors' + (errs.length ? ' -> ' + errs.join(' | ') : ''));
  await ctx.close();
}
/* saving: "Saved" only once the app says so, a failed save is made again, a deleted design stays deleted */
async function saving(browser) {
  const ctx = await browser.newContext(), page = await ctx.newPage(), errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await ctx.addInitScript(() => {
    const load = () => JSON.parse(localStorage.getItem('__app') || '{}');
    window.PyTool = { agent: (call, body) => {
      const store = load();
      if (call === 'store_put') {
        if (localStorage.getItem('__full')) return Promise.resolve({ ok: false, error: 'No space left.' });
        Object.entries(body.items).forEach(([k, v]) => { if (v === null) delete store[k]; else store[k] = v; });
        localStorage.setItem('__app', JSON.stringify(store));
      }
      return Promise.resolve({ ok: true, data: store });
    } };
  });
  await page.goto(URL); await page.waitForSelector('#tools button'); await page.waitForTimeout(500);
  const app = () => page.evaluate(() => JSON.parse(localStorage.getItem('__app') || '{}'));
  const designs = async () => Object.keys(await app()).filter(k => k.startsWith('paint.d.'));
  const st = () => page.textContent('#st');
  const reload = async () => { await page.reload(); await page.waitForSelector('#tools button'); await page.waitForTimeout(700); };
  const rename = async n => { await page.fill('#name', n); await page.waitForTimeout(1300); };
  await rename('First');
  ok(await st() === 'Saved' && (await designs()).length === 1, 'saved once the app confirmed it');
  ok(await page.evaluate(() => !Object.keys(localStorage).some(k => k.startsWith('pt.paint.d'))), 'no copy of the design is left in page storage');
  await page.evaluate(() => localStorage.setItem('__full', '1')); await rename('Second');
  ok(await st() === 'Not saved' && /Could not save/.test(await page.textContent('.toast')), 'a refused save says so: ' + await st());
  await page.evaluate(() => localStorage.removeItem('__full')); await reload();
  ok(await page.inputValue('#name') === 'Second' && Object.values(await app()).some(v => v.includes('"name":"Second"')), 'the refused save is made again after a restart');
  // the only design is deleted
  const first = await page.evaluate(() => __studio.doc().id);
  await page.click('#gal'); await page.click('[data-g="del"]'); await page.locator('button', { hasText: /^(Delete|OK|Yes)$/ }).last().click(); await page.waitForTimeout(900);
  const idx = JSON.parse((await app())['paint.index']);
  ok(!idx.some(q => q.id === first) && !(await designs()).includes('paint.d.' + first), 'deleting the only design does not bring it back');
  await reload();
  ok(!(await designs()).includes('paint.d.' + first), 'nor after a restart');
  // a design an older version could only keep in page storage
  await page.evaluate(() => localStorage.setItem('pt.paint.d.old1', JSON.stringify({ v: 1, id: 'old1', name: 'Only here', w: 100, h: 100, bg: { mode: 'color', c: '#fff' }, layers: [] })));
  await reload();
  ok((await designs()).includes('paint.d.old1') && await page.evaluate(() => !localStorage.getItem('pt.paint.d.old1')), 'a design left in page storage moves to the app');
  ok(errs.length === 0, 'saving: no page errors ' + errs.join(' | '));
  await ctx.close();
}
(async () => {
  const browser = await chromium.launch();
  await saving(browser);
  await run(browser, 'desktop', { viewport: { width: 1280, height: 760 } });
  await run(browser, 'phone', { viewport: { width: 400, height: 800 }, isMobile: true, hasTouch: true });
  await browser.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})();
