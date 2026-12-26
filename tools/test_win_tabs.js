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
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
  check(errors.length === 0, 'no page errors ' + errors);
  await browser.close();
  app.kill('SIGKILL');
  fs.rmSync(home, { recursive: true, force: true });
  console.log(failed ? failed + ' FAILED' : 'all passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + e.message); process.exit(1); });
