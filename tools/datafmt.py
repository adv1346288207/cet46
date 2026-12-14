"""Shared helpers for the JSON data files: clean, normalize, validate, save.

    data/words/<id>.json              word deck   (see docs/data-format.md)
    data/reading/<category>/<id>.json reading set (passages split into sentences)

The app (js/core.js) accepts the same shapes; keep the two in step.
"""
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'data'

ID_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_.-]*$')

# Text pulled out of PDFs often contains Kangxi / CJK radical code points (⼈ ⻓ ...)
# that look like ordinary characters but break search and fonts.
_RADICALS = dict(zip('⺠⻁⻄⻅⻆⻉⻋⻓⻔⻘⻚⻛⻜⻝⻢⻣⻤⻥⻦⻨⻩⻬⻰',
                     '民虎西见角贝车长门青页风飞食马骨鬼鱼鸟麦黄齐龙'))
_RADICAL_RE = re.compile('[⺀-⻿⼀-⿟]')
_SPACE_RE = re.compile(r'[\s  -​　]+')


def fix_cjk(s):
    return _RADICAL_RE.sub(lambda m: _RADICALS.get(m.group(0)) or unicodedata.normalize('NFKC', m.group(0)), s)


def has_radicals(s):
    return bool(_RADICAL_RE.search(s))


def clean(s):
    """Fix radicals, collapse whitespace, strip. None -> ''."""
    if s is None:
        return ''
    return _SPACE_RE.sub(' ', fix_cjk(str(s))).strip()


def clean_phonetic(p):
    p = clean(p)
    return p[1:-1].strip() if len(p) > 1 and p[0] + p[-1] in ('[]', '//') else p


# ---------------------------------------------------------------- normalize

def _pick(d, *keys):
    for k in keys:
        if d.get(k) not in (None, ''):
            return d[k]
    return None


def normalize_word(w):
    """One word entry in canonical form. Old field names are accepted."""
    if isinstance(w, str):
        w = {'word': w}
    out = {'word': clean(_pick(w, 'word', 'en'))}
    phon = clean_phonetic(_pick(w, 'phonetic'))
    if phon:
        out['phonetic'] = phon
    out['meaning'] = clean(_pick(w, 'meaning', 'detail', 'zh', 'eq'))
    freq = _pick(w, 'freq', 'frequency')
    if freq not in (None, '', 0):
        out['freq'] = int(freq)
    group = _pick(w, 'group', 'wl', 'cat', 'sec')
    if group not in (None, ''):
        out['group'] = group if isinstance(group, int) else clean(group)
    for k in ('syn', 'example'):
        v = clean(w.get(k))
        if v:
            out[k] = v
    for k, v in w.items():          # keep any extra custom fields untouched
        if k not in _WORD_KEYS and k not in out:
            out[k] = v
    return out


_WORD_KEYS = {'id', 'word', 'en', 'phonetic', 'meaning', 'detail', 'zh', 'eq', 'freq', 'frequency',
              'group', 'wl', 'cat', 'sec', 'syn', 'example'}


def normalize_sentence(s):
    if isinstance(s, str):
        s = {'en': s}
    out = {'en': clean(s.get('en')), 'zh': clean(s.get('zh'))}
    note = clean(s.get('note'))
    if note:
        out['note'] = note
    for k, v in s.items():
        if k not in ('en', 'zh', 'note'):
            out[k] = v
    return out


def normalize_reading(col):
    """Paragraphs may be plain arrays and sentences plain strings; expand both.
    A file that is a single passage (paragraphs / sentences at the top) becomes one passage."""
    if 'passages' not in col and ('paragraphs' in col or 'sentences' in col):
        col = dict(col, passages=[{k: col[k] for k in ('title', 'paragraphs', 'sentences') if k in col}])
        col.pop('paragraphs', None)
        col.pop('sentences', None)
    col.setdefault('title', col.get('id', ''))
    out = {k: v for k, v in col.items() if k != 'passages'}
    passages = []
    for pi, p in enumerate(col.get('passages') or []):
        paras = p.get('paragraphs')
        if paras is None and isinstance(p.get('sentences'), list):
            paras = [p['sentences']]
        np = {k: v for k, v in p.items() if k not in ('paragraphs', 'sentences')}
        np.setdefault('id', str(pi + 1))
        np['paragraphs'] = []
        for par in paras or []:
            if isinstance(par, list):
                par = {'sentences': par}
            sents = [normalize_sentence(s) for s in par.get('sentences') or []]
            sents = [s for s in sents if s['en']]
            if sents:
                q = {'label': clean(par.get('label'))} if clean(par.get('label')) else {}
                q['sentences'] = sents
                np['paragraphs'].append(q)
        passages.append(np)
    out['passages'] = passages
    return out


