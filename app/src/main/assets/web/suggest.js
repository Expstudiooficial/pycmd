/**
 * Word suggestions for the code editor.
 *
 * A row at the bottom of the page offers what the word being typed could be:
 * names in the file, the language's own words, and after a dot the members of
 * whatever stands in front of it. Everything happens in the page and offline,
 * so both apps have it without asking. `PyEditor.setSuggest(false)` turns it
 * off, and that is remembered.
 *
 * The word is always read from the text itself, never from key events: an
 * Android keyboard composes nearly every word and sends no usable keys.
 *
 * Python's module members come from lib/suggest_python.js, made by
 * tools/make_suggest_data.py.
 */
(function (global) {
  'use strict';

  var editor = global.PyEditor;
  var core = global.PyEditorCore;
  var highlighter = global.PyHighlight;
  var PYTHON = global.PySuggestPython || { modules: [], builtins: '', members: {} };
  var input = document.getElementById('input');
  var surface = document.getElementById('surface');
  var row = document.getElementById('suggest');
  if (!editor || !core || !row) {
    return;
  }

  var STORE = 'pycmd.suggest';
  var MOST = 12;
  var WORD_END = /[\p{L}\p{M}\p{N}_$\u200c\u200d]+$/u;
  var CSS_WORD_END = /[\p{L}\p{M}\p{N}_-]+$/u;
  var WORD_START = /^[\p{L}\p{M}\p{N}_$]/u;
  var IDENTIFIERS = /[\p{L}\p{N}_$][\p{L}\p{M}\p{N}_$\u200c\u200d]*/gu;
  var DASHED = /[\p{L}\p{N}_][\p{L}\p{M}\p{N}_-]*/gu;

  var enabled = true;
  try {
    enabled = global.localStorage.getItem(STORE) !== '0';
  } catch (error) {
    // No storage: on, for this visit.
  }

  var items = [];       // what the row offers now
  var chosen = 0;
  var explicit = false; // opened with Ctrl+Space: the arrows are the row's
  var shownFor = null;  // {start, end, value} the row was worked out for
  var pending = null;
  var taking = false;
  var replaced = null;  // {start, word} of the last word that was written over

  function language() {
    var name = highlighter.language();
    return name === 'clike' ? 'javascript' : name;
  }

  function words(list) {
    return list.split(' ').filter(Boolean);
  }

  // ------------------------------------------------------------- word lists

  var tableCache = Object.create(null);

  /** A generated table as {name: mark}, in the order it came in. */
  function table(packed, key) {
    var found = tableCache[key];
    if (!found) {
      found = tableCache[key] = new Map();
      words(packed || '').forEach(function (entry) {
        found.set(entry.slice(0, -1), entry.slice(-1));
      });
    }
    return found;
  }

  function members(key) {
    return Object.prototype.hasOwnProperty.call(PYTHON.members, key)
      ? table(PYTHON.members[key], 'm:' + key) : null;
  }

  var HTML_TAGS = words('div span a p img button input ul ol li h1 h2 h3 h4 h5 h6 head body html meta ' +
    'title link script style table tr td th thead tbody form label select option textarea canvas ' +
    'header footer nav main section article aside br hr strong em b i u small code pre blockquote ' +
    'video audio source iframe svg path figure figcaption details summary dialog template');
  var HTML_ATTRIBUTES = words('class id style href src alt type name value placeholder title width ' +
    'height for action method onclick oninput onchange disabled checked required charset content ' +
    'rel target role autofocus controls loop muted autoplay rows cols maxlength min max step');
  var CSS_COMMON = words('color background background-color display width height margin padding ' +
    'border border-radius font-size font-family font-weight text-align position top left right ' +
    'bottom flex flex-direction justify-content align-items gap grid grid-template-columns ' +
    'overflow opacity transform transition animation box-shadow cursor z-index max-width ' +
    'min-height line-height margin-top margin-bottom margin-left margin-right padding-top ' +
    'padding-left box-sizing text-decoration');
  var CSS_VALUES = words('none block inline inline-block flex grid absolute relative fixed sticky ' +
    'center left right bold normal auto hidden visible scroll pointer solid dashed transparent ' +
    'inherit column row wrap nowrap space-between space-around uppercase underline border-box ' +
    'white black red green blue yellow gray orange purple !important var() rgba() calc()');
  var cssProperties = null;

  /** The usual ones first, then whatever else this browser knows. */
  function allCssProperties() {
    if (!cssProperties) {
      var seen = new Set(CSS_COMMON);
      var style = document.documentElement.style;
      for (var key in style) {
        if (typeof style[key] === 'string' && !/^webkit|^css|[_-]/.test(key)) {
          seen.add(key.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }));
        }
      }
      cssProperties = Array.from(seen);
    }
    return cssProperties;
  }

  // JavaScript's own objects are asked what they have, here and now.
  var JS_NO_ARGUMENTS = new Set(words('pop shift toUpperCase toLowerCase trim reverse random now ' +
    'preventDefault stopPropagation'));
  var JS_HOSTS = {
    console: 'log error warn info table debug clear time timeEnd group groupEnd',
    document: 'getElementById querySelector querySelectorAll createElement addEventListener body ' +
      'head title getElementsByClassName getElementsByTagName createTextNode documentElement cookie',
    window: 'addEventListener innerWidth innerHeight setTimeout setInterval requestAnimationFrame ' +
      'localStorage location alert confirm prompt fetch scrollTo',
    localStorage: 'getItem setItem removeItem clear key length',
  };

  function jsMembers(name) {
    var found = new Map();
    if (Object.prototype.hasOwnProperty.call(JS_HOSTS, name)) {
      words(JS_HOSTS[name]).forEach(function (member) {
        var value = /^(body|head|title|cookie|documentElement|innerWidth|innerHeight|localStorage|location|length)$/.test(member);
        found.set(member, value ? '.' : '(');
      });
      return found;
    }
    var owner = { Math: Math, JSON: JSON, Object: Object, Array: Array, Number: Number,
      String: String, Date: Date, Promise: Promise,
      string: String.prototype, array: Array.prototype }[name];
    if (!owner) {
      return null;
    }
    Object.getOwnPropertyNames(owner).forEach(function (member) {
      if (/^(constructor|prototype|name|arguments|caller|__)/.test(member)) {
        return;
      }
      var described = Object.getOwnPropertyDescriptor(owner, member);
      var fn = typeof described.value === 'function';
      found.set(member, fn ? (JS_NO_ARGUMENTS.has(member) ? ')' : '(') : '.');
    });
    return found;
  }

  // --------------------------------------------- strings, comments and code

  var STR1 = '"(?:\\\\[^]|[^"\\\\\\n])*"?';
  var STR2 = "'(?:\\\\[^]|[^'\\\\\\n])*'?";
  var BLOCK = '\\/\\*[^]*?(?:\\*\\/|$)';
  var SLASHES = '\\/\\/[^\\n]*';
  var HASH = '#[^\\n]*';
  var lexers = Object.create(null);

  /** One pattern that finds only what is not code. */
  function lexer(name) {
    var parts;
    if (lexers[name]) {
      return lexers[name];
    }
    if (name === 'python') {
      parts = [HASH, '"""[^]*?(?:"""|$)', "'''[^]*?(?:'''|$)", STR1, STR2];
    } else if (name === 'javascript') {
      parts = [SLASHES, BLOCK, '`(?:\\\\[^]|[^`\\\\])*`?', STR1, STR2];
    } else if (name === 'go') {
      parts = [SLASHES, BLOCK, '`[^`]*`?', STR1, STR2];
    } else if (name === 'rust') {
      // A lone quote is a lifetime, not the start of a string.
      parts = [SLASHES, BLOCK, STR1, "'(?:\\\\.|[^'\\\\\\n])'"];
    } else if (name === 'c' || name === 'json') {
      parts = [SLASHES, BLOCK, STR1, STR2];
    } else if (name === 'css') {
      parts = [BLOCK, STR1, STR2];
    } else if (name === 'sql') {
      parts = ['--[^\\n]*', BLOCK, STR1, STR2];
    } else if (name === 'pycmd') {
      parts = [HASH, STR1, STR2];
    } else if (name === 'shell') {
      parts = ['(?<![$\\w{\\\\])#[^\\n]*', STR1, STR2];
    } else if (name === 'ini' || name === 'yaml' || name === 'toml') {
      parts = ['(?<![^\\s])#[^\\n]*', STR1, "(?<![\\p{L}])" + STR2];
    } else {
      return null;
    }
    lexers[name] = new RegExp(parts.join('|'), 'gu');
    return lexers[name];
  }

  function isComment(token) {
    var first = token.charAt(0);
    return first === '#' || first === '/' || (first === '-' && token.charAt(1) === '-');
  }

  /** 'code', 'comment' or 'string' at this place. */
  function stateAt(text, at, name) {
    var pattern = lexer(name);
    var match;
    if (!pattern) {
      return 'code';
    }
    pattern.lastIndex = 0;
    while ((match = pattern.exec(text)) !== null && match.index < at) {
      var token = match[0];
      var end = match.index + token.length;
      if (end < at) {
        continue;
      }
      if (isComment(token)) {
        var closed = token.length >= 4 && token.slice(-2) === '*/' && token.charAt(1) === '*';
        return end > at || !closed ? 'comment' : 'code';
      }
      var quote = token.charAt(0);
      var triple = token.length >= 3 && token.charAt(1) === quote && token.charAt(2) === quote;
      var width = triple ? 3 : 1;
      var ended = token.length >= width * 2 && token.slice(-width) === token.slice(0, width);
      if (end === at && ended) {
        return 'code';
      }
      // Inside the braces of an f-string it is code again.
      if (name === 'python' && /(?:^|[^\p{L}\p{N}_])(?:[fF][rR]?|[rR][fF])$/u.test(text.slice(Math.max(0, match.index - 3), match.index))) {
        var inside = text.slice(match.index + width, at).replace(/\{\{|\}\}/g, '');
        var open = inside.lastIndexOf('{');
        if (open > inside.lastIndexOf('}') && inside.indexOf(':', open) === -1) {
          return 'code';
        }
      }
      return 'string';
    }
    return 'code';
  }

  /** The same text with strings and comments turned to spaces, places kept. */
  function codeOnly(text, name) {
    var pattern = lexer(name);
    if (!pattern || name === 'css') {
      return pattern ? text.replace(pattern, function (t) { return isComment(t) ? t.replace(/[^\n]/g, ' ') : t; }) : text;
    }
    pattern.lastIndex = 0;
    return text.replace(pattern, function (token) {
      return token.replace(/[^\n]/g, ' ');
    });
  }

  // ----------------------------------------------------- the names in a file

  var index = null;     // {text, lang, names: Map, attributes: Map, self: Map}
  var indexTimer = null;

  function entryFor(map, name) {
    var entry = map.get(name);
    if (!entry) {
      entry = { count: 0, at: [], fn: '', cls: false, after: new Set() };
      map.set(name, entry);
    }
    return entry;
  }

  /**
   * Reads every name out of a piece of text. `skip` is the caret: the word
   * being typed is not yet a name.
   */
  function collect(text, name, offset, skip, into) {
    var code = codeOnly(text, name);
    var pattern = name === 'css' || name === 'html' ? DASHED : IDENTIFIERS;
    var match;
    pattern.lastIndex = 0;
    while ((match = pattern.exec(code)) !== null) {
      var word = match[0];
      var from = match.index + offset;
      if (/^\p{N}/u.test(word) || (skip > from && skip <= from + word.length) || word.length > 80) {
        continue;
      }
      var before = match.index;
      while (before > 0 && code.charAt(before - 1) === ' ') {
        before -= 1;
      }
      var dotted = name !== 'css' && name !== 'html' && code.charAt(before - 1) === '.';
      var called = code.charAt(match.index + word.length) === '(';
      var entry = entryFor(dotted ? into.attributes : into.names, word);
      entry.count += 1;
      entry.at.push(from);
      if (called && !entry.fn) {
        entry.fn = '(';
      }
      if (dotted) {
        var owner = /([\p{L}\p{M}\p{N}_$]+) *\.$/u.exec(code.slice(Math.max(0, before - 60), before));
        if (owner) {
          entry.after.add(owner[1]);
        }
      }
      var lead = code.slice(Math.max(0, before - 9), before);
      if (/(^|[^\w$])(def|function|fn|func)$/.test(lead)) {
        var close = code.indexOf(')', match.index + word.length);
        var inside = close === -1 ? 'x' : code.slice(match.index + word.length, close);
        var empty = /^\(\s*(&?(mut )?(self|cls)\s*)?$/.test(inside);
        entry.fn = empty ? ')' : '(';
        // A method too: it is reached through a dot.
        var method = entryFor(into.attributes, word);
        method.fn = entry.fn;
        if (!method.count) {
          method.count = 1;
          method.at.push(from);
        }
        if (/^\(\s*(self|cls)\b/.test(inside)) {
          into.self.set(word, entry.fn);
          entry.method = true;
        }
      } else if (/(^|[^\w$])(class|struct|interface|trait|enum)$/.test(lead)) {
        entry.cls = true;
      }
      if (dotted && /(^|[^\w$])(self|this)\.$/.test(code.slice(Math.max(0, before - 6), before))) {
        if (!into.self.has(word)) {
          into.self.set(word, called ? '(' : '.');
        }
      }
    }
    return into;
  }

  function emptyIndex() {
    return { names: new Map(), attributes: new Map(), self: new Map() };
  }

  /** The whole file, read when nothing else is going on. */
  function reindex() {
    indexTimer = null;
    var text = input.value;
    var name = language();
    if (index && index.text === text && index.lang === name) {
      return;
    }
    var caret = input.selectionStart;
    var made = collect(text, name, 0, document.activeElement === input ? caret : -1, emptyIndex());
    made.text = text;
    made.lang = name;
    index = made;
  }

  function scheduleIndex(soon) {
    if (indexTimer !== null) {
      global.clearTimeout(indexTimer);
    }
    indexTimer = global.setTimeout(function () {
      if (global.requestIdleCallback) {
        indexTimer = null;
        global.requestIdleCallback(reindex, { timeout: 1000 });
      } else {
        reindex();
      }
    }, soon ? 0 : 400);
  }

  /** The few lines around the caret, read afresh: what was only just typed. */
  function nearby(text, caret, name) {
    var from = text.lastIndexOf('\n', Math.max(0, caret - 1500)) + 1;
    var to = text.indexOf('\n', caret + 300);
    return collect(text.slice(from, to === -1 ? caret + 600 : to), name, from, caret, emptyIndex());
  }

  // --------------------------------------------------------------- matching

  /** 3 starts with it, 2 the same in other capitals, 1 its letters in order. */
  function fits(name, word, lower) {
    if (!word) {
      return 3;
    }
    if (name === word) {
      return 0;
    }
    if (name.startsWith(word)) {
      return 3;
    }
    var other = name.toLowerCase();
    if (other.startsWith(lower)) {
      return 2;
    }
    if (word.length < 3 || other.charAt(0) !== lower.charAt(0)) {
      return 0;
    }
    var at = 0;
    for (var i = 1; i < lower.length; i += 1) {
      at = other.indexOf(lower.charAt(i), at + 1);
      if (at === -1) {
        return 0;
      }
    }
    return 1;
  }

  function Pool(word) {
    this.word = word;
    this.lower = word.toLowerCase();
    this.found = new Map();
  }

  Pool.prototype.add = function (text, score, kind, fn) {
    var tier = fits(text, this.word, this.lower);
    // Letters in order only finds names of the file and members: among the
    // language's own words it brings up far more noise than help.
    if (!tier || (tier === 1 && (kind === 'kw' || kind === 'builtin')) || (!this.word.startsWith('_') && text.startsWith('_'))) {
      return;
    }
    var old = this.found.get(text);
    if (!old) {
      this.found.set(text, { text: text, tier: tier, score: score, kind: kind, fn: fn });
      return;
    }
    if (score > old.score) {
      old.score = score;
      if (kind !== 'name') {
        old.kind = kind;
      }
    }
    // What is known about the brackets beats what was guessed.
    if (fn === ')' || fn === '*' || !old.fn) {
      old.fn = fn || old.fn;
    }
  };

  Pool.prototype.best = function () {
    var all = Array.from(this.found.values());
    all.sort(function (a, b) {
      return b.tier - a.tier || b.score - a.score || a.text.length - b.text.length
        || (a.text < b.text ? -1 : 1);
    });
    return all.slice(0, MOST);
  };

  /** Near the caret and used often come first. */
  function weight(entry, caret) {
    var at = entry.at;
    var low = 0;
    var high = at.length - 1;
    while (low < high) {
      var middle = (low + high) >> 1;
      if (at[middle] < caret) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    var away = Math.abs(at[low] - caret);
    if (low > 0) {
      away = Math.min(away, caret - at[low - 1]);
    }
    return 50 + Math.min(20, 6 * Math.log2(1 + entry.count)) + 40 / (1 + away / 200);
  }

  function addNames(pool, map, caret, arity) {
    map.forEach(function (entry, name) {
      var fn = entry.cls ? '*' : entry.fn;
      if (arity && entry.method) {
        fn = '';
      }
      pool.add(name, weight(entry, caret), 'name', fn);
    });
  }

  /** A table in the order it was written: the first is the likeliest. */
  function addTable(pool, map, base, kind) {
    var i = 0;
    map.forEach(function (mark, name) {
      pool.add(name, base - Math.min(i, 30) / 10, kind || 'member', mark === '.' ? '' : mark);
      i += 1;
    });
  }

  // ----------------------------------------------------------- after a dot

  function importsOf(text) {
    var found = new Map();
    var pattern = /^[ \t]*(?:from[ \t]+([\w.]+)[ \t]+)?import[ \t]+([^\n#;]+|\([^)]*\))/gm;
    var match;
    while ((match = pattern.exec(text)) !== null) {
      var source = match[1];
      match[2].replace(/[()\\]/g, ' ').split(',').forEach(function (part) {
        var bits = part.trim().split(/\s+/);
        var real = bits[0];
        if (!real) {
          return;
        }
        if (source) {
          found.set(bits[2] || real, source + '.' + real);
        } else if (bits[2]) {
          found.set(bits[2], real);
        } else {
          found.set(real.split('.')[0], real.split('.')[0]);
        }
      });
    }
    return found;
  }

  function escapePattern(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /** `turtle.Turtle`, `Path`, `deque` ... to the table that describes it. */
  function classKey(dotted, imports) {
    var parts = dotted.split('.');
    if (imports.has(parts[0])) {
      parts[0] = imports.get(parts[0]);
    }
    var key = parts.join('.');
    return members(key) && key.indexOf('.') !== -1 && key !== 'os.path' ? key : null;
  }

  /** What a name was given, if that is plain to see. */
  function typeOf(name, text, caret, imports, python) {
    var safe = escapePattern(name);
    var pattern = new RegExp('(?:^|[;\\n{])[ \\t]*(?:(?:const|let|var)[ \\t]+)?' + safe
      + '[ \\t]*(?::[ \\t]*([\\w.]+)[^=\\n]*)?(?:=(?!=)[ \\t]*([^\\n]*))?', 'g');
    var match;
    var best = null;
    while ((match = pattern.exec(text)) !== null) {
      if (match[1] === undefined && match[2] === undefined) {
        continue;
      }
      if (best && match.index >= caret) {
        break;
      }
      best = match;
    }
    if (python && new RegExp('\\bopen\\([^\\n]*\\)[ \\t]+as[ \\t]+' + safe + '(?![\\w])').test(text)) {
      return 'file';
    }
    if (!best) {
      return null;
    }
    var value = (best[2] || '').trim();
    if (!python) {
      return /^["'`]/.test(value) ? 'string' : value.charAt(0) === '[' ? 'array' : null;
    }
    if (/^(str|list|dict|set)$/.test(best[1] || '')) {
      return best[1];
    }
    if (/^[rbufRBUF]{0,2}["']/.test(value) || /^(str|input)\(/.test(value)) {
      return /\.split\(.*\)$/.test(value) ? 'list' : 'str';
    }
    if (value.charAt(0) === '[' || /^(list|sorted)\(/.test(value) || /\.(split|readlines)\([^)]*\)$/.test(value)) {
      return 'list';
    }
    if (value.charAt(0) === '{') {
      return value === '{' || value === '{}' || value.indexOf(':') !== -1 ? 'dict' : 'set';
    }
    var made = /^(set|dict)\(/.exec(value);
    if (made) {
      return made[1];
    }
    if (/^open\(/.test(value)) {
      return 'file';
    }
    if (/\.(read|strip|join|lower|upper|replace)\([^()]*\)$/.test(value)) {
      return 'str';
    }
    var call = /^([\w.]+)\(/.exec(value);
    if (call) {
      var moment = classKey(call[1].replace(/\.(now|today)$/, ''), imports);
      return moment || classKey(call[1], imports);
    }
    return null;
  }

  function afterDot(pool, before, text, caret, name) {
    var python = name === 'python';
    var receiver = /((?:[\p{L}\p{M}\p{N}_$]+\.)*[\p{L}\p{M}\p{N}_$]+)\.$/u.exec(before);
    var known = null;
    if (!receiver) {
      if (/["']\.$/.test(before)) {
        known = python ? members('str') : jsMembers('string');
      } else if (/\.\.$/.test(before) || !/[\])]\.$/.test(before)) {
        return;
      }
      receiver = '';
    } else {
      receiver = receiver[1];
      if (/^\p{N}/u.test(receiver)) {
        return;
      }
    }

    var attributes = index ? index.attributes : new Map();
    var live = nearby(text, caret, name);
    if (receiver === 'self' || receiver === 'this') {
      var own = new Map(index ? index.self : []);
      live.self.forEach(function (fn, member) { own.set(member, fn); });
      own.forEach(function (fn, member) {
        var entry = live.attributes.get(member) || attributes.get(member);
        pool.add(member, entry ? weight(entry, caret) : 50, 'member', fn === '.' ? '' : fn);
      });
      return;
    }

    if (!known && receiver && python) {
      var imports = importsOf(text);
      var type = typeOf(receiver, text, caret, imports, true);
      var parts = receiver.split('.');
      if (type) {
        known = members(type);
      } else {
        if (imports.has(parts[0])) {
          parts[0] = imports.get(parts[0]);
        }
        var key = parts.join('.');
        var mine = new RegExp('(?:^|\\n)[ \\t]*' + escapePattern(receiver) + '[ \\t]*=(?!=)').test(text);
        if (!mine) {
          known = members(key);
        }
      }
    } else if (!known && receiver && name === 'javascript') {
      var shape = typeOf(receiver, text, caret, null, false);
      known = jsMembers(shape || receiver);
    }

    if (known) {
      addTable(pool, known, 60);
      return;
    }
    // Nothing known about it: the attributes this file uses, its own first.
    var last = receiver.split('.').pop();
    [attributes, live.attributes].forEach(function (map) {
      map.forEach(function (entry, member) {
        pool.add(member, weight(entry, caret) + (entry.after.has(last) ? 100 : 0), 'member', entry.fn);
      });
    });
  }

  // ------------------------------------------------------------ gathering

  var PY_FIRST = words('print if for in def return import while else elif range len input True ' +
    'False None and not class from break continue try except with as');

  function addLanguage(pool, name) {
    var lists = highlighter.words(name);
    if (name === 'python') {
      lists.keywords.concat(lists.constants).forEach(function (word) {
        var i = PY_FIRST.indexOf(word);
        pool.add(word, i < 0 ? 52 : 80 - i, 'kw', '');
      });
      table(PYTHON.builtins, 'builtins').forEach(function (mark, word) {
        var i = PY_FIRST.indexOf(word);
        var common = /^(int|str|list|float|dict|round|max|min|sum|open|abs|enumerate|sorted|set|bool|type|isinstance|zip)$/.test(word);
        pool.add(word, i >= 0 ? 80 - i : common ? 58 : /Error$|Warning$|Exception$/.test(word) ? 30 : 40,
          'builtin', mark === '.' ? '' : mark);
      });
      return;
    }
    if (!lists) {
      return;
    }
    lists.keywords.concat(lists.constants).forEach(function (word) {
      pool.add(word, 55, 'kw', '');
    });
    lists.builtins.forEach(function (word) {
      pool.add(word, 45, 'builtin', '');
    });
  }

  /** Where in a page of HTML the caret is, and what belongs there. */
  function htmlPlace(text, caret) {
    var head = text.slice(0, caret);
    if (head.lastIndexOf('<!--') > head.lastIndexOf('-->')) {
      return { kind: 'comment' };
    }
    var inner = /<(script|style)\b[^<>]*>(?![^]*<\/\1\s*>)/i.exec(head);
    if (inner) {
      var from = inner.index + inner[0].length;
      return {
        kind: 'inner',
        lang: inner[1].toLowerCase() === 'script' ? 'javascript' : 'css',
        from: from,
      };
    }
    var open = head.lastIndexOf('<');
    if (open === -1) {
      return { kind: 'text' };
    }
    var tag = head.slice(open);
    var bare = tag.replace(/"[^"]*"|'[^']*'/g, '');
    if (/["']/.test(bare)) {
      return { kind: 'value' };
    }
    if (bare.indexOf('>') !== -1) {
      return { kind: 'text' };
    }
    return { kind: /^<\/?[\w-]*$/.test(tag) ? 'tag' : 'attribute' };
  }

  /**
   * What to offer for the caret where it is now: {items, start, end} or null.
   * `asked` is Ctrl+Space, which offers things with nothing typed yet.
   */
  function gather(asked) {
    var caret = input.selectionStart;
    if (!enabled || caret !== input.selectionEnd) {
      return null;
    }
    var text = input.value;
    var name = language();
    var source = text;
    var at = caret;
    var place = null;

    if (name === 'html') {
      place = htmlPlace(text, caret);
      if (place.kind === 'comment') {
        return null;
      }
      if (place.kind === 'inner') {
        name = place.lang;
        source = text.slice(place.from);
        at = caret - place.from;
        place = null;
      }
    }

    var dashed = name === 'css' || name === 'html';
    var near = text.slice(Math.max(0, caret - 200), caret);
    var found = (dashed ? CSS_WORD_END : WORD_END).exec(near);
    var word = found ? found[0] : '';
    if (/^\p{N}/u.test(word) || WORD_START.test(text.slice(caret, caret + 2))) {
      return null; // a number, or the caret is in the middle of a word
    }
    var before = near.slice(0, near.length - word.length);
    var line = text.slice(Math.max(text.lastIndexOf('\n', caret - 1) + 1, caret - 200), caret - word.length);
    var state = place ? 'code' : stateAt(source, at, name);
    if (state === 'comment') {
      return null;
    }
    if (!index || index.lang !== language()) {
      scheduleIndex(true);
    }

    var pool = new Pool(word);
    var result = { start: caret - word.length, end: caret, plain: false, line: line };
    var prose = name === 'markdown' || name === 'text';

    if (state === 'string' || prose || (place && place.kind === 'value')) {
      // Only what the file already calls things, and only for a long enough word.
      if (word.length < 3 && !asked) {
        return null;
      }
      result.plain = true;
      var all = [index && index.names, nearby(text, caret, language()).names];
      all.forEach(function (map) {
        if (map) {
          addNames(pool, map, caret);
        }
      });
    } else if (place) {
      if (place.kind === 'text' || (place.kind === 'attribute' && !word && !asked)) {
        return null;
      }
      result.plain = true;
      var list = place.kind === 'tag' ? HTML_TAGS : HTML_ATTRIBUTES;
      list.forEach(function (entry, i) {
        pool.add(entry, 90 - i / 5, 'kw', '');
      });
    } else if (name === 'css') {
      var head = source.slice(0, at - word.length);
      var inBlock = head.lastIndexOf('{') > head.lastIndexOf('}');
      var declaration = head.slice(Math.max(head.lastIndexOf('{'), head.lastIndexOf(';'), head.lastIndexOf('}')) + 1);
      var value = inBlock && declaration.indexOf(':') !== -1;
      if (!word && !asked) {
        return null;
      }
      result.plain = true;
      if (value) {
        CSS_VALUES.forEach(function (entry, i) { pool.add(entry, 60 - i / 10, 'builtin', ''); });
      } else {
        (inBlock ? allCssProperties() : HTML_TAGS).forEach(function (entry, i) {
          pool.add(entry, 70 - i / 10, 'kw', '');
        });
      }
      if (index && (value || !inBlock)) {
        addNames(pool, index.names, caret);
      }
    } else if (before.charAt(before.length - 1) === '.') {
      afterDot(pool, before, source, at, name);
    } else {
      var importing = name === 'python' && /^\s*(?:from\s+([\w.]+)\s+)?(import|from)\s+(?:[\w. ]+,\s*|\()?$/.exec(line);
      if (name === 'python' && /(^|[^\w])(def|class)\s+$/.test(line)) {
        return null; // a new name is being made up
      }
      if (importing) {
        result.plain = true;
        var listed = importing[1] && members(importing[1]);
        if (listed) {
          addTable(pool, listed, 60);
        } else if (!importing[1]) {
          PYTHON.modules.forEach(function (module, i) {
            pool.add(module, 90 - i, 'builtin', '');
          });
        }
      } else {
        if (!word && !asked) {
          return null;
        }
        addLanguage(pool, name);
      }
      var annotating = name === 'python' && /(->|\(.*[\w\]]\s*:|^\s*[\w.]+\s*:)\s*$/.test(line);
      var live = nearby(text, caret, language());
      [index && index.names, live.names].forEach(function (map) {
        if (map) {
          addNames(pool, map, caret, name === 'python');
        }
      });
      if (name === 'python' && !importing) {
        // Brackets for what was imported by name: `from random import randint`.
        var imported = importsOf(text);
        pool.found.forEach(function (item) {
          if (item.kind === 'name') {
            var from = imported.get(item.text);
            var dot = from ? from.lastIndexOf('.') : -1;
            var owner = dot > 0 && members(from.slice(0, dot));
            if (owner && owner.has(from.slice(dot + 1))) {
              item.fn = owner.get(from.slice(dot + 1)) === '.' ? '' : owner.get(from.slice(dot + 1));
            }
          }
        });
      }
      if (annotating) {
        pool.found.forEach(function (item) {
          if (item.fn === '*') {
            item.score += 60;
          }
        });
      }
    }

    result.items = pool.best();
    return result.items.length ? result : null;
  }

  // ----------------------------------------------------------------- the row

  function close() {
    if (pending !== null) {
      global.clearTimeout(pending);
      pending = null;
    }
    explicit = false;
    shownFor = null;
    items = [];
    row.hidden = true;
  }

  function mark() {
    for (var i = 0; i < row.children.length; i += 1) {
      var on = i === chosen;
      row.children[i].classList.toggle('chosen', on);
      row.children[i].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    var button = row.children[chosen];
    if (button) {
      if (button.offsetLeft < row.scrollLeft) {
        row.scrollLeft = button.offsetLeft - 6;
      } else if (button.offsetLeft + button.offsetWidth > row.scrollLeft + row.clientWidth) {
        row.scrollLeft = button.offsetLeft + button.offsetWidth - row.clientWidth + 6;
      }
    }
  }

  /** Moves the text up, once, if the caret's line would be under the row. */
  function uncover() {
    var hidden = core.caretBottom() - surface.scrollTop - (surface.clientHeight - row.offsetHeight - 2);
    if (hidden > 0) {
      surface.scrollTop += Math.ceil(hidden);
    }
  }

  function show(result) {
    items = result.items;
    shownFor = result;
    shownFor.value = input.value;
    chosen = 0;
    while (row.children.length > items.length) {
      row.removeChild(row.lastChild);
    }
    for (var i = 0; i < items.length; i += 1) {
      var button = row.children[i];
      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.tabIndex = -1;
        button.setAttribute('role', 'option');
        row.appendChild(button);
      }
      var item = items[i];
      button.textContent = item.text; // names from the file are never markup
      var callable = !result.plain && (item.fn === '(' || item.fn === ')');
      button.className = (item.kind === 'kw' ? 'kw' : item.kind === 'builtin' ? 'builtin' : '')
        + (callable ? ' fn' : '');
    }
    row.hidden = false;
    row.scrollLeft = 0;
    mark();
    uncover();
  }

  function update(asked) {
    if (pending !== null) {
      global.clearTimeout(pending);
      pending = null;
    }
    var result = gather(asked);
    if (result) {
      explicit = asked === true;
      show(result);
    } else {
      close();
    }
  }

  // A moment later, not at once: the editor moves the caret after inserting a
  // pair of brackets, and the input event comes before the move.
  function soon() {
    if (pending === null) {
      pending = global.setTimeout(update, 0);
    }
  }

  // ----------------------------------------------------------------- taking

  /** Whether brackets belong after this word, here. */
  function wantsBrackets(item) {
    if (shownFor.plain || !item.fn) {
      return false;
    }
    var line = shownFor.line;
    var next = input.value.charAt(shownFor.end);
    var name = language();
    if (next === '(' || next === '"' || next === "'" || /^\s*(import|from)\b/.test(line) || /@[\w.]*$/.test(line)) {
      return false;
    }
    var lead = line.replace(/[\p{L}\p{N}_$.]+\.$/u, '');
    // Handed over rather than called: key=len, map(int, onclick(move.
    if (/[(,]\s*[\w]+=$/.test(lead) || /\b(map|filter|onkey|onkeypress|onclick|onscreenclick|ontimer|addEventListener|setTimeout|setInterval)\(\s*$/.test(lead)) {
      return false;
    }
    if (item.fn === '*') {
      if (name !== 'python') {
        return /\bnew\s+$/.test(lead);
      }
      return !(/(:|->|\[)\s*$/.test(lead) || /^\s*(except|class)\b/.test(line) || /\b(isinstance|issubclass)\([^)]*,/.test(line));
    }
    return true;
  }

  function take(number) {
    var item = items[number];
    if (!item || !shownFor) {
      return;
    }
    // The text may have moved on since the row was drawn.
    if (input.value !== shownFor.value || input.selectionStart !== shownFor.end || input.selectionEnd !== shownFor.end) {
      update();
      return;
    }
    var start = shownFor.start;
    var brackets = wantsBrackets(item);
    var text = item.text + (brackets ? '()' : '');
    var caret = start + text.length - (brackets && item.fn !== ')' ? 1 : 0);
    if (!brackets && /\(\)$/.test(item.text)) {
      caret -= 1; // var(), calc()
    }
    var typed = input.value.slice(start, shownFor.end);
    taking = true;
    input.focus();
    // Only the rest of the word where that will do, so that undo leaves what
    // was typed and the caret after it. A keyboard still holding the word has
    // to have all of it replaced, or it puts its own copy back.
    if (!core.composing() && typed && text.startsWith(typed) && text !== typed) {
      replaced = null;
      core.insertText(text.slice(typed.length));
    } else {
      replaced = { start: start, word: typed };
      input.setSelectionRange(start, shownFor.end);
      core.insertText(text);
    }
    input.setSelectionRange(caret, caret);
    core.endComposing();
    taking = false;
    close();
    core.notifyCursor();
    core.scrollCaretIntoView();
  }

  // ----------------------------------------------------------------- events

  input.addEventListener('input', function (event) {
    scheduleIndex(false);
    // Undoing a replaced word brings it back selected, and the next letter
    // would wipe it: put the caret after it instead.
    if (replaced && event.inputType === 'historyUndo') {
      var was = replaced;
      replaced = null;
      global.setTimeout(function () {
        if (input.selectionStart === was.start && input.value.slice(was.start, input.selectionEnd) === was.word) {
          input.setSelectionRange(input.selectionEnd, input.selectionEnd);
        }
      }, 0);
    }
    if (!taking && enabled) {
      soon();
    }
  });

  // On the document and on the way down, so it is asked before the editor's own
  // handling of Tab and Enter.
  document.addEventListener('keydown', function (event) {
    if (event.target !== input || !enabled) {
      return;
    }
    var key = event.key;
    if ((event.ctrlKey || event.metaKey) && (key === ' ' || event.code === 'Space')) {
      event.preventDefault();
      event.stopPropagation();
      update(true);
      return;
    }
    if (pending !== null && (key === 'Tab' || key === 'Escape')) {
      update();
    }
    if (row.hidden || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    var used = true;
    if (key === 'Tab' && !event.shiftKey) {
      take(chosen);
    } else if (key === 'Escape') {
      close();
    } else if (explicit && (key === 'ArrowDown' || key === 'ArrowUp')) {
      chosen = (chosen + (key === 'ArrowDown' ? 1 : items.length - 1)) % items.length;
      mark();
    } else {
      used = false;
      if (key === 'Enter' || key === 'Tab' || /^(Arrow|Home|End|Page)/.test(key)) {
        close(); // and the editor does what it always does
      }
    }
    if (used) {
      event.preventDefault();
      event.stopPropagation();
    }
  }, true);

  // The caret going elsewhere without the text changing closes the row; a
  // changed text is on its way through 'input'.
  function moved() {
    if (!row.hidden && pending === null && shownFor && input.value === shownFor.value
        && (input.selectionStart !== shownFor.end || input.selectionEnd !== shownFor.end)) {
      close();
    }
  }
  document.addEventListener('selectionchange', moved);
  ['click', 'keyup', 'select'].forEach(function (name) {
    input.addEventListener(name, moved);
  });
  input.addEventListener('blur', close);
  input.addEventListener('focus', function () {
    scheduleIndex(false);
  });

  // Pressing on the row must not take the focus (and the keyboard) away. This
  // does not stop a finger from scrolling it sideways.
  ['pointerdown', 'mousedown'].forEach(function (name) {
    row.addEventListener(name, function (event) {
      event.preventDefault();
    });
  });
  row.addEventListener('click', function (event) {
    var button = event.target.closest('button');
    if (button) {
      take(Array.prototype.indexOf.call(row.children, button));
    }
  });
  row.addEventListener('wheel', function (event) {
    if (event.deltaY && !event.deltaX) {
      row.scrollLeft += event.deltaY;
      event.preventDefault();
    }
  }, { passive: false });

  global.addEventListener('resize', function () {
    if (!row.hidden) {
      uncover();
    }
  });

  // ------------------------------------------------------- the host's calls

  function after(name, then) {
    var original = editor[name];
    editor[name] = function () {
      var out = original.apply(editor, arguments);
      then();
      return out;
    };
  }

  function fresh() {
    close();
    replaced = null;
    index = null;
    scheduleIndex(true);
  }
  after('setContent', fresh);
  after('setLanguage', fresh);
  after('goToLine', close);
  after('setWrap', close);

  /** Turns suggestions on or off, and remembers which. */
  editor.setSuggest = function (on) {
    enabled = !!on;
    try {
      global.localStorage.setItem(STORE, enabled ? '1' : '0');
    } catch (error) {
      // It holds for this visit at least.
    }
    if (!enabled) {
      close();
    }
  };
  editor.getSuggest = function () {
    return enabled;
  };

  // For the tests: what would be offered now.
  global.PySuggest = {
    words: function (asked) {
      var result = gather(asked);
      return result ? result.items.map(function (item) { return item.text; }) : [];
    },
    reindex: function () {
      index = null;
      reindex();
    },
  };

  scheduleIndex(true);
})(window);
