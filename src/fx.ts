/**
 * fx.ts —— 华丽特效层（零素材，全程序化）：
 *  - 快照 diff：渲染层每次 render 前后对比状态，自动识别 出牌/攻击/掉血/治疗/死亡/陷阱/抽牌/回合切换
 *  - WebAudio 合成音效（无音频文件）；粒子爆裂、伤害飘字、震屏、场地/回合闪入
 *  - 引擎零改动：本模块只读状态、只操作独立 #fxLayer 覆盖层
 */
import type { BattleState, Side } from './types';
import { CARD_BY_ID } from './engine';

export interface FxSettings { sound: boolean; motion: boolean }
const FX_KEY = 'tcg-fx-settings';
export function loadFxSettings(): FxSettings {
  try {
    const raw = localStorage.getItem(FX_KEY);
    if (raw) return { sound: true, motion: true, ...JSON.parse(raw) };
  } catch { /* ignore */ }
  return { sound: true, motion: true };
}
export function saveFxSettings(s: FxSettings) { localStorage.setItem(FX_KEY, JSON.stringify(s)); }

let settings: FxSettings = loadFxSettings();
export function getFxSettings() { return settings; }
export function setFxSettings(s: FxSettings) { settings = s; saveFxSettings(s); }

// ────────────────────────── WebAudio 合成音效 ──────────────────────────
let ctx: AudioContext | null = null;
function ac(): AudioContext | null {
  if (!settings.sound) return null;
  try {
    if (!ctx) ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch { return null; }
}
/** 首次用户手势时解锁音频（浏览器自动播放策略） */
export function unlockAudio() { ac(); }

function tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.15, slideTo?: number, delay = 0) {
  const c = ac(); if (!c) return;
  const t0 = c.currentTime + delay;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(c.destination);
  o.start(t0); o.stop(t0 + dur + 0.02);
}
function noise(dur: number, vol = 0.2, filterFreq = 1200, delay = 0) {
  const c = ac(); if (!c) return;
  const t0 = c.currentTime + delay;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filterFreq;
  const g = c.createGain(); g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(f).connect(g).connect(c.destination);
  src.start(t0);
}
export const SFX = {
  play()    { tone(520, .12, 'triangle', .12, 780); tone(1040, .08, 'sine', .06, undefined, .05); },
  attack()  { noise(.14, .22, 2400); tone(180, .16, 'sawtooth', .12, 60); },
  hit()     { noise(.1, .18, 900); tone(110, .12, 'square', .1, 55); },
  death()   { noise(.3, .2, 600); tone(320, .3, 'sawtooth', .1, 40); },
  heal()    { tone(660, .18, 'sine', .1, 990); tone(990, .22, 'sine', .07, 1320, .08); },
  trap()    { tone(880, .07, 'square', .12); tone(660, .07, 'square', .12, undefined, .08); tone(1100, .12, 'square', .1, undefined, .16); },
  draw()    { tone(440, .06, 'triangle', .07, 660); },
  turn()    { tone(392, .1, 'triangle', .1); tone(523, .14, 'triangle', .1, undefined, .09); },
  venue()   { tone(196, .5, 'sawtooth', .08, 392); tone(392, .5, 'sine', .1, 784, .1); noise(.4, .08, 500, .05); },
  win()     { [523, 659, 784, 1047].forEach((f, i) => tone(f, .22, 'triangle', .12, undefined, i * .13)); },
  lose()    { [392, 330, 262, 196].forEach((f, i) => tone(f, .3, 'sawtooth', .08, undefined, i * .16)); },
  pack()    { tone(700, .1, 'triangle', .1, 1400); noise(.15, .1, 3000, .06); },
  legendary() { [784, 988, 1175, 1568].forEach((f, i) => tone(f, .3, 'sine', .1, undefined, i * .1)); },
};

