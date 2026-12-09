/**
 * frozen-draw.test.ts — 「静默宇宙抽牌停摆」回归（2026-12-09）：
 * 旧规则 cardDrawReduction:1 把每回合 1 抽掐成 0，双方第 9 回合牌库仍 97/97，
 * 对局停摆、手上只出不进，用户体感「卡池空了没卡抽」。
 * 现规则：减抽 1 = 每 2 回合抽 1 张（双方错开）。
 */
import { describe, expect, it } from 'vitest';
import { startBattle, endTurn, playCard, canPlayCard } from '../battle';
import { newBattle } from '../engine';
import type { BattleState } from '../types';

describe('静默宇宙减抽不再掐死抽牌', () => {
  it('20 回合内双方牌库各至少掉 8 张（旧规则=纹丝不动）', () => {
    const st0 = newBattle({ seed: 4242, environment: 'Arctic' });
    startBattle(st0);
    const st = st0 as unknown as BattleState;
    const p0 = st.player.deck.length;
    const e0 = st.enemy.deck.length;
    let guard = 0;
    while (st.phase === 'playing' && st.turn <= 20 && guard++ < 80) {
      for (let i = 0; i < 3; i++) {
        const idx = st.player.hand.findIndex((_, j) => canPlayCard(st, 'player', j));
        if (idx < 0) break;
        playCard(st, 'player', idx);
      }
      endTurn(st);
      if (st.phase !== 'playing') break;
      for (let i = 0; i < 3; i++) {
        const idx = st.enemy.hand.findIndex((_, j) => canPlayCard(st, 'enemy', j));
        if (idx < 0) break;
        playCard(st, 'enemy', idx);
      }
      endTurn(st);
    }
    const pDrained = p0 - st.player.deck.length;
    const eDrained = e0 - st.enemy.deck.length;
    console.log(`静默宇宙 T${st.turn}: 你抽掉${pDrained}张, 对手抽掉${eDrained}张`);
    expect(pDrained).toBeGreaterThanOrEqual(8);
    expect(eDrained).toBeGreaterThanOrEqual(8);
  }, 30_000);

  it('MAX_HAND=10：满手烧牌线放宽（100 张盘子下 5 张太紧）', async () => {
    const { CONST } = await import('../types');
    expect(CONST.MAX_HAND).toBe(10);
  });
});
