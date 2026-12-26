/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_bin_ui.js
   "Recently deleted" for Office files and Journal entries. */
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
  const open = async (page, opts) => {
    const ctx = await b.newContext(Object.assign({ viewport: { width: 390, height: 844 } }, opts)); await ctx.addInitScript(STUB); const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(page + ': ' + e.message)); await p.goto(BASE + page); await p.waitForTimeout(400); return p;
  };
  const shot = async (p, n) => { if (process.env.SHOTS) { await p.waitForTimeout(400); await p.screenshot({ path: process.env.SHOTS + '/' + n + '.png' }); } };
  const store = p => p.evaluate(() => { PT.flush(); return JSON.parse(localStorage.getItem('__store') || '{}'); });
  const get = async (p, k) => JSON.parse((await store(p))[k] || 'null');
  const reload = async p => { await p.evaluate(() => PT.flush()); await p.reload(); await p.waitForTimeout(400); };

  // Office
  let p = await open('office.html');
  const seed = async () => p.evaluate(() => {
    PT.set('office.docs', [{ id: 'a', type: 'md', name: 'Alpha <b>', mod: 2, size: 500, cloud: true }, { id: 'b', type: 'md', name: 'Beta', mod: 1, size: 20 }]);
    PT.set('office.d.a', { t: 'alpha text' }); PT.set('office.v.a', [{ t: 1, h: 'old' }]); PT.set('office.d.b', { t: 'beta' });
  });
  await seed(); await reload(p);
  const files = async () => { await p.click('#bHome'); await p.click('#hf'); };
  const del = async id => { await p.click('.fl[data-id="' + id + '"] [data-a=d]'); await p.click('.dl .bt .p'); };
  await files(); await del('a');
  ok(await p.locator('.fl[data-id]').count() === 1 && /Deleted "Alpha <b>"/.test(await p.innerText('.undo')), 'office: delete takes it off the list, with Undo');
  ok((await get(p, 'office.docs')).length === 1 && (await get(p, 'office.d.a')).t === 'alpha text' && (await get(p, 'office.v.a')).length === 1 && (await get(p, 'office.bin')).length === 1, 'office: content and versions are kept');
  ok(/Cloud-marked: 0 B/.test(await p.innerText('#main')), 'office: a binned file is not a cloud file', await p.innerText('#main'));
  ok((await p.$eval('.undo button', x => x.offsetHeight)) >= 40, 'office: Undo is big enough to tap');
  await shot(p, 'office-undo');
  await p.click('.undo button'); ok(await p.locator('.fl[data-id]').count() === 2 && (await get(p, 'office.docs')).some(d => d.id === 'a' && d.cloud) && (await get(p, 'office.bin')).length === 0, 'office: Undo brings it back as it was');
  await del('a'); await del('b'); await reload(p); await files(); await p.click('#fbin');
  ok(await p.locator('.fl[data-bin]').count() === 2 && await p.locator('#main .nm b').count() === 0, 'office: both are in Recently deleted after a restart, names as text');
  await shot(p, 'office-bin');
  await p.click('.fl[data-bin="a"] .rs'); ok(await p.locator('.fl[data-bin]').count() === 1 && (await get(p, 'office.docs'))[0].id === 'a', 'office: Restore');
  await p.click('.fl[data-bin="b"] .fx'); ok(await p.locator('.fl[data-bin]').count() === 1, 'office: one press deletes nothing'); await p.click('.fl[data-bin="b"] .fx');
  let s = await store(p); ok(await p.locator('.fl[data-bin]').count() === 0 && !('office.d.b' in s) && !('office.v.b' in s), 'office: Delete forever leaves nothing behind', Object.keys(s));
  // limits: 30 days, 50 files, 3 MB
  const trimmed = async (n, size, step) => {
    await p.evaluate(([n, size, step]) => { for (let i = 0; i < 60; i++) { PT.set('office.d.x' + i, null); PT.set('office.v.x' + i, null); } const bin = []; for (let i = 0; i < n; i++) { PT.set('office.d.x' + i, { t: 'x' }); PT.set('office.v.x' + i, []); bin.push({ at: Date.now() - i * step - 1000, size, m: { id: 'x' + i, type: 'md', name: 'x' + i, mod: 1, size: 1 } }); } PT.set('office.bin', bin); }, [n, size, step]);
    await reload(p); const s = await store(p), left = JSON.parse(s['office.bin']).length, data = Object.keys(s).filter(k => /^office\.[dv]\.x/.test(k)).length; return [left, data / 2];
  };
  let r = await trimmed(55, 10, 1000); ok(r.join() === '50,50', 'office: at most 50, their content goes too', r);
  r = await trimmed(5, 1048576, 1000); ok(r.join() === '3,3', 'office: at most 3 MB', r);
  await p.evaluate(() => { PT.set('office.bin', [{ at: Date.now() - 31 * 864e5, size: 5, m: { id: 'x0', type: 'md', name: 'old', mod: 1, size: 1 } }]); PT.set('office.d.x0', { t: 'x' }); }); await reload(p);
  s = await store(p); ok(JSON.parse(s['office.bin']).length === 0 && !('office.d.x0' in s), 'office: gone after 30 days');
  // the AI writes to a binned file: it is a file again and keeps its content
  await p.evaluate(() => { PT.set('office.bin', [{ at: Date.now(), size: 5, m: { id: 'b', type: 'md', name: 'Beta', mod: 1, size: 1 } }]); PT.set('office.d.b', { t: 'from the AI' }); PT.set('office.inbox', [{ id: 'b', type: 'md', name: 'Beta', mod: 3, size: 9 }]); }); await reload(p);
  ok((await get(p, 'office.docs')).some(d => d.id === 'b') && (await get(p, 'office.bin')).length === 0 && (await get(p, 'office.d.b')).t === 'from the AI', 'office: a file the AI wrote again is not purged');
  await p.context().close();

  // Journal
  p = await open('journal.html');
  await p.click('#new'); await p.fill('#title', 'Keep <i>me</i>'); await p.fill('#body', 'Some words'); await p.click('#del'); await p.click('#del');
  ok(await p.locator('.ent').count() === 0 && (await get(p, 'journal.bin'))[0].e.body === 'Some words', 'journal: delete bins the entry with its last words');
  await shot(p, 'journal-undo');
  await p.click('.undo button'); ok(await p.locator('.ent').count() === 1 && await p.inputValue('#body') === 'Some words' && (await get(p, 'journal.bin')).length === 0, 'journal: Undo');
  await p.click('#del'); await p.click('#del'); await reload(p); await p.click('#binb');
  ok(await p.locator('.gone').count() === 1 && await p.locator('#binv i').count() === 0 && !(await p.isVisible('#body')), 'journal: Recently deleted after a restart');
  await shot(p, 'journal-bin');
  await p.click('.gone .rs'); await p.click('#binb'); ok(await p.locator('.ent').count() === 1 && (await get(p, 'journal')).length === 1, 'journal: Restore');
  await p.click('.ent'); await p.click('#del'); await p.click('#del'); await p.click('#binb'); await p.click('.gone .fx'); ok(await p.locator('.gone').count() === 1, 'journal: one press deletes nothing'); await p.click('.gone .fx');
  ok(await p.locator('.gone').count() === 0 && (await get(p, 'journal.bin')).length === 0 && !/Some words/.test(JSON.stringify(await store(p))), 'journal: Delete forever leaves nothing behind');
  await p.context().close();
  ok(!errs.length, 'no page errors', errs);
  await b.close(); console.log(fails ? fails + ' FAILED' : 'All passed'); process.exit(fails ? 1 : 0);
})();
