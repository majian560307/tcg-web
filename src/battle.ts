/**
 * 战斗动作层 —— 出牌 / 攻击 / 回合流程，语义对齐 C# BattleManager（行号为证）：
 *  - 嘲讽强制：存在非潜行嘲讽随从时不能直打英雄 (BM1622-1631)
 *  - 防御方运行时眩晕(stunned)则反击=0 (BM1700)
 *  - 攻方运行时眩晕：点击解除眩晕但本回合不能攻击 (BM1607-1616)
 *  - Stun 是【攻击词】：携带者命中(伤害落地)后把对方置为 stunned (BM1712正伤/1750反击)
 *  - 吸血：仅在本次伤害真正落地时己方英雄回等量血（被圣盾吸收则不回，BM1694）
 *  - 中毒：命中 +1 毒层，回合末每层 1 点伤害 (TickPoison 2149)
 *  - 圣盾：攻守双向各自挡一次 (BM1694)
 *  - 攻击后潜行解除 (BM1790)
 *  - 火山回合末全场 1 火伤 (ENV fireDamagePerTurn affectsAll)
 *  - 陷阱 EnemyAttacks 先于伤害触发 (BM1633)；EnemyTurnStart 在对方回合开始触发
 */
import type { BattleState, CardDef, Minion, Side, TrapOnField } from './types';
import { activePlayer, idlePlayer, otherSide, beginTurn, drawCard, sideName, logLine, CARD_BY_ID, envById } from './engine';
import { applyEffect, damageMinion, cleanupDeaths, makeMinion, spawnTokens, checkGameOver } from './effects';
import { fireSkills, fireSpellSkill } from './skills';
import { $t, $tf } from './i18n';

/* ---------- 出牌 ---------- */

export interface PlayTarget {
  kind: 'hero' | 'minion';
  /** 敌方随从索引（kind=minion 时有效） */
  index?: number;
}

/** 出牌合法性（UI 用）。法术/陷阱一律可行（费用够+陷阱位<5）；随从无空位则不可。 */
export function canPlayCard(st: BattleState, side: Side, handIndex: number, target?: PlayTarget): boolean {
  const p = st[side];
  if (st.phase !== 'playing' || st.activeSide !== side) return false;
  const card = p.hand[handIndex];
  if (!card) return false;
  if (card.cost > p.mana) return false;
  if (card.type === 'Monster' && p.board.length + p.traps.length >= 5) return false; // C#: 随从与陷阱共用 5 场面位(1180)
  if (card.type === 'Trap' && p.board.length + p.traps.length >= 5) return false; // C#: 陷阱占场面位(1180)
  return true;
}

/** 出牌主流程 */
export function playCard(st: BattleState, side: Side, handIndex: number, target?: PlayTarget): boolean {
  const p = st[side];
  const card = p.hand[handIndex];
  if (!canPlayCard(st, side, handIndex, target)) return false;
  p.hand.splice(handIndex, 1);
  p.mana -= card.cost;
  logLine(st, side, $tf('{0}打出「{1}」（{2}费）。', [sideName(side), $t(card.name), card.cost]));
  // C# 1336: 出牌后立即检查对方的 EnemyPlaysCard 陷阱（按法力阈值判定）
  triggerTraps(st, otherSide(side), 'EnemyPlaysCard', card);
  cleanupDeaths(st); checkGameOver(st);
  if (st.phase !== 'playing') return true;

  if (card.type === 'Trap') {
    p.traps.push({
      uid: Date.now() % 1e9,
      cardId: card.id, name: card.name,
      trigger: card.trapTrigger, threshold: card.trapThreshold,
      spellEffect: card.spellEffect, effectValue: card.effectValue,
      targetEnvironment: card.targetEnvironment,
    });
    cleanupDeaths(st); checkGameOver(st);
    return true;
  }

  if (card.type === 'Spell') {
    // 道具卡发动也要出大图：先记一条 spell 演出事件，fx.ts 在结算前把卡面打到屏心
    (st.fxq ??= []).push({ t: 'spell', side, cardId: card.id });
    applyEffect(st, side, card.spellEffect, card.effectValue, card, { healChannel: 'Spell' });
    // 法术/陷阱技能：onPlay 一次性追加（fireSkills 无 subject=遍历己方场，法术本体不在场→用 spellSkill 直发）
    if (card.skill && card.skill.trigger === 'onPlay' && st.phase === 'playing') {
      fireSpellSkill(st, side, card);
    }
    checkGameOver(st);
    return true;
  }

  // Monster
  const m = makeMinion(card);
  p.board.push(m);
  if (card.keywords.includes('Battlecry') && card.battlecryEffect !== 'None') {
    applyEffect(st, side, card.battlecryEffect, card.battlecryValue, card, { healChannel: 'Monster' });
  }
  if (card.tokensToSpawn?.length) spawnTokens(st, side, card);
  cleanupDeaths(st);
  checkGameOver(st);
  // 技能挂点：本体进场(onPlay) + 敌方打出角色(onEnemyPlay)
  if (st.phase === 'playing') {
    fireSkills(st, side, 'onPlay', m);
    fireSkills(st, otherSide(side), 'onEnemyPlay', null, { playedCard: card });
    cleanupDeaths(st); checkGameOver(st);
  }
  return true;
}

