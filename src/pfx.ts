/**
 * pfx.ts —— Canvas2D 加法混合演出层（零素材，全程序化）
 *
 * 分工：fx.ts 管 DOM 级小件（飘字/震屏/横幅/序列帧），这里管"有体积感"的东西：
 * 光束、吸取流、冲击波、法阵、闪电、全屏色罩。
 *
 * 性能：整层只有一张 canvas + 一套 rAF；画面空了自动停帧，不占 CPU。
 * 画法：预烘焙光斑贴图 + globalCompositeOperation='lighter'，几百个粒子也不会掉帧。
 */

export interface Pt { x: number; y: number }

const MOBILE = () => window.matchMedia('(max-width: 760px)').matches;

/* ───────────────────────── 画布 ───────────────────────── */

let cv: HTMLCanvasElement | null = null;
let cx: CanvasRenderingContext2D | null = null;
let W = 0, H = 0;

function ctx2d(): CanvasRenderingContext2D | null {
  if (cv) return cx;
  cv = document.createElement('canvas');
  cv.id = 'pfxLayer';
  cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:94';
  document.body.appendChild(cv);
  cx = cv.getContext('2d');
  resize();
  window.addEventListener('resize', resize);
  return cx;
}
function resize() {
  if (!cv || !cx) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  W = window.innerWidth; H = window.innerHeight;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  cx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

/** 64px 径向光斑，按颜色缓存 —— 所有粒子/光束头尾都用它，避免逐帧建渐变 */
const sprites = new Map<string, HTMLCanvasElement>();
function sprite(color: string): HTMLCanvasElement {
  let s = sprites.get(color);
  if (s) return s;
  s = document.createElement('canvas');
  s.width = s.height = 64;
  const g = s.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(0.28, hexA(color, 0.9));
  grad.addColorStop(0.62, hexA(color, 0.34));
  grad.addColorStop(1, hexA(color, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  sprites.set(color, s);
  return s;
}
function hexA(hex: string, a: number) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/* ───────────────────────── 数据结构 ───────────────────────── */

interface Part {
  mode: 'free' | 'bez';
  x: number; y: number; vx: number; vy: number;
  r: number; life: number; max: number;
  color: string; drag: number; grav: number; glow: number;
  p0?: Pt; p1?: Pt; p2?: Pt; dur?: number;
}
interface Beam {
  a: Pt; b: Pt; color: string; w: number; t: number; grow: number; hold: number; fade: number; wig: number; bend: number;
}
interface Ring { x: number; y: number; r0: number; r1: number; t: number; dur: number; color: string; w: number }
interface Bolt { pts: Pt[]; color: string; t: number; dur: number; w: number; seed: number }
interface Sigil { x: number; y: number; color: string; t: number; dur: number; r: number }
interface Veil { color: string; a: number; t: number; dur: number }

const parts: Part[] = [];
const beams: Beam[] = [];
const orbs: Orb[] = [];
const rings: Ring[] = [];
const bolts: Bolt[] = [];
const sigils: Sigil[] = [];
const veils: Veil[] = [];

let running = false, last = 0;

function kick() {
  if (running) return;
  if (!ctx2d()) return;
  running = true;
  last = performance.now();
  requestAnimationFrame(tick);
}
function busy() {
  return parts.length || beams.length || orbs.length || rings.length || bolts.length || sigils.length || veils.length;
}

function tick(now: number) {
  if (!cx) { running = false; return; }
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  cx.clearRect(0, 0, W, H);
  cx.globalCompositeOperation = 'source-over';
  stepVeils(dt);
  cx.globalCompositeOperation = 'lighter';
  stepRings(dt);
  stepSigils(dt);
  stepBolts(dt);
  stepBeams(dt);
  stepOrbs(dt);
  stepParts(dt);
  cx.globalAlpha = 1;
  if (busy()) requestAnimationFrame(tick);
  else { running = false; cx.clearRect(0, 0, W, H); }
}

/* ───────────────────────── 更新/绘制 ───────────────────────── */

function stepVeils(dt: number) {
  for (let i = veils.length - 1; i >= 0; i--) {
    const v = veils[i];
    v.t += dt;
    const k = v.t / v.dur;
    if (k >= 1) { veils.splice(i, 1); continue; }
    // 快起慢落：前 18% 冲到峰值，之后指数衰减
    const a = k < 0.18 ? (k / 0.18) : Math.pow(1 - (k - 0.18) / 0.82, 1.7);
    cx!.globalAlpha = v.a * a;
    cx!.fillStyle = v.color;
    cx!.fillRect(0, 0, W, H);
  }
  cx!.globalAlpha = 1;
}

function stepRings(dt: number) {
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    r.t += dt;
    const k = r.t / r.dur;
    if (k >= 1) { rings.splice(i, 1); continue; }
    const e = 1 - Math.pow(1 - k, 2.2);
    const rad = r.r0 + (r.r1 - r.r0) * e;
    cx!.globalAlpha = (1 - k) * 0.9;
    cx!.strokeStyle = r.color;
    cx!.lineWidth = Math.max(0.6, r.w * (1 - k * 0.75));
    cx!.beginPath();
    cx!.arc(r.x, r.y, rad, 0, Math.PI * 2);
    cx!.stroke();
  }
  cx!.globalAlpha = 1;
}

function stepSigils(dt: number) {
  for (let i = sigils.length - 1; i >= 0; i--) {
    const s = sigils[i];
    s.t += dt;
    const k = s.t / s.dur;
    if (k >= 1) { sigils.splice(i, 1); continue; }
    const inK = Math.min(1, k / 0.22);
    const alpha = inK * (k > 0.6 ? 1 - (k - 0.6) / 0.4 : 1);
    const sc = 0.72 + 0.34 * Math.min(1, k / 0.5);
    const R = s.r * sc;
    cx!.save();
    cx!.translate(s.x, s.y);
    cx!.globalAlpha = alpha * 0.85;
    cx!.strokeStyle = s.color;
    cx!.lineWidth = 2;
    cx!.beginPath(); cx!.arc(0, 0, R, 0, Math.PI * 2); cx!.stroke();
    cx!.globalAlpha = alpha * 0.55;
    cx!.lineWidth = 1;
    cx!.beginPath(); cx!.arc(0, 0, R * 0.72, 0, Math.PI * 2); cx!.stroke();
    cx!.beginPath(); cx!.arc(0, 0, R * 0.42, 0, Math.PI * 2); cx!.stroke();
    // 旋转符环：12 道短刻线 + 6 段弦
    const rot = s.t * 1.9;
    cx!.globalAlpha = alpha * 0.8;
    cx!.lineWidth = 2;
    for (let j = 0; j < 12; j++) {
      const a = rot + (j / 12) * Math.PI * 2;
      const r1 = R * 0.78, r2 = R * 0.94;
      cx!.beginPath();
      cx!.moveTo(Math.cos(a) * r1, Math.sin(a) * r1);
      cx!.lineTo(Math.cos(a) * r2, Math.sin(a) * r2);
      cx!.stroke();
    }
    cx!.globalAlpha = alpha * 0.5;
    cx!.beginPath();
    for (let j = 0; j < 6; j++) {
      const a = -rot * 0.7 + (j / 6) * Math.PI * 2;
      const px = Math.cos(a) * R * 0.72, py = Math.sin(a) * R * 0.72;
      j === 0 ? cx!.moveTo(px, py) : cx!.lineTo(px, py);
    }
    cx!.closePath();
    cx!.stroke();
    cx!.restore();
  }
  cx!.globalAlpha = 1;
}

function stepBolts(dt: number) {
  for (let i = bolts.length - 1; i >= 0; i--) {
    const b = bolts[i];
    b.t += dt;
    const k = b.t / b.dur;
    if (k >= 1) { bolts.splice(i, 1); continue; }
    const jitter = Math.floor(b.t / 0.05) + b.seed;
    const alive = 1 - k;
    const flick = 0.78 + 0.22 * Math.random();
    cx!.lineJoin = 'round';
    cx!.lineCap = 'round';

    // 折线一次算好，三遍描（辉光/色芯/白芯）共形，避免各画各的像散线
    const path: Pt[] = b.pts.map((p, j) => {
      if (j === 0 || j === b.pts.length - 1) return p;
      return {
        x: p.x + Math.sin(j * 2.7 + jitter * 1.31) * 11,
        y: p.y + Math.cos(j * 1.9 + jitter * 0.77) * 9,
      };
    });
    const stroke = (w: number, color: string, alpha: number) => {
      cx!.strokeStyle = color;
      cx!.lineWidth = w;
      cx!.globalAlpha = alpha;
      cx!.beginPath();
      path.forEach((p, j) => (j ? cx!.lineTo(p.x, p.y) : cx!.moveTo(p.x, p.y)));
      cx!.stroke();
    };
    stroke(b.w * 7, b.color, alive * 0.14 * flick);
    stroke(b.w * 3, b.color, alive * 0.45 * flick);
    stroke(b.w * 1.1, '#fdf6ff', alive * 0.95 * flick);

    // 分叉：从主干节点岔出 3 段折的枝，电才像树
    for (let f = 0; f < 3; f++) {
      const idx = 2 + Math.floor(Math.random() * Math.max(1, path.length - 4));
      const o = path[idx];
      let ang = Math.atan2(path[idx + 1].y - o.y, path[idx + 1].x - o.x) + (Math.random() - 0.5) * 1.9;
      let cur = { x: o.x, y: o.y };
      const segs = 3;
      cx!.beginPath();
      cx!.moveTo(cur.x, cur.y);
      for (let q = 0; q < segs; q++) {
        ang += (Math.random() - 0.5) * 1.1;
        const ln = (22 + Math.random() * 40) * (1 - q * 0.28);
        cur = { x: cur.x + Math.cos(ang) * ln, y: cur.y + Math.sin(ang) * ln };
        cx!.lineTo(cur.x, cur.y);
      }
      cx!.strokeStyle = b.color;
      cx!.lineWidth = b.w * 1.5;
      cx!.globalAlpha = alive * (0.55 - f * 0.12);
      cx!.stroke();
      cx!.strokeStyle = '#fdf6ff';
      cx!.lineWidth = b.w * 0.5;
      cx!.globalAlpha = alive * 0.7;
      cx!.stroke();
    }

    // 沿路冒电火花
    if (Math.random() < 0.6) {
      const o = path[Math.floor(Math.random() * path.length)];
      parts.push({
        mode: 'free', x: o.x, y: o.y,
        vx: (Math.random() - 0.5) * 200, vy: (Math.random() - 0.5) * 200,
        r: 2 + Math.random() * 3.5, life: 0, max: 0.2 + Math.random() * 0.25,
        color: Math.random() < 0.5 ? '#ffffff' : b.color, drag: 1.6, grav: 120, glow: 1,
      });
    }
  }
  cx!.globalAlpha = 1;
}

interface Orb {
  a: Pt; c: Pt; b: Pt; color: string;
  t: number; dur: number; w: number;
  star: boolean;
  trailLife: number;
  trail: (Pt & { t: number })[]; onHit?: () => void;
}

/** 能量弹：沿二次曲线飞行，带残影拖尾，到点回调命中 */
export function pfxOrb(from: Pt, to: Pt, color: string, opts: { dur?: number; w?: number; curve?: number; star?: boolean; onHit?: () => void } = {}) {
  if (!ctx2d()) return;
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = (opts.curve ?? 0.18) * len;
  const nx = -dy / len, ny = dx / len;
  const sgn = Math.random() < 0.5 ? -1 : 1;
  orbs.push({
    a: from, b: to,
    c: { x: (from.x + to.x) / 2 + nx * bend * sgn, y: (from.y + to.y) / 2 + ny * bend * sgn - len * 0.06 },
    color, t: 0, dur: opts.dur ?? 0.34, w: opts.w ?? 8, star: !!opts.star,
    trailLife: Math.max(0.16, Math.min(0.9, (opts.dur ?? 0.34) * 1.5)),
    trail: [], onHit: opts.onHit,
  });
  kick();
}

function orbPos(o: Orb, k: number): Pt {
  const u = 1 - k;
  return {
    x: u * u * o.a.x + 2 * u * k * o.c.x + k * k * o.b.x,
    y: u * u * o.a.y + 2 * u * k * o.c.y + k * k * o.b.y,
  };
}

function stepOrbs(dt: number) {
  for (let i = orbs.length - 1; i >= 0; i--) {
    const o = orbs[i];
    o.t += dt;
    const k = Math.min(1, o.t / o.dur);
    const p = orbPos(o, Math.pow(k, 0.72)); // 出膛即快、末段略缓，像被推出去而不是从静止起步
    // 按距离补点：每 ~6px 一个采样，拖尾才会是连续光带而不是一串点
    const last = o.trail.length ? o.trail[o.trail.length - 1] : p;
    const gap = Math.hypot(p.x - last.x, p.y - last.y);
    const steps = Math.min(30, Math.max(1, Math.round(gap / 6)));
    for (let q = 1; q <= steps; q++) {
      o.trail.push({ x: last.x + (p.x - last.x) * (q / steps), y: last.y + (p.y - last.y) * (q / steps), t: o.t });
    }
    // 只留最近 0.34 秒的路径（导弹尾焰长度），超长路径也不会糊成一整条
    while (o.trail.length && o.t - o.trail[0].t > o.trailLife) o.trail.shift();
    // 尾焰火星：小而暗，只做点缀，不能抢拖尾
    if (Math.random() < 0.5) {
      parts.push({
        mode: 'free', x: p.x + (Math.random() - 0.5) * 8, y: p.y + (Math.random() - 0.5) * 8,
        vx: (Math.random() - 0.5) * 40, vy: (Math.random() - 0.5) * 40,
        r: 1.4 + Math.random() * 2.2, life: 0, max: 0.18 + Math.random() * 0.22,
        color: o.color, drag: 1.4, grav: 0, glow: 0.7,
      });
    }
    // 拖尾：连续的锥形光带（不是一串点），头粗尾细、从头色渐隐到全透
    const tr = o.trail;
    if (tr.length >= 3) {
      const n = tr.length;
      const L: Pt[] = [], R: Pt[] = [];
      for (let j = 0; j < n; j++) {
        const f = j / (n - 1);
        const w2 = o.w * (0.05 + 1.45 * Math.pow(f, 0.85));
        const pa = tr[Math.max(0, j - 1)], pb = tr[Math.min(n - 1, j + 1)];
        let dx = pb.x - pa.x, dy = pb.y - pa.y;
        const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
        L.push({ x: tr[j].x - dy * w2, y: tr[j].y + dx * w2 });
        R.push({ x: tr[j].x + dy * w2, y: tr[j].y - dx * w2 });
      }
      const head = tr[n - 1], tail = tr[0];
      const g = cx!.createLinearGradient(head.x, head.y, tail.x, tail.y);
      g.addColorStop(0, hexA(o.color, 0.9));
      g.addColorStop(0.22, hexA(o.color, 0.55));
      g.addColorStop(0.62, hexA(o.color, 0.12));
      g.addColorStop(1, hexA(o.color, 0));
      cx!.globalAlpha = 1;
      cx!.fillStyle = g;
      cx!.beginPath();
      cx!.moveTo(L[0].x, L[0].y);
      for (let j = 1; j < n; j++) cx!.lineTo(L[j].x, L[j].y);
      for (let j = n - 1; j >= 0; j--) cx!.lineTo(R[j].x, R[j].y);
      cx!.closePath();
      cx!.fill();
      // 白热芯线：整条拖尾的中轴，尖细、透亮
      const gc = cx!.createLinearGradient(head.x, head.y, tail.x, tail.y);
      gc.addColorStop(0, 'rgba(255,255,255,0.95)');
      gc.addColorStop(0.45, 'rgba(255,255,255,0.45)');
      gc.addColorStop(1, 'rgba(255,255,255,0)');
      cx!.strokeStyle = gc;
      cx!.lineWidth = Math.max(1.2, o.w * 0.34);
      cx!.lineJoin = 'round';
      cx!.lineCap = 'round';
      cx!.beginPath();
      for (let j = 0; j < n; j++) (j ? cx!.lineTo : cx!.moveTo).call(cx!, tr[j].x, tr[j].y);
      cx!.stroke();
    }
    // 弹头：外晕 + 白核 +（导弹）十字星芒与迎风拉丝
    const sp = sprite(o.color), sw = sprite('#ffffff');
    const hr = o.w * (o.star ? 2.9 : 2.2);
    cx!.globalAlpha = 0.85;
    cx!.drawImage(sp, p.x - hr, p.y - hr, hr * 2, hr * 2);
    cx!.globalAlpha = 1;
    cx!.drawImage(sw, p.x - o.w * 0.85, p.y - o.w * 0.85, o.w * 1.7, o.w * 1.7);
    if (o.star) {
      const prev = tr.length >= 2 ? tr[tr.length - 2] : { x: p.x - 1, y: p.y };
      let dx = p.x - prev.x, dy = p.y - prev.y;
      const l = Math.hypot(dx, dy) || 1; dx /= l; dy /= l;
      const nx = -dy, ny = dx;
      const len = o.w * 5.2, wid = o.w * 0.5;
      // 沿飞行方向的迎风尾焰
      const g2 = cx!.createLinearGradient(p.x, p.y, p.x - dx * len, p.y - dy * len);
      g2.addColorStop(0, 'rgba(255,255,255,0.9)');
      g2.addColorStop(0.35, hexA(o.color, 0.7));
      g2.addColorStop(1, hexA(o.color, 0));
      cx!.strokeStyle = g2; cx!.lineWidth = o.w * 0.5;
      cx!.beginPath(); cx!.moveTo(p.x, p.y); cx!.lineTo(p.x - dx * len, p.y - dy * len); cx!.stroke();
      // 侧向星芒
      cx!.strokeStyle = 'rgba(255,255,255,0.55)';
      cx!.lineWidth = Math.max(1, o.w * 0.22);
      cx!.beginPath();
      cx!.moveTo(p.x - nx * wid * 3, p.y - ny * wid * 3); cx!.lineTo(p.x + nx * wid * 3, p.y + ny * wid * 3);
      cx!.moveTo(p.x - nx * wid, p.y - ny * wid); cx!.lineTo(p.x + nx * wid, p.y + ny * wid);
      cx!.stroke();
    }
    if (k >= 1) {
      const cb = o.onHit;
      orbs.splice(i, 1);
      cb && cb();
    }
  }
  cx!.globalAlpha = 1;
}

function stepBeams(dt: number) {
  for (let i = beams.length - 1; i >= 0; i--) {
    const b = beams[i];
    b.t += dt;
    const total = b.grow + b.hold + b.fade;
    if (b.t >= total) { beams.splice(i, 1); continue; }
    const gk = Math.min(1, b.t / b.grow);
    const ease = 1 - Math.pow(1 - gk, 3);
    const fadeK = b.t > b.grow + b.hold ? Math.max(0, 1 - (b.t - b.grow - b.hold) / b.fade) : 1;

    // 采样路径：可选弧线（bend）+ 高频抖动 → 能量束而非直线
    const len = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) || 1;
    const nx = -(b.b.y - b.a.y) / len, ny = (b.b.x - b.a.x) / len;
    const ctrl = { x: (b.a.x + b.b.x) / 2 + nx * b.bend, y: (b.a.y + b.b.y) / 2 + ny * b.bend };
    const SEG = Math.max(18, Math.min(110, Math.round(len / 9)));
    const pts: Pt[] = [];
    for (let j = 0; j <= SEG; j++) {
      const p = (j / SEG) * ease;
      const u = 1 - p;
      const bx = u * u * b.a.x + 2 * u * p * ctrl.x + p * p * b.b.x;
      const by = u * u * b.a.y + 2 * u * p * ctrl.y + p * p * b.b.y;
      const jit = Math.sin(p * Math.PI) * b.wig;
      pts.push({
        x: bx + Math.sin(p * 7.5 + b.t * 16) * jit,
        y: by + Math.cos(p * 9.5 + b.t * 14) * jit,
      });
    }
    const sp = sprite(b.color);
    // 外层体积：沿程收窄的光斑链（枪形），脉动着
    for (let j = 0; j < pts.length; j++) {
      const p = j / (pts.length - 1);
      const rad = b.w * (2.1 - 1.15 * p) * (1 + 0.06 * Math.sin(b.t * 26 + j * 0.9));
      cx!.globalAlpha = 0.42 * fadeK;
      cx!.drawImage(sp, pts[j].x - rad, pts[j].y - rad, rad * 2, rad * 2);
    }
    // 白热芯：也用光斑链画，才收得出"枪尖"
    const wp = sprite('#fffdf6');
    for (let j = 0; j < pts.length; j++) {
      const p = j / (pts.length - 1);
      const rad = b.w * (0.62 - 0.42 * p) * (1 + 0.05 * Math.sin(b.t * 34 + j * 1.7));
      cx!.globalAlpha = 0.85 * fadeK;
      cx!.drawImage(wp, pts[j].x - rad, pts[j].y - rad, rad * 2, rad * 2);
    }
    // 极细中轴，把光斑链串成连续束
    cx!.lineCap = 'round';
    cx!.strokeStyle = '#ffffff';
    cx!.lineWidth = Math.max(1, b.w * 0.16);
    cx!.globalAlpha = 0.75 * fadeK;
    cx!.beginPath();
    for (let j = 0; j < pts.length; j++) j ? cx!.lineTo(pts[j].x, pts[j].y) : cx!.moveTo(pts[j].x, pts[j].y);
    cx!.stroke();
    // 枪口辉光 + 弹头
    const mz = b.w * 2.6;
    cx!.globalAlpha = 0.6 * fadeK;
    cx!.drawImage(sp, b.a.x - mz, b.a.y - mz, mz * 2, mz * 2);
    const hp = pts[pts.length - 1];
    const hr = b.w * (1.1 + 1.4 * (1 - ease)) * 1.9;
    cx!.globalAlpha = 0.95 * fadeK;
    cx!.drawImage(sp, hp.x - hr, hp.y - hr, hr * 2, hr * 2);
  }
  cx!.globalAlpha = 1;
}


function stepParts(dt: number) {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.life += dt;
    const k = p.life / p.max;
    if (k >= 1) { parts.splice(i, 1); continue; }
    if (p.mode === 'bez') {
      // 吸取流：加速吸向终点（k²），近端变亮变大
      const t = Math.pow(Math.min(1, p.life / (p.dur ?? 0.6)), 1.9);
      const u = 1 - t;
      const P0 = p.p0!, P1 = p.p1!, P2 = p.p2!;
      p.x = u * u * P0.x + 2 * u * t * P1.x + t * t * P2.x;
      p.y = u * u * P0.y + 2 * u * t * P1.y + t * t * P2.y;
      p.r = 2.8 + 5 * t;
    } else {
      p.vx *= 1 - p.drag * dt;
      p.vy = p.vy * (1 - p.drag * dt) + p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.r *= 1 - 0.55 * dt;
    }
    const alpha = Math.min(1, (1 - k) * 2.2) * p.glow;
    const r = Math.max(0.8, p.r);
    cx!.globalAlpha = alpha;
    cx!.drawImage(sprite(p.color), p.x - r, p.y - r, r * 2, r * 2);
  }
  cx!.globalAlpha = 1;
}

