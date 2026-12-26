/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_data_ui.js
   The Data page on a phone (sync bridge) and a PC (promise bridge), backed by the real pycmd_data on a
   temporary workspace. SHOTS=<folder> saves pictures. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const BASE = (process.env.URL || 'http://localhost:8765').replace(/\/+$/, ''), SHOTS = process.env.SHOTS;
const URL = /\.html$/.test(BASE) ? BASE : BASE + '/web/tools/data.html';
const PY = path.join(__dirname, '..', 'app', 'src', 'main', 'python');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const python = (code, ws, input) => execFileSync('python3', ['-c', `import sys, json\nsys.path.insert(0, ${JSON.stringify(PY)})\nimport pycmd_data as D\nws = sys.argv[1]\n${code}`, ws], { input: input || '', encoding: 'utf8', maxBuffer: 1 << 26 });

const SEED = `
import os, sqlite3
def put(rel, text):
    p = os.path.join(ws, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w', encoding='utf-8', newline='').write(text)
os.makedirs(os.path.join(ws, 'games'), exist_ok=True)
con = sqlite3.connect(os.path.join(ws, 'games', 'scores.db'))
con.execute('CREATE TABLE scores (id INTEGER PRIMARY KEY, name TEXT, points INTEGER, note TEXT, level TEXT, "<img src=x onerror=window.__pwned=1>" TEXT)')
for i in range(1, 1201):
    con.execute('INSERT INTO scores VALUES (?,?,?,?,?,?)', (i, ['Ann', 'Bo', 'Žofie 🚀', 'Kim'][i % 4] + ' %d' % i, (i * 37) % 1000, None if i % 3 == 0 else '' if i % 3 == 1 else 'a long note about this round ' * 20, 'easy' if i % 2 else 'hard', '<img src=x onerror=window.__pwned=1>'))
con.execute('UPDATE scores SET id = 9007199254740993 WHERE id = 1200')
con.execute('CREATE TABLE "<img src=x onerror=window.__pwned=1>" (a)')
con.commit(); con.close()
put('animals.csv', 'animal,legs,sound\\ncat,4,meow\\nbird,2,"tweet, tweet"\\nant,6,\\n')
put('shop.json', json.dumps({'fruit': [{'name': 'apple', 'price': 3}], 'open': True}))
put('broken.json', '{"a": ')
`;
const LIGHT = ':root{--bg:#f7faf7;--fg:#17211b;--surface:#ffffff;--surface-high:#edf3ee;--outline:#d3ded6;--muted:#5d6e63;--accent:#1f8a4c;--on-accent:#ffffff;--danger:#c4302b}';

