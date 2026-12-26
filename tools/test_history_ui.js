/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_history_ui.js
   The Time Machine page on a phone (sync bridge) and a PC (promise bridge), backed by the real pycmd_history
   on a temporary workspace. SHOTS=<folder> saves pictures. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const URL = process.env.URL || 'http://localhost:8765/web/tools/history.html', SHOTS = process.env.SHOTS;
const PY = path.join(__dirname, '..', 'app', 'src', 'main', 'python');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const python = (code, ws, input) => execFileSync('python3', ['-c', `import sys, json\nsys.path.insert(0, ${JSON.stringify(PY)})\nimport pycmd_history as H\nws = sys.argv[1]\n${code}`, ws], { input: input || '', encoding: 'utf8' });

const SEED = `
import os, time
def put(rel, text):
    p = os.path.join(ws, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w', encoding='utf-8', newline='').write(text)
game = ['import random', '', 'SPEED = 4', 'lives = 3', ''] + ['def part_%d():\\n    return %d' % (i, i) for i in range(12)] + ['print("Space Dodge")']
put('main.py', '\\n'.join(game) + '\\n')
put('notes/ideas 🚀.txt', 'stars\\nasteroids\\n')
put('old_level.py', 'LEVEL = 1\\n')
H.checkpoint(ws, 'save')
game[2] = 'SPEED = 7'
game.insert(4, 'shield = True  # a very long line that has to wrap on a narrow phone screen instead of pushing the page sideways')
put('main.py', '\\n'.join(game) + '\\n')
put('<img src=x onerror=window.__pwned=1>.txt', '<img src=x onerror=window.__pwned=1>\\n')
H.checkpoint(ws, 'run')
H.api('save', {'label': 'It works!'}, ws)
os.remove(os.path.join(ws, 'old_level.py'))
put('main.py', 'print("oops")\\n')
put('long.txt', ''.join('line %d\\n' % i for i in range(2500)))
with open(os.path.join(ws, 'sprite.bin'), 'wb') as f: f.write(bytes(range(256)))
H.checkpoint(ws, 'run')
i = os.path.join(ws, '.pycmd', 'history', 'index.json')
d = json.load(open(i))
for point, ago in zip(d['points'], [86400 * 3, 86400, 7200, 90]): point['t'] = time.time() - ago
json.dump(d, open(i, 'w'))
`;
const LIGHT = ':root{--bg:#f7faf7;--fg:#17211b;--surface:#ffffff;--surface-high:#edf3ee;--outline:#d3ded6;--muted:#5d6e63;--accent:#1f8a4c;--on-accent:#ffffff;--danger:#c4302b}';

