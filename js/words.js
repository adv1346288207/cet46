/* words.js — 单词模块：列表浏览、重点 / 没记住、搜索跳转、连读、背词、听写、打印 */
'use strict';

function groupName(deck, g) {
  var tpl = deck.groupLabel;
  var label = !tpl ? g : tpl.indexOf('{n}') >= 0 ? tpl.replace('{n}', g) : tpl + ' ' + g;
  var name = deck.groupNames && deck.groupNames[g];
  return name ? label + ' · ' + name : label;
}
function normWord(s) { return str(s).toLowerCase().replace(/[’‘`]/g, "'"); }

var Words = {
  deck: null,
  star: new Set(),
  wrong: new Set(),
  ui: { group: '', sort: 'order', tab: 'all', cur: 0 },
  list: [],          // 当前可见的单词（已按分组 / 标签筛选并排序）
  cur: -1,
  hide: false,
  auto: false, autoPaused: false, autoGen: 0, autoTimer: null,
  mode: null,        // null | 'quiz' | 'dict' | 'player'
  quiz: null, dict: null, player: null,
  _search: { q: '', hits: [], pos: -1 },
  _resultActs: [],

  // ------------------------------------------------------------ 初始化 & 进出视图
  init: function () {
    var self = this;
    $('#w-deck').addEventListener('change', function () { this.blur(); self.load(this.value); });
    $('#w-group').addEventListener('change', function () { this.blur(); self.ui.group = this.value; self.refresh(0); });
    $('#w-sort').addEventListener('change', function () { this.blur(); self.ui.sort = this.value; self.refresh(0); });
    $('#w-search').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); self.search(this.value); }
      else if (e.key === 'Escape') { e.preventDefault(); this.blur(); }
    });
    $('#w-tabs').addEventListener('click', function (e) {
      var b = e.target.closest('[data-tab]');
      if (b) { self.ui.tab = b.dataset.tab; self.refresh(0); }
    });
    $('#w-list').addEventListener('click', function (e) {
      var card = e.target.closest('.wcard');
      if (!card) return;
      var i = +card.dataset.i, act = e.target.closest('[data-act]');
      if (act) {
        var a = act.dataset.act;
        if (a === 'say') { self.select(i, { scroll: false }); self.say(); }
        else if (a === 'star') self.toggleStar(i);
        else if (a === 'unwrong') self.unwrong(i);
        return;
      }
      if (self.hide && e.target.closest('.w-mean, .w-syn, .w-ex')) card.classList.toggle('peek');
      if (i !== self.cur) self.select(i, { scroll: false });
    });

    keepFocus($('#w-nav'));
    keepFocus($('#w-bar'));
    $('#w-nav').addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (b) self.move(b.dataset.act === 'next' ? 1 : -1);
    });
    $('#w-bar').addEventListener('click', function (e) {
      var b = e.target.closest('[data-act]');
      if (!b) return;
      var a = b.dataset.act;
      if (a === 'say') self.say();
      else if (a === 'star') self.toggleStar();
      else if (a === 'auto') { if (!self.auto) self.startAuto(); else if (self.autoPaused) self.resumeAuto(); else self.pauseAuto(); }
      else if (a === 'stop') self.stopAuto();
      else if (a === 'hide') self.toggleHide();
      else if (a === 'prev' || a === 'next') self.move(a === 'next' ? 1 : -1);
    });

    $('#w-btn-quiz').addEventListener('click', function () { self.openQuiz(); });
    $('#w-btn-dict').addEventListener('click', function () { self.openDict(); });
    $('#w-btn-print').addEventListener('click', function () { self.openPrint(); });

    // 背词弹窗
    bindSeg('mq-order');
    $('#mq-chunks').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.group != null) {
        var g = b.dataset.group;
        var items = self.deck.words.filter(function (w) { return w.group === g; });
        return self.startQuiz(segValue('mq-order') === 'rand' ? shuffle(items) : items, groupName(self.deck, g));
      }
      $('#mq-from').value = b.dataset.from;
      $('#mq-to').value = b.dataset.to;
      $$('#mq-chunks button').forEach(function (x) { x.classList.toggle('on', x === b); });
    });
    $('#mq-start').addEventListener('click', function () {
      var items = self.rangeItems('mq');
      if (items) self.startQuiz(items, self.listLabel());
    });
    $('#mq-wrong').addEventListener('click', function () { self.startQuiz(self.deckWords(self.wrong), '没记住的词'); });
    $('#mq-star').addEventListener('click', function () { self.startQuiz(self.deckWords(self.star), '重点词'); });
    $('#mq-rand').addEventListener('click', function () { self.startQuiz(shuffle(self.list).slice(0, 100), '随机 100 个'); });

    // 背词界面
    keepFocus($('#w-quiz'));
    $('#w-quiz').addEventListener('click', function (e) {
      var b = e.target.closest('[data-q]');
      if (b) self.quizAnswer(b.dataset.q === 'yes');
    });
    $('#q-say').addEventListener('click', function () { self.quizSay(); });
    $('#q-end').addEventListener('click', function () { self.quizFinish(); });

    // 听写弹窗
    bindSeg('md-mode', function (v) { $('#md-auto').hidden = v !== 'auto'; });
    bindSeg('md-order'); bindSeg('md-rep'); bindSeg('md-gap');
    $('#md-start').addEventListener('click', function () {
      var items = self.rangeItems('md');
      if (!items) return;
      if (segValue('md-mode') === 'auto') self.startPlayer(items, +segValue('md-rep'), +segValue('md-gap'));
      else self.startDict(items);
    });

    // 打字听写
    $('#d-input').addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); self.dictConfirm(); }
      else if (e.key === 'Tab') { e.preventDefault(); self.dictSay(); }
      else if (e.key === 'Escape') { e.preventDefault(); self.dictFinish(); }
    });
    $('#d-say').addEventListener('click', function () { self.dictSay(); $('#d-input').focus(); });
    $('#d-end').addEventListener('click', function () { self.dictFinish(); });

    // 自动播报
    keepFocus($('#w-player'));
    $('#p-pause').addEventListener('click', function () { self.playerPause(); });
    $('#p-skip').addEventListener('click', function () { self.playerSkip(); });
    $('#p-stop').addEventListener('click', function () { self.playerFinish(false); });

    // 打印 & 结果弹窗
    bindSeg('mp-content'); bindSeg('mp-pages');
    $('#mp-go').addEventListener('click', function () { self.print(segValue('mp-content') === 'full', segValue('mp-pages')); });
    $('#mr-actions').addEventListener('click', function (e) {
      var b = e.target.closest('[data-i]');
      if (!b) return;
      var a = self._resultActs[+b.dataset.i];
      Modal.close('m-result');
      if (a && a.fn) a.fn();
    });
  },

  enter: function () {
    $('#v-words').hidden = false;
    this.buildDeckSelect();
    var ids = Data.words.map(function (x) { return x.id; });
    if (this.deck && ids.indexOf(this.deck.id) >= 0) { this.syncFloat(); return; }
    var last = Store.get('words.last');
    var id = ids.indexOf(last) >= 0 ? last : ids[0];
    if (id) this.load(id);
    else {
      this.deck = null; this.list = []; this.cur = -1;
      $('#w-list').innerHTML = '';
      this.showEmpty('还没有单词本。点右上角「导入」选择 JSON 文件，或把文件放进 data/words/ 后运行 tools/build_index.py。');
    }
  },

  leave: function () {
    this.stopAuto();
    if (this.mode === 'quiz') { this.quiz = null; $('#w-quiz').hidden = true; }
    if (this.mode === 'dict') { this.dict = null; $('#w-dict').hidden = true; }
    if (this.mode === 'player') { this.player.gen++; clearTimeout(this.player.timer); this.player = null; $('#w-player').hidden = true; }
    this.mode = null;
    TTS.stop();
    $('#w-nav').hidden = true;
    $('#w-bar').hidden = true;
  },

  // ------------------------------------------------------------ 加载与渲染
  buildDeckSelect: function () {
    var cats = [], by = {};
    Data.words.forEach(function (d) {
      var c = d.category || '其他';
      if (!by[c]) { by[c] = []; cats.push(c); }
      by[c].push(d);
    });
    $('#w-deck').innerHTML = cats.map(function (c) {
      return '<optgroup label="' + esc(c) + '">' + by[c].map(function (d) {
        return '<option value="' + esc(d.id) + '">' + esc(d.title) + '（' + d.count + '）' + (d.imported ? ' · 导入' : '') + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
    if (this.deck) $('#w-deck').value = this.deck.id;
  },

  load: function (id) {
    var self = this;
    this.stopAuto();
    $('#w-list').innerHTML = '<p class="loading">加载中…</p>';
    return Data.deck(id).then(function (deck) {
      self.deck = deck;
      $('#w-search').value = '';
      Store.set('words.last', id);
      self.star = new Set(Store.get('words.' + id + '.star', []));
      self.wrong = new Set(Store.get('words.' + id + '.wrong', []));
      self.ui = Object.assign({ group: '', sort: 'order', tab: 'all', cur: 0 }, Store.get('words.' + id + '.ui', {}));
      var hasFreq = deck.words.some(function (w) { return w.freq; });
      var opt = $('#w-sort option[value=freq]');
      opt.hidden = opt.disabled = !hasFreq;
      if (!hasFreq && self.ui.sort === 'freq') self.ui.sort = 'order';
      $('#w-sort').value = self.ui.sort;
      $('#w-deck').value = id;
      self.buildGroupSelect();
      $('#w-deck').title = deck.description || '选择单词本';   // 单词本简介只放在悬停提示里
      $('#w-list').style.setProperty('--wcol', self.headWidth(deck.words));
      self.refresh(self.ui.cur);
    }).catch(function (e) {
      $('#w-list').innerHTML = '';
      self.showEmpty('加载失败：' + e.message);
    });
  },

  /** 卡片左边单词一栏的宽度（rem）：这个单词本里九成的词连音标、🔊 一行放得下，释义对齐在右边。
   *  词句改写这种整句的，左右各占一半。按字数估，长的个别词在栏里换行。 */
  headWidth: function (words) {
    var w = words.map(function (x) {
      return x.word.length * 0.6 + (x.phonetic ? x.phonetic.length * 0.45 + 0.6 : 0) + 1.9;
    }).sort(function (a, b) { return a - b; });
    var p = w[Math.floor((w.length - 1) * 0.9)] || 8;
    return p > 24 ? '45%' : Math.max(7, Math.ceil(p * 2) / 2) + 'rem';
  },

  buildGroupSelect: function () {
    var d = this.deck, groups = [], count = Object.create(null);
    d.words.forEach(function (w) {
      if (w.group === '') return;
      if (!(w.group in count)) { count[w.group] = 0; groups.push(w.group); }
      count[w.group]++;
    });
    var sel = $('#w-group');
    sel.hidden = !groups.length;
    sel.innerHTML = '<option value="">全部分组</option>' + groups.map(function (g) {
      return '<option value="' + esc(g) + '">' + esc(groupName(d, g)) + '（' + count[g] + '）</option>';
    }).join('');
    if (groups.indexOf(this.ui.group) < 0) this.ui.group = '';
    sel.value = this.ui.group;
  },

  compute: function () {
    var self = this, g = this.ui.group, tab = this.ui.tab;
    var L = this.deck.words.filter(function (w) {
      if (g && w.group !== g) return false;
      if (tab === 'star') return self.star.has(w.key);
      if (tab === 'wrong') return self.wrong.has(w.key);
      return true;
    });
    if (this.ui.sort === 'freq') L.sort(function (a, b) { return (b.freq - a.freq) || (a.n - b.n); });
    else if (this.ui.sort === 'alpha') L.sort(function (a, b) { return a.key < b.key ? -1 : a.key > b.key ? 1 : a.n - b.n; });
    this.list = L;
  },

  refresh: function (cur) {
    this.compute();
    this._search = { q: '', hits: [], pos: -1 };
    var self = this, wrongTab = this.ui.tab === 'wrong';
    $('#w-list').classList.toggle('hide-mean', this.hide);
    $('#w-list').innerHTML = this.list.map(function (w, i) { return self.cardHTML(w, i, wrongTab); }).join('');
    this.updateTabs();
    this.cur = -1;
    if (this.list.length) {
      var i = clamp(cur || 0, 0, this.list.length - 1);
      this.select(i, { instant: true, scroll: i > 0 });
    } else {
      this.ui.cur = 0;
      this.saveUI();
      this.syncFloat();
    }
  },

  cardHTML: function (w, i, wrongTab) {
    var st = this.star.has(w.key), tags = '';
    if (w.freq) tags += '<span class="tag f' + (w.freq >= 20 ? 3 : w.freq >= 12 ? 2 : 1) + '">考频 ' + w.freq + '</span>';
    if (w.group !== '' && !this.ui.group) tags += '<span class="tag">' + esc(groupName(this.deck, w.group)) + '</span>';
    return '<div class="wcard' + (st ? ' starred' : '') + '" data-i="' + i + '">' +
      '<span class="w-no">' + (w.n + 1) + '</span>' +
      '<div class="w-body"><div class="w-head"><span class="w-word">' + esc(w.word) + '</span>' +
      (w.phonetic ? '<span class="w-phon">/' + esc(w.phonetic) + '/</span>' : '') +
      '<button class="w-say" data-act="say" title="发音">🔊</button></div>' +
      '<div class="w-text"><div class="w-mean">' + esc(w.meaning) + '</div>' +
      (w.syn ? '<div class="w-syn">≈ ' + esc(w.syn) + '</div>' : '') +
      (w.example ? '<div class="w-ex">' + esc(w.example) + '</div>' : '') + '</div>' +
      (tags ? '<div class="w-tags">' + tags + '</div>' : '') + '</div>' +
      (wrongTab ? '<button class="w-unwrong" data-act="unwrong" title="移出「没记住」">✓ 记住了</button>' : '') +
      '<button class="w-star" data-act="star" title="标重点 (D)">' + (st ? '★' : '☆') + '</button></div>';
  },

  updateTabs: function () {
    var g = this.ui.group, self = this, all = 0, st = 0, wr = 0;
    this.deck.words.forEach(function (w) {
      if (g && w.group !== g) return;
      all++;
      if (self.star.has(w.key)) st++;
      if (self.wrong.has(w.key)) wr++;
    });
    $('#w-n-all').textContent = all;
    $('#w-n-star').textContent = st;
    $('#w-n-wrong').textContent = wr;
    $$('#w-tabs [data-tab]').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === self.ui.tab); });
    if (this.list.length) $('#w-empty').hidden = true;
    else this.showEmpty(this.ui.tab === 'star' ? '还没有重点词。浏览时按 D（或 →）标记。'
      : this.ui.tab === 'wrong' ? '「没记住」是空的。背词时选「没记住」、听写拼错的词会出现在这里。' : '这个分组没有单词。');
  },

  showEmpty: function (msg) { var el = $('#w-empty'); el.textContent = msg; el.hidden = false; },

  listLabel: function () {
    var parts = [];
    if (this.ui.group) parts.push(groupName(this.deck, this.ui.group));
    if (this.ui.tab === 'star') parts.push('★ 重点');
    else if (this.ui.tab === 'wrong') parts.push('✗ 没记住');
    if (this.ui.sort !== 'order') parts.push(this.ui.sort === 'freq' ? '按考频' : '按字母');
    return parts.length ? parts.join(' · ') : '全部单词';
  },

  saveUI: function () { if (this.deck) Store.set('words.' + this.deck.id + '.ui', this.ui); },
  saveSets: function () {
    Store.set('words.' + this.deck.id + '.star', Array.from(this.star));
    Store.set('words.' + this.deck.id + '.wrong', Array.from(this.wrong));
  },
  deckWords: function (set) { return this.deck.words.filter(function (w) { return set.has(w.key); }); },

  // ------------------------------------------------------------ 浏览
  select: function (i, opts) {
    opts = opts || {};
    if (!this.list.length) return;
    i = clamp(i, 0, this.list.length - 1);
    var box = $('#w-list'), old = box.children[this.cur];
    if (old) { old.classList.remove('cur'); old.classList.remove('peek'); }
    this.cur = i;
    var el = box.children[i];
    if (el) {
      el.classList.add('cur');
      if (opts.scroll !== false) el.scrollIntoView({ block: 'center', behavior: opts.instant ? 'auto' : 'smooth' });
    }
    this.ui.cur = i;
    this.saveUI();
    this.syncFloat();
  },

  move: function (d) {
    if (!this.list.length) return;
    var i = this.cur < 0 ? 0 : this.cur + d;
    if (i < 0 || i >= this.list.length) { toast(i < 0 ? '已经是第一个' : '已经是最后一个'); return; }
    this.select(i);
    if (this.auto && !this.autoPaused) this.autoRestart();
    else if (Settings.get().wordAutoSpeak) this.say();
  },

  say: function () {
    var w = this.list[this.cur];
    if (!w) return;
    if (this.auto && !this.autoPaused) this.autoRestart();
    else TTS.speak(w.word);
  },

  toggleStar: function (i) {
    if (i == null) i = this.cur;
    var w = this.list[i];
    if (!w) return;
    var on = !this.star.has(w.key);
    if (on) this.star.add(w.key); else this.star.delete(w.key);
    this.saveSets();
    toast(on ? '★ 已标重点：' + w.word : '已取消重点：' + w.word);
    if (this.ui.tab === 'star' && !on) { this.refresh(i); return; }
    var el = $('#w-list').children[i];
    if (el) { el.classList.toggle('starred', on); el.querySelector('.w-star').textContent = on ? '★' : '☆'; }
    this.updateTabs();
    this.syncFloat();
  },

  unwrong: function (i) {
    var w = this.list[i];
    if (!w) return;
    this.wrong.delete(w.key);
    this.saveSets();
    toast('已移出「没记住」：' + w.word);
    this.refresh(i);
  },

  toggleHide: function () {
    this.hide = !this.hide;
    $('#w-list').classList.toggle('hide-mean', this.hide);
    $$('#w-list .peek').forEach(function (c) { c.classList.remove('peek'); });
    this.syncFloat();
  },

  peek: function () {
    if (!this.hide) { toast('先按 H 隐藏释义，再用 X 偷看'); return; }
    var el = $('#w-list').children[this.cur];
    if (el) el.classList.toggle('peek');
  },

  search: function (raw) {
    var q = normWord(raw);
    if (!q || !this.deck) return;
    var s = this._search;
    if (q !== s.q) s = this._search = { q: q, hits: this.rank(this.list, q), pos: -1 };
    if (!s.hits.length) {
      if (!this.rank(this.deck.words, q).length) {
        var input = $('#w-search');
        input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
        toast('没找到：' + raw);
        return;
      }
      this.ui.group = ''; this.ui.tab = 'all';
      $('#w-group').value = '';
      this.refresh(0);
      toast('当前筛选里没有，已切换到全部单词');
      s = this._search = { q: q, hits: this.rank(this.list, q), pos: -1 };
    }
    s.pos = (s.pos + 1) % s.hits.length;
    this.select(s.hits[s.pos]);
    if (s.hits.length > 1) toast('第 ' + (s.pos + 1) + ' / ' + s.hits.length + ' 个结果，回车看下一个');
    if (Settings.get().wordAutoSpeak) this.say();
  },

  /** 精确 > 前缀 > 包含 > 释义/同义词包含 */
  rank: function (L, q) {
    var b = [[], [], [], []];
    L.forEach(function (w, i) {
      var p = w.key.indexOf(q);
      if (w.key === q) b[0].push(i);
      else if (p === 0) b[1].push(i);
      else if (p > 0) b[2].push(i);
      else if ((w.meaning + ' ' + w.syn).toLowerCase().indexOf(q) >= 0) b[3].push(i);
    });
    return b[0].concat(b[1], b[2], b[3]);
  },

  syncFloat: function () {
    var on = this.cur >= 0 && this.list.length > 0 && !this.mode && !$('#v-words').hidden;
    $('#w-nav').hidden = !on;
    $('#w-bar').hidden = !on;
    if (!on) return;
    var w = this.list[this.cur];
    $('#w-pos').innerHTML = (this.cur + 1) + '<br>/<br>' + this.list.length;
    $('#w-bar-star').textContent = this.star.has(w.key) ? '★' : '☆';
    $('#w-bar-auto').textContent = !this.auto ? '▶ 连读' : this.autoPaused ? '▶ 继续' : '⏸ 暂停';
    $('#w-bar-stop').hidden = !this.auto;
    $('#w-bar-hide').textContent = this.hide ? '显示释义' : '隐藏释义';
  },

  // ------------------------------------------------------------ 连读
  startAuto: function () {
    if (!this.list.length) return;
    if (this.cur < 0) this.select(0);
    this.auto = true;
    this.autoPaused = false;
    this.autoRestart();
  },
  autoRestart: function () {
    var self = this, gen = ++this.autoGen, w = this.list[this.cur];
    clearTimeout(this.autoTimer);
    this.syncFloat();
    if (!w) return this.stopAuto();
    TTS.speak(w.word, {
      onend: function () {
        if (gen !== self.autoGen) return;
        self.autoTimer = setTimeout(function () {
          if (gen !== self.autoGen) return;
          if (self.cur >= self.list.length - 1) { self.stopAuto(); toast('连读结束'); return; }
          self.select(self.cur + 1);
          self.autoRestart();
        }, 800);
      }
    });
  },
  pauseAuto: function () { this.autoPaused = true; this.autoGen++; clearTimeout(this.autoTimer); TTS.stop(); this.syncFloat(); },
  resumeAuto: function () { this.autoPaused = false; this.autoRestart(); },
  stopAuto: function () {
    if (!this.auto) return;
    this.auto = false; this.autoPaused = false; this.autoGen++;
    clearTimeout(this.autoTimer);
    TTS.stop();
    this.syncFloat();
  },

  // ------------------------------------------------------------ 键盘
  onKey: function (e, typing) {
    var k = keyOf(e);
    if (this.mode === 'quiz') {
      if (k === 'a' || k === 'ArrowLeft') this.quizAnswer(true);
      else if (k === 'd' || k === 'ArrowRight') this.quizAnswer(false);
      else if ((k === ' ' || k === 'h' || k === 'Enter') && this.quiz.phase === 1) this.quizAnswer(true);
      else if (k === 'w' || k === 'ArrowUp') this.quizSay();
      else if (k === 'Escape') this.quizFinish();
      else return;
      e.preventDefault();
      return;
    }
    if (this.mode === 'dict') return;   // 输入框自己处理 Enter / Tab / Esc
    if (this.mode === 'player') {
      if (k === ' ') { e.preventDefault(); this.playerPause(); }
      else if (k === 'Escape') { e.preventDefault(); this.playerFinish(false); }
      return;
    }
    if (typing) return;
    if (k === ' ' && this.auto) { e.preventDefault(); if (this.autoPaused) this.resumeAuto(); else this.pauseAuto(); return; }
    switch (k) {
      case 's': case 'ArrowDown': this.move(1); break;
      case 'w': case 'ArrowUp': this.move(-1); break;
      case 'a': case 'ArrowLeft': this.say(); break;
      case 'd': case 'ArrowRight': this.toggleStar(); break;
      case 'h': this.toggleHide(); break;
      case 'x': this.peek(); break;
      case '/': $('#w-search').focus(); $('#w-search').select(); break;
      case '?': toggleKeys('w-keys'); break;
      case 'Escape': if (!this.auto) return; this.stopAuto(); break;
      default: return;
    }
    e.preventDefault();
  },

  // ------------------------------------------------------------ 范围选择（背词 / 听写弹窗共用）
  fillRange: function (prefix) {
    var N = this.list.length;
    $('#' + prefix + '-from').value = 1;
    $('#' + prefix + '-to').value = N;
    $('#' + prefix + '-from').max = $('#' + prefix + '-to').max = N;
  },
  rangeItems: function (prefix) {
    var N = this.list.length;
    var a = parseInt($('#' + prefix + '-from').value, 10), b = parseInt($('#' + prefix + '-to').value, 10);
    if (!(a >= 1 && b >= a && b <= N)) { toast('请输入有效范围：1 – ' + N); return null; }
    var items = this.list.slice(a - 1, b);
    var order = segValue(prefix + '-order');
    return order === 'rand' ? shuffle(items) : items;
  },

  // ------------------------------------------------------------ 背词
  openQuiz: function () {
    if (!this.deck) return;
    var N = this.list.length, d = this.deck, html = '';
    $('#mq-info').textContent = d.title + ' · ' + this.listLabel() + ' · ' + N + ' 词';
    this.fillRange('mq');
    var groups = [];
    if (!this.ui.group && this.ui.tab === 'all') {
      d.words.forEach(function (w) { if (w.group !== '' && groups.indexOf(w.group) < 0) groups.push(w.group); });
    }
    if (groups.length > 1) {
      html = groups.map(function (g) { return '<button data-group="' + esc(g) + '">' + esc(groupName(d, g)) + '</button>'; }).join('');
    } else {
      var chunk = N > 1000 ? 200 : 100;
      if (N > chunk && N <= 3000) {
        for (var s = 0; s < N; s += chunk) {
          var e = Math.min(N, s + chunk);
          html += '<button data-from="' + (s + 1) + '" data-to="' + e + '">' + (s + 1) + '–' + e + '</button>';
        }
      }
    }
    $('#mq-chunks').innerHTML = html;
    $('#mq-chunks').hidden = !html;
    $('#mq-wrong b').textContent = this.wrong.size;
    $('#mq-wrong').disabled = !this.wrong.size;
    $('#mq-star b').textContent = this.star.size;
    $('#mq-star').disabled = !this.star.size;
    $('#mq-start').disabled = $('#mq-rand').disabled = !N;
    Modal.open('m-quiz');
  },

  startQuiz: function (items, label) {
    Modal.close('m-quiz');
    if (!items.length) { toast('没有可背的单词'); return; }
    this.stopAuto();
    this.quiz = { items: items, i: 0, phase: 1, knew: 0, forgot: [], cleared: 0, label: label };
    this.mode = 'quiz';
    $('#w-quiz').hidden = false;
    this.syncFloat();
    this.quizShow();
  },

  quizShow: function () {
    var q = this.quiz, w = q.items[q.i];
    if (!w) return this.quizFinish();
    q.phase = 1;
    $('#q-fill').style.width = (q.i / q.items.length * 100) + '%';
    $('#q-pos').textContent = (q.i + 1) + ' / ' + q.items.length;
    $('#q-no').textContent = q.label + ' · #' + (w.n + 1);
    $('#q-word').textContent = w.word;
    $('#q-phon').textContent = w.phonetic ? '/' + w.phonetic + '/' : '';
    $('#q-mean').textContent = w.meaning || '（无释义）';
    $('#q-syn').textContent = w.syn ? '≈ ' + w.syn : '';
    $('#q-answer').classList.remove('show');
    $('#q-ask1').hidden = false;
    $('#q-ask2').hidden = true;
    if (Settings.get().wordAutoSpeak) this.quizSay();
  },

  quizSay: function () { var q = this.quiz; if (q && q.items[q.i]) TTS.speak(q.items[q.i].word); },

  quizAnswer: function (yes) {
    var q = this.quiz;
    if (!q) return;
    if (q.phase === 1) {
      q.phase = 2;
      $('#q-answer').classList.add('show');
      $('#q-ask1').hidden = true;
      $('#q-ask2').hidden = false;
      return;
    }
    var w = q.items[q.i];
    if (yes) { q.knew++; if (this.wrong.delete(w.key)) q.cleared++; }
    else { q.forgot.push(w); this.wrong.add(w.key); }
    this.saveSets();
    q.i++;
    this.quizShow();
  },

  quizFinish: function () {
    var q = this.quiz, self = this;
    if (!q) return;
    this.quiz = null;
    this.mode = null;
    $('#w-quiz').hidden = true;
    TTS.stop();
    if (this.ui.tab === 'wrong') this.refresh(this.cur); else { this.updateTabs(); this.syncFloat(); }
    var done = q.knew + q.forgot.length;
    if (!done) return;
    var list = q.forgot.map(function (w) {
      return '<div class="ri bad"><b>' + esc(w.word) + '</b><span>' + esc(w.meaning) + '</span></div>';
    }).join('');
    var note = q.cleared ? '<p class="hint">原来在「✗ 没记住」里、这次记住的 ' + q.cleared + ' 个已移出。</p>' : '';
    this.showResult({
      title: q.i >= q.items.length ? '本轮背完了 🎉' : '本轮已结束',
      stats: [['记住', q.knew, 'good'], ['没记住', q.forgot.length, 'bad'], ['共背', done]],
      list: (list ? '<h3>没记住的（已加入「✗ 没记住」）</h3>' + list : '') + note,
      actions: [
        q.forgot.length ? { label: '再背一遍没记住的', primary: true, fn: function () { self.startQuiz(q.forgot, '再背一遍'); } } : null,
        { label: '完成', primary: !q.forgot.length }
      ]
    });
  },

  showResult: function (o) {
    $('#mr-title').textContent = o.title;
    $('#mr-stats').innerHTML = o.stats.map(function (s) {
      return '<div class="stat ' + (s[2] || '') + '"><b>' + s[1] + '</b><span>' + esc(s[0]) + '</span></div>';
    }).join('');
    $('#mr-list').innerHTML = o.list || '';
    $('#mr-list').hidden = !o.list;
    this._resultActs = (o.actions || []).filter(Boolean);
    $('#mr-actions').innerHTML = this._resultActs.map(function (a, i) {
      return '<button class="btn' + (a.primary ? ' btn-primary' : '') + '" data-i="' + i + '">' + esc(a.label) + '</button>';
    }).join('');
    Modal.open('m-result');
  },

  // ------------------------------------------------------------ 听写
  openDict: function () {
    if (!this.deck) return;
    if (!this.list.length) { toast('当前列表为空'); return; }
    $('#md-info').textContent = this.deck.title + ' · ' + this.listLabel() + ' · ' + this.list.length + ' 词';
    this.fillRange('md');
    if (this.cur > 0) {
      $('#md-from').value = this.cur + 1;
      $('#md-to').value = Math.min(this.list.length, this.cur + 20);
    } else $('#md-to').value = Math.min(this.list.length, 20);
    Modal.open('m-dict');
  },

  startDict: function (items) {
    Modal.close('m-dict');
    if (!items.length) { toast('没有可听写的单词'); return; }
    this.stopAuto();
    this.mode = 'dict';
    this.dict = { items: items, i: 0, results: [], answered: false, cleared: 0 };
    $('#w-dict').hidden = false;
    this.syncFloat();
    this.dictShow();
  },

  dictShow: function () {
    var d = this.dict, w = d.items[d.i], self = this;
    if (!w) return this.dictFinish();
    d.answered = false;
    $('#d-fill').style.width = (d.i / d.items.length * 100) + '%';
    $('#d-pos').textContent = (d.i + 1) + ' / ' + d.items.length;
    $('#d-no').textContent = '第 ' + (d.i + 1) + ' 个';
    var inp = $('#d-input');
    inp.value = ''; inp.readOnly = false; inp.className = '';
    inp.focus();
    $('#d-feedback').innerHTML = '';
    $('#d-feedback').className = 'd-feedback';
    this.dictScore();
    setTimeout(function () { if (self.dict === d && !d.answered) self.dictSay(); }, 250);
  },

  dictSay: function () { var d = this.dict; if (d && d.items[d.i]) TTS.speak(d.items[d.i].word); },

  dictScore: function () {
    var r = this.dict.results, ok = r.filter(function (x) { return x.ok; }).length;
    $('#d-score').textContent = r.length ? '已答 ' + r.length + ' · ✓ ' + ok + ' · ✗ ' + (r.length - ok) : '空回车 = 不会，直接看答案';
  },

  dictConfirm: function () {
    var d = this.dict, inp = $('#d-input');
    if (!d) return;
    if (d.answered) { d.i++; this.dictShow(); return; }
    var w = d.items[d.i], typed = str(inp.value), ok = normWord(typed) === normWord(w.word);
    d.results.push({ w: w, typed: typed, ok: ok });
    d.answered = true;
    if (ok) { if (this.wrong.delete(w.key)) d.cleared++; } else this.wrong.add(w.key);
    this.saveSets();
    inp.readOnly = true;
    inp.className = ok ? 'ok' : 'bad';
    var fb = $('#d-feedback');
    fb.className = 'd-feedback ' + (ok ? 'ok' : 'bad');
    fb.innerHTML = (ok ? '✓ 正确' : '✗ 正确拼写：<b>' + esc(w.word) + '</b>') +
      (w.phonetic ? ' /' + esc(w.phonetic) + '/' : '') + '<br><small>' + esc(w.meaning) + '</small>';
    $('#d-no').textContent = '回车 → 下一个';
    this.dictScore();
    if (!ok) TTS.speak(w.word);
  },

  dictFinish: function () {
    var d = this.dict, self = this;
    if (!d) return;
    this.dict = null;
    this.mode = null;
    $('#w-dict').hidden = true;
    $('#d-input').blur();
    TTS.stop();
    if (this.ui.tab === 'wrong') this.refresh(this.cur); else { this.updateTabs(); this.syncFloat(); }
    if (!d.results.length) return;
    var bad = d.results.filter(function (r) { return !r.ok; });
    var note = [bad.length ? '拼错的 ' + bad.length + ' 个已加入「✗ 没记住」' : '',
      d.cleared ? '拼对的 ' + d.cleared + ' 个已从「✗ 没记住」移出' : ''].filter(Boolean).join('；');
    this.showResult({
      title: '听写结果',
      stats: [['正确', d.results.length - bad.length, 'good'], ['错误', bad.length, 'bad'], ['共', d.results.length]],
      list: d.results.map(function (r) {
        return '<div class="ri ' + (r.ok ? 'good' : 'bad') + '"><b>' + esc(r.w.word) + '</b>' +
          (r.ok ? '' : '<s>' + esc(r.typed || '（空）') + '</s>') + '<span>' + esc(r.w.meaning) + '</span></div>';
      }).join('') + (note ? '<p class="hint">' + note + '。</p>' : ''),
      actions: [
        bad.length ? { label: '重新听写错的', primary: true, fn: function () { self.startDict(bad.map(function (r) { return r.w; })); } } : null,
        { label: '完成', primary: !bad.length }
      ]
    });
  },

  startPlayer: function (items, rep, gap) {
    Modal.close('m-dict');
    if (!items.length) { toast('没有可听写的单词'); return; }
    this.stopAuto();
    this.mode = 'player';
    this.player = { items: items, i: 0, heard: 0, rep: rep || 1, gap: gap || 5, left: rep || 1, paused: false, gen: 0, timer: null };
    $('#w-player').hidden = false;
    this.syncFloat();
    this.playerStep();
  },

  playerShow: function () {
    var p = this.player, n = p.items.length, cur = p.rep - p.left + 1;
    $('#p-fill').style.width = (p.i / n * 100) + '%';
    $('#p-pos').textContent = '第 ' + Math.min(p.i + 1, n) + ' / ' + n + ' 个' + (p.paused ? '（已暂停）' : '');
    $('#p-dots').textContent = p.rep > 1 ? '●'.repeat(cur) + '○'.repeat(Math.max(0, p.rep - cur)) : '';
    $('#p-pause').firstChild.textContent = p.paused ? '继续 ' : '暂停 ';
  },

  playerStep: function () {
    var p = this.player, self = this;
    if (!p || p.paused) return;
    if (p.i >= p.items.length) { this.playerFinish(true); return; }
    p.heard = Math.max(p.heard, p.i + 1);
    this.playerShow();
    var gen = ++p.gen;
    TTS.speak(p.items[p.i].word, {
      onend: function () {
        if (self.player !== p || gen !== p.gen || p.paused) return;
        p.left--;
        var wait = p.left > 0 ? 1200 : p.gap * 1000;
        if (p.left <= 0) { p.left = p.rep; p.i++; }
        p.timer = setTimeout(function () { if (gen === p.gen) self.playerStep(); }, wait);
      }
    });
  },

  playerPause: function () {
    var p = this.player;
    if (!p) return;
    p.paused = !p.paused;
    if (p.paused) { p.gen++; clearTimeout(p.timer); TTS.stop(); this.playerShow(); }
    else { p.left = p.rep; this.playerStep(); }
  },

  playerSkip: function () {
    var p = this.player;
    if (!p) return;
    p.gen++; clearTimeout(p.timer); TTS.stop();
    p.i++; p.left = p.rep;
    if (p.i >= p.items.length) { this.playerFinish(true); return; }
    if (p.paused) this.playerShow(); else this.playerStep();
  },

  playerFinish: function (completed) {
    var p = this.player;
    if (!p) return;
    p.gen++; clearTimeout(p.timer); TTS.stop();
    this.player = null;
    this.mode = null;
    $('#w-player').hidden = true;
    this.syncFloat();
    var heard = p.items.slice(0, completed ? p.items.length : p.heard);
    if (!heard.length) return;
    this.showResult({
      title: completed ? '听写完成，核对答案' : '听写已停止，核对答案',
      stats: [['共', heard.length]],
      list: heard.map(function (w, i) {
        return '<div class="ri"><b>' + (i + 1) + '. ' + esc(w.word) + '</b><span>' + esc(w.meaning) + '</span></div>';
      }).join(''),
      actions: [{ label: '完成', primary: true }]
    });
  },

  // ------------------------------------------------------------ 打印
  openPrint: function () {
    if (!this.deck || !this.list.length) { toast('当前列表为空'); return; }
    $('#mp-info').textContent = this.deck.title + ' · ' + this.listLabel() + ' · ' + this.list.length + ' 词 · ' +
      Math.ceil(this.list.length / 100) + ' 页';
    Modal.open('m-print');
  },

  print: function (withMeaning, pages) {
    var L = this.list, per = 100, total = Math.ceil(L.length / per), html = '';
    var title = this.deck.title + (this.listLabel() === '全部单词' ? '' : ' · ' + this.listLabel());
    for (var p = 0; p < total; p++) {
      var num = p + 1;
      if ((pages === 'odd' && num % 2 === 0) || (pages === 'even' && num % 2 === 1)) continue;
      html += '<section class="print-page"><div class="print-title">' + esc(title) + ' · 第 ' + num + ' / ' + total + ' 页</div><div class="print-cols">' +
        L.slice(p * per, (p + 1) * per).map(function (w) {
          return '<div class="pl"><b>' + (w.n + 1) + '. ' + esc(w.word) + '</b> ' + (w.phonetic ? '/' + esc(w.phonetic) + '/ ' : '') +
            (withMeaning ? esc(w.meaning) : '') + '</div>';
        }).join('') + '</div></section>';
    }
    $('#print-area').innerHTML = html;
    Modal.close('m-print');
    setTimeout(function () { window.print(); }, 60);
  }
};
