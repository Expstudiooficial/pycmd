/* Creator Studio - the 3D scene view (three.js): orbit, pan and zoom; select
   by tapping; move, lift, turn and scale by dragging; the on-screen (HUD)
   objects of a 3D game drawn over it. */
(function () {
  'use strict';
  var S = window.PyStudio, ST = window.ST, el = ST.el, THREE = window.THREE;

  function View3D(host) {
    var self = this;
    this.host = host;
    this.ok = !!THREE;
    if (!this.ok) { host.appendChild(el('div', { class: 'note pad', text: '3D needs three.js, which did not load.' })); return; }
    this.canvas = el('canvas', {}); host.insertBefore(this.canvas, host.firstChild);
    this.hud = el('canvas', { style: 'pointer-events:none' }); host.insertBefore(this.hud, this.canvas.nextSibling);
    try { this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: (window.devicePixelRatio || 1) < 1.75, powerPreference: 'high-performance' }); }
    catch (e) { this.ok = false; this.note = el('div', { class: 'note pad', text: 'This device cannot draw 3D (WebGL is off).' }); host.appendChild(this.note); return; }
    this.renderer.shadowMap.enabled = true; this.renderer.shadowMap.autoUpdate = false;   // the shadow map is redrawn only when an object changed (see sync)
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.05, 2000);
    this.orbit = { yaw: 0.7, pitch: 0.5, dist: 14, t: new THREE.Vector3(0, 0.5, 0) };
    this.meshes = {}; this.images = {}; this.pointers = {}; this.lost = false;
    this.loadImages();
    this.build();
    this.onResize = function () { self.draw(); };
    window.addEventListener('resize', this.onResize);
    if (window.ResizeObserver) { this.ro = new ResizeObserver(function () { self.draw(); }); this.ro.observe(host); } // the dock can resize it without a window resize
    // a phone can take the GL context away (another app, memory): keep the page, draw again when it is back
    this.canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); self.lost = true; });
    this.canvas.addEventListener('webglcontextrestored', function () { self.lost = false; self.noDispose = true; self.draw(true); self.noDispose = false; });
    this.bind();
    this.draw();
  }
  var V = View3D.prototype;
  function disp(o) { var p = ST.pose && ST.pose[o.id]; if (!p) return o; var c = Object.assign({}, o); for (var k in p) c[k] = p[k]; return c; }

  /* Pictures are kept between rebuilds (a fresh Image is not loaded yet, so a texture made from it stays blank). */
  V.loadImages = function () {
    var self = this, want = {};
    (ST.game.assets || []).forEach(function (a) {
      if (a.type !== 'image') return; want[a.id] = 1;
      var have = self.images[a.id]; if (have && have._src === a.data) return;
      var img = new Image(); img._src = a.data; img.onload = function () { if (!self.dead) self.draw(true); }; img.src = a.data; self.images[a.id] = img;
    });
    for (var k in this.images) if (!want[k]) delete this.images[k];
  };
  function disposeObj(root) {
    root.traverse(function (n) {
      if (n.geometry && n.geometry.dispose) n.geometry.dispose();
      if (n.shadow && n.shadow.dispose) n.shadow.dispose();
      var m = n.material; if (m) (Array.isArray(m) ? m : [m]).forEach(function (x) { if (x.map && x.map.dispose) x.map.dispose(); if (x.dispose) x.dispose(); });
    });
  }
  V.free = function (obj) { if (!this.noDispose) disposeObj(obj); };
  V.size = function () { var r = this.host.getBoundingClientRect(); return { w: Math.max(1, r.width), h: Math.max(1, r.height) }; };
  V.build = function () {
    var sc = ST.scene(), world = new THREE.Scene();
    if (this.world) { this.free(this.world); if (this.world.children.length) this.world.remove.apply(this.world, this.world.children.slice()); }
    world.background = new THREE.Color(sc.sky || '#87b5e8');
    if (sc.fog > 0) world.fog = new THREE.Fog(sc.sky || '#87b5e8', 5, 5 + 200 / sc.fog);
    world.add(new THREE.HemisphereLight('#ffffff', sc.groundColor || '#445533', sc.ambient == null ? 0.8 : +sc.ambient));
    var sun = new THREE.DirectionalLight('#ffffff', sc.sun == null ? 1.6 : +sc.sun);
    sun.position.set(8, 14, 6); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
    var cam = sun.shadow.camera; cam.left = -25; cam.right = 25; cam.top = 25; cam.bottom = -25;
    world.add(sun);
    if (sc.floor !== false) {
      var floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ color: sc.floorColor || '#6aa84f', roughness: 0.95 }));
      floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.userData.floor = true; world.add(floor);
    }
    var grid = new THREE.GridHelper(40, 40, 0x335544, 0x223322); grid.position.y = 0.002; grid.material.transparent = true; grid.material.opacity = 0.5;
    grid.visible = ST.settings.grid !== false; world.add(grid); this.grid = grid;
    this.world = world; this.meshes = {}; this.boxes = []; this.sig = null;
  };
  V.sync = function () {
    var self = this, sc = ST.scene(), seen = {};
    sc.objects.forEach(function (o) {
      if (!S.is3D(o)) return;
      seen[o.id] = 1;
      var m = self.meshes[o.id];
      if (!m || m.userData.type !== o.type) { if (m) { self.world.remove(m); self.free(m); } m = S.mesh3D(THREE, o, self.images); m.userData.type = o.type; m.userData.id = o.id; self.world.add(m); self.meshes[o.id] = m; }
      var d = disp(o), show = Object.assign({}, d, { _editor: true });
      if (d.visible === false) { show.visible = true; show.opacity = 0.25; }
      S.sync3D(THREE, m, show, d.text, self.images);
    });
    // the shadows only need drawing again when something that casts one moved, turned, changed size or was shown or hidden
    var sig = 0, n = 0;
    sc.objects.forEach(function (o0) { if (S.is3D(o0)) { var o = disp(o0); n++; sig += (+o.x || 0) * 1.3 + (+o.y || 0) * 1.7 + (+o.z || 0) * 1.9 + (+o.ry || 0) * 0.31 + (+o.rx || 0) * 0.37 + (+o.rz || 0) * 0.41 + ((+o.w || 1) * (o.sx == null ? 1 : o.sx)) * 2.3 + ((+o.h || 1) * (o.sy == null ? 1 : o.sy)) * 2.9 + ((+o.d || 1) * (o.sz == null ? 1 : o.sz)) * 3.1 + (o.visible === false ? 1000 : 0) + n * 0.001; } });
    sig = sig + '|' + n + '|' + Object.keys(this.meshes).length;
    if (sig !== this.sig) { this.sig = sig; this.renderer.shadowMap.needsUpdate = true; }
    for (var id in this.meshes) if (!seen[id]) { this.world.remove(this.meshes[id]); this.free(this.meshes[id]); delete this.meshes[id]; }
    this.boxes.forEach(function (b) { self.world.remove(b); if (!self.noDispose) { b.geometry.dispose(); b.material.dispose(); } }); this.boxes = [];
    ST.selected().forEach(function (o) {
      var m = self.meshes[o.id]; if (!m) return;
      var b = new THREE.BoxHelper(m, 0x5fd38d); self.world.add(b); self.boxes.push(b);
    });
  };
  V.place = function () {
    var o = this.orbit, cp = Math.cos(o.pitch);
    this.camera.position.set(o.t.x + Math.sin(o.yaw) * cp * o.dist, o.t.y + Math.sin(o.pitch) * o.dist, o.t.z + Math.cos(o.yaw) * cp * o.dist);
    this.camera.lookAt(o.t);
  };
  V.draw = function (rebuild) {
    if (!this.ok || this.dead) return;
    var self = this;
    if (rebuild) { this.loadImages(); this.build(); }
    if (this.raf) return;
    this.raf = requestAnimationFrame(function () {
      self.raf = 0;
      if (self.dead || self.lost) return;
      var s = self.size(), dpr = ST.dpr();
      if (self.sz !== s.w + 'x' + s.h + '@' + dpr) { self.sz = s.w + 'x' + s.h + '@' + dpr; self.renderer.setPixelRatio(dpr); self.renderer.setSize(s.w, s.h, false); } // resizing clears the buffer: only when it changed
      self.camera.aspect = s.w / s.h; self.camera.updateProjectionMatrix();
      self.place(); self.sync();
      self.renderer.render(self.world, self.camera);
      self.drawHud(s, dpr);
      var hint = document.getElementById('vhint');
      if (hint) { var ht = (ST.sel.length ? ST.sel.length + ' selected · ' : '') + 'tool: ' + (ST.settings.tool3 || 'move') + ' · drag empty space to look around · ' + (ST.coarse() ? 'two fingers pan and zoom' : 'right-drag pans · wheel zooms'); if (hint.textContent !== ht) hint.textContent = ht; }
    });
  };
  /* The 2D things of a 3D game (score, buttons) sit on the screen, over the world. */
  V.frame = function (s) { var g = ST.game, k = Math.min(s.w / g.width, s.h / g.height) * 0.96; return { k: k, x: (s.w - g.width * k) / 2, y: (s.h - g.height * k) / 2 }; };
  V.drawHud = function (s, dpr) {
    var c = this.hud, ctx = c.getContext('2d'), g = ST.game, f = this.frame(s), self = this;
    if (c.width !== Math.round(s.w * dpr) || c.height !== Math.round(s.h * dpr)) { c.width = Math.round(s.w * dpr); c.height = Math.round(s.h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, s.w, s.h);
    var flat = ST.scene().objects.filter(function (o) { return !S.is3D(o); });
    if (!flat.length) return;
    ctx.save(); ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.setLineDash([5, 4]); ctx.strokeRect(f.x, f.y, g.width * f.k, g.height * f.k); ctx.restore();
    ctx.save(); ctx.translate(f.x, f.y); ctx.scale(f.k, f.k);
    flat.forEach(function (o) { var d = disp(o); S.draw2D(ctx, d, self.images, d.text); });
    ctx.restore();
    ctx.strokeStyle = '#5fd38d'; ctx.lineWidth = 1.5;
    ST.selected().filter(function (o) { return !S.is3D(o); }).forEach(function (o) {
      o = disp(o);
      var w = (o.w || 0) * Math.abs(o.sx == null ? 1 : o.sx) * f.k, h = (o.h || 0) * Math.abs(o.sy == null ? 1 : o.sy) * f.k;
      ctx.strokeRect(f.x + o.x * f.k - w / 2, f.y + o.y * f.k - h / 2, w, h);
    });
  };
  V.hitHud = function (px, py) {
    var s = this.size(), f = this.frame(s), x = (px - f.x) / f.k, y = (py - f.y) / f.k, list = ST.scene().objects.filter(function (o) { return !S.is3D(o); });
    for (var i = list.length - 1; i >= 0; i--) {
      var o = list[i], d = disp(o), w = (d.w || 0) * Math.abs(d.sx == null ? 1 : d.sx) / 2, h = (d.h || 0) * Math.abs(d.sy == null ? 1 : d.sy) / 2;
      if (Math.abs(x - d.x) <= w && Math.abs(y - d.y) <= h) return { o: o, x: x, y: y, f: f };
    }
    return null;
  };
  V.pick = function (px, py) {
    var s = this.size(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(px / s.w * 2 - 1, -(py / s.h) * 2 + 1), this.camera);
    var list = [], self = this;
    for (var id in this.meshes) list.push(this.meshes[id]);
    var hits = ray.intersectObjects(list, true);
    for (var i = 0; i < hits.length; i++) {
      var m = hits[i].object; while (m && !m.userData.id) m = m.parent;
      var o = m && ST.obj(m.userData.id);
      if (o && !o.locked) return { o: o, point: hits[i].point };
    }
    void self; return null;
  };
  V.rayPlane = function (px, py, y) {
    var s = this.size(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(px / s.w * 2 - 1, -(py / s.h) * 2 + 1), this.camera);
    var hit = new THREE.Vector3();
    return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), hit) ? hit : null;
  };
  V.center = function () { if (!this.ok) return { x: 0, y: 0, z: 0 }; var t = this.orbit.t; return { x: ST.round(t.x, 1), y: 0, z: ST.round(t.z, 1) }; };
  V.focus = function (o) { if (!this.ok || !o || !S.is3D(o)) return; o = disp(o); this.orbit.t.set(o.x || 0, o.y || 0, o.z || 0); this.orbit.dist = Math.max(3, (Math.max(o.w || 1, o.h || 1, o.d || 1)) * 4); this.draw(); };
  V.fit = function () { if (!this.ok) return; this.orbit = { yaw: 0.7, pitch: 0.5, dist: 14, t: new THREE.Vector3(0, 0.5, 0) }; this.draw(true); };
  V.view = function (which) {
    if (!this.ok) return;
    var o = this.orbit;
    if (which === 'top') { o.pitch = 1.55; o.yaw = 0; } else if (which === 'front') { o.pitch = 0.05; o.yaw = 0; }
    else if (which === 'side') { o.pitch = 0.05; o.yaw = Math.PI / 2; } else { o.pitch = 0.5; o.yaw = 0.7; }
    this.draw();
  };
  V.saveCamera = function () {
    if (!this.ok) return;
    this.place(); // the camera sits where the orbit says, even if nothing was drawn since it moved
    var p = this.camera.position, t = this.orbit.t, sc = ST.scene();
    ST.change(function () { sc.camera = Object.assign(sc.camera || {}, { x: ST.round(p.x, 2), y: ST.round(p.y, 2), z: ST.round(p.z, 2), tx: ST.round(t.x, 2), ty: ST.round(t.y, 2), tz: ST.round(t.z, 2) }); });
    ST.toast('The game starts with the camera here (unless it follows something).');
  };
  V.destroy = function () {
    this.dead = true; if (this.stop) this.stop();
    if (this.canvas) this.canvas.remove(); if (this.hud) this.hud.remove(); if (this.note) this.note.remove();
    if (!this.ok) return;
    window.removeEventListener('resize', this.onResize);
    if (this.ro) this.ro.disconnect();
    if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0;
    if (this.world) this.free(this.world);
    this.renderer.dispose();
    try { this.renderer.forceContextLoss(); } catch (e) {} // phones allow only a few GL contexts at once
  };
  V.nudge = function (dx, dy) {
    var list = ST.selected().filter(function (o) { return !o.locked; }); if (!list.length) return false;
    var step = dx || dy ? 0.1 : 0, rec = recording();
    // one step: 0.1 (shift: 1) in the world; the on-screen things move by pixels. While recording, a nudge is a key.
    ST.change(function () {
      list.forEach(function (o) {
        var d = disp(o), nx, ny, kx = 'x', ky;
        if (S.is3D(o)) { nx = ST.round((d.x || 0) + Math.sign(dx) * step * (Math.abs(dx) > 1 ? 10 : 1), 2); ny = ST.round((d.z || 0) + Math.sign(dy) * step * (Math.abs(dy) > 1 ? 10 : 1), 2); ky = 'z'; }
        else { nx = d.x + dx; ny = d.y + dy; ky = 'y'; }
        if (rec) { ST.animator.keyAt(o, kx, nx); ST.animator.keyAt(o, ky, ny); } else { o[kx] = nx; o[ky] = ny; }
      });
    }, ['view', 'inspector', 'anim']);
    return true;
  };
  function recording() { return ST.animator && ST.animator.recording(); }
  V.write = function (o, key, v) {
    if (recording()) { ST.pose = ST.pose || {}; (ST.pose[o.id] = ST.pose[o.id] || {})[key] = v; }
    else { o[key] = v; var pp = ST.pose && ST.pose[o.id]; if (pp && key in pp) pp[key] = v; } // an animated value would hide the drag otherwise
  };
  /* keys to write when a drag ends: [id, prop, value it had at the start]; only what really moved is keyed */
  V.keyList = function (objs, props) { var out = []; objs.forEach(function (o) { var d = disp(o); props.forEach(function (p) { out.push([o.id, p, d[p]]); }); }); return out; };
  V.finish = function (keys) {
    if (recording()) {
      keys = keys.filter(function (k) { var p = ST.pose && ST.pose[k[0]]; return p && k[1] in p && p[k[1]] !== k[2]; });
      if (!keys.length) { ST.redraw(); return; }
      ST.change(function () { keys.forEach(function (k) { var o = ST.obj(k[0]); if (o) ST.animator.keyAt(o, k[1], ST.pose[k[0]][k[1]]); }); }, ['inspector', 'anim', 'view']);
    } else ST.touched(['inspector', 'view', 'anim']);
  };

  V.bind = function () {
    var self = this, c = this.canvas, drag = null, press = null;
    this.stop = function () { clearTimeout(press); drag = null; self.pointers = {}; };
    /* a drag that is cut short (second finger, cancel) still keeps what it already did */
    function commit(d) {
      if (!d) return;
      if (d.kind === 'hud' && d.changed) self.finish(d.keys || []);
      else if (d.list && d.changed) self.finish(self.dragKeys || []);
    }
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
      if (ids.length > 2) return;
      if (ids.length === 2) {
        clearTimeout(press); commit(drag);
        var a = self.pointers[ids[0]], b = self.pointers[ids[1]];
        drag = { kind: 'pinch', d0: Math.hypot(a.x - b.x, a.y - b.y), dist: self.orbit.dist, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, t: self.orbit.t.clone() };
        return;
      }
      var hud = self.hitHud(p.x, p.y);
      if (hud && e.button === 0) {
        if (e.shiftKey || e.ctrlKey || e.metaKey) return ST.select(hud.o.id, true);
        if (ST.sel.indexOf(hud.o.id) < 0) ST.select(hud.o.id);
        if (hud.o.locked) return;
        var hd0 = disp(hud.o);
        drag = { kind: 'hud', o: hud.o, x0: hd0.x, y0: hd0.y, px: hud.x, py: hud.y, f: hud.f, changed: false, sx: p.x, sy: p.y, keys: self.keyList([hud.o], ['x', 'y']) };
        return;
      }
      if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey && !self.pick(p.x, p.y))) {
        if (e.button === 1) e.preventDefault();
        // a right click that does not move opens the object menu, like in the 2D view
        drag = { kind: 'pan', sx: p.x, sy: p.y, t: self.orbit.t.clone(), menu: e.button === 2 ? (self.pick(p.x, p.y) || {}).o || null : null, tap: e.button === 2 }; return;
      }
      var hit = self.pick(p.x, p.y), tool = ST.settings.tool3 || 'move';
      if (hit) {
        if (e.shiftKey || e.ctrlKey || e.metaKey) { ST.select(hit.o.id, true); return; }
        if (ST.sel.indexOf(hit.o.id) < 0) ST.select(hit.o.id);
        var list = ST.selected().filter(function (o) { return S.is3D(o) && !o.locked; });
        var start = list.map(function (o) { var d = disp(o); return { o: o, x: d.x, y: d.y, z: d.z, ry: d.ry || 0, sx: d.sx == null ? 1 : d.sx, sy: d.sy == null ? 1 : d.sy, sz: d.sz == null ? 1 : d.sz }; });
        if (!start.length) { if (e.pointerType !== 'mouse') press = setTimeout(function () { ST.objMenu(e.clientX, e.clientY); }, 550); return; }
        var y = disp(hit.o).y;
        drag = { kind: tool, list: start, sx: p.x, sy: p.y, plane: y, p0: self.rayPlane(p.x, p.y, y), changed: false };
        self.dragKeys = self.keyList(start.map(function (r) { return r.o; }), tool === 'move' ? ['x', 'z'] : tool === 'lift' ? ['y'] : tool === 'turn' ? ['ry'] : ['sx', 'sy', 'sz']);
        if (e.pointerType !== 'mouse') press = setTimeout(function () { if (drag && !drag.changed) { drag = null; ST.objMenu(e.clientX, e.clientY); } }, 550);
        return;
      }
      drag = { kind: 'orbit', sx: p.x, sy: p.y, yaw: self.orbit.yaw, pitch: self.orbit.pitch, tap: true };
    });
    c.addEventListener('pointermove', function (e) {
      if (!self.pointers[e.pointerId]) return;
      var p = local(e); self.pointers[e.pointerId] = p;
      if (!drag) return;
      var o = self.orbit;
      if (drag.kind === 'pinch') {
        var ids = Object.keys(self.pointers); if (ids.length < 2) return;
        var a = self.pointers[ids[0]], b = self.pointers[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y);
        o.dist = Math.max(1, Math.min(300, drag.dist * drag.d0 / Math.max(1, d)));
        var mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; panBy(mid.x - drag.mid.x, mid.y - drag.mid.y, drag.t);
        self.draw(); return;
      }
      if (drag.kind === 'orbit') {
        if (Math.hypot(p.x - drag.sx, p.y - drag.sy) > 4) drag.tap = false;
        o.yaw = drag.yaw - (p.x - drag.sx) * 0.008; o.pitch = Math.max(-0.2, Math.min(1.56, drag.pitch + (p.y - drag.sy) * 0.008));
        self.draw(); return;
      }
      if (drag.kind === 'pan') { if (Math.hypot(p.x - drag.sx, p.y - drag.sy) > 4) drag.tap = false; panBy(p.x - drag.sx, p.y - drag.sy, drag.t); self.draw(); return; }
      if (drag.kind === 'hud') {
        if (!drag.changed && Math.hypot(p.x - drag.sx, p.y - drag.sy) < 4) return;
        var hx = (p.x - drag.f.x) / drag.f.k, hy = (p.y - drag.f.y) / drag.f.k;
        if (!drag.changed && !recording()) ST.remember();
        drag.changed = true; self.write(drag.o, 'x', Math.round(drag.x0 + hx - drag.px)); self.write(drag.o, 'y', Math.round(drag.y0 + hy - drag.py)); self.draw(); return;
      }
      if (!drag.changed && Math.hypot(p.x - drag.sx, p.y - drag.sy) < 4) return;
      if (!drag.changed) { clearTimeout(press); if (!recording()) ST.remember(); }
      drag.changed = true;
      var snap = function (v) { return ST.settings.snap ? Math.round(v * 2) / 2 : ST.round(v, 2); };
      if (drag.kind === 'move') {
        var q = self.rayPlane(p.x, p.y, drag.plane); if (!q || !drag.p0) return;
        drag.list.forEach(function (r) { self.write(r.o, 'x', snap(r.x + q.x - drag.p0.x)); self.write(r.o, 'z', snap(r.z + q.z - drag.p0.z)); });
      } else if (drag.kind === 'lift') {
        var dy = -(p.y - drag.sy) * o.dist / 400;
        drag.list.forEach(function (r) { self.write(r.o, 'y', snap(r.y + dy)); });
      } else if (drag.kind === 'turn') {
        var da = (p.x - drag.sx) * 0.6;
        drag.list.forEach(function (r) { var v = r.ry + da; if (ST.settings.snap || e.shiftKey) v = Math.round(v / 15) * 15; self.write(r.o, 'ry', ST.round(v, 1)); });
      } else if (drag.kind === 'scale') {
        var k = Math.max(0.05, 1 + (p.x - drag.sx - (p.y - drag.sy)) / 200);
        drag.list.forEach(function (r) { self.write(r.o, 'sx', ST.round(r.sx * k, 3)); self.write(r.o, 'sy', ST.round(r.sy * k, 3)); self.write(r.o, 'sz', ST.round(r.sz * k, 3)); });
      }
      self.draw();
    });
    function panBy(dx, dy, from) {
      var o = self.orbit, k = o.dist / 600, right = new THREE.Vector3(Math.cos(o.yaw), 0, -Math.sin(o.yaw)), fwd = new THREE.Vector3(-Math.sin(o.yaw), 0, -Math.cos(o.yaw));
      o.t.copy(from).addScaledVector(right, -dx * k).addScaledVector(fwd, dy * k);
    }
    function end(e) {
      clearTimeout(press); delete self.pointers[e.pointerId];
      if (!drag) return;
      var d = drag; drag = null;
      if (e.type === 'pointercancel') { commit(d); self.draw(); return; }
      if (d.kind === 'orbit' && d.tap) ST.select([]);
      if (d.kind === 'pan' && d.tap && e.button === 2) {
        if (d.menu) { if (ST.sel.indexOf(d.menu.id) < 0) ST.select(d.menu.id); ST.objMenu(e.clientX, e.clientY); }
      }
      commit(d);
    }
    c.addEventListener('pointerup', end); c.addEventListener('pointercancel', end);
    c.addEventListener('wheel', function (e) { e.preventDefault(); self.orbit.dist = Math.max(1, Math.min(300, self.orbit.dist * Math.pow(1.0012, e.deltaY))); self.draw(); }, { passive: false });
    c.addEventListener('dblclick', function (e) { var p = local(e), hit = self.pick(p.x, p.y); if (hit) self.focus(hit.o); });
  };
  V.toolbar = function (bar) {
    var self = this;
    bar.innerHTML = '';
    [['move', '✥', 'Move along the ground (G)'], ['lift', '↕', 'Lift up and down'], ['turn', '⟳', 'Turn (R)'], ['scale', '⤡', 'Scale (S)']].forEach(function (t) {
      bar.appendChild(el('button', { class: 'icon' + ((ST.settings.tool3 || 'move') === t[0] ? ' on' : ''), text: t[1], title: t[2], onclick: function () { ST.settings.tool3 = t[0]; ST.saveSettings(); self.toolbar(bar); self.draw(); } }));
    });
    bar.appendChild(el('span', { class: 'sep' }));
    bar.appendChild(el('button', { class: 'primary', text: '＋ Add', onclick: function (e) { ST.addMenu(e.currentTarget); } }));
    bar.appendChild(el('span', { class: 'sep' }));
    bar.appendChild(el('button', { class: 'icon' + (ST.settings.grid !== false ? ' on' : ''), text: '#', title: 'Grid', onclick: function () { ST.settings.grid = ST.settings.grid === false; ST.saveSettings(); if (self.grid) self.grid.visible = ST.settings.grid !== false; self.toolbar(bar); self.draw(); } }));
    bar.appendChild(el('button', { class: 'icon' + (ST.settings.snap ? ' on' : ''), text: '🧲', title: 'Snap to half units and 15°', onclick: function () { ST.settings.snap = !ST.settings.snap; ST.saveSettings(); self.toolbar(bar); } }));
    bar.appendChild(el('button', { class: 'icon ghost', text: '⬇', title: 'Drop onto the floor', onclick: function () {
      var l = ST.selected().filter(S.is3D); if (!l.length) return;
      ST.change(function () { l.forEach(function (o) { o.y = ST.round(Math.abs((o.h || 1) * (o.sy == null ? 1 : o.sy)) / 2, 3); }); });
    } }));
    bar.appendChild(el('button', { class: 'icon ghost', text: '⧉', title: 'Duplicate (Ctrl+D)', onclick: ST.duplicate }));
    bar.appendChild(el('button', { class: 'icon ghost', text: '🗑', title: 'Delete', onclick: function () { ST.remove(); } }));
    bar.appendChild(el('button', { class: 'ghost', text: 'View ▾', onclick: function (e) {
      ST.menuAt(e.currentTarget, [{ text: 'Angled', run: function () { self.view('angled'); } }, { text: 'From the top', run: function () { self.view('top'); } },
        { text: 'From the front', run: function () { self.view('front'); } }, { text: 'From the side', run: function () { self.view('side'); } },
        '-', { text: 'Look at the selection (F)', run: function () { var o = ST.one(); if (o) self.focus(o); } },
        { text: '📷 Game camera = this view', run: function () { self.saveCamera(); } }]);
    } }));
    var zoom = document.getElementById('vzoom'); zoom.innerHTML = '';
    zoom.appendChild(el('button', { class: 'icon', text: '−', onclick: function () { if (!self.ok) return; self.orbit.dist = Math.min(300, self.orbit.dist * 1.25); self.draw(); } }));
    zoom.appendChild(el('button', { class: 'icon', text: '⤢', title: 'Reset the view', onclick: function () { self.fit(); } }));
    zoom.appendChild(el('button', { class: 'icon', text: '＋', onclick: function () { if (!self.ok) return; self.orbit.dist = Math.max(1, self.orbit.dist / 1.25); self.draw(); } }));
  };

  ST.View3D = View3D;
}());
