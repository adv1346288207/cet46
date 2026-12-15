# 维护说明

个人英语学习网页：背单词 + 阅读逐句精翻（以后加听力精听）。界面和文档用中文。用户说明见 README.md，数据格式见 docs/data-format.md。

## 原则

- **零构建**：`index.html` + `css/app.css` + 普通 `<script>`（不是 ES module），按 core → words → reading → main 顺序加载，全局对象通信。不引入 npm、框架、CDN。
- **兼容旧手机浏览器**：JS 不用 `?.` `??`、正则后行断言、`replaceAll`、`Object.fromEntries`、class 字段。
- **数据只是 JSON**：内容放 `data/`，`data/index.json` 由 `tools/build_index.py` 生成，不手改。
- **键盘优先**：单词和阅读的快捷键是核心体验（S/W 上下、A 朗读、D 标星/收藏、H 释义/译文、X 偷看/加粗、? 快捷键列表）。改动时保持一致，输入框里输入时不触发快捷键（含输入法组字 `isComposing`）。
- **界面少字**：页面上不放说明文字和常驻的快捷键提示；快捷键列表收在 ⌨ 小按钮里（按 ? 也能开），手机上靠面板 / 工具条的按钮。
- **不打分**：译文由用户自己对照判断，不接 AI 评分。
- **部署**：GitHub 仓库 `adv1346288207/cet46`（公开），Pages 直接发布 `main` 分支根目录（有 `.nojekyll`，不经过 Jekyll），网址 https://adv1346288207.github.io/cet46/ 。推送 `main` 就会更新线上网站（一两分钟生效）。用户允许改好、验证过就直接提交并推送，不用先问（2026-12-15）。GitHub Pages 让浏览器缓存文件 10 分钟，所以改了 js / css 就把 `index.html` 里所有的 `?v=` 换成新值（日期加字母，如 `20261215b`），线上刷新一下就用上新文件。

## 结构

| 文件 | 内容 |
|---|---|
| `js/core.js` | `$` `esc` `scrollToY` 等工具、快捷键弹层 `toggleKeys` / `closeKeys`、`Modal`、`Store`（localStorage，前缀 `cet46.`）、`Settings`、`IDB`（导入的数据）、`TTS`（speechSynthesis，长句按标点分段）、`normalizeDeck` / `normalizeCollection`（网页端格式规范化）、`Data`（读 index.json + 导入数据）、`Backup` |
| `js/words.js` | `Words`：单词本列表、分组/排序/搜索、标星、没记住、自测、听写、自动朗读、打印 |
| `js/reading.js` | `Reading`：书架（年份筛选）、逐句练习（底部浮动面板，可收起）、参考译文、收藏、加粗、进度 |
| `js/main.js` | hash 路由（`#/words`、`#/reading`、`#/reading/fav`、`#/reading/<套>/<篇>[/<句key>]`）、导入弹窗、设置、导航栏收起（`setNavFold`）、全局 keydown 分发到 `App.view.onKey(e, typing)`（Esc 先关快捷键列表） |
| `tools/datafmt.py` | Python 端的格式规范化、校验、按行输出（和 core.js 的规则保持一致） |
| `tools/build_index.py` | 校验 `data/` 并生成 `index.json` |
| `tools/cet_to_json.py` | 四六级真题 PDF/Markdown → 阅读 JSON；识别错误表在 `tools/ocr_fixes.txt` |
| `tools/zh_fill.py` | 译文导出 / 按编号导入 |
| `tools/serve.py` | 本地静态服务器（`start.bat` 用它），带 `Cache-Control: no-cache`，改完刷新即生效 |
| `tools/tts-test.html` | 朗读排查页（独立网页，设置里「试听」旁的「没声音？」链接过来），见「界面 → 发音」 |

## 界面

- 阅读练习：原文占满一栏（最宽 940px），练习面板 `#pr-panel` 固定在底部。`Reading.syncPanel()` 把面板高度写进 CSS 变量 `--panel-h`（原文底部留同样的空白，最后几句也能滚到面板上方）和 `--toast-b`（提示条浮在面板上方），离开练习页时清掉；`showCur()` 把当前句滚到顶栏和面板之间。改了面板内容或高度后调 `keepCur()`。
- 面板收起记在 `reading.ui.fold`：Esc 收起，Enter / H 展开，点面板标题栏切换。面板里重复显示的英文句 `#pr-en` 只在触屏上出现（手机键盘弹出时看不到原文），电脑上隐藏。
- 单词卡片：左边单词（连音标、🔊），右边释义，一个词通常只占一行。单词栏宽 `--wcol` 由 `Words.headWidth()` 按单词本估（九成的词一行放得下；整句的词句改写本左右各半），≤640px 时释义回到单词下面。按 H 隐藏释义不弹提示。
- 焦点：鼠标 / 手指点过的按钮、链接马上失去焦点（main.js 里的 click 监听），所以空格 / 回车总走快捷键（否则连读时按空格会再点一次卡片上的 🔊，跳回那个词）；只有用 Tab 选中的按钮才由浏览器处理空格 / 回车。
- 发音 `TTS`：只在真有东西在读时才 `cancel()`，打断后等 250ms 再读（安卓 / iOS 上 cancel 后马上 speak 常常没声音）；没在设置里选声音时和旧背单词网站一样，用第一个本机英文声音（没有就第一个英文声音），`lang` 一律 `en-US`；指定的声音读失败就记下，改用系统默认声音重读。
  - 用户的安卓平板（Chrome）上，新站前两版优先挑美式英语声音时没声音；2026-12-15 改成上面这种和旧网站一样的选法后有声音了，别改回去。平板上的 Chrome 常用电脑版 UA，按 UA 认不出安卓。
  - 某台设备没声音时用 `tools/tts-test.html` 排查：逐个试几种读法（含点完等 1 秒再读）和每个英文声音，最后一项加载最新的 `js/core.js` 用网站自己的 `TTS.speak`，记下每句的开始 / 结束 / 出错，能一键复制结果。
