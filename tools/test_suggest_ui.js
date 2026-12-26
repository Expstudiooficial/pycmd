/* Word suggestions in the code editor, typed the way an impatient person types.
   Run: cd app/src/main/assets && python3 -m http.server 8792 &
        NODE_PATH=$(npm root -g) node tools/test_suggest_ui.js
   SHOTS=<folder> saves screenshots. */
'use strict';
const { chromium } = require('playwright');
const BASE = process.env.BASE || 'http://localhost:8792';
const SHOTS = process.env.SHOTS;
let failed = 0;
const ok = (cond, what, detail) => {
  if (!cond) failed++;
  console.log((cond ? 'PASS ' : 'FAIL ') + what + (cond || detail === undefined ? '' : '  ' + JSON.stringify(detail)));
};

const LIGHT = ':root{--bg:#FAFAF8;--fg:#1E2329;--surface:#F0F0EC;--outline:#C9CCD1;--gutter-bg:#F0F0EC;'
  + '--gutter-fg:#9AA1AB;--gutter-active:#0B6E4F;--caret:#0B6E4F;--current-line:rgba(11,110,79,.08);'
  + '--kw:#8250DF;--builtin:#0550AE;--str:#0B6E4F;--num:#953800;--comment:#6E7781;--def:#05677E;--self:#A40E26;--decorator:#8A6300}';

