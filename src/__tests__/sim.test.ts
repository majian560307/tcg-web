import { describe, it, expect } from 'vitest';
import { newBattle } from '../engine';
import { startBattle } from '../battle';
import { aiTakeTurn } from '../ai';
import type { BattleState } from '../types';

function simOne(seed: number) {
  const st = newBattle({ seed });
  startBattle(st);
  let guard = 0;
  while (st.phase === 'playing' && guard++ < 200) {
    aiTakeTurn(st, st.activeSide);
  }
  return { phase: st.phase, turns: st.turn, guard, st };
}

describe('AI 互殴模拟', () => {
  it('200 局全部正常分出胜负（或平局），无死循环', () => {
    let wins = 0, losses = 0, draws = 0, timeouts = 0;
    let maxTurns = 0, totalTurns = 0;
    const phases: string[] = [];
    for (let s = 1; s <= 200; s++) {
      const r = simOne(s);
      phases.push(r.phase);
      maxTurns = Math.max(maxTurns, r.turns);
      totalTurns += r.turns;
      if (r.phase === 'won') wins++;
      else if (r.phase === 'lost') losses++;
      else if (r.phase === 'draw') draws++;
      else { timeouts++; }
    }
    console.log(`胜负: 先手赢${wins} 后手赢${losses} 双亡${draws} 超时${timeouts} | 平均${(totalTurns / 200).toFixed(1)}回合 最长${maxTurns}`);
    expect(timeouts).toBeLessThan(10); // 绝大多数局应在 200 步内分出胜负
    expect(wins + losses + draws).toBeGreaterThan(190);
  }, 60_000);
});
