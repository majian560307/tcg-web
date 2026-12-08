/**
 * meta.ts —— 玩家养成层（元系统）纯逻辑 + 本地持久化
 *
 * 三件事对应你提的两个问题：
 *  - 「玩家如何拥有个性化卡池」 → Collection(收藏: cardId→份数) + Decklist(构筑) + localStorage 存档
 *  - 「玩家如何获得个性化的卡」 → 花钱抽卡(openPack) / 粉尘合成(craft) / 首次进入新手礼盒 / 平行宇宙电影院联动
 *
 * 本文件不碰 DOM，全部纯函数 + 一个 localStorage 读写边界，方便单测。
 */
import type { CardDef, Rarity } from './types';
import { ALL_CARDS, CARD_BY_ID, makeRng } from './engine';

// ── 可收集卡池（排除 token 与 Special 环境卡，对齐 buildDeck 的可收集口径）──
export const COLLECTIBLE: CardDef[] = ALL_CARDS.filter(
  (c) => !c.isToken && !c.folder.includes('/Special'),
);

// ── 经济常量（数值参照炉石，可按手感调）────────────────────────────
export const PACK_COST = 100; // 一包含金币
export const PACK_SIZE = 5; // 一包几张
export const WIN_GOLD = 60; // 对战胜利奖励
export const DECK_SIZE = 20; // 一副牌库张数（沿用引擎）
export const MAX_COPIES = 2; // 同名上限（引擎 buildDeck 口径，全稀有度统一 2）

/** 合成一张需要的粉尘 / 分解一张回收的粉尘 */
export const CRAFT_COST: Record<Rarity, number> = {
  Common: 40, Uncommon: 100, Rare: 350, Epic: 750, Legendary: 1600,
};
export const DISCARD_GAIN: Record<Rarity, number> = {
  Common: 10, Uncommon: 20, Rare: 55, Epic: 110, Legendary: 225,
};

/** 抽卡稀有度权重（一包首张必带「稀有及以上」保底，其余按此权重）*/
const RARITY_WEIGHT: Record<Rarity, number> = {
  Common: 60, Uncommon: 30, Rare: 7, Epic: 2.5, Legendary: 0.5,
};
const RARITIES: Rarity[] = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'];

export type Collection = Record<string, number>; // cardId → 拥有份数

export interface SaveData {
  version: number;
  gold: number;
  dust: number;
  collection: Collection;
  deck: string[]; // 当前构筑（cardId 列表，可含重复，长度≤DECK_SIZE）
  wins: number;
  losses: number;
  cinemaRedeemed: string[]; // 已领过的电影院兑换码，防重复领取
  onboarded: boolean; // 是否已发过新手礼盒
  welcomeCards: string[]; // 新手礼盒里的「个性散卡」，用于开场展示
  welcomeShown: boolean; // 开场礼盒弹层是否已展示过（只弹一次）
}

const SAVE_KEY = 'tcg-web-save-v1';
const SAVE_VERSION = 1;

export function emptySave(): SaveData {
  return {
    version: SAVE_VERSION,
    gold: 0,
    dust: 0,
    collection: {},
    deck: [],
    wins: 0,
    losses: 0,
    cinemaRedeemed: [],
    onboarded: false,
    welcomeCards: [],
    welcomeShown: false,
  };
}

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return emptySave();
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return { ...emptySave(), ...parsed };
  } catch {
    return emptySave();
  }
}

export function saveSave(s: SaveData): SaveData {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch { /* 无痕模式忽略 */ }
  return s;
}

export function resetSave(): SaveData { const s = emptySave(); saveSave(s); return s; }

// ── 新手礼盒：固定新手组（保证 20 张可组）+ 若干个性化散卡 ──────────
/** 从 starter 池挑一张最优曲线，凑一套能立刻开局的新手组（确定性，不随机）*/
function starterDeckIds(): string[] {
  const starters = COLLECTIBLE.filter((c) => c.isStarter)
    .sort((a, b) => a.cost - b.cost || a.id.localeCompare(b.id));
  const deck: string[] = [];
  const add = (c: CardDef, cap = 2) => {
    if (deck.filter((id) => id === c.id).length < cap && deck.length < DECK_SIZE) deck.push(c.id);
  };
  for (const c of starters) add(c);
  // starter 不足 20 时，用低费可收集卡补满
  for (const c of COLLECTIBLE) { add(c, 2); }
  return deck.slice(0, DECK_SIZE);
}

