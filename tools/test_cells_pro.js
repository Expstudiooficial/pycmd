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

  /* ---------- a fresh sheet for the editing features */
  await pg.click('.sht .sh.add'); await pg.waitForTimeout(80);
  // name box
  await pg.fill('#ca', 'C12'); await pg.press('#ca', 'Enter'); await pg.waitForTimeout(60);
  t('name box jumps to C12', await pg.evaluate(() => !!document.querySelector('td.sel[data-r="11"][data-c="2"]')));
  await pg.fill('#ca', 'A1:B3'); await pg.press('#ca', 'Enter'); await pg.waitForTimeout(60);
  t('name box selects a range', await pg.$$eval('td.inr,td.sel', x => x.length) === 6, await pg.$$eval('td.inr,td.sel', x => x.length));
  // fill handle: series
  const drag = async (from, to) => { await cell(...from).click(); await cell(...from).click({ modifiers: ['Shift'] }); };
  const fillTo = async (r1, c1, r2, c2, tr, tc) => { await cell(r1, c1).click(); if (r2 !== r1 || c2 !== c1) await cell(r2, c2).click({ modifiers: ['Shift'] });
    const h = await pg.locator('.fh').boundingBox(), dst = await cell(tr, tc).boundingBox();
    await pg.mouse.move(h.x + h.width / 2, h.y + h.height / 2); await pg.mouse.down(); await pg.mouse.move(dst.x + dst.width / 2, dst.y + dst.height / 2, { steps: 6 }); await pg.mouse.up(); await pg.waitForTimeout(80) };
  await set(0, 0, '2'); await set(1, 0, '4'); await fillTo(0, 0, 1, 0, 4, 0);
  t('drag 2,4 -> 6,8,10', [await txt(2, 0), await txt(3, 0), await txt(4, 0)].join() === '6,8,10', [await txt(2, 0), await txt(3, 0), await txt(4, 0)]);
  await set(0, 1, 'Mon'); await fillTo(0, 1, 0, 1, 3, 1);
  t('drag Mon -> Tue, Wed, Thu', [await txt(1, 1), await txt(2, 1), await txt(3, 1)].join() === 'Tue,Wed,Thu', [await txt(1, 1), await txt(2, 1), await txt(3, 1)]);
  await set(0, 2, 'Item 1'); await fillTo(0, 2, 0, 2, 2, 2);
  t('drag Item 1 -> Item 2, Item 3', await txt(2, 2) === 'Item 3', await txt(2, 2));
  await set(0, 3, '=A1*10'); await fillTo(0, 3, 0, 3, 2, 3);
  t('drag a formula: references follow', await txt(2, 3) === '60', await txt(2, 3));
  await set(0, 4, 'January'); await fillTo(0, 4, 0, 4, 0, 6);
  t('drag right: January -> February, March', await txt(0, 5) === 'February' && await txt(0, 6) === 'March', [await txt(0, 5), await txt(0, 6)]);
  // insert a row: formulas that point below it follow (here and on another sheet)
  await set(6, 0, '=SUM(A1:A5)'); t('sum before', await txt(6, 0) === '30', await txt(6, 0));
  await cell(2, 0).click(); await (await B('＋Row ↑')).click(); await pg.waitForTimeout(60);
  t('insert row above: the SUM moved down and grew', await txt(7, 0) === '30', await txt(7, 0));
  await cell(7, 0).click(); t('...its formula is now A1:A6', await pg.inputValue('#fx') === '=SUM(A1:A6)', await pg.inputValue('#fx'));
  await cell(2, 0).click(); await (await B('－Row')).click(); await pg.waitForTimeout(60);
  await cell(6, 0).click(); t('delete the row again: back to A1:A5', await pg.inputValue('#fx') === '=SUM(A1:A5)', await pg.inputValue('#fx'));
  await set(10, 0, '=A1'); await cell(0, 0).click(); await (await B('－Row')).click(); await pg.waitForTimeout(60);
  t('deleting the cell a formula needs gives #REF!', await txt(9, 0) === '#REF!', await txt(9, 0));
  await pg.locator('.tb button[title^="Undo"]').first().click(); await pg.waitForTimeout(60);
  // merge, borders, size
  await set(12, 0, 'Title'); await cell(12, 0).click(); await cell(12, 3).click({ modifiers: ['Shift'] }); await (await B('⊞ Merge')).click(); await pg.waitForTimeout(60);
  t('merged across four columns', await cell(12, 0).getAttribute('colspan') === '4' && await cell(12, 1).count() === 0);
  await cell(13, 0).click(); await pg.keyboard.press('ArrowUp'); await pg.keyboard.press('ArrowRight'); await pg.waitForTimeout(40);
  t('arrow keys step over a merged cell', await pg.evaluate(() => !!document.querySelector('td.sel[data-r="12"][data-c="4"]')));
  await cell(12, 0).click(); await (await B('▦ Borders')).click(); await pg.locator('.cmenu button', { hasText: 'Thick outside' }).click(); await pg.waitForTimeout(40);
  t('thick border', (await cell(12, 0).evaluate(e => e.style.borderBottom)).startsWith('3px'));
  await pg.selectOption('select[title="Text size"]', '24'); await pg.waitForTimeout(40);
  t('text size 24', await cell(12, 0).evaluate(e => e.style.fontSize) === '24px');
  // notes and dropdowns
  await cell(14, 0).click({ button: 'right' }); await pg.locator('.cmenu button', { hasText: 'Add note' }).click(); await pg.fill('.dl textarea', 'Check this'); await pg.locator('.dl .bt .p').click(); await pg.waitForTimeout(60);
  t('note: red corner and tooltip', await cell(14, 0).evaluate(e => e.classList.contains('nt') && e.title === 'Check this'));
  await cell(15, 0).click(); await (await B('▾ Dropdown')).click(); await pg.fill('.dl textarea', 'Red, Green, Blue'); await pg.locator('.dl .bt .p').click(); await pg.waitForTimeout(80);
  await cell(15, 0).click(); await pg.locator('.dvb').click(); await pg.locator('.cmenu button', { hasText: 'Green' }).click(); await pg.waitForTimeout(60);
  t('dropdown sets a value', await txt(15, 0) === 'Green', await txt(15, 0));
  await set(15, 0, 'purple'); t('only the choices are taken', await txt(15, 0) === 'Green', await txt(15, 0));
  await set(15, 0, 'red'); t('...in any case (stored as written in the list)', await txt(15, 0) === 'Red', await txt(15, 0));
  // new functions
  const F2 = [['=EOMONTH(DATE(2026,2,10),0)-DATE(2026,2,1)', '27'], ['=NETWORKDAYS(DATE(2026,12,14),DATE(2026,12,25))', '10'], ['=DATEDIF(DATE(2020,5,1),DATE(2026,12,16),"Y")', '6'],
    ['=ROUND(CORREL(A1:A3,A1:A3),3)', '1'], ['=PERCENTILE(A1:A5,0.5)', '6'], ['=COMBIN(5,2)', '10'], ['=TEXTAFTER("name@site.com","@")', 'site.com'], ['=MROUND(17,5)', '15'], ['=COUNTUNIQUE(B1:B4)', '4'], ['=ROUND(NPER(0.01,-100,1000),1)', '10.6']];
  for (let i = 0; i < F2.length; i++) { await set(20 + i, 5, F2[i][0]); const got = await txt(20 + i, 5); t('function ' + F2[i][0], got === F2[i][1], got) }
  // context menu and ribbon tabs
  await cell(1, 1).click({ button: 'right' }); t('right-click menu', await pg.locator('.cmenu button', { hasText: 'Insert row below' }).count() === 1); await pg.keyboard.press('Escape'); await pg.mouse.click(5, 5);
  await pg.click('.rtabs button[data-tab="data"]'); t('ribbon: Data tab shows Sort', await pg.locator('.tb[data-tab="data"] button', { hasText: 'A→Z' }).isVisible() && !(await pg.locator('.tb[data-tab="home"]').isVisible()));
  // templates
  await pg.click('.sht .sh.add'); await pg.waitForTimeout(60); await (await B('📋 Templates')).click(); await pg.locator('.tpl', { hasText: 'Monthly budget' }).click(); await pg.waitForTimeout(120);
  t('budget template: left over computed', await txt(17, 2) === '$888.00', await txt(17, 2));
  await (await B('📋 Templates')).click(); await pg.locator('.tpl', { hasText: 'Loan calculator' }).click(); await pg.waitForTimeout(120);
  t('loan template: monthly payment', await txt(6, 1) === '$391.32', await txt(6, 1));
  await (await B('📋 Templates')).click(); await pg.locator('.tpl', { hasText: 'Habit tracker' }).click(); await pg.waitForTimeout(120);
  t('habit template: percent done', await txt(3, 8) === '57.1%', await txt(3, 8));
  // merged cells survive xlsx
  await pg.click('.sht .sh[data-i="2"]'); await pg.waitForTimeout(60); saves.length = 0; await (await B('⬇ .xlsx')).click(); await pg.waitForTimeout(300);
  const x2 = saves.find(s => /\.xlsx$/.test(s.n)); t('xlsx writes merged cells', !!x2 && /<mergeCell ref="A13:D13"\/>/.test(Buffer.from(x2.p, 'base64').toString('latin1')));
  await pg.setViewportSize({ width: 390, height: 800 }); await pg.waitForTimeout(200); await pg.screenshot({ path: (process.env.SHOTS || '/tmp') + '/cells-phone.png' });
  await pg.setViewportSize({ width: 1300, height: 900 }); await pg.waitForTimeout(200); await pg.screenshot({ path: (process.env.SHOTS || '/tmp') + '/cells-wide.png' });

  t('no page errors', errs.length === 0, errs);
  await b.close(); srv.kill(); console.log(ok + ' passed, ' + bad + ' failed'); process.exit(bad ? 1 : 0);
})();
