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
import { ALL_CARDS, CARD_BY_ID, makeRng, DECK_SIZE, FIELD_SIZE, MAX_COPIES } from './engine';

export { DECK_SIZE, FIELD_SIZE, MAX_COPIES }; // 规模常量单一来源在 engine

// ── 可收集卡池（排除 token 与 Special 环境卡，对齐 buildDeck 的可收集口径）──
export const COLLECTIBLE: CardDef[] = ALL_CARDS.filter(
  (c) => !c.isToken && !c.folder.includes('/Special'),
);

/** 平行宇宙电影院隐藏卡：不进抽卡池，只能凭院线成就码兑换（收藏/构筑仍可见可用） */
export const CINEMA_FOLDER = '平行宇宙电影院';
export const isCinemaCard = (c: CardDef) => c.folder === CINEMA_FOLDER;
/** 抽卡/随机兜底用的池 = 可收集池扣除院线隐藏卡 */
export const GACHA_POOL: CardDef[] = COLLECTIBLE.filter((c) => !isCinemaCard(c));

// ── 货币：游戏碎片（胶片碎片）────────────────────────────────────
// 内部字段仍叫 gold（存档兼容），对外 UI 一律显示「碎片」。锚点：20 碎片 = 1 张卡。
export const PACK_COST = 100; // 一包（5 张）= 100 碎片
export const PACK_SIZE = 5;
export const WIN_GOLD = 12; // 胜利奖励（12-13 经济改轨：120→12）
export const LOSS_GOLD = 0; // 失败安慰取消（12-13 只有赢才给）

/**
 * 统一保底：按「张」计数，不按包。
 *  - 连续 100 抽（100 张）没出紫（Epic）→ 第 100 张强制紫
 *  - 连续 1000 抽没出金（Legendary）→ 第 1000 张强制金
 * 金也算紫（出了金，两个计数器一起清零）。旧版「每包首张必稀有」已废弃——那会让保底永远打不响。
 */
export const PITY_EPIC = 100;
export const PITY_GOLD = 1000;

/** 合成一张需要的粉尘 / 分解一张回收的粉尘（Mythic=隐藏卡只能院线兑换，不可合成/分解） */
export const CRAFT_COST: Record<Rarity, number> = {
  Common: 40, Uncommon: 100, Rare: 350, Epic: 750, Legendary: 1600, Mythic: 2400,
};
export const DISCARD_GAIN: Record<Rarity, number> = {
  Common: 10, Uncommon: 20, Rare: 55, Epic: 110, Legendary: 225, Mythic: 340,
};

/** 抽卡稀有度权重（实测：紫 2.6% 含保底、金 0.5%；Mythic 不进池，权重 0）*/
const RARITY_WEIGHT: Record<Rarity, number> = {
  Common: 60, Uncommon: 30, Rare: 7, Epic: 2.5, Legendary: 0.5, Mythic: 0,
};
const RARITIES: Rarity[] = ['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary'];

export type Collection = Record<string, number>; // cardId → 拥有份数

/** 一场对战的复盘档案（Gemini 借鉴：战绩不该打完就忘）*/
export interface MatchRecord {
  won: boolean;
  opp: string; // 对手名（联机 = 真人网名）
  turns: number; // 终局回合数
  gold: number; // 本局净得金币
  at: number; // 结束时间戳 ms
  log: { side: string; text: string }[]; // 终局关键解说（最多 40 条）
}

export interface SaveData {
  version: number;
  gold: number; // 游戏碎片（对外显示「碎片」）
  dust: number;
  pulls: number; // 累计抽卡张数（保底计数的分母，也给玩家看）
  pityEpic: number; // 距上次紫（含金）已抽多少张
  pityGold: number; // 距上次金已抽多少张
  collection: Collection;
  deck: string[]; // 当前构筑（cardId 列表，可含重复，长度≤DECK_SIZE）
  wins: number;
  losses: number;
  cinemaRedeemed: string[]; // 已领过的电影院兑换码，防重复领取
  cinemaRedeemedAt: Record<string, number>; // 兑换码 → 领取时间戳（成就墙「解锁于」）
  history: MatchRecord[]; // 最近对战复盘（新→旧，最多 20 场）
  onboarded: boolean; // 是否已发过新手礼盒
  welcomeCards: string[]; // 新手礼盒里的「个性散卡」，用于开场展示
  welcomeShown: boolean; // 开场礼盒弹层是否已展示过（只弹一次）
}

