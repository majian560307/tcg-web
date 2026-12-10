/**
 * meta 层单测：新手礼盒 / 开包保底与粉尘 / 合成分解 / 构筑校验 / 电影院联动幂等
 */
import { describe, it, expect } from 'vitest';
import {
  COLLECTIBLE, GACHA_POOL, PACK_SIZE, PACK_COST, DECK_SIZE, FIELD_SIZE, MAX_COPIES, CRAFT_COST, DISCARD_GAIN,
  WIN_GOLD, LOSS_GOLD, PITY_EPIC, PITY_GOLD,
  emptySave, grantNewbieGift, openPack, canOpenPack, craft, disenchant,
  checkDeck, redeemCinemaCode, recordMatch, isCinemaCard, CINEMA_GRANTS,
  VENUES, venueCards, OPPONENTS, deckFromIds,
} from '../meta';
import { envById, newBattle, buildDeck, ALL_CARDS } from '../engine';
import { makeRng } from '../engine';

describe('新手礼盒', () => {
  it('发放后收藏内可组满 20 张且构筑合法', () => {
    const s = grantNewbieGift(emptySave(), makeRng(42));
    expect(s.onboarded).toBe(true);
    expect(s.deck).toHaveLength(DECK_SIZE);
    expect(checkDeck(s.deck, s.collection).ok).toBe(true);
    expect(s.gold).toBeGreaterThanOrEqual(PACK_COST);
    expect(s.dust).toBeGreaterThan(0);
  });
  it('幂等：二次调用不重复发', () => {
    const s1 = grantNewbieGift(emptySave(), makeRng(1));
    const s2 = grantNewbieGift(s1, makeRng(2));
    expect(s2).toBe(s1); // 原样返回
  });
});

describe('开包', () => {
  it('每包 PACK_SIZE 张、扣 PACK_COST 碎片、张数累计到 pulls', () => {
    let s = { ...emptySave(), gold: 10000 };
    for (let i = 0; i < 30; i++) {
      const r = openPack(s, Math.random);
      expect(r.cards).toHaveLength(PACK_SIZE);
      expect(r.goldSpent).toBe(PACK_COST);
      expect(r.save.gold).toBe(s.gold - PACK_COST);
      expect(r.save.pulls).toBe(s.pulls + PACK_SIZE);
      s = r.save;
    }
  });

  it('保底：rng 全出最低档时，第 100 抽必出紫（Epic）', () => {
    // rng 恒为 0 → 权重表的第一个（Common），没有保底就永远出不了紫
    const zero = () => 0;
    let s = { ...emptySave(), gold: PACK_COST * 200 };
    let epicAt = 0, pulls = 0;
    for (let i = 0; i < 20; i++) {
      const r = openPack(s, zero);
      for (const c of r.cards) {
        pulls++;
        if (!epicAt && (c.rarity === 'Epic' || c.rarity === 'Legendary')) epicAt = pulls;
      }
      s = r.save;
    }
    expect(epicAt).toBe(PITY_EPIC); // 正好第 100 张，不多不少
    expect(s.pityEpic).toBe(0); // 第 100 张刚清零，20 包正好停在那一刻
  });

  it('保底：rng 全出最低档时，第 1000 抽必出金（Legendary）', () => {
    const zero = () => 0;
    let s = { ...emptySave(), gold: PACK_COST * 400 };
    let goldAt = 0, pulls = 0;
    for (let i = 0; i < 200 && !goldAt; i++) {
      const r = openPack(s, zero);
      for (const c of r.cards) {
        pulls++;
        if (!goldAt && c.rarity === 'Legendary') goldAt = pulls;
      }
      s = r.save;
    }
    expect(goldAt).toBe(PITY_GOLD);
    expect(s.pityGold).toBe(0);
  });

  it('隐藏卡（Mythic）不进抽卡池，且比金卡高一档', () => {
    expect(GACHA_POOL.some((c) => isCinemaCard(c))).toBe(false);
    expect(GACHA_POOL.some((c) => c.rarity === 'Mythic')).toBe(false);
    const hidden = COLLECTIBLE.filter(isCinemaCard);
    expect(hidden.length).toBeGreaterThan(0);
    for (const c of hidden) expect(c.rarity).toBe('Mythic');
    // 抽卡能出的最高档只能是 Legendary
    const s = { ...emptySave(), gold: PACK_COST * 60 };
    let st = s;
    for (let i = 0; i < 60; i++) {
      const r = openPack(st, Math.random);
      for (const c of r.cards) expect(['Common', 'Uncommon', 'Rare', 'Epic', 'Legendary']).toContain(c.rarity);
      st = r.save;
    }
  });

  it('隐藏卡不可合成、不可分解', () => {
    const hidden = COLLECTIBLE.find(isCinemaCard)!;
    const s = { ...emptySave(), dust: 99999, collection: { [hidden.id]: 1 } };
    expect(craft(s, hidden.id).ok).toBe(false);
    expect(disenchant(s, hidden.id).ok).toBe(false);
  });
  it('重复卡转粉尘、新卡入收藏', () => {
    let s = { ...emptySave(), gold: 100000 };
    let sawDup = false, sawNew = false;
    for (let i = 0; i < 80 && !(sawDup && sawNew); i++) {
      const r = openPack(s, Math.random);
      for (const c of r.cards) { if (c.duplicate) { sawDup = true; expect(c.dustRefund).toBe(DISCARD_GAIN[c.rarity]); } else sawNew = true; }
      s = r.save;
    }
    expect(sawNew).toBe(true);
    // 收集到满份数后必然出现重复→返尘
    let dupPack = 0;
    while (!sawDup && dupPack < 400) { const r = openPack(s, Math.random); sawDup = r.cards.some(c => c.duplicate); s = r.save; dupPack++; }
    expect(sawDup).toBe(true);
  });
  it('金币不足由 canOpenPack 拦住', () => {
    const s = { ...emptySave(), gold: PACK_COST - 1 };
    expect(canOpenPack(s)).toBe(false);
  });
});

