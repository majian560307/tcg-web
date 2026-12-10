import type { CardDef, EnvironmentDef, PlayerState, BattleState, Minion, Side, Rarity } from './types';
import { CONST } from './types';
import cardsJson from './data_cards.json';
import cinemaCardsJson from './data_cards_cinema.json';
import envsJson from './data_environments.json';
import { resetSkillTurn } from './skills';
import { $t, $tf } from './i18n';

// 平行宇宙电影院隐藏卡由 scripts/make-cinema-cards.py 从院线 manifest 生成，与常规卡池合并成同一权威表
// 院线隐藏卡统一提升到 Mythic（隐藏）档：抽卡能出的天花板是 Legendary（金），隐藏卡高一级。
// 数值同步抬一档（怪兽 +1/+1，法术不动）：稀有度不只是标签，「比金卡强」在卡面上读得出来。
export const ALL_CARDS = [
  ...(cardsJson as unknown as CardDef[]),
  ...(cinemaCardsJson as unknown as CardDef[]).map((c) => ({
    ...c,
    rarity: 'Mythic' as Rarity,
    ...(c.type === 'Monster' ? { attack: c.attack + 1, health: c.health + 1 } : {}),
  })),
];
export const ENVS = envsJson as unknown as EnvironmentDef[];

// 线上挂在 /tcg/ 子路径下：卡面等静态资源的绝对路径必须补上构建 base，否则线上全是 404（破图）
const ASSET_BASE = import.meta.env.BASE_URL.replace(/\/$/, '');
for (const c of ALL_CARDS) {
  if (typeof c.poster === 'string' && c.poster.startsWith('/')) c.poster = ASSET_BASE + c.poster;
}
export const CARD_BY_ID = new Map(ALL_CARDS.map(c => [c.id, c]));

export function envById(id: string | null): EnvironmentDef | null {
  return id ? ENVS.find(e => e.id === id) ?? null : null;
}

/** mulberry32 —— 可播种 PRNG，保证模拟可复现 */
export function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

let uidCounter = 1;
export function resetUids() { uidCounter = 1; }
export function nextUid() { return uidCounter++; }

// ── 进场规模（每场固定 100 张 = 卡组 80 + 场地卡 20，双方对称）──
export const DECK_SIZE = 80; // 玩家自带卡组张数
export const FIELD_SIZE = 20; // 场地借给每方各一份的「场地专属卡」，不占卡组名额
export const MAX_COPIES = 2; // 同名上限（全稀有度统一 2）

/** 起手卡组：优先本职业 starter 池，否则从可收集池抽（对齐 Unity 版 starter 逻辑） */
export function buildDeck(pool: CardDef[], size = DECK_SIZE, rng: () => number = Math.random): CardDef[] {
  // 电影院隐藏卡只走成就码兑换，不进随机卡组
  const collectible = pool.filter(c => !c.isToken && !c.folder.includes('/Special') && c.folder !== '平行宇宙电影院');
  const starters = collectible.filter(c => c.isStarter);
  const deck: CardDef[] = [];
  // 每张最多 2 份（炉石式，对齐 Unity 版卡组上限）
  const add = (c: CardDef, cap = 2) => {
    if (deck.filter(d => d.id === c.id).length < cap && deck.length < size) deck.push(c);
  };
  for (const c of starters) add(c);
  for (const c of collectible) add(c);
  while (deck.length < size && collectible.length) deck.push(collectible[Math.floor(rng() * collectible.length)]);
  return deck.slice(0, size);
}

function newPlayer(side: Side, deck: CardDef[]): PlayerState {
  return {
    side,
    health: CONST.STARTING_HEALTH,
    maxHealth: CONST.STARTING_HEALTH,
    mana: 0,
    manaCrystals: 0,
    deck: [...deck],
    hand: [],
    board: [],
    traps: [],
    fatigue: 0,
    heroPowerCooldown: 0,
    heroPowerUsedThisTurn: false,
  };
}

export interface NewBattleOpts {
  seed?: number;
  playerDeck?: CardDef[];
  enemyDeck?: CardDef[];
  startingHealth?: number;
  environment?: string | null; // 场地 id（决定宇宙效果 + 宇宙卡）
  fieldCards?: CardDef[]; // 场地借给双方的专属卡（各发一份相同，不占卡组名额）
}

/**
 * 建一局。进场规模固定为「卡组 80 + 场地卡 20 = 100 张/方」：
 * 宇宙卡是该宇宙借给双方的同一份，双方对称——谁也不能多带。
 */
