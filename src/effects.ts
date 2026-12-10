/**
 * 法术/战吼/亡语共用效果结算 —— 逐分支对齐 C# BattleManager:
 *   ExecuteSpellEffect 1388-1490 / ExecuteBattlecry 1943+ / deathrattle 2016+
 * C# 里 baseVal 兜底逻辑：effectValue>0 ? effectValue : 5  （Heal5/Damage5 的"5"其实可被覆盖）
 */
import type { BattleState, CardDef, Side, Minion } from './types';
import { activePlayer, idlePlayer, otherSide, drawCard, logLine, sideName, envById, CARD_BY_ID, nextUid } from './engine';
import { $t, $tf } from './i18n';

export interface EffectCtx {
  /** 战吼治疗按 Monster 环境规则，法术按 Spell 规则，亡语按 Monster */
  healChannel: 'Monster' | 'Spell';
}

function envHealMult(st: BattleState, channel: 'Monster' | 'Spell'): number {
  const env = envById(st.environment);
  if (!env) return 1;
  if (env.affectsAll) return env.healMultiplier;
  // 圣地 affectedType:1 —— C# EnvironmentAffects 按卡牌类型匹配（1=Spell）
  return channel === 'Spell' && env.affectedType === 1 ? env.healMultiplier : 1;
}

/** 伤害进入随从，返回伤害是否真正落地（圣盾吸收→false）。
 *  C# 1682: 盾先判，attackerDmg=0 后 Lifesteal/Venomous/Stun 全跳过（都在 attackerDmg>0 块内）。
 *  剧毒不即死：命中 +1 毒层，回合末 TickPoison 每层 1 点伤害（BM1707 / 2149）。 */
export function damageMinion(st: BattleState, m: Minion, dmg: number, opts: { venomous?: boolean; stunHit?: boolean } = {}): boolean {
  if (m.keywords.includes('Shield') && !m.shieldUsed) {
    m.shieldUsed = true;
    m.keywords = m.keywords.filter(k => k !== 'Shield');
    return false; // 圣盾吸收：伤害未落地
  }
  m.health -= dmg;
  if (opts.venomous) m.poisonStacks++;
  if (opts.stunHit && !m.stunned) m.stunned = true; // C# 1712: 攻方带 Stun 词，命中给守方上眩
  return true;
}

/** 清尸：死亡随从触亡语（复生除外，复生以 1 血复活且不触亡语——对齐 C# SpawnReborn）。
 *  注意 Unity 亡语时机：先判复生，否则跑 deathrattleEffect。 */
export function cleanupDeaths(st: BattleState) {
  for (const side of ['player', 'enemy'] as Side[]) {
    const p = st[side];
    const dead = p.board.filter(m => m.health <= 0);
    if (!dead.length) continue;
    p.board = p.board.filter(m => m.health > 0);
    for (const m of dead) {
      if (m.keywords.includes('Reborn') && !m.rebornUsed) {
        m.rebornUsed = true;
        m.health = 1;
        m.maxHealth = 1;
        m.keywords = m.keywords.filter(k => k !== 'Reborn');
        m.canAttack = false;
        p.board.push(m);
        logLine(st, side, $tf('「{0}」复生（1 血）。', [$t(m.name)]));
        continue;
      }
      const def = CARD_BY_ID.get(m.cardId);
      if (def && def.deathrattleEffect !== 'None') {
        logLine(st, side, $tf('「{0}」触发亡语。', [$t(def.name)]));
        applyEffect(st, side, def.deathrattleEffect, def.deathrattleValue, def, { healChannel: 'Monster' });
      }
    }
  }
}

