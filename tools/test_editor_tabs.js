// The editor page and the documents it is given: every letter reaches the document it was typed in.
// Needs: python3 -m http.server 8765 in app/src/main/assets
const { chromium } = require('playwright');
let failed = 0;
const check = (ok, what) => { console.log((ok ? 'PASS ' : 'FAIL ') + what); if (!ok) failed++; };

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 400, height: 700 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    window.docs = {}; window.at = {}; window.old = [];
    window.PyBridge = {
      onDocChanged: (doc, text) => { window.docs[doc] = text; },
      onDocCursor: (doc, line) => { window.at[doc] = line; },
      onEditorChanged: (text) => window.old.push(text),
      onCursorMoved: () => {}, onEditorReady: () => {},
    };
  });
  await page.goto('http://localhost:8765/web/editor.html');
  const docs = () => page.evaluate(() => window.docs);

  await page.evaluate(() => PyEditor.setContent('one\ntwo\nthree', 5));
  await page.evaluate(() => PyEditor.goToLine(2));
  await page.locator('#input').focus();
  await page.keyboard.press('End');
  await page.keyboard.type('!');
  await page.evaluate(() => PyEditor.setContent('other', 6));            // at once, before the pause is over
  check((await docs())[5] === 'one\ntwo!\nthree', 'the last letter is not lost when switching: ' + JSON.stringify(await docs()));
  await page.waitForTimeout(300);
  check((await docs())[6] === undefined, 'and does not land in the other file');
  check((await page.evaluate(() => window.at[5])) === 2, 'the cursor is known per file');

  await page.keyboard.press('Control+End');
  await page.keyboard.type('X');
  await page.evaluate(() => PyEditor.flush());
  check((await docs())[6] === 'otherX', 'flush tells at once');
  await page.evaluate(() => { window.docs = {}; PyEditor.flush(); });
  check(JSON.stringify(await docs()) === '{}', 'flush with nothing new says nothing');

  await page.evaluate(() => PyEditor.setContent('one\ntwo!\nthree', 5));
  await page.evaluate(() => PyEditor.goToLine(3));
  check(await page.evaluate(() => { const i = document.getElementById('input'); return i.value.slice(0, i.selectionStart).split('\n').length; }) === 3, 'back at its line');
  check((await page.evaluate(() => window.old.length)) === 0, 'the old way is not used');

  await page.evaluate(() => { window.docs = {}; PyEditor.setContent('pc'); });   // Windows gives no number
  await page.locator('#input').focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('!');
  await page.waitForTimeout(300);
  check((await page.evaluate(() => window.old.join())) === 'pc!' && JSON.stringify(await docs()) === '{}', 'without a number it works as before');
  check(errors.length === 0, 'no page errors ' + errors);
  await browser.close();
  console.log(failed ? failed + ' FAILED' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