export function newBattle(opts: NewBattleOpts = {}): BattleState {
  const rng = makeRng(opts.seed ?? (Date.now() ^ (Math.random() * 1e9)));
  const pDeck = opts.playerDeck ?? buildDeck(ALL_CARDS, DECK_SIZE, rng);
  const eDeck = opts.enemyDeck ?? buildDeck(ALL_CARDS, DECK_SIZE, rng);
  const field = opts.fieldCards ?? [];
  const st: BattleState = {
    rng,
    turn: 0,
    activeSide: 'player',
    phase: 'playing',
    environment: opts.environment ?? null,
    player: newPlayer('player', [...pDeck, ...field]),
    enemy: newPlayer('enemy', [...eDeck, ...field]),
    log: [],
  };
  // 洗牌：双方各自洗自己的 100 张（场地卡已混入）
  shuffle(st.player.deck, rng);
  shuffle(st.enemy.deck, rng);
  if (opts.startingHealth) {
    st.player.health = st.player.maxHealth = opts.startingHealth;
    st.enemy.health = st.enemy.maxHealth = opts.startingHealth;
  }
  return st;
}

export function otherSide(s: Side): Side { return s === 'player' ? 'enemy' : 'player'; }
export function activePlayer(st: BattleState): PlayerState { return st[st.activeSide]; }
export function idlePlayer(st: BattleState): PlayerState { return st[otherSide(st.activeSide)]; }

export function logLine(st: BattleState, side: Side | 'system', text: string) {
  st.log.push({ side, text });
}

/**
 * 抽牌（含疲劳 + 冰原减抽由调用方处理）。每张独立结算：
 * 牌库空 → 疲劳+1 并对自己造成等量伤害（对齐 BattleManager: fatigue++ 递增）。
 */
export function drawCard(st: BattleState, side: Side): CardDef | null {
  const p = st[side];
  if (p.deck.length === 0) {
    p.fatigue += CONST.FATIGUE_START;
    p.health -= p.fatigue;
    logLine(st, side, $tf('{0}牌库已空，疲劳造成 {1} 点伤害。', [sideName(side), p.fatigue]));
    return null;
  }
  const card = p.deck.shift()!;
  if (p.hand.length >= CONST.MAX_HAND) {
    logLine(st, side, $tf('{0}手牌已满（{1}），烧掉了「{2}」。', [sideName(side), CONST.MAX_HAND, $t(card.name)]));
    return null;
  }
  p.hand.push(card);
  return card;
}

export function sideName(s: Side): string { return s === 'player' ? $t('你') : $t('对手'); }

/** 回合开始（对应 C# StartPlayerTurn/StartEnemyTurn）：升水晶→重置攻击→减眩晕/技能冷却→抽牌（减冰原） */
export function beginTurn(st: BattleState, side: Side) {
  const p = st[side];
  resetSkillTurn(); // 技能每回合限次重置（延迟 import 防循环依赖）
  if (p.manaCrystals < CONST.MAX_MANA) p.manaCrystals++;
  p.mana = p.manaCrystals;
  for (const m of p.board) {
    // C# ResetAttack(CardUI:609) 只清 hasAttacked；isStunned 不清——眩晕只在下一次"点击该随从"时解除(BM1607)
    if (m.stunned) { m.canAttack = false; }
    else { m.canAttack = true; }
    m.hasAttackedThisTurn = false;
  }
  if (p.heroPowerCooldown > 0) p.heroPowerCooldown--;
  p.heroPowerUsedThisTurn = false;

  const env = envById(st.environment);
  const red = env?.cardDrawReduction ?? 0;
  // 冰原(减抽1)：基础抽牌只有 1 张，掐成 0 会让 100 张大盘对局直接停摆
  // （12月实测：双方第 9 回合牌库仍 97/97）。改为「每 2 回合抽 1 张」：
  // 保留冻结减速的味道，对局仍能推进。减抽≥2（若将来有）才真掐死。
  let n = 1 - red;
  // 敌方在回合号 T 内行动 → 用奇偶错开，保证每 2 回合双方各抽 1 张（对半减速）
  if (n === 0 && red < 2) { const k = st.turn + (side === 'enemy' ? 1 : 0); n = k % 2 === 1 ? 1 : 0; }
  for (let i = 0; i < Math.max(0, n); i++) drawCard(st, side);
}
