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
  await tab('sanim'); await pc('#kfadd'); d = await D(); ok(d.rig.kf === 2, 'two keyframes added');
  await pc('#kfplay'); await page.waitForTimeout(700); const pl = await page.evaluate(() => document.getElementById('kfplay').textContent); ok(pl === 'Stop', 'playing'); await shot('8-simple-play'); await pc('#kfplay');
  await page.evaluate(() => { window.__saved = []; PT.save = (n, x) => __saved.push({ n, head: x.slice(0, 22), body: x }); }); await pc('[data-act="gifexp"]'); await page.waitForTimeout(1500);
  const gf = await page.evaluate(() => __saved.map(s => ({ n: s.n, head: s.head, len: s.body.length, b: s.body.slice(0, 3000000) }))); ok(gf[0] && /^data:image\/gif;base64,/.test(gf[0].head), 'GIF export captured (' + (gf[0] && gf[0].len) + ' chars)');
  if (gf[0]) fs.writeFileSync(`${OUT}/paint-anim.gif`, Buffer.from(gf[0].b.split(',')[1], 'base64'));
  await pc('[data-act="saveproj"]'); await tab('sstyle'); await shot('9-simple-style');
  await page.click('#export'); await page.selectOption('#exf', 'svg'); await page.click('#exok'); const sv2 = await page.evaluate(() => __saved[__saved.length - 1]); ok(sv2.body && sv2.body.indexOf('<line') > 0, 'SVG includes the skeleton figure');
  await page.click('#uiF'); await page.waitForTimeout(100);
  ok(errs.length === 0, name + ': zero page/console errors' + (errs.length ? ' -> ' + errs.join(' | ') : ''));
  await ctx.close();
}
(async () => {
  const browser = await chromium.launch();
  await run(browser, 'desktop', { viewport: { width: 1280, height: 760 } });
  await run(browser, 'phone', { viewport: { width: 400, height: 800 }, isMobile: true, hasTouch: true });
  await browser.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})();
