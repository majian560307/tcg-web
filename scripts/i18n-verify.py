"""校验某语言词典：键齐全、占位符一致、HTML 标签一致、无残留原文。

用法: python scripts/i18n-verify.py en|ja|ko
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
lang = sys.argv[1]
zh = json.load(open(os.path.join(ROOT, 'src/i18n/keys.zh.json'), encoding='utf-8'))
path = os.path.join(ROOT, f'src/i18n/dict.{lang}.json')
d = json.load(open(path, encoding='utf-8'))

errs = []
missing = [k for k in zh if k not in d]
extra = [k for k in d if k not in zh]
if missing:
    errs.append(f'缺 {len(missing)} 条，例: {missing[:3]}')
if extra:
    errs.append(f'多 {len(extra)} 条(键不匹配)，例: {extra[:3]}')

PH = re.compile(r'\{\d+\}')
TAG = re.compile(r'</?([a-zA-Z][a-zA-Z0-9-]*)')
same = []
bad_ph = []
bad_tag = []
empty = []
for k in zh:
    v = d.get(k)
    if v is None:
        continue
    if not isinstance(v, str) or not v.strip():
        empty.append(k); continue
    if sorted(PH.findall(k)) != sorted(PH.findall(v)):
        bad_ph.append(k)
    if sorted(TAG.findall(k)) != sorted(TAG.findall(v)):
        bad_tag.append(k)
    if v.strip() == k.strip():
        same.append(k)

if bad_ph:
    errs.append(f'占位符不一致 {len(bad_ph)} 条，例: {bad_ph[:3]}')
if bad_tag:
    errs.append(f'HTML 标签不一致 {len(bad_tag)} 条，例: {bad_tag[:3]}')
if empty:
    errs.append(f'空译文 {len(empty)} 条，例: {empty[:3]}')
if lang == 'en':
    cjk = [k for k in zh if k in d and re.search(r'[\u4e00-\u9fff]', d[k] or '')]
    if cjk:
        errs.append(f'英文里残留汉字 {len(cjk)} 条，例: {cjk[:3]}')

print(f'[{lang}] keys={len(d)}/{len(zh)} 未译(与原文相同)={len(same)}')
if same:
    print('  未译样例:', same[:8])
if errs:
    print('FAIL')
    for e in errs:
        print(' -', e)
    sys.exit(1)
print('OK')
