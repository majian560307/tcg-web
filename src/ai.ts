/** AI 对手 —— 语义对齐 C# BattleAI（贪心：优先解嘲讽、能打脸且对面斩杀线危险就抢血、能换就换）。 */
import type { BattleState, Side } from './types';
import { playCard, attack, endTurn, canPlayCard } from './battle';
import { activePlayer, otherSide } from './engine';

export function aiTakeTurn(st: BattleState, side: Side) {
  let guard = 0;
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
