/**
 * fx.ts —— 华丽特效层（零素材，全程序化）：
 *  - 快照 diff：渲染层每次 render 前后对比状态，自动识别 出牌/攻击/掉血/治疗/死亡/陷阱/抽牌/回合切换
 *  - WebAudio 合成音效（无音频文件）；粒子爆裂、伤害飘字、震屏、场地/回合闪入
 *  - 引擎零改动：本模块只读状态、只操作独立 #fxLayer 覆盖层
 */
import type { BattleState, Side, FxEvt } from './types';
import { CARD_BY_ID } from './engine';
import { cardArtHTML } from './art';
import { pfxBeam, pfxBolt, pfxBurst, pfxClear, pfxDrain, pfxEmbers, pfxFlash, pfxHit, pfxOrb, pfxRing, pfxShock, pfxSigil, pfxStreak, pfxVeil } from './pfx';
import { $t, $tf } from './i18n';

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
// 主总线：增益 + 限幅压缩。多条采样叠放时不会互相削顶，听感更"厚"而不是"炸"。
let masterIn: GainNode | null = null;
function out(c: AudioContext): AudioNode {
  if (!masterIn) {
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -6;
    comp.knee.value = 8;
    comp.ratio.value = 10;
    comp.attack.value = 0.002;
    comp.release.value = 0.22;
    masterIn = c.createGain();
    masterIn.gain.value = 0.92;
    masterIn.connect(comp).connect(c.destination);
  }
  return masterIn;
}
/** 首次用户手势时解锁音频（浏览器自动播放策略） */
export function unlockAudio() { ac(); prewarmSamples(); }

function tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.15, slideTo?: number, delay = 0) {
  const c = ac(); if (!c) return;
  const t0 = c.currentTime + delay;
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(30, slideTo), t0 + dur);
  g.gain.setValueAtTime(vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g).connect(out(c));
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
  src.connect(f).connect(g).connect(out(c));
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
  // 吸血：低频子宫音 + 上滑的血流噪声，收尾一记心跳
  drain()  { tone(58, 1.0, 'sine', .26, 96); noise(.85, .1, 620); tone(1400, .5, 'sine', .05, 320, .08);
             tone(72, .18, 'sine', .18, 48, .72); tone(64, .2, 'sine', .12, 44, .92); },
  // 群攻蓄力：锯波上扫 + 高频啸叫
  charge() { tone(120, .45, 'sawtooth', .07, 780); tone(880, .42, 'sine', .05, 1760, .06); noise(.4, .09, 2800); },
  // 分裂激光：金属裂响 + 高频上扫
  split()  { tone(1500, .2, 'sawtooth', .045, 2700); tone(880, .12, 'square', .05, 1500, .02); noise(.22, .16, 6200, .05); },
  // 群攻落地：白噪爆 + 次低频冲击
  blast()  { noise(.5, .34, 4200); tone(72, .55, 'sine', .26, 36); tone(180, .3, 'sawtooth', .08, 60);
             noise(.28, .16, 1400, .05); },
  // 出招大特写：抽气声 + 一记闷响（重但有空间感，不刺耳）
  zoom()   { noise(.16, .13, 5200); tone(220, .2, 'sawtooth', .1, 96); noise(.3, .1, 700, .11);
             tone(64, .34, 'sine', .2, 40, .1); },
  // 陷阱封印：三道金石摩擦 + 低频嗡
  seal()   { tone(300, .12, 'square', .1, 120); tone(520, .2, 'sine', .09, 180, .07);
             tone(146, .6, 'sawtooth', .07, 96, .1); noise(.35, .1, 2000, .04); },
};

// ────────────────────────── 采样音效层（CC0: Kenney impact / open-RPGFXS）──────────────────────────
// 采样缺失时各调用点自带合成音兜底，离线/未加载也不会静音。
const SAMPLE_VARIANTS: Record<string, string[]> = {
  hitLight: ['hit_light0', 'hit_light1', 'hit_light2'],
  hitHeavy: ['hit_heavy0', 'hit_heavy1', 'hit_heavy2'],
  shatter:  ['shatter0', 'shatter1', 'shatter2'],
  cast:     ['cast0', 'cast1', 'cast2'],
  heal:     ['heal0', 'heal1'],
};
const SAMPLE_SOLO = ['swing', 'rumble', 'zap', 'sparkle'];
const sampleCache = new Map<string, AudioBuffer | null>();
let samplesPrewarmed = false;

