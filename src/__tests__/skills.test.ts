import { describe, it, expect } from 'vitest';
import { newBattle, CARD_BY_ID, ALL_CARDS } from '../engine';

/** 测试卡注册进 CARD_BY_ID（fireSkills 按 cardId 查技能） */
function reg(def: CardDef): CardDef { CARD_BY_ID.set(def.id, def); return def; }
import { playCard, attack, endTurn, startBattle } from '../battle';
import { fireSkills, availableFusions, doFusion, FUSIONS, resetSkillTurn } from '../skills';
import { makeMinion } from '../effects';
import { aiTakeTurn } from '../ai';
import type { CardDef } from '../types';
import type { Skill } from '../skills';
import cardsJson from '../data_cards.json';

/** 造一张带技能的测试卡（不进卡池，直接塞手牌/场上） */
function skCard(id: string, skill: Skill, p: Partial<CardDef> = {}): CardDef {
  const def = {
    id, name: id, desc: '', type: 'Monster', rarity: 'Common',
    cost: 1, attack: 2, health: 3, spellEffect: 'None', effectValue: 0,
    battlecryEffect: 'None', battlecryValue: 0, deathrattleEffect: 'None', deathrattleValue: 0,
    keywords: [], trapTrigger: 'None', trapThreshold: 0, isToken: false, isStarter: false,
    tokenCount: 1, folder: '', tokensToSpawn: [], targetEnvironment: null, skill, ...p,
  } as CardDef;
  return reg(def);
}
/** 直接放一个带技能角色上场（绕过出牌，便于单测挂点） */
function putOnBoard(st: any, side: 'player' | 'enemy', def: CardDef) {
  const m = makeMinion(def);
  m.canAttack = true;
  st[side].board.push(m);
  return m;
}

describe('数据完整性：每张卡都有技能', () => {
  it('全部非 token 卡都有 skill 且 text 非空', () => {
    const cards = cardsJson as unknown as CardDef[];
    const bad = cards.filter(c => !c.isToken && (!c.skill || !c.skill.text));
    expect(bad.map(c => c.id)).toEqual([]);
  });
  it('融合体是 token（不进卡池/收藏），且都有技能', () => {
    for (const f of FUSIONS) {
      const def = CARD_BY_ID.get(f.id)!;
      expect(def.isToken).toBe(true);
      expect(def.skill).toBeTruthy();
    }
  });
  it('强度分布：大多数弱（数值≤2），强技能（≥3或全体2伤）占比 < 15%', () => {
    const cards = (cardsJson as unknown as CardDef[]).filter(c => c.skill);
    const strong = cards.filter(c => {
      const e = c.skill!.effect as any;
      if (e.k === 'damageAllEnemies') return e.v >= 2;
      if (typeof e.v === 'number') return e.v >= 3;
      if (e.k === 'buffSelf') return (e.atk ?? 0) + (e.hp ?? 0) >= 3;
      if (e.k === 'buffAllies') return (e.atk ?? 0) + (e.hp ?? 0) >= 2;
      return false;
    });
    expect(strong.length / cards.length).toBeLessThan(0.15);
    expect(strong.length).toBeGreaterThan(0); // 极少数强卡存在
  });
});