/* ---------- 攻击 ---------- */

/** 随从攻击目标：随从互殴 或 直打英雄。返回 false 表示不合法（有嘲讽硬吃英雄会被拒）。 */
export function attack(st: BattleState, side: Side, attackerIndex: number, target: 'hero' | number): boolean {
  if (st.phase !== 'playing' || st.activeSide !== side) return false;
  const atk = st[side].board[attackerIndex];
  if (!atk) return false;
  if (atk.hasAttackedThisTurn) return false;
  if (atk.stunned) {
    // C# 1607: 点击解除眩晕但本回合不再能攻击
    atk.stunned = false;
    logLine(st, side, $tf('「{0}」解除了眩晕（本回合仍不可攻击）。', [$t(atk.name)]));
    return false;
  }
  if (!atk.canAttack) return false;

  const foeSide = otherSide(side);
  const foe = st[foeSide];

  // 陷阱：敌方发起攻击时触发（先于伤害 BM1633）
  triggerTraps(st, foeSide, 'EnemyAttacks');
  checkGameOver(st);
  if (st.phase !== 'playing') return true;
  // 陷阱可能清掉了攻击者
  if (!st[side].board.includes(atk) || atk.health <= 0) return true;

  const taunts = foe.board.filter(x => x.keywords.includes('Taunt') && !x.keywords.includes('Stealth'));

  if (target === 'hero') {
    if (taunts.length > 0) {
      logLine(st, 'system', $t('不能直打分身！必须先摧毁拥有嘲讽的敌方角色。'));
      return false;
    }
    fireSkills(st, side, 'onAttack', atk, { target: 'hero' }); // 技能先于伤害（可加攻）
    if (atk.health <= 0 || !st[side].board.includes(atk)) { cleanupDeaths(st); checkGameOver(st); return true; }
    (st.fxq ??= []).push({ t: 'strike', side, v: atk.attack, from: atk.uid, to: 'hero', cardId: atk.cardId, atk: atk.attack, hp: atk.health });
    // 直打英雄
    foe.health -= atk.attack;
    healLifesteal(st, side, atk.attack, atk, 'hero');
    logLine(st, side, $tf('「{0}」攻击{1}分身，造成 {2} 点伤害！', [$t(atk.name), sideName(foeSide), atk.attack]));
    if (foe.health <= 0) { checkGameOver(st); afterAttack(atk); return true; }
    fireSkills(st, foeSide, 'onHeroDamaged', null, { attacker: atk }); // 受击方技能
    cleanupDeaths(st);
    afterAttack(atk);
    checkGameOver(st);
    return true;
  }

  const def = foe.board[target];
  if (!def) return false;
  if (def.keywords.includes('Stealth')) {
    logLine(st, 'system', $t('潜行角色不能成为目标。'));
    return false;
  }
  if (taunts.length > 0 && !def.keywords.includes('Taunt')) {
    logLine(st, 'system', $t('必须先摧毁嘲讽角色。'));
    return false;
  }

  fireSkills(st, side, 'onAttack', atk, { target }); // 技能先于伤害
  if (atk.health <= 0 || !st[side].board.includes(atk)) { cleanupDeaths(st); checkGameOver(st); return true; }
  const attackerDmg = atk.attack;
  const counterDmg = def.stunned ? 0 : def.attack; // BM1700: 运行时 isStunned 则反击归零

  (st.fxq ??= []).push({ t: 'strike', side, v: atk.attack, from: atk.uid, to: def.uid, cardId: atk.cardId, atk: atk.attack, hp: atk.health });

  // 攻方伤害 → 守方。landed=伤害真正落地（未被圣盾吸收）。
  // stunHit：攻方持 Stun 词则命中致守方眩晕 (BM1712)；venomous：命中 +1 毒层 (BM1707)。
  const landed = damageMinion(st, def, attackerDmg, {
    venomous: atk.keywords.includes('Venomous'),
    stunHit: atk.keywords.includes('Stun'),
  });
  if (landed) healLifesteal(st, side, attackerDmg, atk, def.uid); // BM1698: 仅落地才吸血
  if (landed && def.health > 0) fireSkills(st, foeSide, 'onDamaged', def, { attacker: atk }); // 守方受伤存活
  // 守方反击（活着且反击>0）BM1718: targetStillAlive && counterDmg>0
  if (def.health > 0 && counterDmg > 0) {
    const counterLanded = damageMinion(st, atk, counterDmg, {
      venomous: def.keywords.includes('Venomous'),
      stunHit: def.keywords.includes('Stun'), // BM1750: 守方持 Stun 词，反击致攻方眩晕
    });
    if (counterLanded) healLifesteal(st, foeSide, counterDmg, def, atk.uid); // BM1744
    if (counterLanded && atk.health > 0) fireSkills(st, side, 'onDamaged', atk, { attacker: def }); // 攻方受反击存活
  }
  logLine(st, side, $tf('「{0}」攻击「{1}」（{2}/{3}）。', [$t(atk.name), $t(def.name), attackerDmg, counterDmg]));

  atk.keywords = atk.keywords.filter(k => k !== 'Stealth'); // BM1790 攻击后潜行解除
  afterAttack(atk);
  const defDead = def.health <= 0;
  cleanupDeaths(st);
  // 击杀/友方死亡技能（清尸后判定：死者确实离场才算）
  if (st.phase === 'playing') {
    if (defDead && !foe.board.includes(def) && st[side].board.includes(atk)) fireSkills(st, side, 'onKill', atk, { victim: def });
    if (defDead && !foe.board.includes(def)) fireSkills(st, foeSide, 'onAllyDeath', null, { victim: def });
    if (atk.health <= 0 && !st[side].board.includes(atk)) fireSkills(st, side, 'onAllyDeath', null, { victim: atk });
    cleanupDeaths(st);
  }
  checkGameOver(st);
  return true;
}

