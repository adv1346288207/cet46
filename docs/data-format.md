# 数据格式

所有内容都是 UTF-8 的 JSON 文件，放在 `data/` 下：

```
data/
  index.json                目录（自动生成，不要手改）
  words/<id>.json           单词本
  reading/<分类>/<id>.json   阅读（一套题或一篇文章，切成句子）
```

加数据有两种方式：

- **放进项目**：把文件放到上面的目录，运行 `python tools/build_index.py`（会检查格式并重写 `data/index.json`），刷新页面。
- **页面里导入**：右上角「导入」，选文件、拖进来或粘贴 JSON。导入的数据存在这个浏览器里（IndexedDB），不改动项目文件；`id` 和项目里的相同时，导入的版本优先。

`id` 只能用字母、数字和 `_ - .`，同类里不能重复。学习进度（星标、没记住、译文、收藏）按 `id` 和英文内容保存，所以**改了 `id` 或句子英文，对应的进度就对不上了**。

---

## 单词本 `data/words/<id>.json`

```json
{
  "id": "cet6",
  "title": "六级 1000 高频词",
  "category": "CET-6",
  "description": "按六级真题考频排序",
  "groupLabel": "第{n}单元",
  "groupNames": {"1": "超高频"},
  "words": [
    {"word": "abandon", "phonetic": "əˈbændən", "meaning": "v. 放弃；抛弃", "freq": 23, "group": 1},
    {"word": "abstract", "meaning": "adj. 抽象的 n. 摘要", "syn": "theoretical", "example": "an abstract idea"}
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` `title` | ✓ | |
| `category` | | 分类，下拉框按它分组：`CET-4` `CET-6` `考研` `雅思` `学术`… |
| `description` | | 显示在列表上方 |
| `groupLabel` | | 分组名模板，`{n}` 换成 `group` 的值，如 `List {n}` |
| `groupNames` | | 分组的补充名称，`{"1": "超高频"}` 显示为「第1类 · 超高频」 |
| `words[].word` | ✓ | 单词或短语 |
| `words[].meaning` | | 释义（可多行） |
| `phonetic` `freq` `group` `syn` `example` | | 音标（不带 `/` `[]` 也行）、考频（数字，可按它排序）、分组、同义词、例句 |

偷懒写法也能导入：`"words": ["apple", "banana"]`，或者整个文件就是一个单词数组。旧字段名 `en` `detail` `zh` `frequency` `wl` `cat` 会自动识别。

---

## 阅读 `data/reading/<分类>/<id>.json`

层级是 **一套（collection）→ 篇（passage）→ 段（paragraph）→ 句（sentence）**：

```json
{
  "id": "cet6-2025-12-1",
  "title": "2025年12月 六级真题 第1套",
  "category": "CET-6",
  "date": "2025-12",
  "source": "2025年12月六级真题(第1套)",
  "passages": [
    {
      "id": "B",
      "title": "Section B · Restaurants Are Now Employing Robots",
      "paragraphs": [
        {"label": "A", "sentences": [
          {"en": "Like most chefs, Flippy is not afraid of hard work.", "zh": "和大多数厨师一样，Flippy 不怕辛苦。"},
          {"en": "These are long hours of repetitive work.", "zh": "", "note": "repetitive 重复性的"}
        ]}
      ]
    }
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` `title` | ✓ | |
| `category` | | 书架分类，排序：`CET-4` `CET-6` `考研英语一` `考研英语二` `考研` `雅思` `外刊`，其余排后面 |
| `date` | | `YYYY-MM`，同类里新的排前面 |
| `source` | | 出处，随便写 |
| `passages[].id` | | 篇的编号，同一套里不重复；不写就按顺序 1、2、3 |
| `passages[].title` | | 篇名 |
| `paragraphs[].label` | | 段落标号（长篇阅读的 A、B、C…），可省略 |
| `sentences[].en` | ✓ | 英文句子 |
| `sentences[].zh` | | 参考译文；空着也能练，只是按 H 时显示「暂无参考译文」 |
| `sentences[].note` | | 注释，显示在参考译文下面 |

偷懒写法：

```json
{"id": "my-article", "title": "一篇外刊", "category": "外刊",
 "passages": [{"title": "The Economist · AI", "paragraphs": [
   ["First sentence.", "Second sentence."],
   [{"en": "Third sentence.", "zh": "第三句。"}]
 ]}]}
```

- 段落可以直接写成句子数组；句子可以直接写成字符串。
- 没有分段时，篇里可以直接写 `"sentences": [...]`。
- 只有一篇时，文件本身可以就是那一篇：`{"id": ..., "title": ..., "paragraphs": [...]}`。

**一句一条**最方便：参考译文、你写的译文、收藏、「已练过」都以句子为单位，按英文内容识别（大小写和多余空格不影响）。

---

## 工具

| 命令 | 作用 |
|---|---|
| `python tools/build_index.py` | 检查 `data/` 下所有文件并生成 `data/index.json`；`--check` 只检查，`--fix` 顺便把文件整理成标准格式 |
| `python tools/cet_to_json.py <真题目录或文件>` | 四六级真题 PDF / Markdown → 阅读 JSON（Section B + Section C 两篇），已有译文会保留 |
| `python tools/zh_fill.py export <阅读.json>` | 导出没有译文的句子（`编号<Tab>英文`），可交给任意翻译工具 |
| `python tools/zh_fill.py import <阅读.json> <译文.txt>` | 按编号写回译文（`编号<Tab>中文`） |

真题 PDF 的识别错误记在 `tools/ocr_fixes.txt`（`错误 => 正确`），加一行后重新转换即可。改到的句子英文变了，原来的译文会被清空，转换后用 `zh_fill.py` 按编号补回。

`tools/datafmt.py` 是这些工具共用的格式定义；网页端的同一套规则在 `js/core.js`（`normalizeDeck` / `normalizeCollection`），改格式时两边一起改。

---

## 以后的听力精听

听力打算复用阅读的结构：一套 → 篇（对话 / 短文 / 讲座）→ 句，每句加上音频时间点，例如

```json
{"en": "...", "zh": "...", "start": 12.3, "end": 15.8}
```

页面播放 `start`–`end` 这一段，听写后对照 `en`。