- 导航栏收起：`body.nav-folded`（`--topbar: 0px`，`.topbar` 隐藏），右上角留 `#nav-show` 小把手；窄屏下练习页顶栏和单词页顶部给把手让了位置。
- 书架年份取 `date` 的前 4 位，少于两个年份时不显示；搜索时不按年份过滤，点年份会清空搜索。只有一个分类时隐藏分类按钮。
- 快捷键列表：`[data-keys="<id>"]` 按钮开关 `.keys-pop#<id>`，点别处或 Esc 关掉；触屏（`hover: none`）上不显示按钮。

## 存储

- localStorage（`cet46.` 前缀）：`settings`；`ui`（`navFold`：导航栏收起）；`words.last`；`words.<deck>.star` / `.wrong`（小写单词数组）/ `.ui`；`reading.ui`（`cat` / `bi` / `year` / `fold`）、`reading.fav`（收藏，含 en/zh 快照）、`reading.mine`（用户译文）、`reading.bold`（加粗的句子，句子 key → 1）、`reading.seen`、`reading.prog`（`<套>#<篇>` → 进度）。
- 句子的身份是 `sentKey(en)`：英文小写、合并空白后的 53 位哈希。**改句子英文 = 丢掉这句的译文/收藏/加粗/已练记录**；改 `id` 同理。
- IndexedDB `cet46` / `items`：页面里导入的单词本和阅读（`kind:id` 为键），同 id 时覆盖内置数据。
- `Backup` 导出 / 合并导入全部 `cet46.*` 键，也接受旧站 localStorage 里的 `vocab_<id>_star|deep`（单词本 id 和旧站一致）。`Backup.legacy()` 直接读本浏览器里旧站的这些键（更早的 `cet6_starList` / `cet6_deepList` 算六级），数出本站还没有的词；设置里的「导入旧网站的记录」按钮只在这个数大于 0 时出现，导入只增不减，不动旧站的键。
- 线上站和旧背单词站 `cet4words` 同在 `adv1346288207.github.io` 下，**共用同一份 localStorage / IndexedDB**：新加的键一律带 `cet46.` 前缀，别和旧站的 `vocab_*` 撞名。

## 数据流程

- 改了 `data/` 下任何文件：`python tools/build_index.py`（`--check` 只检查；`--fix` 规范化写回）。
- 真题：`python tools/cet_to_json.py <pdf/md 或目录>` → `build_index.py`。提取 Part III 的 Section B 和 Section C 两篇；重新转换会按英文句子（不分大小写）保留已有 zh/note。新发现的识别错误加到 `ocr_fixes.txt`；改到的句子英文变了，译文会清空，要用 `zh_fill.py` 按编号补回（一句被拆成两句的，译文也要拆开）。
  - 原始素材：`D:\Claude_app\9_cet6_analysis\cet6_papers\paper`（PDF）与 `paper2md`（之前转好的 Markdown，优先用）。2020-07 组合卷只能从 PDF 转（md 是一词一行）；2022-06 第 3 套没有内容。
  - 2016 到 2022-06 的英文都是文字识别出来的（PDF 里只有 2019-12、2020-09、2021-12、2022-06 带扫描图，其余已是识别后的文字，本地没有更准的原文）。2026-12 逐句核对过，认错的字词和 3 个篇名已写进 `ocr_fixes.txt`；还剩少量断句、缺字（要对照纸质原卷）和破折号、标点问题。
  - 在线真题站 zhenti.burningvocabulary.cn 不能当来源：老卷文字和本地 PDF 同源（同样的识别错误），条款也禁止批量抓取、迁移。
- 译文：`zh_fill.py export` → 翻译 → `zh_fill.py import`。已有译文：全部 59 套 5909 句（AI 参考译文；2025-12 三套以外是 2026-12 用 DeepSeek V4.1 Flash 按篇初译 + 对照原文自审一遍，识别错误按正确意思翻）。

## 验证

用 `.claude/launch.json` 的 `cet46` 配置（`python tools/serve.py 8765`，带 no-cache 头）在浏览器里过一遍：单词列表与快捷键、自测、听写、打印预览、导入、设置与备份、书架与年份筛选、逐句练习（W/S/A/D/H/X/Enter/Esc/T/?）、底部面板收起 / 展开、导航栏收起、收藏、窄屏布局；控制台无报错。
