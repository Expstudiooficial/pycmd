/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_explain_ui.js
   The Explain this error page on a phone (sync bridge) and a PC (promise bridge), backed by the real
   pycmd_explain and pycmd_check on a temporary workspace. SHOTS=<folder> saves pictures. */
const { chromium } = require('playwright');
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const BASE = (process.env.URL || 'http://localhost:8765').replace(/\/+$/, ''), SHOTS = process.env.SHOTS;
const URL = /\.html$/.test(BASE) ? BASE : BASE + '/web/tools/explain.html';
const PY = path.join(__dirname, '..', 'app', 'src', 'main', 'python');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const python = (ws, module, input) => execFileSync('python3', ['-c', `import sys, json\nsys.path.insert(0, ${JSON.stringify(PY)})\nimport ${module} as M\nr = json.load(sys.stdin)\nprint(json.dumps(M.api(r["op"], r["body"], sys.argv[1])))`, ws], { input, encoding: 'utf8' });
const crash = (ws, file) => spawnSync('python3', [path.join(ws, file)], { cwd: ws, encoding: 'utf8' }).stderr;

const GAME = 'import json\n\ndef show(score):\n    print("Your score is " + score)\n\ndef main():\n    show(json.loads("42"))\n\nmain()\n';
const LIGHT = ':root{--bg:#f7faf7;--fg:#17211b;--surface:#ffffff;--surface-high:#edf3ee;--outline:#d3ded6;--muted:#5d6e63;--accent:#1f8a4c;--on-accent:#ffffff;--danger:#c4302b}';

