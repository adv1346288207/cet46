"""检查所有数据文件，并重新生成 data/index.json（页面靠它列出单词本和阅读）。

    python tools/build_index.py          检查 + 重写 index.json
    python tools/build_index.py --check  只检查，不写文件
    python tools/build_index.py --fix    顺便把每个数据文件规范化后写回（修部首乱码、统一字段名和排版）

往 data/words/ 或 data/reading/ 里加了、改了文件之后运行一次。
"""
import argparse
import json
import sys

import datafmt as df

WORD_ORDER = ['CET-4', 'CET-6', '考研', '雅思', '学术']
READ_ORDER = ['CET-4', 'CET-6', '考研英语一', '考研英语二', '考研', '雅思', '外刊']


def rank(order, c):
    return order.index(c) if c in order else 99


def main():
    ap = argparse.ArgumentParser(description='检查数据并生成 data/index.json')
    ap.add_argument('--check', action='store_true', help='只检查，不写 index.json')
    ap.add_argument('--fix', action='store_true', help='把数据文件规范化后写回')
    args = ap.parse_args()
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(encoding='utf-8')

    problems = 0
    ids = {}
    words, reading = [], []

    def report(rel, errs, warns):
        nonlocal problems
        for e in errs:
            print(f'  ✗ {rel}: {e}')
        for w in warns[:5]:
            print(f'  ! {rel}: {w}')
        if len(warns) > 5:
            print(f'  ! {rel}: ……另有 {len(warns) - 5} 条提示')
        problems += len(errs)

    def claim(kind, ident, rel, errs):
        key = (kind, ident)
        if key in ids:
            errs.append(f'id "{ident}" 和 {ids[key]} 重复')
        ids[key] = rel

    print('单词本 data/words/')
    for path in sorted((df.DATA / 'words').glob('*.json')):
        rel = path.relative_to(df.DATA).as_posix()
        try:
            raw = df.load_json(path)
            if isinstance(raw, list):                      # 整个文件就是单词数组
                raw = {'words': raw}
            raw.setdefault('id', path.stem)
            raw.setdefault('title', raw['id'])
            deck = {k: v for k, v in raw.items() if k != 'words'}
            deck['words'] = [df.normalize_word(w) for w in raw.get('words') or []]
        except Exception as e:  # noqa: BLE001 - 报告任何解析错误
            report(rel, [f'读取失败：{e}'], [])
            continue
        errs, warns = df.validate_words(deck)
        claim('words', deck.get('id'), rel, errs)
        report(rel, errs, warns)
        if errs:
            continue
        if args.fix:
            df.write_text(path, df.dump_words(deck))
        words.append({'id': deck['id'], 'title': deck['title'], 'category': deck.get('category') or '其他',
                      'description': deck.get('description') or '', 'file': rel, 'count': len(deck['words'])})
        print(f'  ✓ {rel:28} {len(deck["words"]):>5} 词  {deck["title"]}')

    print('\n阅读 data/reading/')
    total_s = total_t = 0
    for path in sorted((df.DATA / 'reading').rglob('*.json')):
        rel = path.relative_to(df.DATA).as_posix()
        try:
            raw = df.load_json(path)
            raw.setdefault('id', path.stem)
            col = df.normalize_reading(raw)
        except Exception as e:  # noqa: BLE001
            report(rel, [f'读取失败：{e}'], [])
            continue
        errs, warns = df.validate_reading(col)
        claim('reading', col.get('id'), rel, errs)
        report(rel, errs, warns)
        if errs:
            continue
        if args.fix:
            df.write_text(path, df.dump_reading(col))
        summary = df.summarize_reading(col)
        s = sum(p['sentences'] for p in summary)
        t = sum(p['translated'] for p in summary)
        total_s += s
        total_t += t
        reading.append({'id': col['id'], 'title': col['title'], 'category': col.get('category') or '其他',
                        'date': col.get('date') or '', 'file': rel, 'passages': summary})
        print(f'  ✓ {rel:34} {len(summary)} 篇 {s:>4} 句  译文 {t:>4}/{s:<4} {col["title"]}')

    words.sort(key=lambda d: (rank(WORD_ORDER, d['category']), d['file']))
    # 同类按日期倒序（新的在前），没有日期的排最后
    reading.sort(key=lambda c: (rank(READ_ORDER, c['category']), not c['date'], [-ord(ch) for ch in c['date']], c['id']))

    print(f'\n共 {len(words)} 个单词本、{len(reading)} 套阅读（{total_s} 句，已有译文 {total_t} 句）')
    if problems:
        print(f'有 {problems} 个错误，index.json 未更新。')
        return 1
    if args.check:
        return 0

    lines = ['{', '  "version": 1,', '  "words": [']
    lines += ['    ' + json.dumps(w, ensure_ascii=False) + (',' if i < len(words) - 1 else '') for i, w in enumerate(words)]
    lines += ['  ],', '  "reading": [']
    lines += ['    ' + json.dumps(c, ensure_ascii=False) + (',' if i < len(reading) - 1 else '') for i, c in enumerate(reading)]
    lines += ['  ]', '}']
    df.write_text(df.DATA / 'index.json', '\n'.join(lines) + '\n')
    print('已写入 data/index.json')
    return 0


if __name__ == '__main__':
    sys.exit(main())
