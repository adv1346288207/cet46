"""四六级真题（PDF 或 Markdown）→ 阅读 JSON（逐句）。

文件名要形如「2025年12月六级真题(第1套).pdf / .md」「2024年6月四级真题(第2套).pdf」。
提取 Part III 的 Section B（长篇阅读，段落带 A/B/C… 标号）和 Section C 的 Passage One / Two，
切成句子后写到 data/reading/cet6/2025-12-1.json（四级写到 cet4/）。
Section A（选词填空）原文有空，不提取。

  python tools/cet_to_json.py <文件或目录> ...            转换（目录里同名的 .md 优先于 .pdf）
  python tools/cet_to_json.py <文件或目录> --dry-run      只打印统计，不写文件

读 PDF 需要 PyMuPDF（pip install pymupdf）。识别错误写进 tools/ocr_fixes.txt 后重新转换即可。
重新转换时，已有文件里填好的 zh / note 会按英文句子保留下来。
转换后运行 python tools/build_index.py 更新 data/index.json。
"""
import argparse
import functools
import re
import sys
from pathlib import Path

from datafmt import DATA, clean, dump_reading, iter_sentences, load_json, normalize_reading, validate_reading, write_text

NAME_RE = re.compile(r'(\d{4})年(\d{1,2})月(四|六)级真题\((?:第(\d)套|(组合卷))\)')

# ---------------------------------------------------------------- 文本清理

_CJK = '\u4e00-\u9fff'
_FULLWIDTH = str.maketrans({'（': '(', '）': ')', '．': '. ', '，': ', ', '：': ': ', '；': '; ', '？': '? ', '！': '! '})
_GLOSS_RE = re.compile(r'\s*\(\s*([^()]*?[' + _CJK + r'][^()]*?)\s*\)')
_PAREN_RE = re.compile(r'\s*\(([^()]{1,40})\)')


def load_fixes(path=Path(__file__).with_name('ocr_fixes.txt')):
    """ocr_fixes.txt：每行「错误 => 正确」，原样替换；右边留空就是删掉。"""
    fixes = {}
    if path.exists():
        for line in path.read_text(encoding='utf-8-sig').splitlines():
            if '=>' in line and not line.lstrip().startswith('#'):
                a, b = (x.strip() for x in line.split('=>', 1))
                if a:
                    fixes[a] = b
    return fixes


def _fix_pattern(k):
    """两端是字母数字的按整词匹配（tum 不会误改 autumn）。"""
    return ('(?<![A-Za-z0-9])' if k[0].isalnum() else '') + re.escape(k) + ('(?![A-Za-z0-9])' if k[-1].isalnum() else '')


FIXES = load_fixes()
_FIX_RE = re.compile('|'.join(_fix_pattern(k) for k in sorted(FIXES, key=len, reverse=True))) if FIXES else None


def _garbled(c):
    """中文注释识别失败后的乱码括号，如 "( 1-t ,f:,l )"；(UAV) (R&D) (1990-2000) 这类保留。"""
    if re.search('[' + _CJK + ']', c):
        return False
    c = c.strip()
    if re.search(r'[^\x20-\x7e’“”‘—–£€°é]|[;:{}\[\]~*#@^_<>|\\]', c):
        return True
    if re.fullmatch(r'[A-Z][A-Za-z&.]*[A-Z][A-Za-z&.]*|[A-Z0-9&./\- ]+|[\d.,%$\-–/ ]+', c):
        return False                        # (UAV) (MPs) (R&D) (3D) (1990-2000)
    if re.search(r'[a-z][A-Z]|[A-Za-z]\d|\d[A-Za-z]', c):
        return True                         # fiBm、H1g 这种大小写、数字混杂
    return not any(len(t) >= 3 and (t.islower() or t.istitle()) for t in re.findall(r'[A-Za-z]+', c))


