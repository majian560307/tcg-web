/**
 * lab-fx.ts —— 演出预览台（dev only）
 * 摆一个和真机同几何的假战场，逐个触发大招演出，用来调粒子密度/时序/颜色。
 * 生产构建不引用本文件，不进包。
 */
import { previewFx, cacheMinionPositions, resetFxCache } from './fx';
import { pfxDebug } from './pfx';
(window as any).__fx = { previewFx, pfxDebug, cacheMinionPositions };

interface Mock { uid: number; name: string; atk: number; hp: number }
const ENEMY: Mock[] = [
  { uid: 101, name: '深渊祭司', atk: 3, hp: 7 },
  { uid: 102, name: '碎骨狂徒', atk: 5, hp: 4 },
  { uid: 103, name: '虚影术士', atk: 2, hp: 6 },
];
const MINE: Mock[] = [
  { uid: 201, name: '血裔骑士', atk: 4, hp: 8 },
  { uid: 202, name: '守夜人', atk: 2, hp: 9 },
];

function card(m: Mock): string {
  return `<div class="minion" data-uid="${m.uid}">
    <div class="nm">${m.name}</div>
    <div class="st"><span class="a">${m.atk}</span><span class="h">${m.hp}</span></div>
  </div>`;
}
function mount() {
  (document.getElementById('enemySlots') as HTMLElement).innerHTML = ENEMY.map(card).join('');
  (document.getElementById('playerSlots') as HTMLElement).innerHTML = MINE.map(card).join('');
  cacheMinionPositions();
}

const shots: { label: string; run: () => void }[] = [
  { label: '吸血', run: () => previewFx({ t: 'lifesteal', side: 'player', v: 4, from: 102 }) },
  { label: '吸血（打脸）', run: () => previewFx({ t: 'lifesteal', side: 'player', v: 3, from: 'hero' }) },
  { label: '群体伤害', run: () => previewFx({ t: 'aoe', side: 'player', v: 2, from: 201 }, [101, 102, 103]) },
  { label: '敌方群攻', run: () => previewFx({ t: 'aoe', side: 'enemy', v: 2, from: 103 }, [201, 202]) },
  { label: '陷阱', run: () => previewFx({ t: 'trap', side: 'enemy', name: '虚空伏击' }, [201, 202]) },
  { label: '直击英雄', run: () => previewFx({ t: 'strike', side: 'player', v: 5, from: 201, to: 'hero' }) },
  { label: '治疗', run: () => previewFx({ t: 'heal', side: 'player', v: 6 }) },
  { label: '增益', run: () => previewFx({ t: 'buff', side: 'player' }) },
  { label: '召唤', run: () => previewFx({ t: 'summon', side: 'player', uid: 202 }) },
];

const ctrl = document.getElementById('ctrl') as HTMLElement;
ctrl.innerHTML = shots.map((s, i) => `<button data-i="${i}">${s.label}</button>`).join('')
  + `<button data-i="-1">全部连播</button>`;
ctrl.onclick = (ev) => {
  const b = (ev.target as HTMLElement).closest('button');
  if (!b) return;
  const i = Number(b.dataset.i);
  resetFxCache();
  mount();
  if (i >= 0) shots[i].run();
  else {
    // 连播：每 1.6s 一个，方便录屏看整体节奏
    shots.forEach((s, k) => setTimeout(() => { resetFxCache(); mount(); s.run(); }, k * 1600));
  }
};

mount();
// 首屏自动播一遍群体伤害，省一次点击
setTimeout(() => previewFx({ t: 'aoe', side: 'player', v: 2, from: 201 }, [101, 102, 103]), 500);