/* ───────────────────────── 对外 API ───────────────────────── */

/** dev：读活体光束用于对位校验 */
export function pfxDebug() {
  return {
    beams: beams.map(b => ({ a: { ...b.a }, b: { ...b.b }, t: b.t, w: b.w })),
    parts: parts.length, rings: rings.length, sigils: sigils.length, veils: veils.length,
    orbs: orbs.map(o => ({ k: Math.min(1, o.t / o.dur), w: o.w, trail: o.trail.length, a: { ...o.a }, b: { ...o.b }, star: o.star })),
  };
}

export function pfxBeam(from: Pt, to: Pt, color: string, o: { w?: number; grow?: number; hold?: number; fade?: number; wig?: number; bend?: number } = {}) {
  beams.push({
    a: from, b: to, color, w: o.w ?? 7,
    t: 0, grow: o.grow ?? 0.16, hold: o.hold ?? 0.12, fade: o.fade ?? 0.28, wig: o.wig ?? 2.2, bend: o.bend ?? 0,
  });
  kick();
}

/** 命中爆点：双层冲击环 + 四向星芒 + 火花，光束到点必配 */
export function pfxHit(p: Pt, color: string, r = 96) {
  pfxRing(p, color, { r0: 4, r1: r, dur: 0.44, w: 4 });
  pfxRing(p, '#fffdf6', { r0: 2, r1: r * 0.5, dur: 0.24, w: 2 });
  for (let k = 0; k < 4; k++) {
    const a = Math.PI * 0.25 + (k * Math.PI) / 2;
    pfxBeam(
      { x: p.x, y: p.y },
      { x: p.x + Math.cos(a) * r * 0.95, y: p.y + Math.sin(a) * r * 0.95 },
      '#fffdf6', { w: 3, grow: 0.07, hold: 0.03, fade: 0.2, wig: 0 },
    );
  }
  pfxBurst(p, color, 22, 0, 430);
}