def tidy(t):
    t = re.sub(r'[\x00-\x08\x0b-\x1f\x7f-\x9f]', '', t)          # 控制字符
    if _FIX_RE:
        t = _FIX_RE.sub(lambda m: FIXES[m.group(0)], t)
    t = clean(t)
    t = re.sub(r'(?<=\w)\s*·\s*|·(?=\w)', ' ', t)                 # 扫描件里的杂点 "a· destructive"
    t = _PAREN_RE.sub(lambda m: '' if _garbled(m.group(1)) else m.group(0), t)
    t = _GLOSS_RE.sub(r' (\1)', t)                             # "greenie (  环保主义者 )" → "greenie (环保主义者)"
    t = re.sub('([' + _CJK + r'])\s+(?=[' + _CJK + '])', r'\1', t)  # "(有利地 位)" → "(有利地位)"
    t = re.sub(r'(?<![\w.])(\$?\d{1,2}) ?\. ?(\d)', r'\1.\2', t)  # "1 . 1 million" "$0. 50" → 小数
    t = re.sub(r'\s+([,.;:!?])(?=\s|$)', r'\1', t)             # "said , and" → "said, and"
    t = re.sub(r'\s+\.(?=[A-Z])', '. ', t)                     # "policy .Several" → "policy. Several"
    t = re.sub(r'(^|\s)"\s+(?=\w)', r'\1"', t)                  # '" The Big One"' → '"The Big One"'
    t = re.sub(r"(\w) ([’']s)\b", r'\1\2', t)                  # "Clear 's Law" → "Clear's Law"
    t = re.sub(r'\b([a-z]{2,})\.([A-Z][a-z]+)', r'\1. \2', t)  # "them.Silence" → "them. Silence"
    t = re.sub(r'([a-z]),(?=[A-Za-z])', r'\1, ', t)            # "debt,students" → "debt, students"
    t = re.sub(r'([!?])(?=[A-Z])', r'\1 ', t)                  # "money!In" → "money! In"
    t = re.sub(r'([.!?,]["”])(?=[A-Za-z])', r'\1 ', t)         # 'says."It is' → 'says." It is'
    t = re.sub(r'(\d): (\d\d)\b', r'\1:\2', t)                 # "6: 40 pm" → "6:40 pm"
    t = re.sub(r'\(\s+', '(', re.sub(r'\s+\)', ')', t))           # "( CES )" → "(CES)"
    t = re.sub(r'\)(?=[A-Za-z])', ') ', t)
    t = re.sub(r'(?<!\.)\.\.(?!\.)', '.', t)                      # "U.S.." → "U.S."
    t = re.sub(r'([a-z])“', r'\1 “', t)                          # 'with“non-store' → 'with “non-store'
    t = re.sub(r'\u00ad\s*', '- ', t)                            # 软连字符 "grass\u00ad fed"
    t = re.sub(r'(?<=[A-Za-z0-9])- (?=([A-Za-z]+))', _hyphen_space, t)   # "eco- friendly"
    t = re.sub(r'(?<=\S) -(?=([a-z]+))', _space_hyphen, t)               # "entertainment -especially"
    return re.sub(r'\s{2,}', ' ', t).strip()


# 识别把破折号认成了连字符时，后面常跟这些词
DASH_NEXT = set('''the a an is are was were be has have had it its they them their he she we you i one too
especially which that this these those as in on at for with from by not but so if when while including such
even whether also perhaps often only what who how there here'''.split())


def _hyphen_space(m):
    """「X- Y」：high- and low-income 保留；deadly- too → 破折号；eco- friendly → eco-friendly"""
    w = m.group(1)
    if w in ('and', 'or', 'to'):
        return '- '
    if w.lower() in DASH_NEXT:
        return '—'
    if w[0].isupper() and not m.string[:m.start()].split()[-1][:1].isupper():
        return '- '
    return '-'


def _space_hyphen(m):
    """「X -Y」：entertainment -especially → 破折号；early -career → early-career"""
    prev = m.string[:m.start()].split()[-1].lower().strip('"“”\'')
    return '—' if m.group(1) in DASH_NEXT or prev in DASH_NEXT else '-'


# 词表：单词本 + 真题里出现在行中间（没被折行切断）的词，用来判断折行处是不是把一个词切开了
LEXICON = set()


