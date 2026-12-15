/* core.js — 公共模块：DOM 工具、本地存储、IndexedDB、发音、数据加载与校验、导入/备份、弹窗与提示。
 * 不用 ?. / ?? 等新语法，照顾旧版手机浏览器。 */
'use strict';

// ---------------------------------------------------------------- DOM 小工具
function $(sel, root) { return (root || document).querySelector(sel); }
function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function clamp(n, lo, hi) { return Math.max(lo, Math.min(hi, n)); }
function shuffle(arr) {
  var a = arr.slice();
  for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}
function today() { var d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function keyOf(e) { return e.key && e.key.length === 1 ? e.key.toLowerCase() : e.key; }
/** 焦点是否在可输入的控件里（此时不响应 W/A/S/D 等快捷键） */
function isTyping(el) {
  if (!el || !el.tagName) return false;
  if (el.tagName === 'TEXTAREA' || el.isContentEditable) return true;
  return el.tagName === 'INPUT' && !/^(checkbox|radio|range|button|submit|file)$/.test(el.type);
}
/** 分段按钮组：<div class="seg"><button data-v=...> */
function segValue(id) { var b = $('#' + id + ' .on'); return b ? b.dataset.v : ''; }
function bindSeg(id, onChange) {
  $('#' + id).addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    $$('#' + id + ' button').forEach(function (x) { x.classList.toggle('on', x === b); });
    if (onChange) onChange(b.dataset.v);
  });
}
/** 点击工具按钮时不抢焦点，保证随后的键盘快捷键仍然生效 */
function keepFocus(el) { el.addEventListener('mousedown', function (e) { if (e.target.closest('button')) e.preventDefault(); }); }
/** 滚到页面纵坐标 y；浏览器支持时平滑滚动 */
function scrollToY(y, smooth) {
  if (smooth && 'scrollBehavior' in document.documentElement.style) window.scrollTo({ top: y, behavior: 'smooth' });
  else window.scrollTo(0, y);
}
/** 快捷键列表 .keys-pop：点带 data-keys 的小按钮或按 ? 打开，点别处或 Esc 关上（main.js 里绑定） */
function toggleKeys(id) {
  var pop = $('#' + id);
  if (!pop) return;
  var show = pop.hidden;
  closeKeys();
  pop.hidden = !show;
  $$('[data-keys="' + id + '"]').forEach(function (b) { b.classList.toggle('on', show); });
}
function closeKeys() {
  var open = $$('.keys-pop:not([hidden])');
  open.forEach(function (p) { p.hidden = true; });
  $$('[data-keys].on').forEach(function (b) { b.classList.remove('on'); });
  return open.length > 0;
}

var _toastTimer = null;
function toast(msg, ms) {
  var t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(function () { t.classList.remove('show'); }, ms || 1800);
}

function download(filename, text, type) {
  var blob = new Blob([text], { type: (type || 'application/json') + ';charset=utf-8' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}
function readFile(file) {
  return new Promise(function (resolve, reject) {
    var r = new FileReader();
    r.onload = function () { resolve(String(r.result)); };
    r.onerror = function () { reject(r.error); };
    r.readAsText(file, 'utf-8');
  });
}

// ---------------------------------------------------------------- 弹窗
var Modal = {
  stack: [],
  open: function (id) {
    $('#' + id).hidden = false;
    this.stack = this.stack.filter(function (x) { return x !== id; });
    this.stack.push(id);
  },
  close: function (id) {
    id = id || this.top();
    if (!id) return;
    $('#' + id).hidden = true;
    this.stack = this.stack.filter(function (x) { return x !== id; });
  },
  top: function () { return this.stack[this.stack.length - 1] || null; }
};

// ---------------------------------------------------------------- localStorage
var Store = {
  prefix: 'cet46.',
  get: function (key, fallback) {
    try {
      var v = localStorage.getItem(this.prefix + key);
      return v == null ? fallback : JSON.parse(v);
    } catch (e) { return fallback; }
  },
  set: function (key, value) {
    try { localStorage.setItem(this.prefix + key, JSON.stringify(value)); return true; }
    catch (e) { toast('保存失败：浏览器存储空间不足，请导出备份后清理'); return false; }
  },
  keys: function () {
    var p = this.prefix, out = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf(p) === 0) out.push(k.slice(p.length));
    }
    return out;
  }
};

var Settings = {
  defaults: { voice: '', rate: 0.9, wordAutoSpeak: true, sentAutoSpeak: false, sentAutoFocus: false },
  get: function () { return Object.assign({}, this.defaults, Store.get('settings', {})); },
  set: function (patch) { Store.set('settings', Object.assign(this.get(), patch)); }
};

