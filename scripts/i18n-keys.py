"""汇总所有需要翻译的中文 key → src/i18n/keys.zh.json

来源：
  A. TS 源码里 $t('...') / $tf('...') 的第一个字面量参数
  B. index.html 的文本节点（trim 后）+ [data-i18n-html] 的整块 innerHTML（空白归一）
  C. 卡牌/场地/环境/影片/对手 的名字与描述（JSON + meta.ts 常量）
"""
import glob, io, json, re, os, html
from html.parser import HTMLParser

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CJK = re.compile(r'[\u4e00-\u9fff]')
keys = {}


def add(s, allow_short=False):
    if not isinstance(s, str):
        return
    if '/*' in s or '*/' in s or '--display-font' in s:
        return  # CSS 注释/变量混进来的，不是文案
    t = ' '.join(s.split()) if '\n' in s or '<' in s else s.strip()
    t = t.strip()
    if t and CJK.search(t) and (len(t) > 1 or allow_short):
        keys.setdefault(t, '')


# ── A. 源码字面量 ───────────────────────────────────────────
def scan_src(text, base=0):
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        if c == '/' and i + 1 < n and text[i + 1] == '/':
            j = text.find('\n', i)
            i = n if j < 0 else j + 1
            continue
        if c == '/' and i + 1 < n and text[i + 1] == '*':
            j = text.find('*/', i + 2)
            i = n if j < 0 else j + 2
            continue
        if c in '\'"`':
            q, j, buf = c, i + 1, []
            while j < n:
                ch = text[j]
                if ch == '\\':
                    buf.append(text[j:j + 2]); j += 2; continue
                if ch == q:
                    break
                if q == '`' and ch == '$' and j + 1 < n and text[j + 1] == '{':
                    depth, k = 1, j + 2
                    while k < n and depth:
                        if text[k] == '{': depth += 1
                        elif text[k] == '}': depth -= 1
                        k += 1
                    scan_src(text[j + 2:k - 1], base)   # 递归扫 ${} 里的嵌套字面量
                    buf.append('\x00'); j = k; continue
                buf.append(ch); j += 1
            lit = ''.join(buf)
            # 只看 $t( / $tf( 的第一个参数
            before = text[max(0, i - 6):i]
            if re.search(r'\$(?:t|tf)\(\s*$', before):
                add(lit.replace('\x00', '{}'))
            i = j + 1
            continue
        i += 1


for f in sorted(glob.glob(os.path.join(ROOT, 'src', '*.ts'))):
    if 'i18n' in f:
        continue
    scan_src(open(f, encoding='utf-8').read())

# ── B. index.html ───────────────────────────────────────────
class H(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.skip = 0          # <style>/<script>
        self.buf = []          # 当前文本节点缓冲
        self.stack = []        # (tag, is_i18n_html, inner_html_buf)
        self.out = []

    def handle_starttag(self, tag, attrs):
        if tag in ('style', 'script'):
            self.skip += 1
        self._flush()
        d = dict(attrs)
        # 属性里的中文也要进词表（输入框 placeholder / 图片 alt / 悬浮 title）
        for an, av in attrs:
            if an in ('placeholder', 'title', 'aria-label', 'alt') and av and CJK.search(av):
                self.out.append(('attr', av))
        # 重建 innerHTML 时保留属性，否则和运行时的 innerHTML 对不上
        at = ''.join(f' {k}' + (f'="{v}"' if v is not None else '') for k, v in attrs)
        self.stack.append([tag, 'data-i18n-html' in d, '', at])

    def handle_endtag(self, tag):
        if tag in ('style', 'script') and self.skip:
            self.skip -= 1
        self._flush()
        if not self.stack:
            return
        t, is_h, buf, at = self.stack.pop()
        if is_h:
            self.out.append(('html', buf))
        if self.stack:
            self.stack[-1][2] += f'<{t}{at}>{buf}</{t}>'

    def handle_data(self, data):
        if self.skip:
            return
        self.buf.append(data)
        if self.stack:
            self.stack[-1][2] += html.escape(data, quote=False)

    def _flush(self):
        if not self.buf:
            return
        s = ''.join(self.buf)
        self.buf = []
        self.out.append(('text', s))


h = H()
h.feed(open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read())
for kind, s in h.out:
    if kind == 'text':
        key = s.strip()
        if key and CJK.search(key) and len(key) > 1:
            # 碎片（如光秃秃一个「用」）单列，交给人工办
            keys.setdefault(key, '')
    else:
        key = ' '.join(s.split()).strip()
        if key and CJK.search(key):
            keys.setdefault(key, '')

# ── C. 游戏数据 ─────────────────────────────────────────────
for f in glob.glob(os.path.join(ROOT, 'src', 'data_*.json')):
    data = json.load(open(f, encoding='utf-8'))
    items = data if isinstance(data, list) else (data.get('cards') or data.get('items') or [])
    for c in items:
        if not isinstance(c, dict):
            continue
        add(c.get('name'))
        add(c.get('desc'))
        for k in ('skill', 'battlecry'):
            v = c.get(k)
            if isinstance(v, dict):
                add(v.get('text'))

meta = open(os.path.join(ROOT, 'src', 'meta.ts'), encoding='utf-8').read()
for m in re.finditer(r"\b(?:name|desc|title|planeName):\s*'([^']*)'", meta):
    add(m.group(1))
for m in re.finditer(r"\b(?:name|desc|title|planeName):\s*\"([^\"]*)\"", meta):
    add(m.group(1))


# ── D. 原文常量表（稀有度/关键词）─────────────────────
_m = io.open(os.path.join(ROOT, 'src', 'main.ts'), encoding='utf-8').read()
for _mm in re.finditer(r"const (?:RARITY_RAW|KW_RAW)[^=]*= \{(.*?)\n\};", _m, re.S):
    for _v in re.findall(r":\s*'([^']+)'", _mm.group(1)):
        add(_v, allow_short=True)

# ── E. 嵌套在 ${} 里的 $t/$tf（扫描器按字面量走的会漏掉）──────
for _f in glob.glob(os.path.join(ROOT, 'src', '*.ts')):
    if _f.endswith('.test.ts'):
        continue
    _src = io.open(_f, encoding='utf-8').read()
    for _m in re.finditer(r"\$(?:t|tf)\(\s*(['\"`])((?:\\.|(?!\1).)*)\1", _src):
        add(_m.group(2), allow_short=True)


out = os.path.join(ROOT, 'src', 'i18n', 'keys.zh.json')
json.dump(keys, open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
chars = sum(len(k) for k in keys)
print(f'keys={len(keys)} chars={chars} -> {out}')