def build_lexicon(files):
    """单词本的词、已转换好的句子里的词、本次输入里出现在行中间的词。"""
    for f in (DATA / 'words').glob('*.json'):
        for w in load_json(f).get('words', []):
            LEXICON.update(re.findall(r'[a-z]{2,}', str(w.get('word', '')).lower()))
    for f in (DATA / 'reading').rglob('*.json'):
        for _, s in iter_sentences(load_json(f)):
            LEXICON.update(re.findall(r'[a-z]{2,}', str(s.get('en', '') if isinstance(s, dict) else s).lower()))
    for f in files:
        for line in load_text(f).splitlines():
            LEXICON.update(t.lower() for t in re.findall(r'[A-Za-z]{2,}', line)[1:-1])
    LEXICON.update(('a', 'i'))


def _known(w):
    w = w.lower()
    return w in LEXICON or any(w.endswith(x) and w[:-len(x)] in LEXICON for x in ('s', 'es', 'ed', 'd', 'ing', 'ly'))


def _split_word(x, y):
    """x|y 是不是被折行切开的一个词：两半不都是词，合起来是词。"""
    return bool(LEXICON) and not (_known(x) and _known(y)) and _known(x + y)


def join_lines(lines):
    """把 PDF 折行拼回一段。
    行尾连字符 + 小写开头：一般是复合词（well-being），保留连字符；manipula-tion 这种去掉连字符。
    有的 PDF 在词中间直接折行（rene / wable），合起来是词时直接接上。"""
    out = ''
    for s in lines:
        s = s.strip()
        if not s:
            continue
        a = re.search(r'([A-Za-z]+)(-?)$', out)
        b = re.match(r'[a-z]+', s)
        if a and b and a.group(2):
            out = (out[:-1] if _split_word(a.group(1), b.group(0)) else out) + s
        elif a and b and _split_word(a.group(1), b.group(0)):
            out += s
        else:
            out = out + ' ' + s if out else s
    return tidy(out)


# ---------------------------------------------------------------- 分句

# 从不结束句子的缩写
HARD_ABBR = {'mr', 'mrs', 'ms', 'dr', 'prof', 'st', 'jr', 'sr', 'vs', 'e.g', 'i.e', 'fig', 'figs', 'vol',
             'dept', 'gen', 'gov', 'sen', 'rep', 'mt', 'ft', 'approx', 'jan', 'feb', 'apr', 'jun', 'jul',
             'aug', 'sep', 'sept', 'oct', 'nov', 'dec', 'ph.d', 'a.k.a', 'col'}
# 后面跟着常见句首词时才算句末
SOFT_ABBR = {'etc', 'inc', 'co', 'corp', 'ltd', 'u.s', 'u.k', 'u.n', 'a.m', 'p.m'}
STARTERS = set('''The This That These Those It Its In On At By For From With But And Or So Yet If As When While
Although Though Because Since After Before However Moreover Meanwhile Still Then There Here They Their We Our
I He She His Her You Your A An Some Many Most Such What Why How Who Which One Not Even Now Today Yes Instead
Indeed Despite According Unlike Only Each Every All Both Other Another Much More Few Researchers Scientists'''.split())

_BOUND_RE = re.compile(r'[.!?…]+["”’)\]]*(?=\s+["“‘(\[]?[A-Z0-9])')


def _is_end(text, dot, end):
    m = re.search(r'(?<![0-9A-Za-z])([A-Za-z][A-Za-z.]*)$', text[:dot])     # "People 1st." 不当作 St.
    tok = m.group(1).lower() if m else ''
    n = re.match(r'\s+["“‘(\[]?([A-Za-z0-9]+)', text[end:])
    nxt = n.group(1) if n else ''
    if not tok:
        return True
    if tok == 'no':
        return not nxt[:1].isdigit()                       # "No. 1"
    if tok in HARD_ABBR:
        return False
    if tok in SOFT_ABBR or len(tok) == 1 or '.' in tok:    # U.S. / 首字母 J. K. Rowling
        return nxt in STARTERS
    return True


def split_sentences(text):
    out, start = [], 0
    for m in _BOUND_RE.finditer(text):
        if m.group(0)[0] == '.' and not _is_end(text, m.start(), m.end()):
            continue
        out.append(text[start:m.end()].strip())
        start = m.end()
    if text[start:].strip():
        out.append(text[start:].strip())
    return [s for s in out if s]


# ---------------------------------------------------------------- 解析

