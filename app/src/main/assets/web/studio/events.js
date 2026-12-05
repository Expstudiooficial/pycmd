/* Creator Studio - Events: scripts made of blocks, Scratch-style, one list per
   object (and one for the scene). Drag blocks from the palette, or tap to add;
   every input takes an expression and is checked as you type. */
(function () {
  'use strict';
  var S = window.PyStudio, ST = window.ST, el = ST.el;
  var E = ST.events = { cat: 'motion', search: '', focus: null, selBlock: null, lastInput: null };
  var catColor = {}; S.CATS.forEach(function (c) { catColor[c.id] = c.color; });

  function owner() {
    var one = ST.one();
    if (one) return { obj: one, scripts: one.scripts || (one.scripts = []), name: one.name };
    var sc = ST.scene(); sc.scripts = sc.scripts || [];
    return { obj: null, scripts: sc.scripts, name: 'the scene' };
  }
  function opsFor() {
    var three = ST.is3D();
    return Object.keys(S.OPS).filter(function (k) { var o = S.OPS[k]; return !(o.dim === '3d' && !three); });
  }
  function freshBlock(op) {
    var spec = S.OPS[op], a = {};
    for (var k in spec.args) a[k] = spec.args[k][1];
    if (spec.args.clip && !a.clip) a.clip = ((ST.game.clips || [])[0] || {}).name || '';
    if (spec.args.scene && !a.scene) a.scene = (ST.game.scenes[1] || ST.game.scenes[0]).id;
    if (spec.args.img && !a.img) a.img = ((ST.game.assets || []).filter(function (x) { return x.type === 'image'; })[0] || {}).id || '';
    if (spec.args.snd && !a.snd) a.snd = ((ST.game.assets || []).filter(function (x) { return x.type === 'sound'; })[0] || {}).id || '';
    var b = { op: op, a: a };
    if (spec.wrap) b.in = [];
    if (spec.wrap === 2) b.else = [];
    return b;
  }
  function freshScript(type) {
    var ev = S.EVENTS[type], a = {};
    for (var k in ev.args || {}) a[k] = ev.args[k][1];
    if (type === 'clipend') a.clip = ((ST.game.clips || [])[0] || {}).name || '';
    return { id: ST.uid('s'), on: { type: type, a: a }, do: [] };
  }
  E.freshBlock = freshBlock; E.freshScript = freshScript;

  // ---------------------------------------------------------------- names for dropdowns
  function names() {
    // the whole game is walked for this, so keep the answer until something is edited (ST.rev changes on every edit and undo)
    var key = ST.rev + '|' + ST.sceneId, hit = E._nm;
    if (hit && hit.game === ST.game && hit.key === key) return hit.val;
    var val = namesNow(); E._nm = { game: ST.game, key: key, val: val }; return val;
  }
  function namesNow() {
    var g = ST.game, sc = ST.scene(), objs = [], tags = {}, vars = {}, msgs = {};
    sc.objects.forEach(function (o) {
      objs.push(o.name); (o.tags || '').split(/\s+/).forEach(function (t) { if (t) tags['#' + t] = 1; });
      Object.keys(o.vars || {}).forEach(function (v) { vars[v] = 1; });
    });
    Object.keys(g.globals || {}).forEach(function (v) { vars[v] = 1; }); Object.keys(sc.vars || {}).forEach(function (v) { vars[v] = 1; });
    var walk = function (list) { (list || []).forEach(function (b) { if (b.a && b.a.name && /var|my|save/.test(b.op)) vars[b.a.name] = 1; if (b.a && b.a.msg) msgs[b.a.msg] = 1; walk(b.in); walk(b.else); }); };
    g.scenes.forEach(function (s) { (s.scripts || []).concat.apply([], s.objects.map(function (o) { return o.scripts || []; })).concat(s.scripts || []).forEach(function (x) { if (x.on && x.on.a && x.on.a.msg) msgs[x.on.a.msg] = 1; walk(x.do); }); });
    return { objs: objs, tags: Object.keys(tags), vars: Object.keys(vars), msgs: Object.keys(msgs) };
  }
  /* One <datalist> per kind for the whole editor (made by draw, thrown away with it) instead of one per input:
     a big scene had thousands of identical <option>s, and every id had to stay unique. */
  function datalist(id, items) { var d = el('datalist', { id: id }); items.forEach(function (i) { d.appendChild(el('option', { value: i })); }); return d; }

  // ---------------------------------------------------------------- one input
  /* `put(key, value)` only sets the value in the block. Editing is live: the first change after you
     focus an input is one undo step, every keystroke is in the game at once, and nothing redraws -
     so an edit is never lost to a blur that never came (a drag, a menu, Play pressed) and the input
     keeps its focus while you type. */
  function argInput(holder, key, kind, value, put, nm, spec) {
    var input, started = false, last = value == null ? '' : String(value);
    var live = function (v) {
      v = String(v);
      if (!started) { if (v === last) return; started = true; ST.remember(); }
      last = v; put(key, v); ST.touched([]);
    };
    var onPick = function () { live(input.value); started = false; };
    kind = kind || 'num';
    if (kind === 'code') return codeInput(key, value, put, spec);
    if (kind.indexOf('choice:') === 0) {
      input = el('select', {}); kind.slice(7).split('|').forEach(function (c) { input.appendChild(el('option', { value: c, text: c })); });
      input.value = value; input.onchange = onPick;
    } else if (kind === 'key') {
      input = el('select', {}); S.KEYS.forEach(function (k) { input.appendChild(el('option', { value: k, text: k === 'any' ? 'any key' : k })); });
      input.value = value; input.onchange = onPick;
    } else if (kind === 'ease') {
      input = el('select', {}); S.EASES.forEach(function (k) { input.appendChild(el('option', { value: k, text: k })); });
      input.value = value || 'linear'; input.onchange = onPick;
    } else if (kind === 'prop') {
      input = el('select', {}); Object.keys(S.PROPS).forEach(function (k) { input.appendChild(el('option', { value: k, text: k })); });
      input.value = value; input.onchange = onPick;
    } else if (kind === 'color') {
      input = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff' });
      input.addEventListener('input', function () { live(input.value); }); input.onchange = onPick;
    } else if (kind === 'image' || kind === 'sound') {
      input = el('select', {}); input.appendChild(el('option', { value: '', text: '(pick)' }));
      (ST.game.assets || []).filter(function (a) { return a.type === kind; }).forEach(function (a) { input.appendChild(el('option', { value: a.id, text: a.name })); });
      input.value = value || ''; input.onchange = onPick;
    } else if (kind === 'scene') {
      input = el('select', {}); ST.game.scenes.forEach(function (s) { input.appendChild(el('option', { value: s.id, text: s.name })); });
      input.value = value; input.onchange = onPick;
    } else if (kind === 'clip') {
      input = el('select', {}); input.appendChild(el('option', { value: '', text: (ST.game.clips || []).length ? '(pick)' : '(make one in Animator)' }));
      (ST.game.clips || []).forEach(function (c) { input.appendChild(el('option', { value: c.name, text: c.name })); });
      input.value = value || ''; input.onchange = onPick;
    } else {
      input = el('input', { value: value == null ? '' : value, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off' });
      var list = kind === 'obj' ? 'evdl-obj' : kind === 'var' ? 'evdl-var' : kind === 'msg' ? 'evdl-msg' : '';
      if (list) input.setAttribute('list', list);
      var expr = kind === 'num' || kind === 'cond' || kind === 'str';
      if (expr) {
        input.className = 'ex' + (kind !== 'num' || String(value).length > 8 ? ' wide' : '');
        var check = function () { var why = S.check(input.value, kind === 'str'); input.classList.toggle('bad', !!why); input.title = why || (kind === 'str' ? 'Text - put an expression in {braces}, like Score: {score}' : 'An expression: a number, a variable, or maths like x + 5'); };
        check(); input.addEventListener('input', check);
        input.addEventListener('focus', function () { E.lastInput = input; });
      } else input.className = 'ex wide';
      input.addEventListener('input', function () { live(input.value); });
      input.addEventListener('change', onPick);
    }
    input.addEventListener('focus', function () { started = false; });
    input.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter' && input.tagName === 'INPUT') input.blur(); });
    input.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    return input;
  }
  function label(holder, spec, a, put, nm) {
    var parts = spec.label.split(/(\{\w+\})/);
    parts.forEach(function (p) {
      var m = /^\{(\w+)\}$/.exec(p);
      if (!m) { if (p.trim()) holder.appendChild(el('span', { text: p.trim() })); return; }
      var arg = (spec.args || {})[m[1]] || ['num', ''];
      holder.appendChild(argInput(holder, m[1], arg[0], a[m[1]] == null ? arg[1] : a[m[1]], put, nm, spec));
    });
  }

  // ---------------------------------------------------------------- the JavaScript box
  E.JS_EXAMPLES = [
    { title: 'Move with the arrow keys', where: 'Put it in "every frame".', mode: 'run', code: 'const speed = 220;   // pixels per second\nif (input.key("ArrowLeft"))  me.x -= speed * game.dt;\nif (input.key("ArrowRight")) me.x += speed * game.dt;\nif (input.key("ArrowUp"))    me.y -= speed * game.dt;\nif (input.key("ArrowDown"))  me.y += speed * game.dt;' },
    { title: 'Collect every coin that touches me', where: 'Put it in "every frame". Needs objects tagged coin.', mode: 'run', code: 'for (const coin of objects.all("#coin")) {\n  if (me.touching(coin)) {\n    destroy(coin);\n    vars.score += 1;\n    sound.sfx("coin");\n  }\n}' },
    { title: 'Make an enemy every 1 to 3 seconds', where: 'Put it in "when the scene starts". It keeps going by itself.', mode: 'run', code: 'while (true) {\n  const e = spawn("Enemy", random(40, game.width - 40), -30);\n  e.vy = random(80, 200);\n  await wait(randint(1, 3));   // pause this code, not the game\n}' },
    { title: 'Chase the player', where: 'Put it in "every frame".', mode: 'run', code: 'const p = objects.get("Player");\nif (p) {\n  const a = Math.atan2(p.y - me.y, p.x - me.x);\n  me.x += Math.cos(a) * 90 * game.dt;\n  me.y += Math.sin(a) * 90 * game.dt;\n}' },
    { title: 'Shoot when Space is pressed', where: 'Put it in "every frame". Needs an object called Bullet.', mode: 'run', code: 'if (input.pressed("Space")) {\n  const b = spawn("Bullet", me.x, me.y - 30);\n  b.vy = -600;\n  sound.sfx("laser");\n}' },
    { title: 'Game over and a saved best score', where: 'Put it in "every frame".', mode: 'run', code: 'if (vars.lives <= 0) {\n  if (vars.score > game.load("best", 0)) game.save("best", vars.score);\n  game.end("Game over! Score: " + vars.score);\n}' },
    { title: 'Hit effect: shake, flash and sparks', where: 'Put it in a "when it starts touching" script.', mode: 'run', code: 'game.shake(10, 0.3);\ngame.flash("#ff0000", 0.2);\ngame.burst(me.x, me.y, 25, "#ffd166");\nsound.sfx("hit");\nvars.lives -= 1;' },
    { title: 'A JavaScript value: distance to the pointer', where: 'For the "JavaScript value" and "if the JavaScript value" blocks.', mode: 'value', code: 'Math.hypot(me.x - input.x, me.y - input.y)' },
    { title: 'A JavaScript condition: a pulse', where: 'For the "if the JavaScript value" block - true for half of every second.', mode: 'value', code: 'Math.sin(game.time * 2 * Math.PI) > 0' },
    { title: 'Time guard: this loop is stopped, the game keeps going', where: 'Try it - after 100 ms you get a message with the line number.', mode: 'run', code: 'let n = 0;\nwhile (true) {\n  n++;   // never ends - the player stops it for you\n}' }
  ];
  E.JS_REF = [
    ['game', 'time, dt (seconds since last frame), frame, fps, width, height, scene, over, gravity, timeScale, is3D'],
    ['game.broadcast(msg)', 'send a message (like the Send message block)'],
    ['game.goScene(name or number)', 'change scene; game.restart() starts this one again'],
    ['game.end(text)', 'end the game with a message'],
    ['game.shake(power, secs)  game.flash(colour, secs)', 'screen effects'],
    ['game.burst(x, y, n, colour)', 'a burst of particles'],
    ['game.message(text, secs)', 'a message on the screen'],
    ['game.save(name, value)  game.load(name, fallback)', 'remember values on this device'],
    ['game.camera', 'x, y, zoom, follow(name)'],
    ['me  (also: self)', 'this object: x, y, z, rot, w, h, sx, sy, opacity, visible, color, text, vx, vy, name, tags, vars'],
    ['me.moveBy(dx, dy)  me.moveTo(x, y)', 'move'],
    ['me.say(text, secs)  me.show()  me.hide()  me.destroy()', 'looks and life'],
    ['me.touching(name, tag or object)', 'true if touching it ("edge" and "mouse" work too)'],
    ['me.distanceTo(name)  me.angleTo(name)  me.lookAt(name)', 'where others are (angles in degrees)'],
    ['me.hasTag(t)  me.addTag(t)  me.clone(x, y)  me.push(fx, fy)  me.jump(power)', 'more helpers'],
    ['objects.get(name)', 'one object, or null. It has the same helpers as me'],
    ['objects.all(name or "#tag")  objects.count(...)  objects.tagged(tag)', 'lists and counts'],
    ['objects.nearest(x, y, name)', 'the closest object'],
    ['vars.score', 'read or write a variable (mine first, then the scene\'s, then the game\'s)'],
    ['input.key(k)  input.pressed(k)  input.released(k)', 'keys: "Space", "ArrowLeft", "A" ...'],
    ['input.x  input.y  input.down', 'the pointer in game coordinates'],
    ['input.tiltX  input.tiltY', 'phone tilt'],
    ['sound.beep(freq, secs)  sound.note("C5")  sound.sfx("coin")', 'play sounds; sound.play(name) plays an uploaded one'],
    ['spawn(name, x, y, props)  destroy(objectOrName)', 'make and remove objects'],
    ['await wait(secs)  await waitUntil(() => cond)  await nextFrame()', 'pause the code (the game goes on). Using await makes the block wait.'],
    ['random(a, b)  randint(a, b)  choose(...)  clamp  lerp  dist  rad  deg  print(...)', 'small helpers; print writes to the log']
  ];
  E.jsHelp = function (mode, use) {
    var body = el('div', { class: 'jshelp' });
    body.appendChild(el('p', { text: mode === 'value' ? 'Write one expression, or code that ends with return. Whatever it gives back is the value.' : 'Write normal JavaScript. It runs every time the script reaches this block, inside the game only.' }));
    var tips = el('ul', { class: 'jstips' });
    ['Put it in "every frame" to run it all the time, or in "when the scene starts" for a loop with await.',
      'A loop that runs for more than 100 ms is stopped, so a mistake cannot freeze the game. After 3 stops the block is switched off.',
      'Mistakes show in the play log with the object name and line number. The game keeps going.',
      'It cannot touch the editor, your files or the internet. It only sees the game.'].forEach(function (t) { tips.appendChild(el('li', { text: t })); });
    body.appendChild(tips);
    body.appendChild(el('h4', { text: 'What you can use' }));
    var ref = el('div', { class: 'jsref' });
    E.JS_REF.forEach(function (r) { ref.appendChild(el('div', { class: 'jsrow' }, el('code', { text: r[0] }), el('span', { text: r[1] }))); });
    body.appendChild(ref);
    body.appendChild(el('h4', { text: 'Examples - copy or use' }));
    E.JS_EXAMPLES.forEach(function (x) {
      if (x.mode !== mode) return;
      var pre = el('pre', { class: 'jscode', text: x.code });
      var copy = el('button', { text: 'Copy', onclick: function () {
        var done = function () { ST.toast('Copied', 900); };
        try { navigator.clipboard.writeText(x.code).then(done, function () { fallback(); }); } catch (e) { fallback(); }
        function fallback() { var r = document.createRange(); r.selectNodeContents(pre); var sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r); try { document.execCommand('copy'); done(); } catch (e) { ST.toast('Select the code and copy it'); } }
      } });
      var useBtn = use ? el('button', { class: 'primary', text: 'Use this', onclick: function () { use(x.code); sh.close(); } }) : null;
      body.appendChild(el('div', { class: 'jsex' }, el('b', { text: x.title }), el('div', { class: 'note', text: x.where }), pre, el('div', { class: 'row' }, copy, useBtn)));
    });
    var sh = ST.sheet('JavaScript help', body, [{ text: 'Close' }], { wide: true });
  };
  function codeInput(key, value, put, spec) {
    var mode = spec && spec.codeMode || 'run', started = false, last = value == null ? '' : String(value);
    var ta = el('textarea', { class: 'code', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', wrap: 'off', rows: 3, 'aria-label': 'JavaScript code' });
    ta.value = last;
    var status = el('div', { class: 'codestat' });
    function size() { ta.rows = Math.max(3, Math.min(16, ta.value.split('\n').length)); }
    function check() { var why = S.jsCheck(ta.value, mode); status.textContent = why ? '⚠ ' + why : '✓ the code reads fine'; status.className = 'codestat' + (why ? ' bad' : ''); ta.classList.toggle('bad', !!why); }
    function live() {
      var v = ta.value; if (!started) { if (v === last) return; started = true; ST.remember(); }
      last = v; put(key, v); ST.touched([]);
    }
    var help = el('button', { class: 'codehelp', text: '? Help', title: 'The list of helpers and copy-paste examples', onclick: function (e) {
      e.stopPropagation(); E.jsHelp(mode, function (code) { ta.value = code; started = false; live(); size(); check(); });
    } });
    ta.addEventListener('input', function () { live(); size(); check(); });
    ta.addEventListener('focus', function () { started = false; });
    ta.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    ta.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') { ta.blur(); return; }
      var v = ta.value, s = ta.selectionStart, en = ta.selectionEnd;
      if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        var ls = v.lastIndexOf('\n', s - 1) + 1;
        if (s !== en || e.shiftKey) {   // indent or outdent every selected line
          var block = v.slice(ls, en), lines = block.split('\n'), out = lines.map(function (l) { return e.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : '  ' + l; }).join('\n');
          ta.value = v.slice(0, ls) + out + v.slice(en); ta.selectionStart = ls; ta.selectionEnd = ls + out.length;
        } else { ta.value = v.slice(0, s) + '  ' + v.slice(en); ta.selectionStart = ta.selectionEnd = s + 2; }
        ta.dispatchEvent(new Event('input'));
      } else if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.shiftKey && s === en) {   // keep the indent of the line above
        var line = v.slice(v.lastIndexOf('\n', s - 1) + 1, s), ind = /^[ \t]*/.exec(line)[0] + (/[{(\[]\s*$/.test(line) ? '  ' : '');
        e.preventDefault(); ta.value = v.slice(0, s) + '\n' + ind + v.slice(en); ta.selectionStart = ta.selectionEnd = s + 1 + ind.length; ta.dispatchEvent(new Event('input'));
      }
    });
    size(); check();
    return el('div', { class: 'codebox' }, el('div', { class: 'codehead' }, el('span', { text: mode === 'value' ? 'JavaScript value' : 'JavaScript' }), help), ta, status);
  }

  // ---------------------------------------------------------------- drawing
  E.mount = function (body) {
    var wrap = el('div', { class: 'ev' }), pal = el('div', { class: 'palette' }), scripts = el('div', { class: 'scripts', id: 'evScripts' });
    wrap.appendChild(pal); wrap.appendChild(scripts); body.appendChild(wrap);
    E.pal = pal; E.box = scripts; E.sbox = null;
    var tools = document.getElementById('dockTools');
    tools.appendChild(el('button', { class: 'ghost', text: 'ƒx', title: 'Put a function, value, variable or object name into the input you were typing in', onclick: function (e) { E.helper(e.currentTarget); } }));
    tools.appendChild(el('button', { text: '⚡ Quick', title: 'Ready-made behaviours', onclick: function (e) { E.quickMenu(e.currentTarget); } }));
    tools.appendChild(el('button', { class: 'primary', text: '＋ When…', onclick: function (e) { E.addScriptMenu(e.currentTarget); } }));
    E.drawPalette(); E.draw();
  };
  // ---------------------------------------------------------------- the palette (browse by category, or search everything)
  var SYN = { color: 'colour', colour: 'color', picture: 'image', image: 'picture', sprite: 'picture', hp: 'health', health: 'var', speed: 'velocity', delete: 'destroy', remove: 'delete', hit: 'touch', collide: 'touch', fall: 'gravity', random: 'chance' };
  var index = null, nodes = {};
  function plainName(label) { return label.replace(/\{\w+\}/g, ' ').replace(/\s+/g, ' ').trim(); }
  function words(t) { return String(t).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean); }
  function catName(id) { for (var i = 0; i < S.CATS.length; i++) if (S.CATS[i].id === id) return S.CATS[i].name; return id; }
  function buildIndex() {
    if (index) return index;
    index = [];
    Object.keys(S.OPS).forEach(function (k) {
      var o = S.OPS[k], name = plainName(o.label).toLowerCase();
      index.push({ kind: 'op', id: k, cat: o.cat, dim3: o.dim === '3d', name: name, nameWords: words(name), idText: k.replace(/_/g, ' '), catName: catName(o.cat).toLowerCase(), desc: String(o.desc || '').toLowerCase() });
    });
    Object.keys(S.EVENTS).forEach(function (k) {
      var e = S.EVENTS[k], name = 'when ' + plainName(e.label.replace(/^when\s+/, '')).toLowerCase();
      index.push({ kind: 'event', id: k, cat: 'events', obj: !!e.obj || S.OBJ_ONLY.indexOf(k) >= 0, name: name, nameWords: words(name + ' event'), idText: k, catName: 'events', desc: String(e.desc || '').toLowerCase() });
    });
    Object.keys(S.FUNCS).forEach(function (k) {
      var doc = S.FUNCS[k], cut = doc.indexOf(' - '), name = (cut > 0 ? doc.slice(0, cut) : doc).toLowerCase(), cat = (S.FUNC_CAT || {})[k] || 'math';
      index.push({ kind: 'fn', id: k, cat: cat, name: name, nameWords: words(k + ' function ' + name), idText: k.toLowerCase(), catName: catName(cat).toLowerCase(), desc: String(cut > 0 ? doc.slice(cut + 3) : '').toLowerCase() });
    });
    index.forEach(function (it) { it.descWords = words(it.desc); });
    return index;
  }
  function subseq(w, text) { var j = 0; for (var i = 0; i < text.length && j < w.length; i++) if (text[i] === w[j]) j++; return j === w.length; }
  /* How well an item fits the words typed: 0 = not at all. Every typed word has to fit somewhere. */
  function score(it, terms) {
    var total = 0;
    for (var t = 0; t < terms.length; t++) {
      var alts = [terms[t]], s = 0; if (SYN[terms[t]]) alts.push(SYN[terms[t]]);
      for (var a = 0; a < alts.length; a++) {
        var w = alts[a], sc = 0;
        if (it.nameWords.indexOf(w) >= 0) sc = 12;
        else if (it.nameWords.some(function (x) { return x.indexOf(w) === 0; })) sc = 9;
        else if (it.name.indexOf(w) >= 0) sc = 7;
        else if (it.idText.indexOf(w) >= 0) sc = 6;
        else if (it.catName.indexOf(w) === 0 || it.cat === w) sc = 5;
        else if (it.descWords.some(function (x) { return x.indexOf(w) === 0; })) sc = 3;
        else if (it.desc.indexOf(w) >= 0) sc = 2;
        else if (w.length >= 3 && subseq(w, it.name.replace(/\s/g, ''))) sc = 1;
        if (sc > s) s = sc;
      }
      if (!s) return 0;
      total += s;
    }
    return total - it.name.length * 0.01 + (it.kind === 'op' ? 0.5 : 0);
  }
  E.search = '';
  E.find = function (query) {
    var three = ST.is3D(), list = buildIndex().filter(function (it) { return !it.dim3 || three; });
    var q = String(query || '').toLowerCase().trim(), terms = words(q);
    if (!terms.length) {
      var cat = E.cat === 'd3' && !three ? 'motion' : E.cat;
      if (!cat) { var order = {}; S.CATS.forEach(function (c, i) { order[c.id] = i; }); return list.slice().sort(function (a, b) { return (order[a.cat] || 0) - (order[b.cat] || 0) || (a.kind === 'fn') - (b.kind === 'fn'); }); }
      var rank = { op: 0, event: 0, fn: 1 };
      return list.filter(function (it) { return it.cat === cat; }).sort(function (a, b) { return rank[a.kind] - rank[b.kind]; });
    }
    var hits = [];
    list.forEach(function (it) { var s = score(it, terms); if (s > 0) hits.push({ it: it, s: s }); });
    hits.sort(function (a, b) { return b.s - a.s || a.it.name.length - b.it.name.length; });
    return hits.map(function (h) { return h.it; });
  };
  function node(it) {
    var key = it.kind + ':' + it.id; if (nodes[key]) return nodes[key];
    var n;
    if (it.kind === 'op') {
      var o = S.OPS[it.id], text = o.label.replace(/\{(\w+)\}/g, function (m, a) { var d = o.args[a] && o.args[a][1]; return '[' + (d === '' || d == null ? a : String(d).split('\n')[0].slice(0, 18)) + ']'; });
      n = el('div', { class: 'pblock', style: '--c:' + catColor[o.cat], title: (o.desc ? o.desc + ' - ' : '') + 'Drag it into a script, or tap to add it' }, el('span', { text: text + (o.wrap ? ' …' : '') }));
      E.dragSource(n, function () { return freshBlock(it.id); }, true);
    } else if (it.kind === 'event') {
      var ev = S.EVENTS[it.id];
      n = el('div', { class: 'pblock pevent', style: '--c:#e09f0f', title: (ev.desc ? ev.desc + ' - ' : '') + 'Tap to start a new script with this event' }, el('span', { text: '⚑ ' + ev.label.replace(/\{(\w+)\}/g, function (m, a) { return '[' + a + ']'; }) }));
      n.addEventListener('click', function () { E.addEvent(it.id); });
    } else {
      var doc = S.FUNCS[it.id];
      n = el('div', { class: 'pblock pfn', style: '--c:' + (catColor[it.cat] || '#888'), title: 'A function for expressions. Tap an input on a block first, then tap this to put it in.' }, el('span', { text: 'ƒ ' + doc }));
      n.addEventListener('click', function () { E.insertText(it.id + '()', true); });
    }
    if (it.desc) n.appendChild(el('div', { class: 'pdesc', text: it.desc }));
    n.setAttribute('data-k', key); return n;
  }
  E.insertText = function (text, caretInside) {
    var input = E.lastInput;
    if (!input || !document.body.contains(input)) return ST.toast('Tap into an input on a block first, then tap the function.');
    var s = input.selectionStart == null ? input.value.length : input.selectionStart, e = input.selectionEnd == null ? s : input.selectionEnd;
    input.value = input.value.slice(0, s) + text + input.value.slice(e);
    var at = s + text.length - (caretInside && /\)$/.test(text) ? 1 : 0);
    input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change')); input.focus();
    try { input.setSelectionRange(at, at); } catch (x) { /* not a text input */ }
  };
  E.addEvent = function (type) {
    var own = owner();
    if (!own.obj && S.OBJ_ONLY.indexOf(type) >= 0) return ST.toast('That one is for an object - select one first.');
    var s = freshScript(type);
    ST.change(function () { own.scripts.push(s); E.focus = s.id; E.selBlock = null; }, ['events', 'outliner']);
    ST.toast('Added "' + S.EVENTS[type].label.replace(/\{\w+\}/g, '…') + '"', 1400);
  };
  E.addItem = function (it) {
    if (it.kind === 'op') E.tapAdd(freshBlock(it.id));
    else if (it.kind === 'event') E.addEvent(it.id);
    else E.insertText(it.id + '()', true);
  };
  E.drawPalette = function () {
    var pal = E.pal; if (!pal) return;
    var three = ST.is3D();
    if (!E.sbox || E.sbox.pal !== pal) {
      pal.innerHTML = '';
      var input = el('input', { type: 'search', class: 'psearch', placeholder: 'Search blocks…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go', 'aria-label': 'Search blocks' });
      var count = el('span', { class: 'pcount', 'aria-live': 'polite' });
      var clear = el('button', { class: 'ghost pclear', text: '✕', title: 'Clear (Esc)', hidden: true, onclick: function () { input.value = ''; run(); input.focus(); } });
      var bar = el('div', { class: 'pbar2' }, input, clear, count);
      var cats = el('div', { class: 'cats' }), list = el('div', { class: 'scroll plist' });
      pal.appendChild(bar); pal.appendChild(cats); pal.appendChild(list);
      var timer = 0;
      E.sbox = { pal: pal, input: input, count: count, clear: clear, cats: cats, list: list, hot: -1, hits: [] };
      var run = function () { E.search = input.value; clear.hidden = !input.value; E.sbox.hot = 0; fill(); };
      input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(run, 60); });
      input.addEventListener('keydown', function (e) {
        e.stopPropagation();
        var sb = E.sbox;
        if (e.key === 'Escape') { if (input.value) { input.value = ''; run(); e.preventDefault(); } else input.blur(); }
        else if (e.key === 'Enter') { clearTimeout(timer); run(); var it = sb.hits[Math.max(0, sb.hot)]; if (it) { E.addItem(it); input.select(); } e.preventDefault(); }
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (!sb.hits.length) return; sb.hot = Math.max(0, Math.min(sb.hits.length - 1, sb.hot + (e.key === 'ArrowDown' ? 1 : -1))); mark(true); e.preventDefault(); }
      });
      input.addEventListener('search', function () { run(); });
    }
    var sb = E.sbox; sb.input.value = E.search;
    sb.cats.innerHTML = '';
    var chip = function (id, name, color) {
      sb.cats.appendChild(el('span', { class: 'chip' + (E.cat === id && !E.search ? ' on' : ''), style: '--c:' + color, text: name, onclick: function () { E.cat = id; E.search = ''; sb.input.value = ''; sb.clear.hidden = true; sb.hot = -1; E.drawPalette(); } }));
    };
    chip('', 'All', '#8892a6'); chip('events', 'Events', '#e09f0f');
    S.CATS.filter(function (c) { return c.id !== 'events' && (c.id !== 'd3' || three); }).forEach(function (c) { chip(c.id, c.name, c.color); });
    function mark(scroll) {
      var kids = sb.list.querySelectorAll('.pblock');
      Array.prototype.forEach.call(kids, function (k) { k.classList.remove('hot'); });
      var it = sb.hits[sb.hot]; if (!it || !E.search) return;
      var n = sb.list.querySelector('[data-k="' + it.kind + ':' + it.id + '"]'); if (n) { n.classList.add('hot'); if (scroll && n.scrollIntoView) n.scrollIntoView({ block: 'nearest' }); }
    }
    function fill() {
      var hits = E.find(E.search), searching = !!E.search.trim(), shown = hits.slice(0, E.limit || 150);
      sb.hits = hits; sb.list.innerHTML = ''; sb.pal.classList.toggle('searching', searching);
      var last = '';
      shown.forEach(function (it) {
        var h = ''; if (!searching) { if (!E.cat) h = catName(it.cat); else if (it.kind === 'fn') h = 'Functions (for inputs)'; }
        if (h && h !== last) { last = h; sb.list.appendChild(el('div', { class: 'phead', text: h })); }
        sb.list.appendChild(node(it));
      });
      if (hits.length > shown.length) sb.list.appendChild(el('button', { class: 'pmore', text: 'Show ' + (hits.length - shown.length) + ' more', onclick: function () { E.limit = (E.limit || 150) + 300; fill(); } }));
      if (!hits.length) sb.list.appendChild(el('p', { class: 'note pad', text: 'No block matches "' + E.search.trim() + '". Try another word, like move, colour or timer.' }));
      sb.count.textContent = hits.length + (hits.length === 1 ? ' block' : ' blocks');
      if (searching) sb.list.scrollTop = 0;
      mark(false);
    }
    E.limit = 150; fill();
  };
  E.draw = function () {
    var box = E.box; if (!box || !document.body.contains(box)) return;
    ST.closeMenu();      // a menu still open was made for blocks that may be gone (undo, redo, another object)
    var keep = box.scrollTop, own = owner(), nm = names();
    box.innerHTML = '';
    E.slots = []; E.selSeen = false;
    if (E.is3D !== ST.is3D()) { E.is3D = ST.is3D(); if (E.cat === 'd3' && !E.is3D) E.cat = 'motion'; E.drawPalette(); }
    box.appendChild(datalist('evdl-obj', ['me', 'mouse', 'edge'].concat(nm.objs, nm.tags)));
    box.appendChild(datalist('evdl-var', nm.vars)); box.appendChild(datalist('evdl-msg', nm.msgs));
    var head = el('div', { class: 'row', style: 'margin-bottom:8px;flex-wrap:wrap' });
    var who = el('select', {}); who.appendChild(el('option', { value: '', text: '🎬 The scene' }));
    ST.scene().objects.forEach(function (o) { who.appendChild(el('option', { value: o.id, text: ST.icon(o.type) + ' ' + o.name + ((o.scripts || []).length ? ' · ' + o.scripts.length : '') })); });
    who.value = own.obj ? own.obj.id : ''; who.onchange = function () { ST.select(who.value ? [who.value] : []); };
    head.appendChild(el('b', { text: 'Events of' })); head.appendChild(who);
    if (ST.sel.length > 1) head.appendChild(el('span', { class: 'warn', text: 'Several are selected - showing the scene. Select one to edit its events.' }));
    box.appendChild(head);
    if (!own.scripts.length) {
      box.appendChild(el('div', { class: 'note', html: 'No scripts yet for <b>' + ST.esc(own.name) + '</b>. Press <b>＋ When…</b> to start one, or <b>⚡ Quick</b> for a ready-made behaviour (move with the keys, collect coins, shoot…). Then drag blocks in from the left.' }));
    }
    own.scripts.forEach(function (s) { box.appendChild(E.drawScript(s, own, nm)); });
    if (E.selBlock && !E.selSeen) E.selBlock = null;   // it was in a script that is gone (undo) or not on show
    box.scrollTop = keep;
  };
  E.drawScript = function (s, own, nm) {
    var card = el('div', { class: 'script' + (s.off ? ' off' : '') + (E.focus === s.id ? ' focus' : ''), onpointerdown: function () { if (E.focus !== s.id) { E.focus = s.id; Array.prototype.forEach.call(E.box.querySelectorAll('.script'), function (x) { x.classList.remove('focus'); }); card.classList.add('focus'); } } });
    var hat = el('div', { class: 'hat' });
    var type = el('select', {});
    Object.keys(S.EVENTS).forEach(function (k) { type.appendChild(el('option', { value: k, text: S.EVENTS[k].label.replace(/\{\w+\}/g, '…') })); });
    type.value = s.on.type;
    type.onchange = function () { ST.change(function () { var f = freshScript(type.value); s.on = f.on; }, ['events']); };
    type.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    hat.appendChild(el('span', { text: '⚑' }));
    var ev = S.EVENTS[s.on.type] || { label: s.on.type };
    if (ev.args) { hat.appendChild(type); label(hat, { label: ev.label.replace(/^[^{]*/, ''), args: ev.args }, s.on.a || {}, function (k, v) { s.on.a = s.on.a || {}; s.on.a[k] = v; }, nm); }
    else hat.appendChild(type);
    hat.appendChild(el('span', { class: 'sp' }));
    hat.appendChild(el('button', { text: s.fold ? '▸ ' + countBlocks(s.do) : '▾', title: 'Fold', onclick: function () { ST.change(function () { s.fold = !s.fold; }, ['events']); } }));
    hat.appendChild(el('button', { text: '⋯', onclick: function (e) { E.scriptMenu(s, own, e.clientX, e.clientY); } }));
    hat.addEventListener('contextmenu', function (e) { e.preventDefault(); E.scriptMenu(s, own, e.clientX, e.clientY); });
    card.appendChild(hat);
    if (!s.fold) card.appendChild(E.drawStack(s.do || (s.do = []), s, nm));
    return card;
  };
  function countBlocks(list) { return (list || []).reduce(function (n, b) { return n + 1 + countBlocks(b.in) + countBlocks(b.else); }, 0); }
  E.drawStack = function (list, s, nm, cls) {
    var stack = el('div', { class: cls || 'stack' });
    var slot = function (i) { var d = el('div', { class: 'slot' }); E.slots.push({ el: d, list: list, index: i, script: s }); return d; };
    stack.appendChild(slot(0));
    list.forEach(function (b, i) { stack.appendChild(E.drawBlock(b, list, s, nm)); stack.appendChild(slot(i + 1)); });
    if (!list.length && cls) stack.appendChild(el('div', { class: 'empty-hint', text: 'drop blocks here' }));
    return stack;
  };
  E.drawBlock = function (b, list, s, nm) {
    var spec = S.OPS[b.op] || { cat: 'control', label: b.op + ' (unknown)', args: {} };
    var blk = el('div', { class: 'blk' + (b.off ? ' off' : '') + (E.selBlock === b ? ' sel' : ''), style: '--c:' + (catColor[spec.cat] || '#888') });
    if (E.selBlock === b) E.selSeen = true;
    var bt = el('div', { class: 'bt' });
    var grab = el('span', { class: 'grab', text: '⠿', title: 'Drag to move' });
    bt.appendChild(grab);
    label(bt, spec, b.a || (b.a = {}), function (k, v) { b.a[k] = v; }, nm);
    bt.appendChild(el('span', { class: 'sp', style: 'flex:1' }));
    bt.appendChild(el('button', { text: '⋯', onclick: function (e) { e.stopPropagation(); E.blockMenu(b, list, s, e.clientX, e.clientY); } }));
    bt.addEventListener('click', function (e) { var inField = /^(INPUT|SELECT|OPTION)$/.test(e.target.tagName); E.selBlock = inField ? b : (E.selBlock === b ? null : b); E.focus = s.id; Array.prototype.forEach.call(E.box.querySelectorAll('.blk.sel'), function (x) { x.classList.remove('sel'); }); if (E.selBlock) blk.classList.add('sel'); });
    bt.addEventListener('contextmenu', function (e) { e.preventDefault(); E.blockMenu(b, list, s, e.clientX, e.clientY); });
    E.dragSource(grab, function () { return b; }, false, { list: list, block: b });
    blk.appendChild(bt);
    if (spec.wrap) {
      blk.appendChild(E.drawStack(b.in || (b.in = []), s, nm, 'inner'));
      if (spec.wrap === 2) { blk.appendChild(el('div', { class: 'elsebar', text: 'else' })); blk.appendChild(E.drawStack(b.else || (b.else = []), s, nm, 'inner')); }
    }
    return blk;
  };

  // ---------------------------------------------------------------- drag and drop
  function contains(block, list) {
    if (!block) return false;
    if (block.in === list || block.else === list) return true;
    return (block.in || []).concat(block.else || []).some(function (b) { return contains(b, list); });
  }
  /* Dragging, by pointer events so a finger and a mouse do the same thing.
     handle: what is grabbed; make(): the block (a new one from the palette, or the one being moved);
     fresh: from the palette; from: { list, block } for a block that is already in a script. */
  E.dragSource = function (handle, make, fresh, from) {
    var start = null, ghost = null, over = null, moved = false, pid = null, armed = false, timer = 0, touch = false;
    // A palette block on a touch screen must still let the list scroll: it is dragged after a short hold
    // or a sideways pull, and an up-and-down swipe scrolls. A block already in a script has a handle just for dragging.
    if (fresh) handle.style.touchAction = 'pan-y';
    function reset() {
      clearTimeout(timer); timer = 0; armed = false;
      if (ghost) ghost.remove(); ghost = null;
      if (over) over.el.classList.remove('over'); over = null;
      if (E.box) E.box.classList.remove('dragging');
      document.removeEventListener('keydown', onKey, true);
      start = null; pid = null; moved = false;
    }
    function onKey(e) { if (e.key === 'Escape') { e.stopPropagation(); reset(); } }
    function begin() {
      moved = true; clearTimeout(timer);
      var b = make(), spec = S.OPS[b.op] || { cat: 'control', label: b.op };
      ghost = el('div', { class: 'ghost-drag', style: 'background:' + (catColor[spec.cat] || '#888'), text: String(spec.label).replace(/\{\w+\}/g, '…') });
      document.body.appendChild(ghost);
      if (E.box) E.box.classList.add('dragging');
      document.addEventListener('keydown', onKey, true);
    }
    handle.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || start) return;
      touch = e.pointerType === 'touch';
      if (!touch) e.preventDefault();
      e.stopPropagation();
      // an input still being edited keeps focus when this is pressed: let it commit first (the edit is live,
      // so this only ends the undo step), and if that redrew the script, this handle is gone - press again.
      var active = document.activeElement;
      if (active && active !== document.body && active !== handle && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName)) { active.blur(); if (!handle.isConnected) return; }
      start = { x: e.clientX, y: e.clientY }; moved = false; pid = e.pointerId;
      try { handle.setPointerCapture(e.pointerId); } catch (x) { /* a pointer that is already gone */ }
      if (touch && fresh) timer = setTimeout(function () { armed = true; if (navigator.vibrate) try { navigator.vibrate(12); } catch (x) {} }, 260);
    });
    // once a hold has armed a touch drag, the browser must not take the gesture over as a scroll
    handle.addEventListener('touchmove', function (e) { if ((armed || moved) && e.cancelable) e.preventDefault(); }, { passive: false });
    handle.addEventListener('pointermove', function (e) {
      if (!start || e.pointerId !== pid) return;
      if (!moved) {
        var dx = e.clientX - start.x, dy = e.clientY - start.y, far = Math.hypot(dx, dy);
        if (far < 6) return;
        if (touch && fresh && !armed && Math.abs(dy) > Math.abs(dx) * 0.8) { clearTimeout(timer); return; }   // a scroll, not a drag
        begin();
      }
      ghost.style.left = (e.clientX + 12) + 'px'; ghost.style.top = (e.clientY + 6) + 'px';
      var best = null, bd = 1e9;
      (E.slots || []).forEach(function (sl) {
        if (from && contains(from.block, sl.list)) return;      // never into itself
        var r = sl.el.getBoundingClientRect(); if (!r.width) return;
        var d = Math.abs(e.clientY - (r.top + r.height / 2)) + (e.clientX < r.left - 30 ? (r.left - e.clientX) : 0) * 0.5;
        if (d < bd) { bd = d; best = sl; }
      });
      var next = bd < 70 ? best : null;
      if (over && over !== next) over.el.classList.remove('over');
      over = next;
      if (over) over.el.classList.add('over');
      var sr = E.box && E.box.getBoundingClientRect();
      if (sr) { if (e.clientY < sr.top + 30) E.box.scrollTop -= 12; else if (e.clientY > sr.bottom - 30) E.box.scrollTop += 12; }
    });
    function end(e) {
      if (!start || e.pointerId !== pid) return;
      var wasMoved = moved, target = over, drop = e.type === 'pointerup';
      reset();
      if (!wasMoved) { if (fresh && drop) E.tapAdd(make()); return; }
      if (!target || !drop) return;                             // let go over nothing, or the gesture was cancelled
      // the script may have been redrawn while dragging (undo, another object): the slot would point at a dead list
      if (E.slots.indexOf(target) < 0 || (!fresh && from.list.indexOf(from.block) < 0)) return ST.toast('That changed while you were dragging - try again.');
      ST.change(function () {
        var b = fresh ? make() : from.block, index = target.index;
        if (!fresh) { var i = from.list.indexOf(b); from.list.splice(i, 1); if (from.list === target.list && i < index) index--; }
        target.list.splice(index, 0, b); E.selBlock = b; E.focus = target.script.id;
      }, ['events']);
    }
    handle.addEventListener('pointerup', end); handle.addEventListener('pointercancel', end);
    handle.addEventListener('lostpointercapture', function (e) { if (start && e.pointerId === pid) reset(); });
    handle.addEventListener('contextmenu', function (e) { if (touch) e.preventDefault(); });   // a long press is a drag here, not a menu
  };
  /* A tap on a palette block: inside the selected block if it holds blocks and is empty, else after it,
     else at the end of the script in focus. */
  E.tapAdd = function (b) {
    var own = owner();
    ST.change(function () {
      var placed = false;
      if (E.selBlock) {
        var find = function (list) {
          for (var i = 0; i < list.length; i++) {
            if (list[i] === E.selBlock) {
              var sp = S.OPS[list[i].op];
              if (sp && sp.wrap && list[i].in && !list[i].in.length) list[i].in.push(b); else list.splice(i + 1, 0, b);
              return true;
            }
            if (find(list[i].in || []) || find(list[i].else || [])) return true;
          }
          return false;
        };
        own.scripts.forEach(function (s) { if (!placed) placed = find(s.do || []); });
      }
      if (!placed) {
        var s = own.scripts.filter(function (x) { return x.id === E.focus; })[0] || own.scripts[own.scripts.length - 1];
        if (!s) { s = freshScript('start'); own.scripts.push(s); }
        (s.do || (s.do = [])).push(b); E.focus = s.id;
      }
      E.selBlock = b;
    }, ['events', 'outliner']);
    ST.toast('Added "' + S.OPS[b.op].label.replace(/\{\w+\}/g, '…') + '"', 1400);
  };

  // ---------------------------------------------------------------- menus
  E.addScriptMenu = function (button) {
    var own = owner();
    ST.menuAt(button, Object.keys(S.EVENTS).filter(function (k) { return own.obj || S.OBJ_ONLY.indexOf(k) < 0; }).map(function (k) {
      return { icon: '⚑', text: S.EVENTS[k].label.replace(/\{\w+\}/g, '…'), run: function () { var s = freshScript(k); ST.change(function () { own.scripts.push(s); E.focus = s.id; }, ['events', 'outliner']); setTimeout(function () { if (E.box) E.box.scrollTop = 1e9; }, 30); } };
    }));
  };
  E.blockMenu = function (b, list, s, x, y) {
    // The position is read when a choice is made, not when the menu opened: whatever changed in between moved it.
    var at = function () { return list.indexOf(b); };
    var edit = function (fn) { return function () { var i = at(); if (i < 0) return; ST.change(function () { fn(i); }, ['events']); }; };
    var i0 = at();
    ST.menu(x, y, [
      { icon: '⧉', text: 'Duplicate', run: edit(function (i) { var c = ST.copy(b); list.splice(i + 1, 0, c); E.selBlock = c; }) },
      { icon: '📋', text: 'Copy', run: function () { ST.blockClip = [ST.copy(b)]; ST.toast('Copied - paste it from a script\'s ⋯ menu'); } },
      { icon: b.off ? '✓' : '⏸', text: b.off ? 'Turn it back on' : 'Turn it off (skip it)', run: edit(function () { b.off = !b.off; }) },
      { icon: '↑', text: 'Move up', disabled: i0 <= 0, run: edit(function (i) { if (i > 0) { list.splice(i, 1); list.splice(i - 1, 0, b); } }) },
      { icon: '↓', text: 'Move down', disabled: i0 === list.length - 1, run: edit(function (i) { if (i < list.length - 1) { list.splice(i, 1); list.splice(i + 1, 0, b); } }) },
      { icon: '⤷', text: 'Wrap it in "if"', run: edit(function (i) { var w = freshBlock('if_'); w.in = [b]; list[i] = w; }) },
      { icon: '⟳', text: 'Wrap it in "forever"', run: edit(function (i) { var w = freshBlock('forever'); w.in = [b]; list[i] = w; }) },
      { icon: '⤶', text: 'Take its insides out', hidden: !(b.in && b.in.length) && !(b.else && b.else.length), run: edit(function (i) { list.splice.apply(list, [i, 1].concat(b.in || [], b.else || [])); if (E.selBlock === b) E.selBlock = null; }) },
      '-',
      { icon: '🗑', text: 'Delete', danger: true, run: edit(function (i) { list.splice(i, 1); if (E.selBlock === b) E.selBlock = null; }) }
    ]);
  };
  E.scriptMenu = function (s, own, x, y) {
    var at = function () { return own.scripts.indexOf(s); };
    var edit = function (fn, parts) { return function () { var i = at(); if (i < 0) return; ST.change(function () { fn(i); }, parts || ['events']); }; };
    var others = ST.scene().objects.filter(function (o) { return !own.obj || o.id !== own.obj.id; });
    var i0 = at();
    // click, touch and clone mean "this object": a scene has none
    var sceneOK = S.OBJ_ONLY.indexOf(s.on.type) < 0;
    function copyTo(list) { var c = ST.copy(s); c.id = ST.uid('s'); ST.change(function () { list.push(c); }, ['events', 'outliner']); ST.toast('Copied'); }
    ST.menu(x, y, [
      { icon: '📋', text: 'Paste blocks at the end', disabled: !ST.blockClip, run: edit(function () { s.do = (s.do || []).concat(ST.copy(ST.blockClip)); }) },
      { icon: '📋', text: 'Copy the whole script', run: function () { ST.scriptClip = ST.copy(s); ST.toast('Copied - paste it onto any object with ⋯ › Paste a script here'); } },
      { icon: '📥', text: 'Paste a script here', disabled: !ST.scriptClip, run: edit(function (i) { var c = ST.copy(ST.scriptClip); c.id = ST.uid('s'); own.scripts.splice(i + 1, 0, c); }, ['events', 'outliner']) },
      { icon: '⧉', text: 'Duplicate', run: edit(function (i) { var c = ST.copy(s); c.id = ST.uid('s'); own.scripts.splice(i + 1, 0, c); }, ['events', 'outliner']) },
      { icon: s.off ? '✓' : '⏸', text: s.off ? 'Turn it on' : 'Turn it off', run: edit(function () { s.off = !s.off; }) },
      { icon: '↑', text: 'Move up', disabled: i0 <= 0, run: edit(function (i) { if (i > 0) { own.scripts.splice(i, 1); own.scripts.splice(i - 1, 0, s); } }) },
      { icon: '🎯', text: 'Copy to…', hidden: !others.length && !own.obj, run: function () {
        ST.menu(x, y, [{ text: '🎬 the scene', hidden: !own.obj || !sceneOK, run: function () { var sc = ST.scene(); copyTo(sc.scripts || (sc.scripts = [])); } }].concat(others.map(function (o) { return { icon: ST.icon(o.type), text: o.name, run: function () { copyTo(o.scripts || (o.scripts = [])); } }; })));
      } },
      { icon: '🏷', text: 'Copy to everything tagged…', run: function () {
        ST.ask('Tag', '', function (t) {
          t = String(t || '').replace(/#/g, '').trim(); if (!t) return ST.toast('Type a tag first.');
          var hit = ST.scene().objects.filter(function (o) { return (' ' + (o.tags || '').replace(/\s+/g, ' ') + ' ').indexOf(' ' + t + ' ') >= 0 && o !== own.obj; });
          if (!hit.length) return ST.toast('Nothing is tagged "' + t + '".');
          ST.change(function () { hit.forEach(function (o) { var c = ST.copy(s); c.id = ST.uid('s'); (o.scripts = o.scripts || []).push(c); }); }, ['events', 'outliner']); ST.toast('Copied to ' + hit.length);
        }, 'Every object with this tag gets a copy.');
      } },
      '-',
      { icon: '🗑', text: 'Delete the script', danger: true, run: edit(function (i) { own.scripts.splice(i, 1); if (E.focus === s.id) E.focus = null; }, ['events', 'outliner']) }
    ]);
  };
  E.helper = function (button) {
    var input = E.lastInput;
    if (!input || !document.body.contains(input)) return ST.toast('Tap into an input on a block first, then ƒx puts things into it.');
    var nm = names(), put = function (text) {
      var s = input.selectionStart == null ? input.value.length : input.selectionStart, e = input.selectionEnd == null ? s : input.selectionEnd;
      input.value = input.value.slice(0, s) + text + input.value.slice(e);
      input.dispatchEvent(new Event('input')); input.dispatchEvent(new Event('change')); input.focus();
    };
    var items = [];
    S.CATS.forEach(function (c) {
      var fs = Object.keys(S.FUNCS).filter(function (f) { return (S.FUNC_CAT[f] || 'math') === c.id; });
      if (!fs.length) return; items.push({ head: 'Functions: ' + c.name });
      fs.forEach(function (f) { items.push({ text: S.FUNCS[f], run: function () { put(f + '()'); } }); });
    });
    items.push({ head: 'Values' });
    Object.keys(S.CONSTS).forEach(function (k) { items.push({ text: k + ' - ' + S.CONSTS[k], run: function () { put(k); } }); });
    ['x', 'y', 'z', 'rot', 'vx', 'vy', 'opacity', 'w', 'h'].forEach(function (k) { items.push({ text: k + ' - mine', run: function () { put(k); } }); });
    if (nm.vars.length) { items.push({ head: 'Variables' }); nm.vars.forEach(function (v) { items.push({ text: v, run: function () { put(v); } }); }); }
    items.push({ head: 'Objects' });
    nm.objs.concat(nm.tags).forEach(function (o) { items.push({ text: '"' + o + '"', run: function () { put('"' + o + '"'); } }); });
    items.push({ head: 'Words' }, { text: 'and', run: function () { put(' and '); } }, { text: 'or', run: function () { put(' or '); } }, { text: 'not', run: function () { put('not '); } });
    ST.menuAt(button, items);
  };

  // ---------------------------------------------------------------- ready-made behaviours
  function B(op, a, inner) { var b = freshBlock(op); for (var k in a || {}) b.a[k] = a[k]; if (inner) b.in = inner; return b; }
  function W(type, a, blocks) { var s = freshScript(type); for (var k in a || {}) s.on.a[k] = a[k]; s.do = blocks; return s; }
  E.QUICK = {
    keys: { name: '⌨ Move with the arrow keys', make: function () {
      return [W('key', { key: 'ArrowLeft', phase: 'held' }, [B('changex', { v: '-5' })]), W('key', { key: 'ArrowRight', phase: 'held' }, [B('changex', { v: '5' })]),
        W('key', { key: 'ArrowUp', phase: 'held' }, [B('changey', { v: '-5' })]), W('key', { key: 'ArrowDown', phase: 'held' }, [B('changey', { v: '5' })])];
    } },
    platformer: { name: '🏃 Platformer player (run, jump, camera)', make: function (o) { o.body = 'platformer'; o.tags = ((o.tags || '') + ' player').trim(); return [W('start', {}, [B('cam_follow', { obj: 'me', amount: '0.12' })]), W('key', { key: 'Space', phase: 'pressed' }, [B('if_', { cond: 'onGround()' }, [B('sfx', { kind: 'jump' })])])]; } },
    coin: { name: '🪙 A coin: +1 score when the player touches it', make: function (o) { o.tags = ((o.tags || '') + ' coin').trim(); return [W('touch', { phase: 'starts', target: '#player' }, [B('change_var', { name: 'score', v: '1' }), B('sfx', { kind: 'coin' }), B('burst', { n: '14', c: '#ffd166' }), B('destroy')]), W('start', {}, [B('forever', {}, [B('turn', { deg: '3' })])])]; } },
    enemy: { name: '👾 Enemy: walks back and forth, hurts the player', make: function (o) { o.tags = ((o.tags || '') + ' enemy').trim(); return [W('start', {}, [B('forever', {}, [B('glide', { x: 'x + 120', y: 'y', secs: '1.5', ease: 'inout' }), B('glide', { x: 'x - 120', y: 'y', secs: '1.5', ease: 'inout' })])]), W('touch', { phase: 'starts', target: '#player' }, [B('sfx', { kind: 'hit' }), B('shake', { power: '10', secs: '0.3' }), B('change_var', { name: 'lives', v: '-1' }), B('if_', { cond: 'lives <= 0' }, [B('end_game', { t: 'Game over! Score: {score}' })])])]; } },
    shooter: { name: '🔫 Shoot with Space (needs an object called Bullet)', make: function () { return [W('key', { key: 'Space', phase: 'pressed' }, [B('clone', { obj: 'Bullet' }), B('sfx', { kind: 'laser' })])]; } },
    bullet: { name: '💥 Be a bullet: fly up, vanish off-screen', make: function (o) { o.visible = false; return [W('clone', {}, [B('goto_obj', { obj: 'Player' }), B('show'), B('set_vel', { vx: '0', vy: '-700' })]), W('tick', {}, [B('if_', { cond: 'isClone() and y < -50' }, [B('destroy')])])]; } },
    spawner: { name: '🌧 Make falling copies every second', make: function (o) { o.visible = false; return [W('timer', { secs: '1' }, [B('spawn', { obj: 'me', x: 'random(40, width - 40)', y: '-40' })]), W('clone', {}, [B('show'), B('set_vel', { vx: '0', vy: 'random(150, 320)' })]), W('tick', {}, [B('if_', { cond: 'isClone() and y > height + 60' }, [B('destroy')])])]; } },
    follow: { name: '🐕 Follow the player', make: function () { return [W('tick', {}, [B('move_towards', { obj: 'Player', speed: '120' })])]; } },
    spin: { name: '🌀 Spin forever', make: function () { return [W('start', {}, [B('forever', {}, [B('turn', { deg: '4' })])])]; } },
    bob: { name: '🎈 Bob up and down', make: function () { return [W('start', {}, [B('forever', {}, [B('glide', { x: 'x', y: 'y - 20', secs: '0.8', ease: 'inout' }), B('glide', { x: 'x', y: 'y + 20', secs: '0.8', ease: 'inout' })])])]; } },
    clickcolor: { name: '🎨 Change colour when tapped', make: function () { return [W('click', {}, [B('set_color', { c: '#ff5577' }), B('change_scale', { v: '10' }), B('sfx', { kind: 'click' })])]; } },
    score: { name: '🔢 Show the score (a Text object)', make: function (o) { o.text = 'Score: {score}'; return []; } },
    countdown: { name: '⏱ 30-second countdown, then game over', make: function () { return [W('start', {}, [B('set_var', { name: 'timeLeft', v: '30' }), B('repeat', { n: '30' }, [B('wait', { secs: '1' }), B('change_var', { name: 'timeLeft', v: '-1' })]), B('end_game', { t: 'Time! Score: {score}' })])]; } },
    button: { name: '▶ A start button: go to the next scene', make: function () { return [W('click', {}, [B('sfx', { kind: 'power' }), B('go_scene', { scene: (ST.game.scenes[1] || ST.game.scenes[0]).id })])]; } },
    walk3d: { name: '🧍 3D player (walk, jump, camera)', make: function (o) { o.body = 'platformer'; o.tags = ((o.tags || '') + ' player').trim(); return [W('start', {}, [B('cam_follow', { obj: 'me', amount: '0.12' }), B('cam_mode', { mode: 'third person' })])]; } }
  };
  E.quickMenu = function (button) {
    var own = owner();
    ST.menuAt(button, [{ head: own.obj ? 'Add to ' + own.name : 'Select an object first' }].concat(Object.keys(E.QUICK).filter(function (k) { return ST.is3D() || k !== 'walk3d'; }).map(function (k) {
      return { text: E.QUICK[k].name, disabled: !own.obj, run: function () {
        var now = owner(); if (!now.obj) return ST.toast('Select an object first.');   // it may have been deselected since the menu opened
        if (k === 'score' && now.obj.type !== 'text' && now.obj.type !== 'text3d') return ST.toast('This one is for a Text object - select one (or add one with ＋ Add).');
        var o = now.obj;
        ST.change(function () {
          var list = E.QUICK[k].make(o); list.forEach(function (s) { now.scripts.push(s); });
          var g = ST.game; g.globals = g.globals || {};
          if (k === 'coin' || k === 'enemy' || k === 'countdown' || k === 'score') { if (!('score' in g.globals)) g.globals.score = 0; }
          if (k === 'enemy' && !('lives' in g.globals)) g.globals.lives = 3;
        }, 'all');
        ST.toast('Added: ' + E.QUICK[k].name.replace(/^\S+\s/, ''));
      } };
    })));
  };
}());
