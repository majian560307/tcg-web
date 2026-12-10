import re, json, glob, os, collections
CJK = re.compile(r'[\u4e00-\u9fff]')
out = collections.OrderedDict()
def add(src, s):
    s = s.strip()
    if not s or not CJK.search(s):
        return
    out.setdefault(s, set()).add(src)

# 1) TS string literals (single, double, backtick, - incl. template literals)
for f in glob.glob('src/*.ts'):
    if '__tests__' in f:
        continue
    src = open(f, encoding='utf-8').read()
    for m in re.finditer(r"'([^'\n]{1,200})'|\"([^\"\n]{1,200})\"|`([^`]{1,400})`", src):
        s = m.group(1) or m.group(2) or m.group(3) or ''
        add(os.path.basename(f), s)

# 2) index.html: text nodes and translatable attributes
html = open('index.html', encoding='utf-8').read()
html_nostyle = re.sub(r'<script[\s\S]*?</script>|<style[\s\S]*?</style>', ' ', html)
for t in re.split(r'<[^>]+>', html_nostyle):
    add('index.html#text', t)
for m in re.finditer(r'(?:placeholder|title|aria-label|alt|value)="([^"]{1,200})"', html):
    add('index.html#attr', m.group(1))

# 3) JSON data text fields
for f in glob.glob('src/data_*.json'):
    d = json.load(open(f, encoding='utf-8'))
    base = os.path.basename(f)
    def walk(x, path=''):
        if isinstance(x, dict):
            for k, v in x.items():
                walk(v, path + '/' + k)
        elif isinstance(x, list):
            for i, v in enumerate(x):
                walk(v, path + '[]')
        elif isinstance(x, str):
            add(base + path, x)
    walk(d)

rows = sorted(out.items(), key=lambda kv: (-len(kv[0]), kv[0]))
with open('D:/hermes/cache/browser-use/workspace/20261207_163055_5c5e4b/ui_strings.json', 'w', encoding='utf-8') as fh:
    json.dump({k: sorted(v) for k, v in rows}, fh, ensure_ascii=False, indent=1)

print('unique CJK strings:', len(rows))
print('total chars:', sum(len(k) for k, _ in rows))
for k, v in rows[:12]:
    print(len(k), k[:60], '|', sorted(v)[:2])