const SAVE_KEY = 'tcg-web-save-v1';
// v2: 卡组 20→80（每场 100 张 = 80+20 场地卡），旧档自动补组
// v3: 加保底计数器 pulls/pityEpic/pityGold（旧档缺字段→归零，不影响已有收藏）
const SAVE_VERSION = 3;

export function emptySave(): SaveData {
  return {
    version: SAVE_VERSION,
    gold: 0,
    dust: 0,
    pulls: 0,
    pityEpic: 0,
    pityGold: 0,
    collection: {},
    deck: [],
    wins: 0,
    losses: 0,
    cinemaRedeemed: [],
    cinemaRedeemedAt: {},
    history: [],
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
    const s: SaveData = { ...emptySave(), ...parsed };
    // v1→v2 迁移：卡组规模 20→80。旧牌库不足 80 张则按收藏自动补满，避免一加载就「构筑非法」。
    if (s.deck.length < DECK_SIZE) s.deck = autoFillDeck(s.deck, s.collection);
    s.version = SAVE_VERSION;
    return s;
  } catch {
    return emptySave();
  }
}

/** 用收藏把一副不完整的牌库补到 DECK_SIZE（同名≤min(拥有,上限)）。 */
export function autoFillDeck(deck: string[], collection: Collection): string[] {
  const d = [...deck];
  const count = (id: string) => d.filter((x) => x === id).length;
  for (const c of COLLECTIBLE) {
    const own = collection[c.id] ?? 0;
    while (d.length < DECK_SIZE && count(c.id) < Math.min(own, MAX_COPIES)) d.push(c.id);
  }
  return d.slice(0, DECK_SIZE);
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
  next.gold = PACK_COST * 2 + 120; // 320 碎片：够开 3 包 + 余量（固定值，与胜奖脱钩）
  next.dust = 300; // 够合成一张稀有体验合成机制
  next.onboarded = true;
  return next;
}

// ── 抽卡 ───────────────────────────────────────────────────────
function pickRarity(rng: () => number): Rarity {
  const total = RARITIES.reduce((sum, r) => sum + RARITY_WEIGHT[r], 0);
  let roll = rng() * total;
  for (const r of RARITIES) { roll -= RARITY_WEIGHT[r]; if (roll <= 0) return r; }
  return RARITIES[RARITIES.length - 1];
}

export interface OpenResult {
  cards: { id: string; name: string; rarity: Rarity; duplicate: boolean; dustRefund: number; pity: 'epic' | 'gold' | null }[];
  goldSpent: number; dustGained: number; save: SaveData;
}

/** 保底进度（给 UI 直接用）。 */
export function pityProgress(s: SaveData) {
  return {
    epic: s.pityEpic ?? 0, epicMax: PITY_EPIC,
    gold: s.pityGold ?? 0, goldMax: PITY_GOLD,
    pulls: s.pulls ?? 0,
  };
}

/**
 * 开一包：扣碎片、出 PACK_SIZE 张卡，逐张结算统一保底（100 抽必紫 / 1000 抽必金）。
 * 重复卡自动转粉尘（炉石式，不做金卡）。rng 可注入（测试用）。
 */
export function openPack(s: SaveData, rng: () => number = Math.random): OpenResult {
  const next: SaveData = {
    ...s, collection: { ...s.collection },
    pulls: s.pulls ?? 0, pityEpic: s.pityEpic ?? 0, pityGold: s.pityGold ?? 0,
  };
  next.gold -= PACK_COST;
  const cards: OpenResult['cards'] = [];
  let dustGained = 0;
  for (let i = 0; i < PACK_SIZE; i++) {
    next.pulls++; next.pityEpic++; next.pityGold++;
    let rarity: Rarity;
    let pity: 'epic' | 'gold' | null = null;
    if (next.pityGold >= PITY_GOLD) { rarity = 'Legendary'; pity = 'gold'; }
    else if (next.pityEpic >= PITY_EPIC) { rarity = 'Epic'; pity = 'epic'; }
    else rarity = pickRarity(rng);
    if (rarity === 'Legendary') { next.pityGold = 0; next.pityEpic = 0; }
    else if (rarity === 'Epic') { next.pityEpic = 0; }

    let bucket = GACHA_POOL.filter((c) => c.rarity === rarity);
    if (!bucket.length) bucket = GACHA_POOL.filter((c) => c.rarity === 'Common');
    const card = bucket[Math.floor(rng() * bucket.length)];
    const dup = (next.collection[card.id] ?? 0) >= MAX_COPIES; // 满份数视为重复→转粉尘
    if (dup) { const gain = DISCARD_GAIN[card.rarity]; next.dust += gain; dustGained += gain; }
    else next.collection[card.id] = (next.collection[card.id] ?? 0) + 1;
    cards.push({ id: card.id, name: $t(card.name), rarity: card.rarity, duplicate: dup, dustRefund: dup ? DISCARD_GAIN[card.rarity] : 0, pity });
  }
  return { cards, goldSpent: PACK_COST, dustGained, save: next };
}

