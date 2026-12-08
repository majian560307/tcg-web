/** AI 对手 —— 语义对齐 C# BattleAI（贪心：优先解嘲讽、能打脸且对面斩杀线危险就抢血、能换就换）。 */
import type { BattleState, Side } from './types';
import { playCard, attack, endTurn, canPlayCard, fusionSummon } from './battle';
import { availableFusions } from './skills';
import { activePlayer, otherSide } from './engine';

export function aiTakeTurn(st: BattleState, side: Side) {
  let guard = 0;
  // 0. 合体召唤：有配方就合（不耗法力，白赚场面）
  while (guard++ < 4 && st.phase === 'playing') {
    const f = availableFusions(st, side)[0];
    if (!f || !fusionSummon(st, side, f.recipe.id)) break;
  }
  // 1. 先尽量出牌（按费用从高到低，能出就出——贪心法力利用）
  while (guard++ < 30 && st.phase === 'playing') {
    const p = st[side];
    const playable = p.hand
      .map((c, i) => ({ c, i }))
      .filter(x => canPlayCard(st, side, x.i))
      .sort((a, b) => b.c.cost - a.c.cost);
    if (!playable.length) break;
    const pick = playable[0];
    if (!playCard(st, side, pick.i)) break;
    if (st.phase !== 'playing') return;
  }
  // 2. 随从攻击：有嘲讽先解嘲讽，否则打脸
  guard = 0;
  while (guard++ < 30 && st.phase === 'playing') {
    const foe = st[otherSide(side)];
    const attackers = st[side].board
      .map((m, i) => ({ m, i }))
      .filter(x => x.m.canAttack && !x.m.hasAttackedThisTurn && x.m.attack > 0 && !x.m.keywords.includes('Stun'));
    if (!attackers.length) break;
    const a = attackers[0];
    const taunts = foe.board
      .map((m, i) => ({ m, i }))
      .filter(x => x.m.keywords.includes('Taunt') && !x.m.keywords.includes('Stealth'));
    if (taunts.length) {
      // 集火能打死的那个，否则打第一个
      const kill = taunts.find(x => x.m.health <= a.m.attack);
      if (!attack(st, side, a.i, kill ? kill.i : taunts[0].i)) break;
    } else {
      if (!attack(st, side, a.i, 'hero')) break;
    }
    if (st.phase !== 'playing') return;
  }
  // 3. 结束回合
  if (st.phase === 'playing') endTurn(st);
}

/**
 * 单步 AI 动作（供 UI 分步播放动画）：与 aiTakeTurn 同一贪心语义，
 * 每次只做一个动作（出一张牌 / 一次攻击 / 结束回合）。
 * 返回 false = 本回合已无动作可做（调用方应结束）。
 */
export function aiStep(st: BattleState, side: Side): boolean {
  if (st.phase !== 'playing' || st.activeSide !== side) return false;
  const p = st[side];
  // 0. 合体召唤优先（不耗法力）
  const fus = availableFusions(st, side)[0];
  if (fus && fusionSummon(st, side, fus.recipe.id)) return true;
  // 1. 出牌：费用最高的可出牌
  const playable = p.hand
    .map((c, i) => ({ c, i }))
    .filter(x => canPlayCard(st, side, x.i))
    .sort((a, b) => b.c.cost - a.c.cost);
  if (playable.length) return playCard(st, side, playable[0].i);
  // 2. 攻击：有嘲讽先解嘲讽，否则打脸
  const foe = st[otherSide(side)];
  const attackers = p.board
    .map((m, i) => ({ m, i }))
    .filter(x => x.m.canAttack && !x.m.hasAttackedThisTurn && x.m.attack > 0 && !x.m.keywords.includes('Stun'));
  if (attackers.length) {
    const a = attackers[0];
    const taunts = foe.board
      .map((m, i) => ({ m, i }))
      .filter(x => x.m.keywords.includes('Taunt') && !x.m.keywords.includes('Stealth'));
    if (taunts.length) {
      const kill = taunts.find(x => x.m.health <= a.m.attack);
      return attack(st, side, a.i, kill ? kill.i : taunts[0].i);
    }
    return attack(st, side, a.i, 'hero');
  }
  // 3. 无事可做 → 结束回合
  endTurn(st);
  return false;
}