describe('条件触发（三国杀式）', () => {
  it('条件不满足不发动：手牌≤1 才抽牌', () => {
    const st = newBattle({ seed: 7 }); startBattle(st);
    const def = skCard('T_Draw', { trigger: 'turnStart', cond: { c: 'handCount', op: '<=', v: 1 }, effect: { k: 'draw', v: 1 }, text: 't' });
    putOnBoard(st, 'player', def);
    st.player.hand = [skCard('filler', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }), skCard('f2', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' })];
    const before = st.player.hand.length;
    expect(fireSkills(st, 'player', 'turnStart')).toBe(0);
    expect(st.player.hand.length).toBe(before);
    st.player.hand = st.player.hand.slice(0, 1);
    expect(fireSkills(st, 'player', 'turnStart')).toBe(1);
    expect(st.player.hand.length).toBe(2);
  });
  it('onKill：击杀才 +1攻，没杀不加', () => {
    const st = newBattle({ seed: 8 }); startBattle(st);
    const killer = putOnBoard(st, 'player', skCard('T_Kill', { trigger: 'onKill', effect: { k: 'buffSelf', atk: 1, hp: 0 }, text: 't' }, { attack: 5, health: 5 }));
    putOnBoard(st, 'enemy', skCard('victim', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }, { attack: 0, health: 1 }));
    attack(st, 'player', 0, 0);
    expect(killer.attack).toBe(6);
    // 第二刀打厚血目标：不触发
    putOnBoard(st, 'enemy', skCard('tank', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }, { attack: 0, health: 9 }));
    killer.canAttack = true; killer.hasAttackedThisTurn = false;
    attack(st, 'player', 0, 0);
    expect(killer.attack).toBe(6);
  });
  it('onDamaged + selfHpBelow：受伤且残血才发动', () => {
    const st = newBattle({ seed: 9 }); startBattle(st);
    const m = putOnBoard(st, 'player', skCard('T_Hurt', { trigger: 'onDamaged', cond: { c: 'selfHpBelow', v: 2 }, effect: { k: 'buffSelf', atk: 1, hp: 0 }, text: 't' }, { attack: 1, health: 5 }));
    putOnBoard(st, 'enemy', skCard('poker', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }, { attack: 2, health: 9 }));
    st.enemy.board[0].canAttack = true;
    st.activeSide = 'enemy';
    attack(st, 'enemy', 0, 0); // 5-2=3 > 2 → 不发动
    expect(m.attack).toBe(1);
    st.enemy.board[0].canAttack = true; st.enemy.board[0].hasAttackedThisTurn = false;
    attack(st, 'enemy', 0, 0); // 3-2=1 ≤ 2 → 发动
    expect(m.attack).toBe(2);
  });
  it('onHeroDamaged：分身被打才触发（打角色不触发）', () => {
    const st = newBattle({ seed: 10 }); startBattle(st);
    putOnBoard(st, 'player', skCard('T_Guard', { trigger: 'onHeroDamaged', effect: { k: 'healHero', v: 2 }, text: 't' }));
    const foe = putOnBoard(st, 'enemy', skCard('raider', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }, { attack: 4, health: 9 }));
    foe.canAttack = true; st.activeSide = 'enemy';
    st.player.health = 20;
    attack(st, 'enemy', 0, 'hero');
    expect(st.player.health).toBe(18); // 20-4+2
  });
  it('onEnemyPlay + playedCostAbove：敌打出≥5费才触发', () => {
    const st = newBattle({ seed: 11 }); startBattle(st);
    putOnBoard(st, 'player', skCard('T_Watch', { trigger: 'onEnemyPlay', cond: { c: 'playedCostAbove', v: 5 }, effect: { k: 'damageEnemyHero', v: 1 }, text: 't' }));
    st.enemy.mana = 10;
    st.enemy.hand = [skCard('cheap', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }, { cost: 2 })];
    st.activeSide = 'enemy';
    playCard(st, 'enemy', 0);
    expect(st.enemy.health).toBe(20);
    st.enemy.hand = [skCard('big', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }, { cost: 6 })];
    playCard(st, 'enemy', 0);
    expect(st.enemy.health).toBe(19);
  });
  it('每回合限 1 次（perTurn 默认），beginTurn 重置', () => {
    const st = newBattle({ seed: 12 }); startBattle(st);
    const m = putOnBoard(st, 'player', skCard('T_Once', { trigger: 'onAttack', effect: { k: 'buffSelf', atk: 1, hp: 0 }, text: 't' }, { attack: 1, health: 9 }));
    putOnBoard(st, 'enemy', skCard('dummy', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }, { attack: 0, health: 99 }));
    attack(st, 'player', 0, 0);
    expect(m.attack).toBe(2);
    m.canAttack = true; m.hasAttackedThisTurn = false;
    attack(st, 'player', 0, 0);
    expect(m.attack).toBe(2); // 本回合已发动过
    endTurn(st); endTurn(st); // 转回玩家回合 → 重置
    m.canAttack = true; m.hasAttackedThisTurn = false;
    attack(st, 'player', 0, 0);
    expect(m.attack).toBe(3);
  });
  it('法术 onPlay 追加效果随出牌结算', () => {
    const st = newBattle({ seed: 13 }); startBattle(st);
    st.player.mana = 5;
    const spell = skCard('T_Spell', { trigger: 'onPlay', effect: { k: 'healHero', v: 2 }, text: 't' }, { type: 'Spell', cost: 1, attack: 0, health: 0, spellEffect: 'DamageEnemy5', effectValue: 3 } as any);
    st.player.hand = [spell];
    st.player.health = 15;
    playCard(st, 'player', 0);
    expect(st.enemy.health).toBe(17); // 法术本体 3 伤
    expect(st.player.health).toBe(17); // 技能追加奶 2
  });
});

