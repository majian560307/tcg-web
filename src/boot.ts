/**
 * 开机预热：静默把「大厅底图 + 本局牌组牌面 + 大厅可见海报」下载完；
 * 进大厅时若还没下完，露一个带进度条的整备界面，下完自动淡出。
 *
 * 设计约束：
 * - 下载在登录页就开始（跟用户打密码并行），不额外等
 * - 只有真的要等才露脸（<250ms 完成就什么都不显示，不闪）
 * - 失败/超时一律放行，绝不把人挡在门外
 * - 缓存命中后第二次进游戏几乎瞬时
 */

import { $t, $tf } from './i18n';
const CSS = `
#boot{position:fixed;inset:0;z-index:9600;display:none;flex-direction:column;align-items:center;justify-content:center;
  gap:16px;background:radial-gradient(120% 90% at 50% 0%,#0b1024 0%,#05060f 62%);opacity:0;transition:opacity .32s ease}
#boot.on{display:flex;opacity:1}
#boot.out{opacity:0}
#boot .bmark{font-family:"ZCOOL QingKe HuangYou",serif;font-size:23px;letter-spacing:.34em;color:#d4a843;
  text-shadow:0 0 18px rgba(212,168,67,.35);margin-left:.34em}
#boot .bsub{font-size:10.5px;letter-spacing:.28em;color:#7e7e92}
#boot .btrack{width:min(60vw,240px);height:2px;background:#171c30;border-radius:2px;overflow:hidden;margin-top:4px}
#boot .bfill{height:100%;width:0;background:linear-gradient(90deg,#7a5c18,#d4a843);transition:width .18s linear}
#boot .bnum{font-size:10px;letter-spacing:.16em;color:#5c5c70;font-variant-numeric:tabular-nums}
#boot .bskip{position:absolute;left:50%;transform:translateX(-50%);bottom:26px;
  background:none;border:0;color:#4f4f62;font-size:11px;letter-spacing:.22em;padding:12px 20px;
  font-family:inherit;cursor:pointer;opacity:0;transition:opacity .3s}
#boot .bskip.on{opacity:1}
`;

let host: HTMLDivElement | null = null;
let fill: HTMLDivElement | null = null;
let numEl: HTMLDivElement | null = null;
let skipBtn: HTMLButtonElement | null = null;
let skipFlag = false;

let total = 0;
let done = 0;
let job: Promise<void> | null = null;
let overlayShown = false;

function mount(): void {
  if (host) return;
  const st = document.createElement('style');
  st.textContent = CSS;
  document.head.appendChild(st);

  host = document.createElement('div');
  host.id = 'boot';
  host.innerHTML = $t(`
    <div class="bmark">衍月之痕</div>
    <div class="bsub">平行宇宙大乱斗 · 整备中</div>
    <div class="btrack"><div class="bfill"></div></div>
    <div class="bnum">0/0</div>
    <button class="bskip" type="button">跳过整备</button>`);
  document.body.appendChild(host);
  fill = host.querySelector('.bfill');
  numEl = host.querySelector('.bnum');
  skipBtn = host.querySelector('.bskip');
  skipBtn!.onclick = () => { skipFlag = true; };
}

function paint(): void {
  const pct = total ? Math.round((done / total) * 100) : 100;
  if (fill) fill.style.width = `${total <= 2 && done < total ? 88 : pct}%`;   // 资源少时不做 x/y 报数，走满即可
  if (numEl) numEl.textContent = total > 2 ? `${done}/${total}` : $t('整备中');
}

function loadOne(url: string): Promise<void> {
  return new Promise((res) => {
    const im = new Image();
    let settled = false;
    const end = () => { if (!settled) { settled = true; res(); } };
    im.onload = end;
    im.onerror = end;               // 单张失败不拖全队
    im.src = url;
    setTimeout(end, 12000);         // 兜底：网络卡死也不挡门
  });
}

/** 并发 6 路预热 */
async function warm(urls: string[]): Promise<void> {
  let idx = 0;
  const worker = async (): Promise<void> => {
    while (idx < urls.length) {
      if (skipFlag) { done = urls.length; paint(); return; }
      const u = urls[idx++];
      await loadOne(u);
      done++;
      paint();
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
}

/** 静默开跑（登录页就调用，与用户输密码并行） */
export function bootStart(collect: () => string[]): void {
  if (job) return;
  const urls = Array.from(new Set(collect().filter(Boolean)));
  total = urls.length;
  if (!total) return;
  job = warm(urls);
}

/** 进大厅前等预热；没下完才露进度条 */
/** 进大厅后闲时把剩下的牌面慢慢拉完（不弹任何 UI）：图鉴/开包就不会再一张张冒 */
export function warmIdle(urls: string[]): void {
  const list = Array.from(new Set(urls.filter(Boolean)));
  if (!list.length) return;
  const idle: (cb: () => void) => void =
    (window as any).requestIdleCallback || ((cb: () => void) => setTimeout(cb, 900));
  idle(() => {
    let i = 0;
    const step = async (): Promise<void> => {
      if (i >= list.length) return;
      await loadOne(list[i++]);
      if (i % 8 === 0) idle(() => void step()); else void step();
    };
    void step();
  });
}

/** 进大厅前等预热；没下完才露进度条 */
export function bootGate(): Promise<void> {
  if (!job || overlayShown) return job ?? Promise.resolve();
  overlayShown = true;
  return (async () => {
    if (done >= total) return;                  // 已经下完：不弹
    const t = window.setTimeout(() => {
      mount();
      host?.classList.add('on');
      paint();
      setTimeout(() => skipBtn?.classList.add('on'), 1400);
    }, 250);
    await job;
    window.clearTimeout(t);
    if (!host || !host.classList.contains('on')) return;
    paint();
    host.classList.add('out');
    window.setTimeout(() => host?.classList.remove('on', 'out'), 340);
  })();
}
