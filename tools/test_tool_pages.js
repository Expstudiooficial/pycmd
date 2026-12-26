/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_tool_pages.js
   Journal, Timers, Calculator and Office: things a real person tripped over. */
const { chromium } = require('playwright');
const BASE = (process.env.BASE || 'http://localhost:8765') + '/web/tools/';
let fails = 0; const ok = (c, m, d) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c || d === undefined ? '' : '  ' + JSON.stringify(d))); if (!c) fails++; };
const STUB = () => {
  const store = JSON.parse(localStorage.getItem('__store') || '{}');
  window.__asked = [];
  window.PyTool = { save: () => Promise.resolve({ ok: true, path: 'x' }), agent: (call, body) => {
    if (call === 'store_get') return Promise.resolve({ ok: true, data: store });
    if (call === 'store_put') { Object.keys(body.items).forEach(k => { if (body.items[k] === null) delete store[k]; else store[k] = body.items[k]; }); localStorage.setItem('__store', JSON.stringify(store)); return Promise.resolve({ ok: true }); }
    window.__asked.push(call); return Promise.resolve({ ok: true }); } };
};
(async () => {
  const b = await chromium.launch(), errs = [];
  const open = async (page, opts, now) => {
    const ctx = await b.newContext(Object.assign({ viewport: { width: 1200, height: 850 } }, opts)); const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(page + ': ' + e.message));
    if (now) await p.clock.install({ time: new Date(now) });
    await ctx.addInitScript(STUB); await p.goto(BASE + page); await p.waitForTimeout(now ? 0 : 400); if (now) await p.clock.runFor(600); return p;
  };

  // Journal
  let p = await open('journal.html', { timezoneId: 'America/Los_Angeles' }, '2026-12-27T04:00:00Z');
  await p.click('#new'); ok(await p.inputValue('#date') === '2026-12-26', 'journal: the evening in Los Angeles is still today', await p.inputValue('#date'));
  ok(/1 day streak/.test(await p.innerText('#stats')), 'journal: and it counts for the streak', await p.innerText('#stats'));
  await p.context().close();
  p = await open('journal.html');
  await p.fill('#body', 'First words'); await p.keyboard.type('!'); ok((await p.inputValue('#body')).startsWith('First words'), 'journal: the first letters of a first entry stay');
  await p.reload(); await p.waitForTimeout(400); ok((await p.inputValue('#body')).includes('First words!'), 'journal: words typed just before closing are kept', await p.inputValue('#body'));
  await p.evaluate(() => { document.getElementById('date').value = '2020-01-01'; document.getElementById('date').onchange(); }); await p.click('#new'); await p.fill('#body', 'Second');
  await p.click('#del'); await p.click('.ent:last-child'); ok(await p.innerText('#del') === 'Delete', 'journal: "Sure?" does not carry over to another entry');
  await p.click('#del'); ok(await p.locator('.ent').count() === 2, 'journal: one press deletes nothing'); await p.click('#del'); ok(await p.locator('.ent').count() === 1, 'journal: two presses do');
  await p.context().close();

  // Calculator
  p = await open('calc.html');
  const calc = async e => { await p.fill('#expr', e); await p.press('#expr', 'Enter'); return p.innerText('#out'); };
  for (const [e, want] of [['10^21', '1e21'], ['1e21*2', '2e21'], ['1e5', '100000'], ['2(3+4)', '14'], ['(2+3)!', '120'], ['-2^2', '-4'], ['2^-1', '0.5'], ['2^3^2', '512'], ['2pi', '6.2831853071796'], ['50%', '0.5'], ['200*10%', '20'], ['10%3', '1'],
    ['sin(30)', '0.5'], ['sqrt 16', '4'], ['√(9)+1', '4'], ['0.1+0.2', '0.3'], ['8/2(2+2)', '16'], ['1/0', '∞'], ['7-3-2', '2'], ['5!/3!', '20'], ['3×4÷6', '2']]) { const got = await calc(e); ok(got === want, 'calc: ' + e + ' = ' + want, got); }
  await calc('6*7'); ok(await calc('ans+1') === '43', 'calc: ans');
  for (const e of ['2 3', 'foo(2)', '2+', 'alert(1)', '((((', 'constructor']) { const got = await calc(e); ok(!/function|undefined|token|NaN/.test(got) && got.length > 5, 'calc: a mistake is said in words: ' + e, got); }
  await p.context().close();

  // Timers
  p = await open('timer.html', {}, '2026-12-26T10:00:00Z');
  await p.evaluate(() => { window.__rang = 0; const t = PT.toast; PT.toast = m => { if (/⏰/.test(m)) window.__rang++; t(m); }; });
  await p.click('[data-v=tim]'); await p.fill('#tm', '1'); await p.click('#tadd'); await p.clock.runFor(61000); ok(await p.evaluate(() => __rang) === 1, 'timer: rings once');
  await p.reload(); await p.evaluate(() => { window.__rang = 0; const t = PT.toast; PT.toast = m => { if (/⏰/.test(m)) window.__rang++; t(m); }; }); await p.clock.runFor(1000); ok(await p.evaluate(() => __rang) === 0, 'timer: a finished one stays quiet after reopening');
  await p.clock.runFor(360000); await p.click('[data-v=tim]'); await p.click('.tm button:nth-of-type(2)'); await p.clock.runFor(500); ok(/^00:5\d|^01:00/.test(await p.innerText('.ring')), 'timer: +1 min is a minute from now', await p.innerText('.ring'));
  await p.click('[data-v=pom]'); await p.fill('#pw', '50'); await p.click('#pgo'); await p.clock.runFor(300); ok(/^(50:00|49:59)/.test(await p.innerText('#pt')), 'focus: a new length counts', await p.innerText('#pt'));
  await p.click('#pskip'); await p.clock.runFor(200); ok(/^0 /.test(await p.innerText('#pdone')), 'focus: a skipped session is not a finished one', await p.innerText('#pdone'));
  await p.reload(); await p.clock.runFor(500); ok(await p.inputValue('#pw') === '50', 'focus: lengths are remembered');
  await p.context().close();

  // Office: an opened file must not run anything
  p = await open('office.html'); await p.waitForSelector('#ho');
  const EVIL = '<img src=x onerror="window.__pwned=1"><svg onload="window.__pwned=2"></svg><a href="javascript:window.__pwned=3">x</a><iframe srcdoc="<script>parent.__pwned=4</script>"></iframe><p style="color:red" onclick="window.__pwned=5">Hello <b>there</b></p>';
  const give = async (name, text) => { const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#ho')]); await fc.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) }); await p.waitForTimeout(500); };
  const home = async () => { await p.evaluate(() => { const x = [...document.querySelectorAll('button,a')].find(b => /home|office/i.test(b.id + b.title + b.textContent) && b.offsetParent); x.click(); }); await p.waitForTimeout(250); };
  await give('page.html', '<html><body>' + EVIL + '</body></html>');
  ok(/Hello there/.test(await p.innerText('.qed')) && await p.locator('.qed b').count() === 1, 'office: a web page opens with its text and bold');
  ok(await p.evaluate(() => window.__pwned) === undefined, 'office: and runs nothing', await p.evaluate(() => window.__pwned));
  await home(); await give('x.qdoc', JSON.stringify({ pyoffice: 1, type: 'quill', name: 'x', data: { html: EVIL } })); ok(/Hello there/.test(await p.innerText('.qed')) && await p.evaluate(() => window.__pwned) === undefined, 'office: neither does a document file', await p.evaluate(() => window.__pwned));
  const q = '"><img src=x onerror="window.__pwned=9">';
  await home(); await give('x.deck', JSON.stringify({ pyoffice: 1, type: 'deck', name: 'd' + q, data: { theme: 0, slides: [{ bg: '#fff' + q, els: [{ t: 'text', x: 1, y: 1, w: 100, h: 50, text: 'hi ' + q, size: 20, c: '#000' + q }] }] } }));
  await p.click('.stagew .el'); await p.waitForTimeout(300); ok(await p.evaluate(() => window.__pwned) === undefined && (await p.inputValue('#ptx')).includes('<img'), 'office: nor a slide deck, and its text stays as written', await p.evaluate(() => window.__pwned));
  await home(); await give('x.csheet', JSON.stringify({ pyoffice: 1, type: 'cells', name: 'c', data: { rows: 30, cols: 8, v: { A1: q, B1: '2' }, s: { A1: { c: 'red' + q, bg: 'blue' + q } }, cf: [{ rg: 'A1:B2', op: '=', v: '2', bg: 'red' + q }] } })); ok(await p.evaluate(() => window.__pwned) === undefined, 'office: nor a sheet', await p.evaluate(() => window.__pwned));
  const day = await p.evaluate(() => PT.day()), img = f => `<img src=x onerror="window.__pwned='${f}'">`;
  await home(); await give('x.plan', JSON.stringify({ pyoffice: 1, type: 'planner', name: 'p', data: { ev: [{ id: '1', d: day, t: img('time'), title: 'Dentist', rm: img('rm') }], tk: [{ id: '2', t: 'x', due: img('due') }] } })); ok(await p.evaluate(() => window.__pwned) === undefined && /<img/.test(await p.innerText('#main')), 'office: nor a planner, which shows it as text', await p.evaluate(() => window.__pwned));
  await home(); await give('x.reel', JSON.stringify({ pyoffice: 1, type: 'reel', name: 'r', data: { media: [{ id: 'm', name: 'a.mp4', kind: 'video', dur: 5 }], clips: [{ id: 'c', m: 'm', i: 0, o: 2, td: '">' + img('td'), f: { b: 100, c: 100, s: 100 }, tr: 'cut', sp: 1, v: 1 }], texts: [{ id: 't', t: 'hi', s: '">' + img('s'), e: '2', x: '1', y: '1', sz: '">' + img('sz'), c: '#fff' }], audio: [] } })); ok(await p.evaluate(() => window.__pwned) === undefined, 'office: nor a video project', await p.evaluate(() => window.__pwned));
  const locked = async (page, what) => { await page.evaluate(h => { const d = document.createElement('div'); d.innerHTML = h; document.body.appendChild(d); const s = document.createElement('script'); s.textContent = 'window.__pwned="script"'; document.body.appendChild(s); const f = document.createElement('iframe'); f.srcdoc = '<script>parent.__pwned="frame"</' + 'script>'; document.body.appendChild(f); }, img('raw')); await page.waitForTimeout(300); const r = await page.evaluate(() => window.__pwned); ok(r === undefined, 'locked: nothing added later runs in ' + what, r); };
  await locked(p, 'office.html');
  for (const f of ['journal', 'calc', 'timer', 'agent', 'terminal', 'paint', 'optimize', 'steps', 'history', 'find']) { const n = errs.length, o = await open(f + '.html'); await locked(o, f + '.html'); await o.context().close(); errs.length = n; /* the stand-in answers have no data for these pages */ }
  { const c = await b.newContext(), o = await c.newPage(); await o.addInitScript(() => { window.PyBoard = { call: () => Promise.resolve({ ok: true, boards: [] }) }; }); await o.goto(BASE + '../board.html'); await o.waitForTimeout(500); await locked(o, 'board.html'); await c.close(); }
  // Cells
  await home();
  await home(); await give('codes.csv', 'code,phone,n\n007,+421903123456,1.50\n12,x,3'); const cell = k => p.evaluate(k => { const m = /([A-Z])(\d+)/.exec(k); return document.querySelector(`td[data-r="${m[2] - 1}"][data-c="${m[1].charCodeAt(0) - 65}"]`).textContent; }, k);
  ok(await cell('A2') === '007' && await cell('B2') === '+421903123456' && await cell('C2') === '1.5', 'cells: codes and phone numbers in a CSV stay as they are', [await cell('A2'), await cell('B2'), await cell('C2')]);
  await home(); await give('sums.csv', 'a,b\n50%,=A2*2\n"1,234",=A3+1\n$5,=A4*2\n-€10,"=SUM(A2:A5)"\n"1,2,3",=A6');
  const got = []; for (const k of ['A2', 'B2', 'A3', 'B3', 'A4', 'B4', 'B5', 'B6']) got.push(await cell(k)); ok(JSON.stringify(got) === JSON.stringify(['50%', '1', '1,234', '1235', '$5', '10', '1229.5', '1,2,3']), 'cells: 50%, 1,234 and $5 count as numbers', got);
  // Deck undo
  await home(); await p.click('[data-t=deck]'); await p.waitForTimeout(500); if (!await p.locator('.stage').count()) { await p.evaluate(() => { const x = [...document.querySelectorAll('button')].find(b => /new/i.test(b.textContent) && b.offsetParent); x && x.click(); }); await p.waitForTimeout(400); }
  const slides = () => p.locator('.thm').count(); await p.click('[title="New slide"]'); await p.waitForTimeout(1200); const two = await slides(); await p.click('[title="Delete slide"]'); await p.waitForTimeout(200); const one = await slides(); await p.click('[title^="Undo"]'); await p.waitForTimeout(200);
  ok(two === one + 1 && await slides() === two, 'deck: undo brings a slide back', [two, one, await slides()]); await p.click('[title^="Redo"]'); await p.waitForTimeout(200); ok(await slides() === one, 'deck: redo');
  await p.context().close();
  // Quill on a phone
  p = await open('office.html', { viewport: { width: 390, height: 844 } }); await p.waitForSelector('#ho'); await give('n.html', '<p>Hello</p>'); const w = await p.evaluate(() => document.querySelector('.qed').getBoundingClientRect().width); ok(w > 300, 'quill: the page is as wide as the phone', w);
  await p.context().close();
  ok(!errs.length, 'no page errors', errs); await b.close(); console.log(fails ? fails + ' failed' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error('CRASH', e.message); process.exit(2); });