/* ---------- 合体召唤（游戏王式特殊召唤，转发 skills.ts 实现） ---------- */
export { doFusion as fusionSummon } from './skills';

function healLifesteal(st: BattleState, side: Side, dmg: number, source?: Minion, victim: number | 'hero' = 'hero') {
  if (dmg <= 0 || !source || !source.keywords.includes('Lifesteal')) return;
  const p = st[side];
  const before = p.health;
  p.health = Math.min(p.maxHealth, p.health + dmg);
  logLine(st, side, $tf('吸血：{0}分身回复 {1} 点。', [sideName(side), dmg]));
  // 演出：红色粒子从被打的目标一路吸进自己血条（实回值，满血时不虚标）
  (st.fxq ??= []).push({ t: 'lifesteal', side, v: p.health - before, from: victim });
}

function afterAttack(m: Minion) {
  m.hasAttackedThisTurn = true;
  m.canAttack = false;
}

/* ---------- 陷阱 ---------- */

export function triggerTraps(st: BattleState, ownerSide: Side, cond: 'EnemyAttacks' | 'EnemyPlaysCard' | 'EnemyTurnStart', playedCard?: CardDef) {
  const p = st[ownerSide];
  const foeSide = otherSide(ownerSide);
  const foePlayer = st[foeSide];
  let i = 0;
  while (i < p.traps.length) {
    const t = p.traps[i];
    let fire = t.trigger === cond;
    if (t.trigger === 'EnemyPlaysCard' && playedCard) fire = playedCard.cost >= t.threshold;
    if (!fire) { i++; continue; }
    p.traps.splice(i, 1);
    logLine(st, ownerSide, $tf('陷阱「{0}」触发！', [$t(t.name)]));
    (st.fxq ??= []).push({ t: 'trap', side: ownerSide, name: t.name });
    // C#: 陷阱 payoff 与法术一致（含环境 Spell 治疗倍率）
    applyEffect(st, ownerSide, t.spellEffect, t.effectValue,
      { id: t.cardId, name: t.name, targetEnvironment: t.targetEnvironment }, { healChannel: 'Spell' });
    void foePlayer;
    if (st.phase !== 'playing') break;
  }
}

