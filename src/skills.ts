/**
 * skills.ts —— 每张卡的「附条件技能」（三国杀式条件触发）+ 合体召唤（游戏王式特殊召唤）。
 *
 * 设计铁律：大多数技能弱（±1/+1、奶1、条件苛刻），只有极少数强（分身系列的大招）。
 * 技能是纯引擎层：battle.ts 的事件挂点调 fireSkills，这里只读状态+改状态+写日志，
 * 不碰 UI/网络——联机房主权威模型下双端天然一致。
 */
import type { BattleState, Side, Minion, CardDef, Keyword } from './types';
import { CONST } from './types';
import { CARD_BY_ID, otherSide, logLine, sideName, nextUid } from './engine';
import { cleanupDeaths } from './effects';
import { $t, $tf } from './i18n';

/** 触发时机（事件挂点在 battle.ts / effects.ts 收口处） */
export type SkillTrigger =
  | 'turnStart'    // 己方回合开始
  | 'turnEnd'      // 己方回合结束
  | 'onPlay'       // 本体被打出/召唤进场
  | 'onAttack'     // 本体发起攻击（伤害结算前）
  | 'onDamaged'    // 本体受到伤害且存活
  | 'onKill'       // 本体攻击击杀了敌方角色
  | 'onAllyDeath'  // 己方其他角色死亡
  | 'onEnemyPlay'  // 敌方打出一张角色牌
  | 'onHeroDamaged'; // 己方分身受到伤害

/** 效果原语——全部是小数值；强卡靠稀有条件+大数值，不靠机制复杂 */
export type SkillEffect =
  | { k: 'buffSelf'; atk: number; hp: number }
  | { k: 'healHero'; v: number }
  | { k: 'damageEnemyHero'; v: number }
  | { k: 'damageRandomEnemy'; v: number }
  | { k: 'damageAllEnemies'; v: number }
  | { k: 'draw'; v: number }
  | { k: 'gainMana'; v: number }
  | { k: 'buffAllies'; atk: number; hp: number }
  | { k: 'grantKeyword'; kw: Keyword }
  | { k: 'summonToken'; id: string }
  | { k: 'debuffAttacker'; atk: number };

export interface Skill {
  trigger: SkillTrigger;
  /** 附加条件（三国杀式「附条件发动」）。缺省=时机到就发动 */
  cond?:
    | { c: 'heroHpBelow'; v: number }      // 己方分身血量 ≤ v
    | { c: 'heroHpAbove'; v: number }      // 己方分身血量 ≥ v
    | { c: 'boardCount'; op: '>=' | '<='; v: number } // 己方场上角色数
    | { c: 'enemyBoardCount'; op: '>=' | '<='; v: number }
    | { c: 'handCount'; op: '>=' | '<='; v: number }
    | { c: 'selfHpBelow'; v: number }      // 本体血量 ≤ v（onDamaged 常用）
    | { c: 'attackerIsHero' }              // 攻击目标是敌方分身
    | { c: 'playedCostAbove'; v: number }  // 敌方打出的牌费用 ≥ v（onEnemyPlay）
    | { c: 'manaAbove'; v: number };       // 己方法力 ≥ v
  effect: SkillEffect;
  /** 每回合最多发动次数（默认 1；0=不限） */
  perTurn?: number;
  text: string; // 卡面技能行
}

/** 合体召唤配方：场上凑齐素材 → 免费特殊召唤融合体（游戏王式） */
export interface FusionRecipe {
  id: string;            // 融合体卡 id（isToken，不进卡池/收藏）
  materials: string[];   // 素材卡 id（场上各需 1 个，顺序无关）
  text: string;
}

export const FUSIONS: FusionRecipe[] = [
  { id: 'Fusion_Twin_Moon', materials: ['Avatar_Stand_In', 'Avatar_Long_Take'],
    text: $t('镜影少女 + 溯流少女 → 衍月·双月同天') },
  { id: 'Fusion_Starforge', materials: ['Avatar_Writer', 'Avatar_Stunt'],
    text: $t('造星者 + 逐星信使 → 衍月·燃星投递员') },
  { id: 'Fusion_Event_Horizon', materials: ['Avatar_Stuntman', 'Avatar_Director'],
    text: $t('黑洞邮差 + 终幕观测者 → 衍月·视界尽头') },
];

/** 运行时：每回合技能发动计数（uid → 次数），beginTurn 时清空 */
const firedThisTurn = new Map<number, number>();
export function resetSkillTurn() { firedThisTurn.clear(); }