(async () => {
  const browser = await chromium.launch();
  for (const kind of ['phone', 'pc']) {
    for (const light of [false, true]) {
      const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pycmd-data-ui-'));
      const store = {}, saved = [], tag = kind + (light ? '-light' : '-dark'), phone = kind === 'phone';
      const context = await browser.newContext(phone ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 } });
      const page = await context.newPage(), errs = [];
      page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
      await page.route('**/favicon.ico', r => r.fulfill({ status: 204 }));
      await page.route('**/__agent', route => {
        const { name, body } = route.request().postDataJSON();
        if (name === 'store_get') return route.fulfill({ json: { ok: true, data: store } });
        if (name === 'store_put') { for (const k in body.items) if (body.items[k] == null) delete store[k]; else store[k] = body.items[k]; return route.fulfill({ json: { ok: true } }); }
        if (name === 'save') { saved.push(body); return route.fulfill({ json: { ok: true, path: 'tools/' + body.name } }); }
        route.fulfill({ body: python('r = json.load(sys.stdin)\nprint(json.dumps(D.api(r["op"], r["body"], ws)))', ws, JSON.stringify(body)) });
      });
      await page.addInitScript(phone => {
        const sync = (name, body) => { const x = new XMLHttpRequest(); x.open('POST', '/__agent', false); x.send(JSON.stringify({ name, body })); return x.responseText; };
        if (phone) window.PyToolNative = { agent: (name, json) => sync(name, JSON.parse(json)), save: (name, data) => sync('save', { name, data }) };
        else window.PyTool = { agent: (name, body) => fetch('/__agent', { method: 'POST', body: JSON.stringify({ name, body }) }).then(r => r.json()), save: (name, data) => fetch('/__agent', { method: 'POST', body: JSON.stringify({ name: 'save', body: { name, data } }) }).then(r => r.json()) };
      }, phone);
      const load = async () => { await page.goto(URL); if (light) await page.addStyleTag({ content: LIGHT }); };
      const shot = async name => { if (SHOTS) { await page.waitForTimeout(350); await page.screenshot({ path: `${SHOTS}/${tag}-${name}.png` }); } };
      const small = () => page.evaluate(() => [...document.querySelectorAll('button, input, select, textarea')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 39.5).map(e => e.id || e.textContent));
      const sideways = () => page.evaluate(() => document.body.scrollWidth > document.body.clientWidth + 1 || [...document.querySelectorAll('header, #sheet, #tools, #home')].some(e => e.offsetParent && e.scrollWidth > e.clientWidth + 1));
      const cell = (row, col) => page.locator(`tbody tr[data-row="${row}"] td`).nth(col);
      const settled = async text => { await page.waitForFunction(t => document.getElementById('status').textContent.includes(t), text); await page.waitForTimeout(100); };

      await load(); await page.waitForSelector('.empty');
      ok((await page.innerText('#list')).includes('Your scripts can make one'), tag + ' friendly start');
      await page.click('#how'); ok(await page.isVisible('.code'), tag + ' explains');
      await shot('0-empty');
      python(SEED, ws);
      const bytes = () => ['games/scores.db', 'animals.csv', 'shop.json'].map(f => fs.readFileSync(path.join(ws, f)).toString('base64') + fs.statSync(path.join(ws, f)).mtimeMs).join();
      const before = bytes();
      await page.click('#refresh'); await page.waitForSelector('.item');
      ok(await page.locator('.item').count() === 4, tag + ' files listed');
      await shot('1-files');
      await page.locator('.item', { hasText: 'scores.db' }).click(); await page.waitForSelector('#tables button');
      ok(await page.locator('#tables button').count() === 2, tag + ' table chips');
      await page.click('#tables button:has-text("scores")'); await settled('1,200 rows');
      ok(await page.locator('tbody tr[data-row]').count() < 80, tag + ' only near rows are drawn');
      ok(!(await sideways()), tag + ' no sideways page scrolling');
      ok((await small()).length === 0, tag + ' touch targets ' + await small());
      ok(await page.evaluate(() => !window.__pwned && !document.querySelector('img')), tag + ' names are only text');
      await shot('2-grid');
      await page.evaluate(() => { const g = document.getElementById('grid'); g.scrollTop = 600 * 40; g.scrollLeft = 200; });
      await page.waitForFunction(() => { const r = document.querySelector('tbody tr[data-row="605"] td'); return r && r.textContent !== '…'; });
      const stay = await page.evaluate(() => { const g = document.getElementById('grid').getBoundingClientRect(); const h = document.querySelector('thead th').getBoundingClientRect(); const c = document.querySelector('tbody tr[data-row="605"] td').getBoundingClientRect(); return [h.top - g.top, c.left - g.left, h.left - g.left]; });
      ok(stay.every(v => Math.abs(v) < 2), tag + ' header and first column stay ' + stay);
      await shot('3-scrolled');
      await page.click('thead th >> nth=2 >> button'); await settled('1,200 rows');
      ok((await cell(0, 2).innerText()) === '0', tag + ' sorted up');
      await page.click('thead th >> nth=2 >> button'); await page.waitForFunction(() => document.querySelector('tbody tr[data-row="0"] td:nth-child(3)').textContent === '999');
      ok(true, tag + ' sorted down');
      await page.click('thead th >> nth=2 >> button'); await page.waitForFunction(() => document.querySelector('tbody tr[data-row="0"] td').textContent === '1');
      await page.fill('#find', '9007199254740993'); await settled('1 matching row');
      ok((await cell(0, 0).innerText()) === '9007199254740993', tag + ' big number exact');
      await page.fill('#find', ''); await settled('1,200 rows');
      ok((await cell(2, 3).innerText()) === 'NULL' && (await cell(0, 3).innerText()) === 'empty', tag + ' NULL and empty differ');
      await cell(1, 3).click(); await page.waitForSelector('#value');
      ok((await page.innerText('#value')).length > 500, tag + ' whole value');
      ok((await small()).length === 0, tag + ' sheet targets ' + await small());
      await shot('4-cell');
      await page.click('#close');
      await cell(1, 4).click(); await page.click('#like'); await settled('600 matching rows');
      ok((await page.innerText('#filters')).includes('level is hard'), tag + ' rows like this');
      await page.click('#filter'); await page.selectOption('#fcol', '2'); await page.selectOption('#fop', '>'); await page.fill('#fvalue', '900');
      await shot('5-filter');
      await page.click('#sheet button[type=submit]'); await page.waitForFunction(() => document.querySelectorAll('#filters button').length === 2 && /matching/.test(document.getElementById('status').textContent));
      await page.waitForTimeout(300);
      ok(Number((await cell(0, 2).innerText())) > 900, tag + ' two filters');
      await shot('6-filtered');
      await cell(0, 2).click(); await page.click('#stats'); await page.waitForSelector('.fact');
      ok(/Smallest\s*9\d\d/.test(await page.innerText('#sheet')), tag + ' stats ' + (await page.innerText('#sheet')).slice(0, 60).replace(/\n/g, ' '));
      await shot('7-stats');
      await page.click('#close');
      await page.click('#save'); await page.click('#csv'); await page.waitForSelector('.toast:visible');
      ok(saved.length === 1 && saved[0].name === 'scores.csv' && saved[0].data.startsWith('id,name,points'), tag + ' export');
      await page.click('#filters button >> nth=0'); await page.click('#filters button >> nth=0'); await settled('1,200 rows');

      await page.click('#sqlopen'); await page.waitForSelector('#examples button'); await settled('50 rows');
      ok(!(await page.isVisible('#find')), tag + ' sql mode');
      await page.click('#examples button:has-text("Count by")'); await settled('1,000 rows');
      await page.fill('#sql', 'SELECT level, COUNT(*) AS n FROM scores GROUP BY level'); await page.click('#sqlbox button[type=submit]'); await settled('2 rows');
      ok((await cell(0, 1).innerText()) === '600', tag + ' query answer');
      await shot('8-sql');
      await page.fill('#sql', 'DELETE FROM scores'); await page.click('#sqlbox button[type=submit]'); await page.waitForSelector('.msg.bad');
      ok((await page.innerText('#msg')).includes('only looks'), tag + ' delete refused');
      await page.click('#sqlopen'); await settled('1,200 rows');
      ok(await page.isVisible('#find'), tag + ' back from sql');

      await page.click('#back'); await page.locator('.item', { hasText: 'animals.csv' }).click(); await settled('3 rows');
      ok(!(await page.isVisible('#sqlopen')), tag + ' no SQL for csv');
      ok((await cell(2, 2).innerText()) === 'empty' && (await cell(1, 2).innerText()) === 'tweet, tweet', tag + ' csv cells');
      await shot('9-csv');
      await page.click('#back'); await page.locator('.item', { hasText: 'broken.json' }).click(); await page.waitForSelector('.msg.bad');
      ok((await page.innerText('#msg')).includes('damaged'), tag + ' damaged file said');
      ok(bytes() === before, tag + ' no file changed');

      store['data.open'] = JSON.stringify('shop.json');
      await load(); await settled('1 row');
      ok((await page.innerText('#tables')).includes('fruit') && (await page.innerText('#title')) === 'shop.json', tag + ' data.open opens');
      await page.waitForTimeout(600);
      ok(!('data.open' in store), tag + ' and cleared');
      ok(!errs.length, tag + ' no page errors ' + errs.join(' / '));
      await context.close();
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
  await browser.close();
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