// ────────────────────────── DOM 特效 ──────────────────────────
function layer(): HTMLElement {
  let el = document.getElementById('fxLayer');
  if (!el) {
    el = document.createElement('div');
    el.id = 'fxLayer';
    document.body.appendChild(el);
  }
  return el;
}
export function centerOf(sel: string | HTMLElement): { x: number; y: number } | null {
  const el = typeof sel === 'string' ? document.querySelector(sel) : sel;
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** 伤害/治疗飘字 */
export function floatText(x: number, y: number, text: string, color: string, big = false) {
  if (!settings.motion) return;
  const d = document.createElement('div');
  d.className = 'fx-float' + (big ? ' big' : '');
  d.textContent = text;
  d.style.left = x + 'px'; d.style.top = y + 'px'; d.style.color = color;
  layer().appendChild(d);
  setTimeout(() => d.remove(), 1100);
}
/** 粒子爆裂（死亡/命中/传说） */
export function burst(x: number, y: number, color: string, n = 14, spread = 90) {
  if (!settings.motion) return;
  const host = layer();
  for (let i = 0; i < n; i++) {
    const p = document.createElement('div');
    p.className = 'fx-p';
    const a = Math.random() * Math.PI * 2;
    const dist = spread * (0.35 + Math.random() * 0.65);
    const size = 3 + Math.random() * 5;
    p.style.cssText = `left:${x}px;top:${y}px;width:${size}px;height:${size}px;background:${color};` +
      `box-shadow:0 0 ${size * 2}px ${color};--dx:${Math.cos(a) * dist}px;--dy:${Math.sin(a) * dist - 20}px;` +
      `animation-duration:${0.5 + Math.random() * 0.45}s`;
    host.appendChild(p);
    setTimeout(() => p.remove(), 1100);
  }
}
/** 冲击环 */
export function ring(x: number, y: number, color: string) {
  if (!settings.motion) return;
  const d = document.createElement('div');
  d.className = 'fx-ring';
  d.style.cssText = `left:${x}px;top:${y}px;border-color:${color};box-shadow:0 0 18px ${color}, inset 0 0 12px ${color}`;
  layer().appendChild(d);
  setTimeout(() => d.remove(), 650);
}
/** 震屏 */
export function shake(intensity = 1) {
  if (!settings.motion) return;
  const el = document.getElementById('view-battle');
  if (!el) return;
  el.style.setProperty('--shake-amp', `${4 * intensity}px`);
  el.classList.remove('fx-shake');
  void el.offsetWidth; // 重启动画
  el.classList.add('fx-shake');
  setTimeout(() => el.classList.remove('fx-shake'), 400);
}
/** 全屏闪入（场地入场/回合切换） */
export function flashBanner(title: string, sub: string, color: string, ms = 1500) {
  if (!settings.motion) return;
  const d = document.createElement('div');
  d.className = 'fx-banner';
  d.innerHTML = `<div class="t" style="color:${color};text-shadow:0 0 24px ${color},0 0 60px ${color}">${title}</div>` +
    (sub ? `<div class="s">${sub}</div>` : '');
  layer().appendChild(d);
  setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 450); }, ms);
}
/** 飞行光点：从手牌位置飞向场面（出牌轨迹） */
export function flyCard(from: { x: number; y: number }, to: { x: number; y: number }, color: string) {
  if (!settings.motion) return;
  const d = document.createElement('div');
  d.className = 'fx-fly';
  d.style.cssText = `left:${from.x}px;top:${from.y}px;background:${color};box-shadow:0 0 16px ${color},0 0 34px ${color};` +
    `--fx:${to.x - from.x}px;--fy:${to.y - from.y}px`;
  layer().appendChild(d);
  setTimeout(() => { burst(to.x, to.y, color, 8, 50); d.remove(); }, 330);
}

// ────────────────────────── 快照 diff ──────────────────────────
interface MinSnap { uid: number; hp: number; atk: number; name: string; shieldUsed: boolean; poison: number }
interface SideSnap {
  hp: number; mana: number;
  board: Map<number, MinSnap>;
  handIds: string[];
  traps: string[];
  deckLen: number;
}
export interface Snap {
  turn: number; activeSide: Side; phase: string; environment: string | null;
  player: SideSnap; enemy: SideSnap; logLen: number;
}
function snapSide(st: BattleState, s: Side): SideSnap {
  const p = st[s];
  return {
    hp: p.health, mana: p.mana,
    board: new Map(p.board.map(m => [m.uid, { uid: m.uid, hp: m.health, atk: m.attack, name: m.name, shieldUsed: m.shieldUsed, poison: m.poisonStacks }])),
    handIds: p.hand.map(c => c.id),
    traps: p.traps.map(t => t.name),
    deckLen: p.deck.length,
  };
}
export function snapshot(st: BattleState): Snap {
  return {
    turn: st.turn, activeSide: st.activeSide, phase: st.phase, environment: st.environment,
    player: snapSide(st, 'player'), enemy: snapSide(st, 'enemy'), logLen: st.log.length,
  };
}