function condOk(st: BattleState, side: Side, m: Minion | null, sk: Skill, ctx?: SkillCtx): boolean {
  const c = sk.cond;
  if (!c) return true;
  const me = st[side], foe = st[otherSide(side)];
  switch (c.c) {
    case 'heroHpBelow': return me.health <= c.v;
    case 'heroHpAbove': return me.health >= c.v;
    case 'boardCount': return c.op === '>=' ? me.board.length >= c.v : me.board.length <= c.v;
    case 'enemyBoardCount': return c.op === '>=' ? foe.board.length >= c.v : foe.board.length <= c.v;
    case 'handCount': return c.op === '>=' ? me.hand.length >= c.v : me.hand.length <= c.v;
    case 'selfHpBelow': return !!m && m.health <= c.v;
    case 'attackerIsHero': return ctx?.target === 'hero';
    case 'playedCostAbove': return (ctx?.playedCard?.cost ?? 0) >= c.v;
    case 'manaAbove': return me.mana >= c.v;
  }
}

export interface SkillCtx {
  target?: number | 'hero';   // onAttack 的目标
  victim?: Minion;            // onKill/onAllyDeath 的死者
  attacker?: Minion;          // onHeroDamaged/onDamaged 的攻方（可空=法术）
  playedCard?: CardDef;       // onEnemyPlay 敌方打出的牌
}

/** 事件分发：遍历该方场上角色的技能，时机+条件匹配则发动。返回发动次数（供 UI/测试）。 */
export function fireSkills(st: BattleState, side: Side, trigger: SkillTrigger, subject?: Minion | null, ctx?: SkillCtx): number {
  if (st.phase !== 'playing') return 0;
  let fired = 0;
  // 快照遍历：技能可能召唤/改变场面，避免迭代中数组突变
  const board = [...st[side].board];
  for (const m of board) {
    if (m.health <= 0) continue;
    if (subject && m.uid !== subject.uid && trigger !== 'onAllyDeath' && trigger !== 'onHeroDamaged' && trigger !== 'onEnemyPlay' && trigger !== 'turnStart' && trigger !== 'turnEnd') continue;
    if (trigger === 'onAllyDeath' && ctx?.victim && m.uid === ctx.victim.uid) continue;
    const def = CARD_BY_ID.get(m.cardId);
    const sk = def?.skill;
    if (!sk || sk.trigger !== trigger) continue;
    const cap = sk.perTurn ?? 1;
    const used = firedThisTurn.get(m.uid) ?? 0;
    if (cap > 0 && used >= cap) continue;
    if (!condOk(st, side, m, sk, ctx)) continue;
    firedThisTurn.set(m.uid, used + 1);
    applySkillEffect(st, side, m, sk, ctx);
    logLine(st, side, $tf('✦「{0}」技能发动：{1}', [$t(m.name), $t(sk.text)]));
    fired++;
    if (st.phase !== 'playing') break;
  }
  return fired;
}

/** 法术/陷阱的 onPlay 追加技能：本体不在场，直接按卡定义结算一次（无 perTurn 限制——一张牌只打一次） */
export function fireSpellSkill(st: BattleState, side: Side, card: CardDef) {
  const sk = card.skill;
  if (!sk || sk.trigger !== 'onPlay' || st.phase !== 'playing') return;
  // 临时载体：复用 applySkillEffect 的 buffSelf 等需要 Minion 的原语时以虚拟体承接（法术多为 heal/draw/damage）
  const ghost: Minion = {
    uid: -1, cardId: card.id, name: card.name, attack: 0, health: 1, maxHealth: 1,
    keywords: [], canAttack: false, hasAttackedThisTurn: false,
    shieldUsed: true, rebornUsed: false, poisonStacks: 0, stunned: false,
  };
  applySkillEffect(st, side, ghost, sk);
  logLine(st, side, $tf('✦「{0}」技能发动：{1}', [$t(card.name), $t(sk.text)]));
  cleanupDeaths(st);
}

