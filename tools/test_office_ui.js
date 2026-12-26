/* Office tab UI test: NODE_PATH=$(npm root -g) node tools/test_office_ui.js
   Serves app/src/main/assets, stubs the app bridge, exercises every tool, checks for page/console errors. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..', 'app', 'src', 'main', 'assets');
const SHOTS = process.env.SHOTS || '/tmp/claude-0/-home-user-space-dodge-1-0/d4abfd6f-bc3d-50d5-a3d5-dd5aa8b3d5cb/scratchpad';
const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': f.endsWith('.html') ? 'text/html' : f.endsWith('.js') ? 'text/javascript' : 'application/octet-stream' }); r.end(b); } }); });
let pass = 0, fail = 0; const errors = [];
function ok(c, m) { if (c) { pass++; console.log('PASS ' + m); } else { fail++; console.log('FAIL ' + m); } }
(async () => {
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const URL = 'http://127.0.0.1:' + srv.address().port + '/web/tools/office.html';
  const br = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const store = {}, saves = [];
  const ctx = await br.newContext({ viewport: { width: 1100, height: 800 } });
  await ctx.exposeFunction('__storeGet', () => JSON.stringify(store));
  await ctx.exposeFunction('__storePut', (s) => { Object.assign(store, JSON.parse(s)); });
  await ctx.exposeFunction('__save', (n, p, b) => { saves.push({ n, len: p.length, b }); });
  await ctx.addInitScript(() => {
    window.PyTool = { agent: async (c, b) => { if (c === 'store_get') return { ok: true, data: JSON.parse(await window.__storeGet()) }; if (c === 'store_put') { await window.__storePut(JSON.stringify(b.items)); return { ok: true }; } return { ok: false }; },
      save: async (n, p, b) => { await window.__save(n, p, b); return { ok: true, path: 'tools/' + n }; } };
    window.__printed = 0; window.print = () => { window.__printed++; };
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  await page.goto(URL); await page.waitForSelector('.tg .tc');
  const wait = ms => page.waitForTimeout(ms);
  const btn = (t, o) => page.locator('button', { hasText: t, ...(o || {}) }).first();
  const home = async () => { await page.click('#bHome'); await page.waitForSelector('.tg'); };
  const card = async n => { await home(); await page.locator('.tc', { hasText: n }).first().click(); await wait(150); };
  const dialogOk = async () => { await page.locator('.dl .bt .p').click(); await wait(80); };
  const png = (w, h, c) => page.evaluate(([w, h, c]) => { const k = document.createElement('canvas'); k.width = w; k.height = h; const x = k.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, w, h); x.fillStyle = '#fff'; x.fillRect(w / 4, h / 4, w / 2, h / 2); return k.toDataURL('image/png').split(',')[1]; }, [w, h, c]);
  const setFile = async (b64, name, type) => page.setInputFiles('#fin', { name, mimeType: type, buffer: Buffer.from(b64, 'base64') });

  const cards = await page.locator('.tg .tc').count(); ok(cards >= 14, 'home shows ' + cards + ' tool cards');

  /* Quill */
  await card('Quill'); await page.waitForSelector('.paper[contenteditable]');
  await page.click('.paper[contenteditable]'); await page.keyboard.press('Control+A'); await page.keyboard.type('Hello world. Hello again.');
  await page.keyboard.press('Control+A'); await btn('B', { has: page.locator('b') }).click(); await btn('H2').click();
  await page.keyboard.press('Control+End');
  await btn('• List').click(); await page.keyboard.type('item one');
  await page.locator('.qtabs button', { hasText: 'Insert' }).click(); await btn('▦').click(); await dialogOk(); ok(await page.locator('.paper table').count() === 1, 'Quill: table inserted');
  await btn('🖼').click(); await setFile(await png(1600, 900, '#36c'), 'a.png', 'image/png'); await wait(500);
  ok(await page.locator('.paper img').count() === 1, 'Quill: image inserted');
  await page.locator('.qtabs button', { hasText: 'Home' }).click(); await btn('🔍').click(); await page.fill('.tb input.f', 'Hello'); await page.fill('.tb input.r', 'Howdy'); await page.click('.tb .a'); await wait(100);
  ok((await page.locator('.paper').innerText()).includes('Howdy'), 'Quill: replace all');
  ok(/\d+ words/.test(await page.locator('.mut', { hasText: 'words' }).first().innerText()), 'Quill: word count');
  await page.selectOption('select:has(option[value=docx])', 'docx'); await wait(200);
  const dx = saves.find(s => /\.docx$/.test(s.n)); ok(dx && dx.b && dx.len > 500, 'Quill: .docx exported');
  await btn('💾 Save to device').click(); await wait(100); ok(saves.some(s => /\.qdoc$/.test(s.n)), 'Quill: saved to device (.qdoc)');
  await btn('📄 PDF').click(); await wait(100); ok(await page.evaluate(() => window.__printed) >= 1, 'Quill: PDF -> print called');
  await wait(4300);
  /* cloud limit */
  await page.evaluate(() => { const e = document.querySelector('.paper[contenteditable]'); e.innerHTML = '<p>' + 'x'.repeat(520000) + '</p>'; e.dispatchEvent(new Event('input')); }); await wait(700);
  await btn('☁ Cloud').click(); ok((await page.locator('.dl').innerText()).includes('Too big'), 'Quill: over 500 KB: cloud warning shown'); await page.locator('.dl button', { hasText: 'Close' }).click();
  await page.evaluate(() => { const e = document.querySelector('.paper[contenteditable]'); e.innerHTML = '<h1>Small</h1><p>tiny</p>'; e.dispatchEvent(new Event('input')); }); await wait(700);
  await btn('☁ Cloud').click(); await wait(100); ok(await page.locator('.toast').innerText().then(t => /Marked for cloud/.test(t)), 'Quill: small doc cloud-marked');
  await page.screenshot({ path: SHOTS + '/office-quill.png' });

  /* Cells */
  await card('Cells'); await page.waitForSelector('table.g');
  const cell = (r, c) => page.locator(`td[data-r="${r}"][data-c="${c}"]`);
  const setCell = async (r, c, v) => { await cell(r, c).click(); await page.fill('#fx', v); await page.keyboard.press('Enter'); await wait(40); };
  const txt = async (r, c) => (await cell(r, c).innerText()).trim();
  ok((await txt(1, 3)).includes('15'), 'Cells: starter formula =B2*C2 -> ' + await txt(1, 3));
  await setCell(5, 1, '=SUM(B2:B3)+MAX(1,2,3)'); ok(await txt(5, 1) === '16', 'Cells: SUM+MAX = ' + await txt(5, 1));
  await setCell(5, 2, '=IF(B2>5,"big","small")'); ok(await txt(5, 2) === 'big', 'Cells: IF');
  await setCell(5, 3, '=ROUND(AVG(B2:B3)/3,2)'); ok(await txt(5, 3) === '2.17', 'Cells: ROUND/AVG = ' + await txt(5, 3));
  await setCell(6, 0, '=A7+1'); ok(await txt(6, 0) === '#CYCLE!' || (await txt(6, 0)).startsWith('#'), 'Cells: error shown ' + await txt(6, 0));
  await setCell(6, 1, '=COUNT(B2:B3)&" x"'); ok(await txt(6, 1) === '2 x', 'Cells: COUNT & concat');
  await setCell(7, 0, '=1/0'); ok(await txt(7, 0) === '#DIV/0!', 'Cells: #DIV/0!');
  await cell(2, 1).click(); await page.selectOption('select:has(option[value=pct])', 'pct'); ok((await txt(2, 1)).includes('%'), 'Cells: percent format');
  const rtab = async t => { await page.click('.rtabs button[data-tab="' + t + '"]'); await wait(40) };   // Cells 11: Home / Insert / Formulas / Data / View
  await rtab('insert'); await page.click('.tb[data-tab="insert"] button[title="Insert row below"]'); await rtab('data'); await btn('A→Z').click(); await wait(100);
  await rtab('insert'); await btn('📈 Chart').click(); await page.fill('#cr', 'A1:B3'); await page.click('#cd'); await wait(100);
  const nonblank = await page.evaluate(() => { const c = document.querySelector('.card canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 40) if (d[i] < 250) n++; return n; }); ok(nonblank > 50, 'Cells: bar chart drawn (' + nonblank + ')');
  for (const t of ['line', 'pie']) { await page.selectOption('#ct', t); await wait(50); }
  await rtab('data'); await btn('⬇ CSV').click(); await wait(100); ok(saves.some(s => /\.csv$/.test(s.n)), 'Cells: CSV export');
  await btn('⬆ CSV').click(); await setFile(Buffer.from('a,b\n1,2\n3,4\n').toString('base64'), 'x.csv', 'text/csv'); await wait(200); ok(await txt(1, 1) === '2', 'Cells: CSV import');
  await page.screenshot({ path: SHOTS + '/office-cells.png' });

  /* Deck */
  await card('Deck'); await page.waitForSelector('.stage');
  await btn('＋ Slide').click(); await btn('T Text').click(); await page.fill('#ptx', 'Slide two text'); await btn('▭').click(); await btn('◯').click();
  await btn('🖼').click(); await setFile(await png(800, 600, '#c33'), 'p.png', 'image/png'); await wait(500);
  ok(await page.locator('.stagew .el').count() >= 4, 'Deck: text, shapes and image added (' + await page.locator('.stagew .el').count() + ')');
  const lastEl = page.locator('.stagew .el').last(); const box = await lastEl.boundingBox(); await page.mouse.move(box.x + 10, box.y + 10); await page.mouse.down(); await page.mouse.move(box.x + 80, box.y + 50, { steps: 4 }); await page.mouse.up();
  const nb = await page.locator('.stagew .el').last().boundingBox(); ok(Math.abs(nb.x - box.x) > 20, 'Deck: element dragged');
  await page.selectOption('select:has(option:text-is("Theme: Forest"))', '2'); await wait(100);
  await page.locator('.thm').first().click(); await btn('▶ Present').click(); await page.waitForSelector('.pres'); await page.keyboard.press('ArrowRight'); await wait(50);
  ok(await page.locator('.pres .el').count() >= 3, 'Deck: present mode + arrow nav'); await page.keyboard.press('Escape'); ok(await page.locator('.pres').count() === 0, 'Deck: Esc leaves present');
  await btn('PNG').first().click(); await wait(600); ok(saves.some(s => /slide\d+\.png$/.test(s.n) && s.b), 'Deck: slide PNG exported');
  await page.screenshot({ path: SHOTS + '/office-deck.png' });

  /* PDF Press */
  await card('PDF Press'); await page.waitForSelector('#pf'); ok(await page.locator('#pf option').count() >= 3, 'PDF Press: lists files');
  const pr0 = await page.evaluate(() => window.__printed); await page.click('#pp'); await wait(100); ok(await page.evaluate(() => window.__printed) > pr0, 'PDF Press: print called'); await wait(4300);

  /* Outline */
  await card('Outline'); await page.waitForSelector('.nd input');
  await page.locator('.nd input').first().click(); await page.keyboard.press('End'); await page.keyboard.press('Enter'); await page.keyboard.type('New sibling'); await page.keyboard.press('Tab'); await wait(80);
  ok(await page.locator('.nd input[value="New sibling"], .nd input').count() >= 4, 'Outline: add + indent');
  await page.locator('.nt').first().click(); await page.locator('textarea').first().fill('a note'); await btn('Collapse all').click(); await btn('Expand all').click(); await btn('⬇ .md').click(); await wait(100); ok(saves.some(s => /\.md$/.test(s.n)), 'Outline: .md export');

  /* Planner */
  await card('Planner'); await page.waitForSelector('.cal');
  const now = new Date(); const hh = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
  await page.fill('#et', 'Team call'); await page.fill('#etm', hh); await page.selectOption('#erm', '0'); await page.click('#ea'); await wait(150);
  ok(await page.locator('.alert', { hasText: 'Team call' }).count() === 1, 'Planner: reminder alert shown'); ok(await page.locator('.cal .ev').count() >= 1, 'Planner: event on calendar');
  await page.fill('#tt', 'Buy milk'); await page.fill('#td', '2020-01-01'); await page.click('#ta'); ok(await page.locator('.alert', { hasText: 'Buy milk' }).count() === 1, 'Planner: overdue task alert');
  await page.locator('[data-tk]').first().check(); await page.click('#ics'); await wait(100); const ics = saves.find(s => /\.ics$/.test(s.n)); ok(!!ics, 'Planner: .ics export'); await page.click('#nm'); await page.click('#pm');

  /* Boxes */
  await card('Boxes'); await page.waitForSelector('canvas');
  await btn('▭ Box').click(); await page.fill('.ai', 'Third'); await dialogOk();
  const cb = await page.locator('canvas').boundingBox(); await page.mouse.click(cb.x + cb.width * .48, cb.y + cb.width * .075); await btn('🔗 Link').click(); await page.mouse.click(cb.x + cb.width * .48, cb.y + cb.width * .48);
  await page.mouse.move(cb.x + cb.width * .48, cb.y + cb.width * .48); await page.mouse.down(); await page.mouse.move(cb.x + cb.width * .7, cb.y + cb.width * .5, { steps: 3 }); await page.mouse.up();
  await page.mouse.dblclick(cb.x + cb.width * .48, cb.y + cb.width * .075); await page.waitForSelector('.ai'); await page.fill('.ai', 'Begin'); await dialogOk();
  await btn('⬇ PNG').click(); await wait(100); ok(saves.some(s => /\.png$/.test(s.n) && !/slide/.test(s.n) && !/chart/.test(s.n)), 'Boxes: PNG export');
  await page.screenshot({ path: SHOTS + '/office-boxes.png' });

  /* Survey */
  await card('Survey'); await page.waitForSelector('.q');
  await btn('＋ Add question').click(); await page.locator('.qq').last().fill('Comments'); await page.locator('.qt').last().selectOption('long');
  await btn('▶ Fill in').click(); await page.locator('.q input.a').first().fill('Ann'); await page.locator('.q input[type=radio][value="4"]').check(); await page.locator('.q input[type=radio][value="Green"]').check(); await page.locator('.q textarea.a').fill('nice'); await page.click('#sub'); await wait(100);
  await btn('▶ Fill in').click(); await page.click('#sub'); ok((await page.locator('.toast').innerText()).includes('required'), 'Survey: required validation');
  await btn('📊 Results').click(); ok((await page.locator('.card h2').first().innerText()).startsWith('1 response'), 'Survey: results counted'); await btn('⬇ CSV').click(); await wait(100); ok(saves.some(s => /answers\.csv$/.test(s.n)), 'Survey: CSV export');

  /* People */
  await card('People'); await page.waitForSelector('.card');
  await btn('＋ Contact').click(); const ins = page.locator('.dl input'); await ins.nth(0).fill('Zoe Test'); await ins.nth(1).fill('+1 555'); await ins.nth(2).fill('z@x.org'); await dialogOk();
  await btn('⬆ Import').click(); await setFile(Buffer.from('BEGIN:VCARD\nVERSION:3.0\nFN:Bob Card\nTEL:123\nEND:VCARD\n').toString('base64'), 'b.vcf', 'text/vcard'); await wait(200);
  ok(await page.locator('.fl').count() === 2, 'People: add + vCard import'); await btn('⬇ vCard').click(); await wait(100); ok(saves.some(s => /\.vcf$/.test(s.n) && s.len > 50), 'People: vCard export');

  /* Markdown */
  await card('Markdown'); await page.waitForSelector('textarea.mono');
  await page.fill('textarea.mono', '# Title\n\n**bold** and `code` [x](https://a.b)\n\n1. one\n2. two\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>'); await wait(100);
  ok(await page.locator('.paper h1').count() === 1 && await page.locator('.paper table').count() === 1 && await page.locator('.paper ol li').count() === 2, 'Markdown: live preview renders'); ok(await page.locator('.paper script').count() === 0, 'Markdown: html escaped');
  await btn('⬇ .html').click(); await wait(100); ok(saves.some(s => /\.html$/.test(s.n)), 'Markdown: export html');

  /* Records */
  await card('Records'); await page.waitForSelector('table.t');
  ok(await page.locator('tr[data-r]').count() === 2, 'Records: starter rows'); await btn('＋ Record').click(); const ri = page.locator('.dl input,.dl select'); await ri.nth(0).fill('Third item'); await ri.nth(3).fill('30'); await dialogOk();
  ok(await page.locator('tr[data-r]').count() === 3, 'Records: record added'); await page.locator('input[placeholder="Search all…"]').fill('third'); ok(await page.locator('tr[data-r]').count() === 1, 'Records: search filter');
  await page.locator('input[placeholder="Search all…"]').fill(''); await page.locator('th[data-f]').nth(3).click(); await btn('⚙ Fields').click(); await btn('＋ Field').click(); await dialogOk(); ok(await page.locator('th[data-f]').count() === 5, 'Records: field added');
  await btn('⬇ CSV').click(); await wait(100); ok(saves.some(s => /\.csv$/.test(s.n)), 'Records: CSV export');

  /* Workbench */
  await card('Workbench'); await page.waitForSelector('#v');
  await page.fill('#v', '5'); await page.selectOption('#a', 'km'); await page.selectOption('#b', 'mile'); await wait(50); ok((await page.locator('#r').innerText()).includes('3.1068'), 'Workbench: 5 km = ' + await page.locator('#r').innerText());
  await page.selectOption('#c', 'Temperature'); await page.selectOption('#a', '°C'); await page.selectOption('#b', '°F'); await page.fill('#v', '100'); ok((await page.locator('#r').innerText()).includes('212'), 'Workbench: 100C = 212F');
  await btn('Currency').click(); await page.fill('#v', '100'); await page.selectOption('#a', 'USD'); await page.selectOption('#b', 'EUR'); ok((await page.locator('#r').innerText()).includes('92'), 'Workbench: currency');
  await btn('Numbers').click(); ok((await page.locator('#o').innerText()).includes('FF'), 'Workbench: hex'); await btn('Dates').click(); await page.fill('#d1', '2024-01-01'); await page.fill('#d2', '2024-03-01'); ok((await page.locator('#df').innerText()).includes('60 days'), 'Workbench: date diff');
  await btn('Calculator').click(); await page.fill('#e', '(12+8)*3/4+sqrt(81)+50%'); await page.click('#g'); ok((await page.locator('#r').innerText()).trim() === '24.5', 'Workbench: calc = ' + await page.locator('#r').innerText());

  /* Snippet Vault */
  await card('Snippet Vault'); await page.waitForSelector('#vs');
  await page.locator('#vs input').first().fill('Sam'); ok((await page.locator('#o').innerText()).includes('Sam'), 'Vault: variable filled'); ok(!/\{\{date\}\}/.test(await page.locator('#o').innerText()), 'Vault: {{date}} auto'); await page.click('#c'); await page.click('#s'); await wait(100); ok(saves.some(s => /\.txt$/.test(s.n)), 'Vault: save as file');

  /* CV */
  await card('CV Studio'); await page.waitForSelector('.cv');
  await page.fill('input[data-k=name]', 'Pat Lee'); await page.selectOption('#tp', 'modern'); ok((await page.locator('.two .cv').innerText()).includes('Pat Lee') && await page.locator('.cv.modern').count() === 1, 'CV: live preview + sidebar layout');
  await btn('📄 PDF').click(); await wait(100); await wait(4300); await page.screenshot({ path: SHOTS + '/office-cv.png' });

  /* Reel */
  await card('Reel'); await page.waitForSelector('canvas');
  const webm = await page.evaluate(async () => { try { const c = document.createElement('canvas'); c.width = 320; c.height = 180; const x = c.getContext('2d'); const s = c.captureStream(15), mr = new MediaRecorder(s, { mimeType: 'video/webm' }), ch = []; mr.ondataavailable = e => ch.push(e.data); const done = new Promise(r => mr.onstop = r); mr.start(100); let n = 0; const iv = setInterval(() => { x.fillStyle = `hsl(${n * 20},80%,50%)`; x.fillRect(0, 0, 320, 180); n++; }, 60); await new Promise(r => setTimeout(r, 1800)); clearInterval(iv); mr.stop(); await done; const b = new Blob(ch, { type: 'video/webm' }); const ab = new Uint8Array(await b.arrayBuffer()); let s2 = ''; for (const v of ab) s2 += String.fromCharCode(v); return btoa(s2); } catch (e) { return ''; } });
  await btn('＋ Video / image').click(); await setFile(await png(640, 360, '#2a6'), 'pic.png', 'image/png'); await wait(500);
  ok(await page.locator('.thm').count() === 1, 'Reel: image clip added');
  if (webm) { await btn('＋ Video / image').click(); await setFile(webm, 'clip.webm', 'video/webm'); await wait(1500); ok(await page.locator('.thm').count() === 2, 'Reel: video clip added (webm ' + webm.length + ' b64)'); } else console.log('NOTE no MediaRecorder here: video import skipped');
  await page.locator('.thm').first().click(); await page.fill('#du2', '2'); await page.selectOption('#tt', 'fade').catch(() => {}); 
  await btn('T Title').click(); await page.locator('.q .a').first().fill('My title');
  await page.locator('.thm').first().click(); await page.fill('input[data-f=b]', '150').catch(() => {}); await page.locator('#sc').evaluate(e => { e.value = 1; e.dispatchEvent(new Event('input')); }); await wait(200);
  const hasPix = await page.evaluate(() => { const c = document.querySelector('canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 400) if (d[i + 1] > 60) n++; return n; }); ok(hasPix > 100, 'Reel: scrubbed preview draws frame (' + hasPix + ')');
  await btn('✂ Split').click().catch(() => {}); await page.locator('#sc').evaluate(e => { e.value = 0.5; e.dispatchEvent(new Event('input')); }); await btn('✂ Split').click(); await wait(100); ok(await page.locator('.thm').count() >= 2, 'Reel: split -> ' + await page.locator('.thm').count() + ' clips');
  await btn('▶ Play').click(); await wait(700); ok(await page.locator('#bp').innerText().then(t => t.includes('Pause')), 'Reel: plays'); await page.click('#bp');
  const hasMR = await page.evaluate(() => !!window.MediaRecorder && !!HTMLCanvasElement.prototype.captureStream);
  if (hasMR) { await btn('⬇ Export .webm').click(); await page.waitForFunction(() => /Exported|failed/i.test(document.body.innerText), null, { timeout: 30000 }).catch(() => {}); ok(saves.some(s => /\.webm$/.test(s.n) && s.b && s.len > 1000), 'Reel: .webm exported'); } else console.log('NOTE export skipped (no MediaRecorder)');
  await page.screenshot({ path: SHOTS + '/office-reel.png' });

  /* Files manager */
  await home(); await btn('📁 My files').click(); await page.waitForSelector('.fl');
  const nfiles = await page.locator('.fl[data-id]').count(); ok(nfiles >= 13, 'Files: lists ' + nfiles + ' files with sizes'); ok((await page.locator('.fl[data-id]').first().innerText()).match(/\d+(\.\d)? (B|KB)/) != null, 'Files: sizes shown');
  await page.locator('.fl[data-id] [data-a=c]').first().click(); await wait(100); ok(await page.locator('.fl[data-id]').count() === nfiles + 1, 'Files: duplicate');
  await page.locator('.fl[data-id] [data-a=r]').first().click(); await page.fill('.ai', 'Renamed file'); await dialogOk(); ok(await page.locator('.fl .nm', { hasText: 'Renamed file' }).count() === 1, 'Files: rename');
  await page.locator('.fl[data-id] [data-a=d]').first().click(); await dialogOk(); ok(await page.locator('.fl[data-id]').count() === nfiles, 'Files: delete');
  await page.screenshot({ path: SHOTS + '/office-files.png' });

  /* persistence: reload, files still there */
  await wait(800); await page.reload(); await page.waitForSelector('.tg .tc'); await btn('📁 My files').click(); ok(await page.locator('.fl[data-id]').count() === nfiles, 'Persistence: files survive reload (' + nfiles + ')');
  await page.locator('.fl[data-id] .nm', { hasText: 'Cells' }).first().click().catch(() => {}); 

  /* phone width */
  await page.setViewportSize({ width: 400, height: 800 });
  const tools = ['Quill', 'Cells', 'Deck', 'Outline', 'Planner', 'Boxes', 'Survey', 'People', 'Markdown', 'Records', 'Workbench', 'Snippet Vault', 'CV Studio', 'Reel', 'PDF Press'];
  for (const t of tools) { await card(t); if (await page.locator('.fl[data-id]').count()) await page.locator('.fl[data-id] .nm').first().click(); await wait(250); const ov = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok(ov <= 2, 'Phone 400px: ' + t + ' has no horizontal page scroll (' + ov + ')'); if (t === 'Quill' || t === 'Deck' || t === 'Cells') await page.screenshot({ path: SHOTS + '/office-phone-' + t.toLowerCase() + '.png' }); }
  await home(); await page.screenshot({ path: SHOTS + '/office-phone-home.png' });
  await page.setViewportSize({ width: 1100, height: 800 }); await home(); await page.screenshot({ path: SHOTS + '/office-home.png' });

  ok(errors.length === 0, 'ZERO page/console errors' + (errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''));
  console.log(`\nRESULT: ${pass} passed, ${fail} failed`); await br.close(); srv.close(); process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(2); });
