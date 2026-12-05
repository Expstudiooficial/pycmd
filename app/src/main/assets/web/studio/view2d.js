/* Creator Studio - the 2D scene view: draw, select, move, resize, rotate,
   snap with guides, pan and zoom (mouse, wheel, pinch), drop pictures in. */
(function () {
  'use strict';
  var S = window.PyStudio, ST = window.ST, el = ST.el;
  var HANDLE = 9;

  function View2D(host) {
    var self = this;
    this.host = host;
    this.canvas = el('canvas', {}); host.insertBefore(this.canvas, host.firstChild);
    this.ctx = this.canvas.getContext('2d');
    this.cam = { x: 0, y: 0, z: 1 };
    this.images = {};
    this.pointers = {};
    this.guides = [];
    this.fit();
    this.onResize = function () { self.draw(); };
    window.addEventListener('resize', this.onResize);
    // the dock or a phone panel can change the view's size without a window resize
    this.lastBox = this.size();
    if (window.ResizeObserver) {
      this.ro = new ResizeObserver(function () {
        var s = self.size(), l = self.lastBox; self.lastBox = s;
        // the view was built while hidden (tiny): fit once it really has a size, unless the user already moved it
        if (self.autoFit && (l.w < 40 || l.h < 40) && s.w >= 40 && s.h >= 40) self.fit(); else self.draw();
      });
      this.ro.observe(host);
    }
    this.bind();
    this.loadImages();
    this.draw();
  }
  var V = View2D.prototype;

  V.loadImages = function () {
    var self = this, want = {};
    (ST.game.assets || []).forEach(function (a) {
      if (a.type !== 'image') return; want[a.id] = 1;
      var have = self.images[a.id];
      if (have && have._src === a.data) return;
      var img = new Image(); img._src = a.data; img.onload = function () { self.draw(); }; img.src = a.data; self.images[a.id] = img;
    });
    for (var k in this.images) if (!want[k]) delete this.images[k];
  };
  V.size = function () { var r = this.host.getBoundingClientRect(); return { w: Math.max(1, r.width), h: Math.max(1, r.height) }; };
  V.fit = function () {
    var s = this.size(), g = ST.game;
    this.cam.z = Math.min(s.w / (g.width * 1.12), s.h / (g.height * 1.12)) || 1;
    this.cam.x = g.width / 2; this.cam.y = g.height / 2;
    this.autoFit = true;
    this.draw();
  };
  V.center = function () { return { x: Math.round(this.cam.x), y: Math.round(this.cam.y), z: 0 }; };
  V.focus = function (o) { var d = disp(o); this.cam.x = d.x; this.cam.y = d.y; this.autoFit = false; this.draw(); };
  V.toWorld = function (sx, sy) { var s = this.size(); return { x: (sx - s.w / 2) / this.cam.z + this.cam.x, y: (sy - s.h / 2) / this.cam.z + this.cam.y }; };
  V.toScreen = function (x, y) { var s = this.size(); return { x: (x - this.cam.x) * this.cam.z + s.w / 2, y: (y - this.cam.y) * this.cam.z + s.h / 2 }; };
  V.destroy = function () {
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onKey); window.removeEventListener('keyup', this.onKey); window.removeEventListener('blur', this.onBlur);
    if (this.ro) this.ro.disconnect();
    if (this.stop) this.stop();
    this.canvas.remove();
  };

  /* What is shown: the object with the animator's pose on top. */
  function disp(o) { var p = ST.pose && ST.pose[o.id]; if (!p) return o; var c = Object.assign({}, o); for (var k in p) c[k] = p[k]; return c; }
  V.disp = disp;
  function layerInfo(o) {
    var sc = ST.scene(), L = null, i = 0;
    for (var j = 0; j < sc.layers.length; j++) if (sc.layers[j].id === o.layer) { L = sc.layers[j]; i = j; }
    return { L: L || sc.layers[0], i: L ? i : 0 };
  }
  V.ordered = function () {
    var objs = ST.scene().objects.filter(function (o) { return !S.is3D(o); });
    return objs.map(function (o, i) { return { o: o, i: i, l: layerInfo(o).i }; }).sort(function (a, b) { return a.l - b.l || a.i - b.i; }).map(function (r) { return r.o; });
  };

  // ---------------------------------------------------------------- drawing
  /* Drawing is batched: any number of changes in one frame (a drag sends a pointer move every few ms) draw once. */
  V.draw = function (rebuild) {
    if (rebuild) { this.loadImages(); this.paint(); return; }
    if (this.raf) return;
    var self = this;
    this.raf = requestAnimationFrame(function () { self.raf = 0; self.paint(); });
  };
  V.paint = function () {
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    if (!this.canvas.isConnected) return;
    var self = this, c = this.canvas, s = this.size(), dpr = ST.dpr();
    if (c.width !== Math.round(s.w * dpr) || c.height !== Math.round(s.h * dpr)) { c.width = Math.round(s.w * dpr); c.height = Math.round(s.h * dpr); }
    var ctx = this.ctx, g = ST.game, sc = ST.scene(), z = this.cam.z;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0a0d12'; ctx.fillRect(0, 0, s.w, s.h);
    ctx.save();
    ctx.translate(s.w / 2, s.h / 2); ctx.scale(z, z); ctx.translate(-this.cam.x, -this.cam.y);
    // the game's screen
    ctx.fillStyle = sc.bg || '#1d2333'; ctx.fillRect(0, 0, g.width, g.height);
    if (ST.settings.grid !== false) this.drawGrid(ctx, sc.grid || 32);
    ctx.save(); ctx.globalAlpha = 0.6; ctx.strokeStyle = '#7c8aa0'; ctx.lineWidth = 1 / z; ctx.setLineDash([6 / z, 4 / z]);
    ctx.strokeRect(0, 0, g.width, g.height); ctx.restore();
    // onion skin: the animation a little before and after
    var ghosts = ST.animator && ST.animator.onionPoses ? ST.animator.onionPoses() : [];
    var list = this.ordered();
    ghosts.forEach(function (pose) {
      ctx.save(); ctx.globalAlpha = 0.22;
      list.forEach(function (o) { if (pose[o.id]) { var d = Object.assign({}, o, pose[o.id]); S.draw2D(ctx, d, self.images, d.text); } });
      ctx.restore();
    });
    list.forEach(function (o) {
      var info = layerInfo(o); if (info.L && info.L.visible === false) return;
      var d = disp(o);
      if (d.visible === false) { ctx.save(); ctx.globalAlpha = 0.25; S.draw2D(ctx, Object.assign({}, d, { visible: true }), self.images, d.text); ctx.restore(); return; }
      S.draw2D(ctx, d, self.images, d.text);
      if (o.type === 'particles') {
        ctx.save(); ctx.translate(d.x, d.y); ctx.rotate((d.rot || 0) * Math.PI / 180);
        ctx.fillStyle = d.color || '#ffd166'; ctx.globalAlpha = 0.7;
        for (var i = 0; i < 9; i++) { var a = -Math.PI / 2 + (i - 4) * (d.spread || 60) / 8 * Math.PI / 180; ctx.beginPath(); ctx.arc(Math.cos(a) * 30, Math.sin(a) * 30, 3, 0, 7); ctx.fill(); }
        ctx.restore();
      }
    });
    // guides while dragging
    ctx.strokeStyle = '#ff3d9a'; ctx.lineWidth = 1 / z;
    this.guides.forEach(function (gd) { ctx.beginPath(); if (gd.x != null) { ctx.moveTo(gd.x, -1e5); ctx.lineTo(gd.x, 1e5); } else { ctx.moveTo(-1e5, gd.y); ctx.lineTo(1e5, gd.y); } ctx.stroke(); });
    ctx.restore();
    this.drawSelection(ctx);
    if (this.band) {
      ctx.fillStyle = 'rgba(95,211,141,.12)'; ctx.strokeStyle = '#5fd38d'; ctx.lineWidth = 1;
      var b = this.band; ctx.fillRect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0));
      ctx.strokeRect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0));
    }
    var hint = document.getElementById('vhint');
    if (hint) { var ht = Math.round(z * 100) + '% · ' + (ST.sel.length ? ST.sel.length + ' selected · ' : '') + (ST.coarse() ? 'drag to move · pinch to zoom · two fingers to pan' : 'drag · Shift+click adds · Space+drag or middle button pans · wheel zooms'); if (hint.textContent !== ht) hint.textContent = ht; }
  };
  V.drawGrid = function (ctx, step) {
    var z = this.cam.z, g = ST.game; if (step * z < 6) return;
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.06)'; ctx.lineWidth = 1 / z; ctx.beginPath();
    for (var x = 0; x <= g.width; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, g.height); }
    for (var y = 0; y <= g.height; y += step) { ctx.moveTo(0, y); ctx.lineTo(g.width, y); }
    ctx.stroke(); ctx.restore();
  };
  V.corners = function (o) {
    var w = Math.abs((o.w || 0) * (o.sx == null ? 1 : o.sx)), h = Math.abs((o.h || 0) * (o.sy == null ? 1 : o.sy)), r = (o.rot || 0) * Math.PI / 180;
    var cos = Math.cos(r), sin = Math.sin(r);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(function (p) { var lx = p[0] * w / 2, ly = p[1] * h / 2; return { x: o.x + lx * cos - ly * sin, y: o.y + lx * sin + ly * cos }; });
  };
  V.handles = function (o) {
    var self = this, d = disp(o), w = Math.abs((d.w || 0) * (d.sx == null ? 1 : d.sx)), h = Math.abs((d.h || 0) * (d.sy == null ? 1 : d.sy));
    var r = (d.rot || 0) * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
    var at = function (lx, ly) { return self.toScreen(d.x + lx * cos - ly * sin, d.y + lx * sin + ly * cos); };
    var list = [];
    [[-1, -1, 'nw'], [0, -1, 'n'], [1, -1, 'ne'], [1, 0, 'e'], [1, 1, 'se'], [0, 1, 's'], [-1, 1, 'sw'], [-1, 0, 'w']].forEach(function (p) {
      var q = at(p[0] * w / 2, p[1] * h / 2); list.push({ x: q.x, y: q.y, k: p[2], dx: p[0], dy: p[1] });
    });
    var top = at(0, -h / 2), rotP = { x: top.x + sin * 28, y: top.y - cos * 28 };
    list.push({ x: rotP.x, y: rotP.y, k: 'rot' });
    return list;
  };
  V.drawSelection = function (ctx) {
    var self = this, sel = ST.selected().filter(function (o) { return !S.is3D(o); });
    if (!sel.length) return;
    ctx.lineWidth = 1.5; ctx.strokeStyle = '#5fd38d';
    sel.forEach(function (o) {
      var cs = self.corners(disp(o)).map(function (p) { return self.toScreen(p.x, p.y); });
      ctx.beginPath(); cs.forEach(function (p, i) { if (i) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); }); ctx.closePath(); ctx.stroke();
    });
    if (sel.length === 1 && !sel[0].locked) {
      var hs = this.handles(sel[0]);
      ctx.beginPath(); ctx.moveTo(hs[1].x, hs[1].y); ctx.lineTo(hs[8].x, hs[8].y); ctx.stroke();
      var big = ST.coarse() ? 1.5 : 1;
      hs.forEach(function (h) {
        ctx.fillStyle = h.k === 'rot' ? '#5fd38d' : '#fff'; ctx.strokeStyle = '#2a8a55';
        ctx.beginPath();
        if (h.k === 'rot') ctx.arc(h.x, h.y, HANDLE * 0.7 * big, 0, 7); else ctx.rect(h.x - HANDLE / 2 * big, h.y - HANDLE / 2 * big, HANDLE * big, HANDLE * big);
        ctx.fill(); ctx.stroke();
      });
    }
  };

  // ---------------------------------------------------------------- hit tests
  V.hit = function (wx, wy) {
    var list = this.ordered();
    for (var i = list.length - 1; i >= 0; i--) {
      var o = list[i], info = layerInfo(o);
      if (info.L && (info.L.visible === false || info.L.locked)) continue;
      var d = disp(o), w = Math.abs((d.w || 0) * (d.sx == null ? 1 : d.sx)), h = Math.abs((d.h || 0) * (d.sy == null ? 1 : d.sy));
      var r = -(d.rot || 0) * Math.PI / 180, dx = wx - d.x, dy = wy - d.y, lx = dx * Math.cos(r) - dy * Math.sin(r), ly = dx * Math.sin(r) + dy * Math.cos(r);
      var pad = 4 / this.cam.z;
      if (Math.abs(lx) <= w / 2 + pad && Math.abs(ly) <= h / 2 + pad) return o;
    }
    return null;
  };
  V.hitHandle = function (sx, sy) {
    var one = ST.one(); if (!one || S.is3D(one) || one.locked) return null;
    var hs = this.handles(one), r = ST.coarse() ? 18 : 9;
    // a small object would be covered by its own handles: shrink the grab area of the edge and corner
    // handles so the middle of it can still be dragged. The rotate handle sits outside, it keeps its full size.
    var d = disp(one), z = this.cam.z, minDim = Math.min(Math.abs((d.w || 0) * (d.sx == null ? 1 : d.sx)), Math.abs((d.h || 0) * (d.sy == null ? 1 : d.sy))) * z;
    var rs = Math.max(5, Math.min(r, minDim / 3)), best = null, bd = 1e9;
    for (var i = 0; i < hs.length; i++) {
      var rr = hs[i].k === 'rot' ? r : rs, dx = Math.abs(hs[i].x - sx), dy = Math.abs(hs[i].y - sy);
      if (dx <= rr && dy <= rr) { var dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; best = hs[i]; } }
    }
    return best;
  };

  // ---------------------------------------------------------------- editing helpers
  function recording() { return ST.animator && ST.animator.recording(); }
  V.write = function (o, key, v) {
    if (recording()) { ST.pose = ST.pose || {}; (ST.pose[o.id] = ST.pose[o.id] || {})[key] = v; }
    else { o[key] = v; var pp = ST.pose && ST.pose[o.id]; if (pp && key in pp) pp[key] = v; } // an animated value would hide the drag otherwise
  };
  /* Only the properties that really moved become keys: k = [id, prop, value it had when the drag began]. */
  V.finish = function (changed) {
    if (!changed) return;
    if (recording()) {
      var keys = (this.dragKeys || []).filter(function (k) { var p = ST.pose && ST.pose[k[0]]; return p && k[1] in p && p[k[1]] !== k[2]; });
      if (!keys.length) { ST.redraw(); return; }
      ST.change(function () { keys.forEach(function (k) { var o = ST.obj(k[0]); if (o) ST.animator.keyAt(o, k[1], ST.pose[k[0]][k[1]]); }); }, ['inspector', 'anim', 'view']);
    } else ST.touched(['inspector', 'view', 'anim']);
  };
  V.keyList = function (objs, props) {
    var out = []; objs.forEach(function (o) { var d = disp(o); props.forEach(function (p) { out.push([o.id, p, d[p]]); }); }); return out;
  };
  V.snapMove = function (o, nx, ny) {
    this.guides = [];
    var z = this.cam.z, d = disp(o), w = Math.abs((d.w || 0) * (d.sx == null ? 1 : d.sx)), h = Math.abs((d.h || 0) * (d.sy == null ? 1 : d.sy));
    if (ST.settings.snap) {
      var step = ST.scene().grid || 32;
      nx = Math.round((nx - w / 2) / step) * step + w / 2; ny = Math.round((ny - h / 2) / step) * step + h / 2;
      return { x: nx, y: ny };
    }
    if (ST.settings.guides === false) return { x: nx, y: ny };
    var tol = 6 / z, g = ST.game, xs = [0, g.width / 2, g.width], ys = [0, g.height / 2, g.height];
    ST.scene().objects.forEach(function (q) {
      if (q === o || ST.sel.indexOf(q.id) >= 0 || S.is3D(q)) return;
      var qd = disp(q), qw = Math.abs((qd.w || 0) * (qd.sx == null ? 1 : qd.sx)) / 2, qh = Math.abs((qd.h || 0) * (qd.sy == null ? 1 : qd.sy)) / 2;
      xs.push(qd.x - qw, qd.x, qd.x + qw); ys.push(qd.y - qh, qd.y, qd.y + qh);
    });
    var bx = null, by = null;
    [-w / 2, 0, w / 2].forEach(function (off) { xs.forEach(function (x) { var dd = Math.abs(nx + off - x); if (dd < tol && (!bx || dd < bx.d)) bx = { d: dd, v: x - off, line: x }; }); });
    [-h / 2, 0, h / 2].forEach(function (off) { ys.forEach(function (y) { var dd = Math.abs(ny + off - y); if (dd < tol && (!by || dd < by.d)) by = { d: dd, v: y - off, line: y }; }); });
    if (bx) { nx = bx.v; this.guides.push({ x: bx.line }); }
    if (by) { ny = by.v; this.guides.push({ y: by.line }); }
    return { x: nx, y: ny };
  };

  // ---------------------------------------------------------------- input
  V.bind = function () {
    var self = this, c = this.canvas, drag = null, space = false, press = null;
    this.onKey = function (e) {
      if (e.code !== 'Space') return;
      if (e.type === 'keyup') { space = false; c.style.cursor = ''; return; } // always let go, even if focus moved meanwhile
      if (!/INPUT|TEXTAREA|SELECT|BUTTON/.test(document.activeElement.tagName)) { space = true; c.style.cursor = 'grab'; e.preventDefault(); }
    };
    this.onBlur = function () { space = false; c.style.cursor = ''; };
    window.addEventListener('keydown', this.onKey); window.addEventListener('keyup', this.onKey); window.addEventListener('blur', this.onBlur);
    this.stop = function () { clearTimeout(press); drag = null; self.pointers = {}; };
    function local(e) { var r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
    c.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    c.addEventListener('pointerdown', function (e) {
      try { c.setPointerCapture(e.pointerId); } catch (x) {}
      var p = local(e);
      // forget fingers whose release we never heard about
      Object.keys(self.pointers).forEach(function (id) { if (+id !== e.pointerId && c.hasPointerCapture && !c.hasPointerCapture(+id)) delete self.pointers[id]; });
      if (e.pointerType === 'mouse') Object.keys(self.pointers).forEach(function (id) { if (+id !== e.pointerId) delete self.pointers[id]; });
      self.pointers[e.pointerId] = p;
      var ids = Object.keys(self.pointers);
      if (ids.length > 2) return; // a third finger does nothing
      if (ids.length === 2) { // pinch
        clearTimeout(press); var a = self.pointers[ids[0]], b = self.pointers[ids[1]];
        if (drag && drag.changed) self.finish(true);
        self.band = null; self.guides = []; self.autoFit = false;
        drag = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), z0: self.cam.z, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, cam: { x: self.cam.x, y: self.cam.y } };
        return;
      }
      var w = self.toWorld(p.x, p.y);
      if (e.button === 1 || space || ST.settings.tool === 'hand') { if (e.button === 1) e.preventDefault(); self.autoFit = false; drag = { kind: 'pan', sx: p.x, sy: p.y, cam: { x: self.cam.x, y: self.cam.y } }; return; }
      if (e.button === 2) { var hit2 = self.hit(w.x, w.y); if (hit2 && ST.sel.indexOf(hit2.id) < 0) ST.select(hit2.id); if (hit2) ST.objMenu(e.clientX, e.clientY); else self.bgMenu(e.clientX, e.clientY, w); return; }
      var hd = self.hitHandle(p.x, p.y);
      if (hd) {
        var o = ST.one(), d = disp(o);
        drag = { kind: hd.k === 'rot' ? 'rot' : 'size', h: hd, o: o, start: { x: d.x, y: d.y, w: d.w, h: d.h, rot: d.rot || 0, sx: d.sx == null ? 1 : d.sx, sy: d.sy == null ? 1 : d.sy }, p0: w, changed: false, sx0: p.x, sy0: p.y };
        self.dragKeys = self.keyList([o], hd.k === 'rot' ? ['rot'] : ['x', 'y', 'w', 'h']);
        return; // the undo step is taken at the first real movement, so a plain tap on a handle leaves none
      }
      var hit = self.hit(w.x, w.y);
      if (hit) {
        if (e.shiftKey || e.ctrlKey || e.metaKey) { ST.select(hit.id, true); return; }
        if (ST.sel.indexOf(hit.id) < 0) ST.select(hit.id);
        var moving = ST.selected().filter(function (o) { return !o.locked; });
        if (!moving.length) { if (e.pointerType !== 'mouse') press = setTimeout(function () { ST.objMenu(e.clientX, e.clientY); }, 550); return; }
        drag = { kind: 'move', p0: w, list: moving.map(function (o) { var d = disp(o); return { o: o, x: d.x, y: d.y }; }), lead: hit, changed: false, sx: p.x, sy: p.y };
        self.dragKeys = self.keyList(moving, ['x', 'y']);
        if (e.pointerType !== 'mouse') press = setTimeout(function () { if (drag && !drag.changed) { drag = null; ST.objMenu(e.clientX, e.clientY); } }, 550);
        return;
      }
      if (e.pointerType !== 'mouse' && !e.shiftKey) {
        // on a touch screen an empty-space drag pans; a tap clears the selection
        drag = { kind: 'pan', sx: p.x, sy: p.y, cam: { x: self.cam.x, y: self.cam.y }, tap: true };
        press = setTimeout(function () { if (drag && drag.tap) { drag = null; self.bgMenu(e.clientX, e.clientY, w); } }, 600);
        return;
      }
      drag = { kind: 'band', add: e.shiftKey };
      self.band = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    });
    c.addEventListener('pointermove', function (e) {
      if (!self.pointers[e.pointerId]) return;
      var p = local(e); self.pointers[e.pointerId] = p;
      if (!drag) return;
      if (drag.kind === 'pinch') {
        var ids = Object.keys(self.pointers); if (ids.length < 2) return;
        var a = self.pointers[ids[0]], b = self.pointers[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        self.cam.z = Math.max(0.05, Math.min(20, drag.z0 * d / Math.max(1, drag.d0)));
        self.cam.x = drag.cam.x - (mid.x - drag.mid.x) / self.cam.z; self.cam.y = drag.cam.y - (mid.y - drag.mid.y) / self.cam.z;
        self.draw(); return;
      }
      if (drag.kind === 'pan') {
        if (Math.hypot(p.x - drag.sx, p.y - drag.sy) > 6) { drag.tap = false; clearTimeout(press); self.autoFit = false; }
        self.cam.x = drag.cam.x - (p.x - drag.sx) / self.cam.z; self.cam.y = drag.cam.y - (p.y - drag.sy) / self.cam.z; self.draw(); return;
      }
      if (drag.kind === 'band') { self.band.x1 = p.x; self.band.y1 = p.y; self.draw(); return; }
      var w = self.toWorld(p.x, p.y);
      if (drag.kind === 'move') {
        if (!drag.changed && Math.hypot(p.x - drag.sx, p.y - drag.sy) < 4) return;
        if (!drag.changed) { clearTimeout(press); if (!recording()) ST.remember(); }
        drag.changed = true;
        var dx = w.x - drag.p0.x, dy = w.y - drag.p0.y;
        var lead = drag.list.filter(function (r) { return r.o === drag.lead; })[0] || drag.list[0];
        if (lead) {
          var snapped = e.altKey ? (self.guides = [], { x: lead.x + dx, y: lead.y + dy }) : self.snapMove(lead.o, lead.x + dx, lead.y + dy);
          dx = snapped.x - lead.x; dy = snapped.y - lead.y;
        }
        drag.list.forEach(function (r) { self.write(r.o, 'x', ST.round(r.x + dx, 1)); self.write(r.o, 'y', ST.round(r.y + dy, 1)); });
        self.draw(); return;
      }
      if ((drag.kind === 'rot' || drag.kind === 'size') && !drag.changed) {
        if (Math.hypot(p.x - drag.sx0, p.y - drag.sy0) < 3) return; // not a drag yet
        if (!recording()) ST.remember();
      }
      if (drag.kind === 'rot') {
        var st = drag.start, ang = Math.atan2(w.y - st.y, w.x - st.x) * 180 / Math.PI + 90;
        if (e.shiftKey || ST.settings.snap) ang = Math.round(ang / 15) * 15;
        ang = ((ang + 180) % 360 + 360) % 360 - 180;
        self.write(drag.o, 'rot', ST.round(ang, 1)); drag.changed = true; self.draw(); return;
      }
      if (drag.kind === 'size') {
        var s0 = drag.start, r = s0.rot * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
        var vx = w.x - s0.x, vy = w.y - s0.y, lx = vx * cos + vy * sin, ly = -vx * sin + vy * cos;
        var sxA = Math.abs(s0.sx) || 1, syA = Math.abs(s0.sy) || 1, hw = s0.w * sxA / 2, hh = s0.h * syA / 2;
        var left = -hw, right = hw, top = -hh, bottom = hh, hk = drag.h;
        if (hk.dx === -1) left = Math.min(lx, right - 2); if (hk.dx === 1) right = Math.max(lx, left + 2);
        if (hk.dy === -1) top = Math.min(ly, bottom - 2); if (hk.dy === 1) bottom = Math.max(ly, top + 2);
        var nw = (right - left) / sxA, nh = (bottom - top) / syA;
        if (e.shiftKey && hk.dx && hk.dy && s0.w && s0.h) { var k = Math.max(nw / s0.w, nh / s0.h); nw = s0.w * k; nh = s0.h * k; if (hk.dx < 0) left = right - nw * sxA; else right = left + nw * sxA; if (hk.dy < 0) top = bottom - nh * syA; else bottom = top + nh * syA; }
        if (ST.settings.snap && !e.altKey) {
          var stp = (ST.scene().grid || 32) / 2; // only the sides that are being dragged snap
          if (hk.dx) nw = Math.max(stp, Math.round(nw / stp) * stp); if (hk.dy) nh = Math.max(stp, Math.round(nh / stp) * stp);
          // the edge that is being dragged follows the snapped size, the opposite one stays where it was
          if (hk.dx < 0) left = right - nw * sxA; else if (hk.dx > 0) right = left + nw * sxA;
          if (hk.dy < 0) top = bottom - nh * syA; else if (hk.dy > 0) bottom = top + nh * syA;
        }
        var cx = (left + right) / 2, cy = (top + bottom) / 2;
        self.write(drag.o, 'w', ST.round(nw, 1)); self.write(drag.o, 'h', ST.round(nh, 1));
        self.write(drag.o, 'x', ST.round(s0.x + cx * cos - cy * sin, 1)); self.write(drag.o, 'y', ST.round(s0.y + cx * sin + cy * cos, 1));
        drag.changed = true; self.draw();
      }
    });
    function end(e) {
      clearTimeout(press);
      delete self.pointers[e.pointerId];
      if (!drag) return;
      var d = drag; drag = null; self.guides = [];
      if (d.kind === 'band') {
        var b = self.band; self.band = null;
        if (e.type === 'pointercancel' || !b) { self.draw(); return; }
        var a = self.toWorld(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1)), z = self.toWorld(Math.max(b.x0, b.x1), Math.max(b.y0, b.y1));
        if (Math.abs(b.x1 - b.x0) < 4 && Math.abs(b.y1 - b.y0) < 4) { if (!d.add) ST.select([]); else self.draw(); return; }
        var ids = self.ordered().filter(function (o) { var q = disp(o); var info = layerInfo(o); return !(info.L && (info.L.locked || info.L.visible === false)) && q.x >= a.x && q.x <= z.x && q.y >= a.y && q.y <= z.y; }).map(function (o) { return o.id; });
        if (d.add) ids = ST.sel.concat(ids.filter(function (i) { return ST.sel.indexOf(i) < 0; }));
        ST.select(ids); return;
      }
      if (d.kind === 'pan') { if (d.tap && e.type !== 'pointercancel') ST.select([]); return; }
      if (d.kind === 'move' || d.kind === 'size' || d.kind === 'rot') { self.finish(d.changed); self.draw(); }
    }
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', function (e) {
      e.preventDefault();
      var p = local(e), before = self.toWorld(p.x, p.y); self.autoFit = false;
      if (e.ctrlKey || !e.shiftKey && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        self.cam.z = Math.max(0.05, Math.min(20, self.cam.z * Math.pow(1.0015, -e.deltaY)));
        var after = self.toWorld(p.x, p.y); self.cam.x += before.x - after.x; self.cam.y += before.y - after.y;
      } else { self.cam.x += (e.deltaX || e.deltaY) / self.cam.z; }
      self.draw();
    }, { passive: false });
    c.addEventListener('dblclick', function (e) {
      var p = local(e), w = self.toWorld(p.x, p.y), o = self.hit(w.x, w.y); if (!o) return self.fit();
      if (o.type === 'text' || o.type === 'button') ST.ask('Text', o.text, function (v) { ST.setProp([o], 'text', v); });
      else if (o.type === 'sprite') ST.paint(ST.asset(o.image));
      else ST.showDock('events');
    });
    c.addEventListener('dragover', function (e) { e.preventDefault(); });
    c.addEventListener('drop', function (e) {
      e.preventDefault();
      var p = local(e), w = self.toWorld(p.x, p.y);
      Array.prototype.forEach.call(e.dataTransfer.files || [], function (f) {
        if (!/^image\//.test(f.type)) return;
        var rd = new FileReader();
        rd.onload = function () {
          ST.shrink(rd.result, 1024, function (data) {
            var a = { id: ST.uid('a'), name: f.name.replace(/\.[^.]+$/, ''), type: 'image', data: data }, img = new Image();
            img.onload = function () {
              var k = Math.min(1, 256 / Math.max(img.width, img.height));
              ST.change(function () { ST.game.assets.push(a); var o = ST.make('sprite', { image: a.id, name: ST.uniqueName(a.name), x: Math.round(w.x), y: Math.round(w.y), w: Math.round(img.width * k), h: Math.round(img.height * k) }); ST.scene().objects.push(o); ST.sel = [o.id]; });
              self.loadImages(); self.draw();
            };
            img.src = data;
          });
        };
        rd.readAsDataURL(f);
      });
    });
  };
  V.bgMenu = function (x, y, w) {
    var self = this;
    ST.menu(x, y, [
      { icon: '＋', text: 'Add here…', run: function () { var c = self.center; self.center = function () { return { x: Math.round(w.x), y: Math.round(w.y) }; }; ST.addMenu(); setTimeout(function () { self.center = c; }, 4000); } },
      { icon: '📋', text: 'Paste', disabled: !ST.clipboard, run: ST.paste },
      { icon: '☑', text: 'Select all', run: function () { ST.select(ST.scene().objects.map(function (o) { return o.id; })); } },
      { icon: '⤢', text: 'Fit the screen', run: function () { self.fit(); } },
      { icon: '⚙', text: 'Scene settings', run: function () { ST.select([]); ST.showPanel('pRight'); } }
    ]);
  };
  V.nudge = function (dx, dy) {
    var list = ST.selected().filter(function (o) { return !o.locked; }); if (!list.length) return false;
    if (recording()) { // while recording, a nudge is a key at the playhead
      ST.change(function () { list.forEach(function (o) { var d = disp(o); ST.animator.keyAt(o, 'x', ST.round(d.x + dx, 2)); ST.animator.keyAt(o, 'y', ST.round(d.y + dy, 2)); }); }, ['view', 'inspector', 'anim']);
      return true;
    }
    ST.change(function () { list.forEach(function (o) { o.x += dx; o.y += dy; }); }, ['view', 'inspector', 'anim']);
    return true;
  };
  V.zoomBy = function (k) { this.autoFit = false; this.cam.z = Math.max(0.05, Math.min(20, this.cam.z * k)); this.draw(); };
  V.toolbar = function (bar) {
    var self = this, t = function (k, label, title) {
      return el('button', { class: 'icon' + ((ST.settings.tool || 'select') === k ? ' on' : ''), text: label, title: title, onclick: function () { ST.settings.tool = k; ST.saveSettings(); self.toolbar(bar); } });
    };
    bar.innerHTML = '';
    bar.appendChild(t('select', '➤', 'Select and move (V)'));
    bar.appendChild(t('hand', '✋', 'Move the view (H) - or Space+drag'));
    bar.appendChild(el('span', { class: 'sep' }));
    bar.appendChild(el('button', { class: 'primary', text: '＋ Add', onclick: function (e) { ST.addMenu(e.currentTarget); } }));
    bar.appendChild(el('span', { class: 'sep' }));
    bar.appendChild(el('button', { class: 'icon' + (ST.settings.grid !== false ? ' on' : ''), text: '#', title: 'Grid', onclick: function () { ST.settings.grid = ST.settings.grid === false; ST.saveSettings(); self.toolbar(bar); self.draw(); } }));
    bar.appendChild(el('button', { class: 'icon' + (ST.settings.snap ? ' on' : ''), text: '🧲', title: 'Snap to the grid (hold Alt to not snap)', onclick: function () { ST.settings.snap = !ST.settings.snap; ST.saveSettings(); self.toolbar(bar); } }));
    bar.appendChild(el('button', { class: 'icon' + (ST.settings.guides !== false ? ' on' : ''), text: '📐', title: 'Smart guides: line things up with each other', onclick: function () { ST.settings.guides = ST.settings.guides === false; ST.saveSettings(); self.toolbar(bar); } }));
    bar.appendChild(el('span', { class: 'sep' }));
    bar.appendChild(el('button', { class: 'icon ghost', text: '⧉', title: 'Duplicate (Ctrl+D)', onclick: ST.duplicate }));
    bar.appendChild(el('button', { class: 'icon ghost', text: '🗑', title: 'Delete (Del)', onclick: function () { ST.remove(); } }));
    bar.appendChild(el('button', { class: 'icon ghost', text: '⇤⇥', title: 'Line up…', onclick: function (e) {
      ST.menuAt(e.currentTarget, [
        { text: 'Left edges', run: function () { ST.align('left'); } }, { text: 'Centres across', run: function () { ST.align('cx'); } }, { text: 'Right edges', run: function () { ST.align('right'); } },
        { text: 'Top edges', run: function () { ST.align('top'); } }, { text: 'Middles', run: function () { ST.align('cy'); } }, { text: 'Bottom edges', run: function () { ST.align('bottom'); } },
        '-', { text: 'Space out across', run: function () { ST.align('distx'); } }, { text: 'Space out down', run: function () { ST.align('disty'); } }
      ]);
    } }));
    var zoom = document.getElementById('vzoom'); zoom.innerHTML = '';
    zoom.appendChild(el('button', { class: 'icon', text: '−', onclick: function () { self.zoomBy(1 / 1.25); } }));
    zoom.appendChild(el('button', { class: 'icon', text: '⤢', title: 'Fit', onclick: function () { self.fit(); } }));
    zoom.appendChild(el('button', { class: 'icon', text: '＋', onclick: function () { self.zoomBy(1.25); } }));
  };

  ST.View2D = View2D;
}());
