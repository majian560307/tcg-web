/**
 * meta 层单测：新手礼盒 / 开包保底与粉尘 / 合成分解 / 构筑校验 / 电影院联动幂等
 */
import { describe, it, expect } from 'vitest';
import {
  COLLECTIBLE, PACK_SIZE, PACK_COST, DECK_SIZE, MAX_COPIES, CRAFT_COST, DISCARD_GAIN,
  emptySave, grantNewbieGift, openPack, canOpenPack, craft, disenchant,
  checkDeck, redeemCinemaCode, recordMatch,
} from '../meta';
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
  it('每包 PACK_SIZE 张、扣 PACK_COST 金币、首张必为稀有及以上', () => {
    let s = { ...emptySave(), gold: 10000 };
    for (let i = 0; i < 30; i++) {
      const r = openPack(s, Math.random);
      expect(r.cards).toHaveLength(PACK_SIZE);
      expect(r.goldSpent).toBe(PACK_COST);
      expect(r.save.gold).toBe(s.gold - PACK_COST);
      expect(['Rare', 'Epic', 'Legendary']).toContain(r.cards[0].rarity);
      s = r.save;
    }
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
    expect(r.errors.join()).toContain('20');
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
  it('有效码发卡且幂等', () => {
    const s = emptySave();
    const r = redeemCinemaCode(s, 'cinema-debut'); // 大小写不敏感
    expect(r.ok).toBe(true);
    expect(r.cards.length).toBeGreaterThan(0);
    expect(r.save.collection['Solarius_the_Radiant']).toBe(1);
    const again = redeemCinemaCode(r.save, 'CINEMA-DEBUT');
    expect(again.ok).toBe(false);
    expect(again.msg).toContain('已领取');
  });
  it('无效码不改动存档', () => {
    const s = emptySave();
    const r = redeemCinemaCode(s, 'NOPE');
    expect(r.ok).toBe(false);
    expect(r.save).toBe(s);
  });
});

describe('对战结算', () => {
  it('胜利 +金币 +胜场，失败只记负场', () => {
    const s = { ...emptySave(), gold: 0 };
    const w = recordMatch(s, true);
    expect(w.gold).toBeGreaterThan(0);
    expect(w.wins).toBe(1);
    const l = recordMatch(w, false);
    expect(l.gold).toBe(w.gold);
    expect(l.losses).toBe(1);
  });
});