// ---------------------------------------------------------------- IndexedDB：页面导入的数据
var IDB = {
  _db: null,
  open: function () {
    var self = this;
    return new Promise(function (resolve, reject) {
      if (self._db) return resolve(self._db);
      if (!window.indexedDB) return reject(new Error('浏览器不支持 IndexedDB'));
      var req = indexedDB.open('cet46', 1);
      req.onupgradeneeded = function () { req.result.createObjectStore('items', { keyPath: 'key' }); };
      req.onsuccess = function () { self._db = req.result; resolve(self._db); };
      req.onerror = function () { reject(req.error); };
    });
  },
  _run: function (mode, fn) {
    return this.open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('items', mode);
        var req = fn(tx.objectStore('items'));
        tx.oncomplete = function () { resolve(req && req.result); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  },
  all: function () { return this._run('readonly', function (s) { return s.getAll(); }); },
  put: function (item) { return this._run('readwrite', function (s) { return s.put(item); }); },
  del: function (key) { return this._run('readwrite', function (s) { return s.delete(key); }); }
};

// ---------------------------------------------------------------- 发音（浏览器 TTS）
var TTS = {
  ok: 'speechSynthesis' in window,
  voices: [],
  _gen: 0,
  _cut: 0,      // 上次打断（cancel）的时间
  _bad: '',     // 读失败过的声音，这次打开页面不再用它
  _u: null,
  init: function () {
    if (!this.ok) return;
    var self = this;
    var load = function () { self.load(); document.dispatchEvent(new Event('voices-changed')); };
    load();
    if (speechSynthesis.addEventListener) speechSynthesis.addEventListener('voiceschanged', load);
    else speechSynthesis.onvoiceschanged = load;
  },
  load: function () {
    this.voices = speechSynthesis.getVoices().filter(function (v) { return /^en([-_]|$)/i.test(v.lang); });
  },
  /** 设置里选过的声音优先。没选时：安卓列出来的「声音」只是它支持的语言代码，不一定真装了，干脆不指定，
   *  只给 lang = en-US，交给系统默认的英文声音；其他平台优先本机的美式英语。语言代码有的写 en-US，有的写 en_us。 */
  voice: function () {
    if (!this.voices.length) this.load();            // 安卓上 voiceschanged 有时不来
    var uri = Settings.get().voice, bad = this._bad;
    var v = this.voices.filter(function (x) { return x.voiceURI !== bad; });
    var mine = uri ? v.find(function (x) { return x.voiceURI === uri; }) : null;
    if (mine) return mine;
    if (/Android/i.test(navigator.userAgent)) return null;
    var us = function (x) { return /^en[-_]us/i.test(x.lang); };
    return v.find(function (x) { return us(x) && x.localService; }) || v.find(us) || v[0] || null;
  },
  /** 朗读英文。opts: { rate, onend }。新的朗读会打断旧的，旧回调不再触发。 */
  speak: function (text, opts) {
    opts = opts || {};
    if (!this.ok) { toast('当前浏览器不支持语音朗读'); return; }
    var gen = ++this._gen, self = this;
    this.cut();
    if (speechSynthesis.paused) speechSynthesis.resume();
    // 去掉中文注释，如 “pickles (腌菜)”
    var clean = String(text)
      .replace(/[(（][^()（）]*[㐀-鿿][^()（）]*[)）]/g, ' ')
      .replace(/[㐀-鿿　-〿＀-￯]+/g, ' ')
      .replace(/\s+/g, ' ').trim();
    var chunks = splitForSpeech(clean, 180);
    var rate = opts.rate || Settings.get().rate || 0.9;
    var voice = this.voice(), i = 0;
    var next = function () {
      if (gen !== self._gen) return;
      if (i >= chunks.length) { if (opts.onend) opts.onend(); return; }
      var part = chunks[i], v = voice && voice.voiceURI !== self._bad ? voice : null;
      var u = new SpeechSynthesisUtterance(part);
      u.lang = v ? String(v.lang).replace('_', '-') : 'en-US';
      if (v) u.voice = v;
      u.rate = rate;
      self._u = u;                                     // 留住引用：有的浏览器会回收没人引用的朗读，onend 就不来了
      var done = false, timer;
      var fin = function (again) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!again) i++;
        next();
      };
      // 个别浏览器偶尔不触发 onend，按长度估一个兜底时间
      timer = setTimeout(function () { fin(); }, part.length * 120 / rate + 3000);
      u.onend = function () { fin(); };
      u.onerror = function (e) {
        var err = (e && e.error) || '';
        // 指定的声音读不出来（没装、要联网等）：以后不用它，这一段改用系统默认的英文声音重读
        if (v && /voice|synthesis|language|network|argument/.test(err)) { self._bad = v.voiceURI; fin(true); return; }
        if (err && !/interrupted|canceled|not-allowed/.test(err)) toast('朗读失败（' + err + '）', 3000);
        fin();
      };
      speechSynthesis.speak(u);
    };
    // 刚打断过就稍等再读：安卓 / iOS 上 cancel() 之后马上 speak()，常常一点声音都没有
    var wait = this._cut + 250 - Date.now();
    if (wait > 0) setTimeout(next, wait); else next();
  },
  /** 打断正在读的。只在真有东西在读时才 cancel，免得白白触发上面那个「刚打断过」的问题。 */
  cut: function () {
    if (speechSynthesis.speaking || speechSynthesis.pending) { speechSynthesis.cancel(); this._cut = Date.now(); }
  },
  stop: function () { this._gen++; if (this.ok) this.cut(); }
};