describe('合体召唤（游戏王式）', () => {
  function fusionSetup(seed = 21) {
    const st = newBattle({ seed }); startBattle(st);
    putOnBoard(st, 'player', CARD_BY_ID.get('Avatar_Stand_In')!);
    putOnBoard(st, 'player', CARD_BY_ID.get('Avatar_Long_Take')!);
    return st;
  }
  it('素材齐 → availableFusions 给出配方；缺一不给', () => {
    const st = fusionSetup();
    const avail = availableFusions(st, 'player');
    expect(avail.map(a => a.recipe.id)).toContain('Fusion_Twin_Moon');
    st.player.board.pop();
    expect(availableFusions(st, 'player').map(a => a.recipe.id)).not.toContain('Fusion_Twin_Moon');
  });
  it('合体：两素材离场（不触亡语）、融合体进场、不花法力、当回合可攻击', () => {
    const st = fusionSetup();
    st.player.mana = 0;
    const ok = doFusion(st, 'player', 'Fusion_Twin_Moon');
    expect(ok).toBe(true);
    expect(st.player.board.length).toBe(1);
    const f = st.player.board[0];
    expect(f.cardId).toBe('Fusion_Twin_Moon');
    expect(f.canAttack).toBe(true);
    expect(st.player.mana).toBe(0);
    expect(st.log.some(l => l.text.includes('合体召唤'))).toBe(true);
  });
  it('非己方回合不能合体；素材不在场不能合体', () => {
    const st = fusionSetup();
    st.activeSide = 'enemy';
    expect(doFusion(st, 'player', 'Fusion_Twin_Moon')).toBe(false);
    st.activeSide = 'player';
    st.player.board = [];
    expect(doFusion(st, 'player', 'Fusion_Twin_Moon')).toBe(false);
  });
  it('融合体技能生效：双月同天 onHeroDamaged 奶2', () => {
    const st = fusionSetup();
    doFusion(st, 'player', 'Fusion_Twin_Moon');
    st.player.board[0].keywords = []; // 单测技能挂点：去掉嘲讽/护盾，让直打成立
    const raider = putOnBoard(st, 'enemy', skCard('r2', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }, { attack: 5, health: 9 }));
    raider.canAttack = true; st.activeSide = 'enemy';
    st.player.health = 20;
    attack(st, 'enemy', 0, 'hero');
    expect(st.player.health).toBe(17); // 20-5+2
  });
  it('AI 会主动合体', () => {
    const st = newBattle({ seed: 22 }); startBattle(st);
    putOnBoard(st, 'enemy', CARD_BY_ID.get('Avatar_Writer')!);
    putOnBoard(st, 'enemy', CARD_BY_ID.get('Avatar_Stunt')!);
    st.activeSide = 'enemy';
    aiTakeTurn(st, 'enemy');
    expect(st.enemy.board.some(m => m.cardId === 'Fusion_Starforge')).toBe(true);
  });
});

describe('真实卡技能冒烟（抽 3 张分身实卡走引擎）', () => {
  it('衍月·溯流少女 攻击分身时 +1攻', () => {
    const st = newBattle({ seed: 31 }); startBattle(st);
    const def = CARD_BY_ID.get('Avatar_Long_Take')!;
    const m = putOnBoard(st, 'player', def);
    m.canAttack = true;
    const base = m.attack;
    attack(st, 'player', 0, 'hero');
    expect(m.attack).toBe(base + 1);
  });
  it('衍月·引力织者 友方死亡 +1/+1', () => {
    const st = newBattle({ seed: 32 }); startBattle(st);
    const g = putOnBoard(st, 'player', CARD_BY_ID.get('Avatar_Gaffer')!);
    putOnBoard(st, 'player', skCard('sac', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }, { attack: 0, health: 1 }));
    const killer = putOnBoard(st, 'enemy', skCard('k2', { trigger: 'onPlay', effect: { k: 'healHero', v: 0 }, text: '' }, { attack: 5, health: 9 }));
    killer.canAttack = true; st.activeSide = 'enemy';
    const a0 = g.attack, h0 = g.health;
    attack(st, 'enemy', 0, 1); // 杀 sac → onAllyDeath
    expect(g.attack).toBe(a0 + 1);
    expect(g.health).toBe(h0 + 1);
  });
});