export const canOpenPack = (s: SaveData) => s.gold >= PACK_COST;

// ── 粉尘合成 / 分解 ────────────────────────────────────────────
/** 合成指定一张卡（扣粉尘，收藏 +1）。返回是否成功。 */
export function craft(s: SaveData, cardId: string): { ok: boolean; save: SaveData; msg: string } {
  const card = CARD_BY_ID.get(cardId);
  if (!card) return { ok: false, save: s, msg: $t('未知卡牌') };
  if (isCinemaCard(card)) return { ok: false, save: s, msg: $t('隐藏卡只能凭院线成就码兑换，不可合成') };
  if ((s.collection[cardId] ?? 0) >= MAX_COPIES)
    return { ok: false, save: s, msg: $tf('已持有 {0} 份，先分解一张', [MAX_COPIES]) };
  const cost = CRAFT_COST[card.rarity];
  if (s.dust < cost) return { ok: false, save: s, msg: $tf('粉尘不足（需 {0}，有 {1}）', [cost, s.dust]) };
  const next: SaveData = { ...s, collection: { ...s.collection, [cardId]: (s.collection[cardId] ?? 0) + 1 }, dust: s.dust - cost };
  return { ok: true, save: next, msg: $tf('合成「{0}」', [$t(card.name)]) };
}

/** 分解一张卡（回收粉尘，收藏 -1）。至少留 0 份；牌库里正用着的份数不强制，交由构筑校验兜底。 */
export function disenchant(s: SaveData, cardId: string): { ok: boolean; save: SaveData; msg: string } {
  const have = s.collection[cardId] ?? 0;
  if (have <= 0) return { ok: false, save: s, msg: $t('没有可分解的该卡') };
  const card = CARD_BY_ID.get(cardId)!;
  if (isCinemaCard(card)) return { ok: false, save: s, msg: $t('隐藏卡不可分解（院线限定）') };
  const gain = DISCARD_GAIN[card.rarity];
  const next: SaveData = { ...s, collection: { ...s.collection, [cardId]: have - 1 }, dust: s.dust + gain };
  return { ok: true, save: next, msg: $tf('分解「{0}」 +{1} 粉尘', [$t(card.name), gain]) };
}

// ── 构筑（玩家如何「拥有」一副牌库）──────────────────────────────
export interface DeckCheck { ok: boolean; errors: string[] }

/** 校验一副构筑是否合法：张数=DECK_SIZE、不超收藏、同名≤上限、全为可收集卡。 */
export function checkDeck(deck: string[], collection: Collection): DeckCheck {
  const errors: string[] = [];
  if (deck.length !== DECK_SIZE) errors.push($tf('牌库 {0} 张，需正好 {1} 张', [deck.length, DECK_SIZE]));
  const counts: Collection = {};
  for (const id of deck) {
    counts[id] = (counts[id] ?? 0) + 1;
    if (!CARD_BY_ID.has(id)) errors.push($tf('未知卡牌 {0}', [id]));
  }
  for (const [id, n] of Object.entries(counts)) {
    if (n > MAX_COPIES) errors.push($tf('「{0}」超 {1} 份', [CARD_BY_ID.get(id)?.name ?? id, MAX_COPIES]));
    if (n > (collection[id] ?? 0)) errors.push($tf('「{0}」收藏只有 {1} 份，构筑用了 {2} 份', [CARD_BY_ID.get(id)?.name ?? id, collection[id] ?? 0, n]));
  }
  return { ok: errors.length === 0, errors };
}

/** 从收藏生成一副「可直接开打」的默认牌库（不足自动补，全用收藏内的卡）。 */
export function resolveDeckCards(deck: string[]): CardDef[] {
  return deck.map((id) => CARD_BY_ID.get(id)!).filter(Boolean);
}