LABEL_RE = re.compile(r'^(?:\[\s*([A-Z0-9l|])\s*[\]J|)][.:]?|\(\s*([A-Z0-9l|])\s*\)[.:]?|([A-Z0-9l|])\s*[.)])\s*')
LABEL_OCR = {'0': 'O', '1': 'I', 'l': 'I', '|': 'I'}    # 识别错的段落标号：0) → O)，1) → I)，[HJ → [H]
STMT_RE = re.compile(r'^3\s*6\s*[.,]')                     # Section B 的第 36 题
PASSAGE_RE = re.compile(r'Questions?\s+\S{1,3}\s+to\s+\S{1,3}\s+are\s+based\b', re.I)
QUESTION_RE = re.compile(r'^[0-9SOlIi]\s*[0-9SOlIi]\s*[.,]')  # "46." "5 1 ." "5l."
OPTION_RE = re.compile(r'^[\[(]?\s*[A-D](?:\s*[.)\]]|\s+[A-Z])')      # "A)" "A." "[A]" "A It..."
END_RE = re.compile(r'[.!?…]["”’)\]]*$')


def pdf_text(path):
    """按文字坐标把词重新拼成行。有的 PDF 每个词单独成行，直接取文本不可用。"""
    import pymupdf
    out = []
    with pymupdf.open(path) as doc:
        for page in doc:
            rows = []
            for x0, y0, x1, y1, w, *_ in sorted(page.get_text('words'), key=lambda w: ((w[1] + w[3]) / 2, w[0])):
                yc = (y0 + y1) / 2
                if rows and abs(yc - rows[-1][0]) < (y1 - y0) * 0.5:
                    rows[-1][1].append((x0, w))
                else:
                    rows.append([yc, [(x0, w)]])
            out += [' '.join(w for _, w in sorted(ws)) for _, ws in rows]
            out.append('---')
    return '\n'.join(out).replace('\U001001b3', '’')     # 这类 PDF 的撇号是私有区字符


@functools.lru_cache(maxsize=4)
def load_text(path):
    path = Path(path)
    return pdf_text(path) if path.suffix.lower() == '.pdf' else path.read_text(encoding='utf-8-sig')


def read_lines(path):
    """[(文本, 是否在 > 引用块里)]"""
    out = []
    for raw in load_text(path).splitlines():
        s = raw.strip().translate(_FULLWIDTH)
        quoted = s.startswith('>')
        out.append((s.lstrip('>').strip() if quoted else s, quoted))
    return out


def find(lines, pattern, start=0, end=None):
    rx = re.compile(pattern, re.I)
    for i in range(start, len(lines) if end is None else end):
        if rx.search(lines[i][0]):
            return i
    return -1


def body_lines(block):
    """去掉说明（Directions …… Answer Sheet 2.）、分页线、标题行，剩正文行。
    注意正文有时也在 > 引用块里，不能按引用块过滤。"""
    out, in_dir, seen_sheet, n = [], False, False, 0
    for s, _ in block:
        if re.match(r'Directions\s*[:：]', s, re.I):
            # PDF 排版有时把上一节的内容（选词填空的词库）排到了本节说明之前，一并丢掉
            out, in_dir, seen_sheet, n = [], True, False, 0
        if in_dir:
            n += 1
            seen_sheet = seen_sheet or bool(re.search(r'Sheet|cent(?:re|er)', s, re.I))
            if (seen_sheet or n >= 10) and s.endswith('.'):
                in_dir = False
            continue
        if not s or s.startswith('#') or re.fullmatch(r'[-_=*·.\s]{3,}', s):
            continue                    # 空行、标题、分页线 ---
        cjk = len(re.findall('[' + _CJK + ']', s))
        if cjk >= 2 and cjk > len(re.findall('[A-Za-z]', s)):
            continue            # 中文行：页码「第 5／12页」或整理者的备注
        out.append(s)
    return out


def label_of(s, expect):
    """段落标号（A. / A) / [A]）→ (字母, 正文起点)；不是标号返回 (None, 0)。"""
    m = LABEL_RE.match(s)
    if m:
        ch = m.group(1) or m.group(2) or m.group(3)
        return LABEL_OCR.get(ch, ch), m.end()
    if expect == 'I' and re.match(r'D\s+[A-Z]', s):     # "I)" 被识别成 "D"
        return 'I', 2
    return None, 0