(async () => {
  const browser = await chromium.launch();
  for (const kind of ['phone', 'pc']) {
    for (const light of [false, true]) {
      const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pycmd-history-ui-'));
      const read = f => { try { return fs.readFileSync(path.join(ws, f), 'utf8'); } catch (e) { return null; } };
      python(SEED, ws);
      const store = {}, tag = kind + (light ? '-light' : '-dark'), phone = kind === 'phone';
      const context = await browser.newContext(phone ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 } });
      const page = await context.newPage(), errs = [];
      page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
      await page.route('**/__agent', route => {
        const { name, body } = route.request().postDataJSON();
        if (name === 'store_get') return route.fulfill({ json: { ok: true, data: store } });
        if (name === 'store_put') { for (const k in body.items) if (body.items[k] == null) delete store[k]; else store[k] = body.items[k]; return route.fulfill({ json: { ok: true } }); }
        route.fulfill({ body: python('r = json.load(sys.stdin)\nprint(json.dumps(H.api(r["op"], r["body"], ws)))', ws, JSON.stringify(body)) });
      });
      await page.addInitScript(phone => {
        if (phone) window.PyToolNative = { agent: (name, json) => { const x = new XMLHttpRequest(); x.open('POST', '/__agent', false); x.send(JSON.stringify({ name, body: JSON.parse(json) })); return x.responseText; } };
        else window.PyTool = { agent: (name, body) => fetch('/__agent', { method: 'POST', body: JSON.stringify({ name, body }) }).then(r => r.json()) };
      }, phone);
      const load = async () => { await page.goto(URL); if (light) await page.addStyleTag({ content: LIGHT }); };
      const shot = async name => { if (SHOTS) { await page.waitForTimeout(250); await page.screenshot({ path: `${SHOTS}/${tag}-${name}.png` }); } };
      const sideways = () => page.evaluate(() => [...document.querySelectorAll('.col, body, .diff')].some(e => e.offsetParent !== null && e.scrollWidth > e.clientWidth + 1));
      const back = async () => { while (phone && await page.locator('body.open').count()) { await page.click('#right .back >> nth=0'); await page.waitForTimeout(150); } };

      await load(); await page.waitForSelector('#list .item');
      const text = await page.innerText('#list');
      ok(/today/i.test(text) && /yesterday/i.test(text), tag + ' days are named');
      ok(text.includes('⭐ It works!') && text.includes('Ran your code') && text.includes('old_level.py'), tag + ' the timeline says what happened');
      ok(!(await sideways()), tag + ' no sideways scrolling');
      await shot('1-timeline');

      await page.click('#list .item >> nth=0'); await page.waitForSelector('#right h2');
      ok((await page.innerText('#right')).includes('− deleted'), tag + ' a moment lists its files with their state');
      await shot('2-moment');
      await page.click('#right .item:has-text("main.py")'); await page.waitForSelector('.diff .ln.add');
      ok(await page.locator('.ln.del').count() > 10 && await page.locator('.ln.add').count() === 1, tag + ' diff has removed and added lines');
      ok((await page.locator('.ln.del s').first().textContent()) === '−', tag + ' removed lines carry a sign, not only colour');
      ok(!(await sideways()), tag + ' the diff fits');
      await shot('3-diff');
      await page.click('[data-mode=now]'); await page.waitForTimeout(400);
      ok((await page.innerText('#right')).includes('same as the file now'), tag + ' compare with now');

      await back();
      await page.click('#list .item:has-text("It works!")');
      await page.waitForSelector('#right h2:has-text("It works!")');
      const all = page.locator('#right button.p');
      await all.click(); ok(read('main.py') === 'print("oops")\n' && /Press again/.test(await all.innerText()), tag + ' one press changes nothing');
      await all.click(); await page.waitForSelector('#undo:visible');
      ok(read('main.py').includes('SPEED = 7') && read('old_level.py') === 'LEVEL = 1\n' && read('long.txt') === null, tag + ' everything is brought back');
      ok(/took away 2 newer files/.test(await page.innerText('#undo')), tag + ' it says how many were taken away: ' + await page.innerText('#undo'));
      await shot('4-brought-back');
      await page.click('#undobtn'); await page.waitForTimeout(600);
      ok(read('main.py') === 'print("oops")\n' && read('old_level.py') === null && read('long.txt') !== null, tag + ' Undo puts it all back');

      await page.click('#t-files'); await page.waitForSelector('#list input');
      ok(/old_level\.py[\s\S]*deleted|deleted[\s\S]*old_level\.py/i.test(await page.innerText('#list')), tag + ' deleted files are listed');
      ok((await page.innerText('#list')).includes('<img src=x onerror=window.__pwned=1>.txt'), tag + ' an HTML file name is shown as text');
      await shot('5-files');
      await page.click('#list .item:has-text("onerror")'); await page.waitForSelector('#right h2'); await page.click('#right .item >> nth=0'); await page.waitForSelector('.diff');
      ok(!(await page.evaluate(() => window.__pwned || document.querySelector('img'))), tag + ' and nothing in it runs');
      await back();
      await page.fill('#list input', 'old_lev'); ok(await page.locator('#list .item').count() === 1, tag + ' finding a file');
      await page.click('#list .item'); await page.waitForSelector('#right .item');
      await page.click('#right .item >> nth=0'); await page.waitForSelector('.diff');
      const bring = page.locator('#right .acts button'); await bring.click(); await bring.click(); await page.waitForSelector('#undo:visible');
      ok(read('old_level.py') === 'LEVEL = 1\n', tag + ' a deleted file comes back');
      await page.click('#undobtn'); await page.waitForTimeout(500);
      ok(read('old_level.py') === null, tag + ' and Undo removes it again');

      await page.click('#t-files'); await page.waitForSelector('#list input'); await page.fill('#list input', 'sprite');
      await page.click('#list .item'); await page.click('#right .item >> nth=0'); await page.waitForSelector('#right .card');
      ok(/not a text file/.test(await page.innerText('#right .card')), tag + ' a binary file says so');
      await back(); await page.fill('#list input', 'long'); await page.click('#list .item'); await page.click('#right .item >> nth=0'); await page.waitForSelector('.diff .ln.add');
      const first = await page.locator('.diff .ln').count();
      await page.evaluate(async () => { const r = document.getElementById('right'); for (let i = 0; i < 40; i++) { r.scrollTop = r.scrollHeight; await new Promise(f => setTimeout(f, 30)); } });
      const later = await page.locator('.diff .ln').count();
      ok(first < 700 && later === 2501, `${tag} a long diff is drawn in pieces (${first} then ${later})`);

      await page.click('#moment'); await page.fill('#name', 'Before the boss fight'); await page.press('#name', 'Enter'); await page.waitForSelector('text=⭐ Before the boss fight');
      ok(true, tag + ' a named moment is saved');
      await page.click('#clean'); const older = page.locator('button:has-text("All unnamed")');
      await older.scrollIntoViewIfNeeded(); await shot('6-cleanup');
      await older.click(); await page.locator('button:has-text("Press again to delete")').click(); await page.waitForTimeout(700);
      ok(await page.locator('#list .item').count() === 2, tag + ' clean-up keeps the named moments');
      const small = await page.evaluate(() => [...document.querySelectorAll('button, input')].filter(e => e.offsetParent && (e.offsetHeight < 40 || e.offsetWidth < 40)).map(e => e.textContent || e.id));
      ok(!small.length, tag + ' touch targets are 40px or more ' + small);

      store['history.open'] = JSON.stringify('main.py'); await load(); await page.waitForSelector('#right h2:has-text("main.py")');
      await page.waitForTimeout(700);
      ok(!('history.open' in store), tag + ' history.open shows that file and is cleared');
      await shot('7-open-file');
      ok(!errs.length, tag + ' no errors ' + errs);
      await context.close(); fs.rmSync(ws, { recursive: true, force: true });
    }
  }
  const page = await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage(), ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pycmd-history-ui-'));
  await page.addInitScript(() => { window.PyToolNative = { agent: (name, json) => name === 'history' && JSON.parse(json).op === 'list' ? '{"ok":true,"items":[],"total":0,"more":false}' : '{"ok":true,"data":{},"checkpoints":0}' }; });
  await page.goto(URL); await page.waitForSelector('#list .empty');
  ok(/Nothing to go back to yet/.test(await page.innerText('#list')), 'a friendly empty state');
  if (SHOTS) await page.screenshot({ path: SHOTS + '/empty.png' });
  fs.rmSync(ws, { recursive: true, force: true });
  await browser.close(); process.exit(fails ? 1 : 0);
})();
