import re, glob, os, sys
CJK = re.compile(r'[\u4e00-\u9fff]')
pat = re.compile(r'(===|!==|==|!=|case\s|\.includes\(|\.startsWith\(|\.endsWith\(|\.indexOf\(|\.split\(|\.replace\(|\.match\()\s*([\'"`])([^\'"`]{0,80})\2')
for f in glob.glob('src/*.ts'):
    if '__tests__' in f: continue
    src = open(f, encoding='utf-8').read().split('\n')
    for i, l in enumerate(src, 1):
        for m in pat.finditer(l):
            if CJK.search(m.group(3)):
                print(f'{os.path.basename(f)}:{i}  {l.strip()[:100]}')
# also object keys
print('---- object keys / switch cases with CJK')
for f in glob.glob('src/*.ts'):
    if '__tests__' in f: continue
    for i, l in enumerate(open(f, encoding='utf-8').read().split('\n'), 1):
        if re.search(r'^\s*[\'"][\u4e00-\u9fff][^\'"]*[\'"]\s*:', l):
            print(f'{os.path.basename(f)}:{i}  {l.strip()[:90]}')
