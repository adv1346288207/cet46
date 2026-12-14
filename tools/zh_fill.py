"""给阅读 JSON 批量补中文译文。

  python tools/zh_fill.py export data/reading/cet6/2025-12-1.json > todo.txt
      每行「编号<Tab>英文」，只导出还没有译文的句子（--all 导出全部）。
      可以自己翻，也可以交给任意翻译工具 / AI，按「编号<Tab>中文」交回来（编号|中文、编号. 中文 也行）。

  python tools/zh_fill.py import data/reading/cet6/2025-12-1.json done.txt
      按编号写回 zh（空行、# 开头的行跳过；--force 覆盖已有译文）。

编号是句子在整个文件里的顺序（从 1 开始），export 之后不要重新转换这个文件再 import。
写回后运行 python tools/build_index.py 更新译文统计。
"""
import argparse
import re
import sys

from datafmt import dump_reading, iter_sentences, load_json, normalize_reading, write_text


def sentences(col):
    return [s for _, s in iter_sentences(col)]


def export(path, all_):
    col = normalize_reading(load_json(path))
    print(f'# {col["id"]}  {col.get("title", "")}')
    for n, s in enumerate(sentences(col), 1):
        if all_ or not s.get('zh'):
            print(f'{n}\t{s["en"]}')


def import_(path, txt, force):
    col = normalize_reading(load_json(path))
    ss = sentences(col)
    done = skipped = 0
    with open(txt, encoding='utf-8-sig') as f:
        for i, line in enumerate(f, 1):
            line = line.rstrip('\n')
            if not line.strip() or line.startswith('#'):
                continue
            m = re.match(r'\s*(\d+)\s*[\t|:：.、]?\s*(.*)$', line)
            zh = m.group(2).strip() if m else ''
            if not zh:
                print(f'  ! 第 {i} 行格式不对（要「编号<Tab>中文」）：{line[:40]}')
                continue
            n = int(m.group(1))
            if not 1 <= n <= len(ss):
                print(f'  ! 第 {i} 行编号 {n} 超出范围（共 {len(ss)} 句）')
                continue
            s = ss[n - 1]
            if s.get('zh') and not force:
                skipped += 1
                continue
            s['zh'] = zh
            done += 1
    write_text(path, dump_reading(col))
    total = sum(1 for s in ss if s.get('zh'))
    print(f'写入 {done} 句' + (f'，跳过已有译文 {skipped} 句（--force 覆盖）' if skipped else '') +
          f'；现在 {total}/{len(ss)} 句有译文。')


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description='阅读 JSON 译文导出 / 导入')
    sub = ap.add_subparsers(dest='cmd', required=True)
    e = sub.add_parser('export', help='导出待翻译的句子')
    e.add_argument('json')
    e.add_argument('--all', action='store_true', help='连已有译文的句子一起导出')
    i = sub.add_parser('import', help='按编号写回译文')
    i.add_argument('json')
    i.add_argument('txt')
    i.add_argument('--force', action='store_true', help='覆盖已有译文')
    args = ap.parse_args()
    if args.cmd == 'export':
        export(args.json, args.all)
    else:
        import_(args.json, args.txt, args.force)


if __name__ == '__main__':
    main()
