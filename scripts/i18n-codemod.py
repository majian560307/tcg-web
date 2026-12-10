"""Codemod: wrap Chinese UI literals with $t() / $tf().

Rules
  no '<' , has ${..}      -> $tf(`pattern {0} {1}`, [e0, e1])
  has '<', has ${..}      -> per-segment: ${$tf(`seg {0}`, [e])} inside the template
  no ${..}                -> $t(`text`)   (HTML included: translator sees whole sentence)

Inline comments and regex literals are skipped. Nested templates inside ${..}
are transformed recursively, so offsets stay consistent.
"""
import re, sys, json, os

CJK = re.compile(r'[\u4e00-\u9fff]')
SKIP = {'平行宇宙电影院'}          # data value compared against JSON, must stay Chinese
IDENT = re.compile(r'^\s*(\$[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*)\s*$')


class Lit:
    __slots__ = ('start', 'end', 'parts', 'kind')

    def __init__(self, start, end, parts, kind):
        self.start, self.end, self.parts, self.kind = start, end, parts, kind


def scan(src, base=0, only_templates=False):
    """Return list[Lit]; parts = [str, expr, str, expr, ..., str]."""
    out = []
    i, n = 0, len(src)
    while i < n:
        ch = src[i]
        if ch == '/' and i + 1 < n and src[i + 1] == '/':
            j = src.find('\n', i)
            i = n if j < 0 else j
            continue
        if ch == '/' and i + 1 < n and src[i + 1] == '*':
            j = src.find('*/', i + 2)
            i = n if j < 0 else j + 2
            continue
        if ch in '\'"`':
            q = ch
            j = i + 1
            parts = ['']
            ok = True
            while j < n:
                c = src[j]
                if c == '\\':
                    parts[-1] += src[j:j + 2]
                    j += 2
                    continue
                if q == '`' and c == '$' and j + 1 < n and src[j + 1] == '{':
                    k = j + 2
                    d = 1
                    e = k
                    while e < n and d:
                        cc = src[e]
                        if cc in '\'"`':
                            qq = cc
                            e += 1
                            while e < n and src[e] != qq:
                                if src[e] == '\\':
                                    e += 1
                                e += 1
                        elif cc == '{':
                            d += 1
                        elif cc == '}':
                            d -= 1
                        e += 1
                    parts.append(src[k:e - 1])
                    parts.append('')
                    j = e
                    continue
                if c == q:
                    break
                if c == '\n' and q != '`':
                    ok = False
                    break
                parts[-1] += c
                j += 1
            if ok:
                out.append(Lit(base + i, base + j + 1, parts, q))
            i = j + 1
            continue
        i += 1
    return out


def pick_q(text, fallback):
    if '\n' in text:
        return '`'
    if "'" not in text:
        return "'"
    if '"' not in text:
        return '"'
    return '`'


def transform_expr(expr, indent):
    """Recursively transform literals inside an expression string."""
    subs = [x for x in scan(expr) if CJK.search(''.join(x.parts[::2]))]
    if not subs:
        return expr
    subs.sort(key=lambda x: x.start, reverse=True)
    out = expr
    for s in subs:
        rep = render(s, expr, indent)
        out = out[:s.start] + rep + out[s.end:]
        # offsets stay valid because we go right-to-left
    return out


def render(lit, src, indent):
    parts = lit.parts
    strs = parts[::2]
    exprs = parts[1::2]
    exprs = [transform_expr(e, indent) for e in exprs]
    has_html = any('<' in s for s in strs)
    if exprs and not has_html:
        pat = ''
        for idx, s in enumerate(strs):
            pat += s
            if idx < len(exprs):
                pat += '{%d}' % idx
        q = pick_q(pat, lit.kind)
        args = ', '.join(e.strip() for e in exprs)
        return '$tf(%s%s%s, [%s])' % (q, pat, q, args)
    if exprs:
        # 整条模板一个词条：{0}..{n} 对应 ${..}，译者能看见完整上下文
        pat = ''
        for idx, sg in enumerate(strs):
            pat += sg
            if idx < len(exprs):
                pat += '{%d}' % idx
        q = pick_q(pat, lit.kind)
        args = ', '.join(e.strip() for e in exprs)
        return '$tf(%s%s%s, [%s])' % (q, pat, q, args)
    # static
    text = ''.join(strs)
    q = pick_q(text, lit.kind)
    return '$t(%s%s%s)' % (q, text, q)


def process(path):
    src = open(path, encoding='utf-8').read()
    lits = scan(src)
    todo = []
    for l in lits:
        text = ''.join(l.parts[::2])
        if not CJK.search(text):
            continue
        if text.strip() in SKIP:
            continue
        # skip literals that are comparison operands: look left
        left = src[max(0, l.start - 12):l.start]
        if re.search(r'(===|!==|==|!=|\bcase|\bincludes\(|\bindexOf\(|\bcase )\s*$', left):
            print('  skip compare operand:', text[:40])
            continue
        todo.append(l)
    todo.sort(key=lambda x: x.start, reverse=True)
    out = src
    for l in todo:
        rep = render(l, src, '')
        out = out[:l.start] + rep + out[l.end:]
    if out != src:
        open(path, 'w', encoding='utf-8', newline='').write(out)
    return len(todo)


if __name__ == '__main__':
    files = sys.argv[1:] or [f for f in sorted(__import__('glob').glob('src/*.ts')) if '__tests__' not in f]
    for f in files:
        n = process(f)
        print(f, 'rewrote', n)
