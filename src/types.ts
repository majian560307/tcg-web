/** 卡牌与战斗的类型定义 —— 从 C# CardData / CardKeyword / SpellEffectType 移植 */

export type CardType = 'Monster' | 'Spell' | 'Trap';
// Mythic = 院线隐藏卡专属档（比抽卡能出的 Legendary/金 高一档，不进抽卡池）
export type Rarity = 'Common' | 'Uncommon' | 'Rare' | 'Epic' | 'Legendary' | 'Mythic';
export type SpellEffect =
  | 'None' | 'Heal5' | 'DamageEnemy5' | 'DrawCard' | 'GainManaCrystal'
  | 'ChangeEnvironment' | 'DamageAllEnemyMinions' | 'DamageAllMinions' | 'BuffAllFriendlyMinions';
export type Keyword =
  | 'Taunt' | 'Shield' | 'Lifesteal' | 'Venomous' | 'Stun'
  | 'Charge' | 'Battlecry' | 'Deathrattle' | 'Stealth' | 'Reborn';
export type TrapTrigger = 'None' | 'EnemyAttacks' | 'EnemyPlaysCard' | 'EnemyTurnStart';

export interface CardDef {
  id: string;
  name: string;
  desc: string;
  type: CardType;
  rarity: Rarity;
  cost: number;
  attack: number;
  health: number;
  spellEffect: SpellEffect;
  effectValue: number;
  battlecryEffect: SpellEffect;
  battlecryValue: number;
  deathrattleEffect: SpellEffect;
  deathrattleValue: number;
  keywords: Keyword[];
  trapTrigger: TrapTrigger;
  trapThreshold: number;
  isToken: boolean;
  isStarter: boolean;
  tokenCount: number;
  folder: string;
  tokensToSpawn: string[];
  targetEnvironment: string | null;
  /** 附条件技能（三国杀式）；运行时由 skills.ts 分发。可选=旧卡/测试卡无技能也合法 */
  skill?: import('./skills').Skill;
  /** 卡面直嵌图（平行宇宙电影院隐藏卡 = 原片海报）；缺省走程序化霓虹线框 */
  poster?: string;
}

export interface EnvironmentDef {
  id: string;
  name: string;
  envType: number;
  fireDamagePerTurn: number;
  healMultiplier: number;
  cardDrawReduction: number;
  affectsAll: boolean;
  affectedType?: number;
  desc: string;
}

/* ---------- 战斗运行时实体 ---------- */

export interface Minion {
  uid: number;
  cardId: string;
  name: string;
  attack: number;
  health: number;
  maxHealth: number;
  keywords: Keyword[];
  canAttack: boolean;      // 眩晕/刚进场=false；冲锋直接 true
  hasAttackedThisTurn: boolean;
  shieldUsed: boolean;     // 圣盾是否已破
  rebornUsed: boolean;     // 复生是否已用
  poisonStacks: number;    // 剧毒层数（CardUI.poisonStacks，回合末每层 1 点伤害）
  stunned: boolean;        // 运行时眩晕（CardUI.isStunned）：不能攻击、反击=0、点击解除。
                           // 注意 CardKeyword.Stun 是【攻击词】——打中把对方打晕（BM1712/1750）；
                           // 进场 isStunned 恒 false（CardUI.Setup 226/262），两者不是一回事。
  spellPowerBonus?: number;
}

export interface TrapOnField {
  uid: number;
  cardId: string;
  name: string;
  trigger: TrapTrigger;
  threshold: number;
  spellEffect: SpellEffect;
  effectValue: number;
  targetEnvironment: string | null;
}

export type Side = 'player' | 'enemy';

export interface PlayerState {
  side: Side;
  health: number;
  maxHealth: number;
  mana: number;
  manaCrystals: number;    // 水晶总数上限（每回合+1，封顶10）
  deck: CardDef[];
  hand: CardDef[];
  board: Minion[];
  traps: TrapOnField[];
  fatigue: number;         // 疲劳伤害递增值
  heroPowerCooldown: number;
  heroPowerUsedThisTurn: boolean;
}

export type Phase = 'playing' | 'won' | 'lost' | 'draw';

export interface BattleLog {
  side: Side | 'system';
  text: string;
}

/**
 * 战斗演出事件：引擎写、fx.ts 消费。
 * 快照 diff 只能看出"谁掉了多少血"，看不出这一下是群攻还是普通攻击；
 * 需要精确演出（光束从谁射向谁、吸取流从哪张卡吸到血条）时，由引擎层把语义写进 fxq。
 */
export type FxEvt =
  | { t: 'lifesteal'; side: Side; v: number; from: number | 'hero' }
  | { t: 'aoe'; side: Side; v: number; from: number | null }
  | { t: 'strike'; side: Side; v: number; from: number | null; to: number | 'hero'; cardId?: string; atk?: number; hp?: number }
  | { t: 'heal'; side: Side; v: number }
  | { t: 'buff'; side: Side }
  | { t: 'summon'; side: Side; uid: number }
  | { t: 'trap'; side: Side; name: string }
  | { t: 'spell'; side: Side; cardId: string };

export interface BattleState {
  rng: () => number;
  turn: number;
  activeSide: Side;
  phase: Phase;
  environment: string | null;
  player: PlayerState;
  enemy: PlayerState;
  log: BattleLog[];
  /** 待播演出队列（渲染层消费后清空） */
  fxq?: FxEvt[];
  /** 本方本回合已进行的操作次数上限（防止无限 loop，炉石式 75 步） */
}

export const CONST = {
  STARTING_HEALTH: 20,
  STARTING_HAND: 3,
  MAX_HAND: 10, // 5 是 20 张牌组时代的口径；100 张大盘子下 5 会疯狂烧牌（12月实测对局双方全程顶手上限）
  MAX_BOARD: 5,
  MAX_MANA: 10,
  HERO_POWER_COST_FALLBACK: 2,
  FATIGUE_START: 1,
} as const;