(async () => {
  const browser = await chromium.launch();

  async function open(options) {
    const context = await browser.newContext(options || { viewport: { width: 1100, height: 700 } });
    const page = await context.newPage();
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(e.message));
    await page.addInitScript(() => {
      window.sent = [];
      window.PyBridge = { onEditorChanged: (t) => window.sent.push(t), onCursorMoved() {}, onEditorReady() {} };
    });
    await page.goto(BASE + '/web/editor.html');
    await page.waitForFunction(() => window.PySuggest);
    await page.evaluate(() => localStorage.clear());
    return page;
  }

  const page = await open();
  const set = async (text, lang, at) => {
    await page.evaluate(([text, lang, at]) => {
      PyEditor.setLanguage(lang || 'python');
      PyEditor.setContent(text);
      const i = document.getElementById('input');
      i.focus();
      i.setSelectionRange(at === undefined ? text.length : at, at === undefined ? text.length : at);
      PySuggest.reindex();
    }, [text, lang, at]);
  };
  const value = () => page.$eval('#input', (i) => i.value);
  const caret = () => page.$eval('#input', (i) => i.selectionStart);
  const marked = () => page.$eval('#input', (i) => i.value.slice(0, i.selectionStart) + '|' + i.value.slice(i.selectionEnd));
  const shown = () => page.evaluate(() => {
    const row = document.getElementById('suggest');
    return row.hidden ? [] : Array.from(row.children, (b) => b.textContent);
  });
  const type = async (text) => { await page.keyboard.type(text); await page.waitForTimeout(20); };
  const press = async (key) => { await page.keyboard.press(key); await page.waitForTimeout(20); };
  const offers = async (text, lang) => { await set(text, lang); return page.evaluate(() => PySuggest.words()); };

  // -- the basics
  await set('');
  ok((await shown()).length === 0, 'nothing on an empty file');
  await type('pri');
  ok((await shown())[0] === 'print', 'print comes first', await shown());
  await press('Tab');
  ok(await marked() === 'print(|)', 'Tab takes it with the caret inside', await marked());
  ok((await shown()).length === 0, 'and the row goes', await shown());
  await page.waitForTimeout(200);
  ok(await page.evaluate(() => window.sent[window.sent.length - 1]) === 'print()', 'the host is told');
  await press('Control+z');
  ok(await value() === 'pri', 'one undo gives the typed word back', await value());
  await press('Escape');
  await press('Tab');
  ok(await value() === 'pri    ', 'with the row closed Tab indents as before', await value());

  await set('playerName = 1\n');
  await type('plname');
  await press('Tab');
  ok(await value() === 'playerName = 1\nplayerName', 'letters in order, taken', await value());
  await press('Control+z');
  await page.waitForTimeout(30);
  ok(await marked() === 'playerName = 1\nplname|', 'undo of a replaced word leaves the caret after it', await marked());

  await set('');
  await type('de');
  ok((await shown())[0] === 'def', 'def first', await shown());
  await press('Enter');
  ok(await value() === 'de\n' && (await shown()).length === 0, 'Enter is always a new line', await value());

  await set('def area():\n    return 1\n\ndef greet(name):\n    pass\n\n');
  await type('are');
  await press('Tab');
  ok((await marked()).endsWith('area()|'), 'a function with no arguments: caret after', await marked());
  await press('Enter');
  await type('gre');
  await press('Tab');
  ok((await marked()).endsWith('greet(|)'), 'with arguments: inside', await marked());
  await type(')');
  ok((await marked()).endsWith('greet()|'), 'and ) steps over the bracket', await marked());

  await set('value = 1\n(value)\n', 'python', 0);
  await type('pri');
  await press('Tab');
  ok((await value()).startsWith('print()value') === false, 'typing at the very start works', await value());

  await set('pri(x)', 'python', 3);
  await page.keyboard.type('n'); await page.waitForTimeout(20);
  await press('Tab');
  ok(await value() === 'print(x)', 'no second pair when a bracket follows', await value());

  await set('hello_world = 1\n');
  await type('xx');
  await page.keyboard.press('Shift+Home');
  await type('hel');
  ok((await shown())[0] === 'hello_world', 'typing over a selection', await shown());
  await press('Tab');
  ok(await value() === 'hello_world = 1\nhello_world', 'and taking it', await value());
  await page.keyboard.press('Shift+Home'); await page.waitForTimeout(20);
  ok((await shown()).length === 0, 'a selection shows nothing');

  await set('alpha = 1\nalphabet = 2\n');
  await type('alp');
  await press('ArrowUp');
  ok(await caret() < 23 && (await shown()).length === 0, 'arrows move the caret when the row just appeared', await marked());

  await set('alpha = 1\nalphabet = 2\n');
  await press('Control+Space');
  ok((await shown()).length > 3, 'Ctrl+Space opens it with nothing typed', await shown());
  await set('alpha = 1\nalphabet = 2\n');
  await type('alp');
  await press('Control+Space');
  const two = (await shown())[1];
  await press('ArrowDown');
  await press('Tab');
  ok((await value()).endsWith('\n' + two), 'after Ctrl+Space the arrows choose', await value());

  await set('');
  await type('pri');
  await press('Escape');
  ok((await shown()).length === 0 && await value() === 'pri', 'Escape closes');
  await type('n');
  ok((await shown()).length > 0, 'and typing opens it again');

  // -- fuzzy, order
  ok((await offers('randint_count = 1\nrdc')).includes('randint_count'), 'letters in order');
  ok((await offers('def far_total():\n    pass\n' + 'x = 1\n'.repeat(200) + 'near_total = 1\n' + 'total = 0\nn')).indexOf('near_total') >= 0, 'near names are there');
  const order = await offers('item_far = 1\n' + '# pad\n'.repeat(200) + 'item_near = 1\nite');
  ok(order[0] === 'item_near', 'the near one first', order);
  ok((await offers('def f(width, height):\n    wid'))[0] === 'width', 'parameters');
  ok((await offers('import random as rnd\nrn'))[0] === 'rnd', 'imports');

  const plain = await offers('pri');
  ok(plain.join() === 'print', 'no scattered guesses among built-ins', plain);

  // -- after a dot
  let got = await offers('import random\nrandom.');
  ok(got.includes('randint') && got.includes('choice'), 'random. members', got);
  got = await offers('import random as r\nr.ran');
  ok(got.includes('randint') && got.includes('random'), 'through an alias', got);
  got = await offers('import os\nos.path.j');
  ok(got[0] === 'join', 'os.path', got);
  ok((await offers('name = "Ann"\nname.up'))[0] === 'upper', 'a string');
  ok((await offers('xs = []\nxs.app'))[0] === 'append', 'a list');
  ok((await offers('d = {"a": 1}\nd.it'))[0] === 'items', 'a dict');
  ok((await offers('s = set()\ns.ad'))[0] === 'add', 'a set');
  ok((await offers('with open("a") as f:\n    f.readl')).includes('readline'), 'a file');
  ok((await offers('import turtle\nt = turtle.Turtle()\nt.forw'))[0] === 'forward', 'a turtle');
  ok((await offers('from datetime import datetime\ndatetime.no'))[0] === 'now', 'a class imported by name');
  ok((await offers('"a,b".spl'))[0] === 'split', 'a string written out');
  got = await offers('player.health = 3\nplayer.hurt()\nother.hidden = 1\nplayer.h');
  ok(got[0] !== 'hidden' && got.includes('health') && got.includes('hurt'), 'unknown thing: its attributes first', got);
  got = await offers('class A:\n    def __init__(self):\n        self.score = 0\n    def show(self):\n        self.s');
  ok(got.includes('score') && got.includes('show'), 'self.', got);
  ok((await offers('x = 3.')).length === 0, 'not after a number');
  await set('import random\n');
  await type('random.cho');
  await press('Tab');
  ok((await marked()).endsWith('random.choice(|)'), 'taking a member', await marked());
  await set('import random\n');
  await type('random.rando');
  await press('Tab');
  ok((await marked()).endsWith('random.random()|'), 'random.random() closes itself', await marked());
  await set('');
  await type('from random import randi');
  await press('Tab');
  ok((await value()).endsWith('import randint'), 'no brackets in an import', await value());
  await set('');
  await type('import tur');
  ok((await shown())[0] === 'turtle', 'module names', await shown());
  await set('def go():\n    pass\n');
  await type('onclick(g');
  await press('Tab');
  ok((await value()).endsWith('onclick(go)'), 'a callback is handed over, not called', await value());
  await set('');
  await type('x: in');
  await press('Tab');
  ok((await value()).endsWith('x: int'), 'a type is not called', await value());

  // -- comments and strings
  ok((await offers('value = 1\n# val')).length === 0, 'not in a comment');
  ok((await offers('value = 1\ns = "val'))[0] === 'value', 'a name inside a string');
  ok((await offers('value = 1\ns = "va')).length === 0, 'but from three letters');
  ok((await offers('s = "pri')).length === 0, 'and only names of the file');
  ok((await offers('x = """\n# not a comment\n"""\npri'))[0] === 'print', 'after a triple string');
  ok((await offers('value = 1\nx = """\nhello # pri')).length === 0, 'inside a triple string');
  ok((await offers('value = 1\ns = f"{val'))[0] === 'value', 'code in an f-string');
  ok((await offers('s = "#"\npri'))[0] === 'print', 'a # in a string is no comment');
  await set('total = 1\ns = "');
  await type('tot');
  await press('Tab');
  ok((await value()).endsWith('"total'), 'taken inside a string without brackets', await value());

  // -- hostile and odd names
  got = await offers('café_au_lait = 1\nnaïve = 2\ncaf');
  ok(got[0] === 'café_au_lait', 'accents', got);
  await press('Control+Space'); await press('Tab');
  await set('привет = 1\n# 🎈🎈\ns = "🎈"; при');
  await press('Control+Space'); await press('Tab');
  ok((await value()).endsWith('🎈"; привет'), 'emoji before it stay whole', await value());
  const long = 'n' + 'very_long_'.repeat(7) + 'name';
  await page.setViewportSize({ width: 360, height: 640 });
  await set(long + ' = 1\n');
  await type('nve');
  const box = await page.$eval('#suggest button', (b) => ({ w: b.offsetWidth, h: b.offsetHeight }));
  ok(box.w <= 360 * 0.75 + 1 && box.h >= 40, 'a very long name is cut, 40px high', box);
  await page.setViewportSize({ width: 1100, height: 700 });
  await set('<img src=x onerror=alert(1)> = 1\n', 'text');
  await type('img');
  ok(await page.$$eval('#suggest img', (n) => n.length) === 0, 'names are text, never markup');
  ok((await offers('zq')).length === 0, 'no names at all: no row');

  // -- switching documents
  await set('pineapple = 1\n');
  await type('pin');
  ok((await shown()).includes('pineapple'), 'row open');
  await page.evaluate(() => PyEditor.setContent('other = 2\n', 7));
  ok((await shown()).length === 0, 'a new document closes it');
  await press('Control+End');
  await type('pin');
  await page.waitForTimeout(100);
  ok(!(await shown()).includes('pineapple'), 'and forgets the old names', await shown());
  await set('pineapple = 1\n');
  await type('pin');
  await page.evaluate(() => PyEditor.setLanguage('javascript'));
  ok((await shown()).length === 0, 'setLanguage closes it');
  await set('abcdef = 1\n');
  await type('abc');
  await page.click('#input', { position: { x: 20, y: 15 } });
  await page.waitForTimeout(30);
  ok((await shown()).length === 0, 'moving the caret closes it');

  // -- other languages
  got = await offers('function move(x) { }\nmov', 'javascript');
  ok(got[0] === 'move', 'javascript function', got);
  ok((await offers('cons', 'javascript'))[0] === 'const', 'javascript keywords');
  ok((await offers('Math.flo', 'javascript'))[0] === 'floor', 'Math.');
  ok((await offers('console.lo', 'javascript'))[0] === 'log', 'console.');
  ok((await offers('const a = [1];\na.pu', 'javascript'))[0] === 'push', 'an array');
  ok((await offers('// cons', 'javascript')).length === 0, 'a javascript comment');
  ok((await offers('/* a\n cons', 'javascript')).length === 0, 'a block comment');
  ok((await offers('<di', 'html'))[0] === 'div', 'html tags');
  ok((await offers('<div cla', 'html'))[0] === 'class', 'html attributes');
  ok((await offers('<p>di', 'html')).length === 0, 'not in the text of a page');
  ok((await offers('<style>\np { colo', 'html'))[0] === 'color', 'css inside html');
  ok((await offers('<script>\ncons', 'html'))[0] === 'const', 'javascript inside html');
  ok((await offers('p {\n  marg', 'css'))[0] === 'margin', 'css property');
  ok((await offers('p {\n  display: fl', 'css'))[0] === 'flex', 'css value');
  ok((await offers('package main\nfu', 'go'))[0] === 'func', 'go');
  ok((await offers('fn main() { let count = 1; cou', 'rust'))[0] === 'count', 'rust');
  ok((await offers('SEL', 'sql'))[0] === 'select', 'sql, whatever the capitals');

  // -- an Android keyboard: composing, no usable keys
  const cdp = await page.context().newCDPSession(page);
  const compose = async (text) => {
    await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await page.waitForTimeout(20);
  };
  await set('');
  await page.evaluate(() => { window.events = []; ['compositionstart', 'compositionend'].forEach((n) => document.getElementById('input').addEventListener(n, () => window.events.push(n))); });
  await compose('p'); await compose('pr'); await compose('pri');
  ok((await shown())[0] === 'print', 'suggestions while composing', await shown());
  await page.click('#suggest button >> nth=0');
  await page.waitForTimeout(50);
  ok(await marked() === 'print(|)', 'tapping one mid-composition', await marked());
  ok(await page.$eval('#highlight-code', (c) => c.textContent) === 'print()', 'and the colours catch up', await page.$eval('#highlight-code', (c) => c.textContent));
  await compose('he'); await cdp.send('Input.insertText', { text: 'he' }); await page.waitForTimeout(30);
  ok(await value() === 'print(he)', 'the keyboard carries on in the right place', await value());

  // -- the last line of a long file, plain and wrapped, on a small screen
  await page.setViewportSize({ width: 360, height: 300 });
  for (const wrap of [false, true]) {
    await set('x = 1\n'.repeat(60) + 'long_name = "' + 'w'.repeat(wrap ? 200 : 5) + '"\n');
    await page.evaluate((on) => { PyEditor.setWrap(on); }, wrap);
    await type('long');
    const gap = await page.evaluate(() => document.getElementById('suggest').getBoundingClientRect().top
      - (PyEditorCore.caretBottom() - document.getElementById('surface').scrollTop));
    ok(gap >= 0, 'the last line stays above the row' + (wrap ? ', wrapped' : ''), gap);
  }
  await page.evaluate(() => PyEditor.setWrap(false));
  await page.setViewportSize({ width: 1100, height: 700 });

  // -- impatient: random keys, never a page error, never a lost letter
  await set('import random\nimport os\nclass A:\n    pass\n');
  const keys = ['a', 'r', 'an', 'do', 'm', '.', '.', ' ', '=', '"', "'", '(', ')', '[', '#', ':', 'é', '🎈', 'os', 'self'];
  const acts = ['Tab', 'Enter', 'Backspace', 'Escape', 'ArrowLeft', 'ArrowUp', 'Control+z', 'Control+Space', 'Shift+Home', 'Home', 'End'];
  let seed = 7;
  const roll = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let i = 0; i < 600; i++) {
    if (roll(3)) await page.keyboard.type(keys[roll(keys.length)]);
    else await page.keyboard.press(acts[roll(acts.length)]);
  }
  await page.waitForTimeout(300);
  ok(await page.evaluate(() => document.getElementById('highlight-code').textContent === document.getElementById('input').value), 'after 600 random keys the colours still match the text');

  // -- off, and remembered
  await set('');
  await page.evaluate(() => PyEditor.setSuggest(false));
  await type('pri');
  ok((await shown()).length === 0, 'off');
  await press('Tab');
  ok(await value() === 'pri    ', 'Tab is Tab when off', await value());
  await page.reload();
  await page.waitForFunction(() => window.PySuggest);
  ok(await page.evaluate(() => PyEditor.getSuggest()) === false, 'remembered');
  await page.evaluate(() => PyEditor.setSuggest(true));

  // -- speed: 5,000 lines
  const lines = [];
  for (let i = 0; i < 1250; i++) {
    lines.push('def thing_' + i + '(value_' + i + '):', '    label = "row ' + i + '"  # note', '    return value_' + i + ' + ' + i, '');
  }
  const big = lines.join('\n') + '\nimport random\n';
  await set(big);
  const times = await page.evaluate(() => {
    const i = document.getElementById('input');
    const out = {};
    let t = performance.now();
    PySuggest.reindex();
    out.index = performance.now() - t;
    for (const [key, tail, at] of [['end', 'thi', null], ['member', 'random.ran', null], ['dot', 'label.', null], ['middle', 'val', 10000]]) {
      const base = i.value;
      const where = at === null ? base.length : base.indexOf('\n\n', at) + 1;
      i.value = base.slice(0, where) + tail + base.slice(where);
      i.setSelectionRange(where + tail.length, where + tail.length);
      const all = [];
      for (let n = 0; n < 30; n++) { t = performance.now(); PySuggest.words(); all.push(performance.now() - t); }
      all.sort((a, b) => a - b);
      out[key] = all[15];
      out[key + 'Count'] = PySuggest.words().length;
      i.value = base;
    }
    return out;
  });
  console.log('     5,000 lines: index ' + times.index.toFixed(1) + ' ms (idle); per letter: end '
    + times.end.toFixed(2) + ', member ' + times.member.toFixed(2) + ', after dot ' + times.dot.toFixed(2) + ', middle ' + times.middle.toFixed(2) + ' ms');
  ok(times.endCount && times.memberCount && times.dotCount && times.middleCount, 'all four found something', times);
  ok(Math.max(times.end, times.member, times.dot, times.middle) < 8, 'a few milliseconds per letter', times);
  ok(page.errors.length === 0, 'no page errors', page.errors);

  // -- a phone, by touch, in both themes; and a PC
  const sample = 'import random\n\nplayer_score = 0\n\ndef add_points(amount):\n    global player_score\n    player_score += amount\n\n'
    + 'for turn in range(5):\n    add_points(random.randint(1, 6))\n\n';
  for (const [name, options] of [
    ['phone', { viewport: { width: 360, height: 420 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }],
    ['pc', { viewport: { width: 1100, height: 600 } }]]) {
    for (const theme of ['dark', 'light']) {
      const p = await open(options);
      if (theme === 'light') await p.addStyleTag({ content: LIGHT });
      await p.evaluate((text) => {
        PyEditor.setLanguage('python');
        PyEditor.setContent(text + '\n'.repeat(12));
        const i = document.getElementById('input');
        i.focus();
        i.setSelectionRange(text.length, text.length);
      }, sample);
      await p.keyboard.type('p');
      await p.waitForTimeout(60);
      const where = () => p.evaluate(() => {
        const row = document.getElementById('suggest').getBoundingClientRect();
        return { row: row.top, line: PyEditorCore.caretBottom() - document.getElementById('surface').scrollTop,
          scroll: document.getElementById('surface').scrollTop };
      });
      let at = await where();
      ok(at.line <= at.row, name + ' ' + theme + ': the typed line is above the row', at);
      const scroll = at.scroll;
      await p.keyboard.type('lay');
      await p.waitForTimeout(60);
      at = await where();
      ok(at.scroll === scroll, name + ' ' + theme + ': the text does not jump per letter', [scroll, at.scroll]);
      if (SHOTS) await p.screenshot({ path: SHOTS + '/' + name + '-' + theme + '.png' });
      if (name === 'phone') {
        await p.tap('#suggest button >> text="player_score"');
        await p.waitForTimeout(30);
        ok(await p.evaluate(() => document.activeElement.id) === 'input', theme + ': a tap keeps the keyboard');
        ok(await p.$eval('#input', (i) => i.value.includes('\nplayer_score\n')), theme + ': and takes the word');
        await p.keyboard.type(' = random.');
        await p.waitForTimeout(60);
        if (SHOTS) await p.screenshot({ path: SHOTS + '/' + name + '-' + theme + '-dot.png' });
        const before = await p.$eval('#input', (i) => i.value);
        const touch = await p.context().newCDPSession(p);
        const y = await p.$eval('#suggest', (r) => r.getBoundingClientRect().top + 22);
        await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 300, y }] });
        for (let x = 285; x >= 90; x -= 15) {
          await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
          await p.waitForTimeout(16);
        }
        await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await p.waitForTimeout(300);
        ok(await p.$eval('#suggest', (r) => r.scrollLeft) > 50, theme + ': the row scrolls under a finger');
        ok(await p.$eval('#input', (i) => i.value) === before, theme + ': scrolling takes nothing');
      }
      ok(p.errors.length === 0, name + ' ' + theme + ': no page errors', p.errors);
      await p.context().close();
    }
  }

  await browser.close();
  console.log(failed ? failed + ' FAILED' : 'all passed');
  process.exit(failed ? 1 : 0);
})();
