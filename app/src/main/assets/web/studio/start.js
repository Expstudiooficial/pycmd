/* Creator Studio - templates, start-up, shortcuts and the phone layout. */
(function () {
  'use strict';
  var S = window.PyStudio, ST = window.ST, el = ST.el, E = ST.events;
  var $ = function (id) { return document.getElementById(id); };

  // ================================================================ templates
  function obj(type, over) { var o = ST.make(type, over); return o; }
  function scene(name, over) { return Object.assign({ id: ST.uid('s'), name: name, bg: '#1d2333', objects: [], scripts: [], vars: {}, layers: [{ id: ST.uid('l'), name: 'Main' }] }, over || {}); }
  function game(name, mode, scenes, over) {
    return Object.assign({ format: 'pycmd-studio', version: 1, name: name, mode: mode, width: 960, height: 540, settings: { touchControls: 'auto' },
      assets: [], globals: {}, clips: [], scenes: scenes }, over || {});
  }
  function withScripts(o, quick) { quick.forEach(function (k) { E.QUICK[k].make(o).forEach(function (s) { o.scripts.push(s); }); }); return o; }
  function B(op, a, inner) { var b = E.freshBlock(op); for (var k in a || {}) b.a[k] = a[k]; if (inner) b.in = inner; return b; }
  function W(type, a, blocks) { var s = E.freshScript(type); for (var k in a || {}) s.on.a[k] = a[k]; s.do = blocks; return s; }
  /* Builds a template inside a fresh game, so ST.make sees the right scene. */
  function build(g, fill) {
    var saved = { game: ST.game, scene: ST.sceneId, layer: ST.activeLayer };
    ST.game = g; ST.sceneId = g.scenes[0].id; ST.activeLayer = '';
    try { fill(g); } finally { ST.game = saved.game; ST.sceneId = saved.scene; ST.activeLayer = saved.layer; }   // never leave the editor pointing at a half-built template
    return g;
  }

  ST.TEMPLATES = {
    empty2d: { icon: '⬜', name: 'Empty 2D', about: 'A blank screen.', make: function () { return game('My game', '2d', [scene('Level 1')]); } },
    platformer: { icon: '🏃', name: 'Platformer', about: 'Run, jump, stomp enemies, grab coins and reach the flag - with a timer and a saved best score.', make: function () {
      var lvl = scene('Level 1', { bg: '#7ec8f2' }), done = scene('Level complete', { bg: '#14361f' }), over = scene('Game over', { bg: '#3a1420' });
      var g = game('Platformer', '2d', [lvl, done, over], { globals: { score: 0, lives: 3, bonus: 0, best: 0 } });
      return build(g, function () {
        var sc = lvl, hud = { id: ST.uid('l'), name: 'HUD', hud: true }; sc.layers.push(hud);
        var main = sc.layers[0].id;
        sc.objects.push(obj('rect', { name: 'Ground', x: 900, y: 520, w: 1800, h: 60, color: '#4a8f3c', body: 'solid', layer: main }));
        [[300, 400, 180], [560, 320, 160], [820, 240, 160], [1120, 360, 200], [1420, 280, 160]].forEach(function (p, i) {
          sc.objects.push(obj('rect', { name: 'Platform' + (i + 1), x: p[0], y: p[1], w: p[2], h: 24, color: '#8b5a2b', radius: 6, body: 'solid', folder: 'Platforms', layer: main }));
          sc.objects.push(withScripts(obj('star', { name: 'Coin' + (i + 1), x: p[0], y: p[1] - 50, w: 34, h: 34, color: '#ffd166', folder: 'Coins', layer: main }), ['coin']));
        });
        var player = withScripts(obj('rect', { name: 'Player', x: 120, y: 420, w: 40, h: 56, color: '#ff5577', radius: 10, speed: 280, jump: 660, layer: main }), ['platformer']);
        // hurt: lose a life and blink - while it blinks this script is still running, so it cannot be hurt again
        player.scripts.push(W('message', { msg: 'hurt' }, [B('change_var', { name: 'lives', v: '-1' }), B('sfx', { kind: 'hit' }), B('shake', { power: '8', secs: '0.25' }), B('flash', { c: '#ff3355', secs: '0.12' }),
            B('if_', { cond: 'lives <= 0' }, [B('wait', { secs: '0.4' }), B('go_scene', { scene: over.id })]), B('blink', { secs: '1.2' })]),
          W('message', { msg: 'bounce' }, [B('jump', { v: '480' })]));
        sc.objects.push(player);
        // enemies: jump on one to squash it (+5), walk into one and it hurts
        [[1000, 470], [1500, 470]].forEach(function (p, i) {
          var en = obj('ellipse', { name: 'Enemy' + (i + 1), x: p[0], y: p[1], w: 46, h: 46, color: '#9966ff', tags: 'enemy', folder: 'Enemies', layer: main });
          en.scripts.push(W('start', {}, [B('forever', {}, [B('glide', { x: 'x + 120', y: 'y', secs: '1.5', ease: 'inout' }), B('glide', { x: 'x - 120', y: 'y', secs: '1.5', ease: 'inout' })])]),
            W('touch', { phase: 'starts', target: '#player' }, [B('if_', { cond: 'yOf("Player") < y - 18' },
              [B('change_var', { name: 'score', v: '5' }), B('sfx', { kind: 'coin' }), B('burst', { n: '24', c: '#9966ff' }), B('broadcast', { msg: 'bounce' }), B('destroy')]),
              B('if_', { cond: 'yOf("Player") >= y - 18' }, [B('broadcast', { msg: 'hurt' })])]));
          sc.objects.push(en);
        });
        // the goal: a time bonus for being quick
        var flag = obj('star', { name: 'Flag', x: 1720, y: 440, w: 64, h: 64, color: '#5fd38d', glow: 22, tags: 'goal', layer: main });
        flag.scripts.push(W('touch', { phase: 'starts', target: '#player' }, [B('stop_stopwatch', { name: 'run' }), B('set_var', { name: 'bonus', v: 'max(0, round(60 - stopwatch("run"))) * 10' }),
          B('change_var', { name: 'score', v: 'bonus' }), B('sfx', { kind: 'power' }), B('burst', { n: '60', c: '#5fd38d' }), B('wait', { secs: '0.5' }), B('go_scene', { scene: done.id })]));
        withScripts(flag, ['spin']); sc.objects.push(flag);
        sc.objects.push(obj('rect', { name: 'Pole', x: 1720, y: 470, w: 8, h: 60, color: '#e6ede7', layer: main }));
        sc.objects.push(obj('text', { name: 'Score', x: 120, y: 34, w: 220, h: 40, text: 'Score: {score}', font: 26, align: 'left', bold: true, stroke: 4, strokeColor: '#00000088', layer: hud.id }));
        sc.objects.push(obj('text', { name: 'Time', x: 480, y: 34, w: 220, h: 40, text: '⏱ {round(stopwatch("run"), 1)}', font: 24, bold: true, stroke: 4, strokeColor: '#00000088', layer: hud.id }));
        sc.objects.push(obj('text', { name: 'Lives', x: 860, y: 34, w: 160, h: 40, text: '♥ {lives}', font: 26, align: 'right', color: '#ff5577', bold: true, layer: hud.id }));
        sc.objects.push(obj('text', { name: 'Goal', x: 480, y: 80, w: 600, h: 30, text: 'Reach the green star →', font: 18, color: '#0b3d2e', layer: hud.id }));
        sc.camera = { follow: player.id };
        sc.scripts.push(W('start', {}, [B('set_var', { name: 'score', v: '0' }), B('set_var', { name: 'lives', v: '3' }), B('set_var', { name: 'bonus', v: '0' }),
          B('load_value', { name: 'best', d: '0' }), B('reset_stopwatch', { name: 'run' }), B('start_stopwatch', { name: 'run' })]));
        // level complete and game over
        ST.sceneId = done.id;
        done.objects.push(obj('text', { name: 'Won', x: 480, y: 130, w: 800, h: 80, text: 'LEVEL COMPLETE! 🎉', font: 60, bold: true, color: '#5fd38d' }));
        done.objects.push(obj('text', { name: 'Final', x: 480, y: 220, w: 600, h: 50, text: 'Score: {score}', font: 36, bold: true }));
        done.objects.push(obj('text', { name: 'Bonus', x: 480, y: 270, w: 600, h: 36, text: 'Time bonus: +{bonus}', font: 24, color: '#ffd166' }));
        done.objects.push(obj('text', { name: 'BestDone', x: 480, y: 310, w: 600, h: 36, text: 'Best: {best}', font: 24, color: '#aab4d8' }));
        var again = obj('button', { name: 'Again', x: 480, y: 410, w: 220, h: 60, text: '↻ Play again', font: 22, color: '#5fd38d', textColor: '#04140a' });
        again.scripts.push(W('click', {}, [B('go_scene', { scene: lvl.id })])); done.objects.push(again);
        done.scripts.push(W('start', {}, [B('if_', { cond: 'score > best' }, [B('show_message', { t: 'New best! 🎉', secs: '2.5', where: 'top' })]),
          B('set_var', { name: 'best', v: 'max(best, score)' }), B('save_best', { name: 'best' })]), W('key', { key: 'Space', phase: 'pressed' }, [B('go_scene', { scene: lvl.id })]));
        ST.sceneId = over.id;
        over.objects.push(obj('text', { name: 'Over', x: 480, y: 160, w: 800, h: 80, text: 'GAME OVER', font: 64, bold: true, color: '#ff5577' }));
        over.objects.push(obj('text', { name: 'FinalOver', x: 480, y: 250, w: 600, h: 50, text: 'Score: {score}', font: 34, bold: true }));
        var retry = obj('button', { name: 'Retry', x: 480, y: 380, w: 220, h: 60, text: '↻ Try again', font: 22, color: '#ff5577', textColor: '#ffffff' });
        retry.scripts.push(W('click', {}, [B('go_scene', { scene: lvl.id })])); over.objects.push(retry);
        over.scripts.push(W('key', { key: 'Space', phase: 'pressed' }, [B('go_scene', { scene: lvl.id })]));
      });
    } },
    dodge: { icon: '🚀', name: 'Space dodge', about: 'Title screen, 3 lives, rising levels, bonus stars and a saved best score.', make: function () {
      var title = scene('Title', { bg: '#0b0f2a' }), space = scene('Space', { bg: '#070a1f' }), over = scene('Game over', { bg: '#1a0b1f' });
      var g = game('Space dodge', '2d', [title, space, over], { globals: { score: 0, best: 0, lives: 3, level: 1 } });
      g.settings.startScene = title.id;
      function stars(sc) { sc.objects.push(obj('particles', { name: 'Stars', x: 480, y: -10, w: 960, h: 10, rate: 30, life: 4, pspeed: 160, spread: 4, psize: 2, color: '#ffffff', color2: '#88aaff', rot: 180 })); }
      return build(g, function () {
        // ---- the title screen: the best score is kept on the device between plays
        ST.sceneId = title.id; stars(title);
        title.objects.push(obj('text', { name: 'Title', x: 480, y: 150, w: 800, h: 90, text: 'SPACE DODGE', font: 76, bold: true, color: '#5fd38d', stroke: 6, strokeColor: '#00000088' }));
        title.objects.push(obj('text', { name: 'How', x: 480, y: 235, w: 800, h: 40, text: '← → to steer · dodge the rocks · grab the stars', font: 24, color: '#aab4d8' }));
        title.objects.push(obj('text', { name: 'Best', x: 480, y: 300, w: 400, h: 40, text: 'Best: {best}', font: 28, bold: true, color: '#ffd166' }));
        var spin = obj('polygon', { name: 'Logo', x: 480, y: 395, w: 70, h: 80, sides: 3, color: '#5fd38d', glow: 22 }); withScripts(spin, ['bob']); title.objects.push(spin);
        var play = obj('button', { name: 'Play', x: 480, y: 480, w: 240, h: 64, text: '▶ Play', font: 26, color: '#5fd38d', textColor: '#04140a' });
        play.scripts.push(W('click', {}, [B('sfx', { kind: 'power' }), B('go_scene', { scene: space.id })])); title.objects.push(play);
        title.scripts.push(W('start', {}, [B('load_value', { name: 'best', d: '0' })]), W('key', { key: 'Space', phase: 'pressed' }, [B('go_scene', { scene: space.id })]));
        // ---- the game
        ST.sceneId = space.id; stars(space);
        var hud = { id: ST.uid('l'), name: 'HUD', hud: true }; space.layers.push(hud); var main = space.layers[0].id;
        var ship = obj('polygon', { name: 'Ship', x: 480, y: 470, w: 56, h: 64, sides: 3, color: '#5fd38d', glow: 18, tags: 'player', stayIn: true, layer: main });
        ship.scripts.push(W('key', { key: 'ArrowLeft', phase: 'held' }, [B('changex', { v: '-7' })]), W('key', { key: 'ArrowRight', phase: 'held' }, [B('changex', { v: '7' })]),
          W('key', { key: 'a', phase: 'held' }, [B('changex', { v: '-7' })]), W('key', { key: 'd', phase: 'held' }, [B('changex', { v: '7' })]),
          // hit: lose a life and blink - while it blinks this script is still running, so more rocks cannot hurt
          W('touch', { phase: 'starts', target: '#rock' }, [B('change_var', { name: 'lives', v: '-1' }), B('sfx', { kind: 'hit' }), B('shake', { power: '10', secs: '0.3' }), B('flash', { c: '#ff3355', secs: '0.15' }),
            B('if_', { cond: 'lives <= 0' }, [B('sfx', { kind: 'explode' }), B('burst', { n: '70', c: '#ff8c1a' }), B('hide'), B('set_var', { name: 'best', v: 'max(best, score)' }), B('save_best', { name: 'best' }), B('wait', { secs: '0.8' }), B('go_scene', { scene: over.id })]),
            B('blink', { secs: '1.2' })]));
        space.objects.push(ship);
        var rock = obj('ellipse', { name: 'Rock', x: 480, y: -60, w: 46, h: 46, color: '#a0785a', tags: 'rock', stroke: 3, strokeColor: '#5a3e2b', visible: false, layer: main });
        rock.scripts.push(W('clone', {}, [B('show'), B('set_scale', { v: 'random(70, 140)' }), B('set_vel', { vx: 'random(-40, 40)', vy: 'random(150, 300) + level * 35' })]),
          W('tick', {}, [B('turn', { deg: '3' }), B('if_', { cond: 'isClone() and y > height + 60' }, [B('destroy')])]),
          W('touch', { phase: 'starts', target: '#player' }, [B('if_', { cond: 'isClone()' }, [B('burst', { n: '16', c: '#a0785a' }), B('destroy')])]));
        space.objects.push(rock);
        var star = obj('star', { name: 'Bonus', x: 480, y: -60, w: 36, h: 36, color: '#ffd166', glow: 16, tags: 'bonus', visible: false, layer: main });
        star.scripts.push(W('clone', {}, [B('show'), B('set_vel', { vx: '0', vy: '170' })]), W('tick', {}, [B('turn', { deg: '4' }), B('if_', { cond: 'isClone() and y > height + 60' }, [B('destroy')])]),
          W('touch', { phase: 'starts', target: '#player' }, [B('if_', { cond: 'isClone()' }, [B('change_var', { name: 'score', v: '10' }), B('sfx', { kind: 'coin' }), B('burst', { n: '20', c: '#ffd166' }), B('destroy')])]));
        space.objects.push(star);
        space.objects.push(obj('text', { name: 'Score', x: 130, y: 30, w: 240, h: 40, text: 'Score: {score}', font: 26, bold: true, align: 'left', stroke: 4, strokeColor: '#00000088', layer: hud.id }));
        space.objects.push(obj('text', { name: 'Lives', x: 860, y: 30, w: 180, h: 40, text: '♥ {lives}', font: 28, bold: true, color: '#ff5577', align: 'right', layer: hud.id }));
        space.objects.push(obj('text', { name: 'Level', x: 480, y: 30, w: 200, h: 36, text: 'Level {level}', font: 20, color: '#aab4d8', layer: hud.id }));
        space.scripts.push(W('start', {}, [B('set_var', { name: 'score', v: '0' }), B('set_var', { name: 'lives', v: '3' }), B('set_var', { name: 'level', v: '1' }), B('show_title', { t: 'GO!' })]),
          W('timer', { secs: '1' }, [B('spawn', { obj: 'Rock', x: 'random(40, width - 40)', y: '-40' }), B('if_', { cond: 'level >= 3' }, [B('spawn', { obj: 'Rock', x: 'random(40, width - 40)', y: '-90' })]),
            B('if_', { cond: 'level >= 6' }, [B('spawn', { obj: 'Rock', x: 'random(40, width - 40)', y: '-140' })])]),
          W('timer', { secs: '3' }, [B('spawn', { obj: 'Bonus', x: 'random(60, width - 60)', y: '-40' })]),
          W('timer', { secs: '0.5' }, [B('if_', { cond: 'lives > 0' }, [B('change_var', { name: 'score', v: 'level' })])]),
          W('timer', { secs: '10' }, [B('change_var', { name: 'level', v: '1' }), B('sfx', { kind: 'power' }), B('show_message', { t: 'Level {level} - faster!', secs: '1.5', where: 'top' })]));
        // ---- game over
        ST.sceneId = over.id; stars(over);
        over.objects.push(obj('text', { name: 'Over', x: 480, y: 150, w: 800, h: 90, text: 'GAME OVER', font: 72, bold: true, color: '#ff5577' }));
        over.objects.push(obj('text', { name: 'Final', x: 480, y: 250, w: 600, h: 50, text: 'Score: {score}', font: 36, bold: true }));
        over.objects.push(obj('text', { name: 'BestOver', x: 480, y: 305, w: 600, h: 40, text: 'Best: {best}  ·  reached level {level}', font: 24, color: '#ffd166' }));
        var again = obj('button', { name: 'Again', x: 380, y: 420, w: 200, h: 60, text: '↻ Play again', font: 22, color: '#5fd38d', textColor: '#04140a' });
        again.scripts.push(W('click', {}, [B('go_scene', { scene: space.id })])); over.objects.push(again);
        var menu = obj('button', { name: 'Menu', x: 590, y: 420, w: 160, h: 60, text: 'Menu', font: 22 });
        menu.scripts.push(W('click', {}, [B('go_scene', { scene: title.id })])); over.objects.push(menu);
        over.scripts.push(W('start', {}, [B('if_', { cond: 'score >= best and score > 0' }, [B('show_message', { t: 'New best! 🎉', secs: '2.5', where: 'top' }), B('sfx', { kind: 'power' })])]),
          W('key', { key: 'Space', phase: 'pressed' }, [B('go_scene', { scene: space.id })]));
      });
    } },
    clicker: { icon: '🍪', name: 'Clicker', about: 'Tap to bake, spend cookies on upgrades, watch it bake itself.', make: function () {
      // A real idle game: a tap counter bound to live text, two upgrades the player
      // buys with their cookies, and auto-income once they own an auto-baker. It shows
      // off variable-bound text ({score}) and the "when clicked, add to a variable" idea.
      var g = game('Clicker', '2d', [scene('Bakery', { bg: '#2b1d3a' })],
        { globals: { score: 0, perClick: 1, cps: 0, costTap: 15, costAuto: 50 }, width: 540, height: 960 });
      return build(g, function () {
        var sc = g.scenes[0];
        sc.objects.push(obj('text', { name: 'Count', x: 270, y: 120, w: 500, h: 96, text: '{commas(score)} 🍪', font: 58, bold: true }));
        sc.objects.push(obj('text', { name: 'Rate', x: 270, y: 200, w: 500, h: 40, text: '+{perClick} per tap  ·  {cps}/sec', font: 24, color: '#c9b8dd' }));
        // The cookie: +perClick when tapped, and once a second it adds the auto-income.
        var cookie = obj('ellipse', { name: 'Cookie', x: 270, y: 410, w: 280, h: 280, color: '#d9a066', stroke: 12, strokeColor: '#8b5a2b', glow: 14 });
        // The counter runs on its own click script with no wait, so even very fast
        // tapping never drops a cookie. The squish is a second click script - if a
        // tap lands while the last squish is still playing it is simply skipped, the
        // count is not.
        cookie.scripts.push(W('click', {}, [B('change_var', { name: 'score', v: 'perClick' }), B('sfx', { kind: 'click' }), B('burst', { n: '12', c: '#ffd166' })]));
        cookie.scripts.push(W('click', {}, [B('set_scale', { v: '90' }), B('wait', { secs: '0.05' }), B('set_scale', { v: '100' })]));
        cookie.scripts.push(W('timer', { secs: '1' }, [B('if_', { cond: 'cps > 0' }, [B('change_var', { name: 'score', v: 'cps' })])]));
        sc.objects.push(cookie);
        // Upgrade 1 - a stronger tap. The cost is live text and rises each time you buy.
        var buyTap = obj('button', { name: 'BuyTap', x: 270, y: 650, w: 460, h: 96, color: '#4c3a66', textColor: '#ffffff', font: 24, radius: 18,
          text: '👆 Stronger tap   {commas(costTap)} 🍪' });
        buyTap.scripts.push(W('click', {}, [B('if_', { cond: 'score >= costTap' },
          [B('change_var', { name: 'score', v: '0 - costTap' }), B('change_var', { name: 'perClick', v: '1' }),
           B('set_var', { name: 'costTap', v: 'ceil(costTap * 1.6)' }), B('sfx', { kind: 'power' }),
           B('set_scale', { v: '96' }), B('wait', { secs: '0.05' }), B('set_scale', { v: '100' })])]));
        sc.objects.push(buyTap);
        // Upgrade 2 - an auto-baker that bakes for you (+1 per second each).
        var buyAuto = obj('button', { name: 'BuyAuto', x: 270, y: 770, w: 460, h: 96, color: '#3a4a66', textColor: '#ffffff', font: 24, radius: 18,
          text: '🤖 Auto-baker   {commas(costAuto)} 🍪' });
        buyAuto.scripts.push(W('click', {}, [B('if_', { cond: 'score >= costAuto' },
          [B('change_var', { name: 'score', v: '0 - costAuto' }), B('change_var', { name: 'cps', v: '1' }),
           B('set_var', { name: 'costAuto', v: 'ceil(costAuto * 1.7)' }), B('sfx', { kind: 'power' }),
           B('set_scale', { v: '96' }), B('wait', { secs: '0.05' }), B('set_scale', { v: '100' })])]));
        sc.objects.push(buyAuto);
        sc.objects.push(obj('text', { name: 'Hint', x: 270, y: 892, w: 500, h: 36, text: 'tap the cookie · tap a bar to buy (if you can afford it)', font: 19, color: '#8a7aa0' }));
      });
    } },
    maze: { icon: '🧭', name: 'Top-down maze', about: 'Walk to the flag; two scenes.', make: function () {
      var win = scene('You win', { bg: '#14361f' });
      var g = game('Maze', '2d', [scene('Maze', { bg: '#20262e' }), win]);
      return build(g, function () {
        var sc = g.scenes[0];
        [[480, 20, 960, 40], [480, 520, 960, 40], [20, 270, 40, 540], [940, 270, 40, 540], [300, 200, 40, 360], [600, 340, 40, 360], [780, 160, 280, 40]].forEach(function (r, i) {
          sc.objects.push(obj('rect', { name: 'Wall' + (i + 1), x: r[0], y: r[1], w: r[2], h: r[3], color: '#5a6b80', body: 'solid', folder: 'Walls' }));
        });
        var p = obj('ellipse', { name: 'Player', x: 100, y: 460, w: 36, h: 36, color: '#ffd166', body: 'topdown', speed: 220, tags: 'player' });
        sc.objects.push(p);
        var flag = obj('star', { name: 'Flag', x: 860, y: 90, w: 50, h: 50, color: '#5fd38d', glow: 20 });
        flag.scripts.push(W('touch', { phase: 'starts', target: '#player' }, [B('sfx', { kind: 'power' }), B('go_scene', { scene: win.id })]));
        withScripts(flag, ['spin']); sc.objects.push(flag);
        ST.sceneId = win.id;
        var t = obj('text', { name: 'Won', x: 480, y: 240, w: 600, h: 80, text: 'You found it! 🎉', font: 56, bold: true });
        win.objects.push(t);
        var again = obj('button', { name: 'Again', x: 480, y: 360, w: 220, h: 64, text: 'Play again' });
        again.scripts.push(W('click', {}, [B('go_scene', { scene: sc.id })])); win.objects.push(again);
      });
    } },
    anim2d: { icon: '🎞', name: 'Animation (2D)', about: 'A little scene that animates many things at once.', make: function () {
      var g = game('Animation', '2d', [scene('Show', { bg: '#101828' })]);
      return build(g, function () {
        var sc = g.scenes[0];
        var sun = obj('ellipse', { name: 'Sun', x: 160, y: 420, w: 120, h: 120, color: '#ffcc33', glow: 40 });
        var a = obj('rect', { name: 'Box', x: 400, y: 300, w: 90, h: 90, color: '#5fd38d', radius: 14 });
        var b = obj('star', { name: 'Star', x: 700, y: 300, w: 110, h: 110, color: '#ff5577' });
        var t = obj('text', { name: 'Title', x: 480, y: 90, w: 600, h: 70, text: 'Hello, animation!', font: 46, bold: true, opacity: 0 });
        sc.objects.push(sun, a, b, t);
        g.clips.push({ id: ST.uid('c'), name: 'Intro', len: 3, loop: true, auto: true, speed: 1, scene: sc.id, tracks: [
          { id: ST.uid('t'), obj: sun.id, prop: 'y', keys: [{ t: 0, v: 420, e: 'out' }, { t: 1.5, v: 160, e: 'in' }, { t: 3, v: 420, e: 'linear' }] },
          { id: ST.uid('t'), obj: sun.id, prop: 'color', keys: [{ t: 0, v: '#ff7733', e: 'inout' }, { t: 1.5, v: '#ffee66', e: 'inout' }, { t: 3, v: '#ff7733' }] },
          { id: ST.uid('t'), obj: a.id, prop: 'rot', keys: [{ t: 0, v: 0, e: 'back' }, { t: 1.5, v: 180, e: 'back' }, { t: 3, v: 360 }] },
          { id: ST.uid('t'), obj: a.id, prop: 'y', keys: [{ t: 0, v: 300, e: 'bounce' }, { t: 1, v: 420, e: 'inout' }, { t: 3, v: 300 }] },
          { id: ST.uid('t'), obj: b.id, prop: 'sx', keys: [{ t: 0, v: 1, e: 'elastic' }, { t: 1.2, v: 1.6, e: 'inout' }, { t: 3, v: 1 }] },
          { id: ST.uid('t'), obj: b.id, prop: 'sy', keys: [{ t: 0, v: 1, e: 'elastic' }, { t: 1.2, v: 1.6, e: 'inout' }, { t: 3, v: 1 }] },
          { id: ST.uid('t'), obj: t.id, prop: 'opacity', keys: [{ t: 0, v: 0, e: 'out' }, { t: 0.8, v: 1, e: 'linear' }, { t: 2.4, v: 1, e: 'in' }, { t: 3, v: 0 }] }
        ] });
      });
    } },
    empty3d: { icon: '🧊', name: 'Empty 3D', about: 'A floor, the sun and one box.', make: function () {
      var g = game('My 3D game', '3d', [scene('World', { sky: '#87b5e8' })]);
      return build(g, function () { g.scenes[0].objects.push(obj('box', { name: 'Box', x: 0, y: 0.5, z: 0 })); });
    } },
    platformer3d: { icon: '🏔', name: '3D platformer', about: 'Walk with WASD or the arrows, jump with Space, collect rings.', make: function () {
      var g = game('3D platformer', '3d', [scene('World', { sky: '#9fd3ff', fog: 0.6 })], { globals: { score: 0 } });
      return build(g, function () {
        var sc = g.scenes[0];
        var p = withScripts(obj('capsule', { name: 'Player', x: 0, y: 0.7, z: 0, color: '#ff5577', speed: 6, jump: 9 }), ['walk3d']);
        sc.objects.push(p);
        [[3, 0.5, -3, 2, 1, 2], [6, 1.2, -6, 2, 0.4, 2], [2, 2, -9, 2.5, 0.4, 2.5], [-2, 2.8, -12, 2, 0.4, 2], [-5, 1.5, -6, 3, 0.4, 2]].forEach(function (b, i) {
          sc.objects.push(obj('box', { name: 'Block' + (i + 1), x: b[0], y: b[1], z: b[2], w: b[3], h: b[4], d: b[5], color: '#c9a36b', body: 'solid', folder: 'Blocks' }));
          var ring = obj('torus', { name: 'Ring' + (i + 1), x: b[0], y: b[1] + 1.2, z: b[2], color: '#ffd166', metal: 0.8, rough: 0.2, emissive: '#553300', tags: 'ring', folder: 'Rings' });
          ring.scripts.push(W('tick', {}, [B('rotate3', { axis: 'y', deg: '3' })]), W('touch', { phase: 'starts', target: '#player' }, [B('change_var', { name: 'score', v: '1' }), B('sfx', { kind: 'coin' }), B('destroy')]));
          sc.objects.push(ring);
        });
        sc.objects.push(obj('text', { name: 'Score', x: 110, y: 34, w: 220, h: 40, text: 'Rings: {score}', font: 26, bold: true, align: 'left', stroke: 4, strokeColor: '#00000088' }));
        sc.camera = { follow: p.id, mode: 'third person' };
      });
    } },
    anim3d: { icon: '🎬', name: 'Animation (3D)', about: 'Objects dancing together - edit it in the Animator.', make: function () {
      var g = game('3D animation', '3d', [scene('Stage', { sky: '#1b1f2e', floorColor: '#2a3040', ambient: 0.4 })]);
      return build(g, function () {
        var sc = g.scenes[0], cols = ['#ff5577', '#5fd38d', '#4c97ff', '#ffd166'], tracks = [];
        cols.forEach(function (c, i) {
          var o = obj(['box', 'sphere', 'cone', 'torus'][i], { name: ['Cube', 'Ball', 'Cone', 'Ring'][i], x: -3 + i * 2, y: 0.5, z: 0, color: c, metal: 0.4, rough: 0.3 });
          sc.objects.push(o);
          tracks.push({ id: ST.uid('t'), obj: o.id, prop: 'y', keys: [{ t: i * 0.15, v: 0.5, e: 'out' }, { t: 0.6 + i * 0.15, v: 2.2, e: 'bounce' }, { t: 1.6 + i * 0.15, v: 0.5, e: 'linear' }] });
          tracks.push({ id: ST.uid('t'), obj: o.id, prop: 'ry', keys: [{ t: 0, v: 0, e: 'inout' }, { t: 2, v: 360 }] });
        });
        sc.objects.push(obj('light', { name: 'Lamp', x: 0, y: 3, z: 2, color: '#ffccaa', power: 4 }));
        g.clips.push({ id: ST.uid('c'), name: 'Dance', len: 2, loop: true, auto: true, speed: 1, scene: sc.id, tracks: tracks });
      });
    } }
  };
  ST.newSheet = function () {
    var cards = el('div', { class: 'cards' }), s;
    Object.keys(ST.TEMPLATES).forEach(function (k) {
      var t = ST.TEMPLATES[k];
      cards.appendChild(el('button', { class: 'card', onclick: function () {
        var go = function () {
          var g = t.make(); g.name = t.name === 'Empty 2D' || t.name === 'Empty 3D' ? (t.name === 'Empty 3D' ? 'My 3D game' : 'My game') : t.name;
          ST.load(g, 'device'); ST.dirty = true; ST.pristine = true; ST.showSaved(); s.close(); ST.toast('Made "' + g.name + '" - press Save to keep it');
        };
        ST.guard(go);
      } }, el('div', { class: 'big', text: t.icon }), el('b', { text: t.name }), el('small', { text: t.about })));
    });
    s = ST.sheet('New game', el('div', {}, el('p', { class: 'note', text: 'Start from a template - everything in it can be changed - or from an empty 2D or 3D world.' }), cards), [{ text: 'Cancel' }], { wide: true });
  };

  // ================================================================ the view
  ST.mountView = function () {
    if (ST.view) ST.view.destroy();
    ST.view = ST.is3D() ? new ST.View3D($('viewport')) : new ST.View2D($('viewport'));
    if (ST.view.toolbar) ST.view.toolbar($('vbar'));
  };

  // ================================================================ wiring
  function wire() {
    $('mBasic').onclick = function () {
      var go = function () { try { localStorage.setItem('pc.mode', 'basic'); } catch (e) {} PC.call('settings', { set: { mode: 'basic' } }).then(function () { location.href = 'creator.html'; }); };
      ST.guard(go);
    };
    $('bFile').onclick = function (e) { ST.fileMenu(e.currentTarget); };
    $('bUndo').onclick = ST.undo; $('bRedo').onclick = ST.redo;
    $('bSave').onclick = function () { if (ST.fileName) ST.save(); else ST.saveAs(); };
    $('bPlay').onclick = function () { ST.play(false); };
    $('bHelp').onclick = help;
    $('bInspMenu').onclick = function (e) {
      var all = ['pos', 'look', 'beh', 'vars', 'arr', 'scene', 'svars', 'game', 'gvars'];
      var fold = function (on) { all.forEach(function (k) { ST.folded['i.' + k] = on; }); ST.drawInspector(); };
      ST.menuAt(e.currentTarget, [
        { icon: '⚙', text: 'Game and scene settings', run: function () { ST.select([]); } },
        { icon: '▸', text: 'Fold all sections', run: function () { fold(true); } },
        { icon: '▾', text: 'Open all sections', run: function () { fold(false); } },
        { icon: '?', text: 'Shortcuts and tips', run: help }, { icon: '📖', text: 'Creator guide', run: guide }]);
    };
    $('gname').addEventListener('change', function () {
      var name = $('gname').value.trim() || ST.game.name || 'My game';
      $('gname').value = name;
      if (name === ST.game.name) return;
      ST.game.name = name; ST.markDirty();
    });
    $('gname').addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter') $('gname').blur(); });
    $('sceneSel').onchange = function () { var v = $('sceneSel').value; if (v === '+') { ST.drawTop(); ST.newScene(); } else ST.setScene(v); };
    Array.prototype.forEach.call($('leftTabs').children, function (b) { b.onclick = function () { ST.leftTab = b.dataset.t; ST.drawLeft(); }; });
    Array.prototype.forEach.call($('dockTabs').querySelectorAll('button[data-t]'), function (b) { b.onclick = function () { ST.showDock(b.dataset.t); }; });
    Array.prototype.forEach.call($('mtabs').children, function (b) { b.onclick = function () { if (b.dataset.d) ST.showDock(b.dataset.d); else ST.showPanel(b.dataset.p); if (b.dataset.d) ST.showPanel('pDock', b.dataset.d); }; });
    // the dock's height
    var grip = $('dockGrip'), work = $('work');
    var clampDock = function (h) { return Math.max(90, Math.min(innerHeight - 200, h)); };
    try { var h = +localStorage.getItem('pc.dock'); if (h > 80) work.style.setProperty('--dock', clampDock(h) + 'px'); } catch (e) {}
    grip.addEventListener('pointerdown', function (e) {
      try { grip.setPointerCapture(e.pointerId); } catch (x) {}
      var y0 = e.clientY, h0 = $('pDock').getBoundingClientRect().height, h1 = h0;
      function move(ev) { h1 = clampDock(h0 - (ev.clientY - y0)); work.style.setProperty('--dock', h1 + 'px'); ST.redraw(); }
      function up() {
        grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
        try { localStorage.setItem('pc.dock', String(Math.round(h1))); } catch (x) {} ST.redraw();
      }
      grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
    });
    document.addEventListener('keydown', keys);
    function leaving() {
      if (ST.where === 'cloud' || ST.settings.autosave === false) ST.draftNow();
      else if (ST.dirty && (ST.fileName || !ST.pristine)) ST.save('device', true);
    }
    window.addEventListener('beforeunload', leaving);
    window.addEventListener('pagehide', function () { ST.draftNow(); });
    document.addEventListener('visibilitychange', function () { if (document.hidden) leaving(); });
    new ResizeObserver(function () { ST.redraw(); }).observe($('viewport'));
  }
  function typing() {
    var a = document.activeElement; if (!a) return false;
    if (a.tagName === 'INPUT') return !/^(checkbox|color|button|file|radio|submit)$/.test(a.type);
    return /TEXTAREA|SELECT/.test(a.tagName) || a.isContentEditable;
  }
  function keys(e) {
    if (ST.playing) return;
    var mod = e.ctrlKey || e.metaKey, k = e.key;
    // a sheet (save form, painter, a question) or a menu is open: Esc closes it, nothing else reaches the scene behind it
    var sheets = document.querySelectorAll('.shade');
    if (sheets.length || ST.openMenu) {
      if (k === 'Escape') { e.preventDefault(); if (ST.openMenu) ST.closeMenu(); else if (sheets[sheets.length - 1]._close) sheets[sheets.length - 1]._close(); }
      else if (mod && (k === 's' || k === 'S' || k === 'o' || k === 'O')) e.preventDefault();   // not the browser's own Save / Open either
      return;
    }
    if (mod && (k === 's' || k === 'S')) { e.preventDefault(); return ST.fileName ? ST.save() : ST.saveAs(); }
    if (mod && (k === 'o' || k === 'O')) { e.preventDefault(); return ST.openSheet(); }
    if (k === 'F5' || (mod && k === 'Enter')) { e.preventDefault(); return ST.play(false); }
    if (typing()) return;
    var animOn = ST.animator && ST.animator.hasSelectedKeys();
    if (mod && (k === 'z' || k === 'Z')) { e.preventDefault(); return e.shiftKey ? ST.redo() : ST.undo(); }
    if (mod && (k === 'y' || k === 'Y')) { e.preventDefault(); return ST.redo(); }
    if (mod && (k === 'd' || k === 'D')) { e.preventDefault(); return ST.duplicate(); }
    if (mod && (k === 'c' || k === 'C')) { e.preventDefault(); return animOn ? ST.animator.copyKeys() : ST.copySel(); }
    if (mod && (k === 'v' || k === 'V')) { e.preventDefault(); return ST.dockTab === 'anim' && !ST.clipboard ? ST.animator.pasteKeys() : ST.paste(); }
    if (mod && (k === 'a' || k === 'A')) { e.preventDefault(); return ST.select(ST.scene().objects.filter(function (o) { return !o.locked; }).map(function (o) { return o.id; })); }
    if (k === 'Delete' || k === 'Backspace') {
      var ae = document.activeElement; if (ae && /BUTTON|SELECT/.test(ae.tagName) && k === 'Backspace') return;
      e.preventDefault(); return animOn ? ST.animator.deleteKeys() : ST.remove();
    }
    if (k === 'Escape') return ST.select([]);
    if (k.indexOf('Arrow') === 0 && ST.sel.length && ST.view && ST.view.nudge) {
      e.preventDefault(); var n = e.shiftKey ? 10 : 1;
      return ST.view.nudge(k === 'ArrowLeft' ? -n : k === 'ArrowRight' ? n : 0, k === 'ArrowUp' ? -n : k === 'ArrowDown' ? n : 0);
    }
    if (mod || e.altKey) return;
    if (k === 'f' || k === 'F') { var o = ST.one(); if (o && ST.view.focus) ST.view.focus(o); else if (ST.view.fit) ST.view.fit(); }
    else if (k === 'k' || k === 'K') { if (ST.animator) { ST.showDock('anim'); ST.animator.keySelected(); } }
    else if ((k === 'p' || k === 'P') && ST.dockTab === 'anim') ST.animator.toggle();
    else if (k === ',' && ST.dockTab === 'anim') ST.animator.jump(-1);
    else if (k === '.' && ST.dockTab === 'anim') ST.animator.jump(1);
    else if (!ST.is3D() && (k === 'v' || k === 'h' || k === 'V' || k === 'H')) { ST.settings.tool = k.toLowerCase() === 'v' ? 'select' : 'hand'; ST.saveSettings(); ST.view.toolbar($('vbar')); }
    else if (ST.is3D() && 'grst'.indexOf(k.toLowerCase()) >= 0 && k.length === 1) { ST.settings.tool3 = { g: 'move', r: 'turn', s: 'scale', t: 'lift' }[k.toLowerCase()]; ST.saveSettings(); ST.view.toolbar($('vbar')); ST.redraw(); }
    else if (k === '?') help();
  }
  function help() {
    var rows = [['Ctrl+S', 'Save'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'], ['Ctrl+D', 'Duplicate'], ['Ctrl+C / Ctrl+V', 'Copy / paste (objects, or keys in the Animator)'],
      ['Ctrl+A', 'Select everything'], ['Del', 'Delete'], ['Arrows', 'Nudge (Shift: 10×)'], ['F5 or Ctrl+Enter', 'Play'], ['F', 'Look at the selection'],
      ['V / H', '2D: select / move the view'], ['G / T / R / S', '3D: move / lift / turn / scale'], ['K', 'Key the selection (Animator)'], ['P , .', 'Animator: play, previous key, next key'],
      ['Space + drag', 'Pan (2D)'], ['Shift + click', 'Add to the selection'], ['Double-click', 'Edit text, paint a picture, or open events']];
    var t = el('table', { style: 'width:100%;border-collapse:collapse' });
    rows.forEach(function (r) { t.appendChild(el('tr', {}, el('td', { style: 'padding:3px 8px 3px 0;white-space:nowrap' }, el('kbd', { text: r[0] })), el('td', { text: r[1] }))); });
    ST.sheet('Creator Studio', el('div', {},
      el('p', { html: '<b>Make a game in three steps:</b> put things in the scene (＋ Add), give them behaviour in <b>Events</b> (⚡ Quick has ready-made ones), and press <b>▶ Play</b>. Animate anything in the <b>Animator</b>.' }),
      el('p', { class: 'note', text: 'Games save on this device (Files › creator) by default. The cloud keeps them on all your devices, but it holds 2.5 MB, so save big games on the device. File › Export makes a web page anyone can play.' }),
      t), [{ text: '📖 Full guide', run: function () { guide(); } }, { text: 'OK', cls: 'primary' }]);
  }
  /* The whole Creator guide (assets/docs/CREATOR.md, shipped as studio/guide.md), right here. */
  function guide() {
    var box = el('div', { class: 'guide', style: 'max-width:760px;line-height:1.5' }, el('p', { class: 'note', text: 'Loading the guide…' }));
    ST.sheet('Creator guide', box, [{ text: 'Close', cls: 'primary' }]);
    PC.asset('studio/guide.md').then(function (md) { box.innerHTML = markdown(md); }, function () {
      box.innerHTML = ''; box.appendChild(el('p', { text: 'The guide could not be opened here. It is also in the Guides tab (Creator).' }));
    });
  }
  function markdown(md) {
    var esc = ST.esc, out = [], list = '', code = false;
    var inline = function (t) {
      return esc(t).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
    };
    var end = function () { if (list) { out.push('</' + list + '>'); list = ''; } };
    String(md).split('\n').forEach(function (line) {
      if (/^```/.test(line)) { end(); out.push(code ? '</code></pre>' : '<pre style="white-space:pre-wrap"><code>'); code = !code; return; }
      if (code) { out.push(esc(line) + '\n'); return; }
      var h = /^(#{1,4})\s+(.*)/.exec(line), ul = /^\s*[-*]\s+(.*)/.exec(line), ol = /^\s*\d+\.\s+(.*)/.exec(line);
      if (h) { end(); var n = Math.min(4, h[1].length + 1); out.push('<h' + n + '>' + inline(h[2]) + '</h' + n + '>'); }
      else if (ul || ol) { var want = ul ? 'ul' : 'ol'; if (list !== want) { end(); out.push('<' + want + '>'); list = want; } out.push('<li>' + inline((ul || ol)[1]) + '</li>'); }
      else if (!line.trim()) end();
      else if (list && /^\s{2,}\S/.test(line)) out[out.length - 1] = out[out.length - 1].replace(/<\/li>$/, ' ' + inline(line.trim()) + '</li>');
      else { end(); out.push('<p>' + inline(line) + '</p>'); }
    });
    end(); if (code) out.push('</code></pre>');
    return out.join('');
  }

  // ================================================================ start
  function start() {
    try { ST.settings = JSON.parse(localStorage.getItem('pc.studio') || '{}') || {}; } catch (e) { ST.settings = {}; }
    try { localStorage.setItem('pc.mode', 'advanced'); } catch (e) {}
    wire();
    var first = ST.TEMPLATES.platformer.make();
    PC.ready.then(function () {
      PC.call('settings', { set: { mode: 'advanced' } });
      var last = null; try { last = JSON.parse(localStorage.getItem('pc.last') || 'null'); } catch (e) {}
      return PC.call('games', {}).then(function (info) {
        var newest = (info.games || [])[0];
        var want = last && (last.where === 'cloud' || (info.games || []).some(function (g) { return g.name === last.name; })) ? last : newest ? { name: newest.name, where: 'device' } : null;
        if (!want) {
          ST.load(first, 'device'); ST.dirty = false; ST.pristine = true; ST.showSaved();
          PC.call('draft_list', {}).then(function (r) { if (!(r && r.drafts && r.drafts.length)) setTimeout(ST.newSheet, 300); });
          return;
        }
        return PC.call('game_load', { name: want.name, where: want.where }).then(function (r) {
          if (r.ok) { try { ST.load(r.game, want.where, want.name); return; } catch (e) { r = { error: 'Your last game is damaged: ' + e.message }; } }
          ST.load(first, 'device'); ST.pristine = true; ST.toast(r.error || 'Could not open your last game.', 4000);
        });
      });
    }).then(function () {}, function (e) {
      // whatever went wrong, the editor must still come up with a game in it
      if (!ST.game) { try { ST.load(ST.TEMPLATES.empty2d.make(), 'device'); ST.pristine = true; } catch (x) {} }
      ST.toast('Start-up problem: ' + (e && e.message || e), 5000);
    }).then(function () { if (ST.game) { ST.showDock('events'); ST.showPanel('pCenter'); } }).then(function () {
      // changes to a cloud game that were never saved there (the app was closed, or the cloud was out of reach)
      return PC.call('draft_list', {}).then(function (r) {
        var drafts = (r && r.drafts) || [];
        if (!drafts.length) return;
        var open = drafts.filter(function (d) { return (d.where || 'cloud') === (ST.where === 'cloud' ? 'cloud' : 'device') && d.name === ST.fileName; })[0] || drafts[0];
        ST.offerDraft(open.name, open.where);
      });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
}());
