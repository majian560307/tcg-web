import { describe, it, expect } from 'vitest';
import { newBattle, makeRng } from '../engine';
import { playCard, attack, endTurn, triggerTraps, startBattle } from '../battle';
import { makeMinion } from '../effects';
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

describe('回合与资源', () => {
  it('起手 3 张 + 回合抽 1 = 4 张，回合 1 有 1 水晶', () => {
    const st = newBattle({ seed: 42 });
    startBattle(st);
    expect(st.player.hand.length).toBe(4); // C# 712: 起手3 + 回合开始抽1
    expect(st.player.manaCrystals).toBe(1);
    expect(st.turn).toBe(1);
  });
  it('水晶每回合 +1，封顶 10', () => {
    const st = newBattle({ seed: 1 });
    startBattle(st);
    for (let i = 0; i < 12; i++) { endTurn(st); endTurn(st); }
    expect(st.player.manaCrystals).toBe(10);
  });
  it('疲劳：空牌库抽牌递增伤害', () => {
    const st = newBattle({ seed: 2 });
    startBattle(st);
    st.player.deck = [];
    st.player.hand = [];
    endTurn(st); // enemy turn
    endTurn(st); // player turn -> fatigue 1
    expect(st.player.health).toBe(19);
    endTurn(st); endTurn(st); // fatigue 2
    expect(st.player.health).toBe(17);
  });
});

describe('关键词', () => {
  it('冲锋随从当回合可攻击', () => {
    const st = newBattle({ seed: 3 });
    startBattle(st);
    st.player.mana = 5;
    st.player.hand = [card({ keywords: ['Charge'], attack: 3, health: 1, cost: 1 })];
    playCard(st, 'player', 0);
    expect(st.player.board[0].canAttack).toBe(true);
    attack(st, 'player', 0, 'hero');
    expect(st.enemy.health).toBe(17);
  });
  it('普通随从进场本回合不可攻击', () => {
    const st = newBattle({ seed: 4 });
    startBattle(st);
    st.player.mana = 5;
    st.player.hand = [card({ attack: 3 })];
    playCard(st, 'player', 0);
    expect(st.player.board[0].canAttack).toBe(false);
  });
  it('嘲讽阻挡直打英雄', () => {
    const st = newBattle({ seed: 5 });
    startBattle(st);
    st.enemy.board = [makeMinion(card({ name: '嘲讽怪', keywords: ['Taunt'], attack: 0 }))];
    st.player.board = [makeMinion(card({ name: '打手', attack: 4 }))];
    st.player.board[0].canAttack = true;
    expect(attack(st, 'player', 0, 'hero')).toBe(false);
    expect(st.enemy.health).toBe(20);
  });
  it('圣盾挡一次攻击', () => {
    const st = newBattle({ seed: 6 });
    startBattle(st);
    const shielded = makeMinion(card({ name: '盾怪', keywords: ['Shield'], attack: 0, health: 5 }));
    shielded.shieldUsed = false;
    st.enemy.board = [shielded];
    st.player.board = [makeMinion(card({ name: '打手', attack: 3 }))];
    st.player.board[0].canAttack = true;
    attack(st, 'player', 0, 0);
    expect(st.enemy.board[0].health).toBe(5); // 盾吸收了 3 点
    expect(st.enemy.board[0].keywords.includes('Shield')).toBe(false);
  });
  it('剧毒命中叠加毒层，回合末结算', () => {
    const st = newBattle({ seed: 7 });
    startBattle(st);
    const poisoner = makeMinion(card({ name: '毒牙', keywords: ['Venomous'], attack: 1 }));
    st.player.board = [poisoner];
    st.player.board[0].canAttack = true;
    st.enemy.board = [makeMinion(card({ name: '胖子', attack: 0, health: 10 }))];
    attack(st, 'player', 0, 0);
    expect(st.enemy.board[0].poisonStacks).toBe(1);
    expect(st.enemy.board[0].health).toBe(9); // 只掉攻击伤害
    endTurn(st); // 回合末毒结算 1
    const fatter = st.enemy.board.find(m => m.name === '胖子');
    expect(fatter).toBeTruthy();
    expect(fatter!.health).toBe(8); // 毒烧 1 点
  });
  it('吸血回英雄血', () => {
    const st = newBattle({ seed: 8 });
    startBattle(st);
    st.player.health = 10;
    st.player.board = [makeMinion(card({ name: '吸血 bat', keywords: ['Lifesteal'], attack: 3 }))];
    st.player.board[0].canAttack = true;
    attack(st, 'player', 0, 'hero');
    expect(st.player.health).toBe(13);
    expect(st.enemy.health).toBe(17);
  });
  it('防御方运行时眩晕则反击为 0', () => {
    const st = newBattle({ seed: 9 });
    startBattle(st);
    st.player.board = [makeMinion(card({ name: '打手', attack: 3, health: 5 }))];
    st.player.board[0].canAttack = true;
    const defender = makeMinion(card({ name: '反击怪', attack: 4, health: 9 }));
    defender.stunned = true; // 运行时眩晕：反击归零 (BM1700)
    st.enemy.board = [defender];
    attack(st, 'player', 0, 0);
    expect(st.player.board[0]?.health).toBe(5); // 没吃反击
    expect(st.enemy.board[0]?.health).toBe(6);  // 吃 3 点
  });
  it('Stun 攻击词：命中致对方眩晕，但不撤销本次反击', () => {
    const st = newBattle({ seed: 10 });
    startBattle(st);
    const atkM = makeMinion(card({ name: '晕击者', attack: 1, health: 10 }));
    atkM.keywords = ['Stun'];
    atkM.canAttack = true;
    st.player.board = [atkM];
    st.enemy.board = [makeMinion(card({ name: '胖子', attack: 3, health: 10 }))];
    attack(st, 'player', 0, 0);
    expect(st.enemy.board[0]?.stunned).toBe(true); // BM1712 命中致眩（影响后续回合）
    expect(st.enemy.board[0]?.health).toBe(9);
    // 反击在 1700 行先算（早于 1712 上眩）：守方出手时未眩 → 照旧反击 3
    expect(st.player.board[0]?.health).toBe(7);
  });
  it('运行时眩晕：点击解除但本回合不可攻击', () => {
    const st = newBattle({ seed: 10 });
    startBattle(st);
    const m = makeMinion(card({ name: '晕怪', attack: 5 }));
    m.stunned = true;
    m.canAttack = true;
    st.player.board = [m];
    expect(attack(st, 'player', 0, 'hero')).toBe(false);
    expect(st.player.board[0].stunned).toBe(false); // 解除
    expect(st.enemy.health).toBe(20);
  });
  it('复生以 1 血复活', () => {
    const st = newBattle({ seed: 11 });
    startBattle(st);
    const m = makeMinion(card({ name: '复生怪', keywords: ['Reborn'], attack: 0, health: 2 }));
    st.enemy.board = [m];
    st.player.board = [makeMinion(card({ name: '打手', attack: 9 }))];
    st.player.board[0].canAttack = true;
    attack(st, 'player', 0, 0);
    const reborn = st.enemy.board.find(x => x.name === '复生怪');
    expect(reborn).toBeTruthy();
    expect(reborn!.health).toBe(1);
  });
  it('潜行不能被指定', () => {
    const st = newBattle({ seed: 12 });
    startBattle(st);
    st.enemy.board = [makeMinion(card({ name: '潜行者', keywords: ['Stealth'], attack: 0 }))];
    st.player.board = [makeMinion(card({ name: '打手', attack: 1 }))];
    st.player.board[0].canAttack = true;
    expect(attack(st, 'player', 0, 0)).toBe(false);
  });
});

