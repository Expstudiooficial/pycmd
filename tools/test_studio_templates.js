/* Creator Studio's built-in templates are real, playable games.
   Every template: each event and block exists in the runtime, and it plays for two seconds with no
   error. Clicker and Space dodge are then played through like a person would.
   Run: node tools/test_studio_templates.js   (Playwright; serves app/src/main/assets/web itself) */
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const WEB = path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'web');
const PORT = 8900 + Math.floor(Math.random() * 90);
let passed = 0, failed = 0;
const check = (name, ok, info) => { if (ok) { passed++; console.log('  PASS  ' + name); } else { failed++; console.log('  FAIL  ' + name + (info === undefined ? '' : '  ' + JSON.stringify(info).slice(0, 400))); } };

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', WEB], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 900));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  try {
    await page.goto('http://localhost:' + PORT + '/studio.html');
    await page.waitForFunction('window.ST && ST.game && ST.TEMPLATES', { timeout: 20000 });

    const all = await page.evaluate(async () => {
      const S = window.PyStudio, wait = (ms) => new Promise((r) => setTimeout(r, ms)), out = {};
      for (const id of Object.keys(ST.TEMPLATES)) {
        const g = ST.TEMPLATES[id].make(), bad = [], logs = [];
        const walk = (list, where) => (list || []).forEach((b) => { if (!S.OPS[b.op]) bad.push(where + ': no block ' + b.op); walk(b.in, where); walk(b.else, where); });
        const scripts = (owner, where) => (owner.scripts || []).forEach((s) => { if (!S.EVENTS[s.on.type]) bad.push(where + ': no event ' + s.on.type); walk(s.do, where); });
        g.scenes.forEach((sc) => { scripts(sc, sc.name); sc.objects.forEach((o) => scripts(o, sc.name + '/' + o.name)); });
        const c = document.createElement('canvas'); c.width = g.width; c.height = g.height; document.body.appendChild(c);
        let G = null;
        try { G = new S.Game(c, g, { onLog: (t, k) => { if (k === 'error') logs.push(t); } }); G.start(); await wait(2000); }
        catch (e) { logs.push('threw: ' + e.message); }
        if (G) G.stop(); c.remove();
        out[id] = { bad, logs, objects: g.scenes.reduce((n, s) => n + s.objects.length, 0) };
      }
      return out;
    });
    Object.keys(all).forEach((id) => {
      check(id + ': every event and block exists', !all[id].bad.length, all[id].bad);
      check(id + ': plays 2 s with no errors', !all[id].logs.length, all[id].logs);
    });

    const clicker = await page.evaluate(async () => {
      const S = window.PyStudio, wait = (ms) => new Promise((r) => setTimeout(r, ms)), g = ST.TEMPLATES.clicker.make();
      const c = document.createElement('canvas'); document.body.appendChild(c);
      const G = new S.Game(c, g, {}); G.start(); await wait(100);
      const by = (n) => G.objs.filter((o) => o.name === n)[0], out = {};
      for (let i = 0; i < 5; i++) { G.fire(by('Cookie'), 'click'); await wait(40); }     // fast taps
      out.afterTaps = G.globals.score;
      G.globals.score = 100; G.fire(by('BuyTap'), 'click'); await wait(60);
      out.afterBuy = [G.globals.score, G.globals.perClick, G.globals.costTap];
      G.globals.score = 0; G.fire(by('BuyAuto'), 'click'); await wait(60); out.cannotAfford = G.globals.cps;
      G.globals.score = 1000; G.fire(by('BuyAuto'), 'click'); await wait(60); const s0 = G.globals.score; await wait(1150); out.income = G.globals.score - s0;
      out.text = G.liveText(by('Count')); G.stop(); return out;
    });
    check('clicker: five fast taps are five cookies', clicker.afterTaps === 5, clicker);
    check('clicker: an upgrade spends its cost and raises it', JSON.stringify(clicker.afterBuy) === '[85,2,24]', clicker.afterBuy);
    check('clicker: nothing is bought without enough cookies', clicker.cannotAfford === 0, clicker);
    check('clicker: an auto-baker bakes every second', clicker.income >= 1, clicker);
    check('clicker: the counter is live text', /^[\d,]+ 🍪$/.test(clicker.text), clicker.text);

    const dodge = await page.evaluate(async () => {
      const S = window.PyStudio, wait = (ms) => new Promise((r) => setTimeout(r, ms)), g = ST.TEMPLATES.dodge.make(), out = {};
      try { localStorage.removeItem('studio.Space dodge.best'); } catch (e) {}
      const c = document.createElement('canvas'); c.width = 960; c.height = 540; document.body.appendChild(c);
      const G = new S.Game(c, g, {}); G.start(); await wait(150);
      const by = (n) => G.objs.filter((o) => o.name === n)[0];
      out.start = G.sc.name; G.fire(by('Play'), 'click'); await wait(200); out.play = G.sc.name;
      const ship = by('Ship'); G.fire(ship, 'touch'); await wait(100); out.hit = G.globals.lives;
      G.fire(ship, 'touch'); await wait(100); out.blinking = G.globals.lives;
      await wait(2000); out.rocks = G.objs.filter((o) => o.name === 'Rock' && o.clone).length; out.score = G.globals.score;
      G.globals.lives = 999; for (let i = 0; i < 660; i++) G.update(1 / 60); out.level = G.globals.level;
      await wait(1500); G.globals.lives = 1; G.globals.score = 77; G.fire(ship, 'touch'); await wait(1300);
      out.end = G.sc.name; out.best = G.globals.best; out.final = G.liveText(by('Final'));
      try { out.saved = localStorage.getItem('studio.Space dodge.best'); } catch (e) {}
      G.fire(by('Again'), 'click'); await wait(200); out.again = [G.sc.name, G.globals.lives, G.globals.score];
      G.stop(); return out;
    });
    check('dodge: starts on the title screen, Play starts the game', dodge.start === 'Title' && dodge.play === 'Space', dodge);
    check('dodge: a hit costs one life; blinking protects', dodge.hit === 2 && dodge.blinking === 2, dodge);
    check('dodge: rocks fall and the score climbs', dodge.rocks > 0 && dodge.score > 0, dodge);
    check('dodge: the level rises every 10 s', dodge.level >= 2, dodge);
    check('dodge: losing the last life ends on Game over with the final score', dodge.end === 'Game over' && dodge.final === 'Score: 77', dodge);
    check('dodge: the best score is kept on the device', dodge.best === 77 && dodge.saved === '77', dodge);
    check('dodge: Play again starts fresh', JSON.stringify(dodge.again) === '["Space",3,0]', dodge.again);
    const plat = await page.evaluate(async () => {
      const S = window.PyStudio, wait = (ms) => new Promise((r) => setTimeout(r, ms)), g = ST.TEMPLATES.platformer.make(), out = {};
      try { localStorage.removeItem('studio.Platformer.best'); } catch (e) {}
      const c = document.createElement('canvas'); c.width = 960; c.height = 540; document.body.appendChild(c);
      const G = new S.Game(c, g, {}); G.start(); await wait(300);
      const by = (n) => G.objs.filter((o) => o.name === n)[0], player = by('Player');
      out.start = G.sc.name; out.time = G.liveText(by('Time'));
      const e1 = by('Enemy1'); player.x = e1.x; player.y = e1.y - 120; await wait(120);   /* falling onto it, as in play */
      G.fire(e1, 'touch'); await wait(80);
      out.stomp = { score: G.globals.score, gone: !e1.alive, bounced: player.vy < 0 };
      const e2 = by('Enemy2'); player.x = e2.x; player.y = e2.y; G.fire(e2, 'touch'); await wait(80); out.hurt = G.globals.lives;
      G.fire(e2, 'touch'); await wait(80); out.blinking = G.globals.lives;
      await wait(1400); G.fire(by('Flag'), 'touch'); await wait(900);
      out.end = G.sc.name; out.bonus = G.globals.bonus; out.score = G.globals.score; out.best = G.globals.best;
      try { out.saved = localStorage.getItem('studio.Platformer.best'); } catch (e) {}
      G.fire(by('Again'), 'click'); await wait(250); out.again = [G.sc.name, G.globals.lives, G.globals.score];
      G.globals.lives = 1; G.broadcast('hurt'); await wait(700); out.over = G.sc.name;
      G.stop(); return out;
    });
    check('platformer: starts on Level 1 with a running timer', plat.start === 'Level 1' && /^⏱ \d/.test(plat.time), plat);
    check('platformer: jumping on an enemy squashes it (+5) and bounces', plat.stomp.score === 5 && plat.stomp.gone && plat.stomp.bounced, plat.stomp);
    check('platformer: walking into an enemy costs one life; blinking protects', plat.hurt === 2 && plat.blinking === 2, plat);
    check('platformer: the flag completes the level with a time bonus', plat.end === 'Level complete' && plat.bonus > 0 && plat.score === 5 + plat.bonus, plat);
    check('platformer: the best score is kept on the device', plat.best === plat.score && plat.saved === String(plat.score), plat);
    check('platformer: Play again starts fresh; losing every life ends the game', JSON.stringify(plat.again) === '["Level 1",3,0]' && plat.over === 'Game over', plat);
    check('no page errors', !errors.length, errors);
  } finally {
    await browser.close(); srv.kill();
  }
  console.log('\nstudio templates: ' + passed + ' passed, ' + failed + ' failed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