/* ---------- 回合结束 ---------- */

/** 回合末结算（C# EndTurn 链）：火山火伤 → 毒伤 → 清尸；然后轮到对方：对方回合开始陷阱 */
export function endTurn(st: BattleState) {
  if (st.phase !== 'playing') return;
  const finishing = st.activeSide;
  const next = otherSide(finishing);

  fireSkills(st, finishing, 'turnEnd'); // 回合结束技能（先于环境结算）
  cleanupDeaths(st);
  if (st.phase !== 'playing') return;

  // 火山：全场随从 fireDamagePerTurn
  const env = envById(st.environment);
  if (env && env.affectsAll && env.fireDamagePerTurn > 0) {
    for (const s of ['player', 'enemy'] as Side[])
      for (const m of st[s].board) damageMinion(st, m, env.fireDamagePerTurn);
    logLine(st, 'system', $tf('熔核宇宙灼热：全场角色受到 {0} 点伤害。', [env.fireDamagePerTurn]));
    cleanupDeaths(st);
    if (st.phase !== 'playing') return;
  }

  // 毒伤（TickPoison：每个毒层 1 点）—— 毒层在 minion.keywords?不，毒层是运行时 stack
  for (const s of ['player', 'enemy'] as Side[]) {
    for (const m of st[s].board) {
      const stacks = (m as Minion & { poisonStacks?: number }).poisonStacks ?? 0;
      if (stacks > 0) damageMinion(st, m, stacks);
    }
  }
  cleanupDeaths(st);
  if (st.phase !== 'playing') return;

  // 对方回合开始 → 先触"对方回合开始"类陷阱（C#: StartEnemyTurn 时 CheckTraps(玩家, EnemyTurnStart) —— 玩家放的）
  triggerTraps(st, finishing, 'EnemyTurnStart');
  if (st.phase !== 'playing') return;
  triggerTraps(st, next, 'EnemyTurnStart'); // 双方都可能挂
  if (st.phase !== 'playing') return;

  st.activeSide = next;
  if (next === 'player') st.turn++;
  beginTurn(st, next);
  fireSkills(st, next, 'turnStart'); // 回合开始技能（抽牌后）
  cleanupDeaths(st);
  checkGameOver(st);
}

/* ---------- 英雄技能 ---------- */

export function useHeroPower(st: BattleState, side: Side): boolean {
  const p = st[side];
  if (st.phase !== 'playing' || st.activeSide !== side) return false;
  if (p.heroPowerUsedThisTurn) return false;
  if (p.heroPowerCooldown > 0) return false;
  // C# 英雄技能：费用固定 manaCost，效果由 HeroPowerData.effectType 决定。
  // Web 版默认技能：治疗 2（Touch，8费——见导出 Enemy_Power_01）。玩家默认用 2 费治疗 2 简化。
  const cost = 2, heal = 2;
  if (p.mana < cost) return false;
  p.mana -= cost;
  p.health = Math.min(p.maxHealth, p.health + heal);
  p.heroPowerUsedThisTurn = true;
  logLine(st, side, $tf('{0}使用回溯，治疗 {1}。', [sideName(side), heal]));
  return true;
}

/* ---------- 投降 ---------- */

export function surrender(st: BattleState, side: Side) {
  st[side].health = 0;
  checkGameOver(st);
}

/* ---------- 游戏初始化（开局抽起手） ---------- */

export function startBattle(st: BattleState) {
  // 双方各起手 3 张（C# startingHandSize=3）
  for (let i = 0; i < 3; i++) { drawCard(st, 'player'); drawCard(st, 'enemy'); }
  st.activeSide = 'player';
  st.turn = 1;
  beginTurn(st, 'player');
}
