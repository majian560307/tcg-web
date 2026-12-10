/**
 * music.ts —— BGM 层（登录 / 大厅 / 战场）
 *  - 四首曲子由桌面「卡牌游戏配乐」的 WAV 转 160k mp3（public/music/）
 *  - 双 <audio> 经 WebAudio GainNode 交叉淡入淡出：iOS 上 element.volume 是只读的，
 *    只有走 gain 才能既淡入淡出、又把音乐压在音效下面
 *  - 响度按实测配平（funk 比别的响 2.4dB，压到 .76），再乘总音量 .5
 *  - 自动播放策略：play()/resume() 被拒就挂起，等第一次点击/按键再起
 *  - 页面切到后台暂停，回来接着放
 */
export type TrackKey = 'login' | 'lobby' | 'battle-funk' | 'battle-drums';

const P = import.meta.env.BASE_URL;
const TRACKS: Record<TrackKey, { file: string; gain: number }> = {
  login: { file: `${P}music/login.mp3`, gain: 0.98 },
  lobby: { file: `${P}music/lobby.mp3`, gain: 0.94 },
  'battle-funk': { file: `${P}music/battle-funk.mp3`, gain: 0.76 },
  'battle-drums': { file: `${P}music/battle-drums.mp3`, gain: 0.89 },
};

const MASTER = 0.5;         // BGM 总音量（音效在上层，不抢）
const FADE_MS = 1400;
const KEY = 'tcg-music';

let on = true;
try { const raw = localStorage.getItem(KEY); if (raw) on = JSON.parse(raw).on !== false; } catch { /* ignore */ }

interface Slot { el: HTMLAudioElement; gain: GainNode | null }
let slots: [Slot, Slot] | null = null;
let actx: AudioContext | null = null;
let cur = 0;                          // 当前在放的 slot
let curKey: TrackKey | null = null;
let wantKey: TrackKey | null = null;  // 关掉音乐期间也想放的那首
let pending: TrackKey | null = null;  // 被自动播放策略拦下、等手势

function build(): [Slot, Slot] {
  const mk = () => {
    const el = new Audio();
    el.loop = true;
    el.preload = 'auto';
    el.crossOrigin = 'anonymous';
    return el;
  };
  const a = mk(), b = mk();
  const out: [Slot, Slot] = [{ el: a, gain: null }, { el: b, gain: null }];
  try {
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    const c: AudioContext = new AC();
    for (const s of out) {
      const g = c.createGain();
      g.gain.value = 0;
      c.createMediaElementSource(s.el).connect(g);
      g.connect(c.destination);
      s.gain = g;
    }
    actx = c;
    a.volume = 1; b.volume = 1;
  } catch { actx = null; }   // 没有 WebAudio 就退回 element.volume
  return out;
}
function ensure(): [Slot, Slot] { return (slots ??= build()); }

function vol(s: Slot, v: number) {
  if (s.gain) { try { s.gain.gain.value = v; } catch { /* ignore */ } }
  else s.el.volume = Math.max(0, Math.min(1, v));
}
function volOf(s: Slot) { return s.gain ? +s.gain.gain.value.toFixed(3) : +s.el.volume.toFixed(3); }

const fades = new WeakMap<HTMLAudioElement, number>();
function fade(s: Slot, to: number, ms = FADE_MS, done?: () => void) {
  const prev = fades.get(s.el);
  if (prev) clearInterval(prev);        // 被更新的淡变取代
  const from = volOf(s);
  const t0 = performance.now();
  const t = window.setInterval(() => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    vol(s, from + (to - from) * k);
    if (k >= 1) { clearInterval(t); fades.delete(s.el); done?.(); }
  }, 40);
  fades.set(s.el, t);
}

export function getMusicOn() { return on; }
export function setMusicOn(v: boolean) {
  on = v;
  localStorage.setItem(KEY, JSON.stringify({ on }));
  if (!on) stopMusic();
  else if (wantKey) playTrack(wantKey);
}

/** 切场景时调；同一首不会重起 */
export function playTrack(key: TrackKey) {
  wantKey = key;
  if (!on) { pending = key; return; }
  const s = ensure();
  if (curKey === key) {
    // 同曲：只补「被策略拦下 / 后台暂停」的情况
    const a = s[cur];
    if (a.el.paused) start(a, key, TRACKS[key].gain * MASTER);
    return;
  }
  const next = 1 - cur;
  const a = s[next];
  const prev = s[cur];
  start(a, key, TRACKS[key].gain * MASTER);
  fade(prev, 0, FADE_MS, () => { try { prev.el.pause(); } catch { /* ignore */ } });
  cur = next;
  curKey = key;
}

function start(s: Slot, key: TrackKey, target: number) {
  const t = TRACKS[key];
  if (s.el.src !== new URL(t.file, location.origin).href) s.el.src = t.file;
  s.el.dataset.key = key;
  fade(s, target, FADE_MS);
  if (actx && actx.state === 'suspended') void actx.resume().catch(() => { /* ignore */ });
  const p = s.el.play();
  if (p && typeof p.catch === 'function') p.catch(() => { pending = key; });
}

export function stopMusic() {
  if (!slots) { curKey = null; return; }
  for (const s of slots) {
    fade(s, 0, 500, () => { try { s.el.pause(); } catch { /* ignore */ } });
  }
  curKey = null;
}

/** 第一次用户手势：把挂起的曲目放出来 */
export function unlockMusic() {
  if (!on) return;
  if (actx && actx.state === 'suspended') void actx.resume().catch(() => { /* ignore */ });
  if (!wantKey || !slots) return;
  pending = null;
  const s = slots[cur];
  if (s.el.paused && curKey === wantKey) start(s, wantKey, TRACKS[wantKey].gain * MASTER);
  else playTrack(wantKey);
}

/** 战场配乐跟宇宙属性走：熔核/长明=Funk，日常/静默=军鼓 */
export function battleTrackFor(env?: string | null): TrackKey {
  return env === 'Vulcano' || env === 'HolyGround' ? 'battle-funk' : 'battle-drums';
}

// 调试口（验收用）
(window as any).__bgm = {
  get cur() { return curKey; },
  get on() { return on; },
  get ctx() { return actx?.state ?? 'none'; },
  get vols() {
    return (slots ?? []).map(s => ({
      src: (s.el.src || '').split('/').pop(), v: volOf(s), paused: s.el.paused, t: +s.el.currentTime.toFixed(2),
    }));
  },
};

// 页面切后台暂停，回来接着放
document.addEventListener('visibilitychange', () => {
  if (!slots) return;
  for (const s of slots) {
    if (document.hidden) {
      if (!s.el.paused) { s.el.dataset.resume = '1'; s.el.pause(); }
    } else if (s.el.dataset.resume === '1' && on) {
      delete s.el.dataset.resume;
      void s.el.play().catch(() => { /* ignore */ });
    }
  }
});
