/* Run: cd app/src/main/assets && python3 -m http.server 8791 & ; NODE_PATH=$(npm root -g) node tools/test_steps_ui.js
   The Step Through page at a phone's and a PC's size, backed by the real pycmd_steps. SHOTS=<folder> for pictures. */
const { chromium } = require('playwright');
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const URL = process.env.URL || 'http://localhost:8791/web/tools/steps.html', SHOTS = process.env.SHOTS;
const PY = process.env.PYTHON || 'python3', SRC = path.join(__dirname, '..', 'app', 'src', 'main', 'python');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

const WS = fs.mkdtempSync(path.join(os.tmpdir(), 'pycmd-steps-ui-'));
fs.writeFileSync(path.join(WS, 'hello.py'), 'name = input("Who are you? ")\nprint("Hello", name)\n');
const engine = json => execFileSync(PY, ['-c', 'import sys,json;sys.path.insert(0,sys.argv[1]);import pycmd_steps as S;b=json.load(sys.stdin);print(json.dumps(S.api(b["op"],b["body"],sys.argv[2])))', SRC, WS], { input: json, maxBuffer: 1 << 25 }).toString();

const LIGHT = { bg: '#fbfcfb', fg: '#17201a', surface: '#f0f4f1', 'surface-high': '#e4ebe6', outline: '#c9d5cd', muted: '#5c6b61', accent: '#1a7f4b', 'on-accent': '#ffffff', danger: '#c4302b', warning: '#b07d00', kw: '#8250df', builtin: '#0969da', str: '#1a7f37', num: '#953800', comment: '#6e7781', def: '#9a6700' };

