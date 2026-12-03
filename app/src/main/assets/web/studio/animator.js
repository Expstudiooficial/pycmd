/* Creator Studio - the Animator. A clip holds tracks for as many objects as you
   like (one track per property), so a whole scene moves together. Record mode
   turns every change - dragging in the scene, typing in Properties - into a
   key at the playhead. Keys have easing; clips loop, play by themselves when a
   scene starts, or are played from Events. */
(function () {
  'use strict';
  var S = window.PyStudio, ST = window.ST, el = ST.el;
  var ROW = 26, RULER = 24;
  var A = { t: 0, playing: false, rec: false, zoom: 140, x0: 0, y0: 0, fps: 30, snap: true, sel: [], open: {}, onion: false, shown: false, keyClip: null, loop: 0, ro: null };
  var anim = ST.animator = {};

  function clips() { return (ST.game.clips || (ST.game.clips = [])); }
  function sceneClips() { return clips().filter(function (c) { return !c.scene || c.scene === ST.sceneId; }); }
  function clip() {
    if (ST.clip && clips().indexOf(ST.clip) >= 0 && (!ST.clip.scene || ST.clip.scene === ST.sceneId)) return ST.clip;
    ST.clip = sceneClips()[0] || null; return ST.clip;
  }
  function len() { var c = clip(); return c ? Math.max(0.1, +c.len || 2) : 2; }
  function snapT(t) { return A.snap ? Math.round(t * A.fps) / A.fps : Math.round(t * 1000) / 1000; }
  function hue(id) { var h = 0; for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360; return 'hsl(' + h + ',70%,60%)'; }
  function props2D() { return ['x', 'y', 'rot', 'sx', 'sy', 'opacity']; }
  function props3D() { return ['x', 'y', 'z', 'rx', 'ry', 'rz', 'sx', 'sy', 'sz']; }

  anim.recording = function () { return A.rec && A.shown; };
  anim.time = function () { return A.t; };
  anim.hasTrack = function (o, prop) { var c = clip(); return !!c && c.tracks.some(function (t) { return t.obj === o.id && t.prop === prop && t.keys.length; }); };
  anim.newClip = function (name) {
    var c = { id: ST.uid('c'), name: name || 'Animation ' + (clips().length + 1), len: 2, loop: true, auto: false, speed: 1, scene: ST.sceneId, tracks: [] };
    clips().push(c); ST.clip = c; return c;
  };
  /* A key for one property of one object, at the playhead (called inside ST.change). */
  anim.keyAt = function (o, prop, value) {
    var c = clip() || anim.newClip();
    var tr = c.tracks.filter(function (t) { return t.obj === o.id && t.prop === prop; })[0];
    if (!tr) { tr = { id: ST.uid('t'), obj: o.id, prop: prop, keys: [] }; c.tracks.push(tr); }
    var t = A.t, have = tr.keys.some(function (x) { return Math.abs(x.t - t) < 0.0005; });
    if (!have) t = snapT(t); // a key that is not on a frame (snap was off) is still found and updated
    if (!tr.keys.length && t > 0.0001) tr.keys.push({ t: 0, v: o[prop] == null ? (prop === 'opacity' || prop[0] === 's' ? 1 : 0) : o[prop], e: ST.settings.ease || 'inout' });
    var k = tr.keys.filter(function (x) { return Math.abs(x.t - t) < 0.0005; })[0];
    if (k) k.v = value; else tr.keys.push({ t: t, v: value, e: ST.settings.ease || 'inout' });
    S.sortKeys(tr);
    if (t > c.len) c.len = Math.ceil(t * 2) / 2;
    A.open[o.id] = true;
  };
  anim.keySelected = function () {
    var list = ST.selected(); if (!list.length) return ST.toast('Select the objects to key first - as many as you like.');
    ST.change(function () {
      list.forEach(function (o) {
        var cur = Object.assign({}, o, ST.pose && ST.pose[o.id]);
        (S.is3D(o) ? props3D() : props2D()).forEach(function (p) { anim.keyAt(o, p, cur[p] == null ? (p === 'opacity' || p[0] === 's' ? 1 : 0) : cur[p]); });
      });
    }, ['anim', 'inspector', 'view']);
    ST.toast('Keyed ' + list.length + (list.length > 1 ? ' objects' : ' object') + ' at ' + ST.round(A.t, 2) + ' s');
  };
  anim.addSelected = function () {
    var list = ST.selected(); if (!list.length) return;
    ST.change(function () {
      var c = clip() || anim.newClip();
      list.forEach(function (o) { if (!c.tracks.some(function (t) { return t.obj === o.id; })) c.tracks.push({ id: ST.uid('t'), obj: o.id, prop: S.is3D(o) ? 'y' : 'x', keys: [] }); A.open[o.id] = true; });
    }, ['anim']);
  };
  anim.onionPoses = function () {
    var c = clip(); if (!A.onion || !A.shown || !c) return [];
    var times = {}; c.tracks.forEach(function (tr) { if (!tr.mute) tr.keys.forEach(function (k) { times[k.t] = 1; }); });
    var ts = Object.keys(times).map(Number).sort(function (a, b) { return a - b; });
    var prev = ts.filter(function (t) { return t < A.t - 0.001; }).pop(), next = ts.filter(function (t) { return t > A.t + 0.001; })[0];
    var out = []; if (prev != null) out.push(S.pose(c, prev)); if (next != null) out.push(S.pose(c, next));
    return out;
  };
  /* Keys picked before an undo, a reload or a scene change belong to the old game object: forget them. */
  function sane() {
    var c = clip();
    A.sel = A.sel.filter(function (s) { return c && c.tracks.indexOf(s.tr) >= 0 && s.tr.keys.indexOf(s.k) >= 0; });
    return A.sel;
  }
  /* The pose is always what the clip says at the playhead; returns whether it changed. */
  function refreshPose() {
    var c = clip(), np = A.shown && c ? S.pose(c, A.t) : null, was = ST.pose;
    ST.pose = np;
    return JSON.stringify(np) !== JSON.stringify(was);
  }
  function apply(full) {
    refreshPose();
    ST.redraw();
    if (full) ST.drawInspector();
    drawLanes(); timeText(); rowValues();
  }
  anim.apply = apply;
  anim.leave = function () { A.shown = false; A.playing = false; A.loop++; if (A.ro) { A.ro.disconnect(); A.ro = null; } ST.pose = null; ST.redraw(); };

  // ---------------------------------------------------------------- the panel
  var parts = {};
  anim.mount = function (body) {
    A.shown = true;
    if (A.ro) { A.ro.disconnect(); A.ro = null; }
    var c = clip();
    var bar = el('div', { class: 'abar' }), tl = el('div', { class: 'tl' }), keys = el('div', { class: 'keybar' });
    var box = el('div', { class: 'anim' }, bar, tl, keys);
    body.appendChild(box);
    parts = { bar: bar, tl: tl, keys: keys };
    var tracks = el('div', { class: 'tracks' }), lanes = el('div', { class: 'lanes' }), canvas = el('canvas', {});
    lanes.appendChild(canvas); tl.appendChild(tracks); tl.appendChild(lanes);
    parts.tracks = tracks; parts.lanes = lanes; parts.canvas = canvas;
    bindLanes();
    tracks.addEventListener('wheel', function (e) { e.preventDefault(); A.y0 += e.deltaY; clampY(); drawRows(); drawLanes(); }, { passive: false });
    bindTracksTouch(tracks);
    var tools = document.getElementById('dockTools');
    tools.appendChild(el('button', { class: 'ghost', text: '❔', title: 'How it works', onclick: help }));
    anim.draw();
    apply();
    void c;
  };
  anim.draw = function () {
    var moved = A.shown && refreshPose(); // undo, redo, a new scene or game: the pose must follow the data
    if (moved) ST.drawInspector();
    if (!parts.bar || !document.body.contains(parts.bar)) return;
    sane(); drawBar(); drawRows(); drawLanes(); drawKeys();
  };
  function help() {
    ST.sheet('The Animator', el('div', {},
      el('p', { html: '<b>Animate many things at once.</b> A clip has a track for every property it moves, for as many objects as you like.' }),
      el('p', { html: '<b>◆ Key</b> stores where the selected objects are now, at the playhead. Move the playhead, change things, press ◆ again.' }),
      el('p', { html: '<b>● Record</b>: while it is on, every change you make - dragging in the scene, typing in Properties - becomes a key. Turn it off to edit normally again.' }),
      el('p', { html: '<b>Keys</b>: tap to pick (Shift adds), drag to move in time, drag empty space to pick many. Right-click or long-press for easing, copy and delete. Double-click a lane to add a key there.' }),
      el('p', { html: '<b>Easing</b> decides how a move feels: inout is smooth, bounce bounces, elastic overshoots, step jumps (good for switching pictures - frame-by-frame animation).' }),
      el('p', { html: '<b>Play it in the game</b>: tick <i>Auto</i> to play when the scene starts, or use the block <i>play animation</i> in Events.' }),
      el('p', { html: '<b>Onion skin</b> shows the poses just before and after the playhead, faintly.' })), [{ text: 'Got it', cls: 'primary' }]);
  }
  function drawBar() {
    var bar = parts.bar, c = clip(); bar.innerHTML = '';
    var sel = el('select', { title: 'Animation clip' });
    sceneClips().forEach(function (x) { sel.appendChild(el('option', { value: x.id, text: '🎞 ' + x.name })); });
    sel.appendChild(el('option', { value: '+', text: '＋ New animation…' }));
    sel.value = c ? c.id : '+';
    sel.onchange = function () {
      if (sel.value === '+') { sel.value = c ? c.id : '+'; return ST.ask('New animation', 'Animation ' + (clips().length + 1), function (n) { ST.change(function () { anim.newClip(n); }, ['anim']); A.t = 0; apply(); }); }
      ST.clip = ST.clipById(sel.value); A.t = 0; A.sel = []; anim.draw(); apply(true);
    };
    bar.appendChild(sel);
    bar.appendChild(el('button', { class: 'icon ghost', text: '⋯', title: 'Clip options', onclick: function (e) { clipMenu(e.currentTarget); } }));
    if (!c) {
      bar.appendChild(el('button', { class: 'primary', text: '＋ New animation', onclick: function () { ST.change(function () { anim.newClip(); }, ['anim']); apply(); } }));
      return;
    }
    bar.appendChild(el('span', { class: 'sep', style: 'width:1px;height:20px;background:var(--s-line)' }));
    bar.appendChild(el('button', { class: 'icon', text: '⏮', title: 'To the start', onclick: function () { A.t = 0; apply(true); } }));
    bar.appendChild(el('button', { class: 'icon', text: '◀◆', title: 'Previous key (,)', onclick: function () { jump(-1); } }));
    bar.appendChild(el('button', { class: 'icon' + (A.playing ? ' on' : ''), text: A.playing ? '⏸' : '▶', title: 'Play the animation here (P)', onclick: toggle }));
    bar.appendChild(el('button', { class: 'icon', text: '◆▶', title: 'Next key (.)', onclick: function () { jump(1); } }));
    var time = el('span', { class: 'time', id: 'aTime' }); bar.appendChild(time);
    bar.appendChild(el('button', { class: 'rec' + (A.rec ? ' on' : ''), text: '● Rec', title: 'Record: changes become keys', onclick: function () { A.rec = !A.rec; ST.toast(A.rec ? 'Recording - every change is a key now' : 'Recording off'); drawBar(); ST.drawInspector(); } }));
    bar.appendChild(el('button', { class: 'primary', text: '◆ Key', title: 'Key the selected objects at the playhead (K)', onclick: anim.keySelected }));
    bar.appendChild(el('button', { text: '＋ Objects', title: 'Add the selected objects to this animation', onclick: anim.addSelected }));
    var L = el('input', { type: 'number', min: 0.1, step: 0.5, value: c.len, title: 'Length in seconds' });
    L.onchange = function () { ST.change(function () { c.len = Math.max(0.1, ST.num(L.value, 2)); }, ['anim']); };
    L.addEventListener('keydown', function (e) { e.stopPropagation(); });
    bar.appendChild(el('label', { class: 'row muted' }, 'Length', L));
    var loop = el('input', { type: 'checkbox' }); loop.checked = !!c.loop; loop.onchange = function () { ST.change(function () { c.loop = loop.checked; }, []); };
    bar.appendChild(el('label', { class: 'row', title: 'Start again at the end' }, loop, 'Loop'));
    var auto = el('input', { type: 'checkbox' }); auto.checked = !!c.auto; auto.onchange = function () { ST.change(function () { c.auto = auto.checked; }, []); };
    bar.appendChild(el('label', { class: 'row', title: 'Plays by itself when the scene starts' }, auto, 'Auto'));
    bar.appendChild(el('button', { class: 'icon' + (A.onion ? ' on' : ''), text: '🧅', title: 'Onion skin', onclick: function () { A.onion = !A.onion; drawBar(); ST.redraw(); } }));
    bar.appendChild(el('button', { class: 'icon' + (A.snap ? ' on' : ''), text: '🧲', title: 'Snap keys to frames (' + A.fps + ' a second)', onclick: function () { A.snap = !A.snap; drawBar(); } }));
    var fps = el('select', { title: 'Frames per second for snapping' });
    [12, 24, 30, 60].forEach(function (f) { fps.appendChild(el('option', { value: f, text: f + ' fps' })); }); fps.value = String(A.fps);
    fps.onchange = function () { A.fps = +fps.value; drawLanes(); };
    bar.appendChild(fps);
    bar.appendChild(el('button', { class: 'icon ghost', text: '−', title: 'Zoom out', onclick: function () { A.zoom = Math.max(20, A.zoom / 1.3); drawLanes(); } }));
    bar.appendChild(el('button', { class: 'icon ghost', text: '＋', title: 'Zoom in', onclick: function () { A.zoom = Math.min(1200, A.zoom * 1.3); drawLanes(); } }));
    timeText();
  }
  function timeText() { var t = document.getElementById('aTime'); if (t) t.textContent = ST.round(A.t, 2).toFixed(2) + ' / ' + len().toFixed(2) + 's'; }
  function clipMenu(button) {
    var c = clip();
    ST.menuAt(button, [
      { text: '＋ New animation', run: function () { ST.ask('New animation', 'Animation ' + (clips().length + 1), function (n) { ST.change(function () { anim.newClip(n); }, ['anim']); A.t = 0; apply(); }); } },
      { text: 'Rename', disabled: !c, run: function () { ST.ask('Rename', c.name, function (n) { if (n) ST.change(function () { c.name = n.trim(); }, ['anim']); }); } },
      { text: 'Duplicate', disabled: !c, run: function () { var d = ST.copy(c); d.id = ST.uid('c'); d.name = c.name + ' copy'; ST.change(function () { clips().push(d); ST.clip = d; }, ['anim']); } },
      { text: 'Speed… (' + (c ? c.speed || 1 : 1) + '×)', disabled: !c, run: function () { ST.ask('Speed', String(c.speed || 1), function (v) { ST.change(function () { c.speed = Math.max(0.05, ST.num(v, 1)); }, ['anim']); }, '1 is normal, 2 twice as fast, 0.5 half.'); } },
      { text: c && !c.scene ? 'Only in this scene' : 'In every scene', disabled: !c, run: function () { ST.change(function () { c.scene = c.scene ? '' : ST.sceneId; }, ['anim']); } },
      { text: 'Make it loop smoothly (end = start)', disabled: !c, run: function () { ST.change(function () { c.tracks.forEach(function (tr) { if (!tr.keys.length) return; tr.keys = tr.keys.filter(function (k) { return k.t < c.len - 0.0005; }); tr.keys.push({ t: c.len, v: tr.keys[0].v, e: tr.keys[0].e }); }); }, ['anim', 'view']); } },
      { text: 'Fit the length to the keys', disabled: !c, run: function () { var m = 0; c.tracks.forEach(function (tr) { tr.keys.forEach(function (k) { m = Math.max(m, k.t); }); }); if (m > 0) ST.change(function () { c.len = m; }, ['anim']); } },
      { text: 'Default easing for new keys: ' + (ST.settings.ease || 'inout'), run: function () { ST.menuAt(button, S.EASES.map(function (e) { return { text: e, run: function () { ST.settings.ease = e; ST.saveSettings(); } }; })); } },
      '-',
      { text: 'Delete the animation', danger: true, disabled: !c, run: function () { ST.confirm('Delete ' + c.name + '?', 'Its keys go with it. Blocks that play it will stop working.', function () { ST.change(function () { clips().splice(clips().indexOf(c), 1); ST.clip = null; }, ['anim', 'view']); apply(); }); } }
    ]);
  }

  // ---------------------------------------------------------------- rows (left)
  function rows() {
    var c = clip(), out = []; if (!c) return out;
    var byObj = {}, order = [];
    c.tracks.forEach(function (tr) { if (!byObj[tr.obj]) { byObj[tr.obj] = []; order.push(tr.obj); } byObj[tr.obj].push(tr); });
    var folders = {};
    order.forEach(function (id) { var o = ST.obj(id); var f = o ? o.folder || '' : '(gone)'; (folders[f] = folders[f] || []).push(id); });
    Object.keys(folders).sort(function (a, b) { return a === '' ? -1 : b === '' ? 1 : a.localeCompare(b); }).forEach(function (f) {
      if (f) out.push({ kind: 'folder', name: f, ids: folders[f] });
      if (f && A.open['f:' + f] === false) return;
      folders[f].forEach(function (id) {
        out.push({ kind: 'obj', id: id, o: ST.obj(id), tracks: byObj[id] });
        if (A.open[id] !== false) byObj[id].forEach(function (tr) { out.push({ kind: 'prop', id: id, tr: tr, o: ST.obj(id) }); });
      });
    });
    return out;
  }
  function maxY() {
    var H = parts.lanes ? parts.lanes.getBoundingClientRect().height : 0;
    return Math.max(0, rows().length * ROW - Math.max(ROW, H - RULER));
  }
  function clampY() { A.y0 = Math.max(0, Math.min(A.y0 || 0, maxY())); }
  var rowEls = [];
  function curValue(r) { return r.o ? (ST.pose && ST.pose[r.id] && r.tr.prop in ST.pose[r.id] ? ST.pose[r.id][r.tr.prop] : r.o[r.tr.prop]) : ''; }
  function valueText(r) { var cur = curValue(r); return r.tr.prop + (typeof cur === 'number' ? ' ' + ST.round(cur, 2) : cur != null && cur !== '' ? ' ' + String(cur).slice(0, 10) : ''); }
  /* the numbers in the left column follow the playhead without rebuilding the rows */
  function rowValues() { rowEls.forEach(function (x) { if (x.span.isConnected) x.span.textContent = valueText(x.r); }); }
  /* a finger drag on the track names scrolls them (a mouse wheel does it too) */
  function bindTracksTouch(box) {
    var d = null;
    box.style.touchAction = 'none';
    box.addEventListener('pointerdown', function (e) { if (e.pointerType === 'mouse') return; d = { id: e.pointerId, y: e.clientY, y0: A.y0, moved: false }; });
    box.addEventListener('pointermove', function (e) {
      if (!d || d.id !== e.pointerId) return;
      if (!d.moved && Math.abs(e.clientY - d.y) < 6) return;
      if (!d.moved) { d.moved = true; try { box.setPointerCapture(e.pointerId); } catch (x) {} }
      A.y0 = d.y0 - (e.clientY - d.y); clampY(); box.firstChild && (box.firstChild.style.top = (-A.y0) + 'px'); drawLanes();
    });
    var up = function (e) { if (d && d.id === e.pointerId) d = null; };
    box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up);
  }
  function drawRows() {
    var box = parts.tracks; if (!box) return;
    clampY(); rowEls = [];
    box.innerHTML = '';
    var inner = el('div', { class: 'inner', style: 'top:' + (-A.y0) + 'px' });
    inner.appendChild(el('div', { class: 'trow ruler-h muted', text: clip() ? 'Tracks' : '' }));
    var list = rows(), c = clip(), narrow = window.innerWidth < 600; // on a phone the name needs the room (◀ ▶ are in the top bar)
    if (c && !list.length) inner.appendChild(el('div', { class: 'note pad', text: 'Select objects in the scene, then ◆ Key - or turn on ● Rec and move them.' }));
    list.forEach(function (r) {
      if (r.kind === 'folder') {
        inner.appendChild(el('div', { class: 'trow obj', onclick: function () { A.open['f:' + r.name] = A.open['f:' + r.name] === false; drawRows(); drawLanes(); } },
          el('span', { text: A.open['f:' + r.name] === false ? '▸' : '▾' }), el('span', { class: 'nm', text: '📁 ' + r.name })));
        return;
      }
      if (r.kind === 'obj') {
        var muted = r.tracks.every(function (t) { return t.mute; });
        inner.appendChild(el('div', { class: 'trow obj' },
          el('button', { text: A.open[r.id] === false ? '▸' : '▾', onclick: function () { A.open[r.id] = A.open[r.id] === false; drawRows(); drawLanes(); } }),
          el('span', { class: 'dot', style: 'background:' + hue(r.id) }),
          el('span', { class: 'nm', text: r.o ? r.o.name : '(deleted)', title: 'Select it', onclick: function () { if (r.o) ST.select(r.id); } }),
          el('button', { text: '＋', title: 'Animate another property', onclick: function (e) { propMenu(e.currentTarget, r.o); } }),
          el('button', { class: muted ? 'on' : '', text: muted ? '🔇' : '🔈', title: 'Mute all its tracks', onclick: function () { ST.change(function () { r.tracks.forEach(function (t) { t.mute = !muted; }); }, ['anim', 'view']); apply(); } }),
          el('button', { text: '✕', title: 'Take it out of this animation', onclick: function () { ST.change(function () { clip().tracks = clip().tracks.filter(function (t) { return t.obj !== r.id; }); }, ['anim', 'view']); apply(); } })));
        return;
      }
      var tr = r.tr, nm = el('span', { class: 'nm', text: valueText(r) });
      rowEls.push({ span: nm, r: r });
      inner.appendChild(el('div', { class: 'trow prop' + (tr.mute ? ' muted' : '') },
        nm,
        narrow ? null : el('button', { text: '◀', title: 'Previous key', onclick: function () { jumpTrack(tr, -1); } }),
        el('button', { text: '◆', title: 'Key it here', onclick: function () { var cur = curValue(r); if (r.o) ST.change(function () { anim.keyAt(r.o, tr.prop, cur == null ? 0 : cur); }, ['anim', 'view']); } }),
        narrow ? null : el('button', { text: '▶', title: 'Next key', onclick: function () { jumpTrack(tr, 1); } }),
        el('button', { class: tr.mute ? 'on' : '', text: tr.mute ? '🔇' : '🔈', onclick: function () { ST.change(function () { tr.mute = !tr.mute; }, ['anim', 'view']); apply(); } }),
        el('button', { text: '✕', title: 'Delete the track', onclick: function () { ST.change(function () { var l = clip().tracks; l.splice(l.indexOf(tr), 1); }, ['anim', 'view']); apply(); } })));
    });
    box.appendChild(inner);
  }
  function propMenu(button, o) {
    if (!o) return;
    var c = clip(), have = {}; c.tracks.forEach(function (t) { if (t.obj === o.id) have[t.prop] = 1; });
    var list = Object.keys(S.PROPS).filter(function (p) {
      if (S.is3D(o)) return ['rot', 'image', 'text'].indexOf(p) < 0 || (p === 'text' && o.type === 'text3d') || (p === 'image' && o.type === 'image3d');
      return ['z', 'rx', 'ry', 'rz', 'sz', 'd', 'emissive'].indexOf(p) < 0 && (p !== 'image' || o.type === 'sprite') && (p !== 'text' || o.type === 'text' || o.type === 'button');
    });
    ST.menuAt(button, list.map(function (p) {
      return { icon: have[p] ? '✓' : '', text: p + (p === 'image' ? ' (frame by frame)' : ''), disabled: !!have[p], run: function () {
        ST.change(function () { c.tracks.push({ id: ST.uid('t'), obj: o.id, prop: p, keys: [{ t: snapT(A.t), v: o[p] == null ? (p === 'opacity' || p[0] === 's' ? 1 : p === 'visible' ? true : 0) : o[p], e: p === 'image' || p === 'visible' || p === 'text' ? 'step' : (ST.settings.ease || 'inout') }] }); A.open[o.id] = true; }, ['anim']);
      } };
    }));
  }
  function allKeyTimes(tracks) { var ts = {}; tracks.forEach(function (tr) { if (!tr.mute) tr.keys.forEach(function (k) { ts[k.t] = 1; }); }); return Object.keys(ts).map(Number).sort(function (a, b) { return a - b; }); }
  function jump(dir) { var c = clip(); if (!c) return; var ts = allKeyTimes(c.tracks); var t = dir < 0 ? ts.filter(function (x) { return x < A.t - 0.001; }).pop() : ts.filter(function (x) { return x > A.t + 0.001; })[0]; if (t != null) { A.t = t; apply(true); drawRows(); } }
  function jumpTrack(tr, dir) { var ts = allKeyTimes([tr]); var t = dir < 0 ? ts.filter(function (x) { return x < A.t - 0.001; }).pop() : ts.filter(function (x) { return x > A.t + 0.001; })[0]; if (t != null) { A.t = t; apply(true); drawRows(); } }
  anim.jump = jump;

  // ---------------------------------------------------------------- lanes (right): ruler, keys, playhead
  function tx(t) { return (t - A.x0) * A.zoom + 10; }
  function tt(x) { return (x - 10) / A.zoom + A.x0; }
  function drawLanes() {
    var cv = parts.canvas; if (!cv || !document.body.contains(cv)) return;
    var r = parts.lanes.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(1, r.width), H = Math.max(1, r.height);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    var ctx = cv.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    clampY();
    var c = clip(), cs = getComputedStyle(document.body), line = cs.getPropertyValue('--s-line') || '#333', muted = '#8b9a90';
    if (!c) { ctx.fillStyle = muted; ctx.font = '13px system-ui'; ctx.fillText('No animation in this scene yet - press ＋ New animation.', 14, 40); return; }
    // the clip's length
    ctx.fillStyle = 'rgba(95,211,141,.06)'; ctx.fillRect(tx(0), RULER, tx(len()) - tx(0), H);
    // ruler
    ctx.fillStyle = 'rgba(128,128,128,.12)'; ctx.fillRect(0, 0, W, RULER);
    var step = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10].filter(function (s) { return s * A.zoom >= 46; })[0] || 10;
    ctx.font = '10px ui-monospace, monospace'; ctx.fillStyle = muted; ctx.strokeStyle = 'rgba(128,128,128,.25)';
    for (var s = Math.floor(A.x0 / step) * step; tx(s) < W; s += step) {
      var x = tx(s); if (x < 0) continue;
      ctx.beginPath(); ctx.moveTo(x + 0.5, RULER - 8); ctx.lineTo(x + 0.5, H); ctx.stroke();
      ctx.fillText(ST.round(s, 2) + 's', x + 3, 11);
    }
    if (A.zoom / A.fps >= 6) { ctx.strokeStyle = 'rgba(128,128,128,.08)'; for (var f = Math.floor(A.x0 * A.fps); tx(f / A.fps) < W; f++) { var fx = tx(f / A.fps); ctx.beginPath(); ctx.moveTo(fx + 0.5, RULER); ctx.lineTo(fx + 0.5, H); ctx.stroke(); } }
    ctx.strokeStyle = '#e8635f'; ctx.beginPath(); ctx.moveTo(tx(len()) + 0.5, 0); ctx.lineTo(tx(len()) + 0.5, H); ctx.stroke();
    // rows (scrolled rows must not paint over the ruler)
    var list = rows(), selSet = A.sel;
    ctx.save(); ctx.beginPath(); ctx.rect(0, RULER, W, Math.max(0, H - RULER)); ctx.clip();
    list.forEach(function (row, i) {
      var y = RULER + i * ROW - A.y0 + ROW / 2; if (y < RULER - ROW || y > H + ROW) return;
      ctx.strokeStyle = 'rgba(128,128,128,.12)'; ctx.beginPath(); ctx.moveTo(0, y + ROW / 2 + 0.5); ctx.lineTo(W, y + ROW / 2 + 0.5); ctx.stroke();
      if (row.kind === 'folder') return;
      if (row.kind === 'obj') {
        ctx.fillStyle = 'rgba(128,128,128,.08)'; ctx.fillRect(0, y - ROW / 2, W, ROW);
        allKeyTimes(row.tracks).forEach(function (t) { diamond(ctx, tx(t), y, 4, hue(row.id), false, 0.6); });
        return;
      }
      var tr = row.tr;
      for (var k = 0; k < tr.keys.length - 1; k++) {
        var a = tr.keys[k], b = tr.keys[k + 1];
        ctx.strokeStyle = hue(row.id); ctx.globalAlpha = tr.mute ? 0.15 : 0.45; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(tx(a.t), y); ctx.lineTo(tx(b.t), y); ctx.stroke(); ctx.globalAlpha = 1; ctx.lineWidth = 1;
        if (a.e && a.e !== 'linear' && tx(b.t) - tx(a.t) > 50) { ctx.fillStyle = muted; ctx.font = '9px system-ui'; ctx.fillText(a.e, (tx(a.t) + tx(b.t)) / 2 - 10, y - 4); }
      }
      tr.keys.forEach(function (k) { diamond(ctx, tx(k.t), y, 6, hue(row.id), selSet.some(function (s) { return s.k === k; }), tr.mute ? 0.3 : 1); });
    });
    ctx.restore();
    // playhead
    var px = tx(A.t);
    ctx.strokeStyle = '#ffcc33'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, H); ctx.stroke(); ctx.lineWidth = 1;
    ctx.fillStyle = '#ffcc33'; ctx.beginPath(); ctx.moveTo(px - 6, 0); ctx.lineTo(px + 6, 0); ctx.lineTo(px, 9); ctx.fill();
    if (A.band) { ctx.fillStyle = 'rgba(95,211,141,.12)'; ctx.strokeStyle = '#5fd38d'; var b2 = A.band; ctx.fillRect(Math.min(b2.x0, b2.x1), Math.min(b2.y0, b2.y1), Math.abs(b2.x1 - b2.x0), Math.abs(b2.y1 - b2.y0)); ctx.strokeRect(Math.min(b2.x0, b2.x1), Math.min(b2.y0, b2.y1), Math.abs(b2.x1 - b2.x0), Math.abs(b2.y1 - b2.y0)); }
    void line;
  }
  function diamond(ctx, x, y, r, color, sel, alpha) {
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.fillStyle = sel ? '#ffffff' : color; ctx.strokeStyle = sel ? '#ffcc33' : 'rgba(0,0,0,.5)'; ctx.lineWidth = sel ? 2 : 1;
    ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.globalAlpha = 1; ctx.lineWidth = 1;
  }
  function keyAtPoint(x, y) {
    var list = rows(), i = Math.floor((y - RULER + A.y0) / ROW), row = list[i];
    if (!row) return null;
    var tracks = row.kind === 'prop' ? [row.tr] : row.kind === 'obj' ? row.tracks : [];
    var best = null, bd = 9;
    tracks.forEach(function (tr) { tr.keys.forEach(function (k) { var d = Math.abs(tx(k.t) - x); if (d < bd) { bd = d; best = { tr: tr, k: k }; } }); });
    if (best && row.kind === 'obj') { // a summary diamond: every key at that time on the object
      var t = best.k.t, all = []; tracks.forEach(function (tr) { tr.keys.forEach(function (k) { if (Math.abs(k.t - t) < 0.0005) all.push({ tr: tr, k: k }); }); });
      return { many: all, row: row };
    }
    return best ? { many: [best], row: row } : { many: [], row: row };
  }
  /* Moving keys: sort while dragging (the preview needs sorted keys), and at the end a moved key
     replaces whatever other key sat at the same time. */
  function settleKeys() {
    var c = clip(); if (!c) return;
    var picked = function (k) { return A.sel.some(function (s) { return s.k === k; }); };
    var gone = [];
    c.tracks.forEach(function (tr) {
      S.sortKeys(tr);
      var out = [];
      tr.keys.forEach(function (k) {
        var prev = out[out.length - 1];
        if (prev && Math.abs(k.t - prev.t) <= 0.0005) {
          if (picked(k) && !picked(prev)) { gone.push(prev); out[out.length - 1] = k; } else gone.push(k);
        } else out.push(k);
      });
      tr.keys = out;
    });
    A.sel = A.sel.filter(function (s) { return gone.indexOf(s.k) < 0; });
    var m = 0; A.sel.forEach(function (s) { m = Math.max(m, s.k.t); }); // a key dragged past the end stretches the clip
    if (m > c.len) c.len = Math.ceil(m * 2) / 2;
  }
  function bindLanes() {
    var cv = parts.canvas, drag = null, press = null, pts = {};
    function local(e) { var r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    function commitKeys(d) {
      if (!d || d.kind !== 'keys' || !d.changed) return;
      settleKeys(); ST.touched(['anim', 'view']); apply(true);
    }
    cv.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    cv.addEventListener('pointerdown', function (e) {
      var c = clip(); if (!c) return;
      try { cv.setPointerCapture(e.pointerId); } catch (x) {}
      var p = local(e);
      Object.keys(pts).forEach(function (id) { if (+id !== e.pointerId && cv.hasPointerCapture && !cv.hasPointerCapture(+id)) delete pts[id]; }); // lost releases
      if (e.pointerType === 'mouse') Object.keys(pts).forEach(function (id) { if (+id !== e.pointerId) delete pts[id]; });
      pts[e.pointerId] = p;
      var ids = Object.keys(pts);
      if (ids.length > 2) return;
      if (ids.length === 2) {
        clearTimeout(press);
        commitKeys(drag); A.band = null;
        var a = pts[ids[0]], b = pts[ids[1]], mx = (a.x + b.x) / 2;
        drag = { kind: 'pinch', d0: Math.abs(a.x - b.x) || 1, z0: A.zoom, mid: { x: mx, y: (a.y + b.y) / 2 }, y0: A.y0, tA: tt(mx) };
        drawLanes(); drawKeys(); return;
      }
      if (p.y < RULER) { drag = { kind: 'scrub' }; A.t = Math.max(0, snapT(tt(p.x))); apply(); return; }
      var hit = keyAtPoint(p.x, p.y);
      if (e.button === 2) { if (hit && hit.many.length) { if (!A.sel.some(function (s) { return s.k === hit.many[0].k; })) A.sel = hit.many; drawLanes(); drawKeys(); keyMenu(e.clientX, e.clientY); } return; }
      if (hit && hit.many.length) {
        var already = A.sel.some(function (s) { return s.k === hit.many[0].k; });
        if (e.shiftKey) {
          if (already) A.sel = A.sel.filter(function (s) { return hit.many.every(function (h) { return h.k !== s.k; }); }); else A.sel = A.sel.concat(hit.many);
          drawLanes(); drawKeys(); if (already) return; // taking a key out of the pick does not start a drag
        } else if (!already) A.sel = hit.many;
        drag = { kind: 'keys', x0: p.x, start: A.sel.map(function (s) { return { s: s, t: s.k.t }; }), changed: false };
        if (e.pointerType !== 'mouse') press = setTimeout(function () { if (drag && !drag.changed) { drag = null; keyMenu(e.clientX, e.clientY); } }, 550);
        drawLanes(); drawKeys(); return;
      }
      drag = { kind: 'band', x: p.x, y: p.y, add: e.shiftKey, moved: false };
      A.band = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    });
    cv.addEventListener('pointermove', function (e) {
      if (!drag || !pts[e.pointerId]) return;
      var p = local(e); pts[e.pointerId] = p;
      if (drag.kind === 'pinch') {
        var ids = Object.keys(pts); if (ids.length < 2) return;
        var a = pts[ids[0]], b = pts[ids[1]], mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        A.zoom = Math.max(20, Math.min(1200, drag.z0 * Math.abs(a.x - b.x) / drag.d0));
        A.x0 = Math.max(0, drag.tA - (mid.x - 10) / A.zoom); // the moment between the fingers stays between them
        A.y0 = drag.y0 - (mid.y - drag.mid.y); clampY(); drawRows(); drawLanes(); return;
      }
      if (drag.kind === 'scrub') { A.t = Math.max(0, snapT(tt(p.x))); apply(); return; }
      if (drag.kind === 'keys') {
        var dt = (p.x - drag.x0) / A.zoom;
        if (!drag.changed && Math.abs(p.x - drag.x0) < 4) return;
        if (!drag.changed) { clearTimeout(press); ST.remember(); }
        drag.changed = true;
        var minT = Math.min.apply(null, drag.start.map(function (r) { return r.t; }));
        if (minT + dt < 0) dt = -minT;
        drag.start.forEach(function (r) { r.s.k.t = snapT(r.t + dt); });
        drag.start.forEach(function (r) { S.sortKeys(r.s.tr); });
        apply(); return;
      }
      if (drag.kind === 'band') {
        if (Math.hypot(p.x - drag.x, p.y - drag.y) > 4) drag.moved = true;
        A.band.x1 = p.x; A.band.y1 = p.y; drawLanes();
      }
    });
    function end(e) {
      clearTimeout(press); delete pts[e.pointerId];
      if (!drag) return;
      var d = drag; drag = null;
      if (d.kind === 'keys') commitKeys(d);
      if (d.kind === 'band') {
        var b = A.band; A.band = null;
        if (e.type === 'pointercancel' || !b) { drawLanes(); return; }
        if (!d.moved) { A.sel = []; A.t = Math.max(0, snapT(tt(d.x))); apply(true); drawKeys(); drawRows(); return; }
        var t0 = tt(Math.min(b.x0, b.x1)), t1 = tt(Math.max(b.x0, b.x1)), r0 = Math.floor((Math.min(b.y0, b.y1) - RULER + A.y0) / ROW), r1 = Math.floor((Math.max(b.y0, b.y1) - RULER + A.y0) / ROW);
        var picked = d.add ? A.sel.slice() : [];
        rows().forEach(function (row, i) {
          if (i < r0 || i > r1) return;
          var tracks = row.kind === 'prop' ? [row.tr] : row.kind === 'obj' ? row.tracks : [];
          tracks.forEach(function (tr) { tr.keys.forEach(function (k) { if (k.t >= t0 && k.t <= t1 && !picked.some(function (s) { return s.k === k; })) picked.push({ tr: tr, k: k }); }); });
        });
        A.sel = picked; drawLanes(); drawKeys();
      }
    }
    cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
    cv.addEventListener('wheel', function (e) {
      e.preventDefault();
      if (e.ctrlKey) { var p = local(e), before = tt(p.x); A.zoom = Math.max(20, Math.min(1200, A.zoom * Math.pow(1.0015, -e.deltaY))); A.x0 = Math.max(0, A.x0 + before - tt(p.x)); }
      else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) A.x0 = Math.max(0, A.x0 + (e.deltaX || e.deltaY) / A.zoom);
      else { A.y0 += e.deltaY; clampY(); drawRows(); }
      drawLanes();
    }, { passive: false });
    cv.addEventListener('dblclick', function (e) {
      var p = local(e), row = rows()[Math.floor((p.y - RULER + A.y0) / ROW)];
      if (p.y < RULER || !row || row.kind !== 'prop' || !row.o) return;
      var t = Math.max(0, snapT(tt(p.x))), v = S.trackValue(row.tr, t);
      if (row.tr.keys.some(function (k) { return Math.abs(k.t - t) < 0.0005; })) return; // already a key there
      ST.change(function () { row.tr.keys.push({ t: t, v: v == null ? row.o[row.tr.prop] : v, e: ST.settings.ease || 'inout' }); S.sortKeys(row.tr); var c = clip(); if (c && t > c.len) c.len = Math.ceil(t * 2) / 2; }, ['anim', 'view']);
    });
    if (window.ResizeObserver) { A.ro = new ResizeObserver(function () { drawLanes(); }); A.ro.observe(parts.lanes); }
  }
  function keyMenu(x, y) {
    if (!sane().length) return;
    ST.menu(x, y, [{ head: A.sel.length + (A.sel.length > 1 ? ' keys' : ' key') + ' - easing to the next' }].concat(S.EASES.map(function (e) {
      return { icon: A.sel.every(function (s) { return (s.k.e || 'linear') === e; }) ? '✓' : '', text: e, run: function () { ST.change(function () { A.sel.forEach(function (s) { s.k.e = e; }); }, ['anim', 'view']); apply(); } };
    })).concat(['-',
      { icon: '📋', text: 'Copy', run: copyKeys },
      { icon: '📥', text: 'Paste at the playhead', disabled: !A.keyClip, run: pasteKeys },
      { icon: '⇄', text: 'Reverse them in time', disabled: A.sel.length < 2, run: reverseKeys },
      { icon: '🗑', text: 'Delete', danger: true, run: deleteKeys }]));
  }
  function deleteKeys() {
    if (!sane().length) return;
    ST.change(function () {
      var hit = [];
      A.sel.forEach(function (s) { var i = s.tr.keys.indexOf(s.k); if (i >= 0) { s.tr.keys.splice(i, 1); if (hit.indexOf(s.tr) < 0) hit.push(s.tr); } });
      // a track that lost its last key goes; tracks that were only added (still empty) stay
      clip().tracks = clip().tracks.filter(function (t) { return t.keys.length || hit.indexOf(t) < 0; });
      A.sel = [];
    }, ['anim', 'view']);
    apply(true);
  }
  function copyKeys() { if (!sane().length) return; var t0 = Math.min.apply(null, A.sel.map(function (s) { return s.k.t; })); A.keyClip = A.sel.map(function (s) { return { obj: s.tr.obj, prop: s.tr.prop, t: s.k.t - t0, v: s.k.v, e: s.k.e }; }); ST.toast('Copied ' + A.sel.length + ' keys'); }
  function pasteKeys() {
    if (!A.keyClip || !clip()) return;
    ST.change(function () {
      var c = clip(); A.sel = [];
      A.keyClip.forEach(function (k) {
        var tr = c.tracks.filter(function (t) { return t.obj === k.obj && t.prop === k.prop; })[0];
        if (!tr) { tr = { id: ST.uid('t'), obj: k.obj, prop: k.prop, keys: [] }; c.tracks.push(tr); }
        var t = snapT(A.t + k.t); tr.keys = tr.keys.filter(function (x) { return Math.abs(x.t - t) > 0.0005; });
        var nk = { t: t, v: k.v, e: k.e }; tr.keys.push(nk); S.sortKeys(tr); A.sel.push({ tr: tr, k: nk });
        if (t > c.len) c.len = t;
      });
    }, ['anim', 'view']);
    apply(true);
  }
  function reverseKeys() {
    if (sane().length < 2) return;
    var ts = A.sel.map(function (s) { return s.k.t; }), lo = Math.min.apply(null, ts), hi = Math.max.apply(null, ts);
    ST.change(function () { A.sel.forEach(function (s) { s.k.t = snapT(lo + hi - s.k.t); }); settleKeys(); }, ['anim', 'view']);
    apply(true);
  }
  anim.deleteKeys = deleteKeys; anim.copyKeys = copyKeys; anim.pasteKeys = pasteKeys;
  // only while the timeline is really on screen: otherwise Delete must still delete the selected objects
  anim.hasSelectedKeys = function () { return A.shown && !!parts.bar && parts.bar.offsetParent !== null && sane().length > 0; };

  function drawKeys() {
    var bar = parts.keys; if (!bar) return;
    bar.innerHTML = '';
    if (!A.sel.length) { bar.appendChild(el('span', { class: 'muted', text: clip() ? 'Tap a key to change its easing or value. Shift+tap or drag a box to pick several.' : '' })); return; }
    bar.appendChild(el('b', { text: A.sel.length + (A.sel.length > 1 ? ' keys' : ' key') }));
    var ease = el('select', { title: 'Easing - how it moves to the next key' });
    S.EASES.forEach(function (e) { ease.appendChild(el('option', { value: e, text: 'easing: ' + e })); });
    ease.value = A.sel[0].k.e || 'linear';
    ease.onchange = function () { ST.change(function () { A.sel.forEach(function (s) { s.k.e = ease.value; }); }, ['view']); apply(); };
    bar.appendChild(ease);
    if (A.sel.length === 1) {
      var s = A.sel[0], kind = S.PROPS[s.tr.prop] || 'num', v;
      if (kind === 'color') v = el('input', { type: 'color', value: s.k.v });
      else if (kind === 'bool') { v = el('select', {}); v.appendChild(el('option', { value: 'true', text: 'shown' })); v.appendChild(el('option', { value: 'false', text: 'hidden' })); v.value = String(s.k.v !== false); }
      else if (kind === 'asset') { v = el('select', {}); ST.game.assets.filter(function (a) { return a.type === 'image'; }).forEach(function (a) { v.appendChild(el('option', { value: a.id, text: a.name })); }); v.value = s.k.v; }
      else v = el('input', { type: kind === 'num' ? 'number' : 'text', value: s.k.v, step: 'any', style: 'width:80px' });
      v.addEventListener('keydown', function (e) { e.stopPropagation(); });
      v.onchange = function () { var val = kind === 'num' ? ST.num(v.value) : kind === 'bool' ? v.value === 'true' : v.value; ST.change(function () { s.k.v = val; }, ['view']); apply(true); };
      var t = el('input', { type: 'number', step: 1 / A.fps, value: ST.round(s.k.t, 3), style: 'width:70px', title: 'Time (s)' });
      t.addEventListener('keydown', function (e) { e.stopPropagation(); });
      t.onchange = function () { ST.change(function () { s.k.t = Math.max(0, snapT(ST.num(t.value))); settleKeys(); }, ['view', 'anim']); apply(); };
      bar.appendChild(el('span', { class: 'muted', text: s.tr.prop + ' =' })); bar.appendChild(v); bar.appendChild(el('span', { class: 'muted', text: 'at' })); bar.appendChild(t);
    }
    bar.appendChild(el('button', { text: '📋 Copy', onclick: copyKeys }));
    bar.appendChild(el('button', { text: '📥 Paste', disabled: !A.keyClip, onclick: pasteKeys }));
    bar.appendChild(el('button', { class: 'danger', text: '🗑 Delete', onclick: deleteKeys }));
  }

  // ---------------------------------------------------------------- playing it in the editor
  function toggle() {
    if (!clip()) return;
    A.playing = !A.playing; drawBar();
    A.loop++; // a loop from before (pause, play within one frame) must not keep running beside the new one
    if (!A.playing) { apply(true); drawRows(); return; }
    if (A.t >= len() - 0.001) A.t = 0;
    var last = performance.now(), me = A.loop;
    (function step(now) {
      if (me !== A.loop) return;
      if (!A.playing || !A.shown) { A.playing = false; return; }
      var c = clip(); if (!c) { A.playing = false; return; }
      A.t += Math.max(0, now - last) / 1000 * (+c.speed || 1); last = now;
      if (A.t >= len()) { if (c.loop) A.t %= len(); else { A.t = len(); A.playing = false; drawBar(); } }
      apply();
      requestAnimationFrame(step);
    })(last);
  }
  anim.toggle = toggle;

  // the Animator owns the pose only while it is on screen
  var show = ST.showDock;
  ST.showDock = function (tab) { if (tab !== 'anim' && A.shown) anim.leave(); show(tab); };
}());
