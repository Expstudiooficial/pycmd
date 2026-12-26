// The real Windows interface in a browser: nothing typed in the editor is lost by closing, switching or saving.
// NODE_PATH=$(npm root -g) node tools/test_win_tabs.js
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs'); const os = require('os'); const path = require('path');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pycmd-tabs-'));
let failed = 0;
const check = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failed++; };

function start() {
  const app = spawn('python3', ['-c', 'import sys; from pycmd_win import app; sys.exit(app.main(sys.argv[1:]))', '--serve-only', '--home', home],
    { cwd: path.join(__dirname, '..', 'windows'), env: { ...process.env, PYTHONPATH: path.join(__dirname, '..', 'app/src/main/python') } });
  return new Promise((resolve, reject) => {
    let seen = '';
    app.stdout.on('data', (d) => { seen += d; const m = /http:\/\/\S+/.exec(seen); if (m) resolve({ app, url: m[0] }); });
    app.stderr.on('data', (d) => { seen += d; });
    setTimeout(() => reject(new Error('did not start: ' + seen)), 40000).unref();
  });
}

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (url) => {
    const page = await (await browser.newContext({ viewport: { width: 1200, height: 800 } })).newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => Ed.restored, null, { timeout: 30000 });
    await page.waitForTimeout(1200);                       // the welcome or what's-new sheet
    await page.evaluate(() => { PyCmd.closeSheet(); go('editor'); });
    await page.waitForFunction(() => Ed.ready && edApi());
    return page;
  };
  const type = async (page, text) => { const box = page.frameLocator('iframe.frame').locator('#input'); await box.focus(); await page.keyboard.press('Control+End'); await page.keyboard.type(text); };
  const names = (page) => page.locator('#edTabs .file-tab').allInnerTexts();
  const work = path.join(home, 'workspace');

  let { app, url } = await start();
  let page = await open(url);
  fs.writeFileSync(path.join(work, 'a.py'), 'a = 1\n'); fs.writeFileSync(path.join(work, 'b.py'), 'b = 1\n');
  await page.evaluate(() => edOpenPath('a.py', false));
  await type(page, 'Z');
  await page.evaluate(() => edOpenPath('b.py', false));
  check(await page.evaluate(() => Ed.open[0].text === 'a = 1\nZ' && Ed.open[0].dirty), 'the last letter survives a quick switch and counts as unsaved');
  await page.evaluate(() => { edClose(0); });
  await page.waitForTimeout(300);
  check(await page.evaluate(() => /^Save a.py/.test(document.getElementById('sheet').innerText.trim()) && Ed.open.length === 2), 'closing it asks first');
  await page.getByText('Keep it open').click();

  fs.writeFileSync(path.join(work, 'b.py'), 'b = "from the AI"\n');
  await page.evaluate(() => edOpenPath('b.py', false));
  check(await page.evaluate(() => edText()) === 'b = "from the AI"\n', 'opening an open file shows it as it is now');
  await type(page, 'mine');
  fs.writeFileSync(path.join(work, 'b.py'), 'b = "again"\n');
  await page.evaluate(() => { edSave(); });
  await page.getByText('b.py was changed').waitFor({ timeout: 5000 });
  check(fs.readFileSync(path.join(work, 'b.py'), 'utf8') === 'b = "again"\n', 'a file changed elsewhere is not overwritten without asking');
  await page.getByText('Save mine', { exact: true }).click();
  await page.waitForFunction(() => !edCurrent().dirty);
  check(fs.readFileSync(path.join(work, 'b.py'), 'utf8').endsWith('mine'), 'and is saved when told to');

  await page.evaluate(() => { edSaveAs(); });
  await page.locator('#sheet input').first().fill('a.py');
  await page.locator('#sheet').getByText('Save', { exact: true }).click();
  await page.waitForTimeout(500);
  check(fs.readFileSync(path.join(work, 'a.py'), 'utf8') === 'a = 1\n', 'Save as does not replace another file');
  await page.locator('#sheet').getByText('Cancel').click();

  await page.evaluate(() => edNew());
  await type(page, 'never saved <b>é');
  await page.waitForTimeout(1600);
  await page.close();
  app.kill('SIGKILL');                                                   // the window or the power is gone
  await new Promise((r) => setTimeout(r, 500));

  ({ app, url } = await start());
  page = await open(url);
  await page.waitForFunction(() => edText().length > 0);
  check(await page.evaluate(() => edText()) === 'never saved <b>é', 'unsaved text is back after a crash, in front');
  check(JSON.stringify(await page.evaluate(() => Ed.open.map((f) => [f.name, f.dirty]))) === '[["a.py",true],["b.py",false],["untitled-1.py",true]]',
    'all tabs are back: ' + (await names(page)).join(' | '));
  // an error on the console can be explained, and points back at the file
  fs.writeFileSync(path.join(work, 'crash.py'), 'score = 5\nprint("Score: " + scor)\n');
  await page.evaluate(() => edOpenPath('crash.py', false));
  await page.evaluate(() => { edRun(); });
  await page.locator('#conExplain').waitFor({ timeout: 20000 });
  await page.locator('#conExplain').click();
  const told = page.frameLocator('iframe[src*="explain.html"]');
  await told.getByText("does not know the name 'scor'").first().waitFor({ timeout: 8000 }).catch(async (e) => { console.log('the page says: ' + await told.locator('body').innerText()); throw e; });
  check(true, 'a crash is explained from the console');
  if (process.argv[3]) await page.screenshot({ path: process.argv[3] });
  await told.getByText('Open at line 2').click();
  await page.waitForFunction(() => edCurrent() && edCurrent().name === 'crash.py' && PyCmd.state.tab === 'editor');
  check(true, 'and leads back to the line');
  // examples for the open file: run, and a crash goes on to Explain
  fs.writeFileSync(path.join(work, 'crash.tests.json'), JSON.stringify({}));
  await page.evaluate(() => edOpenIn('tests'));
  const tests = page.frameLocator('iframe[src*="tests.html"]');
  await tests.locator('body').getByText('crash.py').first().waitFor({ state: 'attached', timeout: 8000 });
  check(true, 'Test my program opens on the file: ' + (await tests.locator('body').innerText()).split('\n').slice(0, 6).join(' | '));
  await page.evaluate(() => openFound({ to: 'explain' }));
  await page.waitForFunction(() => PyCmd.state.tab === 'explain');
  check(true, 'and can go on to Explain');
  await page.evaluate(() => go('editor'));
  // round 6: what a tester broke
  const disk = (name) => fs.readFileSync(path.join(work, name), 'utf8');
  const put = (name, text) => fs.writeFileSync(path.join(work, name), text);
  await page.waitForFunction(() => Ed.ready && edApi());
  put('m.py', 'm = 1\n'); await page.evaluate(() => edOpenPath('m.py', false)); await type(page, 'mine');
  put('m.py', 'm = "AI"\n');
  await page.evaluate(() => { edSaveAs(); });
  await page.locator('#sheet').getByText('Save', { exact: true }).click();
  await page.getByText('m.py was changed').waitFor();
  check(disk('m.py') === 'm = "AI"\n', 'Save as with the same name asks too');
  await page.getByText('Not now').click();

  put('r.py', 'aa = 1\nbanana = aa\n'); await page.evaluate(() => edOpenPath('r.py', false)); await type(page, 'typed_a');
  await page.evaluate(() => edFind());
  await page.locator('#sheet input').first().fill('a');
  await page.locator('#sheet').getByText('Replace all').click();
  const gone = await page.evaluate(() => edText());
  const box = page.frameLocator('iframe.frame').locator('#input'); await box.focus(); await page.keyboard.press('Control+z');
  check(gone === ' = 1\nbnn = \ntyped_' && (await page.evaluate(() => edText())) === 'aa = 1\nbanana = aa\ntyped_a', 'one undo takes Replace all back: ' + JSON.stringify([gone, await page.evaluate(() => edText())]));
  await page.keyboard.press('Control+s');
  await page.waitForFunction(() => !edCurrent().dirty);
  check(disk('r.py').endsWith('typed_a'), 'Ctrl+S saves while the caret is in the text');

  put('c.py', 'x = 5\nif x = 5:\n    pass\n'); await page.evaluate(() => edOpenPath('c.py', false));
  await page.evaluate(() => go('check')); put('c.py', 'x = 5\nif x == 5:\n    pass\n');
  await page.evaluate(() => go('editor')); await page.waitForFunction(() => Ed.ready && edText().includes('=='));
  check(!(await page.evaluate(() => edCurrent().dirty)), 'a fix made by Check is in the editor');
  put('c.py', 'x = 6\n'); await page.evaluate(() => edSave());
  check(disk('c.py') === 'x = 6\n', 'saving a file with nothing new in it undoes nothing');

  fs.mkdirSync(path.join(work, 'box')); put('box/old.py', 'o = 1\n'); await page.evaluate(() => edOpenPath('box/old.py', false)); await type(page, 'more');
  const renamed = async (from, to) => { await page.evaluate(([f, t]) => { go('files'); renameEntry({ path: f, name: f.split('/').pop() }); }, [from, to]);
    await page.locator('#sheet input').fill(to); await page.locator('#sheet button.primary').click(); await page.waitForFunction(() => document.getElementById('sheet').hidden); };
  await renamed('box/old.py', 'new.py'); await renamed('box', 'case');
  await page.evaluate(() => go('editor')); await page.waitForFunction(() => Ed.ready); await page.evaluate(() => edSave());
  check(disk('case/new.py') === 'o = 1\nmore' && !fs.existsSync(path.join(work, 'box')) && !fs.existsSync(path.join(work, 'case/old.py')), 'an open file follows its new name and its folder ' + JSON.stringify([fs.readdirSync(work), await page.evaluate(() => Ed.open.map((f) => [f.path, f.dirty, f.text.slice(0, 12)])), await page.evaluate(() => document.querySelector('#toast,.toast')?.innerText)]));
  await type(page, '!!');
  await page.evaluate(() => { go('files'); confirmDelete({ path: 'case', name: 'case', folder: true }); });
  await page.locator('#sheet').getByText('Delete it').click(); await page.waitForFunction(() => document.getElementById('sheet').hidden);
  check(await page.evaluate(() => { const f = Ed.open.find((x) => x.name === 'new.py'); return f && f.dirty && !f.path && f.text === 'o = 1\nmore!!'; }), 'unsaved text of a deleted file stays, without a file ' + JSON.stringify(await page.evaluate(() => Ed.open.map((f) => [f.path, f.name, f.dirty, f.text.slice(0, 12)]))));

  await page.evaluate(() => { Ed.active = Ed.open.findIndex((f) => f.name === 'r.py'); });
  for (let wait = 0; wait < 60; wait += 4) {
    await page.evaluate(async (ms) => { go('console'); go('editor'); await new Promise((r) => setTimeout(r, ms)); edActivate((Ed.active + 1) % Ed.open.length); }, wait);
  }
  await page.waitForFunction(() => Ed.ready);
  check(await page.evaluate(() => Ed.open.filter((f) => f.path).every((f) => f.text.length > 0)), 'changing tabs while the editor loads empties none');
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
  check(errors.length === 0, 'no page errors ' + errors);
  await browser.close();
  app.kill('SIGKILL');
  fs.rmSync(home, { recursive: true, force: true });
  console.log(failed ? failed + ' FAILED' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.message); process.exit(1); });
