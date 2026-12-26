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
  // a phone keyboard holds a word open while it is typed: it has to be seen, and not be disturbed
  await page.evaluate(() => { PyEditor.setContent('x = 1\n', 9); window.composed = []; const i = document.getElementById('input');
    ['compositionstart', 'compositionend'].forEach((n) => i.addEventListener(n, () => window.composed.push(n))); });
  await page.locator('#input').focus();
  await page.keyboard.press('Control+End');
  const phone = await page.context().newCDPSession(page);
  for (const part of ['p', 'pr', 'pri', 'prin', 'print']) {
    await phone.send('Input.imeSetComposition', { text: part, selectionStart: part.length, selectionEnd: part.length });
    check((await page.locator('#highlight').innerText()).trimEnd() === 'x = 1\n' + part, 'seen while composing: ' + part);
  }
  check((await page.evaluate(() => window.composed.join())) === 'compositionstart', 'the keyboard keeps its word open');
  await phone.send('Input.insertText', { text: 'print' });
  await page.waitForTimeout(300);
  check((await docs())[9] === 'x = 1\nprint' && (await page.evaluate(() => window.composed.join())) === 'compositionstart,compositionend', 'and finishes it once: ' + JSON.stringify((await docs())[9]));
  // the three layers (numbers, coloured text, the text box with the caret) keep step on every screen
  for (const [width, scale] of [[360, 1], [360, 2], [360, 3], [412, 2.625], [1200, 1.25], [1200, 1.5]]) {
    const other = await (await browser.newContext({ viewport: { width, height: 700 }, deviceScaleFactor: scale })).newPage();
    await other.goto('http://localhost:8765/web/editor.html');
    const far = await other.evaluate(() => {
      PyEditor.setContent(Array.from({ length: 300 }, (_, i) => (i % 3 ? '    self.x = "é" + str(1)  # note' : 'def f' + i + '(self):')).join('\n'), 1);
      const input = document.getElementById('input'); const last = document.querySelector('#highlight code').getBoundingClientRect();
      const nums = document.querySelectorAll('#gutter-inner .num');
      const line = parseFloat(getComputedStyle(input).lineHeight);
      return { text: Math.abs(last.height - 300 * line), wide: Math.abs(parseFloat(getComputedStyle(document.querySelector('#highlight code')).fontSize) - parseFloat(getComputedStyle(input).fontSize)),
        font: getComputedStyle(document.querySelector('#highlight code')).fontFamily === getComputedStyle(input).fontFamily,
        nums: Math.abs(nums[299].getBoundingClientRect().top - nums[0].getBoundingClientRect().top - 299 * line) };
    });
    check(far.text < 2 && far.nums < 2 && far.font && far.wide === 0, 'line 300 is where its number and the caret are, at ' + width + ' x' + scale + ' ' + JSON.stringify(far));
    await other.context().close();
  }
  check(errors.length === 0, 'no page errors ' + errors);
  await browser.close();
  console.log(failed ? failed + ' FAILED' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
