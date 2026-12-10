/**
 * i18n 核心（四语言：中 / 英 / 日 / 韩）
 *
 * 设计取舍：**中文原文即词条 key**。
 * 代码里直接写中文，用 $t('中文') / $tf('第 {0} 回合', [n]) 包一层；
 * 中文环境下不做任何查表（原样返回，测试与文案零漂移），
 * 其它语言查 dict，查不到就回退中文——漏译永远不会白屏。
 */

export type Locale = 'zh' | 'en' | 'ja' | 'ko';

export const LOCALES: { id: Locale; label: string; short: string }[] = [
  { id: 'zh', label: '简体中文', short: '中文' },
  { id: 'en', label: 'English', short: 'EN' },
  { id: 'ja', label: '日本語', short: '日本語' },
  { id: 'ko', label: '한국어', short: '한국어' },
];

const LS_KEY = 'tcg.locale';
type Dict = Record<string, string>;

// 词典用 JSON：翻译方只交纯文本文件，构建期由 Vite 直接 import（非当前语言按需加载）
const loaders: Record<Exclude<Locale, 'zh'>, () => Promise<any>> = {
  en: () => import('./dict.en.json'),
  ja: () => import('./dict.ja.json'),
  ko: () => import('./dict.ko.json'),
};

let locale: Locale = 'zh';
let dict: Dict = {};
const applied = new WeakMap<Node, string>();   // 原文缓存，切换语言时回填
const originalAttr = new WeakMap<Element, Map<string, string>>();
const i18nHtml = new WeakMap<Element, string>();

export const curLocale = (): Locale => locale;
export const isZh = () => locale === 'zh';

/** 多行模板的 key 是按空白归一存的，直接查不到时再试归一形态 */
const normKey = (s: string) => s.replace(/\s+/g, ' ').trim();
function lookup(s: string): string | undefined {
  const v = dict[s];
  return v !== undefined ? v : dict[normKey(s)];
}

/** 静态串：直接一行中文进去，出来是当前语言 */
export function $t(s: string): string {
  if (locale === 'zh') return s;
  return lookup(s) ?? s;
}

/** 模板串：{0} {1} 占位，参数按序替换（数字/名称都行） */
export function $tf(tpl: string, args: (string | number | null | undefined)[]): string {
  const s = locale === 'zh' ? tpl : (lookup(tpl) ?? tpl);
  return s.replace(/\{(\d+)\}/g, (_: string, i: string) => {
    const v = args[Number(i)];
    return v === null || v === undefined ? '' : String(v);
  });
}

const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
let zhTitle = ''; // 页面标题的中文原文（index.html 里定死，切语言时换掉）

function hasCJK(s: string) { return /[\u4e00-\u9fff]/.test(s); }

/** 把已渲染的 DOM 里的中文换成当前语言（index.html 静态文案、innerHTML 产出都走这里） */
export function localizeDom(root: Node = document.body): void {
  const isEl = root instanceof Element || root instanceof Document;
  const allEls = (): Element[] => {
    if (!isEl) return [];
    const els = (root as Element).querySelectorAll?.('*') ?? [];
    return [root as Element, ...Array.from(els)];
  };

  if (locale === 'zh') {
    // 回填中文原文
    allEls().forEach((el) => {
      const html = i18nHtml.get(el);
      if (html !== undefined && el.innerHTML !== html) el.innerHTML = html;
      const m = originalAttr.get(el);
      if (!m) return;
      m.forEach((v, k) => el.setAttribute(k, v));
    });
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = w.nextNode())) {
      const back = applied.get(n);
      if (back !== undefined && n.nodeValue !== back) n.nodeValue = back;
    }
    return;
  }

  // 顺序要紧：整块先翻，再逐文本节点。反了会先把整句切碎，整条译文就再也对不上。
  allEls().forEach((el) => {
    if (el.hasAttribute?.('data-i18n-html')) {
      if (!i18nHtml.has(el)) i18nHtml.set(el, el.innerHTML); // 第一次见就记住原文
      const cur = i18nHtml.get(el)!;
      const key = normKey(cur);
      const hit = hasCJK(key) ? lookup(key) : undefined;
      const want = hit !== undefined ? hit : cur;
      if (el.innerHTML !== want) el.innerHTML = want;
      return;
    }
    for (const a of ATTRS) {
      const cur = el.getAttribute?.(a);
      if (!cur) continue;
      let m = originalAttr.get(el);
      const orig = m?.get(a) ?? cur;          // 语言间切换：从记住的原文查表，别拿上一门语言当 key
      if (!hasCJK(orig)) continue;
      const hit = lookup(orig);
      if (hit === undefined) continue;
      if (!m) { m = new Map(); originalAttr.set(el, m); }
      if (!m.has(a)) m.set(a, orig);
      el.setAttribute(a, hit);
    }
  });

  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let n: Node | null;
  while ((n = w.nextNode())) {
    const tag = n.parentElement?.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE') continue;
    const cur = n.nodeValue;
    if (!cur) continue;
    // 关键：节点里可能已经是上一门语言（英→日），必须从记住的原文出发查表，
    // 否则 hasCJK 为假直接跳过，页面就冻在英文——「切到日语还全是英语」就是这么来的。
    const raw = applied.get(n) ?? cur;
    if (!hasCJK(raw)) continue;
    const key = raw.trim();
    if (!key) continue;
    const hit = lookup(key);
    if (hit === undefined) {
      if (applied.has(n) && cur !== raw) n.nodeValue = raw;  // 漏译：退回中文原文，不留在上一门语言
      continue;
    }
    if (!applied.has(n)) applied.set(n, raw);
    const lead = raw.match(/^\s*/)?.[0] ?? '';
    const tail = raw.match(/\s*$/)?.[0] ?? '';
    n.nodeValue = lead + hit + tail;
  }
}

