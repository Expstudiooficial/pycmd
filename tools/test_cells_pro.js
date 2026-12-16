/* Cells 11: workbooks and the newer editing features, used like a person would.
   Sheets (add, cross-sheet formulas, rename that rewrites formulas, duplicate, delete with undo,
   multi-sheet .xlsx out and back in) - and more as they are added.
   Run: NODE_PATH=$(npm root -g) node tools/test_cells_pro.js */
const { chromium } = require('playwright'); const { spawn } = require('child_process'); const path = require('path');
const WEB = path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'web'), PORT = 8890 + Math.floor(Math.random() * 90);
let ok = 0, bad = 0; const t = (n, c, x) => { if (c) { ok++; console.log('PASS', n) } else { bad++; console.log('FAIL', n, x === undefined ? '' : JSON.stringify(x).slice(0, 300)) } };
(async () => {
  const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', WEB], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 800));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1300, height: 900 } }); const saves = [];
  await ctx.exposeFunction('__save', (n, p, b64) => { saves.push({ n, p, b64 }) });
  await ctx.addInitScript(() => { window.PyTool = { save: (n, p, b) => { window.__save(n, p, b); return Promise.resolve({ ok: true, path: 'tools/' + n }) } } });
  const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => { if (m.type() === 'error') errs.push(m.text()) });
  await pg.goto('http://localhost:' + PORT + '/tools/office.html'); await pg.waitForSelector('.tc[data-t="cells"]'); await pg.click('.tc[data-t="cells"]'); await pg.waitForSelector('table.g');
  const cell = (r, c) => pg.locator(`td[data-r="${r}"][data-c="${c}"]`);
  const set = async (r, c, v) => { await cell(r, c).click(); await pg.fill('#fx', v); await pg.keyboard.press('Enter'); await pg.waitForTimeout(30) };
  const txt = async (r, c) => (await cell(r, c).innerText()).trim();
  const B = async n => { const btn = pg.locator('.tb button', { hasText: n }).first(); if (!(await btn.isVisible())) { const tab = await btn.evaluate(e => { const tb = e.closest('.tb'); return tb && tb.dataset.tab }); if (tab) await pg.click(`.rtabs button[data-tab="${tab}"]`) } return btn };
  const tabsNow = () => pg.$$eval('.sht .sh[data-i]', x => x.map(e => e.textContent + (e.classList.contains('on') ? '*' : '')));
  const dialogOk = async v => { if (v !== undefined) await pg.fill('.dl .ai', v); await pg.locator('.dl .bt .p').click(); await pg.waitForTimeout(80) };

  /* ---------- sheets */
  t('a workbook starts with Sheet1', JSON.stringify(await tabsNow()) === '["Sheet1*"]', await tabsNow());
  await set(0, 1, '7');                                   // Sheet1!B1 = 7 (over the starter "Qty")
  await pg.click('.sht .sh.add'); await pg.waitForTimeout(80);
  t('＋ adds Sheet2 and opens it', JSON.stringify(await tabsNow()) === '["Sheet1","Sheet2*"]', await tabsNow());
  t('a new sheet is empty', await txt(0, 0) === '' && await txt(1, 1) === '');
  await set(0, 0, '=Sheet1!B1*2'); t('Sheet1!B1 from another sheet', await txt(0, 0) === '14', await txt(0, 0));
  await set(1, 0, '=SUM(Sheet1!B2:B3)'); t('a range on another sheet', await txt(1, 0) === '13', await txt(1, 0));
  await set(2, 0, '=Nope!A1'); t('a missing sheet is #REF!', await txt(2, 0) === '#REF!', await txt(2, 0));
  await pg.click('.sht .sh[data-i="0"]'); await pg.waitForTimeout(60);
  t('back on Sheet1, its cells are there', await txt(0, 1) === '7' && await txt(1, 0) === 'Pens', [await txt(0, 1), await txt(1, 0)]);
  await set(0, 1, '10'); await pg.click('.sht .sh[data-i="1"]'); await pg.waitForTimeout(60);
  t('a change on Sheet1 shows on Sheet2', await txt(0, 0) === '20', await txt(0, 0));
  // rename Sheet1 -> "Data 2026": formulas pointing at it follow
  await pg.dblclick('.sht .sh[data-i="0"]'); await dialogOk('Data 2026');
  t('renamed (and, like Excel, double-clicking opened it)', (await tabsNow())[0] === 'Data 2026*', await tabsNow());
  await pg.click('.sht .sh[data-i="1"]'); await pg.waitForTimeout(60); await cell(0, 0).click(); t("formulas follow the new name, quoted", await pg.inputValue('#fx') === "='Data 2026'!B1*2", await pg.inputValue('#fx'));
  t('...and still work', await txt(0, 0) === '20', await txt(0, 0));
  // duplicate and delete (with undo)
  await pg.click('.sht .sh[data-i="1"]', { button: 'right' }); await pg.locator('.cmenu button', { hasText: 'Duplicate' }).click(); await pg.waitForTimeout(80);
  t('duplicate makes "Sheet2 (2)" with the same cells', (await tabsNow())[2] === 'Sheet2 (2)*' && await txt(0, 0) === '20', await tabsNow());
  await pg.click('.sht .sh[data-i="2"]', { button: 'right' }); await pg.locator('.cmenu button', { hasText: 'Delete' }).click(); await pg.locator('.dl .bt button', { hasText: 'Delete' }).click(); await pg.waitForTimeout(80);
  t('delete removes it', (await tabsNow()).length === 2, await tabsNow());
  await pg.locator('.tb button[title^="Undo"]').first().click(); await pg.waitForTimeout(80);
  t('undo brings the sheet back', (await tabsNow()).length === 3, await tabsNow());
  await pg.click('.sht .sh[data-i="2"]', { button: 'right' }); await pg.locator('.cmenu button', { hasText: 'Delete' }).click(); await pg.locator('.dl .bt button', { hasText: 'Delete' }).click(); await pg.waitForTimeout(80);
  // xlsx: both sheets out, and back in
  saves.length = 0; await (await B('⬇ .xlsx')).click(); await pg.waitForTimeout(300); const xs = saves.find(s => /\.xlsx$/.test(s.n));
  if (xs) {
    const buf = Buffer.from(xs.p, 'base64'), raw = buf.toString('latin1');
    t('xlsx names both sheets', /name="Data 2026"/.test(raw) && /name="Sheet2"/.test(raw));
    await set(5, 5, 'scratch'); await (await B('⬆ .xlsx')).click(); await pg.setInputFiles('#fin', { name: 'book.xlsx', mimeType: 'application/octet-stream', buffer: buf }); await pg.waitForTimeout(600);
    t('reopened: both sheets, in order', JSON.stringify(await tabsNow()) === '["Data 2026*","Sheet2"]', await tabsNow());
    t('reopened: Data 2026 kept its cell', await txt(0, 1) === '10', await txt(0, 1));
    await pg.click('.sht .sh[data-i="1"]'); await pg.waitForTimeout(60);
    t('reopened: the cross-sheet formula still works', await txt(0, 0) === '20', await txt(0, 0));
  } else t('xlsx export', false);

  t('no page errors', errs.length === 0, errs);
  await b.close(); srv.kill(); console.log(ok + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})();