describe('合成与分解', () => {
  it('粉尘不足合成失败；足额后收藏+1 扣对应粉尘', () => {
    const s0 = { ...emptySave(), gold: 0, dust: CRAFT_COST.Legendary - 1 };
    const leg = COLLECTIBLE.find(c => c.rarity === 'Legendary')!;
    const bad = craft(s0, leg.id);
    expect(bad.ok).toBe(false);
    const good = craft({ ...s0, dust: CRAFT_COST.Legendary }, leg.id);
    expect(good.ok).toBe(true);
    expect(good.save.collection[leg.id]).toBe(1);
    expect(good.save.dust).toBe(0);
  });
  it('满 MAX_COPIES 再合成提示先分解；分解回收 DISCARD_GAIN', () => {
    const c0 = COLLECTIBLE.find(c => c.rarity === 'Common')!;
    const owned = { ...emptySave(), collection: { [c0.id]: MAX_COPIES }, dust: 0 };
    expect(craft(owned, c0.id).ok).toBe(false);
    const d = disenchant(owned, c0.id);
    expect(d.ok).toBe(true);
    expect(d.save.collection[c0.id]).toBe(MAX_COPIES - 1);
    expect(d.save.dust).toBe(DISCARD_GAIN.Common);
  });
});

describe('构筑校验', () => {
  const deckIds = grantNewbieGift(emptySave(), makeRng(7)).deck;
  it('张数不足报错', () => {
    const r = checkDeck(deckIds.slice(0, 10), grantNewbieGift(emptySave(), makeRng(7)).collection);
    expect(r.ok).toBe(false);
    expect(r.errors.join()).toContain(`${DECK_SIZE}`);
  });
  it('超收藏份数报错', () => {
    const s = { collection: { [deckIds[0]]: 1 } };
    const deck = [deckIds[0], deckIds[0], ...deckIds.slice(1, DECK_SIZE)];
    // 保证该卡被用 2 份而收藏只有 1
    deck[1] = deckIds[0];
    const r = checkDeck(deck, s.collection);
    expect(r.ok).toBe(false);
    expect(r.errors.some(e => e.includes('收藏'))).toBe(true);
  });
  it('合法构筑通过', () => {
    const s = grantNewbieGift(emptySave(), makeRng(7));
    expect(checkDeck(s.deck, s.collection).ok).toBe(true);
  });
});

