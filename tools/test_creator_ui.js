/*
 * Creator's panel in a real browser, against the real plugin.
 *
 * The page gets the same `pycmd.call` it has in the app; each call runs the
 * plugin's own export in Python (tools/creator_bridge.py), so what is tested is
 * the panel and main.py together - not a copy of either.
 */
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const PANEL = path.join(ROOT, 'app/src/main/assets/web/creator.html');
const BRIDGE = path.join(__dirname, 'creator_bridge.py');
const STATE = fs.mkdtempSync(path.join(require('os').tmpdir(), 'creator-ui-'));
let failures = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (ok ? '' : '  ' + JSON.stringify(detail)));
  if (!ok) failures += 1;
};

/* Creator Studio with the real Python for the device's games, and a pretend cloud. */
async function studio(browser) {
  console.log('== Creator Studio: games are not lost ==');
  const ws = fs.mkdtempSync(path.join(require('os').tmpdir(), 'studio-ui-'));
  const dir = path.join(ws, 'creator'); fs.mkdirSync(dir);
  const game = (name, mark) => ({ format: 'pycmd-studio', mode: '2d', name, scenes: [{ id: mark, name: mark, objects: [], scripts: [] }] });
  const file = (n) => path.join(dir, n + '.pcgame');
  const mark = (n) => JSON.parse(fs.readFileSync(file(n), 'utf-8')).scenes[0].id;
  fs.writeFileSync(file('Casa'), JSON.stringify(game('Casa', 'PRECIOUS')));
  const cloud = { Cloudy: game('Cloudy', 'c1') };
  const py = (name, payload) => JSON.parse(execFileSync(process.env.PYTHON || 'python3', [BRIDGE, ws, name], { input: payload, encoding: 'utf-8' }));
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await ctx.exposeFunction('__studioCall', (name, payload) => {
    const p = JSON.parse(payload);
    if (name === 'game_load' && p.where === 'cloud') return { ok: true, game: cloud[p.name] };
    return py(name, payload);
  });
  await ctx.addInitScript(() => {
    if (window.top !== window) return;
    window.PyCreator = { call: (n, p) => window.__studioCall(n, JSON.stringify(p || {})), open: () => {} };
  });
  let page;
  const open = async () => {
    page = await ctx.newPage(); page.errors = []; page.on('pageerror', (e) => page.errors.push(e.message));
    await page.goto('file://' + path.join(ROOT, 'app/src/main/assets/web/studio.html'));
    await page.waitForFunction(() => window.ST && window.ST.game, null, { timeout: 20000 });
    await page.waitForTimeout(800);
  };
  const press = async (text) => { await page.locator('.sheet button', { hasText: text }).last().click(); await page.waitForTimeout(700); };

  await open();
  await page.evaluate(() => ST.load(ST.TEMPLATES.empty2d.make(), 'device'));   // a new game, not the Casa that opened
  await page.fill('#gname', 'casa'); await page.press('#gname', 'Enter');
  await page.click('#bSave'); await page.waitForTimeout(800);
  // whichever way the form was reached, the other game is not touched without a yes
  if (await page.locator('.sheet', { hasText: 'Save game' }).count()) {
    check('the save form says it would replace Casa', /"Casa" is already on this device/.test(await page.locator('.sheet').last().innerText()));
    await press('Cancel');
  }
  check('and Casa is untouched', mark('Casa') === 'PRECIOUS');
  await page.evaluate(() => ST.save('device'));
  await page.waitForTimeout(600);
  check('a save onto another game asks first', await page.locator('.sheet', { hasText: 'Replace "Casa"?' }).count() === 1 && mark('Casa') === 'PRECIOUS');
  await press('Cancel');

  // delete the open game, then go elsewhere: it stays deleted
  await page.evaluate(() => { document.querySelectorAll('.shade').forEach((s) => s._close()); });
  fs.writeFileSync(file('Gone'), JSON.stringify(game('Gone', 'g')));
  await page.evaluate(() => PC.call('game_load', { name: 'Gone' }).then((r) => ST.load(r.game, 'device', 'Gone')));
  await page.evaluate(() => ST.openSheet()); await page.waitForTimeout(600);
  await page.locator('.item', { has: page.locator('.nm', { hasText: 'Gone' }) }).locator('[title=Delete]').click();
  await press('Delete');
  await page.locator('.item', { has: page.locator('.nm', { hasText: 'Casa' }) }).click(); await page.waitForTimeout(900);
  check('a deleted game is not saved again on leaving', !fs.existsSync(file('Gone')), fs.readdirSync(dir));

  // a cloud game: unsaved changes are kept on the device
  await page.evaluate(() => PC.call('game_load', { name: 'Cloudy', where: 'cloud' }).then((r) => { ST.load(r.game, 'cloud', 'Cloudy'); ST.scene().name = 'CHANGED'; ST.touched(); }));
  await page.waitForTimeout(2500);
  check('a draft is written', py('draft_list', '{}').drafts.length === 1);
  await page.close(); await open();
  check('and offered when Studio opens again', await page.locator('.sheet', { hasText: 'Bring them back?' }).count() === 1);
  await press('Bring them back');
  check('the changes come back, still unsaved', await page.evaluate(() => ST.scene().name === 'CHANGED' && ST.dirty && ST.where === 'cloud'));
  await page.close(); await open();
  await press('Throw them away');
  check('thrown away, it is not asked again', py('draft_list', '{}').drafts.length === 0);
  check('no page errors in Studio', page.errors.length === 0, page.errors);
  await ctx.close();
  fs.rmSync(ws, { recursive: true, force: true });
}

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1300, height: 800 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.exposeFunction('__creatorCall', (name, payload) =>
    execFileSync(process.env.PYTHON || 'python3', [BRIDGE, STATE, name], { input: payload, encoding: 'utf-8' }));
  await page.addInitScript(() => {
    try { localStorage.setItem('pc.mode', 'basic'); } catch (e) {}
    window.PyCreator = {
      call: (name, payload) => window.__creatorCall(name, JSON.stringify(payload || {})).then(JSON.parse),
      open: () => {},
    };
  });
  await page.goto('file://' + PANEL);
  await page.waitForFunction(() => document.querySelectorAll('.blk').length > 0, null, { timeout: 20000 });
  const q = (fn, arg) => page.evaluate(fn, arg);

  console.log('== Creator panel ==');
  check('eleven languages, PyCmd first', await q(() => document.querySelectorAll('#langs .chip').length) === 11);
  check('the palette is full', await q(() => document.querySelectorAll('.pal').length) > 100);
  check('the example is on screen', await q(() => document.querySelectorAll('.blk').length) >= 3);
  await page.waitForFunction(() => /print/.test(document.getElementById('codeView').innerText));
  check('the code keeps its spaces', await q(() => /for i in range/.test(document.getElementById('codeView').innerText)));

  const before = await q(() => document.querySelectorAll('.blk').length);
  await q(() => { document.getElementById('search').value = 'print text'; document.getElementById('search').dispatchEvent(new Event('input')); });
  await q(() => document.querySelector('.pal').click());
  check('clicking a block adds it', await q(() => document.querySelectorAll('.blk').length) === before + 1);
  await q(() => document.getElementById('undo').click());
  check('undo takes it away', await q(() => document.querySelectorAll('.blk').length) === before);
  await q(() => document.getElementById('redo').click());
  check('redo puts it back', await q(() => document.querySelectorAll('.blk').length) === before + 1);

  await q(() => document.getElementById('bRun').click());
  await page.waitForFunction(() => /finished|stopped/.test((document.getElementById('out') || {}).innerText || ''));
  check('Run runs the Python', await q(() => /Hello from PyCmd/.test(document.getElementById('out').innerText)));

  await q(() => document.getElementById('bImport').click());
  await q(() => { document.querySelector('#sheetBody textarea').value = 'n = input("n? ")\nprint("hi", n)\nprint(1 / 0)\n'; });
  await q(() => [...document.querySelectorAll('#sheetBody button')].find((b) => /new script/.test(b.textContent)).click());
  await page.waitForFunction(() => document.querySelectorAll('.blk').length === 3);
  check('imported code becomes blocks', true);
  await q(() => { const t = document.querySelector('#runView textarea'); t.value = 'Ann'; t.dispatchEvent(new Event('input')); });
  await q(() => document.getElementById('bRun').click());
  await page.waitForFunction(() => /stopped/.test((document.getElementById('out') || {}).innerText || ''));
  const out = await q(() => document.getElementById('out').innerText);
  check('input() reads the Input box', /hi Ann/.test(out), out);
  check('the failing line is named', /ZeroDivisionError[\s\S]*line 3/.test(out), out);
  check('and its block is selected', await q(() => /1 \/ 0/.test((document.querySelector('.blk.sel input') || {}).value || '')));

  await q(() => [...document.querySelectorAll('#langs .chip')].find((c) => c.textContent === 'JavaScript').click());
  await page.waitForFunction(() => document.querySelector('#langs .chip.on').textContent === 'JavaScript');
  await page.waitForTimeout(300);
  await q(() => document.getElementById('bRun').click());
  await page.waitForFunction(() => /finished|stopped/.test((document.getElementById('out') || {}).innerText || ''));
  check('JavaScript runs in the panel', await q(() => /Hello from PyCmd/.test(document.getElementById('out').innerText)));

  // Projects: Delete asks twice (confirm() is not shown by every WebView), and the open project stays
  await q(() => document.getElementById('bProjects').click());
  await page.waitForFunction(() => document.querySelectorAll('#sheetBody .item').length >= 1);
  const rowsBefore = await q(() => document.querySelectorAll('#sheetBody .item').length);
  await q(() => [...document.querySelectorAll('#sheetBody .item button')].find((b) => b.textContent === 'Delete').click());
  check('Delete asks again first', await q(() => document.querySelectorAll('#sheetBody .item').length) === rowsBefore &&
    await q(() => /again/.test([...document.querySelectorAll('#sheetBody .item button')].map((b) => b.textContent).join())));
  await q(() => [...document.querySelectorAll('#sheetBody .item button')].find((b) => /again/.test(b.textContent)).click());
  await page.waitForFunction((n) => document.querySelectorAll('#sheetBody .item').length === n - 1 || /Nothing saved/.test(document.getElementById('sheetBody').innerText), rowsBefore);
  check('and the second press deletes', true);
  await q(() => document.getElementById('sheetClose').click());
  await q(() => document.getElementById('bProjects').click());
  await page.waitForTimeout(600);
  check('and it does not come back with the next save', await q(() => document.querySelectorAll('#sheetBody .item').length) === rowsBefore - 1);
  await q(() => document.getElementById('sheetClose').click());

  await page.setViewportSize({ width: 400, height: 780 });
  check('a phone gets the tab bar', await q(() => getComputedStyle(document.getElementById('nav')).display) === 'flex');
  check('no page errors', errors.length === 0, errors);

  // The phone app's WebView: a plain page, no viewport-filling shell.
  const phone = await browser.newPage({ viewport: { width: 400, height: 780 },
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36' });
  await phone.exposeFunction('__creatorCall', (name, payload) =>
    execFileSync(process.env.PYTHON || 'python3', [BRIDGE, STATE, name], { input: payload, encoding: 'utf-8' }));
  await phone.addInitScript(() => {
    try { localStorage.setItem('pc.mode', 'basic'); } catch (e) {}
    window.PyCreator = { call: (n, p) => window.__creatorCall(n, JSON.stringify(p || {})).then(JSON.parse), open: () => {} };
  });
  await phone.goto('file://' + PANEL);
  await phone.waitForFunction(() => document.querySelectorAll('.blk').length > 0, null, { timeout: 20000 });
  const laid = await phone.evaluate(() => ({ shell: document.documentElement.classList.contains('shell'),
    tree: document.getElementById('tree').offsetHeight, overflow: getComputedStyle(document.body).overflowY }));
  check('on Android it is a plain page, not a shell', !laid.shell && laid.overflow !== 'hidden', laid);
  check('and the script has height', laid.tree > 100, laid);
  await phone.evaluate(() => document.querySelector('.nav [data-v=blocks]').click());
  check('the Blocks tab shows the palette', await phone.evaluate(() => document.querySelector('.palette').offsetHeight > 200));

  await studio(browser);
  await browser.close();
  fs.rmSync(STATE, { recursive: true, force: true });
  console.log(failures ? `\n${failures} creator panel checks failed` : '\nall creator panel checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
