/* Run: cd app/src/main/assets && python3 -m http.server 8792 & ; NODE_PATH=$(npm root -g) node tools/test_tests_ui.js
   The Test my program page on a phone (sync bridge) and a PC (promise bridge), backed by the real pycmd_tests
   in one long-running Python (runs go on in the background there, as in the app). SHOTS=<folder> saves pictures. */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const BASE = (process.env.URL || 'http://localhost:8792').replace(/\/+$/, ''), SHOTS = process.env.SHOTS;
const URL = /\.html$/.test(BASE) ? BASE : BASE + '/web/tools/tests.html';
const PY = path.join(__dirname, '..', 'app', 'src', 'main', 'python');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

/* The engine behind a little web server of its own: the phone's bridge has to block, so it is asked by XHR. */
const SERVER = `
import sys, json, http.server
sys.path.insert(0, ${JSON.stringify(PY)})
import pycmd_tests as T
T.TIME_LIMIT = 2.0
WS = sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        r = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        data = json.dumps(T.api(r["op"], r["body"], WS)).encode()
        self.send_response(200); self.send_header("Content-Length", str(len(data))); self.end_headers(); self.wfile.write(data)
    def log_message(self, *a): pass
s = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
sys.__stdout__.write(str(s.server_address[1]) + "\\n"); sys.__stdout__.flush()
s.serve_forever()
`;
const engine = ws => new Promise(done => {
  const p = spawn('python3', ['-c', SERVER, ws], { stdio: ['ignore', 'pipe', 'inherit'] });
  p.stdout.once('data', d => done({ port: +String(d).trim(), stop: () => p.kill() }));
});

const EVIL = '<img src=x onerror=window.__pwned=1>';
const ADD = 'a = int(input("First number? "))\nb = int(input("Second number? "))\nif a > 100:\n    print(a / 0)\nprint("The sum is")\nprint(a + b)\n';
const EXAMPLES = [
  { name: 'two small numbers', input: ['5', '3'], output: ['The sum is', '8'] },
  { input: ['10', '-4'], output: ['the sum is', '6'] },
  { name: EVIL, input: ['200', '1'], output: ['201'] },
  { name: 'only one number', input: ['1'], output: ['1'] },
  { input: ['2', '2'], output: ['The sum is', '4.0'] },
];
const LIGHT = ':root{--bg:#f7faf7;--fg:#17211b;--surface:#ffffff;--surface-high:#edf3ee;--outline:#d3ded6;--muted:#5d6e63;--accent:#1f8a4c;--on-accent:#ffffff;--danger:#c4302b}';