describe('平行宇宙电影院联动', () => {
  it('有效成就码发卡且幂等', () => {
    const s = emptySave();
    const code = Object.keys(CINEMA_GRANTS)[0].toLowerCase(); // 大小写不敏感
    const r = redeemCinemaCode(s, code);
    expect(r.ok).toBe(true);
    expect(r.cards.length).toBe(1); // 一码一片一卡
    expect(r.save.collection[CINEMA_GRANTS[code.toUpperCase()][0]]).toBe(1);
    const again = redeemCinemaCode(r.save, code.toUpperCase());
    expect(again.ok).toBe(false);
    expect(again.msg).toContain('已领取');
  });
  it('无效码不改动存档', () => {
    const s = emptySave();
    const r = redeemCinemaCode(s, 'NOPE');
    expect(r.ok).toBe(false);
    expect(r.save).toBe(s);
  });
  it('隐藏卡不进抽卡池与随机卡组', () => {
    expect(COLLECTIBLE.some(c => isCinemaCard(c))).toBe(true);   // 收藏可见
    const rng = makeRng(3);
    for (let i = 0; i < 30; i++) {
      const deck = buildDeck(ALL_CARDS, DECK_SIZE, rng);
      expect(deck.every(c => !isCinemaCard(c))).toBe(true);      // 但不 random 进卡组
    }
  });
});

describe('场地与 100 张进场规模', () => {
  it('每个场地都正好配 FIELD_SIZE 张场地卡，且 id 全合法', () => {
    for (const v of VENUES) {
      expect(v.cards.length).toBe(FIELD_SIZE);
      const cards = venueCards(v);
      expect(cards.length).toBe(FIELD_SIZE);
      expect(new Set(cards.map((c) => c.id)).size).toBeGreaterThan(8); // 不能是垃圾单卡堆
    }
  });
  it('场地 id 与环境表对齐（环境效果可生效）', () => {
    for (const v of VENUES) expect(envById(v.id)).not.toBeNull();
  });
  it('一场对局进场 = 卡组80 + 场地20 = 100/方，双方场地卡相同', () => {
    const v = VENUES[0];
    const field = venueCards(v);
    const pDeck = deckFromIds(grantNewbieGift(emptySave(), makeRng(3)).deck);
    const eDeck = deckFromIds(OPPONENTS[0].deck);
    const st = newBattle({ seed: 1, playerDeck: pDeck, enemyDeck: eDeck, environment: v.id, fieldCards: field });
    expect(st.player.deck.length).toBe(DECK_SIZE + FIELD_SIZE);
    expect(st.enemy.deck.length).toBe(DECK_SIZE + FIELD_SIZE);
    expect(st.environment).toBe(v.id);
    // 场地卡双方各得完整一份：局内该id出现数 = 卡组自带同名 + 场地20（按 id 集合算，卡组可能与场地撞名）
    const fieldIds = new Set(field.map((c) => c.id));
    const baseP = pDeck.filter((c) => fieldIds.has(c.id)).length;
    const baseE = eDeck.filter((c) => fieldIds.has(c.id)).length;
    const pField = st.player.deck.filter((c) => fieldIds.has(c.id)).length;
    const eField = st.enemy.deck.filter((c) => fieldIds.has(c.id)).length;
    expect(pField).toBe(baseP + FIELD_SIZE);
    expect(eField).toBe(baseE + FIELD_SIZE);
  });
  it('洗牌确定性：同 seed 牌序稳定', () => {
    const mk = () => {
      const v = VENUES[1];
      return newBattle({ seed: 42, environment: v.id, fieldCards: venueCards(v) }).player.deck.slice(0, 12).map((c) => c.id);
    };
    expect(mk()).toEqual(mk());
  });
});

describe('对战结算', () => {
  it('胜利 +WIN_GOLD、失败 +LOSS_GOLD（安慰半额）', () => {
    const s = { ...emptySave(), gold: 0 };
    const w = recordMatch(s, true);
    expect(w.gold).toBe(WIN_GOLD);
    expect(w.wins).toBe(1);
    expect(w.losses).toBe(0);
    const l = recordMatch(w, false);
    expect(l.gold).toBe(WIN_GOLD + LOSS_GOLD);
    expect(l.losses).toBe(1);
  });

  it('带 rec 时落盘复盘记录：最新在前、上限 20、日志截尾 40 条', () => {
    let s = emptySave();
    for (let i = 0; i < 25; i++) {
      s = recordMatch(s, i % 2 === 0, { opp: 'op' + i, turns: 5, log: Array.from({ length: 50 }, (_, j) => ({ side: 'system', text: 'x' + j })) });
    }
    expect(s.history.length).toBe(20);
    expect(s.history[0].opp).toBe('op24'); // 最新在前
    expect(s.history[0].log.length).toBe(40);
    expect(s.history[0].won).toBe(true);
    expect(s.history[1].won).toBe(false);
  });
});
