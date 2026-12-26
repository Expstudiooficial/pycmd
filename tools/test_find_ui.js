/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_find_ui.js
   The Find Everything page on a phone (sync bridge) and a PC (promise bridge), backed by the real pycmd_find
   on a temporary workspace. SHOTS=<folder> saves pictures. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const BASE = (process.env.URL || 'http://localhost:8765').replace(/\/+$/, ''), SHOTS = process.env.SHOTS;
const URL = /\.html$/.test(BASE) ? BASE : BASE + '/web/tools/find.html';
const PY = path.join(__dirname, '..', 'app', 'src', 'main', 'python');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const python = (code, ws, input) => execFileSync('python3', ['-c', `import sys, json\nsys.path.insert(0, ${JSON.stringify(PY)})\nimport pycmd_find as F\nws = sys.argv[1]\n${code}`, ws], { input: input || '', encoding: 'utf8' });

const SEED = `
import os
def put(rel, text):
    p = os.path.join(ws, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w', encoding='utf-8', newline='').write(text)
store = {
 'journal': [{'id': 'j1', 'date': '2026-12-01', 'title': 'Rocket day 🚀', 'body': 'We built a žlutý rocket in the garden and it flew over the neighbour\\'s very tall fence, which nobody expected at all.'}],
 'office.docs': [{'id': 'd1', 'type': 'quill', 'name': 'Rocket report', 'mod': 1766000000000}],
 'office.d.d1': {'html': '<p>How the rocket engine works</p>'},
 't.list': [{'id': '1', 'name': 'Rocket fuel cools', 'total': 600000}],
 'calc.hist': ['9*9 = 81'],
 'agent.chats': [{'id': 'c1', 'title': 'Rocket names', 'at': 1766000000000, 'items': [{'role': 'user', 'content': 'give me ten names for a toy rocket'}]}],
}
put('.pycmd/tools-store.json', json.dumps({k: json.dumps(v) for k, v in store.items()}))
put('.pycmd/boards.json', json.dumps({'boards': {'b1': {'name': 'Garden plans', 'saved': 1766000000, 'cards': [{'id': 'k1', 'type': 'note', 'text': 'Paint the rocket red\\nand add fins'}]}}}))
put('creator/Rocket Run.pcgame', json.dumps({'format': 'pycmd-studio', 'globals': {'fuel': 3}, 'scenes': [{'name': 'Launch pad', 'objects': [{'name': 'rocket'}]}]}))
put('games/rocket.py', 'speed = 4\\n\\ndef launch_rocket():\\n    print("lift off")  # ' + 'a long line that must wrap on a phone ' * 3 + '\\n')
put('<img src=x onerror=window.__pwned=1>.txt', '<img src=x onerror=window.__pwned=1> rocket\\n')
for i in range(40): put('many/note%02d.txt' % i, 'pebble number %d' % i)
`;
const LIGHT = ':root{--bg:#f7faf7;--fg:#17211b;--surface:#ffffff;--surface-high:#edf3ee;--outline:#d3ded6;--muted:#5d6e63;--accent:#1f8a4c;--on-accent:#ffffff;--danger:#c4302b}';