/** 长句按标点切成多段，避免部分浏览器朗读长文本被截断 */
function splitForSpeech(text, max) {
  if (text.length <= max) return text ? [text] : [];
  var parts = text.replace(/([,;:—–])\s+/g, '$1\u0001').split('\u0001'), out = [], buf = '';
  parts.forEach(function (p) {
    if (buf && (buf + ' ' + p).length > max) { out.push(buf); buf = p; }
    else buf = buf ? buf + ' ' + p : p;
  });
  if (buf) out.push(buf);
  return out;
}

// ---------------------------------------------------------------- 数据格式：校验与规范化
// 与 tools/datafmt.py 保持一致，格式说明见 docs/data-format.md
function str(v) { return v == null ? '' : String(v).replace(/\s+/g, ' ').trim(); }
function pick(o, keys) {
  for (var i = 0; i < keys.length; i++) if (o[keys[i]] != null && o[keys[i]] !== '') return o[keys[i]];
  return null;
}
function cleanPhonetic(p) {
  p = str(p);
  var e = p.charAt(0) + p.charAt(p.length - 1);
  return p.length > 1 && (e === '[]' || e === '//') ? p.slice(1, -1).trim() : p;
}
function slugify(s) { return str(s).replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '') || ('import_' + Date.now()); }

