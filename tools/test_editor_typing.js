/* Run: cd app/src/main/assets && python3 -m http.server 8765 & ; NODE_PATH=$(npm root -g) node tools/test_editor_typing.js
   Quotes and brackets in the real editor page, typed key by key. */
const { chromium } = require('playwright');
let fails = 0; const ok = (c, m, d) => { console.log((c ? 'PASS ' : 'FAIL ') + m + (c ? '' : '  ' + JSON.stringify(d))); if (!c) fails++; };
(async () => {
  const b = await chromium.launch(), p = await b.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto((process.env.BASE || 'http://localhost:8765') + '/web/editor.html'); await p.waitForFunction(() => window.PyEditor);
  for (const [typed, want] of [["# don't stop", "# don't stop"], ["# it's Žofia's", "# it's Žofia's"], ["print('hi')", "print('hi')"], ['x = f"hi"', 'x = f"hi"'], ["rb'a'", "rb'a'"], ['f(', 'f()'], ["f'", "f''"], ['say("', 'say("")'], ["['a', 'b']", "['a', 'b']"], ["'''doc'''", "'''doc'''"]]) {
    await p.evaluate(() => PyEditor.setContent('')); await p.click('textarea'); await p.keyboard.type(typed);
    const got = await p.evaluate(() => document.querySelector('textarea').value); ok(got === want, typed, got);
  }
  ok(!errs.length, 'no errors', errs); await b.close(); process.exit(fails ? 1 : 0);
})();
