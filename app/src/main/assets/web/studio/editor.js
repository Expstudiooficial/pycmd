/* Creator Studio (Advanced mode) - the editor's core: the game being edited,
   selection, undo, saving and opening, the side panels and the inspector.
   view2d.js / view3d.js draw the scene, events.js is the block editor,
   animator.js the timeline, start.js the templates and start-up. */
(function () {
  'use strict';
  var S = window.PyStudio;
  var ST = window.ST = {
    game: null, sceneId: '', sel: [], past: [], future: [], dirty: false, where: 'device', fileName: '',
    pose: null, anim: null, clip: null, leftTab: 'objects', dockTab: 'events', parts: {}, folded: {}, filter: '',
    activeLayer: '', settings: {}
  };
  var $ = function (id) { return document.getElementById(id); };

  // ================================================================ little helpers
  ST.el = function (tag, attrs) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      var v = attrs[k];
      if (k === 'text') e.textContent = v; else if (k === 'html') e.innerHTML = v;
      else if (k === 'class') e.className = v; else if (k === 'style') e.style.cssText = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (var i = 2; i < arguments.length; i++) { var c = arguments[i]; if (c == null || c === false) continue; e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }
    return e;
  };
  var el = ST.el;
  ST.uid = function (p) { return (p || 'o') + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6); };
  ST.copy = function (x) { return JSON.parse(JSON.stringify(x)); };
  ST.num = function (v, d) { v = parseFloat(v); return isFinite(v) ? v : (d || 0); };
  ST.round = function (v, p) { var m = Math.pow(10, p == null ? 2 : p); return Math.round(v * m) / m; };
  ST.esc = function (t) { return String(t == null ? '' : t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var toastT = 0;
  ST.toast = function (text, ms) {
    var t = document.querySelector('.toast'); if (!t) { t = el('div', { class: 'toast' }); document.body.appendChild(t); }
    t.textContent = text; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, ms || 2600);
  };
  ST.is3D = function () { return ST.game && ST.game.mode === '3d'; };
  /* How sharp the editor's canvases are drawn. A phone screen has 3 dots per pixel: drawing 9 dots for each one is what made the views lag. */
  var coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;
  ST.coarse = function () { return !!(coarse && coarse.matches); };
  ST.dpr = function () { return Math.min(ST.coarse() ? 1.5 : 2, window.devicePixelRatio || 1); };
  ST.scene = function () { var g = ST.game; return g.scenes.filter(function (s) { return s.id === ST.sceneId; })[0] || g.scenes[0]; };
  ST.obj = function (id) { var l = ST.scene().objects; for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; };
  ST.selected = function () { return ST.sel.map(ST.obj).filter(Boolean); };
  ST.one = function () { var s = ST.selected(); return s.length === 1 ? s[0] : null; };
  ST.asset = function (id) { return (ST.game.assets || []).filter(function (a) { return a.id === id; })[0] || null; };
  ST.icon = function (t) {
    return { rect: '▭', ellipse: '◯', polygon: '⬡', star: '★', sprite: '🖼', text: 'T', button: '🔘', particles: '✨', line: '╱',
      box: '🧊', sphere: '⚪', cylinder: '🥫', cone: '🔺', pyramid: '△', plane: '▱', torus: '🍩', capsule: '💊', text3d: '🅃', image3d: '🖼', light: '💡' }[t] || '•';
  };
  ST.typeName = function (t) { return S.TYPES2D[t] || S.TYPES3D[t] || t; };

  // ================================================================ sheets and menus
  /* Until a game is open (at start the app can take a few seconds to answer), the toolbar's buttons and shortcuts wait
     instead of failing on a game that is not there yet. Dialogs (the open/new game sheet) keep working. */
  document.addEventListener('click', function (e) {
    if (ST.game) return; var b = e.target.closest && e.target.closest('button,[data-act]'); if (!b || b.closest('.shade')) return;
    e.stopPropagation(); e.preventDefault(); ST.toast('Opening your game - one moment…');
  }, true);
  document.addEventListener('keydown', function (e) {
    if (ST.game || !(e.ctrlKey || e.metaKey || /^F\d+$/.test(e.key))) return; if (e.target.closest && e.target.closest('.shade')) return;
    e.stopPropagation(); e.preventDefault();
  }, true);
  ST.sheet = function (title, body, buttons, opts) {
    var shade = el('div', { class: 'shade' }), closed = false;
    var close = function () { if (closed) return; closed = true; shade.remove(); if (opts && opts.onClose) opts.onClose(); };
    var foot = el('div', { class: 'foot' });
    (buttons || []).forEach(function (b) {
      foot.appendChild(el('button', { class: b.cls || '', text: b.text, onclick: function () { if (b.run && b.run() === false) return; close(); } }));
    });
    var sheet = el('div', { class: 'sheet' }, el('header', {}, el('b', { text: title }), el('button', { class: 'ghost icon', text: '✕', onclick: close })),
      el('div', { class: 'body' }, body), buttons && buttons.length ? foot : null);
    if (opts && opts.wide) sheet.style.width = 'min(900px, 100%)';
    shade.appendChild(sheet);
    shade._close = close;
    // a sheet that holds unsaved work (the painter, the save form) is not closed by a stray tap outside it
    shade.addEventListener('pointerdown', function (e) { if (e.target === shade && !(opts && opts.sticky)) close(); });
    document.body.appendChild(shade);
    return { close: close, el: sheet };
  };
  ST.menu = function (x, y, items) {
    ST.closeMenu();
    var m = el('div', { class: 'menu' });
    items.forEach(function (it) {
      if (it === '-') return m.appendChild(el('hr'));
      if (it.head) return m.appendChild(el('div', { class: 'hd', text: it.head }));
      if (it.hidden) return;
      m.appendChild(el('button', { disabled: it.disabled || false, class: it.danger ? 'danger' : '', onclick: function () { ST.closeMenu(); it.run(); } },
        el('span', { text: it.icon || '' }), el('span', { class: 'grow', text: it.text }), it.key ? el('kbd', { text: it.key }) : null));
    });
    document.body.appendChild(m);
    var r = m.getBoundingClientRect();
    m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px';
    m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
    ST.openMenu = m;
    setTimeout(function () { document.addEventListener('pointerdown', ST.menuAway, true); }, 0);
  };
  ST.menuAway = function (e) { if (ST.openMenu && !ST.openMenu.contains(e.target)) ST.closeMenu(); };
  ST.closeMenu = function () { if (ST.openMenu) ST.openMenu.remove(); ST.openMenu = null; document.removeEventListener('pointerdown', ST.menuAway, true); };
  ST.menuAt = function (button, items) { var r = button.getBoundingClientRect(); ST.menu(r.left, r.bottom + 4, items); };
  ST.ask = function (title, value, done, hint) {
    var input = el('input', { value: value || '', style: 'width:100%' });
    var s = ST.sheet(title, el('div', {}, hint ? el('p', { class: 'note', text: hint }) : null, input), [
      { text: 'Cancel' }, { text: 'OK', cls: 'primary', run: function () { done(input.value); } }]);
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { done(input.value); s.close(); } });
    setTimeout(function () { input.focus(); input.select(); }, 30);
  };
  ST.confirm = function (title, text, yes, label) {
    ST.sheet(title, el('p', { text: text }), [{ text: 'Cancel' }, { text: label || 'Delete', cls: 'primary', run: yes }]);
  };

  // ================================================================ change, undo, redraw
  /* Undo snapshots would each carry every picture and sound again (120 steps x megabytes), so
     big asset data is kept once in a pool and the snapshot only holds its number. */
  var pool = [], poolMap = new Map(), POOL = '\u0000pool:';
  function pooled(text) { var i = poolMap.get(text); if (i == null) { i = pool.length; pool.push(text); poolMap.set(text, i); } return i; }
  ST.snapshot = function () {
    var g = ST.game, real = g.assets || [];
    g.assets = real.map(function (a) { if (!a || typeof a.data !== 'string' || a.data.length < 2000) return a; var c = Object.assign({}, a); c.data = POOL + pooled(a.data); return c; });
    try { return JSON.stringify({ g: g, s: ST.sceneId }); } finally { g.assets = real; }
  };
  ST.resetHistory = function () { ST.past = []; ST.future = []; pool = []; poolMap = new Map(); };
  ST.remember = function () {
    ST.past.push(ST.snapshot()); if (ST.past.length > 120) ST.past.shift(); ST.future = [];
  };
  /* Every edit goes through here: one undo step, a redraw, and an autosave later. */
  ST.change = function (fn, parts) {
    ST.remember();
    fn();
    ST.touched(parts);
  };
  /* Something about the game is not on disk any more (rev tells a save which edits it covered). */
  ST.markDirty = function () { ST.rev = (ST.rev || 0) + 1; ST.dirty = true; ST.pristine = false; ST.showSaved(); };
  ST.touched = function (parts) {
    ST.markDirty();
    ST.refresh(parts || 'all');
    clearTimeout(ST.autoT); ST.autoT = setTimeout(ST.autosave, 1600);
  };
  ST.undo = function () {
    if (!ST.past.length) return ST.toast('Nothing to undo');
    ST.future.push(ST.snapshot()); ST.restore(ST.past.pop()); ST.toast('Undone', 900);
  };
  ST.redo = function () {
    if (!ST.future.length) return ST.toast('Nothing to redo');
    ST.past.push(ST.snapshot()); ST.restore(ST.future.pop()); ST.toast('Redone', 900);
  };
  ST.restore = function (text) {
    var d = JSON.parse(text); ST.game = d.g; ST.sceneId = d.s;
    (ST.game.assets || []).forEach(function (a) { if (a && typeof a.data === 'string' && a.data.indexOf(POOL) === 0) a.data = pool[+a.data.slice(POOL.length)]; });
    if (!ST.game.scenes.some(function (s) { return s.id === ST.sceneId; })) ST.sceneId = ST.game.scenes[0].id;
    ST.sel = ST.sel.filter(function (id) { return ST.obj(id); });
    if (ST.activeLayer && !ST.scene().layers.some(function (L) { return L.id === ST.activeLayer; })) ST.activeLayer = '';
    ST.clip = ST.clip ? ST.clipById(ST.clip.id) : null;
    ST.touched('all');
    ST.redraw(true); // pictures, sky, fog... may have changed too
  };
  ST.clipById = function (id) { return (ST.game.clips || []).filter(function (c) { return c.id === id; })[0] || null; };
  /* parts: 'all' or a list of 'view', 'outliner', 'inspector', 'events', 'anim', 'top' */
  ST.refresh = function (parts) {
    if (!ST.game) return;   // nothing to draw until a game is open
    var all = parts === 'all', want = function (p) { return all || (parts && parts.indexOf(p) >= 0); };
    var u = $('bUndo'), r = $('bRedo'); if (u) u.disabled = !ST.past.length; if (r) r.disabled = !ST.future.length;
    if (want('top')) ST.drawTop();
    // a panel that is not on the screen (phones show one at a time) is drawn when it is shown, not on every change
    if (want('outliner')) { if (shown('pLeft')) ST.drawLeft(); else ST.stale.left = 1; }
    if (want('inspector')) { if (shown('pRight')) ST.drawInspector(); else ST.stale.right = 1; }
    if (want('events') && ST.events) ST.events.draw();
    if (want('anim') && ST.animator) ST.animator.draw();
    if (want('view') || all) { if (shown('pCenter') || ST.playing) ST.redraw(); else ST.stale.view = 1; }
  };
  ST.stale = {};
  function shown(id) { var p = $(id); return !p || innerWidth >= 900 || p.classList.contains('show'); }
  ST.redraw = function (rebuild) { if (ST.view) ST.view.draw(rebuild); };
  ST.select = function (ids, add) {
    if (!Array.isArray(ids)) ids = ids ? [ids] : [];
    if (add) ids.forEach(function (id) { var i = ST.sel.indexOf(id); if (i >= 0) ST.sel.splice(i, 1); else ST.sel.push(id); });
    else ST.sel = ids.slice();
    ST.refresh(['outliner', 'inspector', 'events', 'anim', 'view']);
  };

  // ================================================================ objects
  ST.DEFAULTS = {
    rect: { w: 120, h: 80, color: '#5fd38d', radius: 0 }, ellipse: { w: 90, h: 90, color: '#4c97ff' },
    polygon: { w: 100, h: 100, sides: 6, color: '#ffab19' }, star: { w: 100, h: 100, sides: 5, color: '#ffd166' },
    sprite: { w: 96, h: 96, image: '' }, text: { w: 280, h: 50, text: 'Hello!', font: 32, color: '#ffffff', align: 'center' },
    button: { w: 180, h: 56, text: 'Start', font: 22, color: '#4c97ff', textColor: '#ffffff', radius: 14 },
    particles: { w: 40, h: 40, rate: 40, life: 1.2, pspeed: 140, spread: 60, psize: 6, color: '#ffd166', color2: '#ff5577', pgravity: 0 },
    line: { w: 200, h: 6, stroke: 4, color: '#ffffff' },
    box: { w: 1, h: 1, d: 1, color: '#5fd38d' }, sphere: { w: 1, h: 1, d: 1, color: '#4c97ff' }, cylinder: { w: 1, h: 1, d: 1, color: '#ffab19' },
    cone: { w: 1, h: 1, d: 1, color: '#ff6680' }, pyramid: { w: 1, h: 1, d: 1, color: '#e8c15a' }, plane: { w: 4, h: 1, d: 4, color: '#8899aa' },
    torus: { w: 1, h: 1, d: 1, color: '#9966ff' }, capsule: { w: 1, h: 1.4, d: 1, color: '#2eb8a6' },
    text3d: { w: 3, h: 0.75, d: 1, text: 'Hello!', color: '#ffffff' }, image3d: { w: 2, h: 2, d: 1, image: '' },
    light: { w: 0.3, h: 0.3, d: 0.3, color: '#ffe8b0', power: 3, range: 15 }
  };
  ST.uniqueName = function (base) {
    var names = {}; ST.scene().objects.forEach(function (o) { names[o.name] = 1; });
    if (!names[base]) return base;
    var m = /^(.*?)(\d+)$/.exec(base), stem = m ? m[1] : base, n = m ? +m[2] : 1;
    while (names[stem + (++n)]) {}
    return stem + n;
  };
  ST.make = function (type, over) {
    var three = !!S.TYPES3D[type], d = ST.DEFAULTS[type] || {}, g = ST.game, c = ST.view && ST.view.center ? ST.view.center() : null;
    var o = { id: ST.uid('o'), name: ST.uniqueName(ST.typeName(type)), type: type,
      x: c ? c.x : three ? 0 : g.width / 2, y: three ? (c ? c.y : 0) + (d.h || 1) / 2 : c ? c.y : g.height / 2, z: c && three ? c.z : 0,
      rot: 0, rx: 0, ry: 0, rz: 0, sx: 1, sy: 1, sz: 1, opacity: 1, visible: true, layer: ST.activeLayer || (ST.scene().layers[0] || {}).id || '',
      body: 'none', tags: '', vars: {}, scripts: [] };
    for (var k in d) o[k] = d[k];
    for (var j in over || {}) o[j] = over[j];
    return o;
  };
  ST.add = function (type, over) {
    var o = ST.make(type, over);
    ST.change(function () { ST.scene().objects.push(o); ST.sel = [o.id]; });
    return o;
  };
  ST.duplicate = function () {
    var list = ST.selected(); if (!list.length) return;
    var made = [];
    ST.change(function () {
      list.forEach(function (o) {
        var c = ST.copy(o); c.id = ST.uid('o'); c.name = ST.uniqueName(o.name);
        if (ST.is3D() && S.is3D(c)) c.x += 1; else { c.x += 20; c.y += 20; }
        (c.scripts || []).forEach(function (s) { s.id = ST.uid('s'); });
        ST.scene().objects.push(c); made.push(c.id);
      });
      ST.sel = made;
    });
    ST.toast(made.length > 1 ? 'Duplicated ' + made.length : 'Duplicated');
  };
  ST.remove = function (ids) {
    ids = ids || ST.sel.slice(); if (!ids.length) return;
    ST.change(function () {
      var sc = ST.scene(); sc.objects = sc.objects.filter(function (o) { return ids.indexOf(o.id) < 0; });
      (ST.game.clips || []).forEach(function (c) { c.tracks = (c.tracks || []).filter(function (t) { return ids.indexOf(t.obj) < 0; }); });
      if (sc.camera && ids.indexOf(sc.camera.follow) >= 0) sc.camera.follow = '';
      ST.sel = [];
    });
  };
  ST.copySel = function () { var l = ST.selected(); if (!l.length) return; ST.clipboard = ST.copy(l); ST.toast('Copied ' + l.length); };
  ST.paste = function () {
    if (!ST.clipboard) return;
    var made = [], sc = ST.scene(), hud = { text: 1, button: 1, rect: 1 };
    ST.clipboard.forEach(function (o) { if (S.is3D(o) ? ST.is3D() : (!ST.is3D() || hud[o.type])) made.push(o); });
    if (!made.length) return ST.toast('Those things do not fit in this kind of game (2D / 3D).');
    var ids = [];
    ST.change(function () {
      made.forEach(function (o) {
        var c = ST.copy(o); c.id = ST.uid('o'); c.name = ST.uniqueName(o.name);   // a 3D thing does not go in a 2D game, and a 2D one only on a 3D game's screen
        if (ST.is3D() && S.is3D(c)) c.x += 0.5; else { c.x += 16; c.y += 16; }
        // it may come from another scene: its layer must be one of this scene's
        if (!sc.layers.some(function (L) { return L.id === c.layer; })) c.layer = ST.activeLayer || sc.layers[0].id;
        (c.scripts || []).forEach(function (x) { x.id = ST.uid('s'); });
        sc.objects.push(c); ids.push(c.id);
      });
      ST.sel = ids;
    });
  };
  /* Sets a property on objects - or, while the animator records, keys it. */
  ST.setProp = function (objs, key, value, parts) {
    if (ST.animator && ST.animator.recording() && S.PROPS[key]) {
      ST.change(function () { objs.forEach(function (o) { ST.animator.keyAt(o, key, value); }); }, parts || ['view', 'inspector', 'anim']);
      return;
    }
    ST.change(function () { objs.forEach(function (o) { o[key] = value; }); }, parts || ['view', 'inspector', 'outliner']);
  };
  ST.order = function (how) {
    var sc = ST.scene(), ids = ST.sel; if (!ids.length) return;
    ST.change(function () {
      var picked = sc.objects.filter(function (o) { return ids.indexOf(o.id) >= 0; }), rest = sc.objects.filter(function (o) { return ids.indexOf(o.id) < 0; });
      if (how === 'front') sc.objects = rest.concat(picked);
      else if (how === 'back') sc.objects = picked.concat(rest);
      else {
        var list = sc.objects.slice();
        (how === 'up' ? picked.slice().reverse() : picked).forEach(function (o) {
          var i = list.indexOf(o), j = how === 'up' ? i + 1 : i - 1;
          if (j >= 0 && j < list.length && ids.indexOf(list[j].id) < 0) { list[i] = list[j]; list[j] = o; }
        });
        sc.objects = list;
      }
    });
  };
  ST.align = function (how) {
    var l = ST.selected(); if (how.indexOf('dist') >= 0 && l.length < 3) return;
    if (l.length < 2) {
      if (l.length === 1 && !ST.is3D()) {
        var g = ST.game, o = l[0];
        ST.change(function () { if (how === 'cx') o.x = g.width / 2; if (how === 'cy') o.y = g.height / 2; });
      }
      return;
    }
    var three = ST.is3D(), axis = how === 'left' || how === 'right' || how === 'cx' || how === 'distx' ? 'x' : (three && (how === 'top' || how === 'bottom' || how === 'cy' || how === 'disty') ? 'z' : 'y');
    var size = function (o) { return Math.abs((axis === 'x' ? o.w : axis === 'z' ? o.d : o.h) * (axis === 'x' ? o.sx : axis === 'z' ? o.sz : o.sy) || 0) / 2; };
    ST.change(function () {
      if (how === 'distx' || how === 'disty') {
        var s = l.slice().sort(function (a, b) { return a[axis] - b[axis]; }), a = s[0][axis], b = s[s.length - 1][axis];
        s.forEach(function (o, i) { o[axis] = a + (b - a) * i / (s.length - 1); }); return;
      }
      var lo = Math.min.apply(null, l.map(function (o) { return o[axis] - size(o); })), hi = Math.max.apply(null, l.map(function (o) { return o[axis] + size(o); }));
      l.forEach(function (o) {
        if (how === 'left' || how === 'top') o[axis] = lo + size(o);
        else if (how === 'right' || how === 'bottom') o[axis] = hi - size(o);
        else o[axis] = (lo + hi) / 2;
      });
    });
  };

  // ================================================================ saving and opening
  ST.cleanGame = function () {
    // pictures and sounds are big (megabytes of text) and never edited through this copy: share them instead of copying them on every save
    var g0 = ST.game, assets = g0.assets || [], g;
    g0.assets = [];
    try { g = ST.copy(g0); } finally { g0.assets = assets; }
    g.assets = assets.slice();
    g.scenes.forEach(function (sc) { sc.objects.forEach(function (o) { for (var k in o) if (k[0] === '_') delete o[k]; }); });
    return g;
  };
  /* A name for a downloaded copy. The name of a saved game is decided by the app (game_name, game_save). */
  ST.cleanName = function (name) { return String(name || '').replace(/[^\p{L}\p{M}\p{N} _.()\-]/gu, '').trim().replace(/^\.+|\.+$/g, '').slice(0, 48) || 'game'; };
  ST.bytes = function (text) { try { return new Blob([text]).size; } catch (e) { return text.length; } };
  ST.sizeKB = function (g) { return Math.ceil(ST.bytes(JSON.stringify(g || ST.game)) / 1024); };
  ST.showSaved = function () {
    var s = $('saved'); if (!s) return;
    s.textContent = ST.dirty ? '● not saved' : ST.savedAt && ST.fileName ? (ST.where === 'cloud' ? '☁ saved' : '✓ saved') : '';
  };
  /* A cloud game is only saved when asked, and with autosave off so is every other: until then its changes are kept aside. */
  ST.draftNow = function () {
    if ((ST.where !== 'cloud' && ST.settings.autosave !== false) || !ST.dirty || ST.pristine) return;
    var where = ST.where === 'cloud' ? 'cloud' : 'device';
    ST.draftName = ST.fileName; ST.draftWhere = where;
    PC.call('draft_save', { name: ST.fileName, where: where, game: ST.cleanGame() }).then(function (r) {
      if (r && r.ok === false && r.error) ST.toast('Your unsaved changes could not be kept: ' + r.error, 5000);
    });
  };
  ST.dropDraft = function (name, where) { PC.call('draft_delete', { name: name, where: where || 'cloud' }); };
  /* Changes that were never saved: bring them back, or throw them away. Closing the question brings them back. */
  ST.offerDraft = function (name, where) {
    where = where === 'device' ? 'device' : 'cloud';
    PC.call('draft_get', { name: name, where: where }).then(function (d) {
      if (!d || !d.ok) return;
      var drop = false;
      ST.sheet('Unsaved changes', el('p', { text: 'Changes to "' + (name || d.game.name || 'your game') + (where === 'cloud' ? '" never reached your cloud.' : '" were not saved.') + ' Bring them back?' }),
        [{ text: 'Throw them away', run: function () { drop = true; ST.dropDraft(name, where); } }, { text: 'Bring them back', cls: 'primary' }],
        { sticky: true, onClose: function () {
          if (drop) return;
          try { ST.load(d.game, where, name); } catch (e) { return ST.toast('The kept changes are damaged: ' + e.message, 4000); }
          ST.draftName = name; ST.draftWhere = where; ST.markDirty(); ST.toast('Your changes are back - press Save to keep them');
        } });
    });
  };
  ST.autosave = function () {
    if (ST.where === 'cloud' || ST.settings.autosave === false) return ST.draftNow();
    if (!ST.dirty) return;
    ST.save('device', true);
  };
  var saveChain = Promise.resolve();
  /* Saves go one after the other, so two saves never race over the same file name. */
  ST.save = function (where, quiet, replace) {
    // what is saved is the game as it is right now, even if the save has to wait for an earlier one
    var job = { game: ST.game, rev: ST.rev, started: ST.fileName, startedWhere: ST.where, where: where || ST.where || 'device', g: ST.cleanGame(), quiet: quiet, replace: replace,
      name: ($('gname').value || ST.game.name || '').trim() || 'My game' };
    var p = saveChain.then(function () { return saveNow(job); });
    saveChain = p.then(function () {}, function () {});
    return p;
  };
  function saveNow(job) {
    var game = job.game, rev = job.rev, started = ST.game === game ? ST.fileName : job.started, where = job.where, quiet = job.quiet, g = job.g, name = job.name;
    var startedWhere = ST.game === game ? ST.where : job.startedWhere;
    g.name = name;
    // mine: the file this game came from. Saving over any other one needs the person's yes; a quiet save takes a free name instead.
    return PC.call('game_save', { game: g, name: name, where: where, mine: startedWhere === where ? started : '', unique: !!quiet, replace: job.replace }).then(function (r) {
      if (!r.ok && r.exists && !quiet) {
        ST.confirm('Replace "' + r.exists + '"?', 'There is already a game called "' + r.exists + '" ' + (where === 'cloud' ? 'in your cloud' : 'on this device') + '.', function () {
          if (ST.game === game) ST.save(where, false, r.exists);
        }, 'Replace');
        return r;
      }
      if (!r.ok) { ST.toast(r.error || 'That did not save.', 5000); return r; }
      if (ST.game !== game) return r;   // another game was opened meanwhile: this one is saved, but the screen shows the other
      ST.where = where; ST.game.name = r.name; ST.fileName = r.name; ST.savedAt = Date.now();
      if (ST.rev === rev) ST.dirty = false;   // edits made while it was saving are still unsaved
      else { clearTimeout(ST.autoT); ST.autoT = setTimeout(ST.autosave, 1600); }
      if (!ST.dirty) {
        if (ST.draftName != null) { ST.dropDraft(ST.draftName, ST.draftWhere); ST.draftName = null; }
        ST.dropDraft(r.name, where);
      }
      $('gname').value = r.name; ST.showSaved();
      try { localStorage.setItem('pc.last', JSON.stringify({ name: r.name, where: where })); } catch (e) {}
      if (!quiet) ST.toast(where === 'cloud' ? 'Saved to your cloud (' + Math.ceil(r.bytes / 1024) + ' KB)' : 'Saved in Files › ' + (r.path || 'creator'));
      return r;
    });
  }
  /* Before another game replaces this one: keep what was changed (resolves true when it is safe to go on). */
  ST.flush = function () {
    if (!ST.dirty || ST.pristine) return Promise.resolve(true);
    if (ST.where !== 'cloud' && ST.settings.autosave === false) { ST.draftNow(); return Promise.resolve(true); }
    return ST.save(ST.where, true).then(function (r) { return !!(r && r.ok); });
  };
  ST.guard = function (go) {
    ST.flush().then(function (ok) {
      if (ok) return go();
      ST.confirm('Not saved', 'Your changes could not be saved. Go on and lose them?', function () {
        ST.dropDraft(ST.fileName, ST.where);
        go();
      }, 'Go on');
    });
  };
  /* Save, asking where the first time (the device is the default). */
  ST.saveAs = function () {
    var game = ST.game;
    PC.call('games', { cloud: true }).then(function (info) {
      var cloud = info.cloud || {}, limit = info.cloud_limit || 512000, kb = ST.sizeKB(ST.cleanGame());
      var name = el('input', { value: $('gname').value || ST.game.name || 'My game', style: 'width:100%' });
      var where = ST.fileName ? ST.where : (info.save_to || ST.where || 'device');   // a game never saved yet goes where the person last chose
      if (where === 'cloud' && !cloud.signed_in) where = 'device';
      var dev = el('button', { class: 'card', onclick: function () { pick('device'); } },
        el('div', { class: 'big', text: '📱' }), el('b', { text: 'On this device' }), el('small', { text: 'Files › creator - as big as you like. Recommended.' }));
      var cl = el('button', { class: 'card', onclick: function () { if (cloud.signed_in) pick('cloud'); else ST.toast('Sign in to your PyCmd account first (Learn › Account).', 4000); } },
        el('div', { class: 'big', text: '☁️' }), el('b', { text: 'In your cloud' }),
        el('small', { text: cloud.signed_in ? 'Opens on your other devices. 2.5 MB for everything.' : 'Sign in to your PyCmd account to use it.' }));
      var warn = el('div', {}), fits = true, asked = 0, known = null;   // known: what the app answered for this name and place
      function pick(w) { where = w; show(); }
      function show() {
        var w = where, typed = name.value.trim() || 'My game', n = ++asked;
        PC.call('game_name', { name: typed, where: w, mine: ST.where === w ? ST.fileName : '' }).then(function (r) {
          if (n !== asked || !r || !r.ok) return;
          known = { where: w, typed: typed, exists: r.exists }; draw(w, r);
        });
      }
      function draw(w, r) {
        var clean = r.name;
        dev.style.outline = w === 'device' ? '2px solid var(--s-accent)' : ''; cl.style.outline = w === 'cloud' ? '2px solid var(--s-accent)' : '';
        warn.innerHTML = '';
        var clash = r.exists ? { name: r.exists, bytes: r.bytes } : null;
        if (w === 'cloud') {
          var used = cloud.used || 0, after = used - (clash ? clash.bytes : 0) + kb * 1024;
          var pct = Math.min(100, Math.round(after / limit * 100)); fits = after <= limit && kb <= 500;
          if (kb > 500) warn.appendChild(el('p', { class: 'warn', text: '⚠ One cloud file can be at most 500 KB and this game is ' + kb + ' KB. Save it on the device.' }));
          var other = (cloud.games || []).filter(function (x) { return x.name !== (r.exists || clean); });
          warn.appendChild(el('p', { class: 'warn', text: '⚠ Cloud storage holds 2.5 MB for all your files. This game is ' + kb + ' KB' +
            (kb > 120 ? ' - pictures and sounds make games big, so it fills up fast.' : '.') }));
          warn.appendChild(el('div', { class: 'gauge' + (fits ? '' : ' full') }, el('i', { style: 'width:' + pct + '%' })));
          warn.appendChild(el('p', { class: 'note', text: fits ? 'After saving: ' + Math.round(after / 1024) + ' KB of 2.5 MB used (' + pct + '%).' : 'It does not fit - ' + Math.round(after / 1024) + ' KB of 2.5 MB. Save it on the device instead.' }));
          if (other.length) warn.appendChild(el('p', { class: 'note', text: 'Your other cloud games: ' + other.map(function (x) { return x.name + ' (' + Math.ceil(x.bytes / 1024) + ' KB)'; }).join(', ') }));
        } else {
          fits = true;
          warn.appendChild(el('p', { class: 'note', text: 'Saved as ' + clean + '.pcgame in the creator folder of your workspace - the Files tab shows it.' }));
        }
        if (clash) warn.appendChild(el('p', { class: 'warn', text: '⚠ A game called "' + r.exists + '" is already ' + (w === 'cloud' ? 'in your cloud' : 'on this device') + ' - saving replaces it.' }));
      }
      name.addEventListener('input', show);
      var body = el('div', {}, el('div', { class: 'field' }, el('label', { text: 'Name' }), name),
        el('div', { class: 'cards', style: 'margin-top:10px' }, dev, cl), warn);
      show();
      ST.sheet('Save game', body, [{ text: 'Cancel' }, { text: 'Save', cls: 'primary', run: function () {
        if (ST.game !== game) return;   // another game was opened while this form was up
        if (where === 'cloud' && !fits) { ST.toast('That is more than your cloud has room for.'); return false; }
        var typed = name.value.trim() || 'My game';
        $('gname').value = typed; ST.save(where, false, known && known.where === where && known.typed === typed && known.exists || undefined);
        PC.call('settings', { set: { save_to: where } });
      } }], { sticky: true });
    });
  };
  ST.load = function (game, where, fileName) {
    var checked = ST.upgrade(game); clearTimeout(ST.autoT);
    ST.game = checked; ST.where = where || 'device'; ST.sceneId = ST.game.scenes[0].id; ST.sel = [];
    ST.fileName = fileName || ''; if (fileName) ST.game.name = fileName;   // the file's name is the game's name (a renamed file keeps its old name inside)
    ST.resetHistory(); ST.dirty = false; ST.pristine = false; ST.savedAt = Date.now(); ST.clip = (ST.game.clips || [])[0] || null;
    ST.activeLayer = ''; ST.pose = null; ST.filter = ''; ST.draftName = null;
    if (fileName) { try { localStorage.setItem('pc.last', JSON.stringify({ name: fileName, where: ST.where })); } catch (e) {} }
    $('gname').value = ST.game.name || 'My game';
    if (ST.mountView) ST.mountView();
    ST.refresh('all'); ST.showSaved();
  };
  ST.upgrade = function (g) {
    if (!g || typeof g !== 'object' || !Array.isArray(g.scenes) || !g.scenes.length) throw new Error('A game needs at least one scene.');
    g.mode = g.mode === '3d' ? '3d' : '2d';
    g.assets = (Array.isArray(g.assets) ? g.assets : []).filter(function (a) { return a && typeof a === 'object' && a.id && typeof a.data === 'string'; });
    g.clips = Array.isArray(g.clips) ? g.clips : []; g.globals = g.globals && typeof g.globals === 'object' ? g.globals : {}; g.settings = g.settings && typeof g.settings === 'object' ? g.settings : {};
    g.width = +g.width || 960; g.height = +g.height || 540;
    g.clips.forEach(function (c) { c.tracks = Array.isArray(c.tracks) ? c.tracks : []; });
    g.scenes = g.scenes.filter(function (sc) { return sc && typeof sc === 'object'; });
    if (!g.scenes.length) throw new Error('A game needs at least one scene.');
    g.scenes.forEach(function (sc) {
      if (!sc.id) sc.id = ST.uid('s');
      sc.name = sc.name || 'Scene';
      sc.objects = (Array.isArray(sc.objects) ? sc.objects : []).filter(function (o) { return o && typeof o === 'object'; });
      sc.scripts = sc.scripts || []; sc.vars = sc.vars || {};
      sc.layers = sc.layers && sc.layers.length ? sc.layers : [{ id: ST.uid('l'), name: 'Main' }];
      sc.objects.forEach(function (o) { if (!o.id) o.id = ST.uid('o'); o.scripts = o.scripts || []; o.vars = o.vars || {}; if (o.sx == null) o.sx = 1; if (o.sy == null) o.sy = 1; if (o.sz == null) o.sz = 1; });
    });
    if (g.settings.startScene && !g.scenes.some(function (s) { return s.id === g.settings.startScene; })) g.settings.startScene = '';
    return g;
  };
  ST.openSheet = function () {
    PC.call('games', { cloud: true }).then(function (info) {
      var body = el('div', {});
      var rows = (info.games || []).concat(((info.cloud || {}).games) || []);
      body.appendChild(el('div', { class: 'row', style: 'margin-bottom:8px;flex-wrap:wrap' },
        el('button', { class: 'primary', text: '＋ New game', onclick: function () { s.close(); ST.newSheet(); } }),
        el('button', { text: 'Import a .pcgame file', onclick: function () { s.close(); ST.importFile(); } })));
      if (!rows.length) body.appendChild(el('p', { class: 'muted', text: 'No saved games yet. Make one with New game.' }));
      var list = el('div', { class: 'list' });
      rows.forEach(function (r) {
        list.appendChild(el('div', { class: 'item', onclick: function () {
          if (r.where === ST.where && r.name === ST.fileName && !ST.dirty && ST.savedAt) { s.close(); return; }   // already open
          ST.guard(function () {
            PC.call('game_load', { name: r.name, where: r.where }).then(function (x) {
              if (!x.ok) return ST.toast(x.error);
              try { ST.load(x.game, r.where, r.name); } catch (e) { return ST.toast('That game is damaged: ' + e.message, 4000); }
              s.close(); ST.toast('Opened ' + r.name);
              ST.offerDraft(r.name, r.where);
            });
          });
        } }, el('span', { class: 'ic', text: r.where === 'cloud' ? '☁️' : r.mode === '3d' ? '🧊' : '🎮' }),
          el('span', { class: 'nm', text: r.name }), el('small', { class: 'muted', text: (r.mode || '').toUpperCase() + ' · ' + Math.max(1, Math.ceil(r.bytes / 1024)) + ' KB' }),
          el('button', { class: 'mini', text: '✎', title: 'Rename', onclick: function (e) {
            e.stopPropagation(); if (r.where === 'cloud') return ST.toast('Open it and save it under a new name.');
            ST.ask('Rename ' + r.name, r.name, function (v) {
              PC.call('game_rename', { name: r.name, to: v }).then(function (x) {
                ST.toast(x.ok ? 'Renamed' : x.error);
                if (x.ok && ST.where === 'device' && ST.fileName === r.name) { ST.fileName = x.name; ST.game.name = x.name; $('gname').value = x.name; try { localStorage.setItem('pc.last', JSON.stringify({ name: x.name, where: 'device' })); } catch (e) {} }
                s.close(); ST.openSheet();
              });
            });
          } }),
          el('button', { class: 'mini', text: '🗑', title: 'Delete', onclick: function (e) {
            e.stopPropagation();
            var after = r.where === 'cloud' ? 'It is removed from your cloud for good.' : r.bytes > 5 * 1048576 ? 'It is too big for Time Machine to keep: this is for good.' : 'It is removed from this device. Time Machine keeps a copy.';
            ST.confirm('Delete ' + r.name + '?', after, function () {
              PC.call('game_delete', { name: r.name, where: r.where }).then(function (x) {
                ST.toast(x.ok === false ? x.error : 'Deleted');
                // the game on the screen lost its file: it is a new, unsaved game now (not one a later autosave quietly brings back)
                // pristine: leaving must not save the deleted game again (until it is changed)
                if (x.ok !== false && ST.where === r.where && ST.fileName === r.name) { clearTimeout(ST.autoT); ST.fileName = ''; ST.markDirty(); ST.pristine = true; }
                if (x.ok !== false) ST.dropDraft(r.name, r.where);
                s.close(); ST.openSheet();
              });
            });
          } })));
      });
      body.appendChild(list);
      var c = info.cloud || {};
      if (c.signed_in) body.appendChild(el('p', { class: 'note', text: '☁ Cloud: ' + Math.round((c.used || 0) / 1024) + ' KB of 2.5 MB used.' }));
      var s = ST.sheet('Open a game', body, [{ text: 'Close' }]);
    });
  };
  ST.importFile = function () {
    var input = el('input', { type: 'file', accept: '.pcgame,.json,application/json' });
    input.onchange = function () {
      var f = input.files[0]; if (!f) return;
      if (f.size > 40 * 1024 * 1024) return ST.toast('That file is over 40 MB - too big for a game.');
      var rd = new FileReader();
      rd.onerror = function () { ST.toast('Could not read that file.'); };
      rd.onload = function () {
        var g;
        try { g = JSON.parse(rd.result); } catch (e) { return ST.toast('That is not a Creator Studio game.'); }
        if (!g || g.format !== 'pycmd-studio' || !Array.isArray(g.scenes) || !g.scenes.length) return ST.toast('That is not a Creator Studio game.');
        ST.guard(function () {
          try { ST.load(g, 'device'); } catch (e) { return ST.toast('That game is damaged: ' + e.message, 4000); }
          ST.markDirty(); ST.toast('Imported - press Save to keep it');
        });
      };
      rd.readAsText(f);
    };
    input.click();
  };
  /* A standalone .html: the player and this game in one file that runs anywhere -
     and (11.0.1) that page inside a Windows program (.exe) or an Android app (.apk). */
  ST.exportHtml = function () { ST.exportGame('html'); };
  ST.exportGame = function (kind) {
    var g = ST.cleanGame();
    if (kind !== 'html' && PC.host() === 'browser') return ST.toast('Exporting as an app needs the PyCmd app - a plain browser can only make the web page.', 5000);
    ST.toast(kind === 'apk' ? 'Building the Android app… (the first time also makes this device\'s signing key)' : kind === 'exe' ? 'Building the Windows app…' : 'Building the web page…', 4000);
    Promise.all([PC.asset('studio/runtime.js'), g.mode === '3d' ? PC.asset('lib/three.min.js') : Promise.resolve('')]).then(function (texts) {
      if (!texts[0] || (g.mode === '3d' && !texts[1])) throw new Error('the player files could not be read');
      // nothing inside a <script> may look like its end (or like "<!--")
      var safe = function (t) { return String(t).replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--'); };
      var json = JSON.stringify(g).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, function (c) { return c === '\u2028' ? '\\u2028' : '\\u2029'; });
      var html = '<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">' +
        '<title>' + ST.esc(g.name) + '</title><style>html,body{margin:0;height:100%;background:#000;overflow:hidden;touch-action:none}' +
        '#w{position:absolute;inset:0;display:flex;align-items:center;justify-content:center}#b{position:relative}#b canvas{position:absolute;left:0;top:0;width:100%;height:100%;outline:none}' +
        (g.settings.pixelArt ? '#b canvas{image-rendering:pixelated}' : '') + '</style></head><body><div id="w"><div id="b"><canvas id="c" tabindex="0"></canvas></div></div>\n' +
        (texts[1] ? '<script>' + safe(texts[1]) + '<\/script>\n' : '') + '<script>' + safe(texts[0]) + '<\/script>\n' +
        '<script>var GAME=' + json + ';var b=document.getElementById("b");function fit(){var s=Math.min(innerWidth/GAME.width,innerHeight/GAME.height);' +
        'b.style.width=Math.floor(GAME.width*s)+"px";b.style.height=Math.floor(GAME.height*s)+"px"}addEventListener("resize",fit);fit();' +
        'new PyStudio.Game(document.getElementById("c"),GAME,{allowJS:true}).start();document.getElementById("c").focus();<\/script>\n<!-- made with PyCmd Creator Studio --></body></html>\n';
      return PC.call('game_export', { html: html, name: g.name, format: kind });
    }).then(function (r) {
      if (!r || !r.ok) return ST.toast((r && r.error) || 'Export did not work.', 5000);
      if (kind === 'html') return ST.toast('Exported ' + r.path + ' (' + Math.ceil(r.bytes / 1024) + ' KB) - open it in any browser.', 5000);
      ST.exported(kind, r);
    }, function (e) { ST.toast('Export did not work: ' + e.message, 5000); });
  };
  ST.exported = function (kind, r) {
    var size = r.bytes > 1048576 ? (r.bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(r.bytes / 1024) + ' KB', where = PC.host();
    var body = el('div', { class: 'exported' },
      el('div', { class: 'big', text: kind === 'apk' ? '🤖' : '🪟' }),
      el('p', {}, el('b', { text: r.path.split('/').pop() }), el('span', { class: 'note', text: '  ' + size + ' · Files › creator' })),
      el('p', { class: 'note', text: kind === 'apk'
        ? 'Install it here or send the file to any Android phone (7.0 or newer). It is its own app (' + r.package + ') with no permissions - it cannot go online or read anything. Export it again later and it updates over the old one, keeping saves.'
        : 'Send it to any Windows 10 or 11 PC: it opens the game in its own window. The first time, Windows may say "unknown publisher" - press More info, then Run anyway.' }));
    var buttons = [{ text: 'OK', cls: kind === 'apk' && where === 'android' ? '' : 'primary' }];
    if (kind === 'apk' && where === 'android') buttons.push({ text: 'Install now', cls: 'primary', run: function () {
      PC.call('install_apk', { path: r.path }).then(function (x) { if (!x || !x.ok) ST.toast((x && x.error) || 'The installer did not open.', 5000); });
    } });
    if (where === 'pc') buttons.unshift({ text: 'Show in folder', run: function () { PC.call('game_reveal', { path: r.path }); } });
    ST.sheet(kind === 'apk' ? 'Android app ready' : 'Windows app ready', body, buttons);
  };
  ST.downloadGame = function () {
    var a = el('a', { download: ST.cleanName(ST.game.name || 'game') + '.pcgame' });
    a.href = URL.createObjectURL(new Blob([JSON.stringify(ST.cleanGame())], { type: 'application/json' }));
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 20000);
  };

  // ================================================================ play
  ST.play = function (fromHere) {
    if (ST.playing) return;
    var g = ST.cleanGame(), scene = fromHere ? ST.sceneId : (g.settings.startScene || g.scenes[0].id);
    var log = el('div', { class: 'plog' }), frame = el('iframe', { sandbox: 'allow-scripts', src: 'studio/player.html', title: 'Game' });
    var win = el('div', { class: 'playwin' },
      el('div', { class: 'pbar' }, el('b', { text: '▶ ' + (g.name || 'Game') }), el('span', { class: 'grow' }),
        el('button', { text: '↻ Restart', onclick: function () { send(); } }),
        el('button', { text: '⛶', title: 'Full screen', onclick: function () {
          // The app's WebView has no real full screen; the game takes the whole page instead.
          win.classList.toggle('full');
          if (win.classList.contains('full') && win.requestFullscreen && PC.host() !== 'android') win.requestFullscreen().catch(function () {});
          else if (document.fullscreenElement) document.exitFullscreen().catch(function () {});
          setTimeout(function () { window.dispatchEvent(new Event('resize')); }, 60);
        } }),
        el('button', { class: 'primary', text: '■ Stop', onclick: stop })), frame, log);
    var ready = false, inline = null, over = false;
    function send() {
      log.innerHTML = ''; if (inline) { inline.stop(); inline = null; runInline(); return; }
      if (!frame.contentWindow) return;
      frame.contentWindow.postMessage({ studio: 'play', game: g, scene: scene }, '*'); frame.focus();
    }
    function line(text, kind) { log.appendChild(el('div', { class: kind || '', text: text })); log.scrollTop = 1e9; if (ST.consoleLine) ST.consoleLine(text, kind); }
    function fallback() {
      // Play in the page: this WebView would not run the game inside the frame.
      if (over || inline || !ST.playing) return;
      ready = true;
      line('(playing in the page - this WebView keeps frames apart' + (hasJS ? '; JavaScript blocks are skipped here)' : ')'), 'info');
      runInline();
    }
    function onMsg(e) {
      if (e.source !== frame.contentWindow) return;
      var d = e.data || {};
      if (d.studio === 'ready') { if (inline) return; ready = true; send(); }
      else if (d.studio === 'fallback') fallback();
      else if (d.studio === 'log') line(d.text, d.kind);
    }
    function runInline() {
      // Some WebViews will not run a sandboxed frame from the app's files: run it here instead.
      var box = el('div', { style: 'flex:1;position:relative;display:flex;align-items:center;justify-content:center;background:#000' });
      var holder = el('div', { style: 'position:relative' }), c = el('canvas', { tabindex: '0', style: 'position:absolute;left:0;top:0;width:100%;height:100%' });
      holder.appendChild(c); box.appendChild(holder);
      if (frame.parentNode) frame.replaceWith(box); else win.querySelector('.inline-box').replaceWith(box);
      box.className = 'inline-box';
      var fitIt = function () { var r = box.getBoundingClientRect(), sc = Math.min((r.width || innerWidth) / g.width, (r.height || innerHeight - 80) / g.height);
        holder.style.width = Math.floor(g.width * sc) + 'px'; holder.style.height = Math.floor(g.height * sc) + 'px'; };
      fitIt(); window.addEventListener('resize', fitIt);
      try { inline = new S.Game(c, ST.copy(g), { onLog: line }).start(scene); c.focus(); }
      catch (err) { inline = null; line(String(err && err.message || err), 'error'); }
    }
    function stop() {
      if (over) return; over = true;
      window.removeEventListener('message', onMsg);
      document.removeEventListener('keydown', esc, true); document.removeEventListener('keyup', esc, true);
      if (inline) { try { inline.stop(); } catch (e) {} inline = null; }
      try { frame.contentWindow.postMessage({ studio: 'stop' }, '*'); } catch (e) {}
      win.remove(); ST.playing = false;
    }
    function esc(e) {
      if (e.key === 'Escape') return stop();
      // keys pressed while the editor has focus still steer the game
      if (inline || !frame.contentWindow) return;
      if (e.key === 'F5') return e.preventDefault();   // do not reload the editor from under the game
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (/^(Arrow| |Space)/.test(e.key) || e.key.length === 1 || e.key === 'Enter' || e.key === 'Shift') {
        e.preventDefault();
        frame.contentWindow.postMessage({ studio: 'key', key: e.key, down: e.type === 'keydown' }, '*');
      }
    }
    window.addEventListener('message', onMsg);
    document.addEventListener('keydown', esc, true); document.addEventListener('keyup', esc, true);
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();   // typing must not go into a field behind the game
    document.body.appendChild(win); ST.playing = true;
    if (ST.consoleClear) ST.consoleClear();
    var hasJS = JSON.stringify(g.scenes).indexOf('"op":"js') >= 0;   // JavaScript blocks only run in the sandboxed frame
    setTimeout(function () { if (!ready && !inline) fallback(); }, PC.host() === 'android' && !hasJS ? 0 : 2500);
  };

  // ================================================================ top bar
  ST.drawTop = function () {
    var g = ST.game; $('gmode').textContent = g.mode === '3d' ? '3D' : '2D';
    var sel = $('sceneSel'); sel.innerHTML = '';
    g.scenes.forEach(function (s) { sel.appendChild(el('option', { value: s.id, text: '🎬 ' + s.name })); });
    sel.appendChild(el('option', { value: '+', text: '＋ New scene…' }));
    sel.value = ST.scene().id;
    $('bUndo').disabled = !ST.past.length; $('bRedo').disabled = !ST.future.length;
  };
  ST.setScene = function (id) {
    ST.sceneId = id; ST.sel = []; ST.activeLayer = '';
    if (ST.view && ST.view.fit) ST.view.fit();
    ST.refresh('all'); ST.redraw(true);
  };
  ST.newScene = function () {
    ST.ask('New scene', 'Scene ' + (ST.game.scenes.length + 1), function (name) {
      var sc = { id: ST.uid('s'), name: (name || '').trim() || 'Scene', bg: ST.scene().bg, sky: ST.scene().sky, objects: [], scripts: [], vars: {}, layers: [{ id: ST.uid('l'), name: 'Main' }] };
      ST.change(function () { ST.game.scenes.push(sc); ST.sceneId = sc.id; ST.sel = []; ST.activeLayer = ''; });
      if (ST.view && ST.view.fit) ST.view.fit();
      ST.redraw(true);
    });
  };
  ST.fileMenu = function (button) {
    ST.menuAt(button, [
      { icon: '＋', text: 'New game…', run: function () { ST.newSheet(); } },
      { icon: '📂', text: 'Open…', key: 'Ctrl+O', run: ST.openSheet },
      { icon: '💾', text: 'Save', key: 'Ctrl+S', run: function () { ST.fileName ? ST.save() : ST.saveAs(); } },
      { icon: '💾', text: 'Save as… / save to cloud', run: ST.saveAs },
      '-',
      { icon: '🌐', text: 'Export as a web page (.html)', run: ST.exportHtml },
      { icon: '🪟', text: 'Export as a Windows app (.exe)', run: function () { ST.exportGame('exe'); } },
      { icon: '🤖', text: 'Export as an Android app (.apk)', run: function () { ST.exportGame('apk'); } },
      { icon: '⬇', text: 'Download the .pcgame file', hidden: PC.host() === 'android', run: ST.downloadGame },
      { icon: '⬆', text: 'Import a .pcgame file', run: ST.importFile },
      '-',
      { icon: '⚙', text: 'Game settings', run: function () { ST.gameSettings(); } },
      { icon: ST.settings.autosave === false ? '○' : '●', text: 'Autosave on this device', run: function () { ST.settings.autosave = ST.settings.autosave === false; ST.toast(ST.settings.autosave === false ? 'Autosave is off' : 'Autosave is on'); ST.saveSettings(); } },
      { icon: '▶', text: 'Play from this scene', run: function () { ST.play(true); } }
    ]);
  };
  ST.saveSettings = function () { try { localStorage.setItem('pc.studio', JSON.stringify(ST.settings)); } catch (e) {} };

  // ================================================================ left panel
  ST.drawLeft = function () {
    var body = $('leftBody'); body.innerHTML = '';
    Array.prototype.forEach.call($('leftTabs').children, function (b) { b.classList.toggle('on', b.dataset.t === ST.leftTab); });
    if (ST.leftTab === 'assets') return ST.drawAssets(body);
    if (ST.leftTab === 'scenes') return ST.drawScenes(body);
    ST.drawObjects(body);
  };
  ST.addMenu = function (button) {
    var items = [{ head: ST.is3D() ? '3D objects' : 'Objects' }], types = ST.is3D() ? S.TYPES3D : S.TYPES2D;
    Object.keys(types).forEach(function (t) { items.push({ icon: ST.icon(t), text: types[t], run: function () { ST.add(t); } }); });
    items.push({ head: ST.is3D() ? 'On the screen (HUD)' : 'More' });
    if (ST.is3D()) ['text', 'button', 'rect'].forEach(function (t) { items.push({ icon: ST.icon(t), text: S.TYPES2D[t] + ' on the screen', run: function () { ST.add(t, { x: ST.game.width / 2, y: 60, z: 0 }); } }); });
    else items.push({ icon: '🖌', text: 'Draw a picture…', run: function () { ST.paint(); } });
    items.push({ icon: '🖼', text: 'Picture from a file…', run: function () { ST.upload('image', function (a) { ST.add(ST.is3D() ? 'image3d' : 'sprite', { image: a.id, name: ST.uniqueName(a.name) }); }); } });
    if (button) ST.menuAt(button, items); else ST.menu(innerWidth / 2 - 100, innerHeight / 3, items);
  };
  ST.drawObjects = function (body) {
    var sc = ST.scene();
    var search = el('input', { placeholder: 'Find…', value: ST.filter, style: 'flex:1', oninput: function () { ST.filter = search.value; drawList(); } });
    body.appendChild(el('div', { class: 'row pad', style: 'padding-bottom:0' }, search,
      el('button', { class: 'primary', text: '＋ Add', onclick: function (e) { ST.addMenu(e.currentTarget); } })));
    // layers (2D)
    if (!ST.is3D()) {
      var lay = el('div', { class: 'pad', style: 'padding-bottom:0' });
      var lrow = el('div', { class: 'chips' });
      sc.layers.forEach(function (L) {
        lrow.appendChild(el('span', { class: 'chip' + ((ST.activeLayer || sc.layers[0].id) === L.id ? ' on' : ''), title: 'New objects go on this layer. Right-click for options.',
          text: (L.visible === false ? '🚫 ' : '') + (L.locked ? '🔒 ' : '') + (L.hud ? '📌 ' : '') + L.name,
          onclick: function () { ST.activeLayer = L.id; ST.drawLeft(); },
          oncontextmenu: function (e) { e.preventDefault(); ST.layerMenu(L, e.clientX, e.clientY); } }));
      });
      lrow.appendChild(el('span', { class: 'chip', text: '＋ layer', onclick: function () {
        ST.ask('New layer', 'Layer ' + (sc.layers.length + 1), function (n) { var L = { id: ST.uid('l'), name: (n || '').trim() || 'Layer' }; ST.change(function () { sc.layers.push(L); ST.activeLayer = L.id; }); });
      } }));
      lrow.appendChild(el('span', { class: 'chip', text: '⋯', title: 'Layer options', onclick: function (e) { var L = sc.layers.filter(function (x) { return x.id === (ST.activeLayer || sc.layers[0].id); })[0] || sc.layers[0]; ST.layerMenu(L, e.clientX, e.clientY); } }));
      lay.appendChild(el('div', { class: 'muted', style: 'font-size:11px;margin-bottom:3px', text: 'LAYERS' })); lay.appendChild(lrow);
      body.appendChild(lay);
    }
    var holder = el('div', {}); body.appendChild(holder);
    function drawList() {
      holder.innerHTML = '';
      var q = ST.filter.toLowerCase(), groups = {}, order = [];
      sc.objects.slice().reverse().forEach(function (o) {
        if (q && (o.name + ' ' + o.type + ' ' + (o.tags || '')).toLowerCase().indexOf(q) < 0) return;
        var f = o.folder || ''; if (!groups[f]) { groups[f] = []; order.push(f); } groups[f].push(o);
      });
      if (!sc.objects.length) holder.appendChild(el('p', { class: 'note pad', text: 'Nothing here yet - press ＋ Add, or pick a template from File › New game.' }));
      var ul = el('div', { class: 'list' });
      order.sort(function (a, b) { return a === '' ? 1 : b === '' ? -1 : a.localeCompare(b); }).forEach(function (f) {
        if (f) {
          var folded = ST.folded[f];
          ul.appendChild(el('div', { class: 'item folder', onclick: function () { ST.folded[f] = !folded; drawList(); },
            oncontextmenu: function (e) { e.preventDefault(); ST.folderMenu(f, e.clientX, e.clientY); } },
            el('span', { class: 'ic', text: folded ? '▸' : '▾' }), el('span', { class: 'nm', text: '📁 ' + f + ' (' + groups[f].length + ')' }),
            el('button', { class: 'mini', text: '☑', title: 'Select all in this folder', onclick: function (e) { e.stopPropagation(); ST.select(groups[f].map(function (o) { return o.id; })); } }),
            el('button', { class: 'mini', text: '⋯', title: 'Folder options', onclick: function (e) { e.stopPropagation(); var r = e.currentTarget.getBoundingClientRect(); ST.folderMenu(f, r.left, r.bottom); } })));
          if (folded) return;
        }
        groups[f].forEach(function (o) { ul.appendChild(ST.objRow(o, !!f)); });
      });
      holder.appendChild(ul);
    }
    drawList();
  };
  ST.objRow = function (o, inFolder) {
    var row = el('div', { class: 'item' + (ST.sel.indexOf(o.id) >= 0 ? ' sel' : '') + (o.visible === false ? ' dim' : ''), style: inFolder ? 'padding-left:20px' : '', draggable: 'true',
      onclick: function (e) { ST.select(o.id, e.shiftKey || e.ctrlKey || e.metaKey); },
      ondblclick: function () { if (ST.view && ST.view.focus) ST.view.focus(o); },
      oncontextmenu: function (e) { e.preventDefault(); if (ST.sel.indexOf(o.id) < 0) ST.select(o.id); ST.objMenu(e.clientX, e.clientY); },
      ondragstart: function (e) { e.dataTransfer.setData('text/plain', o.id); },
      ondragover: function (e) { e.preventDefault(); row.style.boxShadow = 'inset 0 2px 0 var(--s-accent)'; },
      ondragleave: function () { row.style.boxShadow = ''; },
      ondrop: function (e) {
        e.preventDefault(); row.style.boxShadow = '';
        var id = e.dataTransfer.getData('text/plain'), sc = ST.scene(), from = ST.obj(id); if (!from || from === o) return;
        ST.change(function () { sc.objects.splice(sc.objects.indexOf(from), 1); sc.objects.splice(sc.objects.indexOf(o) + 1, 0, from); from.folder = o.folder || ''; });
      } },
      el('span', { class: 'ic', text: ST.icon(o.type) }),
      el('span', { class: 'nm', text: o.name }),
      (o.scripts || []).length ? el('span', { class: 'muted', title: 'Has scripts', text: '🧱' }) : null,
      el('button', { class: 'mini' + (o.locked ? ' on' : ''), title: o.locked ? 'Unlock' : 'Lock', text: o.locked ? '🔒' : '🔓', onclick: function (e) { e.stopPropagation(); ST.change(function () { o.locked = !o.locked; }); } }),
      el('button', { class: 'mini' + (o.visible === false ? ' on' : ''), title: o.visible === false ? 'Show' : 'Hide', text: o.visible === false ? '🙈' : '👁', onclick: function (e) { e.stopPropagation(); ST.change(function () { o.visible = o.visible === false; }); } }),
      el('button', { class: 'mini', title: 'More', text: '⋯', onclick: function (e) {
        e.stopPropagation(); if (ST.sel.indexOf(o.id) < 0) ST.select(o.id);
        var r = e.currentTarget.getBoundingClientRect(); ST.objMenu(r.left, r.bottom);
      } }));
    return row;
  };
  ST.objMenu = function (x, y) {
    var one = ST.one(), many = ST.selected();
    ST.menu(x, y, [
      { icon: '✎', text: 'Rename', hidden: !one, run: function () { ST.ask('Rename', one.name, function (v) { if (v && v.trim()) ST.change(function () { one.name = v.trim(); }); }); } },
      { icon: '⧉', text: 'Duplicate', key: 'Ctrl+D', run: ST.duplicate },
      { icon: '📋', text: 'Copy', key: 'Ctrl+C', run: ST.copySel },
      { icon: '📁', text: 'Put in a folder…', run: function () { ST.ask('Folder', (many[0] || {}).folder || '', function (v) { ST.change(function () { many.forEach(function (o) { o.folder = v.trim(); }); }); }, 'Folders keep the list tidy. Leave it empty to take things out of a folder.'); } },
      { icon: '🧱', text: 'Edit its events', hidden: !one, run: function () { ST.showDock('events'); } },
      { icon: '🎞', text: 'Animate it', run: function () { ST.showDock('anim'); if (ST.animator) ST.animator.addSelected(); } },
      '-',
      { icon: '⬆', text: 'Bring to front', run: function () { ST.order('front'); } },
      { icon: '⬇', text: 'Send to back', run: function () { ST.order('back'); } },
      { icon: '🔒', text: 'Lock / unlock', run: function () { ST.change(function () { many.forEach(function (o) { o.locked = !o.locked; }); }); } },
      { icon: '👁', text: 'Show / hide', run: function () { ST.change(function () { many.forEach(function (o) { o.visible = o.visible === false; }); }); } },
      { icon: '🎬', text: 'Copy to another scene…', hidden: ST.game.scenes.length < 2, run: function () {
        ST.menu(x, y, ST.game.scenes.filter(function (s) { return s.id !== ST.sceneId; }).map(function (s) {
          return { text: s.name, run: function () { ST.change(function () { many.forEach(function (o) {
            var c = ST.copy(o); c.id = ST.uid('o'); (c.scripts || []).forEach(function (x) { x.id = ST.uid('s'); });
            var L = s.layers.filter(function (l) { return l.id === c.layer; })[0] || s.layers.filter(function (l) { return l.name === (ST.scene().layers.filter(function (m) { return m.id === c.layer; })[0] || {}).name; })[0] || s.layers[0];
            c.layer = L.id; s.objects.push(c);
          }); }); ST.toast('Copied to ' + s.name); } };
        }));
      } },
      '-',
      { icon: '🗑', text: 'Delete', key: 'Del', danger: true, run: function () { ST.remove(); } }
    ]);
  };
  ST.folderMenu = function (f, x, y) {
    var inside = ST.scene().objects.filter(function (o) { return (o.folder || '') === f; });
    ST.menu(x, y, [
      { text: 'Rename folder', run: function () { ST.ask('Rename folder', f, function (v) { if (v == null) return; ST.change(function () { inside.forEach(function (o) { o.folder = v.trim(); }); }); }); } },
      { text: 'Hide / show all', run: function () { var hide = inside.some(function (o) { return o.visible !== false; }); ST.change(function () { inside.forEach(function (o) { o.visible = !hide; }); }); } },
      { text: 'Lock / unlock all', run: function () { var lock = inside.some(function (o) { return !o.locked; }); ST.change(function () { inside.forEach(function (o) { o.locked = lock; }); }); } },
      { text: 'Take everything out', run: function () { ST.change(function () { inside.forEach(function (o) { o.folder = ''; }); }); } },
      { text: 'Delete the folder and what is in it', danger: true, run: function () { ST.remove(inside.map(function (o) { return o.id; })); } }
    ]);
  };
  ST.layerMenu = function (L, x, y) {
    var sc = ST.scene();
    ST.menu(x, y, [
      { head: 'Layer: ' + L.name },
      { text: 'Rename', run: function () { ST.ask('Rename layer', L.name, function (v) { ST.change(function () { L.name = (v || '').trim() || L.name; }); }); } },
      { text: L.visible === false ? 'Show it' : 'Hide it', run: function () { ST.change(function () { L.visible = L.visible === false; }); } },
      { text: L.locked ? 'Unlock it' : 'Lock it (no selecting)', run: function () { ST.change(function () { L.locked = !L.locked; }); } },
      { text: L.hud ? 'Moves with the world' : 'Stays on the screen (HUD)', run: function () { ST.change(function () { L.hud = !L.hud; }); } },
      { text: 'Parallax… (' + (L.parallax == null ? 1 : L.parallax) + ')', run: function () { ST.ask('Parallax', String(L.parallax == null ? 1 : L.parallax), function (v) { ST.change(function () { L.parallax = ST.num(v, 1); }); }, '1 moves with the camera, 0.5 is a far-away background, 0 never moves.'); } },
      { text: 'Move it up (drawn later)', run: function () { var i = sc.layers.indexOf(L); if (i < sc.layers.length - 1) ST.change(function () { sc.layers.splice(i, 1); sc.layers.splice(i + 1, 0, L); }); } },
      { text: 'Move it down', run: function () { var i = sc.layers.indexOf(L); if (i > 0) ST.change(function () { sc.layers.splice(i, 1); sc.layers.splice(i - 1, 0, L); }); } },
      { text: 'Select everything on it', run: function () { ST.select(sc.objects.filter(function (o) { return o.layer === L.id; }).map(function (o) { return o.id; })); } },
      { text: 'Delete the layer', danger: true, disabled: sc.layers.length < 2, run: function () {
        var rest = sc.layers.filter(function (x) { return x !== L; })[0];
        ST.change(function () { sc.objects.forEach(function (o) { if (o.layer === L.id) o.layer = rest.id; }); sc.layers.splice(sc.layers.indexOf(L), 1); ST.activeLayer = rest.id; });
      } }
    ]);
  };

  // ---------------------------------------------------------------- assets
  ST.upload = function (kind, done) {
    var input = el('input', { type: 'file', accept: kind === 'sound' ? 'audio/*' : 'image/*', multiple: true });
    input.onchange = function () {
      Array.prototype.forEach.call(input.files, function (f) {
        if (f.size > 6 * 1024 * 1024) return ST.toast(f.name + ' is over 6 MB - try a smaller one.');
        if (f.type && f.type.indexOf(kind === 'sound' ? 'audio/' : 'image/') !== 0) return ST.toast(f.name + ' is not ' + (kind === 'sound' ? 'a sound' : 'a picture') + '.');
        var rd = new FileReader();
        rd.onload = function () {
          var finish = function (data) {
            var a = { id: ST.uid('a'), name: f.name.replace(/\.[^.]+$/, ''), type: kind, data: data };
            ST.change(function () { ST.game.assets.push(a); }, ['outliner', 'inspector']);
            ST.redraw(true);   // the views load pictures only when told to
            if (done) done(a); else ST.toast('Added ' + a.name);
          };
          if (kind === 'image' && !/svg|gif/.test(f.type)) ST.shrink(rd.result, 1024, finish); else finish(rd.result);
        };
        rd.onerror = function () { ST.toast('Could not read ' + f.name + '.'); };
        rd.readAsDataURL(f);
      });
    };
    input.click();
  };
  /* Big photos make big games: anything over `max` pixels is scaled down. */
  ST.shrink = function (dataUrl, max, done) {
    var img = new Image();
    img.onload = function () {
      var s = Math.min(1, max / Math.max(img.width, img.height));
      if (s >= 1 && dataUrl.length < 400000) return done(dataUrl);
      var c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      var png = c.toDataURL('image/png'), jpg = c.toDataURL('image/jpeg', 0.85);
      done(png.length < jpg.length * 1.6 ? png : jpg);
    };
    img.onerror = function () { done(dataUrl); };
    img.src = dataUrl;
  };
  ST.drawAssets = function (body) {
    var g = ST.game;
    body.appendChild(el('div', { class: 'row pad', style: 'flex-wrap:wrap' },
      el('button', { text: '＋ Picture', onclick: function () { ST.upload('image'); } }),
      el('button', { text: '＋ Sound', onclick: function () { ST.upload('sound'); } }),
      el('button', { text: '🖌 Draw', onclick: function () { ST.paint(); } })));
    if (!g.assets.length) body.appendChild(el('p', { class: 'note pad', text: 'Pictures and sounds for your game. They are kept inside the game file.' }));
    var list = el('div', { class: 'list' });
    g.assets.forEach(function (a) {
      var used = JSON.stringify(g.scenes).indexOf('"' + a.id + '"') >= 0 || JSON.stringify(g.clips).indexOf('"' + a.id + '"') >= 0;
      list.appendChild(el('div', { class: 'item', title: Math.ceil(a.data.length * 0.75 / 1024) + ' KB',
        onclick: function () {
          if (a.type === 'sound') return S.playSound(g, a.id);
          var one = ST.one();
          if (one && (one.type === 'sprite' || one.type === 'image3d')) ST.setProp([one], 'image', a.id);
          else ST.add(ST.is3D() ? 'image3d' : 'sprite', { image: a.id, name: ST.uniqueName(a.name) });
        } },
        a.type === 'image' ? el('img', { src: a.data, style: 'width:30px;height:30px;object-fit:contain;border-radius:5px;background:#0003' }) : el('span', { class: 'ic', text: '🔊' }),
        el('span', { class: 'nm', text: a.name }), used ? null : el('small', { class: 'muted', text: 'unused' }),
        a.type === 'image' ? el('button', { class: 'mini', text: '🖌', title: 'Edit', onclick: function (e) { e.stopPropagation(); ST.paint(a); } }) : null,
        el('button', { class: 'mini', text: '✎', title: 'Rename', onclick: function (e) { e.stopPropagation(); ST.ask('Rename', a.name, function (v) { ST.change(function () { a.name = (v || '').trim() || a.name; }); }); } }),
        el('button', { class: 'mini', text: '🗑', title: 'Delete', onclick: function (e) {
          e.stopPropagation();
          ST.confirm('Delete ' + a.name + '?', used ? 'Something in the game still uses it - it will show as an empty box.' : 'It is not used anywhere.', function () {
            ST.change(function () {
              g.assets.splice(g.assets.indexOf(a), 1);
              g.scenes.forEach(function (sc) { sc.objects.forEach(function (o) { if (o.image === a.id) o.image = ''; }); });   // no object points at a picture that is gone
            });
            ST.redraw(true);
          });
        } })));
    });
    body.appendChild(list);
    var kb = Math.round(g.assets.reduce(function (n, a) { return n + a.data.length * 0.75; }, 0) / 1024);
    if (g.assets.length) body.appendChild(el('p', { class: 'note pad', text: g.assets.length + ' files, about ' + kb + ' KB. Tap a picture to put it in the scene.' }));
  };

  // ---------------------------------------------------------------- scenes
  ST.drawScenes = function (body) {
    var g = ST.game;
    body.appendChild(el('div', { class: 'row pad' }, el('button', { class: 'primary', text: '＋ New scene', onclick: ST.newScene })));
    var list = el('div', { class: 'list' });
    g.scenes.forEach(function (sc, i) {
      var start = (g.settings.startScene || g.scenes[0].id) === sc.id;
      list.appendChild(el('div', { class: 'item' + (sc.id === ST.sceneId ? ' sel' : ''), onclick: function () { ST.setScene(sc.id); } },
        el('span', { class: 'ic', text: start ? '🏁' : '🎬' }), el('span', { class: 'nm', text: sc.name }),
        el('small', { class: 'muted', text: sc.objects.length + '' }),
        el('button', { class: 'mini', text: '⋯', onclick: function (e) {
          e.stopPropagation();
          ST.menu(e.clientX, e.clientY, [
            { text: 'Rename', run: function () { ST.ask('Rename scene', sc.name, function (v) { ST.change(function () { sc.name = (v || '').trim() || sc.name; }); }); } },
            { text: 'The game starts here', run: function () { ST.change(function () { g.settings.startScene = sc.id; }); } },
            { text: 'Duplicate', run: function () {
              var c = ST.copy(sc), ids = {}; c.id = ST.uid('s'); c.name = sc.name + ' copy';
              c.objects.forEach(function (o) { var n = ST.uid('o'); ids[o.id] = n; o.id = n; (o.scripts || []).forEach(function (x) { x.id = ST.uid('s'); }); });
              if (c.camera && ids[c.camera.follow]) c.camera.follow = ids[c.camera.follow];
              ST.change(function () { g.scenes.splice(g.scenes.indexOf(sc) + 1, 0, c); });
            } },
            { text: 'Move up', disabled: i === 0, run: function () { var j = g.scenes.indexOf(sc); if (j > 0) ST.change(function () { g.scenes.splice(j, 1); g.scenes.splice(j - 1, 0, sc); }); } },
            { text: 'Delete', danger: true, disabled: g.scenes.length < 2, run: function () {
              ST.confirm('Delete ' + sc.name + '?', 'Its ' + sc.objects.length + ' objects go with it.', function () {
                ST.change(function () {
                  g.scenes.splice(g.scenes.indexOf(sc), 1);
                  g.clips = (g.clips || []).filter(function (c) { return c.scene !== sc.id; });   // its animations go with it
                  if (ST.clip && g.clips.indexOf(ST.clip) < 0) ST.clip = null;
                  if (ST.sceneId === sc.id) { ST.sceneId = g.scenes[0].id; ST.sel = []; ST.activeLayer = ''; }
                  if (g.settings.startScene === sc.id) g.settings.startScene = '';
                });
                if (ST.view && ST.view.fit) ST.view.fit();
                ST.redraw(true);
              });
            } }
          ]);
        } })));
    });
    body.appendChild(list);
    body.appendChild(el('p', { class: 'note pad', text: 'Use "go to scene" in Events to move between them - a menu, levels, a game-over screen.' }));
  };

  // ================================================================ inspector
  function field(label, input, key, objs) {
    var f = el('div', { class: 'field' }, el('label', { text: label, title: label }), input);
    if (key && ST.animator && ST.clip && objs && objs.some(function (o) { return ST.animator.hasTrack(o, key); })) f.classList.add('key');
    return f;
  }
  function mixed(objs, key) {
    for (var i = 1; i < objs.length; i++) if (objs[i][key] !== objs[0][key]) return true;
    return false;
  }
  function common(objs, key) { return mixed(objs, key) ? '' : objs[0][key]; }
  ST.shown = function (o, key) { var p = ST.pose && ST.pose[o.id]; return p && key in p ? p[key] : o[key]; };
  ST.input = function (objs, key, kind, opts) {
    opts = opts || {};
    var cur = objs.length === 1 ? ST.shown(objs[0], key) : common(objs, key), input;
    var set = function (v) {
      if (key === 'name') { v = String(v).trim(); if (!v) return ST.drawInspector(); }   // an object always has a name
      ST.setProp(objs, key, v, opts.parts);
    };
    if (kind === 'num') {
      input = el('input', { type: 'number', step: opts.step || (ST.is3D() ? 0.1 : 1), value: cur === '' || cur == null ? '' : ST.round(+cur, 3), placeholder: objs.length > 1 ? 'mixed' : (opts.placeholder || '') });
      input.addEventListener('change', function () {
        if (input.value === '') return;
        var v = ST.num(input.value);
        if (opts.min != null) v = Math.max(opts.min, v);
        set(v * (opts.scale || 1));
      });
      if (opts.scale) input.value = cur === '' || cur == null ? '' : ST.round(cur / opts.scale, 2);
    } else if (kind === 'color') {
      input = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(cur) ? cur : '#ffffff' });
      input.addEventListener('change', function () { set(input.value); });
    } else if (kind === 'check') {
      // invert: the property is on unless it is exactly false (visible, shadow, emit)
      input = el('input', { type: 'checkbox' }); input.checked = opts.invert ? cur !== false : !!cur;
      if (objs.length > 1 && mixed(objs, key)) { input.indeterminate = true; input.title = 'Mixed - tap to set them all'; }
      input.addEventListener('change', function () { set(input.checked); });
    } else if (kind === 'range') {
      input = el('input', { type: 'range', min: opts.min || 0, max: opts.max || 1, step: opts.step || 0.01, value: cur === '' || cur == null ? (opts.def == null ? 1 : opts.def) : cur });
      input.addEventListener('change', function () { set(ST.num(input.value)); });
    } else if (kind === 'select') {
      input = el('select', {});
      opts.options.forEach(function (o) { var v = Array.isArray(o) ? o[0] : o; input.appendChild(el('option', { value: v, text: Array.isArray(o) ? o[1] : o })); });
      input.value = cur == null ? (Array.isArray(opts.options[0]) ? opts.options[0][0] : opts.options[0]) : cur;
      if (input.selectedIndex < 0 && objs.length === 1) input.selectedIndex = 0;   // a value the list does not know (e.g. no layer yet): show the first
      input.addEventListener('change', function () { set(input.value); });
    } else if (kind === 'image') {
      input = el('select', {}); input.appendChild(el('option', { value: '', text: '(none)' }));
      ST.game.assets.filter(function (a) { return a.type === 'image'; }).forEach(function (a) { input.appendChild(el('option', { value: a.id, text: a.name })); });
      input.appendChild(el('option', { value: '+', text: '＋ From a file…' })); input.appendChild(el('option', { value: '~', text: '🖌 Draw one…' }));
      input.value = cur || '';
      input.addEventListener('change', function () {
        if (input.value === '+') { input.value = cur || ''; return ST.upload('image', function (a) { set(a.id); }); }
        if (input.value === '~') { input.value = cur || ''; return ST.paint(null, function (a) { set(a.id); }); }
        set(input.value);
      });
    } else if (kind === 'area') {
      input = el('textarea', { rows: 2, style: 'width:100%;resize:vertical', value: '' }); input.value = cur == null ? '' : cur;
      input.addEventListener('change', function () { set(input.value); });
    } else {
      input = el('input', { value: cur == null ? '' : cur, placeholder: opts.placeholder || '' });
      input.addEventListener('change', function () { set(input.value); });
    }
    input.addEventListener('keydown', function (e) { e.stopPropagation(); if (e.key === 'Enter' && input.tagName === 'INPUT') input.blur(); });
    return input;
  };
  /* File > Game settings: the Game part of the properties, opened, scrolled to and lit up -
     on a PC that panel is always there, so only showing it changed nothing you could see. */
  ST.gameSettings = function () {
    ST.select([]); ST.folded['i.game'] = false; ST.showPanel('pRight'); ST.drawInspector();
    var head = Array.prototype.filter.call(document.querySelectorAll('#insp h4'), function (h) { return h.textContent.replace(/[▾▸]/g, '').trim() === 'Game'; })[0];
    if (!head) return;
    head.scrollIntoView({ block: 'start', behavior: 'smooth' });
    var lit = [head], n = head.nextElementSibling;
    while (n && n.tagName !== 'H4') { lit.push(n); n = n.nextElementSibling; }
    lit.forEach(function (x) { x.classList.remove('flash'); void x.offsetWidth; x.classList.add('flash'); });
    setTimeout(function () { lit.forEach(function (x) { x.classList.remove('flash'); }); }, 1800);
    var first = lit[1] && lit[1].querySelector('select,input');
    if (first) setTimeout(function () { first.focus({ preventScroll: true }); }, 350);
  };
  function section(box, title, key) {
    var h = el('h4', { onclick: function () { ST.folded['i.' + key] = !ST.folded['i.' + key]; ST.drawInspector(); } }, el('span', { text: ST.folded['i.' + key] ? '▸' : '▾' }), title);
    box.appendChild(h);
    return !ST.folded['i.' + key];
  }
  ST.drawInspector = function () {
    var box = $('insp'); if (!box) return;
    var keep = box.scrollTop; box.innerHTML = '';
    var objs = ST.selected();
    if (!objs.length) { ST.sceneInspector(box); box.scrollTop = keep; return; }
    var o = objs[0], three = S.is3D(o) && ST.is3D(), types = {}; objs.forEach(function (x) { types[x.type] = 1; });
    var has = function () { for (var i = 0; i < arguments.length; i++) if (types[arguments[i]]) return true; return false; };
    var I = function (key, kind, opts) { return ST.input(objs, key, kind, opts); };
    var two = function (a, b) { return el('div', { class: 'two' }, a, b); }, tri = function (a, b, c) { return el('div', { class: 'three' }, a, b, c); };
    box.appendChild(el('div', { class: 'row', style: 'margin-bottom:6px' }, el('span', { style: 'font-size:20px', text: ST.icon(o.type) }),
      objs.length === 1 ? I('name', 'text', { parts: ['outliner', 'inspector', 'view'] }) : el('b', { text: objs.length + ' selected' })));
    if (ST.animator && ST.animator.recording()) box.appendChild(el('p', { class: 'warn', text: '● Recording: changes become keys at ' + ST.round(ST.animator.time(), 2) + ' s' }));
    if (section(box, 'Position and size', 'pos')) {
      if (three) {
        box.appendChild(field('Position', tri(I('x', 'num'), I('y', 'num'), I('z', 'num')), 'x', objs));
        box.appendChild(field('Size', tri(I('w', 'num'), I('h', 'num'), I('d', 'num')), 'w', objs));
        box.appendChild(field('Turn °', tri(I('rx', 'num', { step: 5 }), I('ry', 'num', { step: 5 }), I('rz', 'num', { step: 5 })), 'ry', objs));
        box.appendChild(field('Scale', tri(I('sx', 'num', { step: 0.1 }), I('sy', 'num', { step: 0.1 }), I('sz', 'num', { step: 0.1 })), 'sx', objs));
      } else {
        box.appendChild(field('Position', two(I('x', 'num'), I('y', 'num')), 'x', objs));
        box.appendChild(field('Size', two(I('w', 'num'), I('h', 'num')), 'w', objs));
        box.appendChild(field('Turn °', I('rot', 'num', { step: 5 }), 'rot', objs));
        box.appendChild(field('Scale', two(I('sx', 'num', { step: 0.1 }), I('sy', 'num', { step: 0.1 })), 'sx', objs));
      }
    }
    if (section(box, 'Look', 'look')) {
      if (!has('sprite', 'image3d')) box.appendChild(field('Colour', I('color', 'color'), 'color', objs));
      if (has('sprite', 'image3d')) box.appendChild(field('Picture', I('image', 'image'), 'image', objs));
      if (has('text', 'button', 'text3d')) box.appendChild(field('Text', I('text', 'area'), 'text', objs));
      if (has('text', 'button')) box.appendChild(field('Font size', I('font', 'num', { min: 1 }), 'font', objs));
      if (has('text')) {
        box.appendChild(field('Align', I('align', 'select', { options: ['center', 'left', 'right'] })));
        box.appendChild(field('Bold', I('bold', 'check')));
        box.appendChild(field('Outline', two(I('stroke', 'num'), I('strokeColor', 'color'))));
      }
      if (has('button')) box.appendChild(field('Text colour', I('textColor', 'color')));
      if (has('rect', 'button')) box.appendChild(field('Corners', I('radius', 'num')));
      if (has('polygon', 'star')) box.appendChild(field('Points', I('sides', 'num', { min: 3 })));
      if (has('rect', 'ellipse', 'polygon', 'star')) {
        box.appendChild(field('Gradient', two(I('gradient', 'check'), I('color2', 'color'))));
        box.appendChild(field('Border', two(I('stroke', 'num'), I('strokeColor', 'color'))));
      }
      box.appendChild(field('Opacity', I('opacity', 'range'), 'opacity', objs));
      box.appendChild(field('Visible', I('visible', 'check', { invert: true }), 'visible', objs));
      if (!three) {
        box.appendChild(field('Glow', I('glow', 'num')));
        box.appendChild(field('Blend', I('blend', 'select', { options: [['normal', 'normal'], ['add', 'add (light)'], ['multiply', 'multiply'], ['screen', 'screen']] })));
      } else if (!has('light', 'text3d', 'image3d')) {
        box.appendChild(field('Metal', I('metal', 'range', { def: 0.1 })));
        box.appendChild(field('Rough', I('rough', 'range', { def: 0.6 })));
        box.appendChild(field('Glow', I('emissive', 'color'), 'emissive', objs));
        box.appendChild(field('Wireframe', I('wire', 'check')));
        box.appendChild(field('Low-poly', I('flat', 'check')));
        box.appendChild(field('Shadow', I('shadow', 'check', { invert: true })));
      }
      if (has('light')) { box.appendChild(field('Brightness', I('power', 'num', { step: 0.5 }))); box.appendChild(field('Reach', I('range', 'num'))); }
      if (has('particles')) {
        box.appendChild(field('End colour', I('color2', 'color')));
        box.appendChild(field('Per second', I('rate', 'num'))); box.appendChild(field('Life (s)', I('life', 'num', { step: 0.1, min: 0.05 })));
        box.appendChild(field('Speed', I('pspeed', 'num'))); box.appendChild(field('Spread °', I('spread', 'num')));
        box.appendChild(field('Dot size', I('psize', 'num', { min: 0.5 }))); box.appendChild(field('Gravity', I('pgravity', 'num')));
        box.appendChild(field('Emitting', I('emit', 'check', { invert: true })));
      }
      if (!three && ST.scene().layers.length > 1) box.appendChild(field('Layer', I('layer', 'select', { options: ST.scene().layers.map(function (L) { return [L.id, L.name]; }) })));
    }
    if (section(box, 'Behaviour', 'beh')) {
      var bodies = three ? [['none', 'none'], ['solid', 'solid (others stop at it)'], ['dynamic', 'falls and bounces'], ['platformer', 'player: walk and jump'], ['topdown', 'player: move around'], ['bullet', 'flies forward']]
        : [['none', 'none'], ['solid', 'solid (a wall, a floor)'], ['dynamic', 'falls and bounces'], ['platformer', 'player: run and jump'], ['topdown', 'player: move in 8 ways'], ['bullet', 'flies forward']];
      box.appendChild(field('Behaviour', I('body', 'select', { options: bodies })));
      if (has('platformer', 'topdown', 'bullet') || objs.some(function (x) { return x.body && x.body !== 'none' && x.body !== 'solid'; })) {
        box.appendChild(field('Speed', I('speed', 'num', { placeholder: three ? '5' : '260' })));
        if (objs.some(function (x) { return x.body === 'platformer'; })) box.appendChild(field('Jump', I('jump', 'num', { placeholder: three ? '8' : '640' })));
        if (objs.some(function (x) { return x.body === 'dynamic'; })) box.appendChild(field('Bounce', I('bounce', 'range', { def: 0 })));
      }
      if (!three) {
        box.appendChild(field('Draggable', I('drag', 'check')));
        box.appendChild(field('Wrap edges', I('wrap', 'check')));
        box.appendChild(field('Stay on screen', I('stayIn', 'check')));
        if (objs.some(function (x) { return x.body === 'topdown'; })) box.appendChild(field('Face moving', I('turnToMove', 'check')));
      }
      box.appendChild(field('Tags', I('tags', 'text', { placeholder: 'enemy coin …' })));
      box.appendChild(field('Folder', I('folder', 'text', { placeholder: 'none', parts: ['outliner', 'inspector'] })));
    }
    if (objs.length === 1 && section(box, 'Variables', 'vars')) ST.varEditor(box, o.vars, 'Its own numbers and words, like hp or name.');
    if (section(box, 'Arrange', 'arr')) {
      box.appendChild(el('div', { class: 'actions' },
        el('button', { text: '⧉ Duplicate', onclick: ST.duplicate }), el('button', { text: '⬆ Front', onclick: function () { ST.order('front'); } }),
        el('button', { text: '⬇ Back', onclick: function () { ST.order('back'); } }),
        el('button', { text: '🧱 Events', onclick: function () { ST.showDock('events'); } }),
        el('button', { text: '🎞 Animate', onclick: function () { ST.showDock('anim'); if (ST.animator) ST.animator.addSelected(); } }),
        el('button', { class: 'danger', text: '🗑 Delete', onclick: function () { ST.remove(); } })));
      if (objs.length > 1) box.appendChild(el('div', { class: 'actions' }, el('span', { class: 'muted', text: 'Line up:' }),
        el('button', { text: '⇤', title: 'Left', onclick: function () { ST.align('left'); } }), el('button', { text: '↔', title: 'Centre', onclick: function () { ST.align('cx'); } }),
        el('button', { text: '⇥', title: 'Right', onclick: function () { ST.align('right'); } }), el('button', { text: '⤒', title: 'Top', onclick: function () { ST.align('top'); } }),
        el('button', { text: '↕', title: 'Middle', onclick: function () { ST.align('cy'); } }), el('button', { text: '⤓', title: 'Bottom', onclick: function () { ST.align('bottom'); } }),
        el('button', { text: '⋯↔', title: 'Space out across', onclick: function () { ST.align('distx'); } }), el('button', { text: '⋮↕', title: 'Space out down', onclick: function () { ST.align('disty'); } })));
    }
    box.scrollTop = keep;
  };
  ST.varEditor = function (box, vars, hint) {
    Object.keys(vars).forEach(function (k) {
      var v = el('input', { value: vars[k] });
      v.addEventListener('change', function () { ST.change(function () { var n = Number(v.value); vars[k] = v.value.trim() !== '' && isFinite(n) ? n : v.value; }, ['inspector']); });
      box.appendChild(el('div', { class: 'field' }, el('label', { text: k }), el('div', { class: 'row' }, v,
        el('button', { class: 'ghost icon', text: '✕', onclick: function () { ST.change(function () { delete vars[k]; }, ['inspector']); } }))));
    });
    box.appendChild(el('div', { class: 'row' }, el('button', { text: '＋ Variable', onclick: function () {
      ST.ask('New variable', '', function (n) { n = String(n || '').trim().replace(/[^A-Za-z0-9_]/g, ''); if (!n || /^\d/.test(n) || n === '__proto__') return ST.toast('A name is letters, digits and _ (not starting with a digit).'); if (Object.prototype.hasOwnProperty.call(vars, n)) return ST.toast('There is already a variable called ' + n + '.'); ST.change(function () { vars[n] = 0; }, ['inspector']); }, hint);
    } })));
  };
  ST.sceneInspector = function (box) {
    var sc = ST.scene(), g = ST.game, three = ST.is3D();
    var S1 = function (obj, key, kind, opts) {
      var cur = obj[key], i;
      opts = opts || {};
      if (kind === 'color') i = el('input', { type: 'color', value: /^#[0-9a-f]{6}$/i.test(cur) ? cur : (opts.def || '#000000') });
      else if (kind === 'check') { i = el('input', { type: 'checkbox' }); i.checked = opts.invert ? cur !== false : !!cur; }
      else if (kind === 'select') { i = el('select', {}); opts.options.forEach(function (o) { i.appendChild(el('option', { value: Array.isArray(o) ? o[0] : o, text: Array.isArray(o) ? o[1] : o })); }); i.value = cur == null || cur === '' ? (opts.def || '') : cur; if (i.selectedIndex < 0) i.selectedIndex = 0; }
      else i = el('input', { type: kind === 'num' ? 'number' : 'text', value: cur == null ? (opts.def == null ? '' : opts.def) : cur, step: opts.step || 'any' });
      i.addEventListener('change', function () {
        var v = kind === 'check' ? i.checked : kind === 'num' ? ST.num(i.value, opts.def) : i.value;
        if (opts.required && !String(v).trim()) return ST.drawInspector();
        ST.change(function () { obj[key] = v; if (opts.after) opts.after(v); }, ['inspector', 'view', 'top']);
        if (opts.rebuild) ST.redraw(true);
      });
      i.addEventListener('keydown', function (e) { e.stopPropagation(); });
      return i;
    };
    box.appendChild(el('div', { class: 'note', text: 'Nothing selected - these are the scene\'s and the game\'s settings. Tap something to change it.' }));
    if (section(box, 'Scene: ' + sc.name, 'scene')) {
      box.appendChild(field('Name', S1(sc, 'name', 'text', { required: true, after: function () { ST.drawTop(); } })));
      if (three) {
        box.appendChild(field('Sky', S1(sc, 'sky', 'color', { def: '#87b5e8', rebuild: true })));
        box.appendChild(field('Floor', S1(sc, 'floor', 'check', { invert: true, rebuild: true })));
        box.appendChild(field('Floor colour', S1(sc, 'floorColor', 'color', { def: '#6aa84f', rebuild: true })));
        box.appendChild(field('Fog', S1(sc, 'fog', 'num', { def: 0, step: 0.1, rebuild: true })));
        box.appendChild(field('Daylight', S1(sc, 'ambient', 'num', { def: 0.8, step: 0.1, rebuild: true })));
        box.appendChild(field('Sun', S1(sc, 'sun', 'num', { def: 1.6, step: 0.1, rebuild: true })));
        box.appendChild(field('Field of view', S1(sc, 'fov', 'num', { def: 60 })));
        box.appendChild(field('Gravity', S1(sc, 'gravity', 'num', { def: 20 })));
      } else {
        box.appendChild(field('Background', S1(sc, 'bg', 'color', { def: '#1d2333' })));
        box.appendChild(field('Gravity', S1(sc, 'gravity', 'num', { def: 1400 })));
        box.appendChild(field('Grid', S1(sc, 'grid', 'num', { def: 32 })));
      }
      sc.camera = sc.camera || {};
      var names = [['', '(nothing)']].concat(sc.objects.filter(function (o) { return !three || S.is3D(o); }).map(function (o) { return [o.id, o.name]; }));
      box.appendChild(field('Camera follows', S1(sc.camera, 'follow', 'select', { options: names })));
      if (three) {
        box.appendChild(field('Camera', S1(sc.camera, 'mode', 'select', { options: ['third person', 'first person', 'top down', 'fixed'], def: 'third person' })));
        box.appendChild(field('Distance', S1(sc.camera, 'dist', 'num', { def: 7 })));
        box.appendChild(el('div', { class: 'actions' }, el('button', { text: '📷 Game camera = this view', onclick: function () { if (ST.view.saveCamera) ST.view.saveCamera(); } })));
      }
    }
    if (section(box, 'Scene variables', 'svars')) ST.varEditor(box, sc.vars, 'Numbers this scene starts with (lives, level…).');
    if (section(box, 'Game', 'game')) {
      var size = el('select', {});
      [['960x540', 'Wide 960×540'], ['1280x720', 'HD 1280×720'], ['540x960', 'Phone upright 540×960'], ['720x720', 'Square 720×720'], ['480x270', 'Pixel art 480×270'], ['320x180', 'Tiny pixel 320×180'], ['custom', 'Other size…']]
        .forEach(function (s) { size.appendChild(el('option', { value: s[0], text: s[1] })); });
      size.value = g.width + 'x' + g.height; if (size.selectedIndex < 0) size.value = 'custom';
      size.addEventListener('change', function () {
        var apply = function (v) { var m = /^\s*(\d+)\s*[x×]\s*(\d+)\s*$/i.exec(v); if (!m) return ST.toast('Write it like 800x600'); ST.change(function () { g.width = Math.max(64, Math.min(4096, +m[1])); g.height = Math.max(64, Math.min(4096, +m[2])); }); if (ST.view.fit) ST.view.fit(); };
        if (size.value === 'custom') ST.ask('Game size', g.width + 'x' + g.height, apply); else apply(size.value);
      });
      box.appendChild(field('Screen', size));
      box.appendChild(field('Start scene', S1(g.settings, 'startScene', 'select', { options: g.scenes.map(function (s) { return [s.id, s.name]; }), def: g.scenes[0].id })));
      box.appendChild(field('Touch buttons', S1(g.settings, 'touchControls', 'select', { options: [['auto', 'on phones, if it uses keys'], ['on', 'always'], ['off', 'never']], def: 'auto' })));
      if (!three) box.appendChild(field('Pixel art', S1(g.settings, 'pixelArt', 'check')));
      if (three) box.appendChild(field('Shadows', S1(g.settings, 'shadows', 'check', { invert: true })));
      box.appendChild(field('Show FPS', S1(g.settings, 'showFps', 'check')));
      box.appendChild(el('p', { class: 'note', text: 'Size: about ' + ST.sizeKB() + ' KB · ' + g.scenes.length + (g.scenes.length === 1 ? ' scene · ' : ' scenes · ') + g.assets.length + (g.assets.length === 1 ? ' file · ' : ' files · ') + (g.clips || []).length + ((g.clips || []).length === 1 ? ' animation' : ' animations') }));
    }
    if (section(box, 'Game variables', 'gvars')) ST.varEditor(box, g.globals, 'Numbers every scene shares, like score.');
  };

  // ================================================================ painter
  /* A small pixel painter: draw a sprite right here, or touch up a picture. */
  ST.paint = function (asset, done) {
    var N = 32, size = 32;
    var c = el('canvas', { width: N, height: N }), ctx = c.getContext('2d');
    var color = '#5fd38d', tool = 'pen', past = [];
    if (asset) {
      var img = new Image();
      img.onload = function () {
        // the closest size the painter offers; the picture keeps its shape (no stretching) and sits in the middle
        N = [16, 32, 64, 128].filter(function (n) { return n >= Math.max(img.width, img.height); })[0] || 128;
        c.width = c.height = N; ctx.imageSmoothingEnabled = false;
        var k = Math.min(1, N / Math.max(img.width, img.height)), w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k));
        ctx.drawImage(img, Math.floor((N - w) / 2), Math.floor((N - h) / 2), w, h); sizeSel.value = String(N); past = [];
      };
      img.src = asset.data;
    }
    var sw = el('div', { class: 'swatches' });
    ['#000000', '#ffffff', '#5fd38d', '#4c97ff', '#ff5577', '#ffd166', '#9966ff', '#ff8c1a', '#2eb8a6', '#8b5a2b', '#7f8c8d', '#e8c15a'].forEach(function (col) {
      sw.appendChild(el('i', { style: 'background:' + col, class: col === color ? 'on' : '', onclick: function (e) { color = col; pick.value = col; Array.prototype.forEach.call(sw.children, function (x) { x.classList.remove('on'); }); e.target.classList.add('on'); } }));
    });
    var pick = el('input', { type: 'color', value: color, onchange: function () { color = pick.value; } });
    var tools = el('div', { class: 'chips' });
    [['pen', '✏ Pen'], ['erase', '🧽 Eraser'], ['fill', '🪣 Fill'], ['pick', '💧 Pick']].forEach(function (t) {
      tools.appendChild(el('span', { class: 'chip' + (t[0] === tool ? ' on' : ''), text: t[1], onclick: function (e) { tool = t[0]; Array.prototype.forEach.call(tools.children, function (x) { x.classList.remove('on'); }); e.target.classList.add('on'); } }));
    });
    var sizeSel = el('select', { onchange: function () { var copyC = document.createElement('canvas'); copyC.width = N; copyC.height = N; copyC.getContext('2d').drawImage(c, 0, 0); N = +sizeSel.value; c.width = c.height = N; ctx.imageSmoothingEnabled = false; ctx.drawImage(copyC, 0, 0, N, N); past = []; } });
    [16, 32, 64, 128].forEach(function (n) { sizeSel.appendChild(el('option', { value: n, text: n + '×' + n })); }); sizeSel.value = String(size);
    var name = el('input', { value: asset ? asset.name : 'drawing', style: 'width:100%' });
    function at(e) { var r = c.getBoundingClientRect(); return { x: Math.floor((e.clientX - r.left) / r.width * N), y: Math.floor((e.clientY - r.top) / r.height * N) }; }
    function dot(p) { if (tool === 'erase') ctx.clearRect(p.x, p.y, 1, 1); else { ctx.fillStyle = color; ctx.fillRect(p.x, p.y, 1, 1); } }
    function fill(p) {
      var d = ctx.getImageData(0, 0, N, N), px = d.data, i0 = (p.y * N + p.x) * 4, from = [px[i0], px[i0 + 1], px[i0 + 2], px[i0 + 3]], to = S.hex(color).concat([255]);
      if (from.join() === to.join()) return;
      var stack = [[p.x, p.y]];
      while (stack.length) {
        var q = stack.pop(), x = q[0], y = q[1]; if (x < 0 || y < 0 || x >= N || y >= N) continue;
        var i = (y * N + x) * 4; if (px[i] !== from[0] || px[i + 1] !== from[1] || px[i + 2] !== from[2] || px[i + 3] !== from[3]) continue;
        px[i] = to[0]; px[i + 1] = to[1]; px[i + 2] = to[2]; px[i + 3] = 255; stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
      }
      ctx.putImageData(d, 0, 0);
    }
    var drawing = false, last = null;
    // a quick stroke skips pixels: join the dots with a line
    function stroke(a, b) {
      var dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y), sx = a.x < b.x ? 1 : -1, sy = a.y < b.y ? 1 : -1, err = dx - dy, x = a.x, y = a.y;
      for (var n = 0; n < 400; n++) { dot({ x: x, y: y }); if (x === b.x && y === b.y) break; var e2 = 2 * err; if (e2 > -dy) { err -= dy; x += sx; } if (e2 < dx) { err += dx; y += sy; } }
    }
    function inside(p) { return p.x >= 0 && p.y >= 0 && p.x < N && p.y < N; }
    c.addEventListener('pointerdown', function (e) {
      var p = at(e); if (!inside(p)) return;
      if (tool !== 'pick') { past.push(ctx.getImageData(0, 0, N, N)); if (past.length > 40) past.shift(); }
      if (tool === 'fill') return fill(p);
      if (tool === 'pick') { var d = ctx.getImageData(p.x, p.y, 1, 1).data; color = '#' + [d[0], d[1], d[2]].map(function (v) { return (v < 16 ? '0' : '') + v.toString(16); }).join(''); pick.value = color; return; }
      drawing = true; last = p; dot(p); try { c.setPointerCapture(e.pointerId); } catch (x) {}
    });
    c.addEventListener('pointermove', function (e) { if (drawing) { var p = at(e); stroke(last, p); last = p; } });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(function (t) { c.addEventListener(t, function () { drawing = false; }); });
    var body = el('div', { class: 'paint' }, c, el('div', {}, tools, el('div', { style: 'height:8px' }), sw, el('div', { class: 'row', style: 'margin-top:8px' }, pick, sizeSel),
      el('div', { class: 'row', style: 'margin-top:8px' }, el('button', { text: '↶ Undo', onclick: function () { if (past.length) ctx.putImageData(past.pop(), 0, 0); } }),
        el('button', { text: 'Clear', onclick: function () { past.push(ctx.getImageData(0, 0, N, N)); ctx.clearRect(0, 0, N, N); } }),
        el('button', { text: '⇋ Mirror', onclick: function () { past.push(ctx.getImageData(0, 0, N, N)); var t = document.createElement('canvas'); t.width = t.height = N; t.getContext('2d').drawImage(c, 0, 0); ctx.clearRect(0, 0, N, N); ctx.save(); ctx.scale(-1, 1); ctx.drawImage(t, -N, 0); ctx.restore(); } })),
      el('div', { class: 'field', style: 'margin-top:10px' }, el('label', { text: 'Name' }), name)));
    ctx.imageSmoothingEnabled = false;
    ST.sheet(asset ? 'Edit ' + asset.name : 'Draw a picture', body, [{ text: 'Cancel' }, { text: asset ? 'Save picture' : 'Add picture', cls: 'primary', run: function () {
      var data = c.toDataURL('image/png');
      if (asset) { ST.change(function () { asset.data = data; asset.name = name.value.trim() || asset.name; }); ST.redraw(true); return; }
      var a = { id: ST.uid('a'), name: name.value.trim() || 'drawing', type: 'image', data: data };
      ST.change(function () { ST.game.assets.push(a); });
      ST.redraw(true);
      if (done) done(a); else ST.add(ST.is3D() ? 'image3d' : 'sprite', { image: a.id, name: ST.uniqueName(a.name), w: ST.is3D() ? 2 : 96, h: ST.is3D() ? 2 : 96 });
    } }], { wide: true, sticky: true });
  };

  // ================================================================ panels (phones) and the dock
  ST.showPanel = function (id, dock) {
    // On a phone the Animator shares the screen with the scene, so things can be picked and moved.
    var withScene = id === 'pDock' && (dock || ST.dockTab) === 'anim';
    ['pLeft', 'pCenter', 'pRight', 'pDock'].forEach(function (p) { $(p).classList.toggle('show', p === id || (withScene && p === 'pCenter')); });
    document.getElementById('work').classList.toggle('split', withScene);
    if (withScene) setTimeout(function () { ST.redraw(); }, 30);
    Array.prototype.forEach.call($('mtabs').children, function (b) { b.classList.toggle('on', b.dataset.p === id && (!dock || b.dataset.d === dock)); });
    if (id === 'pCenter') setTimeout(function () { ST.redraw(); }, 30);
    if (id === 'pLeft' && ST.stale.left) { ST.stale.left = 0; ST.drawLeft(); }
    if (id === 'pRight' && ST.stale.right) { ST.stale.right = 0; ST.drawInspector(); }
  };
  ST.showDock = function (tab) {
    ST.dockTab = tab;
    Array.prototype.forEach.call($('dockTabs').querySelectorAll('button[data-t]'), function (b) { b.classList.toggle('on', b.dataset.t === tab); });
    var body = $('dockBody'); body.innerHTML = ''; $('dockTools').innerHTML = '';
    if (tab === 'events' && ST.events) ST.events.mount(body);
    else if (tab === 'anim' && ST.animator) ST.animator.mount(body);
    else ST.mountConsole(body);
    if (innerWidth < 900) ST.showPanel('pDock', tab);
  };
  var consoleLines = [];
  var consoleBox = null;
  ST.consoleLine = function (text, kind) {
    consoleLines.push({ text: text, kind: kind }); if (consoleLines.length > 500) consoleLines.shift();
    // add the one line (rebuilding the tab for each of a game's log lines is slow, and on a phone it also threw the screen to the dock)
    if (ST.dockTab === 'console' && consoleBox && consoleBox.isConnected) {
      if (consoleBox.firstChild && consoleBox.firstChild.className === 'info' && consoleLines.length === 1) consoleBox.innerHTML = '';
      consoleBox.appendChild(el('div', { class: kind || '', text: text }));
      while (consoleBox.childNodes.length > 500) consoleBox.removeChild(consoleBox.firstChild);
      consoleBox.scrollTop = 1e9;
    }
  };
  ST.consoleClear = function () {
    consoleLines = [];
    if (ST.dockTab === 'console' && consoleBox && consoleBox.isConnected) { consoleBox.innerHTML = ''; consoleBox.appendChild(el('div', { class: 'info', text: 'What your game logs, and any problems, show here when you press Play.' })); }
  };
  ST.mountConsole = function (body) {
    var box = el('div', { class: 'scroll console' }); consoleBox = box;
    if (!consoleLines.length) box.appendChild(el('div', { class: 'info', text: 'What your game logs, and any problems, show here when you press Play.' }));
    consoleLines.forEach(function (l) { box.appendChild(el('div', { class: l.kind || '', text: l.text })); });
    body.appendChild(box); box.scrollTop = 1e9;
    $('dockTools').appendChild(el('button', { class: 'ghost', text: 'Clear', onclick: function () { consoleLines = []; ST.showDock('console'); } }));
  };
}());