export function pfxRing(p: Pt, color: string, o: { r0?: number; r1?: number; dur?: number; w?: number } = {}) {
  rings.push({ x: p.x, y: p.y, r0: o.r0 ?? 6, r1: o.r1 ?? 120, dur: o.dur ?? 0.55, color, w: o.w ?? 3, t: 0 });
  kick();
}

export function pfxBurst(p: Pt, color: string, n = 18, spread = 150, speed = 340) {
  const cnt = MOBILE() ? Math.round(n * 0.65) : n;
  for (let i = 0; i < cnt; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = speed * (0.35 + Math.random() * 0.9);
    parts.push({
      mode: 'free', x: p.x, y: p.y,
      vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - spread * 0.25,
      r: 2 + Math.random() * 4.5,
      life: 0, max: 0.45 + Math.random() * 0.55,
      color, drag: 2.6, grav: 220, glow: 1,
    });
  }
  kick();
}

/** 吸取流：from → to 的粒子沿二次贝塞尔被吸入，自带加速感 */
export function pfxDrain(from: Pt, to: Pt, color: string, n = 90, dur = 0.85) {
  const cnt = MOBILE() ? Math.round(n * 0.6) : n;
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  for (let i = 0; i < cnt; i++) {
    const side = (Math.random() - 0.5) * 2;
    const bow = side * (28 + Math.random() * 90);
    const s: Pt = {
      x: from.x + (Math.random() - 0.5) * 46,
      y: from.y + (Math.random() - 0.5) * 46,
    };
    const e: Pt = {
      x: to.x + (Math.random() - 0.5) * 26,
      y: to.y + (Math.random() - 0.5) * 26,
    };
    const c: Pt = {
      x: (s.x + e.x) / 2 + nx * bow,
      y: (s.y + e.y) / 2 + ny * bow,
    };
    parts.push({
      mode: 'bez', x: s.x, y: s.y, vx: 0, vy: 0,
      r: 2.8, life: -Math.random() * dur * 0.55, max: dur, color,
      drag: 0, grav: 0, glow: 1,
      p0: s, p1: c, p2: e, dur,
    });
  }
  kick();
}

