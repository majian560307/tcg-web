import { describe, it, expect } from 'vitest';
import { newBattle } from '../engine';
import { playCard } from '../battle';
import { makeMinion } from '../effects';
import { CARD_BY_ID } from '../engine';
import type { CardDef } from '../types';

function card(p: Partial<CardDef>): CardDef {
  return {
    id: p.id ?? 'test', name: p.name ?? '测试', desc: '', type: 'Monster', rarity: 'Common',
    cost: 0, attack: 2, health: 3, spellEffect: 'None', effectValue: 0,
    battlecryEffect: 'None', battlecryValue: 0, deathrattleEffect: 'None', deathrattleValue: 0,
    keywords: [], trapTrigger: 'None', trapThreshold: 0, isToken: false, isStarter: false,
    tokenCount: 1, folder: '', tokensToSpawn: [], targetEnvironment: null, ...p,
  };
}

describe('复现用户问题：我出牌为什么我掉血', () => {
  it('对手埋「领主陷阱」→ 我打出 ≥5 费随从 → 我英雄吃 5 点', () => {
    const trap = CARD_BY_ID.get('Overlord_Trap')!; // 按 id 找，抗世界观改名
    expect(trap.type).toBe('Trap');
    const st = newBattle({ seed: 7 });
    st.activeSide = 'player';
    st.phase = 'playing';
    // 对手场上挂着陷阱
    st.enemy.traps.push({
      uid: 1, cardId: trap.id, name: trap.name, trigger: trap.trapTrigger as any,
      threshold: trap.trapThreshold, spellEffect: trap.spellEffect, effectValue: trap.effectValue,
      targetEnvironment: trap.targetEnvironment,
    });
    const big = card({ name: '大怪', cost: 5, attack: 4, health: 4 });
    st.player.hand = [big];
    st.player.mana = 10; st.player.manaCrystals = 10;
    const hpBefore = st.player.health;
    playCard(st, 'player', 0);
    expect(st.player.health).toBe(hpBefore - 5); // 领主陷阱打脸 5
    expect(st.enemy.traps.length).toBe(0);
    const lines = st.log.map(l => l.text).join('\n');
    expect(lines).toContain(`陷阱「${trap.name}」触发`);
  });
});