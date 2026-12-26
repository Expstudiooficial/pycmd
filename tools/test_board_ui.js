/*
 * The built-in Notes board (assets/web/board.html) in a real browser, against
 * the real engine (pycmd_board through tools/board_bridge.py). Real mouse
 * double-clicks and real taps - 3.6 passed a test that faked the double-click
 * and could not edit text on a real screen.
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const PAGE = path.join(ROOT, 'app/src/main/assets/web/board.html');
const BRIDGE = path.join(__dirname, 'board_bridge.py');
const WS = fs.mkdtempSync(path.join(os.tmpdir(), 'board-ui-'));
let failures = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (ok ? '' : '  ' + JSON.stringify(detail)));
  if (!ok) failures += 1;
};
const engine = (name, body) => JSON.parse(execFileSync(process.env.PYTHON || 'python3', [BRIDGE, WS, name], { input: JSON.stringify(body || {}), encoding: 'utf-8' }));
// Playwright's own waitForFunction needs eval inside the page, which the page's lock forbids.
async function until(page, fn, arg, options) {
  const end = Date.now() + ((options || {}).timeout || 30000);
  while (!(await page.evaluate(fn, arg))) {
    if (Date.now() > end) throw new Error('waited too long for ' + fn);
    await new Promise((r) => setTimeout(r, 50));
  }
}
async function openBoard(browser, options) {
  const page = await browser.newPage(options);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('__board', (name, payload) => execFileSync(process.env.PYTHON || 'python3', [BRIDGE, WS, name], { input: payload, encoding: 'utf-8' }));
  await page.addInitScript(() => { window.PyBoard = { call: (n, p) => window.__board(n, JSON.stringify(p || {})).then(JSON.parse) }; });
  await page.goto('file://' + PAGE);
  await until(page, () => document.querySelectorAll('.card').length > 0, null, { timeout: 20000 });
  return { page, errors };
}
const box = (page, sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, l: r.x, t: r.y, w: r.width, h: r.height }; }, sel);
const cardWith = (text) => `.card:has(.text)`;

(async () => {
  const browser = await chromium.launch();
  console.log('== Notes board, with a mouse ==');
  const { page, errors } = await openBoard(browser, { viewport: { width: 1300, height: 820 } });
  const q = (fn, a) => page.evaluate(fn, a);
  check('a first board has a welcome', await q(() => document.querySelectorAll('.card').length === 3 && document.querySelectorAll('#links g').length === 1));

  const note = await box(page, '.card.note');
  await page.mouse.dblclick(note.x, note.y);
  check('a real double-click opens the text for writing', await q(() => !!document.querySelector('.card.note [contenteditable="true"]')));
  await page.keyboard.press('Control+A'); await page.keyboard.type('Plan the launch');
  await page.mouse.click(1270, 100);
  check('what was typed stays', await q(() => document.querySelector('.card.note .text').innerText) === 'Plan the launch');
  await page.mouse.dblclick(note.x, note.y);
  await page.keyboard.press('End'); await page.keyboard.type(' **now**');
  await page.mouse.click(1270, 100);
  check('it can be edited again', await q(() => document.querySelector('.card.note .text').innerText) === 'Plan the launch now');
  check('and **bold** shows as bold', await q(() => !!document.querySelector('.card.note .text b')));

  const title = await box(page, '.card.todo .item span');
  await page.mouse.dblclick(title.x, title.y);
  await page.keyboard.press('Control+A'); await page.keyboard.type('First'); await page.keyboard.press('Enter'); await page.keyboard.type('Second');
  await page.mouse.click(1270, 100);
  check('to-do items edit, and Enter makes the next one', await q(() => [...document.querySelectorAll('.card.todo .item span')].map((s) => s.innerText).slice(0, 2).join('|')) === 'First|Second');

  // 4.0: items can be deleted - with their ✕, and with Backspace on an empty one
  await page.mouse.dblclick(...Object.values(await box(page, '.card.todo .item:nth-child(2) span')).slice(0, 2));
  await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.waitForTimeout(80);
  const countNow = () => q(() => document.querySelectorAll('.card.todo .item').length);
  const withBlank = await countNow();
  await page.keyboard.press('Backspace'); await page.waitForTimeout(80);
  check('Backspace on an empty item deletes it', (await countNow()) === withBlank - 1, [withBlank, await countNow()]);
  await page.mouse.click(1270, 100);
  await page.mouse.click(...Object.values(await box(page, '.card.todo .title')).slice(0, 2));
  const del = await box(page, '.card.todo .item:nth-child(1) .del');
  const items = await countNow();
  await page.mouse.click(del.x, del.y);
  check('the ✕ deletes an item', (await countNow()) === items - 1 &&
        (await q(() => document.querySelector('.card.todo .item span').innerText)) === 'Second');
  const tickRow = await box(page, '.card.todo .item');
  await page.mouse.click(tickRow.l + 4, tickRow.y);
  check('tapping just left of an item ticks it', await q(() => document.querySelector('.card.todo .item input').checked));
  await page.mouse.click(1270, 100);
  check('a card that is not selected shows no arrow dot to grab by mistake', await q(() => {
    const n = document.querySelector('.card.note'); return getComputedStyle(n.querySelector('.dot')).display === 'none';
  }));

  const before = await q(() => document.querySelector('.card.note').offsetLeft);
  const n2 = await box(page, '.card.note');
  await page.mouse.move(n2.x, n2.y + 30); await page.mouse.down(); await page.mouse.move(n2.x + 150, n2.y + 60, { steps: 8 }); await page.mouse.up();
  check('a card drags', await q(() => document.querySelector('.card.note').offsetLeft) > before + 80);

  await page.mouse.click(n2.x + 150, n2.y + 60);
  const dot = await box(page, '.card.note .dot'), head = await box(page, '.card.heading');
  await page.mouse.move(dot.x, dot.y); await page.mouse.down(); await page.mouse.move(head.x, head.y, { steps: 8 }); await page.mouse.up();
  check('dragging the dot onto a card connects them', await q(() => document.querySelectorAll('#links g').length) === 2);

  const n3 = await box(page, '.card.note');
  await page.mouse.click(n3.x, n3.y, { button: 'right' });
  check('right-click opens a card menu', await q(() => !!document.querySelector('.menu') && document.querySelector('.menu').innerText.includes('Duplicate')));
  await q(() => [...document.querySelectorAll('.menu button')].find((b) => b.innerText.includes('Duplicate')).click());
  check('Duplicate copies it', await q(() => document.querySelectorAll('.card.note').length) === 2);

  await page.keyboard.press('Control+a');
  check('Ctrl+A selects every card', await q(() => document.querySelectorAll('.card.sel').length) === await q(() => document.querySelectorAll('.card').length));
  await page.keyboard.press('Escape');

  await page.mouse.move(60, 700); await page.keyboard.down('Shift'); await page.mouse.down(); await page.mouse.move(1280, 120, { steps: 6 }); await page.mouse.up(); await page.keyboard.up('Shift');
  check('Shift+drag draws a box that selects', await q(() => document.querySelectorAll('.card.sel').length) >= 2);
  await page.keyboard.press('Escape');

  const empty = { x: 1200, y: 700 };
  const count = await q(() => document.querySelectorAll('.card').length);
  await page.mouse.dblclick(empty.x, empty.y);
  await page.waitForTimeout(120);
  check('a double-click on the board adds a note there', await q(() => document.querySelectorAll('.card').length) === count + 1);
  await page.keyboard.type('Quick'); await page.mouse.click(1270, 100);

  await q(() => { const s = document.getElementById('search'); s.value = 'quick'; s.dispatchEvent(new Event('input')); });
  check('Find lights up the card', await q(() => !!document.querySelector('.card.found')));
  await q(() => { const s = document.getElementById('search'); s.value = ''; s.dispatchEvent(new Event('input')); });

  await q(() => document.getElementById('bUndo').click());
  check('undo works', await q(() => !document.getElementById('bRedo').disabled));

  await q(() => document.getElementById('bAdd').click());
  await q(() => [...document.querySelectorAll('.menu button')].find((b) => b.innerText.includes('Section')).click());
  check('+ Add makes a section (a frame)', await q(() => !!document.querySelector('.card.frame')));
  await page.mouse.click(1270, 100);

  await q(() => document.getElementById('bNew').click());
  await q(() => [...document.querySelectorAll('.tpl button')].find((b) => b.innerText.includes('Kanban')).click());
  await until(page, () => document.querySelectorAll('.card.frame').length === 3);
  check('a new board from the Kanban template', true);

  await q(() => document.getElementById('bExport').click());
  await q(() => [...document.querySelectorAll('.menu button')].find((b) => b.innerText.includes('Picture')).click());
  await page.waitForTimeout(1500);
  check('Export makes a PNG in the workspace', fs.existsSync(path.join(WS, 'boards', 'Kanban.png')) && fs.statSync(path.join(WS, 'boards', 'Kanban.png')).size > 1000);

  await page.waitForTimeout(900);
  const saved = engine('listing');
  check('it all saved', saved.boards.length === 2, saved);
  await q(() => document.getElementById('bSync').click());
  await page.waitForTimeout(800);
  check('Sync without an account says how to sign in', await q(() => /Sign in/.test((document.querySelector('.toast') || {}).textContent || '')));
  check('no page errors with a mouse', errors.length === 0, errors);

  console.log('== Notes board, with fingers ==');
  const phone = await openBoard(browser, { viewport: { width: 400, height: 800 }, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' });
  const pq = (fn, a) => phone.page.evaluate(fn, a);
  await pq(() => document.getElementById('zFit').click());
  const any = await box(phone.page, '.card.frame');
  const tapCount = await pq(() => document.querySelectorAll('.card').length);
  const spot = await pq(() => { const r = document.getElementById('vp').getBoundingClientRect(); return { x: r.x + 12, y: r.bottom - 70 }; });
  await phone.page.touchscreen.tap(spot.x, spot.y); await phone.page.waitForTimeout(90); await phone.page.touchscreen.tap(spot.x, spot.y);
  await phone.page.waitForTimeout(200);
  check('a double tap on the board adds a note, ready to write', await pq(() => document.querySelectorAll('.card').length) === tapCount + 1 && await pq(() => !!document.querySelector('[contenteditable="true"]')));
  await phone.page.keyboard.type('From the phone');
  await phone.page.touchscreen.tap(spot.x + 200, spot.y - 300);
  const t2 = await box(phone.page, '.card.note');
  await phone.page.touchscreen.tap(t2.x, t2.y); await phone.page.waitForTimeout(90); await phone.page.touchscreen.tap(t2.x, t2.y);
  await phone.page.waitForTimeout(150);
  check('a double tap on a card opens its text again', await pq(() => !!document.querySelector('.card.note [contenteditable="true"]')));
  check('no page errors with fingers', phone.errors.length === 0, phone.errors);

  console.log('== Notes board, 4.x features ==');
  // a fresh board with known cards, written through the real engine
  const made = engine('create', { template: 'blank', name: 'Features' });
  const mk = (id, type, x, y, w, h, text, extra) => Object.assign({ id, type, x, y, w, h, text, color: 'yellow' }, extra || {});
  const yesterday = (() => { const d = new Date(); d.setDate(d.getDate() - 3); const p2 = (v) => (v < 10 ? '0' : '') + v; return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); })();
  const board = { name: 'Features', view: { x: 0, y: 0, z: 1 }, links: [], cards: [
    mk('a', 'note', 60, 80, 260, 200, '# Title\n**bold** and [a link](https://example.com) #alpha\n- one\n- [ ] first\n- [x] second\n\n`code` and *it*'),
    mk('b', 'note', 400, 120, 200, 120, 'Second #beta', { color: 'blue', due: yesterday }),
    mk('c', 'note', 700, 300, 200, 120, 'Third #alpha', { color: 'green' }),
    mk('d', 'todo', 60, 340, 240, 150, 'Chores', { items: [{ t: 'x', done: true }, { t: 'y', done: false }] }),
  ] };
  engine('save', { id: made.id, board });
  const f = await openBoard(browser, { viewport: { width: 1300, height: 820 } });
  const fq = (fn, a) => f.page.evaluate(fn, a);
  await until(f.page, () => document.querySelectorAll('.card').length === 4);
  check('Markdown: heading, bold, link, tag, lists and a tick box render', await fq(() => {
    const t = document.querySelector('.card[data-id="a"] .text');
    return !!t.querySelector('h1') && !!t.querySelector('b') && !!t.querySelector('a[href="https://example.com"]') && !!t.querySelector('.tag') &&
      t.querySelectorAll('li').length === 3 && t.querySelectorAll('input.md-check').length === 2 && !!t.querySelector('code') && !!t.querySelector('i');
  }));
  check('a note with tick lines shows progress (1 of 2)', await fq(() => /1\/2/.test(document.querySelector('.card[data-id="a"] .meta').innerText)));
  check('a to-do shows its progress too', await fq(() => /1\/2/.test(document.querySelector('.card[data-id="d"] .meta').innerText)));
  const tickBox = await box(f.page, '.card[data-id="a"] input.md-check:not(:checked)');
  await f.page.mouse.click(tickBox.x, tickBox.y);
  check('ticking a box in a note rewrites its text', await fq(() => /- \[x\] first/.test(document.querySelector('.card[data-id="a"] .text')._raw)) &&
        await fq(() => /2\/2/.test(document.querySelector('.card[data-id="a"] .meta').innerText)));
  check('an overdue date shows red on the card', await fq(() => !!document.querySelector('.card[data-id="b"] .due.over')) && await fq(() => /Overdue 3d/.test(document.querySelector('.card[data-id="b"] .due').innerText)));
  check('the Filter button counts overdue cards', await fq(() => document.getElementById('overdueBadge').textContent === '1'));

  // list continuation: Enter in a "- " line starts the next bullet
  const nb = await box(f.page, '.card[data-id="c"]');
  await f.page.mouse.dblclick(nb.x, nb.y); await f.page.waitForTimeout(120);
  await f.page.keyboard.press('Control+A'); await f.page.keyboard.type('- apples'); await f.page.keyboard.press('Enter'); await f.page.keyboard.type('pears');
  await f.page.keyboard.press('Escape');
  check('Enter in a list line continues the list', await fq(() => document.querySelector('.card[data-id="c"] .text')._raw) === '- apples\n- pears', await fq(() => document.querySelector('.card[data-id="c"] .text')._raw));

  // tag filter dims what does not match
  await fq(() => document.getElementById('bFilter').click());
  await fq(() => [...document.querySelectorAll('#fbar .chip')].find((b) => b.dataset.tag === 'alpha').click());
  check('filter by tag dims the other cards', await fq(() => document.querySelectorAll('.card.dim').length) === 3 && await fq(() => !document.querySelector('.card[data-id="a"]').classList.contains('dim')));
  await fq(() => [...document.querySelectorAll('#fbar .chip')].find((b) => b.innerText === 'Clear').click());
  check('Clear brings them back', await fq(() => document.querySelectorAll('.card.dim').length) === 0);
  await fq(() => document.getElementById('bFilter').click());

  // another board, then search both
  engine('save', { id: engine('create', { template: 'blank', name: 'Elsewhere' }).id, board: { name: 'Elsewhere', view: { x: 0, y: 0, z: 1 }, links: [], cards: [mk('z1', 'note', 10, 10, 200, 100, 'needle in another board')] } });
  engine('load', { id: made.id });
  await f.page.keyboard.press('Control+Shift+F');
  await f.page.waitForSelector('#sheet:not([hidden]) input');
  await f.page.keyboard.type('needle'); await f.page.waitForTimeout(500);
  check('Search every board finds a card on another board', await fq(() => /needle/.test(document.querySelector('#sheetBox .list').innerText) && /Elsewhere/.test(document.querySelector('#sheetBox .list').innerText)));
  await fq(() => document.querySelector('#sheetBox .list button').click());
  await until(f.page, () => document.getElementById('boardName').value === 'Elsewhere');
  check('and clicking it opens that board with the card selected', await fq(() => document.querySelector('.card.sel') && document.querySelector('.card.sel').dataset.id === 'z1'));
  await fq(() => { const s = document.getElementById('boards'); s.value = [...s.options].find((o) => o.text === 'Features').value; s.dispatchEvent(new Event('change')); });
  await until(f.page, () => document.getElementById('boardName').value === 'Features');

  // multi-select: align, distribute
  await f.page.keyboard.press('Control+a'); await f.page.waitForTimeout(120);
  check('selecting several shows the floating bar with align buttons', await fq(() => { const q = document.getElementById('qbar'); return !q.hidden && q.querySelectorAll('button').length >= 8 && q.style.visibility !== 'hidden'; }));
  await fq(() => document.querySelector('#qbar button[title="Align left"]').click());
  check('Align left puts every card on the same edge', await fq(() => new Set([...document.querySelectorAll('.card')].map((c) => c.offsetLeft)).size) === 1);
  await fq(() => document.querySelector('#qbar button[title="Align top"]').click());
  check('Align top too', await fq(() => new Set([...document.querySelectorAll('.card')].map((c) => c.offsetTop)).size) === 1);
  await fq(() => document.getElementById('bUndo').click()); await fq(() => document.getElementById('bUndo').click());
  check('align can be undone', await fq(() => new Set([...document.querySelectorAll('.card')].map((c) => c.offsetLeft)).size) > 1);
  await f.page.keyboard.press('Escape');

  // lock and pin with the keys, due date from the sheet
  await f.page.mouse.click(...Object.values(await box(f.page, '.card[data-id="b"]')).slice(0, 2));
  await f.page.keyboard.press('l'); await f.page.keyboard.press('p');
  check('L locks and P pins the selected card', await fq(() => { const c = document.querySelector('.card[data-id="b"]'); return c.classList.contains('locked') && c.classList.contains('pinned'); }));
  await f.page.keyboard.press('l'); await f.page.keyboard.press('p');
  await f.page.keyboard.press('t'); await f.page.waitForSelector('#sheet:not([hidden]) input[type=date]');
  await fq(() => [...document.querySelectorAll('#sheetBox button')].find((b) => b.innerText === 'Today').click());
  check('T sets a due date (today shows as soon, not overdue)', await fq(() => !!document.querySelector('.card[data-id="b"] .due.soon')));

  // curved arrows
  await f.page.keyboard.press('Control+a');
  await f.page.keyboard.press('Escape');
  const a1 = await box(f.page, '.card[data-id="a"]'), c1 = await box(f.page, '.card[data-id="c"]');
  await f.page.mouse.click(a1.x, a1.y);
  const dotb = await box(f.page, '.card[data-id="a"] .dot');
  await f.page.mouse.move(dotb.x, dotb.y); await f.page.mouse.down(); await f.page.mouse.move(c1.x, c1.y, { steps: 6 }); await f.page.mouse.up();
  check('an arrow was drawn', await fq(() => document.querySelectorAll('#links g').length) === 1);
  const hit = await fq(() => { const h = document.querySelector('#links .hit'); const p = h.getPointAtLength(h.getTotalLength() / 2); const m = h.getScreenCTM(); return { x: m.a * p.x + m.e, y: m.d * p.y + m.f }; });
  await f.page.mouse.click(hit.x, hit.y, { button: 'right' });
  await fq(() => [...document.querySelectorAll('.menu button')].find((b) => b.innerText.includes('Curved')).click());
  check('Curved turns the arrow into a bend', await fq(() => /Q/.test(document.querySelector('#links .line').getAttribute('d'))));
  await f.page.mouse.click(1270, 100);

  // Kanban columns: a card dropped into a column lines up under its title
  await fq(() => document.getElementById('bAdd').click());
  await fq(() => [...document.querySelectorAll('.menu button')].find((b) => b.innerText.includes('Kanban columns')).click());
  check('Add > Kanban columns makes three columns', await fq(() => document.querySelectorAll('.card.frame.col').length) === 3);
  const col = await fq(() => { const c = document.querySelector('.card.frame.col'); return { x: c.offsetLeft, y: c.offsetTop, w: c.offsetWidth }; });
  await fq(() => document.getElementById('zFit').click()); await f.page.waitForTimeout(100);
  const cc = await box(f.page, '.card[data-id="c"]'), fr = await box(f.page, '.card.frame.col');
  await f.page.mouse.move(cc.x, cc.y); await f.page.mouse.down(); await f.page.mouse.move(fr.x, fr.y + 40, { steps: 8 }); await f.page.mouse.up();
  await f.page.waitForTimeout(100);
  check('a card dropped in a column snaps to its width', await fq(() => { const c = document.querySelector('.card[data-id="c"]'), k = document.querySelector('.card.frame.col'); return c.offsetLeft === k.offsetLeft + 12 && c.offsetWidth === k.offsetWidth - 24; }), col);

  // mini map, zoom, help, snap
  check('the mini map is drawn', await fq(() => { const m = document.getElementById('mini'); return !m.hidden && m.width > 0; }));
  const zBefore = await fq(() => document.getElementById('zLabel').textContent);
  await f.page.keyboard.press('0');
  check('0 returns to 100%', await fq(() => document.getElementById('zLabel').textContent) === '100%', zBefore);
  await f.page.keyboard.press('Shift+?');
  check('? opens the shortcut sheet', await fq(() => /Keyboard shortcuts/.test(document.getElementById('sheetBox').innerText)));
  await f.page.keyboard.press('Escape'); await fq(() => { const s = document.getElementById('sheet'); s.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
  await f.page.keyboard.press('g');
  check('G toggles snap to grid', await fq(() => document.getElementById('bSnap').classList.contains('on')));
  await f.page.keyboard.press('g');

  // export and import
  await fq(() => document.getElementById('bExport').click());
  await fq(() => [...document.querySelectorAll('.menu button')].find((b) => b.innerText.includes('.json')).click());
  await f.page.waitForTimeout(600);
  check('Export JSON writes the board file', fs.existsSync(path.join(WS, 'boards', 'Features.json')) && JSON.parse(fs.readFileSync(path.join(WS, 'boards', 'Features.json'), 'utf-8')).cards.length >= 4);
  const exported = fs.readFileSync(path.join(WS, 'boards', 'Features.json'), 'utf-8');
  await fq(() => document.getElementById('bExport').click());
  await fq(() => [...document.querySelectorAll('.menu button')].find((b) => b.innerText.includes('Import')).click());
  await fq((t) => { const ta = document.querySelector('#sheetBox textarea'); ta.value = t.replace('"Features"', '"Imported copy"'); }, exported);
  await fq(() => [...document.querySelectorAll('#sheetBox button')].find((b) => b.innerText === 'Import').click());
  await until(f.page, () => document.getElementById('boardName').value === 'Imported copy', null, { timeout: 8000 });
  check('Import turns the JSON back into a new board', await fq(() => document.querySelectorAll('.card').length) >= 4);
  await fq(() => document.getElementById('bExport').click());
  await fq(() => [...document.querySelectorAll('.menu button')].find((b) => b.innerText.includes('Import')).click());
  await fq(() => { document.querySelector('#sheetBox textarea').value = '# Plan\n\n- [ ] one\n- [x] two\n\nJust a note'; });
  const beforeText = await fq(() => document.querySelectorAll('.card').length);
  await fq(() => [...document.querySelectorAll('#sheetBox button')].find((b) => b.innerText === 'Import').click());
  check('Importing plain text makes cards (heading, to-do, note)', await fq(() => document.querySelectorAll('.card').length) === beforeText + 3);
  const md = JSON.parse(execFileSync(process.env.PYTHON || 'python3', [BRIDGE, WS, 'export_markdown'], { input: JSON.stringify({ board }), encoding: 'utf-8' }));
  check('Markdown export carries the due date', md.ok && /due /.test(fs.readFileSync(md.full, 'utf-8')));

  // undo with pictures, and a save when the page is hidden
  const flushed = await fq(() => { const n = document.getElementById('boardName'); n.value = 'Renamed on exit'; n.dispatchEvent(new Event('input')); window.dispatchEvent(new Event('pagehide')); return true; });
  await f.page.waitForTimeout(500);
  check('leaving the page saves at once', engine('listing').boards.some((b) => b.name === 'Renamed on exit'));
  check('no page errors in the new features', f.errors.length === 0, f.errors);

  console.log('== Notes board, phone width ==');
  const pm = await openBoard(browser, { viewport: { width: 380, height: 760 }, hasTouch: true, isMobile: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' });
  const mq = (fn, a) => pm.page.evaluate(fn, a);
  check('the add button floats on a phone', await mq(() => getComputedStyle(document.getElementById('fab')).display) === 'block');
  check('buttons are big enough to touch', await mq(() => document.getElementById('bUndo').getBoundingClientRect().height >= 38));
  check('the page does not scroll sideways', await mq(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const sp = await mq(() => { const r = document.getElementById('fab').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await pm.page.touchscreen.tap(sp.x, sp.y);
  check('tapping + shows the add menu on screen', await mq(() => { const m = document.querySelector('.menu'); if (!m) return false; const r = m.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight; }));
  await mq(() => document.querySelector('.menu button').click());
  await pm.page.waitForTimeout(150); await pm.page.keyboard.press('Escape');
  // a real two-finger pinch through the browser's touch input
  const cdp = await pm.page.context().newCDPSession(pm.page);
  const z0 = await mq(() => document.getElementById('zLabel').textContent);
  const pt = (x, y, id) => ({ x, y, id });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt(150, 400, 1), pt(230, 400, 2)] });
  for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [pt(150 - i * 15, 400, 1), pt(230 + i * 15, 400, 2)] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await pm.page.waitForTimeout(150);
  const z1 = await mq(() => document.getElementById('zLabel').textContent);
  check('pinching with two fingers zooms', parseInt(z1) > parseInt(z0), [z0, z1]);
  await mq(() => document.getElementById('zFit').click());
  await pm.page.screenshot({ path: process.env.BOARD_SHOT || path.join(os.tmpdir(), 'board-phone.png') });
  check('no page errors on the phone', pm.errors.length === 0, pm.errors);

  console.log('== Notes board, many cards ==');
  const big = engine('create', { template: 'blank', name: 'Big' });
  const many = []; for (let i = 0; i < 400; i++) many.push(mk('k' + i, i % 5 ? 'note' : 'todo', (i % 25) * 240, Math.floor(i / 25) * 170, 220, 140, 'Card ' + i + ' #t' + (i % 7), i % 5 ? {} : { items: [{ t: 'a', done: true }, { t: 'b', done: false }] }));
  engine('save', { id: big.id, board: { name: 'Big', view: { x: 0, y: 0, z: 1 }, links: many.slice(1, 120).map((c, i) => ({ id: 'l' + i, from: many[i].id, to: c.id, label: '', style: 'arrow' })), cards: many } });
  const bp = await openBoard(browser, { viewport: { width: 1300, height: 820 } });
  await until(bp.page, () => document.querySelectorAll('.card').length === 400);
  const frames = await bp.page.evaluate(async () => {
    const vp = document.getElementById('vp'), r = vp.getBoundingClientRect(); const cards = [...document.querySelectorAll('.card')];
    const target = cards.find((c) => c.dataset.id === 'k61'); const tr = target.getBoundingClientRect();
    const fire = (t, x, y) => vp.dispatchEvent(new PointerEvent(t, { clientX: x, clientY: y, pointerId: 7, pointerType: 'mouse', bubbles: true, button: 0, isPrimary: true }));
    fire('pointerdown', tr.x + 20, tr.y + 20);
    const t0 = performance.now(); let n = 0;
    for (let i = 0; i < 60; i++) { fire('pointermove', tr.x + 20 + i * 3, tr.y + 20 + i * 2); n++; await new Promise((res) => requestAnimationFrame(res)); }
    const dt = performance.now() - t0; fire('pointerup', tr.x + 200, tr.y + 140);
    return { ms: dt / n };
  });
  check('dragging a card on a 400-card board stays under 25 ms a frame', frames.ms < 25, frames);
  check('no page errors on the big board', bp.errors.length === 0, bp.errors);

  await browser.close();
  fs.rmSync(WS, { recursive: true, force: true });
  console.log(failures ? `\n${failures} board checks failed` : '\nall board checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