async function getSample(name: string): Promise<AudioBuffer | null> {
  if (sampleCache.has(name)) return sampleCache.get(name)!;
  const c = ac(); if (!c) return null;
  try {
    const r = await fetch(`/fx/sfx/${name}.ogg`);
    if (!r.ok) throw new Error(String(r.status));
    const buf = await c.decodeAudioData(await r.arrayBuffer());
    sampleCache.set(name, buf);
    return buf;
  } catch {
    sampleCache.set(name, null);
    return null;
  }
}
/** 随机变体 + 音高抖动，避免机关枪式重复感。返回是否真的播了采样（false=调用点该走合成音兜底） */
async function sample(group: string, vol = 0.5, pitchJitter = 0.12): Promise<boolean> {
  const names = SAMPLE_VARIANTS[group] ?? (SAMPLE_SOLO.includes(group) ? [group] : []);
  if (!names.length) return false;
  const buf = await getSample(names[Math.floor(Math.random() * names.length)]);
  const c = ac();
  if (!buf || !c) return false;
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = 1 + (Math.random() - 0.5) * 2 * pitchJitter;
  const g = c.createGain();
  g.gain.setValueAtTime(Math.min(1, vol), c.currentTime);
  src.connect(g).connect(out(c));
  src.start();
  return true;
}
function pick<T>(arr: T[]): T { return arr[Math.floor(Math.random() * arr.length)]; }
/** 必杀级大招 = 黑场 + 冲击音效 + 序列帧。事件点只管调，素材没到位也至少有黑场 */
function nuke(x: number, y: number, soundGroup: string, codes: string[], scale: number, blackoutMs = 260) {
  blackout(blackoutMs);
  // 声音压在黑场尾拍上起，和序列帧同刻炸开——先寂后爆才有影院感
  window.setTimeout(() => void sample(soundGroup, 0.85, 0.08).then(ok => { if (!ok) SFX.death(); }), Math.round(blackoutMs * 0.6));
  window.setTimeout(() => void spriteFx(pick(codes), x, y, scale, 1.35), Math.round(blackoutMs * 0.6));
}
/** 随从致死专用：按卡面稀有度分档（传说双响，小怪收敛） */
function deathNuke(x: number, y: number, cardId: string) {
  const rar = CARD_BY_ID.get(cardId)?.rarity;
  if (rar === 'Legendary') {
    nuke(x, y, 'hitHeavy', ['ORFX-04-012-04', 'ORFX-04-009-03'], 2.4, 380);
    window.setTimeout(() => void spriteFx('ORFX-04-013-01', x, y, 1.5, 1.2), 260);
  } else if (rar === 'Epic') {
    nuke(x, y, 'hitHeavy', ['ORFX-04-013-01', 'ORFX-04-002-03'], 1.9, 220);
  } else {
    nuke(x, y, 'rumble', ['ORFX-02-001-05', 'ORFX-02-005-03', 'ORFX-02-001-04'], 1.6, 0);
  }
}
/** 首次解锁后把整套采样（~260KB）拉进缓存，之后战斗零等待 */
export function prewarmSamples() {
  if (samplesPrewarmed || !settings.sound) return;
  samplesPrewarmed = true;
  for (const list of Object.values(SAMPLE_VARIANTS)) for (const n of list) void getSample(n);
  for (const n of SAMPLE_SOLO) void getSample(n);
}

// ────────────────────────── 序列帧特效（open-RPGFXS，CC0）──────────────────────────
interface SheetMeta { cols: number; rows: number; frames: number; fps: number; fw: number }
let sheetMeta: Record<string, SheetMeta> | null | undefined;
const sheetImgs = new Map<string, Promise<HTMLImageElement | null>>();

