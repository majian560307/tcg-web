/**
 * AI 对手预设牌库的结构合法性：20 张、同名≤2、卡 id 全部存在、引擎能开局。
 */
import { describe, it, expect } from 'vitest';
import { OPPONENTS, MAX_COPIES, DECK_SIZE } from '../meta';
import { CARD_BY_ID, newBattle } from '../engine';
import { startBattle } from '../battle';
import { aiTakeTurn } from '../ai';

describe('AI 对手预设牌库', () => {
  for (const opp of OPPONENTS) {
    it(`「${opp.name}」牌库合法（${DECK_SIZE}张/同名≤${MAX_COPIES}/id 均存在）`, () => {
      expect(opp.deck.length).toBe(DECK_SIZE);
      for (const id of opp.deck) expect(CARD_BY_ID.has(id)).toBe(true);
      const cnt: Record<string, number> = {};
      for (const id of opp.deck) cnt[id] = (cnt[id] ?? 0) + 1;
      expect(Math.max(...Object.values(cnt))).toBeLessThanOrEqual(MAX_COPIES);
    });
  }
  it('三副牌库主题不同（两两重合 < 90%）', () => {
    for (let i = 0; i < OPPONENTS.length; i++)
      for (let j = i + 1; j < OPPONENTS.length; j++) {
        const a = new Set(OPPONENTS[i].deck);
        const overlap = OPPONENTS[j].deck.filter((d) => a.has(d)).length / OPPONENTS[j].deck.length;
        expect(overlap).toBeLessThan(0.9);
      }
  });
  it('任意对手预设可用新卡注入开局并跑通前几回合', () => {
    for (const opp of OPPONENTS) {
      const st = newBattle({ seed: 99, enemyDeck: opp.deck.map((id) => CARD_BY_ID.get(id)!) });
      startBattle(st);
      for (let i = 0; i < 6 && st.phase === 'playing'; i++) {
        aiTakeTurn(st, 'player'); // 双 AI 互殴纯冒烟
        if (st.phase === 'playing') aiTakeTurn(st, 'enemy');
      }
      expect(['playing', 'won', 'lost', 'draw']).toContain(st.phase);
    }
  });
});