def iter_sentences(col):
    for p in col.get('passages') or []:
        for par in p.get('paragraphs') or []:
            for s in par.get('sentences') or []:
                yield p, s


# ---------------------------------------------------------------- validate

def validate_words(deck):
    errs, warns = [], []
    if not ID_RE.match(str(deck.get('id', ''))):
        errs.append('id 缺失或含非法字符（只允许字母、数字、_ - .）')
    if not deck.get('title'):
        errs.append('缺少 title')
    words = deck.get('words')
    if not isinstance(words, list) or not words:
        errs.append('words 必须是非空数组')
        return errs, warns
    for i, w in enumerate(words, 1):
        if not w.get('word'):
            errs.append(f'第 {i} 个词缺少 word')
        elif not w.get('meaning'):
            warns.append(f'第 {i} 个词 "{w["word"]}" 没有 meaning')
    if any(has_radicals(json.dumps(w, ensure_ascii=False)) for w in words):
        warns.append('含有 PDF 部首字符（如 ⼈），可用 datafmt.clean() 修正')
    return errs, warns


def validate_reading(col):
    errs, warns = [], []
    if not ID_RE.match(str(col.get('id', ''))):
        errs.append('id 缺失或含非法字符（只允许字母、数字、_ - .）')
    if not col.get('title'):
        errs.append('缺少 title')
    passages = col.get('passages')
    if not isinstance(passages, list) or not passages:
        errs.append('passages 必须是非空数组')
        return errs, warns
    ids = [str(p.get('id')) for p in passages]
    if len(set(ids)) != len(ids):
        errs.append(f'passage id 重复：{ids}')
    for p in passages:
        n = sum(len(par['sentences']) for par in p.get('paragraphs') or [])
        if not n:
            errs.append(f'passage "{p.get("id")}" 没有句子')
    return errs, warns


def summarize_reading(col):
    """Per-passage counts used by data/index.json."""
    out = []
    for p in col['passages']:
        sents = [s for par in p['paragraphs'] for s in par['sentences']]
        first = sents[0]['en'] if sents else ''
        out.append({
            'id': str(p['id']),
            'title': p.get('title') or f'Passage {p["id"]}',
            'sentences': len(sents),
            'translated': sum(1 for s in sents if s.get('zh')),
            'preview': first if len(first) <= 90 else first[:87].rstrip() + '…',
        })
    return out


# ---------------------------------------------------------------- save
# One word / one sentence per line: small, readable and diff-friendly.

def _j(v):
    return json.dumps(v, ensure_ascii=False)


def dump_words(deck):
    lines = ['{']
    lines += [f'  {_j(k)}: {_j(v)},' for k, v in deck.items() if k != 'words']
    lines.append('  "words": [')
    ws = deck['words']
    lines += ['    ' + _j(w) + (',' if i < len(ws) - 1 else '') for i, w in enumerate(ws)]
    lines += ['  ]', '}']
    return '\n'.join(lines) + '\n'


def dump_reading(col):
    L = ['{']
    L += [f'  {_j(k)}: {_j(v)},' for k, v in col.items() if k != 'passages']
    L.append('  "passages": [')
    ps = col['passages']
    for pi, p in enumerate(ps):
        L.append('    {')
        L += [f'      {_j(k)}: {_j(v)},' for k, v in p.items() if k != 'paragraphs']
        L.append('      "paragraphs": [')
        pars = p['paragraphs']
        for qi, par in enumerate(pars):
            label = f'"label": {_j(par["label"])}, ' if par.get('label') else ''
            L.append('        {' + label + '"sentences": [')
            ss = par['sentences']
            L += ['          ' + _j(s) + (',' if si < len(ss) - 1 else '') for si, s in enumerate(ss)]
            L.append('        ]}' + (',' if qi < len(pars) - 1 else ''))
        L.append('      ]')
        L.append('    }' + (',' if pi < len(ps) - 1 else ''))
    L += ['  ]', '}']
    return '\n'.join(L) + '\n'


def load_json(path):
    with open(path, encoding='utf-8-sig') as f:
        return json.load(f)


def write_text(path, text):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
