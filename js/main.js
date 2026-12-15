/* main.js — 启动、路由（#/words、#/reading、#/reading/<id>/<篇>）、全局键盘、导航栏折叠、导入 / 设置弹窗 */
'use strict';

var App = { view: null };
var scrollMem = {}, lastPage = null;   // 单词列表、书架各自记住滚动位置，切回来时还原

function route() {
  var parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(function (s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  });
  var name = parts[0] === 'reading' ? 'reading' : 'words';
  var mod = name === 'reading' ? Reading : Words;
  var page = name === 'words' ? 'words' : parts.length > 1 ? 'practice' : 'library';
  if (lastPage) scrollMem[lastPage] = window.pageYOffset;
  Modal.stack.slice().forEach(function (id) { Modal.close(id); });
  closeKeys();
  if (App.view && App.view !== mod) App.view.leave();
  App.view = mod;
  $$('.view').forEach(function (v) { v.hidden = true; });
  $$('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.dataset.nav === name); });
  mod.enter(parts.slice(1));
  if (page !== 'practice' && page !== lastPage) window.scrollTo(0, scrollMem[page] || 0);
  lastPage = page;
}

function showBanner() {
  var b = $('#banner');
  if (!Data.error) { b.hidden = true; return; }
  b.innerHTML = location.protocol === 'file:'
    ? '⚠ 现在是直接双击打开的页面（file://），浏览器不允许读取 <code>data/</code> 里的 JSON，所以看不到内置单词本和阅读。' +
      '请双击项目里的 <b>start.bat</b> 启动；或者点右上角「导入」手动选 JSON 文件临时使用。'
    : '⚠ 读取 <code>data/index.json</code> 失败（' + esc(Data.error.message) + '）。运行 <code>python tools/build_index.py</code> 重新生成后刷新。';
  b.hidden = false;
}

// ---------------------------------------------------------------- 导航栏折叠（记在 cet46.ui 的 navFold）
function setNavFold(on, save) {
  document.body.classList.toggle('nav-folded', !!on);
  $('#nav-show').hidden = !on;
  if (!save) return;
  Store.set('ui', Object.assign(Store.get('ui', {}), { navFold: !!on }));
  if (App.view === Reading) Reading.keepCur();        // 练习页上下挪了：当前句别被面板挡住
}

// ---------------------------------------------------------------- 导入弹窗
function renderImported() {
  var items = Data.words.filter(function (x) { return x.imported; }).map(function (x) { return ['words', x]; })
    .concat(Data.reading.filter(function (x) { return x.imported; }).map(function (x) { return ['reading', x]; }));
  $('#mi-list').innerHTML = items.length ? items.map(function (it) {
    var x = it[1], isW = it[0] === 'words';
    return '<div class="mi-item"><span class="tag">' + (isW ? '单词' : '阅读') + '</span><b>' + esc(x.title) + '</b>' +
      '<small>' + esc(x.id) + ' · ' + (isW ? x.count + ' 词' : x.passages.length + ' 篇') + '</small>' +
      '<button class="btn btn-ghost" data-del="' + it[0] + '" data-id="' + esc(x.id) + '">删除</button></div>';
  }).join('') : '<p class="muted">暂无</p>';
}

function logImport(ok, name, r) {
  var msg;
  if (ok) {
    msg = r.kind === 'words' ? '单词本《' + r.data.title + '》' + r.data.words.length + ' 词' : '阅读《' + r.data.title + '》' + r.data.passages.length + ' 篇';
    if (r.kind === 'words' && r.data.skipped) msg += '，跳过 ' + r.data.skipped + ' 条无效';
    if (r.replaced) msg += '（与内置数据 id 相同，本浏览器里以导入的为准）';
  } else msg = r.message || String(r);
  $('#mi-log').insertAdjacentHTML('beforeend', '<div class="' + (ok ? 'ok' : 'err') + '">' + (ok ? '✓ ' : '✗ ') + esc(name) + '：' + esc(msg) + '</div>');
}

function importTexts(list) {   // list: [{name, text}]
  var lastDeck = null, chain = Promise.resolve();
  list.forEach(function (it) {
    chain = chain.then(function () { return Data.importText(it.text, it.name); })
      .then(function (r) { logImport(true, it.name, r); if (r.kind === 'words') lastDeck = r.data.id; },
            function (e) { logImport(false, it.name, e); });
  });
  return chain.then(function () {
    renderImported();
    Words.buildDeckSelect();
    if (lastDeck && App.view === Words) Words.load(lastDeck);
    if (App.view === Reading && Reading.sub === 'library') Reading.showLibrary();
  });
}

function importFiles(files) {
  var arr = Array.prototype.slice.call(files || []);
  return Promise.all(arr.map(function (f) {
    return readFile(f).then(function (text) { return { name: f.name, text: text }; });
  })).then(importTexts);
}

function bindImport() {
  var drop = $('#mi-drop');
  $('#mi-file').addEventListener('change', function () { importFiles(this.files); this.value = ''; });
  drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', function () { drop.classList.remove('over'); });
  drop.addEventListener('drop', function (e) { e.preventDefault(); drop.classList.remove('over'); importFiles(e.dataTransfer.files); });
  $('#mi-paste').addEventListener('click', function () {
    var text = $('#mi-text').value.trim();
    if (!text) { toast('先粘贴 JSON 内容'); return; }
    importTexts([{ name: '粘贴的内容', text: text }]).then(function () { $('#mi-text').value = ''; });
  });
  $('#mi-list').addEventListener('click', function (e) {
    var b = e.target.closest('[data-del]');
    if (!b) return;
    var kind = b.dataset.del, id = b.dataset.id;
    if (!confirm('从这个浏览器里删除导入的「' + id + '」？（学习记录会保留）')) return;
    Data.removeImported(kind, id).then(function () {
      renderImported();
      Words.buildDeckSelect();
      if (kind === 'words' && Words.deck && Words.deck.id === id) { Words.deck = null; if (App.view === Words) Words.enter(); }
      if (App.view === Reading && Reading.sub === 'library') Reading.showLibrary();
      toast('已删除');
    });
  });
}

// ---------------------------------------------------------------- 设置弹窗
function fillSettings() {
  var s = Settings.get(), sel = $('#ms-voice');
  if (!TTS.ok) sel.innerHTML = '<option value="">当前浏览器不支持语音</option>';
  else {
    sel.innerHTML = '<option value="">自动选择</option>' + TTS.voices.map(function (v) {
      return '<option value="' + esc(v.voiceURI) + '">' + esc(v.name) + '（' + esc(v.lang) + (v.localService ? '' : ' · 在线') + '）</option>';
    }).join('');
    sel.value = s.voice;
    if (sel.value !== s.voice) sel.value = '';
  }
  // 声音列表已经加载、但里面没有英文的：提示用户装英文语音
  $('#ms-voice-hint').hidden = !(TTS.ok && !TTS.voices.length && speechSynthesis.getVoices().length);
  $('#ms-rate').value = s.rate;
  $('#ms-rate-v').textContent = Number(s.rate).toFixed(2) + '×';
  $('#ms-word-auto').checked = s.wordAutoSpeak;
  $('#ms-sent-auto').checked = s.sentAutoSpeak;
  $('#ms-sent-focus').checked = s.sentAutoFocus;
  // 这个浏览器里有旧背单词网站的记录、而且有本站还没有的词时，才显示导入按钮
  var old = Backup.legacy();
  $('#ms-legacy').hidden = !old.fresh;
  $('#ms-legacy').textContent = '导入旧网站的记录（' + old.fresh + ' 个词）';
}

function bindSettings() {
  $('#ms-voice').addEventListener('change', function () { Settings.set({ voice: this.value }); });
  $('#ms-rate').addEventListener('input', function () {
    Settings.set({ rate: +this.value });
    $('#ms-rate-v').textContent = Number(this.value).toFixed(2) + '×';
  });
  $('#ms-word-auto').addEventListener('change', function () { Settings.set({ wordAutoSpeak: this.checked }); });
  $('#ms-sent-auto').addEventListener('change', function () { Settings.set({ sentAutoSpeak: this.checked }); });
  $('#ms-sent-focus').addEventListener('change', function () { Settings.set({ sentAutoFocus: this.checked }); });
  $('#ms-test').addEventListener('click', function () { TTS.speak('Reading is to the mind what exercise is to the body.'); });
  $('#ms-export').addEventListener('click', function () { Backup.exportFile(); });
  $('#ms-import').addEventListener('change', function () {
    var f = this.files[0];
    this.value = '';
    if (!f) return;
    readFile(f).then(function (text) {
      var n = Backup.importObject(JSON.parse(text.replace(/^﻿/, '')));
      Reading.reloadStore();
      if (Words.deck) Words.load(Words.deck.id);
      toast(n ? '已合并 ' + n + ' 项学习记录' : '文件里没有可导入的记录', 2500);
    }).catch(function (e) { toast('导入失败：' + e.message, 3000); });
  });
  $('#ms-legacy').addEventListener('click', function () {
    var old = Backup.legacy();
    if (old.fresh) {
      Backup.importObject(old.data);
      if (Words.deck) Words.load(Words.deck.id);
      toast('已合并旧网站的 ' + old.fresh + ' 个词（重点 / 没记住）', 2500);
    }
    fillSettings();
  });
  document.addEventListener('voices-changed', function () { if (!$('#m-settings').hidden) fillSettings(); });
}

// ---------------------------------------------------------------- 全局事件
function bindGlobal() {
  $('#nav-hide').addEventListener('click', function () { this.blur(); setNavFold(true, true); });
  $('#nav-show').addEventListener('click', function () { this.blur(); setNavFold(false, true); });
  document.addEventListener('click', function (e) {
    var k = e.target.closest('[data-keys]');
    if (k) { toggleKeys(k.dataset.keys); k.blur(); return; }
    if (!e.target.closest('.keys-pop')) closeKeys();
    var o = e.target.closest('[data-open]');
    if (o) {
      if (o.dataset.open === 'm-import') { renderImported(); $('#mi-log').innerHTML = ''; }
      if (o.dataset.open === 'm-settings') fillSettings();
      Modal.open(o.dataset.open);
      o.blur();
      return;
    }
    var c = e.target.closest('[data-close]');
    if (c) Modal.close(c.closest('.modal').id);
  });
  $$('.modal').forEach(function (m) {
    m.addEventListener('mousedown', function (e) { if (e.target === m) Modal.close(m.id); });
  });

  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.isComposing || e.keyCode === 229) return;        // 输入法还在拼字（比如按 Esc 取消候选词）
    var top = Modal.top();
    if (top) {
      if (e.key === 'Escape') { e.preventDefault(); Modal.close(top); }
      return;
    }
    if (e.key === 'Escape' && closeKeys()) { e.preventDefault(); return; }   // 先关快捷键列表
    var t = e.target;
    if ((e.key === 'Enter' || e.key === ' ') && t && /^(BUTTON|A|SUMMARY|LABEL)$/.test(t.tagName)) return;
    if (t && t.tagName === 'SELECT' && /^(Arrow|Enter$| $)/.test(e.key)) return;
    if (App.view && App.view.onKey) App.view.onKey(e, isTyping(t));
  });

  // 鼠标 / 手指点过的按钮、链接不留焦点：不然之后按空格、回车会被上面那条规则交给浏览器，
  // 又点一次这个按钮（比如连读时按空格，结果点了卡片上的 🔊，跳回那个词）。用 Tab 选中的按钮（detail 为 0）照旧。
  document.addEventListener('click', function (e) {
    if (!e.detail || !e.target.closest) return;
    var el = e.target.closest('button, a[href], summary');
    if (el && document.activeElement === el) el.blur();
  });

  window.addEventListener('afterprint', function () { $('#print-area').innerHTML = ''; });
  window.addEventListener('beforeunload', function () { Reading.saveMine(); });
}

// ---------------------------------------------------------------- 启动
(function start() {
  setNavFold(Store.get('ui', {}).navFold, false);
  TTS.init();
  Words.init();
  Reading.init();
  bindImport();
  bindSettings();
  bindGlobal();
  Data.init().then(function () {
    showBanner();
    window.addEventListener('hashchange', route);
    route();
  });
})();
