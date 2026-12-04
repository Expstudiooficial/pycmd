/* Creator <-> PyCmd. Both Creator pages (creator.html = Basic, studio.html =
   Advanced) talk to the app only through window.PC:
     Android: window.PyCreatorNative (a @JavascriptInterface; JSON text in and out)
     PC:      window.PyCreator, put on the page by the Windows app
     A plain browser (tests, a downloaded copy): a stand-in kept in localStorage. */
(function () {
  'use strict';
  var started = Date.now();
  // Android: the bridge answers only with the token the app gives the main page
  // (games and previews run in frames, which never get it).
  function native() { return window.PyCreatorNative && window.__pcToken ? window.PyCreatorNative : null; }
  var ready = new Promise(function (done) {
    (function wait() {
      if (window.PyCreator || native() || Date.now() - started > (window.PyCreatorNative ? 15000 : 4000)) return done();
      setTimeout(wait, 40);
    })();
  });

  // ---- the stand-in: enough of the app for the pages to work in a browser
  function store(key, value) {
    try {
      if (value === undefined) return JSON.parse(localStorage.getItem('pc.' + key) || 'null');
      localStorage.setItem('pc.' + key, JSON.stringify(value));
    } catch (e) { return null; }
    return value;
  }
  function local(name, p) {
    var games = store('games') || {};
    var settings = store('settings') || { mode: 'basic', save_to: 'device' };
    if (name === 'settings') { Object.assign(settings, p.set || {}); store('settings', settings); return { ok: true, settings: settings }; }
    if (name === 'games') {
      return { ok: true, cloud_limit: 460800, folder: 'creator', save_to: settings.save_to || 'device',
        cloud: { signed_in: false, games: [], used: 0 },
        games: Object.keys(games).map(function (k) { var g = games[k]; return { name: k, where: 'device', mode: g.mode, saved: g.saved || 0, bytes: JSON.stringify(g).length, path: 'creator/' + k + '.pcgame' }; })
          .sort(function (a, b) { return b.saved - a.saved; }) };
    }
    if (name === 'game_save') {
      if (p.where === 'cloud') return { ok: false, error: 'Cloud storage needs the PyCmd app and an account.' };
      var g = p.game; g.name = String(p.name || g.name || 'game').replace(/[^A-Za-z0-9 _.-]/g, '').trim() || 'game';
      g.saved = Math.floor(Date.now() / 1000); games[g.name] = g;
      try { store('games', games); } catch (e) { return { ok: false, error: 'This browser is out of room.' }; }
      return { ok: true, where: 'device', name: g.name, bytes: JSON.stringify(g).length, path: 'creator/' + g.name + '.pcgame' };
    }
    if (name === 'game_load') { var x = games[p.name]; return x ? { ok: true, game: x } : { ok: false, error: 'There is no game called ' + p.name + '.' }; }
    if (name === 'game_delete') { delete games[p.name]; store('games', games); return { ok: true }; }
    if (name === 'game_rename') { if (!games[p.name] || games[p.to]) return { ok: false, error: 'Nothing to rename.' }; games[p.to] = games[p.name]; games[p.to].name = p.to; delete games[p.name]; store('games', games); return { ok: true, name: p.to }; }
    if (name === 'game_export') {
      var a = document.createElement('a'); a.download = (p.name || 'game') + '.html';
      a.href = URL.createObjectURL(new Blob([p.html], { type: 'text/html' })); a.click();
      return { ok: true, path: a.download, bytes: p.html.length };
    }
    if (name === 'cloud_usage') return { ok: true, signed_in: false, used: 0, limit: 460800, games: [] };
    return { ok: false, error: 'Open Creator in the PyCmd app for this.' };
  }

  function call(name, payload) {
    payload = payload || {};
    return ready.then(function () {
      if (window.PyCreator) return window.PyCreator.call(name, payload);
      if (native()) return JSON.parse(native().call(window.__pcToken, name, JSON.stringify(payload)));
      return local(name, payload);
    }).then(function (r) { return r || {}; }, function (e) { return { ok: false, error: String(e && e.message || e) }; });
  }

  /* A file shipped with the app's web pages, as text (e.g. 'lib/three.min.js'),
     for building an exported game that works on its own. */
  function asset(path) {
    return ready.then(function () {
      if (window.PyCreator && window.PyCreator.asset) return window.PyCreator.asset(path);
      if (native() && native().asset) return native().asset(window.__pcToken, 'web/' + path);
      return fetch(path).then(function (r) { if (!r.ok) throw new Error(path + ': ' + r.status); return r.text(); });
    });
  }

  function open(path) {
    if (window.PyCreator && window.PyCreator.open) return window.PyCreator.open(path);
    if (native() && native().open) return native().open(window.__pcToken, path);
  }

  window.PC = { ready: ready, call: call, asset: asset, open: open,
    host: function () { return window.PyCreator ? 'pc' : native() ? 'android' : 'browser'; } };
}());