/**
 * 首次进入发放新手礼盒：一套 20 张新手组（进收藏）+ N 张随机「非普通及以上」个性散卡 + 启动金币粉尘。
 * 幂等：onboarded=true 时不再重复发。rng 可注入以便测试确定性。
 */
export function grantNewbieGift(s: SaveData, rng: () => number = Math.random): SaveData {
  if (s.onboarded) return s;
  const next: SaveData = { ...s, collection: { ...s.collection } };
  for (const id of starterDeckIds()) next.collection[id] = (next.collection[id] ?? 0) + 1;
  // 个性化散卡：抽 5 张「Uncommon~Rare」——新手立刻有超出新手组的个性空间
  const bonus = COLLECTIBLE.filter((c) => c.rarity === 'Uncommon' || c.rarity === 'Rare');
  const picks = new Set<string>();
  while (picks.size < 5) picks.add(bonus[Math.floor(rng() * bonus.length)].id);
  for (const id of picks) next.collection[id] = (next.collection[id] ?? 0) + 1;
  next.welcomeCards = [...picks];
  next.deck = starterDeckIds();
  next.gold = PACK_COST * 2 + WIN_GOLD; // 够开 2 包 + 一点余量
  next.dust = 300; // 够合成一张稀有体验合成机制
  next.onboarded = true;
  return next;
}

// ── 抽卡 ───────────────────────────────────────────────────────
function pickRarity(rng: () => number, minRare: boolean): Rarity {
  const table: Rarity[] = minRare ? ['Rare', 'Epic', 'Legendary'] : RARITIES;
  const total = table.reduce((sum, r) => sum + RARITY_WEIGHT[r], 0);
  let roll = rng() * total;
  for (const r of table) { roll -= RARITY_WEIGHT[r]; if (roll <= 0) return r; }
  return table[table.length - 1];
}

export interface OpenResult {
  cards: { id: string; name: string; rarity: Rarity; duplicate: boolean; dustRefund: number }[];
  goldSpent: number; dustGained: number; save: SaveData;
}

/**
 * 开一包：扣金币、出 PACK_SIZE 张卡（首张稀有保底）。
 * 重复卡自动转粉尘（炉石式，不做金卡）。rng 可注入。金币不足返回 ok 语义由调用方判（见 canOpen）。
 */
export function openPack(s: SaveData, rng: () => number = Math.random): OpenResult {
  const next: SaveData = { ...s, collection: { ...s.collection } };
  next.gold -= PACK_COST;
  const cards: OpenResult['cards'] = [];
  let dustGained = 0;
  for (let i = 0; i < PACK_SIZE; i++) {
    const minRare = i === 0; // 首张保底稀有及以上
    const rarity = pickRarity(rng, minRare);
    let bucket = COLLECTIBLE.filter((c) => c.rarity === rarity);
    if (!bucket.length) bucket = COLLECTIBLE.filter((c) => c.rarity === 'Common');
    const card = bucket[Math.floor(rng() * bucket.length)];
    const dup = (next.collection[card.id] ?? 0) >= MAX_COPIES; // 满份数视为重复→转粉尘
    if (dup) { const gain = DISCARD_GAIN[card.rarity]; next.dust += gain; dustGained += gain; }
    else next.collection[card.id] = (next.collection[card.id] ?? 0) + 1;
    cards.push({ id: card.id, name: card.name, rarity: card.rarity, duplicate: dup, dustRefund: dup ? DISCARD_GAIN[card.rarity] : 0 });
  }
  return { cards, goldSpent: PACK_COST, dustGained, save: next };
}

export const canOpenPack = (s: SaveData) => s.gold >= PACK_COST;

