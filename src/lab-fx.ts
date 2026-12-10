/**
 * lab-fx.ts —— 演出预览台（dev only）
 * 摆一个和真机同几何的假战场，逐个触发大招演出，用来调粒子密度/时序/颜色。
 * 生产构建不引用本文件，不进包。
 */
import { previewFx, cacheMinionPositions, resetFxCache } from './fx';
import { pfxDebug, pfxOrb, pfxHit, pfxBurst } from './pfx';
import { $t, $tf } from './i18n';
(window as any).__fx = { previewFx, pfxDebug, cacheMinionPositions };

interface Mock { uid: number; name: string; atk: number; hp: number }
const ENEMY: Mock[] = [
  { uid: 101, name: $t('深渊祭司'), atk: 3, hp: 7 },
  { uid: 102, name: $t('碎骨狂徒'), atk: 5, hp: 4 },
  { uid: 103, name: $t('虚影术士'), atk: 2, hp: 6 },
];
const MINE: Mock[] = [
  { uid: 201, name: $t('血裔骑士'), atk: 4, hp: 8 },
  { uid: 202, name: $t('守夜人'), atk: 2, hp: 9 },
];

function card(m: Mock): string {
  return `<div class="minion" data-uid="${m.uid}">
    <div class="nm">${$t(m.name)}</div>
    <div class="st"><span class="a">${m.atk}</span><span class="h">${m.hp}</span></div>
  </div>`;
}
function mount() {
  (document.getElementById('enemySlots') as HTMLElement).innerHTML = ENEMY.map(card).join('');
  (document.getElementById('playerSlots') as HTMLElement).innerHTML = MINE.map(card).join('');
  cacheMinionPositions();
}

const shots: { label: string; run: () => void }[] = [
  { label: $t('吸血'), run: () => previewFx({ t: 'lifesteal', side: 'player', v: 4, from: 102 }) },
  { label: $t('吸血（打脸）'), run: () => previewFx({ t: 'lifesteal', side: 'player', v: 3, from: 'hero' }) },
  { label: $t('群体伤害'), run: () => previewFx({ t: 'aoe', side: 'player', v: 2, from: 201 }, [101, 102, 103]) },
  { label: $t('敌方群攻'), run: () => previewFx({ t: 'aoe', side: 'enemy', v: 2, from: 103 }, [201, 202]) },
  { label: $t('陷阱'), run: () => previewFx({ t: 'trap', side: 'enemy', name: $t('虚空伏击') }, [201, 202]) },
  { label: $t('直击英雄'), run: () => previewFx({ t: 'strike', side: 'player', v: 5, from: 201, to: 'hero' }) },
  { label: $t('治疗'), run: () => previewFx({ t: 'heal', side: 'player', v: 6 }) },
  { label: $t('增益'), run: () => previewFx({ t: 'buff', side: 'player' }) },
  { label: $t('召唤'), run: () => previewFx({ t: 'summon', side: 'player', uid: 202 }) },
  // 慢放检具：把单发弹道拉长到 1~2 秒，用来看拖尾光带/分裂形态是否成立（仅调试台）
  { label: $t('导弹(慢放)'), run: () => {
      const W = innerWidth, H = innerHeight;
      const a = { x: W * 0.14, y: H * 0.82 }, b = { x: W * 0.6, y: H * 0.2 };
      pfxOrb(a, b, '#ffd76a', { dur: 2.2, w: 14, curve: 0.22, star: true,
        onHit: () => { pfxHit(b, '#ffd76a', 130); pfxBurst(b, '#fff2c8', 20, 0, 320); } });
  } },
  { label: $t('分裂(慢放)'), run: () => {
      const W = innerWidth, H = innerHeight;
      const a = { x: W * 0.14, y: H * 0.82 }, split = { x: W * 0.58, y: H * 0.44 };
      const tg = [{ x: W * 0.4, y: H * 0.14 }, { x: W * 0.6, y: H * 0.12 }, { x: W * 0.78, y: H * 0.16 }];
      pfxOrb(a, split, '#fff2c8', { dur: 1.1, w: 18, curve: 0.04, star: true,
        onHit: () => {
          pfxHit(split, '#fff2c8', 150); pfxBurst(split, '#fff2c8', 30, 0, 480);
          tg.forEach((t, i) => pfxOrb(split, t, i % 2 ? '#ffd76a' : '#fff2c8', {
            dur: 1.2, w: 10, curve: 0.24, star: true,
            onHit: () => { pfxHit(t, '#ffd76a', 110); pfxBurst(t, '#fff2c8', 16, 0, 280); },
          }));
        } });
  } },
];

const ctrl = document.getElementById('ctrl') as HTMLElement;
ctrl.innerHTML = shots.map((s, i) => `<button data-i="${i}">${s.label}</button>`).join('')
  + $t('<button data-i="-1">全部连播</button>');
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
