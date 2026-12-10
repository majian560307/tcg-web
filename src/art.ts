/**
 * art.ts —— 程序化霓虹卡面（零图片素材）：
 * 按卡牌类型生成几何线框 SVG，稀有度决定主色，cardId 哈希做种子 → 每张卡图案独特且稳定。
 * 用于手牌、收藏格、开包揭示；随从场上小头像也用同套图形。
 */
import type { CardDef, Rarity } from './types';

export const RARITY_HEX: Record<Rarity, string> = {
  Common: '#9fb2c8', Uncommon: '#41e08d', Rare: '#3fa9ff', Epic: '#a15bff', Legendary: '#ffb02e',
  Mythic: '#ff4fd8',
};

/** 稳定字符串哈希 → 0..1 伪随机序列 */
function seeded(id: string) {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) { h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return () => {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    return ((h >>> 0) % 10000) / 10000;
  };
}

function poly(cx: number, cy: number, r: number, n: number, rot = 0): string {
  const pts: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    pts.push(`${(cx + Math.cos(a) * r).toFixed(1)},${(cy + Math.sin(a) * r).toFixed(1)}`);
  }
  return pts.join(' ');
}

/** 手机档卡面变体（384w，scripts/make-thumbs.py 生成）：只有海报类才降档 */
function posterSrc(poster: string, size: number): string {
  if (size > 260) return poster;             // 大图（开包揭示 320、详情）用原图
  return poster
    .replace('/cards/', '/cards/m/')
    .replace('/cinema-posters/', '/cinema-posters/m/')
    .replace(/\.(png|jpe?g|webp)$/i, '.webp');
}

/** 电影院隐藏卡 = 原片海报直嵌；普通卡走程序化线框 */
export function cardArtHTML(c: Pick<CardDef, 'id' | 'type' | 'rarity' | 'keywords' | 'poster'>, size = 100): string {
  if (!c.poster) return cardArtSVG(c, size);
  const big = size > 260 ? ' eager' : ' lazy';
  return `<img class="art-poster" src="${posterSrc(c.poster, size)}" alt="" loading="${big.trim()}" decoding="async" style="width:100%;height:100%;object-fit:cover;display:block" />`;
}

/**
 * 生成卡面 SVG 字符串（viewBox 0 0 100 100）。
 * Monster=六边形机甲核心 / Spell=法阵星芒 / Trap=警戒菱网 / Hero=王冠徽记 / Environment=地脉环
 */