/** 法阵：旋转符环，大招蓄力/伤口标记 */
export function pfxSigil(p: Pt, color: string, dur = 0.9, r = 96) {
  sigils.push({ x: p.x, y: p.y, color, t: 0, dur, r: MOBILE() ? r * 0.72 : r });
  kick();
}

/** 闪电：折线电流（陷阱/雷系） */
export function pfxBolt(from: Pt, to: Pt, color = '#b06bff', segs = 9, dur = 0.34, w = 2.4) {
  const pts: Pt[] = [];
  const dx = to.x - from.x, dy = to.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const off = i === 0 || i === segs ? 0 : (Math.random() - 0.5) * Math.min(70, len * 0.22);
    pts.push({ x: from.x + dx * t + nx * off, y: from.y + dy * t + ny * off });
  }
  bolts.push({ pts, color, t: 0, dur, w, seed: Math.random() * 100 });
  kick();
}

/** 全屏色罩：一闪而过的染色（吸血=暗红，群攻=白闪，陷阱=紫） */
export function pfxVeil(color: string, alpha = 0.4, dur = 0.5) {
  veils.push({ color, a: alpha, t: 0, dur });
  kick();
}

/** 上升余烬（治疗/增益/护盾） */
export function pfxEmbers(p: Pt, color: string, n = 24, spread = 70) {
  const cnt = MOBILE() ? Math.round(n * 0.65) : n;
  for (let i = 0; i < cnt; i++) {
    parts.push({
      mode: 'free',
      x: p.x + (Math.random() - 0.5) * spread,
      y: p.y + (Math.random() - 0.5) * spread * 0.5,
      vx: (Math.random() - 0.5) * 40, vy: -60 - Math.random() * 110,
      r: 1.6 + Math.random() * 3,
      life: 0, max: 0.7 + Math.random() * 0.7,
      color, drag: 1.1, grav: -18, glow: 0.9,
    });
  }
  kick();
}

/** 冲击波：两圈错时的环形波（落地砸击） */
export function pfxShock(p: Pt, color: string, r1 = 180) {
  pfxRing(p, color, { r0: 8, r1, dur: 0.5, w: 4 });
  window.setTimeout(() => pfxRing(p, '#ffffff', { r0: 4, r1: r1 * 0.62, dur: 0.42, w: 2 }), 70);
}

/** 清场（退出战斗/重开） */
export function pfxClear() {
  parts.length = 0; beams.length = 0; orbs.length = 0; rings.length = 0; bolts.length = 0; sigils.length = 0; veils.length = 0;
}
