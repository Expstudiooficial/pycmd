/* The new home page (website/home/index.html) in Chromium, light and dark, wide and phone:
   no errors, no sideways scroll, the hero demo builds its board, the theme toggle works,
   FAQ opens, download buttons point at real files. Run: NODE_PATH=$(npm root -g) node tools/test_website_home.js */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const FILE = path.join(__dirname, '..', 'website', 'home', 'index.html');
let pass = 0, fail = 0; const ok = (c, m, d) => { if (c) { pass++; console.log('PASS ' + m); } else { fail++; console.log('FAIL ' + m + (d !== undefined ? '  ' + JSON.stringify(d) : '')); } };
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html' }); r.end(fs.readFileSync(FILE)); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  for (const [w, h, tag, mobile] of [[1300, 860, 'wide', false], [390, 844, 'phone', true]]) {
    const p = await b.newPage({ viewport: { width: w, height: h }, isMobile: mobile, hasTouch: mobile }); const errs = [];
    p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|fonts\.g/.test(m.text())) errs.push(m.text()); });
    await p.goto(URL); await p.evaluate(() => document.getElementById('demo').scrollIntoView()); await p.waitForTimeout(7000);
    ok(await p.getAttribute('html', 'data-theme') === 'light', tag + ': light by default');
    const demo = await p.evaluate(() => ({ cards: [...document.querySelectorAll('#board .nc')].filter(n => n.style.opacity === '1').length, sel: !!document.querySelector('#board .nc.sel'), tools: document.querySelectorAll('#chat .tp').length }));
    ok(demo.cards === 5 && demo.sel && demo.tools >= 2, tag + ': the hero demo builds the board and selects a card', demo);
    ok(!(await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)), tag + ': no sideways scroll');
    await p.evaluate(() => scrollTo(0, document.body.scrollHeight)); await p.waitForTimeout(900);
    ok(await p.evaluate(() => [...document.querySelectorAll('.rv')].every(n => n.classList.contains('in') || n.getBoundingClientRect().top > innerHeight)), tag + ': sections reveal as they scroll in');
    await p.click('details summary'); ok(await p.evaluate(() => document.querySelector('details').open), tag + ': FAQ opens');
    await p.evaluate(() => scrollTo(0, 0)); await p.click('#tgl'); ok(await p.getAttribute('html', 'data-theme') === 'dark', tag + ': dark mode toggle');
    await p.reload(); await p.waitForTimeout(500); ok(await p.getAttribute('html', 'data-theme') === 'dark', tag + ': dark mode remembered'); await p.click('#tgl');
    const links = await p.evaluate(() => [document.getElementById('dA').href, document.getElementById('dW').href, document.getElementById('dWp').href, document.getElementById('dO').href]);
    ok(/github/.test(links[0]) && /PyCmd-Setup\.exe$/.test(links[1]) && /PyCmd\.exe$/.test(links[2]) && /dist\/atlarilic/.test(links[3]) && links[3] !== links[0], tag + ': download buttons', links);
    ok(errs.length === 0, tag + ': no page errors', errs);
    await p.close();
  }
  await b.close(); srv.close(); console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
})();