(async () => {
  const browser = await chromium.launch();
  for (const kind of ['phone', 'pc']) {
    for (const light of [false, true]) {
      const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'pycmd-tests-ui-'));
      fs.writeFileSync(path.join(ws, 'sum.py'), ADD);
      fs.writeFileSync(path.join(ws, 'sum.tests.json'), JSON.stringify({ examples: EXAMPLES }));
      fs.writeFileSync(path.join(ws, 'funcs.py'), 'def add(a, b):\n    return a + b\n\ndef greet(name):\n    print("hello", name)\n');
      fs.writeFileSync(path.join(ws, 'loop.py'), 'while True:\n    pass\n');
      fs.writeFileSync(path.join(ws, 'broken.py'), 'print(1)\n');
      fs.writeFileSync(path.join(ws, 'broken.tests.json'), '{ oops ' + EVIL);
      const server = await engine(ws);
      const store = {}, opened = [], tag = kind + (light ? '-light' : '-dark'), phone = kind === 'phone';
      let openReply = { ok: true };
      const context = await browser.newContext(phone ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: 1280, height: 800 } });
      const page = await context.newPage(), errs = [];
      page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
      await page.route('**/favicon.ico', r => r.fulfill({ status: 204 }));
      await page.route('**/__agent', async route => {
        const { name, body } = route.request().postDataJSON();
        if (name === 'store_get') return route.fulfill({ json: { ok: true, data: store } });
        if (name === 'store_put') { for (const k in body.items) if (body.items[k] == null) delete store[k]; else store[k] = body.items[k]; return route.fulfill({ json: { ok: true } }); }
        if (name === 'open') { opened.push(body); return route.fulfill({ json: openReply }); }
        const r = await fetch('http://127.0.0.1:' + server.port, { method: 'POST', body: JSON.stringify(body) });
        route.fulfill({ body: await r.text() });
      });
      await page.addInitScript(phone => {
        if (phone) window.PyToolNative = { agent: (name, json) => { const x = new XMLHttpRequest(); x.open('POST', '/__agent', false); x.send(JSON.stringify({ name, body: JSON.parse(json) })); return x.responseText; } };
        else window.PyTool = { agent: (name, body) => fetch('/__agent', { method: 'POST', body: JSON.stringify({ name, body }) }).then(r => r.json()) };
      }, phone);
      const load = async () => { await page.goto(URL); if (light) await page.addStyleTag({ content: LIGHT }); };
      const shot = async (name, full) => { if (SHOTS) { await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/${tag}-${name}.png`, fullPage: !!full }); } };
      const sideways = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1 || [...document.querySelectorAll('.card')].some(e => e.scrollWidth > e.clientWidth + 1));
      const small = () => page.evaluate(() => [...document.querySelectorAll('button, select, summary, input[type=text]')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 39.5).map(e => e.outerHTML.slice(0, 80)));
      const idle = () => page.waitForFunction(() => document.getElementById('busy').hidden, null, { timeout: 20000 });
      const kept = name => JSON.parse(fs.readFileSync(path.join(ws, name), 'utf8')).examples;
      const pick = async file => { await page.selectOption('#file', file); await page.waitForFunction(f => document.getElementById('where').textContent.includes(f.replace('.py', '.tests.json')) || document.getElementById('out').textContent.includes('broken'), file); };

      /* empty state, first example with "run it and show what it prints" */
      await load(); await page.waitForFunction(() => document.querySelectorAll('#file option').length === 4);
      await pick('funcs.py'); await page.waitForSelector('.empty >> text=Add my first example');
      ok(!(await sideways()), tag + ' empty: no sideways scrolling');
      await shot('1-empty', true);

      await pick('sum.py'); await page.waitForSelector('.ex');
      ok(await page.locator('.ex').count() === 5, tag + ' five examples');
      await shot('2-not-run', true);
      await page.click('#all'); await idle(); await page.waitForSelector('.ex.bad-one');
      const badges = await page.locator('.ex .badge').allInnerTexts();
      ok(badges.join('|') === '✓ Passes|✗ Different|✗ Crashed|✗ Wants more input|✗ Different', tag + ' results ' + badges.join('|'));
      ok((await page.innerText('#sum')) === '1 of 5 examples pass', tag + ' summary');
      ok(await page.locator('.diff').count() === 1, tag + ' only the first failure is opened');
      const second = page.locator('.ex').nth(1);
      ok((await second.locator('.why').innerText()) === 'Only capital letters are different.', tag + ' says why');
      ok((await second.locator('.differs').count()) === 2 && (await second.locator('.note').first().innerText()).includes('line 1'), tag + ' marks the line');
      ok(await page.evaluate(() => !window.__pwned && !document.querySelector('.wrap img')), tag + ' names are only text');
      ok(!(await sideways()), tag + ' no sideways scrolling');
      ok((await small()).length === 0, tag + ' touch targets ' + await small());
      await shot('3-results', true);
      if (SHOTS) { await second.screenshot({ path: `${SHOTS}/${tag}-3b-difference.png` }); }

      await page.locator('.ex').nth(2).locator('.more').click();
      const third = page.locator('.ex').nth(2);
      ok((await third.locator('pre').innerText()).includes('ZeroDivisionError'), tag + ' the traceback');
      await shot('4-crash', true);
      openReply = { ok: false, error: 'PyCmd cannot open that.' };
      await third.locator('.explain').click(); await page.waitForSelector('.toast:visible');
      const given = JSON.parse(store['explain.open'] || 'null');
      ok(given && given.path === 'sum.py' && given.text.includes('ZeroDivisionError'), tag + ' Explain gets the error');
      ok((await page.innerText('.toast')).includes('Explain'), tag + ' and says where to find it');
      ok(JSON.stringify(opened.pop()) === '{"to":"explain"}', tag + ' asks to open Explain');
      openReply = { ok: true };
      await third.locator('.openline').click(); await page.waitForTimeout(200);
      ok(JSON.stringify(opened.pop()) === '{"to":"file","path":"sum.py","line":4}', tag + ' open at the line');

      /* edit, delete and undo */
      await page.locator('.ex').nth(1).locator('.edit').click();
      await page.fill('#f-output', 'The sum is\n6');
      await shot('5-edit');
      await page.click('.form .save'); await page.waitForFunction(() => !document.querySelector('.form'));
      await page.waitForTimeout(300);
      ok(kept('sum.tests.json')[1].output.join('|') === 'The sum is|6', tag + ' edited and saved');
      ok((await page.locator('.ex').nth(0).locator('.badge').innerText()) === '✓ Passes', tag + ' the others keep their result');
      await page.locator('.ex').nth(1).locator('.run1').click(); await idle(); await page.waitForTimeout(200);
      ok((await page.locator('.ex').nth(1).locator('.badge').innerText()) === '✓ Passes', tag + ' one example runs');
      await page.locator('.ex').nth(3).locator('.del').click(); await page.waitForSelector('.undo');
      ok(kept('sum.tests.json').length === 4, tag + ' deleted');
      await page.click('.undo button'); await page.waitForFunction(() => document.querySelectorAll('.ex').length === 5);
      ok(kept('sum.tests.json')[3].name === 'only one number', tag + ' undo puts it back');

      /* prompts as on a console */
      await page.click('#prompts'); await page.waitForTimeout(300);
      await page.locator('.ex').nth(0).locator('.run1').click(); await idle(); await page.waitForTimeout(200);
      ok((await page.locator('.ex').nth(0).innerText()).includes('First number? 5'), tag + ' with the prompts');
      await page.click('#prompts'); await page.waitForTimeout(300);
      ok(JSON.parse(fs.readFileSync(path.join(ws, 'sum.tests.json'), 'utf8')).ignore_prompts === true, tag + ' the setting is kept');

      /* a changed file is not overwritten */
      fs.writeFileSync(path.join(ws, 'sum.tests.json'), JSON.stringify({ examples: [EXAMPLES[0]] }));
      await page.locator('.ex').nth(4).locator('.del').click(); await page.waitForFunction(() => document.querySelectorAll('.ex').length === 1);
      ok(kept('sum.tests.json').length === 1, tag + ' a file changed elsewhere is read again, not overwritten');

      /* a function, learnt */
      await pick('funcs.py'); await page.click('.first'); await page.click('.form .seg button:has-text("Call a function")');
      ok((await page.getAttribute('#f-call', 'placeholder')) === 'add(2, 3)', tag + ' a call to start from');
      await page.fill('#f-call', 'add(2, 3)'); await page.click('.form .learn:visible'); await idle();
      await page.waitForSelector('#told .why');
      ok(await page.inputValue('#f-gives') === '5', tag + ' learns the result');
      ok((await small()).length === 0, tag + ' touch targets in the form ' + await small());
      ok(!(await sideways()), tag + ' form: no sideways scrolling');
      await shot('6-function-form', true);
      await page.click('.form .save'); await page.waitForSelector('.ex');
      await page.click('#add'); await page.click('.form .seg button:has-text("Call a function")');
      await page.fill('#f-call', 'greet("Bo")'); await page.fill('#f-gives', "'hello Bo'"); await page.click('.form .save'); await page.waitForFunction(() => document.querySelectorAll('.ex').length === 2);
      await page.click('#all'); await idle(); await page.waitForSelector('.ex.bad-one');
      ok((await page.locator('.ex').nth(1).locator('.why').innerText()).includes('return'), tag + ' print instead of return is explained');
      await shot('7-function-results', true);

      /* learning a program's output: more input wanted, then enough */
      await pick('sum.py'); await page.click('#add');
      await page.fill('#f-input', '7'); await page.click('.form .learn:visible'); await idle(); await page.waitForSelector('#told .why');
      ok((await page.innerText('#told')).includes('Second number?'), tag + ' says what it asked');
      await page.fill('#f-input', '7\n8'); await page.click('.form .learn:visible'); await idle(); await page.waitForTimeout(300);
      ok(await page.inputValue('#f-output') === 'The sum is\n15', tag + ' fills in what it printed');
      await shot('8-learn');
      await page.click('.form .cancel');

      /* a loop that never ends, and Stop */
      await pick('loop.py'); await page.click('.first'); await page.click('.form .learn:visible');
      await page.waitForSelector('#busy:visible'); await shot('9-running');
      await page.click('#stop'); await idle(); await page.waitForTimeout(200);
      ok((await page.innerText('#told')).includes('Stopped'), tag + ' Stop ends it');
      await page.click('.form .learn:visible'); await idle(); await page.waitForSelector('#told .why');
      ok((await page.innerText('#told')).includes('longer than 2'), tag + ' an endless loop is said');
      await page.click('.form .cancel');

      /* damaged file */
      await pick('broken.py'); await page.waitForSelector('.empty >> text=The examples file is broken');
      ok(await page.locator('#add').isHidden() && await page.locator('#all').isHidden(), tag + ' nothing can be saved over it');
      ok(fs.readFileSync(path.join(ws, 'broken.tests.json'), 'utf8') === '{ oops ' + EVIL, tag + ' left as it was');
      await shot('10-broken');

      store['tests.open'] = JSON.stringify('funcs.py');
      await load(); await page.waitForSelector('.ex'); await page.waitForTimeout(300);
      ok(await page.inputValue('#file') === 'funcs.py' && !('tests.open' in store), tag + ' tests.open is used and cleared');
      ok(await page.evaluate(() => !window.__pwned), tag + ' nothing ran in the page');
      ok(!errs.length, tag + ' no page errors ' + errs.join(' / '));
      await context.close();
      server.stop();
      fs.rmSync(ws, { recursive: true, force: true });
    }
  }
  await browser.close();
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