def parse_section_b(block, notes):
    title, paras, cur, expect = [], [], None, 'A'
    for s in body_lines(block):
        if STMT_RE.match(s) and paras:
            break
        ch, at = label_of(s, expect)
        skip = chr(ord(expect) + 1)
        if ch == skip and cur and len(cur['lines']) >= 2:      # 漏识别了一个标号
            notes.append(f'Section B 缺段落标号 {expect}（并入了 {cur["label"]} 段）')
            expect = skip
        if ch == expect:
            cur = {'label': expect, 'lines': [s[at:]]}
            paras.append(cur)
            expect = chr(ord(expect) + 1)
        elif cur is None:
            title.append(s)
        else:
            cur['lines'].append(s)
    if not paras:
        notes.append('Section B 没找到段落标号 A')
        return None
    title = tidy(' '.join(title))
    if not title or len(title) > 150:
        notes.append(f'Section B 标题可疑：{title[:60]!r}')
    out = [{'label': p['label'], 'sentences': split_sentences(join_lines(p['lines']))} for p in paras]
    sizes = sorted(len(p['sentences']) for p in out)
    if sizes[-1] > 3 * sizes[len(sizes) // 2] + 2:
        big = max(out, key=lambda p: len(p['sentences']))
        notes.append(f'Section B 段落 {big["label"]} 特别长（{len(big["sentences"])} 句），可能漏了下一个标号')
    return {'id': 'B', 'title': 'Section B · ' + (title or 'Long Reading'), 'paragraphs': out}


def merge_exploded(lines):
    """两端对齐的行有时被拆成一词一行；把连续两行以上的单词行并回上一行。返回 [(行, 是否整行)]"""
    out, i = [], 0
    while i < len(lines):
        j = i
        while j < len(lines) and ' ' not in lines[j]:
            j += 1
        if j - i >= 2:
            run = ' '.join(lines[i:j])
            if out:
                out[-1] = (out[-1][0] + ' ' + run, True)
            else:
                out.append((run, True))
            i = j
        else:
            out.append((lines[i], False))
            i += 1
    return out


def split_paragraphs(lines):
    """PDF 没有空行分段：以“比整行明显短、且以句末标点结尾”的行作为段尾。"""
    items = merge_exploded(lines)
    widths = sorted(len(t) for t, _ in items)
    width = widths[int(len(widths) * 0.9)] if widths else 0
    paras, cur = [], []
    for t, full in items:
        cur.append(t)
        if not full and END_RE.search(t) and len(t) < 0.8 * width:
            paras.append(cur)
            cur = []
    if cur:
        paras.append(cur)
    return paras


def parse_section_c(block, notes):
    marks = [i for i, (s, _) in enumerate(block) if PASSAGE_RE.search(s)]
    if len(marks) != 2:
        notes.append(f'Section C 找到 {len(marks)} 处 “Questions … based on the following passage”')
    passages = []
    for n, mk in enumerate(marks[:2]):
        stop = len(block)
        for i in range(mk + 1, len(block)):
            if QUESTION_RE.match(block[i][0]) and any(OPTION_RE.match(block[k][0]) for k in range(i + 1, min(i + 6, len(block)))):
                stop = i
                break
        lines = body_lines(block[mk + 1:stop])
        if not lines:
            notes.append(f'Passage {n + 1} 没有正文')
            continue
        paras = [{'sentences': split_sentences(join_lines(p))} for p in split_paragraphs(lines)]
        if len(paras) < 3:
            notes.append(f'Passage {n + 1} 只分出 {len(paras)} 段')
        passages.append({'id': f'C{n + 1}', 'title': 'Section C · Passage ' + ('One', 'Two')[n], 'paragraphs': paras})
    return passages


def parse_paper(path):
    notes = []
    lines = read_lines(path)
    rs = find(lines, r'^#*\s*Part\s*III\b')
    rs = rs if rs >= 0 else find(lines, r'Reading\s+Comprehension')
    if rs < 0:
        return [], ['没找到 Part III Reading Comprehension']
    re_ = find(lines, r'^#*\s*Part\s*IV\b|^#+.*Translation', rs + 1)
    re_ = len(lines) if re_ < 0 else re_
    sb = find(lines, r'^#*\s*Section\s*B\b', rs, re_)
    sc = find(lines, r'^#*\s*Section\s*C\b', max(sb, rs), re_)
    passages = []
    if sb < 0:
        notes.append('没找到 Section B')
    else:
        b = parse_section_b(lines[sb + 1:sc if sc > 0 else re_], notes)
        if b:
            passages.append(b)
    if sc < 0:          # 没有 Section C 标题时，就在 Section B 之后找两篇的 Questions 46/51 提示
        sc = max(sb, rs)
    passages += parse_section_c(lines[sc + 1:re_], notes)
    return passages, notes


# ---------------------------------------------------------------- 输出

def sent_key(en):
    return re.sub(r'\s+', ' ', en.strip().lower())


def old_translations(path):
    if not path.exists():
        return {}
    col = normalize_reading(load_json(path))
    return {sent_key(s['en']): s for _, s in iter_sentences(col) if s.get('zh') or s.get('note')}


def convert(md, out_root, dry):
    m = NAME_RE.search(md.stem)
    if not m:
        print(f'  ? {md.name}: 文件名不是「YYYY年M月六级真题(第N套)」格式，跳过')
        return None
    year, month, level, num, mix = m.groups()
    lv = '6' if level == '六' else '4'
    suffix = num or 'mix'
    passages, notes = parse_paper(md)
    tag = f'{year}-{int(month):02d}-{suffix}'
    if not passages:
        print(f'  ✗ {md.name}: ' + '；'.join(notes))
        return None
    out = out_root / f'cet{lv}' / f'{tag}.json'
    keep = old_translations(out)
    kept = 0
    for p in passages:
        for par in p['paragraphs']:
            sents = []
            for en in par['sentences']:
                s = {'en': en, 'zh': ''}
                old = keep.get(sent_key(en))
                if old:
                    s['zh'] = old.get('zh', '')
                    if old.get('note'):
                        s['note'] = old['note']
                    kept += 1
                sents.append(s)
            par['sentences'] = sents
    col = normalize_reading({
        'id': f'cet{lv}-{tag}',
        'title': f'{year}年{int(month)}月 {level}级真题 ' + (f'第{num}套' if num else '组合卷'),
        'category': f'CET-{lv}',
        'date': f'{year}-{int(month):02d}',
        'source': md.stem,
        'passages': passages,
    })
    errs, warns = validate_reading(col)
    stats = '  '.join(f'{p["id"]}:{len(p["paragraphs"])}段/{sum(len(q["sentences"]) for q in p["paragraphs"])}句'
                      for p in col['passages'])
    print(f'  {"✗" if errs else "✓"} {tag:<10} {stats}' + (f'  保留译文 {kept}' if kept else ''))
    for n in errs + warns + notes:
        print(f'      ! {n}')
    if errs:
        return None
    if not dry:
        write_text(out, dump_reading(col))
    return col


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description='四六级真题（PDF / Markdown）→ 阅读 JSON')
    ap.add_argument('paths', nargs='+', help='真题 .pdf / .md 文件或目录')
    ap.add_argument('--out', default=str(DATA / 'reading'), help='输出目录（默认 data/reading）')
    ap.add_argument('--dry-run', action='store_true', help='只检查，不写文件')
    args = ap.parse_args()
    files = []
    for p in map(Path, args.paths):
        if p.is_dir():
            md = {f.stem: f for f in p.glob('*.md')}
            files += sorted(list(md.values()) + [f for f in p.glob('*.pdf') if f.stem not in md])
        else:
            files.append(p)
    build_lexicon(files)
    done = [c for c in (convert(f, Path(args.out), args.dry_run) for f in files) if c]
    total = sum(1 for c in done for _ in iter_sentences(c))
    print(f'\n共 {len(done)}/{len(files)} 套，{total} 句' + ('（dry-run，未写文件）' if args.dry_run else ''))
    if done and not args.dry_run:
        print('下一步：python tools/build_index.py')


if __name__ == '__main__':
    main()
