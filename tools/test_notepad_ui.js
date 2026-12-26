/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_notepad_ui.js
   The calculator's Notepad tab: a page of sums with a result beside each line. */
const { chromium } = require('playwright');
const BASE = (process.env.BASE || 'http://localhost:8765') + '/web/tools/';
const STUB = () => {   // the app's copy of the store, as in test_tool_pages.js
  const store = JSON.parse(localStorage.getItem('__store') || '{}');
  window.PyTool = { save: () => Promise.resolve({ ok: true, path: 'x' }), agent: (call, body) => {
    if (call === 'store_put') { Object.keys(body.items).forEach(k => { if (body.items[k] === null) delete store[k]; else store[k] = body.items[k]; }); localStorage.setItem('__store', JSON.stringify(store)); }
    return Promise.resolve({ ok: true, data: store }); } };
};
let fails = 0; const ok = (c, m, d) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c || d === undefined ? '' : '  ' + JSON.stringify(d))); if (!c) fails++; };
(async () => {
  const b = await chromium.launch(), errs = [];
  const open = async opts => { const ctx = await b.newContext(opts); await ctx.addInitScript(STUB); const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); await p.goto(BASE + 'calc.html'); await p.waitForTimeout(400); await p.click('[data-v=pad]', { timeout: 6000 }); return p; };
  const p = await open({ viewport: { width: 1200, height: 850 } });
  const results = () => p.$$eval('#mir .ln', l => l.map(d => (d.querySelector('.res') || {}).textContent || ''));
  const run = async lines => { await p.fill('#ntext', lines.join('\n')); return results(); };
  ok((await results()).filter(Boolean).length >= 8 && !(await p.$('.res.err')), 'the first example works and has no mistakes', await results());

  const cases = [['rent = 450', '450'], ['food = 120 + 80', '200'], ['total', '650'], ['rent * 12', '5400'], ['', ''], ['200 + 10%', '220'], ['15% of 80', '12'], ['80 - 25%', '60'], ['prev', '60'], ['average', '88'], ['# heading', ''], ['sum', '0'],
    ['€450 * 2', '€900'], ['$3 + $1.5', '$4.50'], ['450€ + 1', '451 €'], ['pay = £1,200', '£1200'], ['pay / 4', '£300'], ['pay / pay', '1'], ['pay - 10%', '£1080'], ['15% of pay', '£180'], ['12,50 * 2', '25'],
    ['vat = 20%', '20%'], ['200 + vat', '240'], ['10% + 5%', '15%'], ['(200 + 10%) * 2', '440'], ['10 % 3', '1'], ['7 * 3 // a note', '21'], ['výdavky = 5', '5'], ['Výdavky * 2', '10'], ['sqrt(16) + 2pi*0', '4'], ['2 + 2 =', '4']];
  const got = await run(cases.map(c => c[0]));
  cases.forEach((c, i) => { if (c[0]) ok(got[i] === c[1], c[0] + '  →  ' + c[1], got[i]); });

  const words = ['Buy milk on Monday', '// only a note', 'Room 12', 'Monday - Friday', '- 2 eggs', '2026-12-26', 'constructor'];
  const none = await run(words); ok(none.every(r => !r), 'plain text has no result and no complaint', none);

  let r = await run(['later * 2', 'later = 4', 'a = b + 1', 'b = a + 1', 'nothing * 2', 'x = 2 +', 'x * 2', 'monthly rent = 450', 'ok = 1', 'constructor = 2', 'constructor + ok']);
  ok(/further down/.test(r[0]) && r[1] === '4', 'used before it is set says so on that line only', r);
  ok(/circle/.test(r[2]) && /mistake|circle/.test(r[3]), 'a cycle says so', r);
  ok(/“nothing” is not set/.test(r[4]) && /not finished/.test(r[5]) && /mistake/.test(r[6]) && /one word/.test(r[7]), 'mistakes are said in words', r);
  ok(r[10] === '3', 'any word can be a name', r);
  r = await run(['n = 1', 'n * 10', 'm = n + 1']); await p.fill('#ntext', 'n = 7\nn * 10\nm = n + 1'); r = await results(); ok(r.join() === '7,70,8', 'a changed line updates the lines that use it', r);
  r = await run(['<img src=x onerror="window.__p=1">', '<b> = 1']); ok(await p.evaluate(() => window.__p) === undefined && await p.locator('#mir img, #mir b').count() === 0, 'text is never markup');

  await p.fill('#ntext', '6 * 7'); await p.evaluate(() => { window.__c = []; PT.copy = t => window.__c.push(t); }); await p.click('#mir .res'); ok((await p.evaluate(() => __c))[0] === '42', 'tap a result to copy it');
  await p.click('#nnew'); await p.fill('#ntext', 'second = 2'); await p.click('#nren'); await p.fill('#nname', 'Shopping'); await p.press('#nname', 'Enter');
  ok((await p.$$eval('#npick option', o => o.map(x => x.textContent))).join() === 'Notepad 1,Shopping', 'add and rename');
  await p.reload(); await p.waitForTimeout(400); await p.click('[data-v=pad]'); ok(await p.inputValue('#ntext') === 'second = 2', 'kept as typed, and reopened on the same notepad', await p.inputValue('#ntext'));
  await p.selectOption('#npick', { label: 'Notepad 1' }); ok(await p.inputValue('#ntext') === '6 * 7', 'switching notepads');
  await p.click('#ndel'); ok(await p.locator('#npick option').count() === 2, 'one press deletes nothing'); await p.click('#ndel'); ok(await p.locator('#npick option').count() === 1 && await p.inputValue('#ntext') === 'second = 2', 'two presses do');
  await p.evaluate(() => { PT.save = (n, d) => { window.__s = [n, d]; }; }); await p.click('#nexp'); const s = await p.evaluate(() => __s); ok(s[0] === 'Shopping.txt' && /second = 2\s+= 2/.test(s[1]), 'export as text', s);
  await p.click('[data-v=sci]'); await p.fill('#expr', '200+10%'); await p.press('#expr', 'Enter'); ok(await p.innerText('#out') === '200.1', 'the calculator itself is unchanged', await p.innerText('#out'));
  await p.fill('#expr', 'total'); await p.press('#expr', 'Enter'); ok(/I do not know/.test(await p.innerText('#out')), 'and knows no variables');
  await p.context().close();

  for (const scheme of ['dark', 'light']) {
    const m = await open({ viewport: { width: 390, height: 844 }, colorScheme: scheme });
    await m.evaluate(s => { if (s === 'light') { const r = document.documentElement.style; [['--bg', '#f7f9f7'], ['--fg', '#16201a'], ['--surface', '#fff'], ['--surface-high', '#e9efea'], ['--outline', '#cdd8d0'], ['--muted', '#5c6b61'], ['--accent', '#1f8a52'], ['--on-accent', '#fff']].forEach(x => r.setProperty(x[0], x[1])); } }, scheme);
    const long = 'a_rather_long_name = 1000 + 2000 + 3000 + 4000 // with a long note that wraps onto more lines';
    await m.fill('#ntext', (await m.inputValue('#ntext')) + '\n' + long + '\nbelow * 2\nbelow = 1\n5 * 5');
    const geo = await m.evaluate(() => { const t = document.getElementById('ntext'), mir = document.getElementById('mir'), rows = [...mir.children], res = [...mir.querySelectorAll('.res')];
      return { fit: t.scrollHeight <= t.clientHeight + 1, wide: document.documentElement.scrollWidth, wrapped: rows.some(d => d.offsetHeight > 60), tap: Math.min(...res.map(x => x.offsetHeight)), sameW: t.clientWidth === mir.clientWidth }; });
    ok(geo.fit && geo.sameW && geo.wrapped && geo.wide <= 390 && geo.tap >= 40, 'phone ' + scheme + ': lines and results stay together when they wrap', geo);
    if (process.env.SHOTS) await m.screenshot({ path: process.env.SHOTS + '/notepad-phone-' + scheme + '.png', fullPage: true });
    await m.context().close();
  }
  if (process.env.SHOTS) { const w = await open({ viewport: { width: 1280, height: 800 } }); await w.screenshot({ path: process.env.SHOTS + '/notepad-pc.png' }); }
  ok(!errs.length, 'no page errors', errs);
  await b.close(); console.log(fails ? fails + ' FAILED' : 'All passed'); process.exit(fails ? 1 : 0);
})();
