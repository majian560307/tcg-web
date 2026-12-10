"""Scan TS/HTML/JSON for translatable Chinese strings.

Classifies each hit as:
  static  - plain literal, no substitution (dictionary-able as-is)
  tpl     - template literal with ${...} (needs tf(pattern, args))
Outputs JSON list with file/line/kind/text/pattern/exprs.
"""
import json, re, sys, glob, os

CJK = re.compile(r'[\u4e00-\u9fff]')

def ident(line):
    return line

def scan_ts(path):
    src = open(path, encoding='utf-8').read()
    i, n = 0, len(src)
    line = 1
    hits = []
    while i < n:
        ch = src[i]
        if ch == '\n':
            line += 1; i += 1; continue
        if ch == '/' and i + 1 < n and src[i+1] == '/':
            j = src.find('\n', i)
            i = n if j < 0 else j
            continue
        if ch == '/' and i + 1 < n and src[i+1] == '*':
            j = src.find('*/', i + 2)
            seg = src[i:j]
            line += seg.count('\n')
            i = n if j < 0 else j + 2
            continue
        if ch in '\'"`':
            q = ch
            start_line = line
            j = i + 1
            buf = []
            exprs = []
            depth = 0
            while j < n:
                c = src[j]
                if c == '\\':
                    buf.append(src[j:j+2]); j += 2; continue
                if q == '`' and c == '$' and j + 1 < n and src[j+1] == '{':
                    # read balanced expression
                    k = j + 2; d = 1; e = k
                    while e < n and d:
                        if src[e] == '{': d += 1
                        elif src[e] == '}': d -= 1
                        elif src[e] in '\'"`':
                            # skip nested string
                            qq = src[e]; e += 1
                            while e < n and src[e] != qq:
                                if src[e] == '\\': e += 1
                                e += 1
                        e += 1
                    exprs.append(src[k:e-1])
                    buf.append('\x00')  # placeholder
                    j = e
                    continue
                if c == q:
                    break
                if c == '\n':
                    line += 1
                    if q != '`':
                        break
                buf.append(c)
                j += 1
            text = ''.join(buf)
            if CJK.search(text):
                hits.append({
                    'file': os.path.basename(path),
                    'line': start_line,
                    'kind': 'tpl' if exprs else 'static',
                    'text': text,
                    'exprs': exprs,
                })
            i = j + 1
            continue
        i += 1
    return hits

def main():
    files = [f for f in glob.glob('src/*.ts') if '__tests__' not in f and 'i18n' not in f]
    all_hits = []
    for f in files:
        all_hits += scan_ts(f)
    # html
    html = open('index.html', encoding='utf-8').read()
    body = re.sub(r'<script[\s\S]*?</script>|<style[\s\S]*?</style>', ' ', html)
    for t in re.split(r'<[^>]+>', body):
        s = t.strip()
        if s and CJK.search(s):
            all_hits.append({'file': 'index.html', 'line': 0, 'kind': 'dom', 'text': s, 'exprs': []})
    for m in re.finditer(r'(placeholder|title|aria-label|alt)="([^"]*)"', html):
        if CJK.search(m.group(2)):
            all_hits.append({'file': 'index.html', 'line': 0, 'kind': 'attr:' + m.group(1), 'text': m.group(2), 'exprs': []})

    statics = sorted({h['text'].strip() for h in all_hits if h['kind'] != 'tpl'})
    tpls = [h for h in all_hits if h['kind'] == 'tpl']
    print('hits', len(all_hits), 'static-unique', len(statics), 'static-chars', sum(map(len, statics)),
          'tpl', len(tpls), 'tpl-chars', sum(len(h['text']) + sum(map(len, h['exprs'])) for h in tpls))
    per = {}
    for h in all_hits:
        per[h['file']] = per.get(h['file'], 0) + 1
    print(per)
    json.dump(all_hits, open('D:/hermes/cache/browser-use/workspace/20261207_163055_5c5e4b/i18n_hits.json', 'w', encoding='utf-8'),
              ensure_ascii=False, indent=1)
    for h in tpls[:10]:
        print(h['file'], h['line'], '|', h['text'].replace('\x00', '{}'), '|', h['exprs'])

main()
