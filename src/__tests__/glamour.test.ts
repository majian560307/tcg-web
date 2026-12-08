/**
 * 华丽层测试：aiStep 分步与 aiTakeTurn 整段语义一致；程序化卡面确定性与类型覆盖。
 * fx.ts 的 DOM/音频部分不做单测（浏览器 E2E 验证），只测纯逻辑。
 */
import { describe, it, expect } from 'vitest';
import { newBattle } from '../engine';
import { startBattle } from '../battle';
import { aiTakeTurn, aiStep } from '../ai';
import { cardArtSVG } from '../art';
import { COLLECTIBLE } from '../meta';
import type { BattleState } from '../types';

function fingerprint(st: BattleState): string {
  const side = (s: 'player' | 'enemy') => {
    const p = st[s];
    return [
      p.health, p.mana, p.manaCrystals, p.hand.map(c => c.id).join(','),
      p.board.map(m => `${m.cardId}:${m.attack}/${m.health}:${m.canAttack ? 1 : 0}`).join(','),
      p.traps.map(t => t.name).join(','), p.deck.length, p.fatigue,
    ].join('|');
  };
  return [st.turn, st.activeSide, st.phase, side('player'), side('enemy')].join('||');
}

describe('aiStep 分步 ≡ aiTakeTurn 整段', () => {
  for (const seed of [1, 7, 42, 999, 20261208]) {
    it(`seed=${seed} 终局指纹一致`, () => {
      const mk = () => {
        const st = newBattle({ seed });
        startBattle(st);
        return st;
      };
      const a = mk(), b = mk();
      aiTakeTurn(a, 'player');
      let guard = 0;
      while (guard++ < 60 && st_active(b)) {
        if (!aiStep(b, 'player')) break;
      }
      expect(fingerprint(b)).toBe(fingerprint(a));
    });
  }
});
function st_active(st: BattleState) { return st.phase === 'playing' && st.activeSide === 'player'; }

describe('程序化卡面', () => {
  it('同一张卡输出稳定（确定性）', () => {
    const c = COLLECTIBLE[0];
    expect(cardArtSVG(c)).toBe(cardArtSVG(c));
  });
  it('不同卡图案不同', () => {
    const s = new Set(COLLECTIBLE.slice(0, 30).map(c => cardArtSVG(c)));
    expect(s.size).toBeGreaterThan(20);
  });
  it('全部卡都能生成合法 SVG（类型全覆盖）', () => {
    for (const c of COLLECTIBLE) {
      const svg = cardArtSVG(c);
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg.endsWith('</svg>')).toBe(true);
      expect(svg).toContain('viewBox="0 0 100 100"');
    }
  });
  it('传说卡带双弧装饰', () => {
    const leg = COLLECTIBLE.find(c => c.rarity === 'Legendary');
    if (leg) expect(cardArtSVG(leg)).toContain('#ffb02e');
  });
});