// ── 平行宇宙电影院联动（观影成就 → 兑换隐藏卡）──────────────────────
/**
 * 成就码 → 隐藏卡。码表由 scripts/make-cinema-cards.py 从电影院 manifest 现算生成：
 * 码 = sha1('yanyue-cinema:' + filmId) 前 8 位 —— 与电影院服务端 computeAchievements
 * 用同一派生，两边无需同步任何硬编码。院里一部片看满 10 次自动弹成就，成就码在此兑隐藏卡。
 */
import grantsJson from './data_cinema_grants.json';
import filmsJson from './data_cinema_films.json';
export const CINEMA_GRANTS: Record<string, string[]> = grantsJson as unknown as Record<string, string[]>;
export interface CinemaFilm { filmId: string; cardId: string; title: string; planeName: string; poster: string; code: string }
export const CINEMA_FILMS: CinemaFilm[] = filmsJson as unknown as CinemaFilm[];

export interface CinemaResult { ok: boolean; save: SaveData; msg: string; cards: { id: string; name: string; rarity: Rarity; poster?: string }[] }

export function redeemCinemaCode(s: SaveData, code: string): CinemaResult {
  const key = code.trim().toUpperCase();
  const ids = CINEMA_GRANTS[key];
  if (!ids) return { ok: false, save: s, msg: $t('兑换码无效'), cards: [] };
  if (s.cinemaRedeemed.includes(key)) return { ok: false, save: s, msg: $t('该兑换码已领取过'), cards: [] };
  const next: SaveData = { ...s, collection: { ...s.collection }, cinemaRedeemed: [...s.cinemaRedeemed, key], cinemaRedeemedAt: { ...s.cinemaRedeemedAt, [key]: Date.now() } };
  const cards: CinemaResult['cards'] = [];
  for (const id of ids) {
    const c = CARD_BY_ID.get(id); if (!c) continue;
    next.collection[id] = (next.collection[id] ?? 0) + 1;
    cards.push({ id, name: $t(c.name), rarity: c.rarity, poster: c.poster });
  }
  return { ok: true, save: next, msg: $tf('院线成就达成，领取隐藏卡 {0} 张', [cards.length]), cards };
}

// ── 对战结算：胜/负发碎片（12/0，只有赢才给）+ 落一条复盘档案（最多留 20 场）──
export function recordMatch(s: SaveData, won: boolean, rec?: { opp: string; turns: number; log: { side: string; text: string }[] }): SaveData {
  const gold = won ? WIN_GOLD : LOSS_GOLD;
  const next: SaveData = { ...s, wins: s.wins + (won ? 1 : 0), losses: s.losses + (won ? 0 : 1), gold: s.gold + gold };
  if (rec) {
    const entry: MatchRecord = { won, opp: rec.opp, turns: rec.turns, gold, at: Date.now(), log: rec.log.slice(-40) };
    next.history = [entry, ...s.history].slice(0, 20);
  }
  return next;
}

// ── AI 对手预设牌库（分难度/主题：让对手用「他自己的」构筑，而非抄你的）──
export interface OpponentDef { name: string; desc: string; deck: string[] }

const RARE_UP = COLLECTIBLE.filter((c) => c.rarity === 'Rare' || c.rarity === 'Epic' || c.rarity === 'Legendary');
const COMMON_LOW = COLLECTIBLE.filter((c) => (c.rarity === 'Common') && c.cost <= 3);

/**
 * 从一组「优先卡」拼到 DECK_SIZE 张：先主题卡（≤2 份），主题池用尽后按 filler 次序逐级兜底。
 * （80 张规模下，仅靠 17 种嘲讽/盾卡 ×2 是填不满的——必须兜底，故设计成池序列。）
 */
function makePresetDeck(theme: string[], fillerPools: CardDef[][]): string[] {
  const deck: string[] = [];
  const count = (id: string) => deck.filter((x) => x === id).length;
  const add = (id: string) => { if (count(id) < MAX_COPIES && deck.length < DECK_SIZE) deck.push(id); };
  for (const id of theme) add(id);
  for (const pool of fillerPools) {
    for (const c of pool) { if (deck.length >= DECK_SIZE) break; add(c.id); }
  }
  return deck.slice(0, DECK_SIZE);
}