/** 53 位字符串哈希（cyrb53），用作句子的稳定 key：收藏、译文、进度都按它记 */
function hash53(s) {
  var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (var i = 0, ch; i < s.length; i++) {
    ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
function sentKey(en) { return hash53(str(en).toLowerCase()); }

function detectKind(raw) {
  if (Array.isArray(raw)) return raw.length && raw[0] && (raw[0].word || typeof raw[0] === 'string') ? 'words' : null;
  if (!raw || typeof raw !== 'object') return null;
  if (Array.isArray(raw.words)) return 'words';
  if (Array.isArray(raw.passages) || Array.isArray(raw.paragraphs) || Array.isArray(raw.sentences)) return 'reading';
  return null;
}

function normalizeDeck(raw, fallbackId) {
  var src = Array.isArray(raw) ? { words: raw } : raw;
  var id = slugify(src.id || fallbackId);
  var words = [], skipped = 0;
  (src.words || []).forEach(function (w) {
    if (typeof w === 'string') w = { word: w };
    var word = str(w && pick(w, ['word', 'en']));
    if (!word) { skipped++; return; }
    var g = pick(w, ['group', 'wl', 'cat', 'sec']);
    var f = Number(pick(w, ['freq', 'frequency'])) || 0;
    words.push({
      n: words.length, key: word.toLowerCase(), word: word,
      phonetic: cleanPhonetic(w.phonetic),
      meaning: str(pick(w, ['meaning', 'detail', 'zh', 'eq'])),
      freq: f, group: g == null ? '' : String(g),
      syn: str(w.syn), example: str(w.example)
    });
  });
  if (!words.length) throw new Error('words 里没有有效的单词（每项至少要有 word）');
  return {
    id: id, title: str(src.title) || id, category: str(src.category) || '其他',
    description: str(src.description), groupLabel: str(src.groupLabel), groupNames: src.groupNames || null,
    words: words, skipped: skipped
  };
}

function normalizeCollection(raw, fallbackId) {
  var passages = raw.passages || [raw];
  var col = {
    id: slugify(raw.id || fallbackId), title: str(raw.title), category: str(raw.category) || '其他',
    date: str(raw.date), source: str(raw.source), passages: []
  };
  col.title = col.title || col.id;
  passages.forEach(function (p, pi) {
    var paras = p.paragraphs || (Array.isArray(p.sentences) ? [p.sentences] : []);
    var P = { id: str(p.id) || String(pi + 1), title: str(p.title) || ('Passage ' + (pi + 1)), paragraphs: [] };
    paras.forEach(function (par) {
      var obj = Array.isArray(par) ? { sentences: par } : (par || {});
      var sents = [];
      (obj.sentences || []).forEach(function (s) {
        if (typeof s === 'string') s = { en: s };
        var en = str(s && s.en);
        if (en) sents.push({ k: sentKey(en), en: en, zh: str(s.zh), note: str(s.note) });
      });
      if (sents.length) P.paragraphs.push({ label: str(obj.label), sentences: sents });
    });
    if (P.paragraphs.length) col.passages.push(P);
  });
  if (!col.passages.length) throw new Error('没有找到句子：需要 passages → paragraphs → sentences → en');
  return col;
}

/** data/index.json 里的条目形状（页面导入的数据也转成这个形状） */
function deckEntry(d) {
  return { id: d.id, title: d.title, category: d.category, description: d.description, count: d.words.length };
}
function collectionEntry(c) {
  return {
    id: c.id, title: c.title, category: c.category, date: c.date,
    passages: c.passages.map(function (p) {
      var ss = [];
      p.paragraphs.forEach(function (q) { ss = ss.concat(q.sentences); });
      var first = ss.length ? ss[0].en : '';
      return {
        id: p.id, title: p.title, sentences: ss.length,
        translated: ss.filter(function (s) { return s.zh; }).length,
        preview: first.length > 90 ? first.slice(0, 87) + '…' : first
      };
    })
  };
}

// ---------------------------------------------------------------- 数据目录
var Data = {
  words: [],      // [{id, title, category, description, count, file?, imported?}]
  reading: [],    // [{id, title, category, date, file?, imported?, passages:[{id,title,sentences,translated,preview}]}]
  error: null,
  _cache: {},
  init: function () {
    var self = this;
    var load = fetch('data/index.json', { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (idx) { self.words = idx.words || []; self.reading = idx.reading || []; })
      .catch(function (e) { self.error = e; });
    return load
      .then(function () { return IDB.all(); })
      .then(function (items) { (items || []).forEach(function (it) { self._add(it.kind, it.data); }); })
      .catch(function (e) { console.warn('读取导入数据失败', e); });
  },
  _add: function (kind, data) {
    var list = kind === 'words' ? this.words : this.reading;
    var entry = kind === 'words' ? deckEntry(data) : collectionEntry(data);
    entry.imported = true;
    var i = list.findIndex(function (x) { return x.id === entry.id; });
    if (i >= 0) list[i] = entry; else list.push(entry);
    this._cache[kind + ':' + data.id] = data;
  },
  _get: function (kind, id) {
    var key = kind + ':' + id, self = this;
    if (this._cache[key]) return Promise.resolve(this._cache[key]);
    var entry = (kind === 'words' ? this.words : this.reading).find(function (x) { return x.id === id; });
    if (!entry || !entry.file) return Promise.reject(new Error('找不到：' + id));
    return fetch('data/' + entry.file, { cache: 'no-cache' })
      .then(function (r) { if (!r.ok) throw new Error('读取 data/' + entry.file + ' 失败（HTTP ' + r.status + '）'); return r.json(); })
      .then(function (raw) {
        var d = kind === 'words' ? normalizeDeck(raw, id) : normalizeCollection(raw, id);
        return (self._cache[key] = d);
      });
  },
  deck: function (id) { return this._get('words', id); },
  collection: function (id) { return this._get('reading', id); },

  /** 页面导入：解析 → 校验 → 存进 IndexedDB → 立即出现在列表里 */
  importText: function (text, fileName) {
    var raw;
    try { raw = JSON.parse(String(text).replace(/^﻿/, '')); }
    catch (e) { return Promise.reject(new Error('JSON 语法错误：' + e.message)); }
    var kind = detectKind(raw);
    if (!kind) return Promise.reject(new Error('无法识别：单词本需要 words 数组，阅读需要 passages 数组'));
    var base = (fileName || '').replace(/\.json$/i, '');
    var data;
    try { data = kind === 'words' ? normalizeDeck(raw, base) : normalizeCollection(raw, base); }
    catch (e) { return Promise.reject(e); }
    var self = this;
    var builtIn = (kind === 'words' ? this.words : this.reading).some(function (x) { return x.id === data.id && !x.imported; });
    return IDB.put({ key: kind + ':' + data.id, kind: kind, id: data.id, title: data.title, at: Date.now(), data: data })
      .then(function () { self._add(kind, data); return { kind: kind, data: data, replaced: builtIn }; });
  },
  removeImported: function (kind, id) {
    var self = this;
    return IDB.del(kind + ':' + id).then(function () {
      delete self._cache[kind + ':' + id];
      var key = kind === 'words' ? 'words' : 'reading';
      self[key] = self[key].filter(function (x) { return !(x.id === id && x.imported); });
    });
  }
};

// ---------------------------------------------------------------- 学习记录备份
// 旧背单词网站的一项记录 → 本站的词 key，规则同 normalizeDeck。重点存的是小写词，没记住存的是整个词条，
// 词句改写本的旧词条没有 word、只有 en。
function oldKey(w) {
  return str(w && typeof w === 'object' ? pick(w, ['word', 'en']) : w).toLowerCase();
}

// 旧网站的 vocab_<单词本>_star|deep（数组或 JSON 字符串）→ { 'words.<单词本>.star|wrong': 去重后的词 key }
function fromOldSite(obj) {
  var out = {};
  Object.keys(obj).forEach(function (k) {
    var m = /^vocab_(.+)_(star|deep)$/.exec(k), v = obj[k], seen = Object.create(null);
    if (!m) return;
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch (e) { return; } }
    if (!Array.isArray(v)) return;
    out['words.' + m[1] + '.' + (m[2] === 'star' ? 'star' : 'wrong')] = v.map(oldKey).filter(function (w) {
      if (!w || seen[w]) return false;
      seen[w] = 1;
      return true;
    });
  });
  return out;
}

var Backup = {
  exportFile: function () {
    var out = { app: 'cet46', version: 1, exportedAt: new Date().toISOString(), data: {} };
    Store.keys().forEach(function (k) { out.data[k] = Store.get(k); });
    download('英语学习-备份-' + today() + '.json', JSON.stringify(out, null, 1));
  },
  /** 合并导入：数组取并集，对象逐项补齐（本机已有的保留），设置不覆盖。也认旧版单词页的 vocab_* 记录。 */
  importObject: function (obj) {
    var incoming = {};
    if (obj && obj.app === 'cet46' && obj.data) incoming = obj.data;
    else if (obj && typeof obj === 'object') incoming = fromOldSite(obj);
    var n = 0;
    Object.keys(incoming).forEach(function (k) {
      if (k === 'settings') return;
      var cur = Store.get(k), inc = incoming[k];
      var merged = inc;
      if (Array.isArray(inc) && Array.isArray(cur)) {
        if (k === 'reading.fav') {
          var seen = {};
          merged = cur.concat(inc).filter(function (f) { if (!f || seen[f.k]) return false; seen[f.k] = 1; return true; });
        } else {
          merged = cur.slice();
          inc.forEach(function (x) { if (merged.indexOf(x) < 0) merged.push(x); });
        }
      } else if (inc && typeof inc === 'object' && cur && typeof cur === 'object' && !Array.isArray(inc)) {
        merged = Object.assign({}, inc, cur);
      } else if (cur != null) {
        return;
      }
      Store.set(k, merged);
      n++;
    });
    return n;
  },
  /** 旧背单词网站（cet4words）和线上版同一个域名，它的 vocab_<单词本>_star|deep 就在这个浏览器里。
   *  返回 { data, fresh }：data 可直接交给 importObject；fresh 是本站还没有的词数，0 表示不用导。 */
  legacy: function () {
    var data = {}, fresh = 0;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (/^vocab_.+_(star|deep)$/.test(k)) data[k] = localStorage.getItem(k);
      }
      // 更早的版本只有六级一个单词本，键名不同
      if (!data.vocab_cet6_star && localStorage.getItem('cet6_starList')) data.vocab_cet6_star = localStorage.getItem('cet6_starList');
      if (!data.vocab_cet6_deep && localStorage.getItem('cet6_deepList')) data.vocab_cet6_deep = localStorage.getItem('cet6_deepList');
    } catch (e) { return { data: {}, fresh: 0 }; }
    var lists = fromOldSite(data);
    Object.keys(lists).forEach(function (k) {
      var have = Store.get(k);
      if (have != null && !Array.isArray(have)) return;   // 本站这一项不是数组，importObject 也会跳过
      lists[k].forEach(function (w) { if (!have || have.indexOf(w) < 0) fresh++; });
    });
    return { data: data, fresh: fresh };
  }
};