// ── 粉尘合成 / 分解 ────────────────────────────────────────────
/** 合成指定一张卡（扣粉尘，收藏 +1）。返回是否成功。 */
export function craft(s: SaveData, cardId: string): { ok: boolean; save: SaveData; msg: string } {
  const card = CARD_BY_ID.get(cardId);
  if (!card) return { ok: false, save: s, msg: '未知卡牌' };
  if ((s.collection[cardId] ?? 0) >= MAX_COPIES)
    return { ok: false, save: s, msg: `已持有 ${MAX_COPIES} 份，先分解一张` };
  const cost = CRAFT_COST[card.rarity];
  if (s.dust < cost) return { ok: false, save: s, msg: `粉尘不足（需 ${cost}，有 ${s.dust}）` };
  const next: SaveData = { ...s, collection: { ...s.collection, [cardId]: (s.collection[cardId] ?? 0) + 1 }, dust: s.dust - cost };
  return { ok: true, save: next, msg: `合成「${card.name}」` };
}

/** 分解一张卡（回收粉尘，收藏 -1）。至少留 0 份；牌库里正用着的份数不强制，交由构筑校验兜底。 */
export function disenchant(s: SaveData, cardId: string): { ok: boolean; save: SaveData; msg: string } {
  const have = s.collection[cardId] ?? 0;
  if (have <= 0) return { ok: false, save: s, msg: '没有可分解的该卡' };
  const card = CARD_BY_ID.get(cardId)!;
  const gain = DISCARD_GAIN[card.rarity];
  const next: SaveData = { ...s, collection: { ...s.collection, [cardId]: have - 1 }, dust: s.dust + gain };
  return { ok: true, save: next, msg: `分解「${card.name}」 +${gain} 粉尘` };
}

// ── 构筑（玩家如何「拥有」一副牌库）──────────────────────────────
export interface DeckCheck { ok: boolean; errors: string[] }

/** 校验一副构筑是否合法：张数=DECK_SIZE、不超收藏、同名≤上限、全为可收集卡。 */
export function checkDeck(deck: string[], collection: Collection): DeckCheck {
  const errors: string[] = [];
  if (deck.length !== DECK_SIZE) errors.push(`牌库 ${deck.length} 张，需正好 ${DECK_SIZE} 张`);
  const counts: Collection = {};
  for (const id of deck) {
    counts[id] = (counts[id] ?? 0) + 1;
    if (!CARD_BY_ID.has(id)) errors.push(`未知卡牌 ${id}`);
  }
  for (const [id, n] of Object.entries(counts)) {
    if (n > MAX_COPIES) errors.push(`「${CARD_BY_ID.get(id)?.name ?? id}」超 ${MAX_COPIES} 份`);
    if (n > (collection[id] ?? 0)) errors.push(`「${CARD_BY_ID.get(id)?.name ?? id}」收藏只有 ${collection[id] ?? 0} 份，构筑用了 ${n} 份`);
  }
  return { ok: errors.length === 0, errors };
}

/** 从收藏生成一副「可直接开打」的默认牌库（不足自动补，全用收藏内的卡）。 */
export function resolveDeckCards(deck: string[]): CardDef[] {
  return deck.map((id) => CARD_BY_ID.get(id)!).filter(Boolean);
}

// ── 平行宇宙电影院联动（外部获得个性化卡的接口）────────────────────
/**
 * 用兑换码从「平行宇宙电影院」联动领一组卡（幂等，同码只领一次）。
 * 码表是「运营配置」——真实联动应由电影院后端签发一次性码，这里先内置一批可演示。
 * 具体某码给哪些卡由 CINEMA_GRANTS 决定；换成动态码表时只改这里。
 */
export const CINEMA_GRANTS: Record<string, string[]> = {
  // 示例：观影赠礼码 → 一批主题卡（此处先给一组「环境+史诗」有噱头的组合）
  'CINEMA-DEBUT': ['Solarius_the_Radiant', 'Inferno_Drake', 'Holy_Ground', 'Meteor_Fall'],
  'CINEMA-SR1': ['Arctic', 'Blizzard', 'Frost_Warden', 'Frostbite_Owl'],
};

export interface CinemaResult { ok: boolean; save: SaveData; msg: string; cards: { id: string; name: string; rarity: Rarity }[] }