/** 应用一次效果（法术本体 / 战吼 / 亡语 / 陷阱 payoff 共用同一 switch 语义） */
export function applyEffect(
  st: BattleState, side: Side, effect: CardDef['spellEffect'], rawValue: number,
  card: { id?: string; name: string; targetEnvironment?: string | null }, ctx: EffectCtx,
) {
  const me = st[side];
  const foe = st[otherSide(side)];
  const baseVal = rawValue > 0 ? rawValue : 5; // C#: effectValue>0 ? value : 5

  switch (effect) {
    case 'None': return;
    case 'Heal5': {
      const heal = Math.round(baseVal * envHealMult(st, ctx.healChannel));
      me.health = Math.min(me.maxHealth, me.health + heal);
      logLine(st, side, $tf('{0}分身获得 {1} 点治疗。', [sideName(side), heal]));
      (st.fxq ??= []).push({ t: 'heal', side, v: heal });
      break;
    }
    case 'DamageEnemy5': {
      let dmg = baseVal; // + 英雄被动 spellDamageBonus 由调用方在 attack 层加
      const env = envById(st.environment);
      // 火山环境：名字含 fire 的牌 +2（C# 1416 行原文如此）
      if (env?.id === 'Vulcano' && /fire|flame|blaze|cinder|inferno|spark/i.test(card.id ?? '')) dmg += 2; // 原 C# 按名字含 fire 判定；改按 id，免得翻译后失效
      foe.health -= dmg;
      logLine(st, side, $tf('{0}对敌方分身造成 {1} 点伤害。', [sideName(side), dmg]));
      (st.fxq ??= []).push({ t: 'strike', side, v: dmg, from: null, to: 'hero' });
      break;
    }
    case 'DrawCard': {
      for (let i = 0; i < baseVal; i++) drawCard(st, side);
      break;
    }
    case 'GainManaCrystal': {
      me.mana = Math.min(10, me.mana + baseVal);
      logLine(st, side, $tf('⚡ {0}本回合+{1}点法力。', [sideName(side), baseVal]));
      break;
    }
    case 'ChangeEnvironment': {
      if (card.targetEnvironment) {
        st.environment = card.targetEnvironment;
        logLine(st, 'system', $tf('宇宙变为「{0}」。', [envById(card.targetEnvironment)?.name ?? card.targetEnvironment]));
      }
      break;
    }
    case 'DamageAllEnemyMinions': {
      for (const m of foe.board) damageMinion(st, m, baseVal);
      logLine(st, side, $tf('{0}对敌方全体角色造成 {1} 点伤害。', [sideName(side), baseVal]));
      (st.fxq ??= []).push({ t: 'aoe', side, v: baseVal, from: null });
      cleanupDeaths(st);
      break;
    }
    case 'DamageAllMinions': {
      for (const s of [me, foe]) for (const m of s.board) damageMinion(st, m, baseVal);
      logLine(st, side, $tf('全场角色受到 {0} 点伤害。', [baseVal]));
      (st.fxq ??= []).push({ t: 'aoe', side, v: baseVal, from: null });
      (st.fxq ??= []).push({ t: 'aoe', side: otherSide(side), v: baseVal, from: null });
      cleanupDeaths(st);
      break;
    }
    case 'BuffAllFriendlyMinions': {
      for (const m of me.board) { m.attack += baseVal; m.health += baseVal; m.maxHealth += baseVal; }
      logLine(st, side, $tf('{0}己方全体角色+{1}/+{2}。', [sideName(side), baseVal, baseVal]));
      (st.fxq ??= []).push({ t: 'buff', side });
      break;
    }
  }
  checkGameOver(st);
}

/** 衍生卡入场（token） */
export function spawnTokens(st: BattleState, side: Side, source: CardDef) {
  if (!source.tokensToSpawn?.length) return;
  const p = st[side];
  for (const tokenId of source.tokensToSpawn) {
    const def = CARD_BY_ID.get(tokenId);
    if (!def) continue;
    for (let i = 0; i < source.tokenCount; i++) {
      if (p.board.length >= 5) return;
      p.board.push(makeMinion(def));
      logLine(st, side, $tf('召唤了「{0}」。', [$t(def.name)]));
    }
  }
}

export function makeMinion(def: CardDef): Minion {
  return {
    uid: nextUid(),
    cardId: def.id,
    name: def.name,
    attack: def.attack,
    health: def.health,
    maxHealth: def.health,
    keywords: [...def.keywords],
    // C#: 非冲锋随从进场本回合不能攻击；有眩晕词则一直不能（到下个回合开始解除）
    canAttack: def.keywords.includes('Charge'),
    hasAttackedThisTurn: false,
    shieldUsed: !def.keywords.includes('Shield'),
    rebornUsed: false,
    poisonStacks: 0,
    stunned: false, // C# CardUI.Setup 226: isStunned=false —— Stun 词是攻击词不是自眩
  };
}

export function checkGameOver(st: BattleState) {
  if (st.phase !== 'playing') return;
  const pDead = st.player.health <= 0, eDead = st.enemy.health <= 0;
  if (pDead && eDead) st.phase = 'draw';
  else if (eDead) st.phase = 'won';
  else if (pDead) st.phase = 'lost';
}