async function loadSheetMeta(): Promise<Record<string, SheetMeta> | null> {
  if (sheetMeta !== undefined) return sheetMeta;
  try {
    const r = await fetch(import.meta.env.BASE_URL + 'fx/sheets/sheets.json');
    sheetMeta = r.ok ? await r.json() : null;
  } catch { sheetMeta = null; }
  return sheetMeta ?? null;
}
function sheetImage(code: string): Promise<HTMLImageElement | null> {
  let p = sheetImgs.get(code);
  if (!p) {
    p = new Promise(res => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => res(null);
      im.src = `${import.meta.env.BASE_URL}fx/sheets/${code}.webp`;
    });
    sheetImgs.set(code, p);
  }
  return p;
}
/** 在屏幕坐标处播一发序列帧特效。speed>1 加速（快节奏下不拖时间） */
export async function spriteFx(code: string, x: number, y: number, scale = 1, speed = 1) {
  if (!settings.motion) return;
  const meta = await loadSheetMeta();
  const m = meta?.[code];
  if (!m) return;
  const img = await sheetImage(code);
  if (!img || !settings.motion) return;
  const cell = Math.round(m.fw * scale);
  const cv = document.createElement('canvas');
  cv.width = cell; cv.height = cell;
  cv.style.cssText = `position:fixed;left:${x - cell / 2}px;top:${y - cell / 2}px;width:${cell}px;height:${cell}px;pointer-events:none;`;
  const ctx2 = cv.getContext('2d')!;
  layer().appendChild(cv);
  const frameMs = 1000 / (m.fps * speed);
  const t0 = performance.now();
  const step = (t: number) => {
    const i = Math.floor((t - t0) / frameMs);
    if (i >= m.frames) { cv.remove(); return; }
    ctx2.clearRect(0, 0, cell, cell);
    const fx = (i % m.cols) * m.fw, fy = Math.floor(i / m.cols) * m.fw;
    ctx2.drawImage(img, fx, fy, m.fw, m.fw, 0, 0, cell, cell);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
/** 黑场一闪：大招/陷阱触发前的呼吸位 */
export function blackout(ms = 300) {
  if (!settings.motion) return;
  const d = document.createElement('div');
  d.className = 'fx-blackout';
  d.style.animationDuration = `${ms}ms`;
  layer().appendChild(d);
  setTimeout(() => d.remove(), ms + 40);
}
/** 全变体已缓存时立即同步播出（返回 true），避免与合成兜底双响 */
function sampleSync(group: string, vol: number, pitchJitter = 0.12): boolean {
  const c = ac(); if (!c) return false;
  const names = SAMPLE_VARIANTS[group] ?? (SAMPLE_SOLO.includes(group) ? [group] : []);
  if (!names.length) return false;
  const hit = names.map(n => sampleCache.get(n));
  if (hit.some(b => !b)) return false;
  const buf = hit[Math.floor(Math.random() * names.length)]!;
  const src = c.createBufferSource();
  src.buffer = buf;
  src.playbackRate.value = 1 + (Math.random() - 0.5) * 2 * pitchJitter;
  const g = c.createGain();
  g.gain.setValueAtTime(Math.min(1, vol), c.currentTime);
  src.connect(g).connect(out(c));
  src.start();
  return true;
}
/** 采样优先（缓存已热=独响）；未预热则先放合成音保手感，顺手拉缓存 */
function sfxOr(group: string, fallback: () => void, vol = 0.5) {
  if (!settings.sound) return;
  if (sampleSync(group, vol)) return;
  fallback();
  void sample(group, vol);
}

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
export function flashBanner(title: string, sub: string, color: string, ms = 1500, opts?: { dim?: boolean }) {
  if (!settings.motion) return;
  const d = document.createElement('div');
  d.className = 'fx-banner';
  if (opts?.dim === false) d.classList.add('nodim');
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


// ────────────────────────── 出招大特写 ──────────────────────────
/**
 * 卡片本尊在画面正中闪一次大特写：出招瞬间把攻方卡面放大打到屏心，
 * 带回弹、金边高光、横向扫光，然后再“甩”出去，全程不拦截指针、不阻塞回合。
 * 连击/多段攻击时按最小间隔节流，避免糊成一片。
 */
let lastZoom = 0;
let activeZoom: { wrap: HTMLElement; kill: () => void } | null = null;
export function cardCloseUp(cardId: string, side: Side, stats?: { atk?: number; hp?: number }, kind: 'unit' | 'spell' = 'unit') {
  if (!settings.motion) return;
  const card = CARD_BY_ID.get(cardId);
  if (!card) return;
  const now = performance.now();
  if (now - lastZoom < 200) return;     // 同一瞬间的重复触发（技能+普攻同帧）只放一次
  lastZoom = now;
  if (activeZoom) { activeZoom.kill(); activeZoom = null; }   // 抢镜：旧的快速让位

  const spell = kind === 'spell';
  const host = layer();
  const wrap = document.createElement('div');
  wrap.className = 'fxzoom' + (side === 'enemy' ? ' foe' : '') + (spell ? ' fz-spell' : '');
  const glow = document.createElement('div'); glow.className = 'fz-glow';
  const streak = document.createElement('div'); streak.className = 'fz-streak';
  const stack = document.createElement('div'); stack.className = 'fz-stack';
  const box = document.createElement('div'); box.className = 'fz-card';
  const inner = document.createElement('div'); inner.className = 'fz-art';
  inner.innerHTML = cardArtHTML(card, 320);
  const edge = document.createElement('div'); edge.className = 'fz-edge';
  box.append(inner, edge);

  // 卡面下方金边铭牌：费用｜卡名｜攻｜血 —— 特写里也要读得出数值
  const plate = document.createElement('div'); plate.className = 'fz-plate';
  if (card.cost != null) {
    const c = document.createElement('div'); c.className = 'fz-cost'; c.textContent = String(card.cost); plate.append(c);
  }
  const name = document.createElement('div'); name.className = 'fz-name'; name.textContent = $t(card.name);
  plate.append(name);
  if (stats?.atk != null) {
    const a = document.createElement('div'); a.className = 'fz-atk'; a.textContent = $t('攻 ') + stats.atk; plate.append(a);
  }
  if (stats?.hp != null) {
    const h = document.createElement('div'); h.className = 'fz-hp'; h.textContent = $t('血 ') + stats.hp; plate.append(h);
  }
  if (spell) {
    // 道具卡：没有攻/血，改成「道具」标签 + 效果一行，特写里也要读得出这张卡干了什么
    const tagEl = document.createElement('div'); tagEl.className = 'fz-tag'; tagEl.textContent = $t('道具');
    plate.append(tagEl);
  }
  stack.append(box, plate);
  if (spell && $t(card.desc)) {
    const cap = document.createElement('div'); cap.className = 'fz-cap';
    cap.textContent = $t(card.desc).split('\n')[0].replace(/\s+/g, ' ').slice(0, 46);
    stack.append(cap);
  }

  const dim = document.createElement('div'); dim.className = 'fz-dim';
  const rings: HTMLElement[] = [];
  if (spell) {
    // 法术法阵：两道反向旋转的虚线环，把「道具发动」和「怪兽出招」区分开（压在卡后、暗底之上）
    const r1 = document.createElement('div'); r1.className = 'fz-ring';
    const r2 = document.createElement('div'); r2.className = 'fz-ring fz-ring2';
    rings.push(r1, r2);
  }
  wrap.append(dim, glow, ...rings, stack, streak);
  host.appendChild(wrap);
  if (spell) sfxOr('cast', () => SFX.zoom(), 0.62); else SFX.zoom();

  // 节奏：0.16s 冲入 → 1.0s 停在屏心（让玩家看清卡面）→ 0.34s 甩出；道具卡多停 0.25s 让人读完效果
  const SLOW = Number((window as any).__fxZoomSlow) || 1;   // 仅调试：整体放慢倍数，方便逐帧截取
  const IN = 160 * SLOW, HOLD = (spell ? 1250 : 1000) * SLOW, OUT = 340 * SLOW, TOTAL = IN + HOLD + OUT;
  const o1 = IN / TOTAL, o2 = (IN + HOLD) / TOTAL;
  const boxAnim = stack.animate([
    { transform: 'translate(-50%,-50%) scale(.58) rotate(-10deg)', opacity: 0, filter: 'blur(14px) brightness(1.7)' },
    { transform: 'translate(-50%,-50%) scale(1.12) rotate(0deg)', opacity: 1, filter: 'blur(0px) brightness(1.1)', offset: o1 },
    { transform: 'translate(-50%,-50%) scale(1.05) rotate(-.4deg)', opacity: 1, filter: 'blur(0px) brightness(1)', offset: o1 + (o2 - o1) * .18 },
    { transform: 'translate(-50%,-50%) scale(1.14) rotate(0deg)', opacity: 1, filter: 'blur(0px) brightness(1.02)', offset: o2 },
    { transform: 'translate(-50%,-50%) scale(1.5) rotate(0deg)', opacity: 0, filter: 'blur(11px) brightness(1.35)' },
  ], { duration: TOTAL, easing: 'cubic-bezier(.16,.9,.24,1)', fill: 'forwards' });

  glow.animate([
    { transform: 'translate(-50%,-50%) scale(.55)', opacity: 0 },
    { transform: 'translate(-50%,-50%) scale(1)', opacity: 1, offset: o1 },
    { transform: 'translate(-50%,-50%) scale(1.06)', opacity: .8, offset: o2 },
    { transform: 'translate(-50%,-50%) scale(1.7)', opacity: 0 },
  ], { duration: TOTAL, easing: 'ease-out', fill: 'forwards' });

  dim.animate([
    { opacity: 0 }, { opacity: 1, offset: o1 }, { opacity: 1, offset: o2 }, { opacity: 0 },
  ], { duration: TOTAL, easing: 'ease-out', fill: 'forwards' });

  streak.animate([
    { transform: 'translate(-170%,-50%) skewX(-18deg)', opacity: 0 },
    { transform: 'translate(-30%,-50%) skewX(-18deg)', opacity: .95, offset: .1 },
    { transform: 'translate(130%,-50%) skewX(-18deg)', opacity: 0, offset: .34 },
    { transform: 'translate(130%,-50%) skewX(-18deg)', opacity: 0 },
  ], { duration: TOTAL, easing: 'cubic-bezier(.3,.1,.2,1)', fill: 'forwards' });

  // 法阵两环：跟着卡一起冲入、停住时慢慢外扩，甩出时一起散
  rings.forEach((r, i) => r.animate([
    { transform: 'translate(-50%,-50%) scale(.62)', opacity: 0 },
    { transform: 'translate(-50%,-50%) scale(1)', opacity: .9, offset: o1 },
    { transform: 'translate(-50%,-50%) scale(1.06)', opacity: .66, offset: o2 },
    { transform: 'translate(-50%,-50%) scale(1.42)', opacity: 0 },
  ], { duration: TOTAL, easing: 'ease-out', fill: 'forwards', delay: i * 90 }));

  const rm = setTimeout(() => { wrap.remove(); if (activeZoom?.wrap === wrap) activeZoom = null; }, TOTAL + 60);
  activeZoom = {
    wrap,
    kill: () => {
      clearTimeout(rm);
      boxAnim.cancel(); glow.getAnimations().forEach(a => a.cancel());
      wrap.animate([{ opacity: getComputedStyle(wrap).opacity }, { opacity: 0 }], { duration: 130, fill: 'forwards' });
      setTimeout(() => wrap.remove(), 150);
    },
  };
}

// ────────────────────────── 快照 diff ──────────────────────────
interface MinSnap { uid: number; hp: number; atk: number; name: string; cardId: string; shieldUsed: boolean; poison: number }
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
    board: new Map(p.board.map(m => [m.uid, { uid: m.uid, hp: m.health, atk: m.attack, name: $t(m.name), cardId: m.cardId, shieldUsed: m.shieldUsed, poison: m.poisonStacks }])),
    handIds: p.hand.map(c => c.id),
    traps: p.traps.map(t => $t(t.name)),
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

/* ────────────────── 大招演出（结构化事件驱动，Canvas 粒子层） ────────────────── */

const other = (s: Side): Side => (s === 'player' ? 'enemy' : 'player');
function slotsEl(side: Side): HTMLElement | null {
  return document.getElementById(side === 'player' ? 'playerSlots' : 'enemySlots');
}
function posOfSlots(side: Side): { x: number; y: number } | null {
  const el = slotsEl(side);
  return el ? centerOf(el) : null;
}
function posOfHero(side: Side): { x: number; y: number } | null {
  const el = heroEl(side);
  return el ? centerOf(el) : null;
}
/** 随从位置：优先当前 DOM，其次上一帧缓存（刚被打死的单位也能对准） */
function posOfMinion(uid: number): { x: number; y: number } | null {
  const el = minionElByUid(uid);
  const p = el ? centerOf(el) : null;
  return p ?? lastMinionPos.get(uid) ?? null;
}
/** 血条脉冲：受击血红、回复翠绿（CSS 动画，纯 box-shadow 不外溢布局） */
function pulseHero(side: Side, kind: 'heal' | 'drain' | 'hit') {
  if (!settings.motion) return;
  const el = heroEl(side);
  if (!el) return;
  const cls = kind === 'heal' ? 'fx-hero-heal' : kind === 'drain' ? 'fx-hero-drain' : 'fx-hero-hit';
  el.classList.remove('fx-hero-heal', 'fx-hero-drain', 'fx-hero-hit');
  void el.offsetWidth;
  el.classList.add(cls);
  setTimeout(() => el.classList.remove(cls), 1000);
}

/**
 * 吸血：被打的目标身上浮出血色法阵 → 一道猩红主光束连到自己的血条 →
 * 上百颗粒子沿贝塞尔被「吸」进去（越近越快越亮）→ 血条红绿脉冲 + 实回值飘字。
 */
function lifestealSeq(e: Extract<FxEvt, { t: 'lifesteal' }>) {
  const to = posOfHero(e.side);
  if (!to) return;
  const foe = other(e.side);
  const from = (e.from === 'hero' ? posOfHero(foe) : posOfMinion(e.from)) ?? posOfSlots(foe);
  if (!from) return;
  SFX.drain();
  pfxSigil(from, '#ff2140', 1.0, 96);
  pfxVeil('#3a0009', 0.5, 0.62);
  pfxRing(from, '#ff2140', { r0: 10, r1: 130, dur: 0.5, w: 3 });
  if (e.from === 'hero') pulseHero(foe, 'drain');
  // 主束 + 两条缠绕细触须：弧着垂下来，像血线被扯出来（不是激光）
  pfxBeam(from, to, '#ff2b48', { w: 10, grow: 0.18, hold: 0.3, fade: 0.34, wig: 3, bend: 86 });
  pfxBeam(from, to, '#ff6b7d', { w: 3.5, grow: 0.24, hold: 0.26, fade: 0.3, wig: 6, bend: 150 });
  pfxBeam(from, to, '#b3001f', { w: 5, grow: 0.3, hold: 0.2, fade: 0.3, wig: 5, bend: 40 });
  // 三道吸取流错峰叠加：先浓血、再亮芯、最后暗流跟上，看着像持续被抽
  setTimeout(() => pfxDrain(from, to, '#ff2b48', 320, 0.9), 45);
  setTimeout(() => pfxDrain(from, to, '#ffd0d8', 150, 0.55), 230);
  setTimeout(() => pfxDrain(from, to, '#b3001f', 170, 1.05), 380);
  // 抵达：血条吸收 —— 双环、血雾、回血数字
  setTimeout(() => {
    pfxRing(to, '#ff2b48', { r0: 8, r1: 178, dur: 0.66, w: 5 });
    pfxRing(to, '#ffd0d8', { r0: 4, r1: 96, dur: 0.4, w: 2 });
    pfxBurst(to, '#ff2b48', 30, 0, 340);
    pfxEmbers(to, '#ff6b7d', 26, 100);
    pulseHero(e.side, 'heal');
    floatText(to.x, to.y, `+${e.v}`, '#ff5c72', true);
  }, 800);
}

/**
 * 群体伤害：施法者脚下亮起法阵 + 吸入粒子蓄力 → 黑场压暗 → 白光炸开，
 * 同时向每个敌方单位连发光束，命中处爆裂 + 冲击环，最后一道横扫环掠过整排。
 */
function aoeSeq(e: Extract<FxEvt, { t: 'aoe' }>, foeUids: number[]) {
  // 调试台可整体放慢（实时演出太快，截图/肉眼难逐帧核）
  const S = Math.max(1, Number((window as any).__fxSlowmo) || 1); // 1=实时，调试台可设 8 逐帧看
  const foe = other(e.side);
  // 施法源：若有具体随从就从他身上发；否则从我方"卡牌阵列"中央发，绝不从英雄头像发
  const src = (e.from != null ? posOfMinion(e.from) : null) ?? posOfSlots(e.side) ?? posOfHero(e.side);
  if (!src) return;
  const color = e.side === 'player' ? '#ffae2b' : '#ff3b5c';
  const hot = e.side === 'player' ? '#fff6dd' : '#ffe1e7';

  // ① 蓄力：法阵在脚下展开，四周粒子被吸进手心，天色压暗
  SFX.charge();
  pfxSigil(src, color, 1.0, 124);
  pfxVeil('#0a0618', 0.44, 0.5);
  pfxRing(src, color, { r0: 8, r1: 72, dur: 0.3 * S, w: 2.5 });
  for (let i = 0; i < 20; i++) {
    const a = Math.random() * Math.PI * 2, d = 100 + Math.random() * 130;
    pfxDrain({ x: src.x + Math.cos(a) * d, y: src.y + Math.sin(a) * d }, src, color, 3, 0.4 * S);
  }

  const targets: { x: number; y: number }[] = [];
  for (const uid of foeUids) {
    const p2 = posOfMinion(uid);
    if (p2) targets.push(p2);
  }
  const hp = posOfHero(foe);
  if (!targets.length && hp) targets.push(hp);

  // ② 分裂激光：一道粗光矛射向敌阵上方 → 半途炸开 → 分成 N 枚追踪导弹各自扑向目标
  setTimeout(() => {
    SFX.blast();
    shake(1.9);
    pfxVeil('#fff6de', 0.3, 0.28);
    pfxBurst(src, hot, 26, 40, 420);
    pfxRing(src, color, { r0: 20, r1: 168, dur: 0.34 * S, w: 8 });

    // 分裂点：目标群上方，炸开后向下扇形散开，避免压住卡面文字
    const cxs = targets.reduce((a, t) => a + t.x, 0) / Math.max(1, targets.length);
    const cys = targets.reduce((a, t) => a + t.y, 0) / Math.max(1, targets.length);
    // 分裂点放在"施法点→敌阵中心"这段路的一半：游戏里敌阵常贴屏幕顶端，
    // 若按"目标上方 N 像素"算，分裂点会飞出视口（或贴着卡顶），闪光被切掉、三枚弹道挤成一团。
    // 0.32：分裂点靠近施法侧，给飞弹留出足够长的飞行段（敌阵贴屏幕顶端时，0.5 只剩 200px，读起来只是一闪）
    const split = { x: cxs, y: Math.max(120, src.y + (cys - src.y) * 0.32) };

    pfxOrb(src, split, color, {
      dur: 0.2 * S, w: 10, curve: 0.03, trailLife: 0.6, tailLen: 240, star: true,
      onHit: () => {
        SFX.split();
        pfxHit(split, hot, 34);
        pfxStreak(split, hot, 150, 15, 0.4 * S);
        pfxFlash(split, hot, 46, 0.18 * S);
        pfxBurst(split, hot, 14, 90, 430);
        pfxRing(split, color, { r0: 8, r1: 128, dur: 0.3 * S, w: 9 });
        pfxRing(split, hot, { r0: 0, r1: 72, dur: 0.18 * S, w: 5 });
        targets.forEach((tp, i) => {
          setTimeout(() => {
            // 起步就沿法线错开，分裂那一下才数得清几枚
            const vx = tp.x - split.x, vy = tp.y - split.y, vl = Math.hypot(vx, vy) || 1;
            const spread = (i - (targets.length - 1) / 2);
            const off = spread * 78;
            const from = { x: split.x - (vy / vl) * off, y: split.y + (vx / vl) * off };
            pfxOrb(from, tp, color, {
              // bend 有符号：中间直、两侧向外鼓 → 三条弹道明显分叉，肉眼可数
              dur: 0.3 * S, w: 10, bend: -spread * 0.18, trailLife: 0.6, tailLen: 130, star: true,
              onHit: () => {
                pfxHit(tp, color, 68);
                pfxStreak(tp, hot, 120, 15, 0.3 * S);
                pfxFlash(tp, color, 78, 0.2 * S);
                pfxBurst(tp, hot, 18, 0, 300);
                pfxEmbers(tp, color, 10, 150);
                shake(0.8);
              },
            });
          }, i * 70 * S);
        });
      },
    });

    // ③ 收尾：一道横扫环掠过整排，宣告"全体"
    const row = posOfSlots(foe);
    if (row) setTimeout(() => {
      // 不再画整排大环：三个同半径环叠在一起就是"奥运五环"，爆发力被摊平
      pfxEmbers(row, color, 26, 260);
    }, (200 + targets.length * 95) * S);
  }, 300 * S);
}

/**
 * 陷阱：己方场面中央升起紫色封印法阵 → 黑场一闪 → 数道电流劈向对方
 * → 紫雾弥漫 + 横幅报名。用闪电而非光束，跟法术/吸血区分开。
 */
function trapSeq(e: Extract<FxEvt, { t: 'trap' }>, foeUids: number[]) {
  const foe = other(e.side);
  const at = posOfHero(e.side) ?? posOfSlots(e.side);
  if (!at) return;
  SFX.seal();
  blackout(200);
  pfxVeil('#2a0050', 0.85, 0.85, true);   // 暗角罩：四周压紫，屏幕中心留出战场
  // 封印法阵：先在自己场地展开，再轰向对面
  pfxSigil(at, '#a15bff', 1.3, 128);
  pfxRing(at, '#a15bff', { r0: 10, r1: 130, dur: 0.5, w: 3 });
  const vs = posOfHero(foe);
  if (vs) pfxSigil(vs, '#8a3ffc', 1.1, 96);
  flashBanner($tf('陷阱 · {0}', [$t(e.name)]), $t('已触发'), '#a15bff', 1100, { dim: false });

  const pts = foeUids.map(u => posOfMinion(u)).filter(Boolean) as { x: number; y: number }[];
  const hp = posOfHero(foe);
  if (hp) pts.unshift(hp);

  setTimeout(() => {
    SFX.blast();
    shake(2.1);
    pfxVeil('#c9a4ff', 0.26, 0.26, true);
    // 主电流劈过去（每目标两道错峰，像连锁）
    for (const pt of pts.slice(0, 4)) {
      pfxBolt(at, pt, '#b06bff', 9, 0.4, 2.8);
      setTimeout(() => {
        pfxBolt(at, pt, '#e8d2ff', 6, 0.22, 1.4);
        pfxBurst(pt, '#c98bff', 20, 0, 300);
        pfxHit(pt, '#a15bff', 96);
        pfxRing(pt, '#a15bff', { r0: 6, r1: 110, dur: 0.45, w: 2 });
        pfxEmbers(pt, '#c9a4ff', 12, 150);
      }, 150);
      setTimeout(() => pfxBolt(at, pt, '#8a3ffc', 5, 0.3, 1.2), 340);
    }
    // 收尾：紫雾在对面阵地铺开
    const row = posOfSlots(foe);
    if (row) setTimeout(() => {
      pfxRing(row, '#a15bff', { r0: 30, r1: 380, dur: 0.8, w: 4 });
      pfxEmbers(row, '#a15bff', 30, 300);
    }, 260);
  }, 200);
}

/** 道具/法术发动：卡面大特写 + 法阵，然后由 effects 层继续放伤害/治疗演出 */
function spellSeq(e: { side: Side; cardId: string }) {
  cardCloseUp(e.cardId, e.side, undefined, 'spell');
}

/** 小事件：直击 / 治疗 / 增益 / 召唤（不抢戏，只补体积感） */
function minorSeq(e: FxEvt) {
  if (e.t === 'strike') {
    const src = (e.from != null ? posOfMinion(e.from) : null) ?? posOfHero(e.side);
    const dst = e.to === 'hero' ? posOfHero(other(e.side)) : posOfMinion(e.to);
    if (src && dst) {
      const color = e.side === 'player' ? '#7fe7ff' : '#ff4d6d';
      if (e.cardId) cardCloseUp(e.cardId, e.side, { atk: e.atk, hp: e.hp });
      pfxBeam(src, dst, color, { w: 6, grow: 0.14, hold: 0.1, fade: 0.3, wig: 2 });
      setTimeout(() => { pfxBurst(dst, color, 14, 0, 260); pfxShock(dst, color, 110); }, 130);
    }
  } else if (e.t === 'heal') {
    const p = posOfHero(e.side);
    if (p) { pfxEmbers(p, '#41e08d', 26, 110); pfxRing(p, '#41e08d', { r0: 10, r1: 120, dur: 0.7, w: 3 }); pulseHero(e.side, 'heal'); }
  } else if (e.t === 'buff') {
    const p = posOfSlots(e.side);
    if (p) { pfxEmbers(p, '#ffd76a', 30, 240); pfxRing(p, '#ffd76a', { r0: 40, r1: 300, dur: 0.8, w: 4 }); }
  } else if (e.t === 'summon') {
    const p = posOfMinion(e.uid);
    if (p) { pfxSigil(p, '#a15bff', 0.7, 70); pfxBurst(p, '#a15bff', 14, 40, 180); }
  }
}

/** 消费引擎演出队列（在 diff 之前调用，先定"要不要压掉通用音效"） */
function consumeFxq(st: BattleState, prev: Snap, now: Snap): { heal: Set<Side>; minionHit: boolean; trap: boolean } {
  const sup = { heal: new Set<Side>(), minionHit: false, trap: false };
  const q = st.fxq;
  if (!q || !q.length) return sup;
  const evts = q.splice(0, q.length);
  for (const e of evts) {
    if (e.t === 'lifesteal') sup.heal.add(e.side);
    if (e.t === 'aoe') sup.minionHit = true;
    if (e.t === 'trap') sup.trap = true;
  }
  evts.forEach((e, i) => {
    const delay = i * 90;
    const foe = other(e.side);
    const foeUids = [...new Set([...prev[foe].board.keys(), ...now[foe].board.keys()])];
    setTimeout(() => {
      if (!settings.motion) return;
      if (e.t === 'lifesteal') lifestealSeq(e);
      else if (e.t === 'aoe') aoeSeq(e, foeUids);
      else if (e.t === 'trap') trapSeq(e, foeUids);
      else if (e.t === 'spell') spellSeq(e);
      else minorSeq(e);
    }, delay);
  });
  return sup;
}

/**
 * 对比前后快照，播放差异特效。在 render() 之后调用（DOM 已是新状态）。
 * 返回本次是否有显著事件（供 AI 分步节奏用）。
 */
export function diffAndPlayFx(prev: Snap | null, st: BattleState): boolean {
  const now = snapshot(st);
  if (!prev) return false;
  let notable = false;
  // 结构化演出（吸血/群攻/陷阱/直击）优先：拿到精确的施法者与目标
  const sup = consumeFxq(st, prev, now);

  // 回合切换
  if (now.activeSide !== prev.activeSide && now.phase === 'playing') {
    notable = true;
    SFX.turn();
    if (now.activeSide === 'player') flashBanner($t('你的回合'), $tf('第 {0} 回合', [now.turn]), '#f0c858', 900);
  }

  for (const side of ['player', 'enemy'] as Side[]) {
    const a = prev[side], b = now[side];
    const foeSide: Side = side === 'player' ? 'enemy' : 'player';

    // 英雄掉血/回血
    if (b.hp < a.hp) {
      notable = true;
      const dmg = a.hp - b.hp;
      const pos = centerOf(heroEl(side)!);
      if (pos) { floatText(pos.x, pos.y, `-${dmg}`, '#ff4d6d', true); ring(pos.x, pos.y, '#ff4d6d'); pulseHero(side, 'hit'); }
      const heavy = dmg >= 5;
      sfxOr(heavy ? 'hitHeavy' : 'hitLight', heavy ? SFX.death : SFX.hit, heavy ? 0.8 : 0.5);
      if (heavy && pos) void spriteFx(pick(['ORFX-03-007-05', 'ORFX-03-002-05']), pos.x, pos.y, 1.8, 1.5);
      shake(Math.min(2, dmg / 6) * (heavy ? 1.6 : 1));
    } else if (b.hp > a.hp) {
      if (!sup.heal.has(side)) {
        const pos = centerOf(heroEl(side)!);
        if (pos) floatText(pos.x, pos.y, `+${b.hp - a.hp}`, '#41e08d');
        sfxOr('heal', SFX.heal, 0.45);
        if (pos) ring(pos.x, pos.y, '#41e08d');
      }
    }

    // 新随从进场（出牌/衍生物）；传说卡 = 法阵进场仪式
    for (const [uid, m] of b.board) {
      if (!a.board.has(uid)) {
        notable = true;
        const el = minionElByUid(uid);
        if (el) {
          el.classList.add('fx-enter');
          const pos = centerOf(el);
          const cardId = st[side].board.find(x => x.uid === uid)?.cardId ?? '';
          if (pos) ring(pos.x, pos.y, cardColor(cardId));
          if (CARD_BY_ID.get(cardId)?.rarity === 'Legendary' && pos) {
            sfxOr('cast', SFX.play, 0.45);
            void spriteFx('ORFX-09-002-05', pos.x, pos.y, 1.4, 0.85);
            void spriteFx('ORFX-09-001-05', pos.x, pos.y, 1.1, 1.1);
          } else SFX.play();
        } else SFX.play();
      }
    }
    // 随从消失 = 死亡碎裂（按稀有度分档的必杀级演出）
    for (const [uid, m] of a.board) {
      if (!b.board.has(uid)) {
        notable = true;
        // 元素已被 render 移除：用上次缓存位置或场面中心兜底
        const pos = lastMinionPos.get(uid) ?? centerOf(document.getElementById(side === 'player' ? 'playerSlots' : 'enemySlots')!);
        if (pos) { burst(pos.x, pos.y, '#ff2d95', 18, 100); deathNuke(pos.x, pos.y, m.cardId); }
        else SFX.death();
      }
    }
    // 随从血量变化（攻击命中/毒/火伤）
    for (const [uid, m] of b.board) {
      const old = a.board.get(uid);
      if (!old) continue;
      const el = minionElByUid(uid);
      const pos = el ? centerOf(el) : null;
      if (pos) lastMinionPos.set(uid, { ...pos, side });
      if (m.hp < old.hp && pos) {
        notable = true;
        floatText(pos.x, pos.y, `-${old.hp - m.hp}`, '#ff4d6d');
        if (el) { el.classList.remove('fx-hurt'); void el.offsetWidth; el.classList.add('fx-hurt'); }
        if (!sup.minionHit) sfxOr('hitLight', SFX.hit, 0.45);
      } else if (m.hp > old.hp && pos) {
        floatText(pos.x, pos.y, `+${m.hp - old.hp}`, '#41e08d');
      }
      if (!old.shieldUsed && m.shieldUsed && pos) {
        sfxOr('shatter', SFX.trap, 0.5);
        ring(pos.x, pos.y, '#ffd76a'); floatText(pos.x, pos.y - 24, $t('圣盾破碎'), '#ffd76a');
      }
      if (m.poison > old.poison && pos) floatText(pos.x, pos.y - 24, $t('中毒'), '#41e08d');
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
      if (pos) { ring(pos.x, pos.y, '#a15bff'); floatText(pos.x, pos.y, $t('陷阱布置'), '#a15bff'); }
    } else if (b.traps.length < a.traps.length) {
      notable = true;
      if (!sup.trap) {
        const pos = centerOf(document.getElementById(side === 'player' ? 'playerSlots' : 'enemySlots')!);
        if (pos) nuke(pos.x, pos.y, 'zap', ['ORFX-03-007-05'], 2.0, 220);
        else SFX.trap();
      }
      flashBanner($t('陷阱触发！'), a.traps.find(t => !b.traps.includes(t)) ?? '', '#ff2d95', 900);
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
      flashBanner($t('胜利！'), '', '#ffb02e', 1800);
    } else if (now.phase === 'lost') {
      SFX.lose(); shake(2);
      flashBanner($t('战败'), '', '#ff4d6d', 1600);
    }
  }
  return notable;
}

/** 死亡随从的位置缓存（render 会重建 DOM，旧位置要提前记下） */
const lastMinionPos = new Map<number, { x: number; y: number; side: Side }>();
/** 每帧渲染前调用：缓存所有在场随从屏幕位置（带阵营，群攻要按敌方取点） */
export function cacheMinionPositions() {
  document.querySelectorAll<HTMLElement>('.minion[data-uid]').forEach(el => {
    const uid = Number(el.dataset.uid);
    const pos = centerOf(el);
    const side: Side = el.closest('#enemySlots') ? 'enemy' : 'player';
    if (pos) lastMinionPos.set(uid, { ...pos, side });
  });
}
/**
 * 演出预览入口（dev 用）：不经过引擎，直接把一条事件送到演出层。
 * 调参时在 /lab-fx.html 里逐个点，比在真刀真枪的对局里等抽牌快得多。
 */
export function previewFx(e: FxEvt, foeUids: number[] = []) {
  if (e.t === 'lifesteal') lifestealSeq(e);
  else if (e.t === 'aoe') aoeSeq(e, foeUids.length ? foeUids : [...lastMinionPos].filter(([, p]) => p.side === 'enemy').map(([u]) => u));
  else if (e.t === 'trap') trapSeq(e, foeUids.length ? foeUids : [...lastMinionPos].filter(([, p]) => p.side === 'enemy').map(([u]) => u));
  else minorSeq(e);
}

/** 对局结束清理缓存 */
export function resetFxCache() { lastMinionPos.clear(); pfxClear(); }

/** 场地入场仪式 */
export function venueIntro(name: string, desc: string) {
  SFX.venue();
  flashBanner($tf('场地 · {0}', [$t(name)]), $t(desc), '#a15bff', 2000);
  const cx = innerWidth / 2, cy = innerHeight / 2;
  setTimeout(() => { ring(cx, cy, '#a15bff'); burst(cx, cy, '#a15bff', 24, 200); }, 250);
}