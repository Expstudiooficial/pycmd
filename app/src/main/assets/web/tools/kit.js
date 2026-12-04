/* Shared by the four tool tabs (Calculator, Timers, Paint, Journal): look, storage, saving, toast. */
(function () {
  var css = ':root{--k-bg:var(--bg,#0b0f0c);--k-fg:var(--fg,#e6ede7);--k-sur:var(--surface,#121915);--k-hi:var(--surface-high,#1a231e);--k-line:var(--outline,#26332b);--k-mut:var(--muted,#8b9a90);--k-acc:var(--accent,#5fd38d);--k-on:var(--on-accent,#04140a);--k-bad:var(--danger,#e8635f)}' +
    '*{box-sizing:border-box}html,body{margin:0;background:var(--k-bg);color:var(--k-fg);font:14px/1.45 system-ui,"Segoe UI",Roboto,sans-serif}' +
    'button,input,select,textarea{font:inherit;color:inherit}button{background:var(--k-hi);border:1px solid var(--k-line);border-radius:10px;padding:7px 12px;cursor:pointer}' +
    'button:hover{border-color:var(--k-acc)}button.p,button.on{background:var(--k-acc);color:var(--k-on);border-color:var(--k-acc);font-weight:600}button.bad{color:var(--k-bad)}' +
    'input,select,textarea{background:var(--k-bg);border:1px solid var(--k-line);border-radius:9px;padding:7px 9px;min-width:0}input:focus,textarea:focus{outline:none;border-color:var(--k-acc)}' +
    '.wrap{max-width:900px;margin:0 auto;padding:12px}.card{background:var(--k-sur);border:1px solid var(--k-line);border-radius:14px;padding:12px;margin-bottom:12px}' +
    '.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.grow{flex:1;min-width:0}.mut{color:var(--k-mut);font-size:12px}h2{margin:0 0 8px;font-size:16px}' +
    '.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px}.toast{position:fixed;left:50%;bottom:18px;transform:translateX(-50%);background:#1d2530;color:#fff;padding:8px 14px;border-radius:10px;z-index:9}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
  var t = 0;
  window.PT = {
    get: function (k, d) { try { var v = localStorage.getItem('pt.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem('pt.' + k, JSON.stringify(v)); } catch (e) {} },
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
    beep: function (f, s) { try { var A = window.AudioContext || window.webkitAudioContext, c = PT._a || (PT._a = new A()), o = c.createOscillator(), g = c.createGain(); o.frequency.value = f || 880; g.gain.setValueAtTime(.3, c.currentTime); g.gain.exponentialRampToValueAtTime(.001, c.currentTime + (s || .4)); o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + (s || .4)); } catch (e) {} },
    el: function (h) { var d = document.createElement('div'); d.innerHTML = h.trim(); return d.firstChild; },
    esc: function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  };
}());