export function redeemCinemaCode(s: SaveData, code: string): CinemaResult {
  const key = code.trim().toUpperCase();
  const ids = CINEMA_GRANTS[key];
  if (!ids) return { ok: false, save: s, msg: '兑换码无效', cards: [] };
  if (s.cinemaRedeemed.includes(key)) return { ok: false, save: s, msg: '该兑换码已领取过', cards: [] };
  const next: SaveData = { ...s, collection: { ...s.collection }, cinemaRedeemed: [...s.cinemaRedeemed, key] };
  const cards: CinemaResult['cards'] = [];
  for (const id of ids) {
    const c = CARD_BY_ID.get(id); if (!c) continue;
    next.collection[id] = (next.collection[id] ?? 0) + 1;
    cards.push({ id, name: c.name, rarity: c.rarity });
  }
  return { ok: true, save: next, msg: `联动领取 ${cards.length} 张卡`, cards };
}

// ── 对战结算：胜场奖励金币 ───────────────────────────────────────
export function recordMatch(s: SaveData, won: boolean): SaveData {
  return { ...s, wins: s.wins + (won ? 1 : 0), losses: s.losses + (won ? 0 : 1), gold: s.gold + (won ? WIN_GOLD : 0) };
}

// ── AI 对手预设牌库（分难度/主题：让对手用「他自己的」构筑，而非抄你的）──
export interface OpponentDef { name: string; desc: string; deck: string[] }

/** 按主题关键词从卡池挑一张（找不到则按稀有度回退），用于手工拼主题预设 */
function pickByName(...nameParts: string[]): string | null {
  const hit = COLLECTIBLE.find((c) => nameParts.some((p) => c.name.includes(p)));
  return hit?.id ?? null;
}
const RARE_UP = COLLECTIBLE.filter((c) => c.rarity === 'Rare' || c.rarity === 'Epic' || c.rarity === 'Legendary');
const COMMON_LOW = COLLECTIBLE.filter((c) => (c.rarity === 'Common') && c.cost <= 3);

/** 从一组「优先卡 id」拼到 20 张，不足用指定池补足（每张 ≤2）*/
function makePresetDeck(preferred: string[], filler: () => string): string[] {
  const deck: string[] = [];
  const add = (id: string) => { if (deck.filter((x) => x === id).length < MAX_COPIES && deck.length < DECK_SIZE) deck.push(id); };
  for (const id of preferred) add(id);
  while (deck.length < DECK_SIZE) add(filler());
  return deck.slice(0, DECK_SIZE);
}

/** 三副 AI 预设：新手(低费杂牌)、嘲讽墙(防守)、快攻(低费冲锋)。难度即卡质量。 */
export const OPPONENTS: OpponentDef[] = [
  {
    name: '流浪训练师', desc: '用一套基础牌练手的新手', deck: starterDeckIds(),
  },
  {
    name: '铁壁守望者', desc: '堆嘲讽与圣盾的防守流', deck: makePresetDeck(
      [
        pickByName('石', '守卫', 'Sentinel', 'Bulwark', 'Guardian', 'Tortoise') ?? '',
        pickByName('Shield', '盾', '护') ?? '',
      ].filter(Boolean),
      () => COLLECTIBLE.filter((c) => c.keywords.includes('Taunt') || c.keywords.includes('Shield'))[Math.floor(Math.random() * 13)]?.id ?? COMMON_LOW[0].id,
    ),
  },
  {
    name: '熔岩快攻手', desc: '低费冲锋抢脸的节奏', deck: makePresetDeck(
      [pickByName('Wolf', '狼', 'Imp', '小恶魔', 'Hound', '犬') ?? ''].filter(Boolean),
      () => COMMON_LOW[Math.floor(Math.random() * COMMON_LOW.length)].id,
    ),
  },
];

/** 按局数轮换挑选一个对手（确定性，便于测试）*/
export function pickOpponent(save: SaveData): OpponentDef {
  const n = save.wins + save.losses;
  return OPPONENTS[n % OPPONENTS.length];
}

// 供测试/调试：可注入 rng 的洗牌抽卡组封装
export function deckFromIds(ids: string[]): CardDef[] { return ids.map((id) => CARD_BY_ID.get(id)!); }
export { makeRng };