function applySkillEffect(st: BattleState, side: Side, m: Minion, sk: Skill, ctx?: SkillCtx) {
  const me = st[side], foe = st[otherSide(side)];
  const e = sk.effect;
  switch (e.k) {
    case 'buffSelf':
      m.attack += e.atk; m.health += e.hp; m.maxHealth += e.hp; break;
    case 'healHero':
      me.health = Math.min(me.maxHealth, me.health + e.v);
      (st.fxq ??= []).push({ t: 'heal', side, v: e.v });
      break;
    case 'damageEnemyHero':
      foe.health -= e.v;
      (st.fxq ??= []).push({ t: 'strike', side, v: e.v, from: m.uid, to: 'hero' });
      break;
    case 'damageRandomEnemy': {
      if (!foe.board.length) { foe.health -= e.v; break; }
      const t = foe.board[Math.floor(st.rng() * foe.board.length)];
      t.health -= e.v;
      (st.fxq ??= []).push({ t: 'strike', side, v: e.v, from: m.uid, to: t.uid });
      break;
    }
    case 'damageAllEnemies':
      for (const t of foe.board) t.health -= e.v;
      (st.fxq ??= []).push({ t: 'aoe', side, v: e.v, from: m.uid });
      break;
    case 'draw': {
      // 轻量抽牌：不走疲劳（技能抽牌空库=不抽，避免技能连环疲劳）；满手烧牌对齐 drawCard
      for (let i = 0; i < e.v; i++) {
        if (!me.deck.length) break;
        if (me.hand.length >= CONST.MAX_HAND) { me.deck.shift(); continue; }
        me.hand.push(me.deck.shift()!);
      }
      break;
    }
    case 'gainMana':
      me.mana = Math.min(10, me.mana + e.v); break;
    case 'buffAllies':
      for (const t of me.board) { t.attack += e.atk; t.health += e.hp; t.maxHealth += e.hp; }
      (st.fxq ??= []).push({ t: 'buff', side });
      break;
    case 'grantKeyword':
      if (!m.keywords.includes(e.kw)) m.keywords.push(e.kw);
      if (e.kw === 'Shield') m.shieldUsed = false;
      if (e.kw === 'Charge') m.canAttack = true;
      break;
    case 'summonToken': {
      const def = CARD_BY_ID.get(e.id);
      if (!def || me.board.length >= CONST.MAX_BOARD) break;
      const tok: Minion = {
        uid: nextUid(), cardId: def.id, name: def.name, attack: def.attack,
        health: def.health, maxHealth: def.health, keywords: [...def.keywords],
        canAttack: def.keywords.includes('Charge'), hasAttackedThisTurn: false,
        shieldUsed: !def.keywords.includes('Shield'), rebornUsed: false,
        poisonStacks: 0, stunned: false,
      };
      me.board.push(tok);
      (st.fxq ??= []).push({ t: 'summon', side, uid: tok.uid });
      logLine(st, side, $tf('✦ 召唤了「{0}」。', [$t(def.name)]));
      break;
    }
    case 'debuffAttacker':
      if (ctx?.attacker) ctx.attacker.attack = Math.max(0, ctx.attacker.attack - e.atk);
      break;
  }
}

/* ────────── 合体召唤 ────────── */

/** 当前可执行的合体配方（素材都在场）。返回 [{recipe, matIdx:[场上索引]}] */
export function availableFusions(st: BattleState, side: Side): { recipe: FusionRecipe; matIdx: number[] }[] {
  const p = st[side];
  const out: { recipe: FusionRecipe; matIdx: number[] }[] = [];
  for (const r of FUSIONS) {
    const idx: number[] = [];
    const used = new Set<number>();
    let ok = true;
    for (const mid of r.materials) {
      const i = p.board.findIndex((m, j) => !used.has(j) && m.cardId === mid && m.health > 0);
      if (i < 0) { ok = false; break; }
      used.add(i); idx.push(i);
    }
    if (ok) out.push({ recipe: r, matIdx: idx });
  }
  return out;
}

/**
 * 执行合体：素材离场（不触亡语——融合不是死亡），融合体进场。
 * 融合体当回合可攻击（特殊召唤的待遇）；不占通常召唤，不花法力。
 * 场上限 5：素材腾出 ≥2 格，融合体占 1 格，必然放得下。
 */
export function doFusion(st: BattleState, side: Side, recipeId: string): boolean {
  if (st.phase !== 'playing' || st.activeSide !== side) return false;
  const avail = availableFusions(st, side).find(x => x.recipe.id === recipeId);
  if (!avail) return false;
  const def = CARD_BY_ID.get(recipeId);
  if (!def) return false;
  const p = st[side];
  const matNames = avail.matIdx.map(i => p.board[i].name);
  // 从后往前删，索引不漂移
  for (const i of [...avail.matIdx].sort((a, b) => b - a)) p.board.splice(i, 1);
  const fusion: Minion = {
    uid: nextUid(), cardId: def.id, name: def.name, attack: def.attack,
    health: def.health, maxHealth: def.health, keywords: [...def.keywords],
    canAttack: true, hasAttackedThisTurn: false,
    shieldUsed: !def.keywords.includes('Shield'), rebornUsed: false,
    poisonStacks: 0, stunned: false,
  };
  p.board.push(fusion);
  logLine(st, side, $tf('⚡ 合体召唤！「{0}」融合为「{1}」！', [matNames.join('」+「'), $t(def.name)]));
  fireSkills(st, side, 'onPlay', fusion);
  return true;
}

/** 技能卡面行（UI 用）：有技能返回「✦ 技能：…」，无则空串 */
export function skillLine(def: CardDef): string {
  return def.skill ? `✦ ${$t(def.skill.text)}` : '';
}