const RARITY_COLOR: Record<string, string> = {
  Common: '#9fb2c8', Uncommon: '#41e08d', Rare: '#3fa9ff', Epic: '#a15bff', Legendary: '#ffb02e',
};
function cardColor(id: string): string {
  const c = CARD_BY_ID.get(id);
  return c ? RARITY_COLOR[c.rarity] ?? '#d4a843' : '#d4a843';
}
/** 随从 uid → 当前 DOM 元素（main.ts 渲染时打 data-uid） */
function minionElByUid(uid: number): HTMLElement | null {
  return document.querySelector(`.minion[data-uid="${uid}"]`);
}
function heroEl(side: Side): HTMLElement | null {
  return document.getElementById(side === 'player' ? 'playerHero' : 'enemyHero');
}

/**
 * 对比前后快照，播放差异特效。在 render() 之后调用（DOM 已是新状态）。
 * 返回本次是否有显著事件（供 AI 分步节奏用）。
 */
export function diffAndPlayFx(prev: Snap | null, st: BattleState): boolean {
  const now = snapshot(st);
  if (!prev) return false;
  let notable = false;

  // 回合切换
  if (now.activeSide !== prev.activeSide && now.phase === 'playing') {
    notable = true;
    SFX.turn();
    if (now.activeSide === 'player') flashBanner('你的回合', `第 ${now.turn} 回合`, '#f0c858', 900);
  }

  for (const side of ['player', 'enemy'] as Side[]) {
    const a = prev[side], b = now[side];
    const foeSide: Side = side === 'player' ? 'enemy' : 'player';

    // 英雄掉血/回血
    if (b.hp < a.hp) {
      notable = true;
      const pos = centerOf(heroEl(side)!);
      if (pos) { floatText(pos.x, pos.y, `-${a.hp - b.hp}`, '#ff4d6d', true); ring(pos.x, pos.y, '#ff4d6d'); }
      SFX.hit(); shake(Math.min(2, (a.hp - b.hp) / 6));
    } else if (b.hp > a.hp) {
      const pos = centerOf(heroEl(side)!);
      if (pos) floatText(pos.x, pos.y, `+${b.hp - a.hp}`, '#41e08d');
      SFX.heal();
    }

    // 新随从进场（出牌/衍生物）
    for (const [uid, m] of b.board) {
      if (!a.board.has(uid)) {
        notable = true;
        const el = minionElByUid(uid);
        if (el) {
          el.classList.add('fx-enter');
          const pos = centerOf(el);
          const cardId = st[side].board.find(x => x.uid === uid)?.cardId ?? '';
          if (pos) ring(pos.x, pos.y, cardColor(cardId));
        }
        SFX.play();
      }
    }
    // 随从消失 = 死亡碎裂
    for (const [uid, m] of a.board) {
      if (!b.board.has(uid)) {
        notable = true;
        // 元素已被 render 移除：用上次缓存位置或场面中心兜底
        const pos = lastMinionPos.get(uid) ?? centerOf(document.getElementById(side === 'player' ? 'playerSlots' : 'enemySlots')!);
        if (pos) burst(pos.x, pos.y, '#ff2d95', 18, 100);
        SFX.death();
        void m;
      }
    }
    // 随从血量变化（攻击命中/毒/火伤）
    for (const [uid, m] of b.board) {
      const old = a.board.get(uid);
      if (!old) continue;
      const el = minionElByUid(uid);
      const pos = el ? centerOf(el) : null;
      if (pos) lastMinionPos.set(uid, pos);
      if (m.hp < old.hp && pos) {
        notable = true;
        floatText(pos.x, pos.y, `-${old.hp - m.hp}`, '#ff4d6d');
        if (el) { el.classList.remove('fx-hurt'); void el.offsetWidth; el.classList.add('fx-hurt'); }
        SFX.hit();
      } else if (m.hp > old.hp && pos) {
        floatText(pos.x, pos.y, `+${m.hp - old.hp}`, '#41e08d');
      }
      if (!old.shieldUsed && m.shieldUsed && pos) {
        ring(pos.x, pos.y, '#ffd76a'); floatText(pos.x, pos.y - 24, '圣盾破碎', '#ffd76a');
      }
      if (m.poison > old.poison && pos) floatText(pos.x, pos.y - 24, '中毒', '#41e08d');
    }

    // 手牌减少 = 出牌（飞行轨迹）；增加 = 抽牌
    if (b.handIds.length < a.handIds.length) {
      notable = true;
      const removed = a.handIds.filter((id, i) => b.handIds[i] !== id || i >= b.handIds.length);
      const playedId = removed[0];
      if (side === 'player' && playedId) {
        const from = centerOf(document.getElementById('hand')!) ?? { x: innerWidth / 2, y: innerHeight - 80 };
        const to = centerOf(document.getElementById('playerSlots')!) ?? { x: innerWidth / 2, y: innerHeight / 2 };
        flyCard(from, to, cardColor(playedId));
      }
      SFX.play();
    } else if (b.handIds.length > a.handIds.length) {
      SFX.draw();
      if (side === 'player') {
        const h = document.getElementById('hand');
        const last = h?.lastElementChild as HTMLElement | null;
        if (last) last.classList.add('fx-draw');
      }
    }

    // 陷阱布置/触发
    if (b.traps.length > a.traps.length) {
      notable = true; SFX.trap();
      const pos = centerOf(document.getElementById(side === 'player' ? 'playerSlots' : 'enemySlots')!);
      if (pos) { ring(pos.x, pos.y, '#a15bff'); floatText(pos.x, pos.y, '陷阱布置', '#a15bff'); }
    } else if (b.traps.length < a.traps.length) {
      notable = true; SFX.trap();
      flashBanner('陷阱触发！', a.traps.find(t => !b.traps.includes(t)) ?? '', '#ff2d95', 900);
      shake(1.2);
    }
    void foeSide;
  }

  // 胜负
  if (now.phase !== prev.phase && now.phase !== 'playing') {
    notable = true;
    if (now.phase === 'won') {
      SFX.win();
      const cx = innerWidth / 2, cy = innerHeight / 2;
      ['#ffb02e', '#00e8ff', '#ff2d95', '#a15bff'].forEach((c, i) =>
        setTimeout(() => burst(cx + (Math.random() - .5) * 300, cy + (Math.random() - .5) * 200, c, 26, 160), i * 160));
      flashBanner('胜利！', '', '#ffb02e', 1800);
    } else if (now.phase === 'lost') {
      SFX.lose(); shake(2);
      flashBanner('战败', '', '#ff4d6d', 1600);
    }
  }
  return notable;
}

/** 死亡随从的位置缓存（render 会重建 DOM，旧位置要提前记下） */
const lastMinionPos = new Map<number, { x: number; y: number }>();
/** 每帧渲染前调用：缓存所有在场随从屏幕位置 */
export function cacheMinionPositions() {
  document.querySelectorAll<HTMLElement>('.minion[data-uid]').forEach(el => {
    const uid = Number(el.dataset.uid);
    const pos = centerOf(el);
    if (pos) lastMinionPos.set(uid, pos);
  });
}
/** 对局结束清理缓存 */
export function resetFxCache() { lastMinionPos.clear(); }

/** 场地入场仪式 */
export function venueIntro(name: string, desc: string) {
  SFX.venue();
  flashBanner(`场地 · ${name}`, desc, '#a15bff', 2000);
  const cx = innerWidth / 2, cy = innerHeight / 2;
  setTimeout(() => { ring(cx, cy, '#a15bff'); burst(cx, cy, '#a15bff', 24, 200); }, 250);
}