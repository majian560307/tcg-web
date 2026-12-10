import { describe, it, expect } from 'vitest';
import { newBattle, CARD_BY_ID } from '../engine';
import { attack, startBattle, endTurn } from '../battle';
import { playCard } from '../battle';
import { makeMinion } from '../effects';
import type { CardDef, FxEvt, BattleState } from '../types';
import type { Skill } from '../skills';

/**
 * 演出事件回归：引擎要在技能真正发动的那一步，把语义写进 st.fxq。
 * 少了这一步，渲染层只能靠血条 diff 猜，群攻/吸血/陷阱就退化成普通跳字。
 */

function reg(def: Partial<CardDef> & { id: string }): CardDef {
  const full = {
    name: def.id, desc: '', type: 'Monster', rarity: 'Common',
    cost: 1, attack: 2, health: 3, spellEffect: 'None', effectValue: 0,
    battlecryEffect: 'None', battlecryValue: 0, deathrattleEffect: 'None', deathrattleValue: 0,
    keywords: [], trapTrigger: 'None', trapThreshold: 0, isToken: false, isStarter: false,
    tokenCount: 1, folder: '', tokensToSpawn: [], targetEnvironment: null, ...def,
  } as CardDef;
  CARD_BY_ID.set(full.id, full);
  return full;
}
const take = (st: BattleState): FxEvt[] => (st.fxq ?? []).splice(0);

describe('战斗演出事件（fxq）', () => {
  it('吸血随从打脸 → 一条 lifesteal 事件，带上受害者与实回值', () => {
    const vamp = reg({ id: 'T_VAMP', attack: 3, health: 3, keywords: ['Lifesteal'] });
    const st = newBattle({ seed: 7, playerDeck: [], enemyDeck: [] });
    startBattle(st);
    st.activeSide = 'player';
    const m = makeMinion(vamp);
    m.canAttack = true;
    st.player.board.push(m);
    take(st);
    attack(st, 'player', 0, 'hero');
    const evs = take(st);
    const ls = evs.find(e => e.t === 'lifesteal');
    expect(ls).toBeTruthy();
    // 攻击 3 点、对手满血吃满 → 实回 3（上限截断后的真值）
    expect(ls).toMatchObject({ t: 'lifesteal', side: 'player', from: 'hero', v: 3 });
  });

  it('全体伤害技能 → aoe 事件指向施法者', () => {
    const aoeSkill: Skill = { trigger: 'onAttack', text: '对所有敌人造成2点伤害。', effect: { k: 'damageAllEnemies', v: 2 } };
    const bomber = reg({ id: 'T_AOE', attack: 1, health: 4, skill: aoeSkill });
    const st = newBattle({ seed: 11, playerDeck: [], enemyDeck: [] });
    startBattle(st);
    st.activeSide = 'player';
    const m = makeMinion(bomber);
    m.canAttack = true;
    st.player.board.push(m);
    st.enemy.board.push(makeMinion(reg({ id: 'T_DUMMY', attack: 1, health: 9 })));
    take(st);
    // 技能在攻击时触发：打脸即 fireSkills
    attack(st, 'player', 0, 'hero');
    const evs = take(st);
    const aoe = evs.find(e => e.t === 'aoe');
    expect(aoe).toMatchObject({ t: 'aoe', side: 'player', v: 2 });
    expect((aoe as any).from).toBe(m.uid);
  });

  it('陷阱触发 → trap 事件带卡名', () => {
    const trapCard = reg({ id: 'T_TRAP', name: '测试陷阱', type: 'Trap', trapTrigger: 'EnemyAttacks', trapThreshold: 0 });
    const st = newBattle({ seed: 3, playerDeck: [], enemyDeck: [] });
    startBattle(st);
    st.activeSide = 'player';
    st.player.traps.push({ uid: 1, cardId: trapCard.id, name: trapCard.name, trigger: 'EnemyAttacks', threshold: 0, spellEffect: 'None', effectValue: 0, targetEnvironment: null });
    st.enemy.board.push(makeMinion(reg({ id: 'T_ATK', attack: 2, health: 5 })));
    st.enemy.board[0].canAttack = true;
    st.activeSide = 'enemy'; // 攻击入口要求当前行动方
    take(st);
    expect(attack(st, 'enemy', 0, 'hero')).toBe(true);
    const evs = take(st);
    const tr = evs.find(e => e.t === 'trap');
    expect(tr).toMatchObject({ t: 'trap', name: '测试陷阱' });
  });

  it('道具/法术打出 → spell 事件带卡面 cardId，且排在伤害事件之前（大图先出）', () => {
    const bolt = reg({ id: 'T_BOLT', name: '测试弹', type: 'Spell', cost: 1, spellEffect: 'DamageEnemy5', effectValue: 3 });
    const st = newBattle({ seed: 9, playerDeck: [], enemyDeck: [] });
    startBattle(st);
    st.activeSide = 'player';
    st.player.mana = 10;
    st.player.hand.push(bolt);
    take(st);
    expect(playCard(st, 'player', st.player.hand.length - 1)).toBe(true);
    const evs = take(st);
    const sp = evs.find(e => e.t === 'spell')!;
    expect(sp).toMatchObject({ t: 'spell', side: 'player', cardId: 'T_BOLT' });
    expect(evs.indexOf(sp)).toBe(0);   // 特写在前，伤害弹道在后
    expect(evs.some(e => e.t === 'strike')).toBe(true);
  });

  it('不产生演出的普通回合切换，队列保持空', () => {
    const st = newBattle({ seed: 5, playerDeck: [], enemyDeck: [] });
    startBattle(st);
    take(st);
    endTurn(st);
    expect(take(st).filter(e => e.t === 'lifesteal' || e.t === 'aoe' || e.t === 'trap')).toEqual([]);
  });
});