(async () => {
  const browser = await chromium.launch();
  for (const kind of ['phone', 'pc']) {
    for (const light of [false, true]) {
      const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pycmd-explain-ui-')));
      fs.writeFileSync(path.join(ws, 'game.py'), GAME);
      fs.writeFileSync(path.join(ws, 'lib.py'), 'import json\n\ndef load(text):\n    return json.loads(text)\n\nload("<img src=x onerror=window.__pwned=1>")\n');
      const error = crash(ws, 'game.py');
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
        route.fulfill({ body: python(ws, name === 'check' ? 'pycmd_check' : 'pycmd_explain', JSON.stringify(body)) });
      });
      await page.addInitScript(phone => {
        window.__copied = '';
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => { window.__copied = t; return Promise.resolve(); } } });
        if (phone) window.PyToolNative = { agent: (name, json) => { const x = new XMLHttpRequest(); x.open('POST', '/__agent', false); x.send(JSON.stringify({ name, body: JSON.parse(json) })); return x.responseText; } };
        else window.PyTool = { agent: (name, body) => fetch('/__agent', { method: 'POST', body: JSON.stringify({ name, body }) }).then(r => r.json()) };
      }, phone);
      const load = async () => { await page.goto(URL); if (light) await page.addStyleTag({ content: LIGHT }); };
      const shot = async (name, full) => { if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${tag}-${name}.png`, fullPage: !!full }); } };
      const sideways = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1 || [...document.querySelectorAll('.card')].some(e => e.scrollWidth > e.clientWidth + 1));
      const small = () => page.evaluate(() => [...document.querySelectorAll('button')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 39.5).length);
      const settled = () => page.waitForTimeout(800);

      await load(); await page.waitForSelector('#go');
      await shot('1-start');
      await page.click('#go'); await page.waitForSelector('.toast:visible');
      ok((await page.innerText('.toast')).includes('Paste the error'), tag + ' empty box is said');
      await page.fill('#text', 'hello\nall good'); await page.click('#go'); await page.waitForSelector('.empty >> text=no Python error');
      await shot('2-nothing');

      await page.fill('#text', '>>> run\n\x1b[31m' + error + '\x1b[0m'); await page.focus('#text'); await page.keyboard.press('Control+Enter');
      await page.waitForSelector('.card.main');
      const main = await page.innerText('.card.main');
      ok(/text and a number/.test(main) && /line 4/.test(main) && /str\(/.test(main), tag + ' Ctrl+Enter explains: ' + main.replace(/\n/g, ' | '));
      ok(!(await sideways()), tag + ' no sideways scrolling');
      ok((await small()) === 0, tag + ' touch targets');
      await shot('3-explained', true);
      await shot('3b-screen');

      await page.click('.card.main .open'); await page.waitForTimeout(300);
      ok(JSON.stringify(opened.pop()) === '{"to":"file","path":"game.py","line":4}', tag + ' open at line');
      openReply = { ok: false, error: 'That file is gone.' };
      await page.click('.card.main .open'); await page.waitForSelector('.toast:visible >> text=gone');
      openReply = { ok: true };
      await page.click('.copy'); await page.waitForTimeout(200);
      const copied = await page.evaluate(() => window.__copied);
      ok(/text and a number/.test(copied) && /game\.py, line 4/.test(copied) && /What to try/.test(copied) && /TypeError/.test(copied), tag + ' copy: ' + JSON.stringify(copied));
      await page.click('summary');
      ok(await page.locator('ol.steps li').count() === 3 && await page.locator('.goto').count() === 3, tag + ' the steps');
      await page.click('.goto >> nth=0'); await page.waitForTimeout(300);
      ok(opened.pop().line === 9, tag + ' open a step');

      await page.click('.fix');
      ok((await page.locator('.preview .code.new').innerText()).includes('str(score)'), tag + ' before and after');
      ok(fs.readFileSync(path.join(ws, 'game.py'), 'utf8') === GAME, tag + ' nothing written yet');
      ok((await small()) === 0 && !(await sideways()), tag + ' preview fits');
      await shot('4-preview', true);
      await page.click('.apply'); await page.waitForSelector('.done:visible');
      ok(fs.readFileSync(path.join(ws, 'game.py'), 'utf8') === GAME.replace('+ score', '+ str(score)'), tag + ' the file is fixed');
      ok(await page.locator('.fix:visible').count() === 0, tag + ' no second fix');
      await shot('5-fixed');

      /* a file changed between explaining and fixing is left alone */
      fs.writeFileSync(path.join(ws, 'game.py'), GAME);
      await page.click('#go'); await page.waitForSelector('.fix:visible');
      fs.appendFileSync(path.join(ws, 'game.py'), '# changed elsewhere\n');
      await page.click('.fix'); await page.click('.apply'); await settled();
      ok((await page.innerText('.toast')).includes('changed since'), tag + ' a changed file is left alone');
      ok(!fs.readFileSync(path.join(ws, 'game.py'), 'utf8').includes('str(score)'), tag + ' really');

      await page.click('#clear');
      ok(await page.inputValue('#text') === '' && await page.locator('.card.main').count() === 0, tag + ' new error clears');

      store['explain.open'] = JSON.stringify({ text: crash(ws, 'lib.py'), path: 'lib.py' });
      await load(); await page.waitForSelector('.card.main'); await settled();
      ok(!('explain.open' in store) && (await page.inputValue('#text')).includes('JSONDecodeError'), tag + ' explain.open is checked and cleared');
      ok((await page.innerText('#out')).includes('<img src=x') || (await page.innerText('#out')).includes('JSON'), tag + ' shows it');
      await page.click('summary');
      ok((await page.innerText('ol.steps')).includes('inside json'), tag + ' library steps folded');
      ok(await page.evaluate(() => !window.__pwned && !document.querySelector('#out img')), tag + ' the error is only text');
      await shot('6-library', true);

      await page.fill('#text', 'Traceback (most recent call last):\n  File "<img src=x onerror=window.__pwned=1>", line 1, in <img onerror=window.__pwned=1>\n    <img src=x onerror=window.__pwned=1>\n<img>Error: <img src=x onerror=window.__pwned=1> ' + 'verylongword'.repeat(60));
      await page.click('#go'); await settled();
      await page.fill('#text', 'Traceback (most recent call last):\n  File "<img src=x onerror=window.__pwned=1>", line 1, in <img onerror=window.__pwned=1>\n    <img src=x onerror=window.__pwned=1>\nValueError: <img src=x onerror=window.__pwned=1> ' + 'verylongword'.repeat(60));
      await page.click('#go'); await page.waitForSelector('.card.main >> text=ValueError'); await settled();
      ok(await page.evaluate(() => !window.__pwned && !document.querySelector('#out img')), tag + ' hostile text is only text');
      ok(!(await sideways()), tag + ' long words wrap');

      store['explain.open'] = '{"text": 5}';
      await load(); await page.waitForTimeout(800);
      ok(!('explain.open' in store), tag + ' a bad explain.open is cleared');
      ok(!errs.length, tag + ' no page errors ' + errs.join(' / '));
      await context.close();
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
  await browser.close();
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
