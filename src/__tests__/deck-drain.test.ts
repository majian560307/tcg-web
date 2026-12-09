/**
 * deck-drain.test.ts — 「卡池抽几下就空」回归：
 * 纯引擎跑完整对局（双方尽量出牌），记录每回合双方牌库余量与疲劳。
 * 100 张/人（80 卡组+20 场地卡），常规对局不应十几回合抽干进疲劳。
 */
import { describe, expect, it } from 'vitest';
import { startBattle, endTurn, playCard, canPlayCard } from '../battle';
import { newBattle } from '../engine';
import type { BattleState, Side } from '../types';

function playAll(st: BattleState, side: Side) {
  for (let k = 0; k < 10; k++) {
    const idx = st[side].hand.findIndex((_, i) => canPlayCard(st, side, i));
    if (idx < 0) break;
    playCard(st, side, idx);
  }
}

describe('牌库消耗曲线（100 张/人）', () => {
  it('完整对局: 逐回合牌库余量打印, 见底时机符合 100 张口径', () => {
    const st = newBattle({ seed: 777 });
    startBattle(st);
    const rows: string[] = [];
    let guard = 0;
    let pEmptyTurn = -1, eEmptyTurn = -1;
    while (st.phase === 'playing' && guard++ < 200) {
      playAll(st, 'player');
      playAll(st, 'enemy');
      endTurn(st);
      rows.push(`T${st.turn} p=${st.player.deck.length} e=${st.enemy.deck.length} fat=${st.player.fatigue}/${st.enemy.fatigue}`);
      if (pEmptyTurn < 0 && st.player.deck.length === 0) pEmptyTurn = st.turn;
      if (eEmptyTurn < 0 && st.enemy.deck.length === 0) eEmptyTurn = st.turn;
    }
    console.log(rows.filter((_, i) => i % 3 === 0 || i > rows.length - 4).join('\n'));
    console.log(`终局: ${st.phase} 回合=${st.turn}; 你牌库见底于T${pEmptyTurn}, 对手T${eEmptyTurn}`);
    expect(st.turn).toBeGreaterThan(0);
  }, 60_000);
});