describe('法术/陷阱/环境', () => {
  it('DamageEnemy5 默认值 5 生效', () => {
    const st = newBattle({ seed: 13 });
    startBattle(st);
    st.player.mana = 5;
    st.player.hand = [card({ name: '火球', type: 'Spell', cost: 4, spellEffect: 'DamageEnemy5', effectValue: 0 })];
    playCard(st, 'player', 0);
    expect(st.enemy.health).toBe(15); // 0 -> baseVal 兜底 5
  });
  it('GainManaCrystal 本回合临时加费', () => {
    const st = newBattle({ seed: 14 });
    startBattle(st);
    st.player.mana = 0;
    st.player.hand = [card({ name: '硬币', type: 'Spell', cost: 0, spellEffect: 'GainManaCrystal', effectValue: 1 })];
    playCard(st, 'player', 0);
    expect(st.player.mana).toBe(1);
  });
  it('陷阱 EnemyTurnStart：对方回合开始时触发', () => {
    const st = newBattle({ seed: 15 });
    startBattle(st);
    st.player.traps = [{ uid: 1, cardId: 't', name: '爆炸陷阱', trigger: 'EnemyTurnStart', threshold: 0, spellEffect: 'DamageAllEnemyMinions', effectValue: 2, targetEnvironment: null }];
    st.enemy.board = [makeMinion(card({ name: '群靶', attack: 0, health: 1 }))];
    endTurn(st); // 进入 enemy 回合 -> 玩家陷阱按 C#: 对方(玩家)放的 EnemyTurnStart 在敌方开始时触发
    expect(st.player.traps.length).toBe(0);
  });
  it('火山回合末全场 1 点', () => {
    const st = newBattle({ seed: 16 });
    startBattle(st);
    st.environment = 'Vulcano';
    st.player.board = [makeMinion(card({ name: '祭品', attack: 0, health: 2 }))];
    endTurn(st);
    expect(st.player.board.length).toBe(1);
    expect(st.player.board[0].health).toBe(1);
  });
});