export function cardArtSVG(c: Pick<CardDef, 'id' | 'type' | 'rarity' | 'keywords'>, size = 100): string {
  const rnd = seeded(c.id);
  const col = RARITY_HEX[c.rarity] ?? '#d4a843';
  const col2 = c.rarity === 'Mythic' ? '#7cf0ff' : c.rarity === 'Legendary' ? '#ff2d95' : '#d4a843';
  const glow = `filter="url(#g)"`;
  const defs = `<defs><filter id="g" x="-60%" y="-60%" width="220%" height="220%">
      <feGaussianBlur stdDeviation="1.6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${col}" stop-opacity=".9"/><stop offset="1" stop-color="${col2}" stop-opacity=".55"/>
    </linearGradient></defs>`;
  const parts: string[] = [];
  // 底纹：细网格
  parts.push(`<g stroke="${col}" stroke-opacity=".08" stroke-width=".5">` +
    [20, 40, 60, 80].map(v => `<line x1="${v}" y1="0" x2="${v}" y2="100"/><line x1="0" y1="${v}" x2="100" y2="${v}"/>`).join('') + `</g>`);

  const rot = rnd() * Math.PI;
  if (c.type === 'Monster') {
    const n = c.keywords.includes('Taunt') ? 6 : (c.keywords.includes('Charge') ? 3 : 5 + Math.floor(rnd() * 3));
    parts.push(`<polygon points="${poly(50, 50, 34, n, rot)}" fill="none" stroke="url(#lg)" stroke-width="2" ${glow}/>`);
    parts.push(`<polygon points="${poly(50, 50, 22, n, rot + Math.PI / n)}" fill="${col}" fill-opacity=".07" stroke="${col}" stroke-opacity=".55" stroke-width="1"/>`);
    // 核心
    parts.push(`<circle cx="50" cy="50" r="${7 + rnd() * 4}" fill="${col}" fill-opacity=".85" ${glow}/>`);
    // 能量触须
    const spokes = 3 + Math.floor(rnd() * 4);
    for (let i = 0; i < spokes; i++) {
      const a = rot + (i / spokes) * Math.PI * 2 + rnd() * .4;
      const r1 = 14 + rnd() * 6, r2 = 30 + rnd() * 12;
      parts.push(`<line x1="${50 + Math.cos(a) * r1}" y1="${50 + Math.sin(a) * r1}" x2="${50 + Math.cos(a) * r2}" y2="${50 + Math.sin(a) * r2}" stroke="${col2}" stroke-width="1.2" stroke-opacity=".8" ${glow}/>`);
    }
    if (c.keywords.includes('Shield')) parts.push(`<circle cx="50" cy="50" r="40" fill="none" stroke="#ffd76a" stroke-width="1.4" stroke-dasharray="6 4" stroke-opacity=".8" ${glow}/>`);
    if (c.keywords.includes('Stealth')) parts.push(`<polygon points="${poly(50, 50, 34, n, rot)}" fill="none" stroke="${col}" stroke-width="1" stroke-dasharray="3 5" stroke-opacity=".6"/>`);
  } else if (c.type === 'Spell') {
    // 法阵：双环 + 星芒
    parts.push(`<circle cx="50" cy="50" r="34" fill="none" stroke="url(#lg)" stroke-width="1.6" ${glow}/>`);
    parts.push(`<circle cx="50" cy="50" r="27" fill="none" stroke="${col}" stroke-opacity=".5" stroke-width="1" stroke-dasharray="${2 + rnd() * 4} ${3 + rnd() * 3}"/>`);
    const points = 4 + Math.floor(rnd() * 4);
    parts.push(`<polygon points="${poly(50, 50, 24, points, rot)}" fill="${col}" fill-opacity=".08" stroke="${col2}" stroke-width="1.4" ${glow}/>`);
    parts.push(`<polygon points="${poly(50, 50, 24, points, rot + Math.PI / points)}" fill="none" stroke="${col}" stroke-opacity=".6" stroke-width="1"/>`);
    parts.push(`<circle cx="50" cy="50" r="5" fill="${col2}" ${glow}/>`);
    for (let i = 0; i < points; i++) {
      const a = rot + (i / points) * Math.PI * 2;
      parts.push(`<circle cx="${50 + Math.cos(a) * 34}" cy="${50 + Math.sin(a) * 34}" r="2" fill="${col}" ${glow}/>`);
    }
  } else if (c.type === 'Trap') {
    // 警戒菱网
    parts.push(`<polygon points="${poly(50, 50, 34, 4, Math.PI / 4)}" fill="${col}" fill-opacity=".06" stroke="url(#lg)" stroke-width="2" ${glow}/>`);
    parts.push(`<polygon points="${poly(50, 50, 22, 4, Math.PI / 4)}" fill="none" stroke="${col2}" stroke-width="1.2" stroke-opacity=".8"/>`);
    parts.push(`<line x1="50" y1="16" x2="50" y2="84" stroke="${col}" stroke-opacity=".4" stroke-width="1"/>`);
    parts.push(`<line x1="16" y1="50" x2="84" y2="50" stroke="${col}" stroke-opacity=".4" stroke-width="1"/>`);
    // 感叹号核心
    parts.push(`<rect x="47.4" y="34" width="5.2" height="20" rx="2" fill="${col2}" ${glow}/>`);
    parts.push(`<circle cx="50" cy="62" r="3.2" fill="${col2}" ${glow}/>`);
    const ticks = 4 + Math.floor(rnd() * 4);
    for (let i = 0; i < ticks; i++) {
      const a = (i / ticks) * Math.PI * 2 + rnd() * .3;
      parts.push(`<line x1="${50 + Math.cos(a) * 36}" y1="${50 + Math.sin(a) * 36}" x2="${50 + Math.cos(a) * 42}" y2="${50 + Math.sin(a) * 42}" stroke="${col}" stroke-width="1.4" stroke-opacity=".7"/>`);
    }
  } else {
    // Hero / Environment / 其他：徽记环
    parts.push(`<circle cx="50" cy="50" r="32" fill="none" stroke="url(#lg)" stroke-width="2" ${glow}/>`);
    parts.push(`<polygon points="${poly(50, 50, 20, 6, rot)}" fill="${col}" fill-opacity=".1" stroke="${col}" stroke-width="1.2" ${glow}/>`);
    parts.push(`<circle cx="50" cy="50" r="6" fill="${col2}" ${glow}/>`);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      parts.push(`<circle cx="${50 + Math.cos(a) * 32}" cy="${50 + Math.sin(a) * 32}" r="1.6" fill="${col}" fill-opacity=".8"/>`);
    }
  }
  // 传说卡：外圈双弧
  if (c.rarity === 'Legendary' || c.rarity === 'Mythic') {
    parts.push(`<path d="M 50 6 A 44 44 0 0 1 94 50" fill="none" stroke="#ffb02e" stroke-width="2" stroke-opacity=".9" ${glow}/>`);
    parts.push(`<path d="M 50 94 A 44 44 0 0 1 6 50" fill="none" stroke="#ff2d95" stroke-width="2" stroke-opacity=".9" ${glow}/>`);
  }
  return `<svg viewBox="0 0 100 100" width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg" style="display:block">${defs}${parts.join('')}</svg>`;
}

/** 随从场上小头像（简化版，省 DOM） */
export function minionArtSVG(cardId: string, rarity: Rarity, keywords: string[]): string {
  const c = { id: cardId, type: 'Monster' as const, rarity, keywords: keywords as any };
  return cardArtSVG(c, 44);
}