(async () => {
  const browser = await chromium.launch();
  for (const size of [{ n: 'phone', viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, { n: 'pc', viewport: { width: 1280, height: 800 } }]) {
    for (const look of ['dark', 'light']) {
      const tag = size.n + '-' + look, phone = size.n === 'phone';
      const ctx = await browser.newContext(size), page = await ctx.newPage(), errs = [];
      page.on('pageerror', e => errs.push(e.message)); page.on('console', m => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errs.push(m.text()); });
      const store = {};
      await page.exposeFunction('pyEngine', engine);
      // the page's bridge: a promise, as on the PC (the phone's sync one is checked separately below)
      await page.addInitScript(([st, vars]) => {
        window.__store = st;
        window.PyTool = { agent: (name, body) => {
          if (name === 'store_get') return Promise.resolve({ ok: true, data: Object.assign({}, window.__store) });
          if (name === 'store_put') { Object.entries(body.items).forEach(([k, v]) => { if (v == null) delete window.__store[k]; else window.__store[k] = v; }); return Promise.resolve({ ok: true }); }
          return window.pyEngine(JSON.stringify(body)).then(JSON.parse);
        } };
        if (vars) addEventListener('DOMContentLoaded', () => Object.entries(vars).forEach(([k, v]) => document.documentElement.style.setProperty('--' + k, v)));
      }, [store, look === 'light' ? LIGHT : null]);
      await page.goto(URL);
      await page.waitForSelector('#file option[value="hello.py"]', { state: 'attached' });
      const shot = async n => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${tag}-${n}.png` }); };
      const noWide = async what => ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), tag + ': no sideways scroll, ' + what);
      const what = () => page.innerText('#what');
      const recorded = () => page.waitForSelector('#busy', { state: 'hidden' }).then(() => page.waitForSelector('#play:not([hidden])'));
      await noWide('start'); await shot('1-start');

      await page.click('#examples button >> nth=0'); await recorded();
      ok(/^1\/\d+ · Next: line 1/.test(await what()), tag + ': the loop starts at line 1');
      await page.click('#fwd'); await page.click('#fwd');
      ok(await page.locator('.var.new').count() > 0, tag + ': changed values are highlighted');
      await page.click('#last');
      ok(/Finished/.test(await what()) && (await page.innerText('#out')).includes('total 13'), tag + ': the end has all the output');
      await page.click('.ln >> nth=2');
      ok(/Next: line 3/.test(await what()) && /run 1 of 3/.test(await page.innerText('#runs')), tag + ': tapping a line goes to when it runs: ' + await what());
      await page.click('#nexthere'); ok(/run 2 of 3/.test(await page.innerText('#runs')), tag + ': next time here');
      await page.click('#prevhere'); ok(/run 1 of 3/.test(await page.innerText('#runs')), tag + ': previous time here');
      await page.keyboard.press('ArrowRight'); const a = await what(); await page.keyboard.press('ArrowLeft'); ok(a !== await what(), tag + ': arrow keys step');
      await page.keyboard.press('Home'); await page.click('#playbtn'); await page.waitForTimeout(1200); await page.click('#playbtn');
      ok(!/^1\//.test(await what()), tag + ': play moves on');
      await page.locator('#slider').fill('6'); ok(/^7\//.test(await what()), tag + ': the slider moves');
      for (const id of ['#first', '#back', '#playbtn', '#fwd', '#last', '#prevhere', '#new', '#speed']) { const b = await page.locator(id).boundingBox(); if (b.height < 40 || b.width < 40) ok(false, tag + ': small target ' + id); }
      await shot('2-loop'); await noWide('loop');

      await page.click('#new'); await page.click('#examples button >> nth=1'); await recorded();
      for (let i = 0; i < 40 && !(await page.locator('.frame').count() >= 4); i++) await page.click('#fwd');
      ok(await page.locator('.frame').count() >= 4 && /Inside factorial/i.test(await page.innerText('#ltitle')), tag + ': recursion shows the stack');
      await shot('3-recursion');

      await page.click('#new'); await page.click('#examples button >> nth=2'); await recorded();
      ok((await page.innerText('#banner')).includes('ZeroDivisionError'), tag + ': the error banner');
      await page.click('#bjump');
      ok(await page.locator('.ln.boom .n').innerText() === '5' && /ZeroDivisionError/.test(await what()), tag + ': jump to the error');
      await shot('4-bug');

      await page.click('#new');
      await page.fill('#code', 'data = {"a": [1, 2, 3], "<img src=x onerror=window.__pwn=1>": "<script>window.__pwn=1</script>"}\nclass P:\n    def __init__(self):\n        self.name = "Žofia 🐍"\n        self.at = (1, {2})\np = P()\nlong = list(range(100))\ns = """two\nlines <b>"""\n');
      await page.click('#reccode'); await recorded(); await page.click('#last');
      ok(await page.locator('table.map').count() >= 2 && await page.locator('.cell').count() > 10 && /\+70 more/.test(await page.innerText('#side')), tag + ': lists and dicts are boxes');
      ok(!(await page.evaluate(() => window.__pwn)) && !(await page.locator('#side img, #side script, #codebox b').count()), tag + ': markup in values and code stays text');
      await shot('5-values'); await noWide('values');

      await page.click('#new'); await page.selectOption('#file', 'hello.py'); await page.click('#recfile');
      await page.waitForSelector('#ask:not([hidden])');
      ok((await page.innerText('#prompt')).includes('Who are you?'), tag + ': input() asks'); await shot('6-input');
      await page.fill('#answer', 'Ada'); await page.press('#answer', 'Enter'); await page.waitForSelector('#ask', { state: 'hidden' }); await recorded();
      ok((await page.innerText('#out')).includes('Hello Ada'), tag + ': and records again with the answer');

      await page.click('#new'); await page.fill('#code', 'x = (\n'); await page.click('#reccode'); await recorded();
      ok((await page.innerText('#banner')).includes('SyntaxError') && await page.locator('#fwd').isDisabled(), tag + ': a syntax error');

      await page.click('#new'); await page.fill('#code', 'n = 0\nwhile True:\n    n += 1\n'); await page.click('#reccode'); await recorded();
      ok((await page.innerText('#banner')).includes('endless loop'), tag + ': the endless loop note');
      const t = await page.evaluate(() => { const s = document.getElementById('slider'), t0 = performance.now(); for (let i = 0; i < 500; i++) { s.value = i * 10; s.dispatchEvent(new Event('input')); } return (performance.now() - t0) / 500; });
      ok(t < 16, tag + ': 5000 steps move smoothly (' + t.toFixed(1) + ' ms a step)');
      await shot('7-endless');

      await page.evaluate(() => { window.__store['steps.open'] = JSON.stringify('hello.py'); document.dispatchEvent(new Event('visibilitychange')); });
      await page.waitForSelector('#ask:not([hidden])');
      ok(await page.evaluate(() => !('steps.open' in window.__store)), tag + ': steps.open is recorded and cleared');
      ok(!errs.length, tag + ': no errors ' + errs);
      await ctx.close();
    }
  }
  // the phone's bridge: answers at once, with JSON text
  const page = await browser.newPage();
  await page.addInitScript(() => { window.PyToolNative = { agent: (name, json) => {
    if (name !== 'steps') return '{"ok":true,"data":{}}';
    return JSON.stringify(JSON.parse(json).op === 'files' ? { ok: true, files: ['a.py'] } : { ok: false, error: 'no' });
  } }; });
  await page.goto(URL); await page.waitForSelector('#file option[value="a.py"]', { state: 'attached' });
  await page.click('#recfile'); await page.waitForSelector('.toast');
  ok((await page.innerText('.toast')) === 'no', "the phone's bridge works and errors are shown");
  await browser.close(); fs.rmSync(WS, { recursive: true, force: true }); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
