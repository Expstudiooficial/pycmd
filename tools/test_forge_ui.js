/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_forge_ui.js
   The Terminal page on Atlarilic OS (Forge listed) and on any other phone, at a phone's size. */
const { chromium } = require('playwright');
const URL = process.env.URL || 'http://localhost:8765/web/tools/terminal.html', SHOTS = process.env.SHOTS;
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const STUB = forge => {
  const asked = window.__asked = []; let unread = '';
  const kinds = [{ id: 'android', title: 'Android shell', ready: true, note: '' }];
  if (forge) kinds.unshift({ id: 'forge', title: 'Forge', ready: true, note: '', about: "This phone's own Linux and compilers.", more: { id: 'forge:net', title: 'With internet' } });
  window.PyToolNative = { agent: (name, json) => {
    if (name !== 'term') return '{"ok":true,"data":{}}';
    const { op, body } = JSON.parse(json); if (op !== 'read') asked.push([op, body]);
    if (op === 'status') return JSON.stringify({ ok: true, kinds, sessions: [], job: null, platform: 'Android' });
    if (op === 'open') { unread = 'b2000100007:~$ '; return JSON.stringify({ ok: true, session: { id: 'f1', kind: body.kind, title: 'Forge', done: false, code: null } }); }
    if (op === 'read') { const data = unread; unread = ''; return JSON.stringify({ ok: true, data, done: false, code: null }); }
    if (op === 'write') unread += body.data;
    return '{"ok":true}';
  } };
};
(async () => {
  const browser = await chromium.launch();
  for (const forge of [true, false]) {
    const page = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 })).newPage(), errs = [];
    page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
    await page.addInitScript(STUB, forge); await page.goto(URL); await page.waitForSelector('.kind');
    const text = await page.innerText('.kinds'), asked = () => page.evaluate(() => window.__asked);
    if (!forge) { ok(!/Forge|With internet/.test(await page.innerText('body')), 'other phones see no Forge'); ok(!errs.length, 'no errors ' + errs); continue; }
    ok(/^[\s\S]{0,4}\s*Forge/.test(text), 'Forge is the first card');
    ok(!/proot|apk add/.test(await page.innerText('.tips')), 'the tips are about Forge');
    ok(!(await asked()).some(a => a[0] === 'open'), 'nothing opens by itself');
    if (SHOTS) { await page.waitForTimeout(700); await page.screenshot({ path: SHOTS + '/forge-cards.png' }); }
    await page.click('text=With internet'); await page.waitForSelector('.pane .xterm-rows');
    ok((await asked()).some(a => a[0] === 'open' && a[1].kind === 'forge:net'), 'the second button opens it online');
    await page.waitForTimeout(500); await page.keyboard.type('ls'); await page.click('.keys >> text=^C'); await page.waitForTimeout(300);
    const typed = (await asked()).filter(a => a[0] === 'write').map(a => a[1].data).join('');
    ok(typed === 'ls\x03', 'keys and Ctrl+C are sent: ' + JSON.stringify(typed));
    ok((await asked()).some(a => a[0] === 'resize' && a[1].cols > 20), 'its size is sent');
    if (SHOTS) await page.screenshot({ path: SHOTS + '/forge-open.png' });
    ok(!errs.length, 'no errors ' + errs);
  }
  await browser.close(); process.exit(fails ? 1 : 0);
})();
