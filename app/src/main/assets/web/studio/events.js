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
  function argInput(holder, key, kind, value, put, nm) {
    var input, started = false, last = value == null ? '' : String(value);
    var live = function (v) {
      v = String(v);
      if (!started) { if (v === last) return; started = true; ST.remember(); }
      last = v; put(key, v); ST.touched([]);
    };
    var onPick = function () { live(input.value); started = false; };
    kind = kind || 'num';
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
      holder.appendChild(argInput(holder, m[1], arg[0], a[m[1]] == null ? arg[1] : a[m[1]], put, nm));
    });
  }

  // ---------------------------------------------------------------- drawing
  E.mount = function (body) {
    var wrap = el('div', { class: 'ev' }), pal = el('div', { class: 'palette' }), scripts = el('div', { class: 'scripts', id: 'evScripts' });
    wrap.appendChild(pal); wrap.appendChild(scripts); body.appendChild(wrap);
    E.pal = pal; E.box = scripts;
    var tools = document.getElementById('dockTools');
    tools.appendChild(el('button', { class: 'ghost', text: 'ƒx', title: 'Put a function, value, variable or object name into the input you were typing in', onclick: function (e) { E.helper(e.currentTarget); } }));
    tools.appendChild(el('button', { text: '⚡ Quick', title: 'Ready-made behaviours', onclick: function (e) { E.quickMenu(e.currentTarget); } }));
    tools.appendChild(el('button', { class: 'primary', text: '＋ When…', onclick: function (e) { E.addScriptMenu(e.currentTarget); } }));
    E.drawPalette(); E.draw();
  };
  E.drawPalette = function () {
    var pal = E.pal; if (!pal) return;
    pal.innerHTML = '';
    var search = el('input', { placeholder: 'Find a block…', value: E.search, style: 'margin:6px 6px 0', oninput: function () { E.search = search.value; drawList(); } });
    search.addEventListener('keydown', function (e) { e.stopPropagation(); });
    pal.appendChild(search);
    var cats = el('div', { class: 'cats' });
    S.CATS.filter(function (c) { return c.id !== 'events' && (c.id !== 'd3' || ST.is3D()); }).forEach(function (c) {
      cats.appendChild(el('span', { class: 'chip' + (E.cat === c.id ? ' on' : ''), style: '--c:' + c.color, text: c.name, onclick: function () { E.cat = c.id; E.search = ''; E.drawPalette(); } }));
    });
    pal.appendChild(cats);
    var list = el('div', { class: 'scroll' }); pal.appendChild(list);
    function drawList() {
      list.innerHTML = '';
      var q = E.search.toLowerCase();
      opsFor().filter(function (k) { var o = S.OPS[k]; return q ? o.label.toLowerCase().indexOf(q) >= 0 || k.indexOf(q) >= 0 : o.cat === E.cat; }).forEach(function (k) {
        var o = S.OPS[k], text = o.label.replace(/\{(\w+)\}/g, function (m, n) { var d = o.args[n] && o.args[n][1]; return '[' + (d === '' || d == null ? n : d) + ']'; });
        var item = el('div', { class: 'pblock', style: '--c:' + catColor[o.cat], text: text + (o.wrap ? ' …' : ''), title: 'Drag it into a script, or tap to add it' });
        E.dragSource(item, function () { return freshBlock(k); }, true);
        list.appendChild(item);
      });
      if (!list.children.length) list.appendChild(el('p', { class: 'note pad', text: 'No block matches.' }));
    }
    drawList();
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
    ST.menuAt(button, Object.keys(S.EVENTS).filter(function (k) { return own.obj || ['click', 'touch', 'clone'].indexOf(k) < 0; }).map(function (k) {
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
    var sceneOK = ['click', 'touch', 'clone'].indexOf(s.on.type) < 0;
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
    var items = [{ head: 'Functions' }];
    Object.keys(S.FUNCS).forEach(function (f) { items.push({ text: S.FUNCS[f], run: function () { put(f + '()'); } }); });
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
