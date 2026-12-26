/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_check_ui.js
   The Check my code page on a phone (sync bridge) and a PC (promise bridge), backed by the real pycmd_check
   on a temporary workspace. SHOTS=<folder> saves pictures. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const BASE = (process.env.URL || 'http://localhost:8765').replace(/\/+$/, ''), SHOTS = process.env.SHOTS;
const URL = /\.html$/.test(BASE) ? BASE : BASE + '/web/tools/check.html';
const PY = path.join(__dirname, '..', 'app', 'src', 'main', 'python');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const python = (ws, input) => execFileSync('python3', ['-c', `import sys, json\nsys.path.insert(0, ${JSON.stringify(PY)})\nimport pycmd_check as C\nr = json.load(sys.stdin)\nprint(json.dumps(C.api(r["op"], r["body"], sys.argv[1])))`, ws], { input, encoding: 'utf8' });

const GAME = 'import math\n\ncounter = 0\n\ndef add(points):\n    counter += points\n\nscores = []\nscores.apend("<img src=x onerror=window.__pwned=1> a long line that has to wrap on a small phone screen")\nprint(countr)\nadd()\n';
const LIGHT = ':root{--bg:#f7faf7;--fg:#17211b;--surface:#ffffff;--surface-high:#edf3ee;--outline:#d3ded6;--muted:#5d6e63;--accent:#1f8a4c;--on-accent:#ffffff;--danger:#c4302b}';

(async () => {
  const browser = await chromium.launch();
  for (const kind of ['phone', 'pc']) {
    for (const light of [false, true]) {
      const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pycmd-check-ui-'));
      fs.writeFileSync(path.join(ws, 'game.py'), GAME);
      fs.writeFileSync(path.join(ws, 'fine.py'), 'print("hello")\n');
      const store = {}, opened = [], tag = kind + (light ? '-light' : '-dark'), phone = kind === 'phone';
      let openReply = { ok: true };
      const context = await browser.newContext(phone ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 } });
      const page = await context.newPage(), errs = [];
      page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
      await page.route('**/favicon.ico', r => r.fulfill({ status: 204 }));
      await page.route('**/__agent', route => {
        const { name, body } = route.request().postDataJSON();
        if (name === 'store_get') return route.fulfill({ json: { ok: true, data: store } });
        if (name === 'store_put') { for (const k in body.items) if (body.items[k] == null) delete store[k]; else store[k] = body.items[k]; return route.fulfill({ json: { ok: true } }); }
        if (name === 'open') { opened.push(body); return route.fulfill({ json: openReply }); }
        route.fulfill({ body: python(ws, JSON.stringify(body)) });
      });
      await page.addInitScript(phone => {
        if (phone) window.PyToolNative = { agent: (name, json) => { const x = new XMLHttpRequest(); x.open('POST', '/__agent', false); x.send(JSON.stringify({ name, body: JSON.parse(json) })); return x.responseText; } };
        else window.PyTool = { agent: (name, body) => fetch('/__agent', { method: 'POST', body: JSON.stringify({ name, body }) }).then(r => r.json()) };
      }, phone);
      const load = async () => { await page.goto(URL); if (light) await page.addStyleTag({ content: LIGHT }); };
      const shot = async (name, full) => { if (SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/${tag}-${name}.png`, fullPage: !!full }); } };
      const sideways = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1 || [...document.querySelectorAll('.card')].some(e => e.scrollWidth > e.clientWidth + 1));
      const small = () => page.evaluate(() => [...document.querySelectorAll('button, select')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 39.5).length);
      const settled = () => page.waitForTimeout(700);

      await load(); await page.waitForFunction(() => document.querySelectorAll('#file option').length === 2);
      await shot('1-start');
      await page.selectOption('#file', 'game.py'); await page.waitForSelector('.card.error');
      const says = (await page.locator('#out .say').allInnerTexts()).join('|');
      ok(/countr/.test(says) && /apend/.test(says) && /before it has a value/.test(says) && /points/.test(says), tag + ' finds them: ' + says);
      ok((await page.locator('#out .card').first().getAttribute('class')).includes('error'), tag + ' errors first');
      ok(await page.locator('#out mark').count() >= 4, tag + ' the spot is marked');
      ok(await page.evaluate(() => !window.__pwned && !document.querySelector('#out img')), tag + ' code is only text');
      ok(!(await sideways()), tag + ' no sideways scrolling');
      ok((await small()) === 0, tag + ' touch targets');
      await shot('2-problems', true);

      await page.click('.card:has-text("countr") .open'); await page.waitForTimeout(300);
      ok(JSON.stringify(opened.pop()) === '{"to":"file","path":"game.py","line":10}', tag + ' open at line');
      openReply = { ok: false, error: 'That file is gone.' };
      await page.click('.card:has-text("countr") .open'); await page.waitForSelector('.toast:visible');
      ok((await page.innerText('.toast')) === 'That file is gone.', tag + ' a failed open is said');
      openReply = { ok: true };

      await page.click('.card:has-text("apend") .fix');
      ok((await page.locator('.preview:visible .code.new').innerText()).includes('scores.append('), tag + ' before and after');
      ok(fs.readFileSync(path.join(ws, 'game.py'), 'utf8') === GAME, tag + ' nothing written yet');
      ok((await small()) === 0, tag + ' touch targets in the preview');
      await shot('3-preview');
      await page.click('.preview:visible .apply'); await settled();
      ok(fs.readFileSync(path.join(ws, 'game.py'), 'utf8') === GAME.replace('apend', 'append'), tag + ' the file is fixed');
      ok(!(await page.innerText('#out')).includes('apend'), tag + ' and checked again');

      fs.appendFileSync(path.join(ws, 'game.py'), '# changed elsewhere\n');
      await page.click('.card:has-text("countr") .fix'); await page.click('.preview:visible .apply'); await settled();
      ok((await page.innerText('.toast')).includes('changed since'), tag + ' a changed file is left alone');
      ok(fs.readFileSync(path.join(ws, 'game.py'), 'utf8').includes('print(countr)'), tag + ' really');

      await page.selectOption('#file', 'fine.py'); await page.waitForSelector('.empty >> text=no mistakes I know how to spot');
      await shot('4-good');
      await page.click('#t-code'); await page.fill('#code', 'name = "Bo"\nif name = "Bo"\n    print("hi")'); await page.click('#checkcode'); await page.waitForSelector('.card.error');
      ok(await page.locator('.open').count() === 0, tag + ' pasted code has no open button');
      await shot('5-paste', true);
      for (let i = 0; i < 4 && await page.locator('.fix').count(); i++) { await page.click('.fix >> nth=0'); await page.click('.apply >> nth=0'); await settled(); }
      ok(await page.inputValue('#code') === 'name = "Bo"\nif name == "Bo":\n    print("hi")', tag + ' fixes the pasted code: ' + JSON.stringify(await page.inputValue('#code')));

      store['check.open'] = JSON.stringify('game.py');
      await load(); await page.waitForSelector('.card.error'); await settled();
      ok(await page.inputValue('#file') === 'game.py' && !('check.open' in store), tag + ' check.open is checked and cleared');
      ok(!errs.length, tag + ' no page errors ' + errs.join(' / '));
      await context.close();
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
  await browser.close();
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
