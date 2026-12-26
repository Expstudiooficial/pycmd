/* Shared by the four tool tabs (Calculator, Timers, Paint, Journal): look, storage, saving, toast. */
(function () {
  var css = ':root{--k-bg:var(--bg,#0b0f0c);--k-fg:var(--fg,#e6ede7);--k-sur:var(--surface,#121915);--k-hi:var(--surface-high,#1a231e);--k-line:var(--outline,#26332b);--k-mut:var(--muted,#8b9a90);--k-acc:var(--accent,#5fd38d);--k-on:var(--on-accent,#04140a);--k-bad:var(--danger,#e8635f)}' +
    '[hidden]{display:none!important}*{box-sizing:border-box}html,body{margin:0;background:var(--k-bg);color:var(--k-fg);font:14px/1.45 system-ui,"Segoe UI",Roboto,sans-serif}' +
    'button,input,select,textarea{font:inherit;color:inherit}button{background:var(--k-hi);border:1px solid var(--k-line);border-radius:10px;padding:7px 12px;cursor:pointer}' +
    'button:hover{border-color:var(--k-acc)}button.p,button.on{background:var(--k-acc);color:var(--k-on);border-color:var(--k-acc);font-weight:600}button.bad{color:var(--k-bad)}' +
    'input,select,textarea{background:var(--k-bg);border:1px solid var(--k-line);border-radius:9px;padding:7px 9px;min-width:0}input:focus,textarea:focus{outline:none;border-color:var(--k-acc)}' +
    '.wrap{max-width:900px;margin:0 auto;padding:12px}.card{background:var(--k-sur);border:1px solid var(--k-line);border-radius:14px;padding:12px;margin-bottom:12px}' +
    '.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.grow{flex:1;min-width:0}.mut{color:var(--k-mut);font-size:12px}h2{margin:0 0 8px;font-size:16px}' +
    '.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}.toast{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:#1d2530;color:#fff;padding:8px 14px;border-radius:10px;z-index:9}' +
    /* motion: buttons press in, toasts spring up, focus glows - off with reduced motion */
    'button{transition:transform .16s cubic-bezier(.3,1.5,.5,1),background-color .2s,border-color .2s,color .2s,box-shadow .2s}button:active:not(:disabled){transform:scale(.95)}' +
    'input,select,textarea{transition:border-color .2s,box-shadow .2s}input:focus,textarea:focus,select:focus{box-shadow:0 0 0 3px color-mix(in srgb,var(--k-acc) 22%,transparent)}' +
    '.toast{box-shadow:0 10px 30px -8px rgba(0,0,0,.45);animation:kt-in .34s cubic-bezier(.2,.9,.3,1.25)}@keyframes kt-in{from{opacity:0;transform:translate(-50%,14px) scale(.94)}}' +
    /* a toast that can take it back (PT.undo) */
    '.undo{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);display:flex;gap:10px;align-items:center;width:max-content;max-width:calc(100% - 24px);background:#1d2530;color:#fff;padding:6px 6px 6px 14px;border-radius:12px;z-index:30;box-shadow:0 10px 30px -8px rgba(0,0,0,.45);animation:kt-in .34s cubic-bezier(.2,.9,.3,1.25)}' +
    '.undo span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.undo button{flex:none;min-height:40px;min-width:64px;background:#fff;color:#111;border-color:#fff;font-weight:700}body:has(.undo) .toast{bottom:80px}@media print{.undo{display:none!important}}' +
    '[data-pycmd-motion=reduced] *{animation:none!important;transition:none!important}@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var t = 0, mem = {}, dirty = {}, pushT = 0;
  function app(call, body, then) {
    try {
      if (window.PyToolNative && window.PyToolNative.agent) return then(JSON.parse(window.PyToolNative.agent(call, JSON.stringify(body))));
      if (window.PyTool && window.PyTool.agent) return window.PyTool.agent(call, body).then(then, function () { then(null); });
    } catch (e) {}
    then(null);
  }
  addEventListener('pagehide', function () { PT.flush(); });
  addEventListener('beforeunload', function () { PT.flush(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) PT.flush(); });
  window.PT = {
    get: function (k, d) { try { var v = mem.hasOwnProperty(k) ? mem[k] : localStorage.getItem('pt.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    /* Kept twice: in the page (fast) and by the app in a file (survives restarts - on Windows the page's own
       storage is new on every start). */
    set: function (k, v) {
      var text = v == null ? null : JSON.stringify(v);
      mem[k] = text; dirty[k] = 1;
      try { if (text == null) localStorage.removeItem('pt.' + k); else localStorage.setItem('pt.' + k, text); } catch (e) {}
      clearTimeout(pushT); pushT = setTimeout(PT.flush, 400);
    },
    flush: function () {
      clearTimeout(pushT); var keys = Object.keys(dirty); if (!keys.length) return;
      var items = {}; keys.forEach(function (k) { items[k] = mem[k]; }); dirty = {};
      app('store_put', { items: items }, function (r) { if (r && r.ok === false && r.error) { PT.toast(r.error); } });
    },
    /* Saves at once and says how it went: done(ok, error). In the app a Paint design is not also kept in the page's
       storage, which is far too small for them. */
    put: function (items, done) {
      var native = !!(window.PyToolNative || window.PyTool), sent = {}, full = false;
      Object.keys(items).forEach(function (k) {
        var v = items[k], text = v == null ? null : JSON.stringify(v);
        sent[k] = text; delete dirty[k];
        if (native && k.indexOf('paint.d.') === 0) { delete mem[k]; return; }
        mem[k] = text;
        try { if (text == null) localStorage.removeItem('pt.' + k); else localStorage.setItem('pt.' + k, text); } catch (e) { full = true; }
      });
      if (!native) return done(!full, full ? 'This browser is out of room.' : '');
      app('store_put', { items: sent }, function (r) { done(!!(r && r.ok), (r && r.error) || ''); });
    },
    /* One key, fresh from the app and not kept in the page: cb(text or null, whether the app answered). */
    read: function (k, cb) {
      if (!(window.PyToolNative || window.PyTool)) { var v = null; try { v = localStorage.getItem('pt.' + k); } catch (e) {} return cb(v, true); }
      app('store_get', { keys: [k] }, function (r) { var ok = !!(r && r.ok); cb(ok && r.data && r.data[k] != null ? r.data[k] : null, ok); });
    },
    /* From here on nothing new may run in this page: no <img onerror>, no added <script>, no javascript: link. The page's
       own code is already loaded and goes on working. Text that slips into HTML unescaped is then an ugly line, not a
       stranger's program with the app's powers. */
    lock: function () {
      var m = document.createElement('meta'); m.httpEquiv = 'Content-Security-Policy';
      m.content = "script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"; document.head.appendChild(m);
    },
    /* Runs the page once the app's copy is loaded (or after 2 s outside the app). */
    boot: function (fn) {
      var done = false, t0 = Date.now();
      function go(data) {
        if (done) return; done = true;
        if (data) Object.keys(data).forEach(function (k) { mem[k] = data[k]; try { localStorage.setItem('pt.' + k, data[k]); } catch (e) {} });
        PT.inApp = !!data;
        PT.lock();
        try { fn(); } catch (e) { console.error(e); }
      }
      (function wait() {
        if (window.PyToolNative || window.PyTool) return app('store_get', {}, function (r) { go(r && r.ok ? r.data || {} : {}); });
        if (Date.now() - t0 > 2000) return go(null);
        setTimeout(wait, 25);
      }());
    },
    /* Reads some keys again from the app's copy - another part of the app (the AI agent) may have
       changed them - and takes them into this page, except ones this page has unsaved changes to.
       cb(data): {key: JSON text} for the keys that exist, or null outside the app. */
    fresh: function (keys, cb) {
      if (!(window.PyToolNative || window.PyTool)) return cb(null);
      app('store_get', { keys: keys }, function (r) {
        var d = r && r.ok ? r.data || {} : null;
        if (d) Object.keys(d).forEach(function (k) { if (dirty[k]) return; mem[k] = d[k]; try { localStorage.setItem('pt.' + k, d[k]); } catch (e) {} });
        cb(d);
      });
    },
    /* Copies text and says so only when it worked: the clipboard can be refused in a WebView, then the old copy command. */
    copy: function (text) {
      var legacy = function () {
        var ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0';
        document.body.appendChild(ta); ta.select(); var ok = false; try { ok = document.execCommand('copy'); } catch (e) {} ta.remove();
        PT.toast(ok ? 'Copied' : 'Copying is blocked here - select the text and copy it yourself');
      };
      try { if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(text).then(function () { PT.toast('Copied'); }, legacy); } catch (e) {}
      legacy();
    },
    toast: function (m) { var e = document.querySelector('.toast'); if (!e) { e = document.createElement('div'); e.className = 'toast'; document.body.appendChild(e); } e.textContent = m; e.hidden = false; clearTimeout(t); t = setTimeout(function () { e.hidden = true; }, 2400); },
    /* Saves into the workspace (tools/<name>) in the app; downloads in a browser. data: text, or a data: URL */
    save: function (name, data) {
      var b64 = /^data:/.test(data), payload = b64 ? data.split(',')[1] : data;
      try {
        if (window.PyToolNative) { var r = JSON.parse(window.PyToolNative.save(name, payload, b64)); PT.toast(r.ok ? 'Saved in Files › ' + r.path : r.error); return; }
        if (window.PyTool) { window.PyTool.save(name, payload, b64).then(function (r) { PT.toast(r.ok ? 'Saved in Files › ' + r.path : r.error); }); return; }
      } catch (e) { PT.toast(String(e)); return; }
      var a = document.createElement('a'); a.download = name; a.href = b64 ? data : URL.createObjectURL(new Blob([data])); a.click();
    },
    /* A web page (e.g. where to get an API key) in the browser - the app's tool pages cannot follow links themselves. */
    open: function (url) {
      if (!/^https?:\/\//.test(String(url || ''))) return;
      try {
        if (window.PyToolNative && window.PyToolNative.open) { window.PyToolNative.open(url); return; }
        if (window.PyTool && window.PyTool.open) { window.PyTool.open(url); return; }
      } catch (e) { /* fall through */ }
      window.open(url, '_blank', 'noopener');
    },
    beep: function (f, s) { try { var A = window.AudioContext || window.webkitAudioContext, c = PT._a || (PT._a = new A()), o = c.createOscillator(), g = c.createGain(); o.frequency.value = f || 880; g.gain.setValueAtTime(.3, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + (s || .4)); o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + (s || .4)); } catch (e) {} },
    /* A toast with an Undo button. A newer one replaces it: what was deleted earlier is still in its bin. */
    undo: function (text, fn) {
      var old = document.querySelector('.undo'); if (old) old.remove();
      var e = document.createElement('div'), s = document.createElement('span'), b = document.createElement('button');
      e.className = 'undo'; e.setAttribute('role', 'status'); s.textContent = text; b.textContent = 'Undo';
      b.onclick = function () { e.remove(); fn(); };
      e.appendChild(s); e.appendChild(b); document.body.appendChild(e); setTimeout(function () { e.remove(); }, 8000);
    },
    /* Press-again for buttons that destroy: true on the second press, within 4 s. */
    sure: function (b) {
      if (b.dataset.sure) { clearTimeout(b._sure); delete b.dataset.sure; b.textContent = b._label; return true; }
      b._label = b.textContent; b.dataset.sure = 1; b.textContent = 'Press again';
      b._sure = setTimeout(function () { delete b.dataset.sure; b.textContent = b._label; }, 4000); return false;
    },
    /* What a "Recently deleted" bin may still hold: 30 days, 50 items, 3 MB, oldest out first. Items are
       {at, size}. The newest one stays however big it is, so that Undo never lies. */
    binTrim: function (list) {
      var keep = [], gone = [], total = 0, full = false, now = Date.now();
      list.slice().sort(function (a, b) { return b.at - a.at; }).forEach(function (it) {
        full = full || now - it.at > 30 * 864e5 || keep.length >= 50 || (keep.length > 0 && total + it.size > 3 * 1048576);
        if (full) gone.push(it); else { keep.push(it); total += it.size; }
      });
      return { keep: keep, gone: gone };
    },
    el: function (h) { var d = document.createElement('div'); d.innerHTML = h.trim(); return d.firstChild; },
    /* The day as the user's own clock has it: toISOString() is a day off in the evening or after midnight. */
    day: function (d) { d = d || new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); },
    esc: function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  };
}());