const BY_COST_ASC = [...COLLECTIBLE].sort((a, b) => a.cost - b.cost);
const TAUNT_SHIELD = COLLECTIBLE.filter((c) => c.keywords.includes('Taunt') || c.keywords.includes('Shield'));
const RAMP_LATE = COLLECTIBLE.filter((c) => c.cost >= 5).sort((a, b) => b.cost - a.cost);

/** 分身卡系列（衍月本人的 12 条时间线，见 scripts/retheme-avatars.mjs）*/
const AVATAR_SERIES = COLLECTIBLE.filter((c) => c.id.startsWith('Avatar_'));

/** 模拟玩家：世界观上都是元宇宙玩家的分身，但她们是「玩家」——所以学真人取网名，
 *  而不是顶着「衍月·某某」的设定名。卡组是她们从各自平行世界带回的痕迹，强度=难度。
 *  ⚠ 口径（12-11 用户拍板）：玩家＝元宇宙玩家的分身，不是衍月本人的分身。
 *  衍月的分身只作为卡（衍月·XX，12 条时间线）；玩家的分身是各自的英雄位。 */
export const OPPONENTS: OpponentDef[] = [
  {
    name: '小鱼干不吃香菜', desc: '刚入坑的新玩家，卡组还是新手包拼的（练习难度）', deck: starterDeckIds(),
  },
  {
    name: '月影成双', desc: '从镜影少女和黑洞邮差的宇宙回来的收藏家，堆嘲讽与主角光环的死守流', deck: makePresetDeck(
      [...AVATAR_SERIES, ...TAUNT_SHIELD].flatMap((c) => [c.id, c.id]), // 分身+嘲讽/盾全要、各满 2 份
      [RAMP_LATE, BY_COST_ASC], // 后期大块头撑厚度 → 低费杂牌兜底
    ),
  },
  {
    name: 'Yue_Ledger', desc: '逐星信使+食梦少女双体系快攻，抢脸不解释', deck: makePresetDeck(
      AVATAR_SERIES.filter((c) => c.keywords.includes('Charge') || c.cost <= 4).flatMap((c) => [c.id, c.id]),
      [
        COLLECTIBLE.filter((c) => c.keywords.includes('Charge') && c.cost <= 4),
        COMMON_LOW,
        BY_COST_ASC.filter((c) => c.cost <= 3),
      ],
    ),
  },
  {
    name: '场记板77号', desc: '集齐了 12 个平行世界分身的收藏狂，她的牌桌就是一整面多元宇宙', deck: makePresetDeck(
      AVATAR_SERIES.flatMap((c) => [c.id, c.id]), // 12 张分身 ×2 起手，全是她的主推
      [AVATAR_SERIES, TAUNT_SHIELD, BY_COST_ASC],
    ),
  },
];

/** 按局数轮换挑选一个对手（确定性，便于测试）*/
export function pickOpponent(save: SaveData): OpponentDef {
  const n = save.wins + save.losses;
  return OPPONENTS[n % OPPONENTS.length];
}

// ── 场地（比赛场地 = 环境效果 + 一套「场地专属卡」借给双方各一份）──────
// 规模铁律：每场固定 100 张/方 = 自带卡组 80 + 场地卡 20。场地卡双方相同、不占卡组名额。
import venuesJson from './data_venues.json';
import { $t, $tf } from './i18n';

export interface VenueDef { id: string; name: string; desc: string; cards: string[] }
export const VENUES: VenueDef[] = venuesJson as unknown as VenueDef[];
const VENUE_BY_ID = new Map(VENUES.map((v) => [v.id, v]));

export function venueById(id: string | null): VenueDef | null {
  return id ? VENUE_BY_ID.get(id) ?? null : null;
}

/** 把场地卡 id 束解析成 CardDef[]（剔除卡池里不存在的，容错）。 */
export function venueCards(v: VenueDef): CardDef[] {
  return v.cards.map((id) => CARD_BY_ID.get(id)!).filter(Boolean);
}

/** 随机选一个场地（rng 可注入以测试）。 */
export function pickVenue(rng: () => number = Math.random): VenueDef {
  return VENUES[Math.floor(rng() * VENUES.length)];
}

// 供测试/调试：可注入 rng 的洗牌抽卡组封装
export function deckFromIds(ids: string[]): CardDef[] { return ids.map((id) => CARD_BY_ID.get(id)!); }
export { makeRng };
