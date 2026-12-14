/* reading.js — 阅读精翻：书架（按年份筛选）、逐句翻译练习（底部悬浮面板）、句子收藏 / 加粗
 * 句子的收藏 / 加粗 / 我的译文 / 是否看过译文 都按句子 key（英文原句的哈希）保存，数据文件改动顺序也不会错位。 */
'use strict';

var CAT_ORDER = ['CET-4', 'CET-6', '考研英语一', '考研英语二', '考研', '雅思', '外刊'];
function catRank(c) { var i = CAT_ORDER.indexOf(c || ''); return i < 0 ? 99 : i; }
function yearOf(c) { var m = /^(\d{4})/.exec(c.date || ''); return m ? m[1] : ''; }

var Reading = {
  sub: null,                     // 'library' | 'practice'
  ui: { cat: '全部', q: '', bi: false, year: '', fold: false },   // year：书架上选的年份（'all' = 全部）；fold：底部面板收起
  fav: [], favKeys: {}, bold: {}, mine: {}, seen: {}, prog: {},
  P: null,                       // 当前练习：{ kind, cid, pid, colTitle, title, sents, paras, i, revealed }
  _saveTimer: null,
  _ph: -1,                       // 底部面板上次量到的高度

  init: function () {
    var self = this;
    this.reloadStore();

    $('#r-cats').addEventListener('click', function (e) {
      var b = e.target.closest('[data-cat]');
      if (!b) return;
      self.ui.cat = b.dataset.cat;
      self.saveUI();
      self.renderCats();
      self.renderLibrary();
    });
    $('#r-years').addEventListener('click', function (e) {
      var b = e.target.closest('[data-year]');
      if (!b) return;
      self.ui.year = b.dataset.year;
      if (self.ui.q) { self.ui.q = ''; $('#r-search').value = ''; }   // 搜索时点年份 = 不搜了，看这一年
      self.saveUI();
      self.renderLibrary();
    });
    $('#r-search').addEventListener('input', function () { self.ui.q = this.value; self.renderLibrary(); });
    $('#r-search').addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); this.blur(); } });

    $('#pr-text').addEventListener('click', function (e) {
      if (e.target.closest('a')) return;
      var s = e.target.closest('.sent');
      if (s) self.go(+s.dataset.i);
    });
    keepFocus($('#pr-panel'));
    $('#pr-actions').addEventListener('click', function (e) { var b = e.target.closest('[data-act]'); if (b) self.act(b.dataset.act); });
    $('#pr-intro').addEventListener('click', function (e) { var b = e.target.closest('[data-act]'); if (b) self.act(b.dataset.act); });
    $('#pr-head').addEventListener('click', function (e) { if (!e.target.closest('[data-keys]')) self.setFold(!self.ui.fold); });
    $('#pr-bi').addEventListener('change', function () { self.setBilingual(this.checked); this.blur(); });
    // 面板高度会随内容和窗口宽度变：随时同步原文底部的留白
    var sync = function () { if (self.sub === 'practice') self.syncPanel(); };
    if (window.ResizeObserver) new ResizeObserver(sync).observe($('#pr-panel'));
    window.addEventListener('resize', sync);

    var inp = $('#pr-input');
    var idleTip = '按 Enter（或点这里）开始写译文';
    inp.placeholder = idleTip;
    inp.addEventListener('keydown', function (e) {
      if (e.isComposing || e.keyCode === 229) return;          // 输入法还在拼字
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); self.saveMine(); inp.blur(); self.toggleRef(true); }
      else if (e.key === 'Escape') { e.preventDefault(); inp.blur(); }
    });
    inp.addEventListener('input', function () {
      self.autosize();
      if (self.syncPanel()) self.showCur(false);              // 译文写长了面板变高：别挡住当前句
      self.queueSave();
    });
    inp.addEventListener('focus', function () { inp.placeholder = '写下你的译文… Enter 提交并显示参考译文 · Shift+Enter 换行 · Esc 退出输入'; });
    inp.addEventListener('blur', function () { self.saveMine(); inp.placeholder = idleTip; });
  },

  reloadStore: function () {
    this.fav = Store.get('reading.fav', []);
    this.bold = Store.get('reading.bold', {});
    this.mine = Store.get('reading.mine', {});
    this.seen = Store.get('reading.seen', {});
    this.prog = Store.get('reading.prog', {});
    Object.assign(this.ui, Store.get('reading.ui', {}));
    this.rebuildFavKeys();
  },
  rebuildFavKeys: function () {
    var m = {};
    this.fav.forEach(function (f) { m[f.k] = 1; });
    this.favKeys = m;
  },
  saveUI: function () { Store.set('reading.ui', { cat: this.ui.cat, bi: this.ui.bi, year: this.ui.year, fold: this.ui.fold }); },

  enter: function (args) {
    this.leave();
    if (!args.length) return this.showLibrary();
    if (args[0] === 'fav') return this.openFav();
    return this.openPassage(args[0], args[1], args[2]);
  },
  leave: function () {
    this.saveMine();
    TTS.stop();
    $('#pr-say').classList.remove('speaking');
    // 离开练习页：撤掉给底部面板留的空白和提示条的抬高
    this._ph = 0;
    document.documentElement.style.removeProperty('--panel-h');
    document.documentElement.style.removeProperty('--toast-b');
  },

  // ------------------------------------------------------------ 文章列表
  showLibrary: function () {
    this.sub = 'library';
    this.P = null;
    $('#v-practice').hidden = true;
    $('#v-reading').hidden = false;
    $('#r-search').value = this.ui.q;
    $('#r-fav-n').textContent = this.fav.length;
    this.renderCats();
    this.renderRecent();
    this.renderLibrary();
  },

  renderCats: function () {
    var cats = [], count = {}, imported = 0, self = this;
    Data.reading.forEach(function (c) {
      var k = c.category || '其他';
      if (!count[k]) { count[k] = 0; cats.push(k); }
      count[k]++;
      if (c.imported) imported++;
    });
    cats.sort(function (a, b) { return catRank(a) - catRank(b); });
    var chips = [['全部', Data.reading.length]].concat(cats.map(function (c) { return [c, count[c]]; }));
    if (imported) chips.push(['导入', imported]);
    if (!chips.some(function (c) { return c[0] === self.ui.cat; })) this.ui.cat = '全部';
    $('#r-cats').hidden = chips.length <= 2;            // 只有一类（「全部」就是它）时不显示分类按钮
    $('#r-cats').innerHTML = chips.map(function (c) {
      return '<button data-cat="' + esc(c[0]) + '"' + (c[0] === self.ui.cat ? ' class="on"' : '') + '>' + esc(c[0]) + ' <b>' + c[1] + '</b></button>';
    }).join('');
  },

  renderRecent: function () {
    var self = this;
    var items = Object.keys(this.prog).map(function (k) { return self.prog[k]; })
      .filter(function (r) { return r && r.t; })
      .sort(function (a, b) { return b.t - a.t; });
    var html = '', shown = 0;
    items.forEach(function (r) {
      if (shown >= 3) return;
      var c = Data.reading.find(function (x) { return x.id === r.cid; });
      var p = c && c.passages.find(function (x) { return x.id === r.pid; });
      if (!p) return;
      shown++;
      html += '<a class="recent-item" href="#/reading/' + encodeURIComponent(c.id) + '/' + encodeURIComponent(p.id) + '">' +
        '<span>继续</span><b>' + esc(c.title) + ' · ' + esc(p.title) + '</b><small>第 ' + (r.last + 1) + ' 句 · 已练 ' + r.n + '/' + p.sentences + '</small></a>';
    });
    $('#r-recent').innerHTML = html ? '<div class="recent">' + html + '</div>' : '';
  },

  renderLibrary: function () {
    var self = this, q = this.ui.q.trim().toLowerCase(), cat = this.ui.cat;
    var cols = Data.reading.filter(function (c) {
      return cat === '导入' ? c.imported : cat === '全部' || (c.category || '其他') === cat;
    });
    var year = this.renderYears(cols, !!q);
    cols = cols.filter(function (c) {
      if (!q) return !year || yearOf(c) === year;
      var text = c.title + ' ' + (c.date || '') + ' ' + c.passages.map(function (p) { return p.title + ' ' + (p.preview || ''); }).join(' ');
      return text.toLowerCase().indexOf(q) >= 0;
    });
    cols.sort(function (a, b) {
      return catRank(a.category) - catRank(b.category) || (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title, 'zh');
    });
    if (!cols.length) {
      $('#r-list').innerHTML = '<p class="empty">' + (Data.reading.length ? '没有匹配的文章。' :
        '还没有阅读材料。点右上角「导入」选择 JSON，或把文件放进 data/reading/ 后运行 tools/build_index.py。') + '</p>';
      return;
    }
    var html = '', lastCat = null, multiCat = cat === '全部' && cols.some(function (c) { return c.category !== cols[0].category; });
    cols.forEach(function (c) {
      if (multiCat && c.category !== lastCat) { lastCat = c.category; html += '<h2 class="r-cat">' + esc(c.category || '其他') + '</h2>'; }
      html += '<section class="rc card"><header class="rc-head"><h3>' + esc(c.title) + '</h3>' +
        (c.imported ? '<span class="tag tag-imp">导入</span>' : '') + '</header>' +
        c.passages.map(function (p) { return self.rowHTML(c, p); }).join('') + '</section>';
    });
    $('#r-list').innerHTML = html;
  },

  /** 年份按钮：新→旧，最后是「全部」；没选过或选的那年没有了就用最新一年。
   * 返回要筛的年份（'' = 不筛）。搜索时不按年份筛，按钮变淡。 */
  renderYears: function (cols, searching) {
    var ys = [], box = $('#r-years'), cur = this.ui.year;
    cols.forEach(function (c) { var y = yearOf(c); if (y && ys.indexOf(y) < 0) ys.push(y); });
    ys.sort().reverse();
    box.hidden = ys.length < 2;
    if (box.hidden) { box.innerHTML = ''; return ''; }
    if (cur !== 'all' && ys.indexOf(cur) < 0) cur = ys[0];
    box.classList.toggle('dim', searching);
    box.innerHTML = ys.concat('all').map(function (y) {
      return '<button data-year="' + y + '"' + (y === cur ? ' class="on"' : '') + '>' + (y === 'all' ? '全部' : y) + '</button>';
    }).join('');
    return searching || cur === 'all' ? '' : cur;
  },

  rowHTML: function (c, p) {
    var pr = this.prog[c.id + '#' + p.id], n = pr ? pr.n : 0, pct = p.sentences ? Math.round(n / p.sentences * 100) : 0;
    var tr = p.translated === p.sentences ? '有译文' : p.translated ? '译文 ' + p.translated + '/' + p.sentences : '暂无译文';
    return '<a class="rp" href="#/reading/' + encodeURIComponent(c.id) + '/' + encodeURIComponent(p.id) + '">' +
      '<div class="rp-main"><div class="rp-title">' + esc(p.title) + '</div><div class="rp-preview">' + esc(p.preview || '') + '</div></div>' +
      '<div class="rp-side"><div class="rp-meta">' + p.sentences + ' 句 · <span class="' + (p.translated ? '' : 'dim') + '">' + tr + '</span></div>' +
      '<div class="bar" title="已练 ' + n + ' / ' + p.sentences + '"><i style="width:' + pct + '%"></i></div></div></a>';
  },

  // ------------------------------------------------------------ 打开练习
  openPassage: function (cid, pid, focusKey) {
    var self = this;
    return Data.collection(cid).then(function (col) {
      var p = col.passages.find(function (x) { return x.id === pid; }) || col.passages[0];
      var sents = [], paras = [], favChanged = false;
      p.paragraphs.forEach(function (par) {
        var idx = [];
        par.sentences.forEach(function (s) {
          idx.push(sents.length);
          sents.push({ k: s.k, en: s.en, zh: s.zh, note: s.note, label: par.label });
          // 数据里后来补上了译文，同步到收藏
          if (self.favKeys[s.k] && s.zh) self.fav.forEach(function (f) { if (f.k === s.k && f.zh !== s.zh) { f.zh = s.zh; f.note = s.note; favChanged = true; } });
        });
        paras.push({ label: par.label, idx: idx });
      });
      if (favChanged) Store.set('reading.fav', self.fav);
      self.P = { kind: 'passage', cid: col.id, pid: p.id, colTitle: col.title, title: p.title, sents: sents, paras: paras, i: -1, revealed: false };
      self.showPractice();
      var target = focusKey ? sents.findIndex(function (s) { return s.k === focusKey; }) : -1;
      if (target >= 0) self.go(target);
    }).catch(function (e) {
      toast('打开失败：' + e.message, 3500);
      location.hash = '#/reading';
    });
  },

  openFav: function () {
    var sents = this.fav.map(function (f) { return { k: f.k, en: f.en, zh: f.zh, note: f.note, src: f.src, cid: f.cid, pid: f.pid }; });
    this.P = {
      kind: 'fav', cid: '', pid: '', colTitle: '收藏的句子', title: '共 ' + sents.length + ' 句',
      sents: sents, paras: sents.map(function (s, i) { return { src: s, idx: [i] }; }), i: -1, revealed: false
    };
    this.showPractice();
  },

  showPractice: function () {
    var P = this.P;
    this.sub = 'practice';
    $('#v-reading').hidden = true;
    $('#v-practice').hidden = false;
    $('#pr-col').textContent = P.colTitle;
    $('#pr-name').textContent = P.title;
    $('#pr-bi').checked = this.ui.bi;
    this.renderText();
    this.renderIntro();
    $('#pr-intro').hidden = false;
    $('#pr-work').hidden = true;
    $('#pr-actions').hidden = true;
    this.renderInfo();
    this.applyFold();
    this.updateStat();
    window.scrollTo(0, 0);
    this._ph = -1;
    this.syncPanel();
  },

  renderText: function () {
    var P = this.P, self = this, h = '';
    if (!P.sents.length) h = '<p class="empty">还没有收藏句子。练习时按 D 收藏难句，它们会出现在这里。</p>';
    P.paras.forEach(function (par) {
      h += '<div class="pt-para">';
      if (par.src) {
        var s = par.src;
        h += '<div class="pt-src">' + esc(s.src || '') + (s.cid ? ' · <a href="#/reading/' + encodeURIComponent(s.cid) + '/' +
          encodeURIComponent(s.pid) + '/' + s.k + '">看原文</a>' : '') + '</div>';
      }
      h += '<p class="pt-en">' + (par.label ? '<span class="pt-label">' + esc(par.label) + '</span>' : '') +
        par.idx.map(function (i) { return '<span class="sent' + self.sentCls(i) + '" data-i="' + i + '">' + esc(P.sents[i].en) + '</span>'; }).join(' ') +
        '</p>';
      var zh = par.idx.map(function (i) { return P.sents[i].zh; }).filter(Boolean).join('');
      if (zh) h += '<p class="pt-zh">' + esc(zh) + '</p>';
      h += '</div>';
    });
    $('#pr-text').innerHTML = h;
    $('#pr-text').classList.toggle('bilingual', !!this.ui.bi);
  },

  sentCls: function (i) {
    var s = this.P.sents[i];
    return (this.seen[s.k] ? ' seen' : '') + (this.favKeys[s.k] ? ' fav' : '') + (this.bold[s.k] ? ' bold' : '') +
      (i === this.P.i ? ' cur' : '');
  },

  /** 还没开始逐句时面板里的内容：开始 / 继续按钮（篇名、进度已经在顶上） */
  renderIntro: function () {
    var P = this.P, n = P.sents.length, h = '';
    if (n) {
      var tr = P.sents.filter(function (s) { return s.zh; }).length;
      var pr = this.progOf(), last = pr && pr.last > 0 && pr.last < n ? pr.last : -1;
      if (!tr) h += '<p class="warn">这篇还没有参考译文。</p>';
      else if (tr < n) h += '<p class="warn">有 ' + (n - tr) + ' 句还没有参考译文。</p>';
      h += '<div class="pi-btns">';
      if (last > 0) h += '<button class="btn btn-primary" data-act="resume" title="快捷键 S">继续第 ' + (last + 1) + ' 句</button><button class="btn" data-act="start">从头开始</button>';
      else h += '<button class="btn btn-primary" data-act="start" title="快捷键 S">开始逐句翻译</button>';
      if (P.kind === 'fav') h += '<button class="btn" data-act="export">导出为 Markdown</button>';
      h += '</div>';
    }
    $('#pr-intro').innerHTML = h;
  },

  /** 面板顶上一行：第几句、哪一段（收藏里是出处）；还没开始时是句数 */
  renderInfo: function () {
    var P = this.P, n = P.sents.length, s = P.sents[P.i], h;
    if (!s) h = n ? '共 ' + n + ' 句' : '还没有收藏';
    else {
      var where = P.kind === 'fav' ? (s.src || '') : (s.label ? '段落 ' + s.label : '');
      h = '<b>第 ' + (P.i + 1) + ' / ' + n + ' 句</b>' + (where ? ' · ' + esc(where) : '');
    }
    $('#pr-info').innerHTML = h;
  },

  // ------------------------------------------------------------ 逐句
  go: function (i) {
    var P = this.P, n = P.sents.length;
    if (!n) return;
    i = clamp(i, 0, n - 1);
    this.saveMine();
    var box = $('#pr-text'), old = box.querySelector('.sent.cur');
    if (old) old.classList.remove('cur');
    P.i = i;
    P.revealed = false;
    var el = box.querySelector('.sent[data-i="' + i + '"]');
    if (el) el.classList.add('cur');
    $('#pr-intro').hidden = true;
    $('#pr-work').hidden = false;
    $('#pr-actions').hidden = false;
    var s = P.sents[i];
    this.renderInfo();
    $('#pr-en').textContent = s.en;
    $('#pr-say').classList.remove('speaking');
    var inp = $('#pr-input');
    inp.value = this.mine[s.k] || '';
    this.autosize();
    this.renderRef();
    this.renderFavBtn();
    this.renderBoldBtn();
    this.saveProg();
    this.syncPanel();
    this.showCur(true);
    var st = Settings.get();
    if (st.sentAutoSpeak) this.say();
    if (st.sentAutoFocus && !this.ui.fold) inp.focus();
  },

  next: function () {
    var P = this.P, n = P.sents.length;
    if (!n) return;
    if (P.i < 0) {
      var pr = this.progOf();
      this.go(pr && pr.last > 0 && pr.last < n ? pr.last : 0);
      return;
    }
    if (P.i >= n - 1) { toast(P.kind === 'fav' ? '已经是最后一句' : '已经是最后一句，这篇练完了 🎉'); return; }
    this.go(P.i + 1);
  },
  prev: function () {
    var P = this.P;
    if (P.i < 0) { this.next(); return; }
    if (P.i === 0) { toast('已经是第一句'); return; }
    this.go(P.i - 1);
  },

  say: function () {
    var P = this.P;
    if (!P || P.i < 0) return;
    var btn = $('#pr-say');
    btn.classList.add('speaking');
    TTS.speak(P.sents[P.i].en, { onend: function () { btn.classList.remove('speaking'); } });
  },

  toggleRef: function (force) {
    var P = this.P;
    if (!P || P.i < 0) return;
    P.revealed = typeof force === 'boolean' ? force : !P.revealed;
    this.renderRef();
    if (P.revealed) this.markSeen();
    this.keepCur();
  },

  /** 参考译文框：没显示时整个藏起来，面板更矮 */
  renderRef: function () {
    var P = this.P, s = P.sents[P.i], box = $('#pr-ref');
    $('#pr-ref-btn').classList.toggle('on', P.revealed);
    box.hidden = !P.revealed;
    box.innerHTML = !P.revealed ? '' : s.zh
      ? '<div class="ref-label">参考译文</div><div class="ref-zh">' + esc(s.zh) + '</div>' + (s.note ? '<div class="ref-note">' + esc(s.note) + '</div>' : '')
      : '<span class="ref-none">这句暂无参考译文</span>';
  },

  markSeen: function () {
    var P = this.P, s = P.sents[P.i];
    if (!this.seen[s.k]) { this.seen[s.k] = 1; Store.set('reading.seen', this.seen); }
    var el = $('#pr-text .sent[data-i="' + P.i + '"]');
    if (el) el.classList.add('seen');
    this.saveProg();
    this.updateStat();
  },

  toggleFav: function () {
    var P = this.P;
    if (!P || P.i < 0) return;
    var s = P.sents[P.i], idx = this.fav.findIndex(function (f) { return f.k === s.k; });
    if (idx >= 0) { this.fav.splice(idx, 1); toast('已取消收藏'); }
    else {
      var fromFav = P.kind === 'fav';
      this.fav.unshift({
        k: s.k, en: s.en, zh: s.zh, note: s.note || '', t: Date.now(),
        src: fromFav ? s.src : P.colTitle + ' · ' + P.title,
        cid: fromFav ? s.cid : P.cid, pid: fromFav ? s.pid : P.pid
      });
      toast('★ 已收藏这句');
    }
    Store.set('reading.fav', this.fav);
    this.rebuildFavKeys();
    var el = $('#pr-text .sent[data-i="' + P.i + '"]');
    if (el) el.classList.toggle('fav', idx < 0);
    this.renderFavBtn();
    this.updateStat();
  },

  renderFavBtn: function () {
    var P = this.P, on = P.i >= 0 && !!this.favKeys[P.sents[P.i].k];
    $('#pr-fav').textContent = on ? '★ 已收藏' : '收藏';
    $('#pr-fav').classList.toggle('on', on);
  },

  /** X：当前句在原文里加粗 / 取消（存 reading.bold，按句子 key 记） */
  toggleBold: function () {
    var P = this.P;
    if (!P || P.i < 0) return;
    var k = P.sents[P.i].k, on = !this.bold[k];
    if (on) this.bold[k] = 1; else delete this.bold[k];
    Store.set('reading.bold', this.bold);
    P.sents.forEach(function (s, i) {                   // 同一句在这篇里出现不止一次时一起改
      var el = s.k === k && $('#pr-text .sent[data-i="' + i + '"]');
      if (el) el.classList.toggle('bold', on);
    });
    this.renderBoldBtn();
  },
  renderBoldBtn: function () {
    var P = this.P, on = P.i >= 0 && !!this.bold[P.sents[P.i].k];
    $('#pr-bold').textContent = on ? '已加粗' : '加粗';
    $('#pr-bold').classList.toggle('on', on);
  },

  setBilingual: function (on) {
    this.ui.bi = !!on;
    this.saveUI();
    $('#pr-bi').checked = this.ui.bi;
    $('#pr-text').classList.toggle('bilingual', this.ui.bi);
    this.keepCur();
    toast(this.ui.bi ? '全文对照：每段下面显示参考译文' : '已关闭全文对照');
  },

  // ------------------------------------------------------------ 底部面板
  /** 收起 / 展开面板（记在 reading.ui.fold）；收起时按 Enter 或 H 会自动展开 */
  setFold: function (on) {
    var inp = $('#pr-input');
    if (on && document.activeElement === inp) inp.blur();
    this.ui.fold = !!on;
    this.saveUI();
    this.applyFold();
    if (!on) this.autosize();                           // 收起时输入框量不到高度，展开后重新量
    this.keepCur();
  },
  applyFold: function () {
    $('#pr-panel').classList.toggle('folded', !!this.ui.fold);
    $('#pr-fold').title = this.ui.fold ? '展开 (Enter)' : '收起 (Esc)';
  },
  /** 面板高度写进 --panel-h（原文底部留出同样的空白，最后几句也能滚到面板上方）和 --toast-b（提示条在面板上方）。
   * 高度变了返回 true。 */
  syncPanel: function () {
    var h = $('#pr-panel').offsetHeight, st = document.documentElement.style;
    if (h === this._ph) return false;
    this._ph = h;
    st.setProperty('--panel-h', h + 'px');
    st.setProperty('--toast-b', (h + 30) + 'px');
    return true;
  },
  /** 当前句被顶栏或面板挡住时，滚到两者之间的正中；center = 没挡住也滚到正中（切句子时） */
  showCur: function (center) {
    var P = this.P;
    if (!P || P.i < 0 || this.sub !== 'practice') return;
    var el = $('#pr-text .sent[data-i="' + P.i + '"]');
    if (!el) return;
    var r = el.getBoundingClientRect();
    var top = $('#v-practice .pr-top').getBoundingClientRect().bottom + 12;
    var bottom = $('#pr-panel').getBoundingClientRect().top - 12;
    if (!center && r.top >= top && r.bottom <= bottom) return;
    var room = bottom - top;
    var dy = r.height >= room ? r.top - top : r.top - top - (room - r.height) / 2;
    if (Math.abs(dy) >= 1) scrollToY(window.pageYOffset + dy, true);
  },
  /** 面板变了（展开、显示译文、全文对照、导航栏收放）：更新留白，当前句被挡住就滚出来 */
  keepCur: function () {
    if (this.sub !== 'practice') return;
    this.syncPanel();
    this.showCur(false);
  },

  focusInput: function () {
    if (!this.P || this.P.i < 0) return;
    var t = $('#pr-input');
    t.focus();
    t.setSelectionRange(t.value.length, t.value.length);
  },

  act: function (a) {
    if (a === 'next' || a === 'resume') this.next();
    else if (a === 'prev') this.prev();
    else if (a === 'say') this.say();
    else if (a === 'ref') this.toggleRef();
    else if (a === 'fav') this.toggleFav();
    else if (a === 'bold') this.toggleBold();
    else if (a === 'start') this.go(0);
    else if (a === 'export') this.exportFav();
  },

  // ------------------------------------------------------------ 保存
  saveMine: function () {
    clearTimeout(this._saveTimer);
    var P = this.P;
    if (!P || P.i < 0 || this.sub !== 'practice') return;
    var k = P.sents[P.i].k, v = $('#pr-input').value.trim();
    if ((this.mine[k] || '') === v) return;
    if (v) this.mine[k] = v; else delete this.mine[k];
    Store.set('reading.mine', this.mine);
  },
  queueSave: function () {
    var self = this;
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(function () { self.saveMine(); }, 600);
  },
  progOf: function () { var P = this.P; return P && P.kind === 'passage' ? this.prog[P.cid + '#' + P.pid] : null; },
  countSeen: function () { var seen = this.seen; return this.P.sents.filter(function (s) { return seen[s.k]; }).length; },
  saveProg: function () {
    var P = this.P;
    if (!P || P.kind !== 'passage') return;
    this.prog[P.cid + '#' + P.pid] = { cid: P.cid, pid: P.pid, n: this.countSeen(), total: P.sents.length, last: Math.max(P.i, 0), t: Date.now() };
    Store.set('reading.prog', this.prog);
  },

  updateStat: function () {
    var P = this.P, favKeys = this.favKeys;
    var f = P.sents.filter(function (s) { return favKeys[s.k]; }).length;
    $('#pr-stat').textContent = P.sents.length ? '已练 ' + this.countSeen() + ' / ' + P.sents.length + (f ? ' · 收藏 ' + f : '') : '';
  },

  autosize: function () {
    var t = $('#pr-input');
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight + 2, 200) + 'px';
  },

  exportFav: function () {
    if (!this.fav.length) { toast('还没有收藏'); return; }
    var mine = this.mine, lines = ['# 收藏的句子', '', '导出于 ' + today() + '，共 ' + this.fav.length + ' 句。', ''];
    var item = function (label, text) { lines.push('   - ' + label + '：' + String(text).trim().replace(/\s*\n\s*/g, '\n     ')); };
    this.fav.forEach(function (f, i) {
      lines.push((i + 1) + '. ' + f.en);
      if (f.zh) item('参考译文', f.zh);
      if (mine[f.k]) item('我的译文', mine[f.k]);
      if (f.note) item('注释', f.note);
      if (f.src) item('出处', f.src);
      lines.push('');
    });
    download('收藏的句子-' + today() + '.md', lines.join('\n'), 'text/markdown');
  },

  // ------------------------------------------------------------ 键盘
  onKey: function (e, typing) {
    var k = keyOf(e);
    if (this.sub === 'library') {
      if (!typing && k === '/') { e.preventDefault(); $('#r-search').focus(); }
      return;
    }
    if (this.sub !== 'practice' || typing || !this.P) return;
    switch (k) {
      case 's': case 'ArrowDown': this.next(); break;
      case 'w': case 'ArrowUp': this.prev(); break;
      case 'a': case 'ArrowLeft': this.say(); break;
      case 'd': case 'ArrowRight': this.toggleFav(); break;
      case 'x': this.toggleBold(); break;
      case 'h':                                         // 面板收着：展开并显示译文
        if (this.ui.fold) { this.setFold(false); this.toggleRef(true); } else this.toggleRef();
        break;
      case 't': this.setBilingual(!this.ui.bi); break;
      case 'Enter':
        if (this.ui.fold) this.setFold(false);
        if (this.P.i < 0) this.next(); else this.focusInput();
        break;
      case 'Escape': if (this.ui.fold) return; this.setFold(true); break;
      case '?': toggleKeys('pr-keys'); break;
      default: return;
    }
    e.preventDefault();
  }
};