(async () => {
  const browser = await chromium.launch();
  for (const kind of ['phone', 'pc']) {
    for (const light of [false, true]) {
      const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pycmd-find-ui-'));
      python(SEED, ws);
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
        route.fulfill({ body: python('r = json.load(sys.stdin)\nprint(json.dumps(F.api(r["op"], r["body"], ws)))', ws, JSON.stringify(body)) });
      });
      await page.addInitScript(phone => {
        if (phone) window.PyToolNative = { agent: (name, json) => { const x = new XMLHttpRequest(); x.open('POST', '/__agent', false); x.send(JSON.stringify({ name, body: JSON.parse(json) })); return x.responseText; } };
        else window.PyTool = { agent: (name, body) => fetch('/__agent', { method: 'POST', body: JSON.stringify({ name, body }) }).then(r => r.json()) };
      }, phone);
      const load = async () => { await page.goto(URL); if (light) await page.addStyleTag({ content: LIGHT }); };
      const shot = async name => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${SHOTS}/${tag}-${name}.png` }); } };
      const sideways = () => page.evaluate(() => [...document.querySelectorAll('main, body, header')].some(e => e.scrollWidth > e.clientWidth + 1));
      const small = () => page.evaluate(() => [...document.querySelectorAll('button, input')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 39.5).length);

      await load(); await page.waitForSelector('.empty');
      ok((await page.innerText('#out')).includes('Find anything of yours'), tag + ' friendly start');
      await shot('1-start');
      await page.fill('#q', 'rocket'); await page.waitForSelector('.item');
      const heads = (await page.locator('#out h3').allInnerTexts()).join('|').toLowerCase();
      ok(['files', 'notes', 'journal', 'office', 'creator', 'ai chats', 'timers'].every(h => heads.includes(h)), tag + ' grouped: ' + heads);
      ok(await page.locator('.item mark').count() > 6, tag + ' words are marked');
      ok(/All\s*\d/.test(await page.innerText('#chips')), tag + ' chips have counts');
      ok(!(await sideways()), tag + ' no sideways scrolling');
      ok((await small()) === 0, tag + ' touch targets');
      ok(await page.evaluate(() => !window.__pwned && !document.querySelector('#out img')), tag + ' names are only text');
      await shot('2-results');
      await page.click('#chips [data-kind=journal]');
      ok(await page.locator('.item').count() === 1, tag + ' a chip filters');
      await page.fill('#q', 'zluty'); await page.waitForTimeout(600);
      ok((await page.locator('.item mark').allInnerTexts()).includes('žlutý'), tag + ' accents marked');
      await shot('3-journal');
      await page.click('.item >> nth=0'); await page.waitForTimeout(300);
      ok(JSON.stringify(opened.pop()) === '{"to":"journal","id":"j1"}', tag + ' click opens');
      openReply = { ok: false, error: 'That entry is gone.' };
      await page.click('.item >> nth=0'); await page.waitForSelector('.toast:visible');
      ok((await page.innerText('.toast')) === 'That entry is gone.', tag + ' a failed open is said');
      openReply = { ok: true };

      await page.click('#chips [data-kind=""]').catch(() => {});
      await page.fill('#q', 'launch_rocket'); await page.waitForTimeout(600);
      if (!phone) {
        await page.press('#q', 'Enter'); await page.waitForTimeout(300);
        ok(JSON.stringify(opened.pop()) === '{"to":"file","path":"games/rocket.py","line":3}', tag + ' Enter opens the first');
        await page.fill('#q', 'rocket'); await page.waitForTimeout(600);
        await page.press('#q', 'ArrowDown'); await page.press('#q', 'ArrowDown'); await page.press('#q', 'ArrowUp'); await page.press('#q', 'ArrowDown');
        ok(await page.locator('.item').nth(1).evaluate(e => e.classList.contains('sel')), tag + ' arrows move');
        const want = await page.locator('.item b').nth(1).innerText();
        opened.length = 0;
        await shot('4-arrows');
        await page.press('#q', 'Enter'); await page.waitForTimeout(300);
        ok(opened.length === 1 && want, tag + ' Enter opens the picked one');
      }
      await page.fill('#q', 'pebble'); await page.waitForSelector('.more');
      ok(await page.locator('.item').count() === 30, tag + ' 30 at first');
      await page.click('.more'); await page.waitForTimeout(600);
      ok(await page.locator('.item').count() === 40, tag + ' show more');
      await page.fill('#q', 'qqqqzz'); await page.waitForTimeout(600);
      ok((await page.innerText('#out')).includes('Nothing found') && await page.locator('#chips').isHidden(), tag + ' nothing found');
      await shot('5-nothing');

      /* a slow answer to an older search must not replace the newer one */
      if (!phone) {
        await page.evaluate(() => { const real = window.PyTool.agent; window.PyTool.agent = (n, b) => real(n, b).then(r => b.body && b.body.q === 'rocket' ? new Promise(done => setTimeout(() => done(r), 1500)) : r); });
        await page.fill('#q', 'rocket'); await page.waitForTimeout(350); await page.fill('#q', 'pebble'); await page.waitForTimeout(2000);
        ok((await page.locator('.item b').first().innerText()).startsWith('note'), tag + ' stale answers are dropped');
      }
      await page.click('#clear'); await page.waitForSelector('.recent');
      const n = await page.locator('.recent').count();
      ok(n >= 1 && n <= 8, tag + ' recent searches ' + n);
      await shot('6-recent');
      await page.locator('.recent button:last-child').first().click();
      ok(await page.locator('.recent').count() === n - 1, tag + ' a recent search can be removed');

      store['find.q'] = JSON.stringify('boil rocket fuel');
      await load(); await page.waitForTimeout(900);
      ok(await page.inputValue('#q') === 'boil rocket fuel', tag + ' find.q is searched');
      ok(!('find.q' in store), tag + ' and cleared');
      ok(!errs.length, tag + ' no page errors ' + errs.join(' / '));
      await context.close();
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
  await browser.close();
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