let booting = false;

/** 加载某语言的词典（不切换） */
export async function loadDict(l: Locale): Promise<void> {
  if (l === 'zh') { dict = {}; return; }
  booting = true;
  try {
    const mod = await loaders[l]();
    dict = (mod.default ?? {}) as Dict;
  } catch (e) {
    console.warn('[i18n] 词典加载失败', l, e);
    dict = {};
  } finally {
    booting = false;
  }
}

export function detectLocale(): Locale {
  if (typeof location === 'undefined') return 'zh'; // 测试/SSR 环境
  const q = new URLSearchParams(location.search).get('lang');
  if (q && ['zh', 'en', 'ja', 'ko'].includes(q)) return q as Locale;
  const saved = (typeof localStorage !== 'undefined' ? localStorage.getItem(LS_KEY) : null) as Locale | null;
  if (saved && ['zh', 'en', 'ja', 'ko'].includes(saved)) return saved;
  const langs = [navigator.language, ...(navigator.languages || [])].filter(Boolean).map((x) => x.toLowerCase());
  for (const l of langs) {
    if (l.startsWith('ja')) return 'ja';
    if (l.startsWith('ko')) return 'ko';
    if (l.startsWith('zh')) return 'zh';
    if (l.startsWith('en')) return 'en';
  }
  return 'zh';
}

/** 切换语言：加载词典 → 换 UI 文案 → 广播事件（页面据此重渲染） */
export async function setLocale(l: Locale, opts: { persist?: boolean } = {}): Promise<void> {
  if (l === locale && Object.keys(dict).length > 0) {
    document.documentElement.setAttribute('lang', l === 'zh' ? 'zh-CN' : l);
    if (!zhTitle) zhTitle = document.title;
    document.title = l === 'zh' ? zhTitle : (dict[zhTitle] ?? zhTitle);
    return;
  }
  await loadDict(l);
  locale = l;
  if (opts.persist !== false) localStorage.setItem(LS_KEY, l);
  document.documentElement.setAttribute('lang', l === 'zh' ? 'zh-CN' : l);
  applyTitle(l);
  localizeDom(document.body);
  window.dispatchEvent(new CustomEvent('tcg:locale', { detail: l }));
}

/** 页面标题跟着语言走（<title> 在 index.html 里写死） */
function applyTitle(l: Locale): void {
  if (typeof document === 'undefined') return;
  if (!zhTitle) zhTitle = document.title;
  document.title = l === 'zh' ? zhTitle : (lookup(zhTitle) ?? zhTitle);
}

/** 启动时调用：按 URL / 本地 / 浏览器语言，静默装好词典 */
export async function initLocale(): Promise<Locale> {
  const l = detectLocale();
  await loadDict(l);
  locale = l;
  localStorage.setItem(LS_KEY, l);
  document.documentElement.setAttribute('lang', l === 'zh' ? 'zh-CN' : l);
  applyTitle(l);
  return l;
}

/** 兜底：任何新插入的 DOM（toast / 弹层 / innerHTML）自动翻译 */
export function watchDom(): void {
  if (typeof MutationObserver === 'undefined') return;
  let queued = false;
  const run = () => {
    queued = false;
    if (locale === 'zh' || booting) return;
    localizeDom(document.body);
  };
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    (window.requestIdleCallback ?? ((f: any) => setTimeout(f, 0)))(run);
  }).observe(document.body, { childList: true, subtree: true, characterData: true });
}
