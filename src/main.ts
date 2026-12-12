/**
 * main.ts —— UI 路由层：大厅 → 对战 → 结算；收藏/构筑/开包/兑换弹层。
 *
 * 关键设定：对手也是一个「玩家」，只是由程序代打——
 * 他有自己的名字、主题牌组（meta.OPPONENTS 预设），输赢计入他的世界。
 */
import type { BattleState, Side, Minion, CardDef, Rarity } from './types';
import { CONST } from './types';
import { newBattle, sideName, CARD_BY_ID, ALL_CARDS } from './engine';
import { startBattle, playCard, attack, endTurn, useHeroPower, canPlayCard, fusionSummon } from './battle';
import { FUSIONS, availableFusions } from './skills';
import { makeMinion } from './effects';
import { aiStep } from './ai';
import { envById, ENVS } from './engine';
import {
  snapshot, diffAndPlayFx, cacheMinionPositions, resetFxCache, venueIntro,
  previewFx,
  unlockAudio, getFxSettings, setFxSettings, SFX,
} from './fx';
import { pfxDebug } from './pfx';
import { cardArtSVG, minionArtSVG, cardArtHTML } from './art';
import { playTrack, unlockMusic, battleTrackFor, getMusicOn, setMusicOn } from './music';
import { adminBanUser, adminResetUser, adminSaveUser, adminSetPass, adminUserDetail, adminUsers, api, applyWire, fetchLeaderboard, hydrateState, login as netLogin, logout as netLogout, myScripts, pullSave, pushSave, register as netRegister, reportResult, roomGet, roomLeave, roomPutState, roomResult, roomSendAction, scriptStream, serializeState, startMatchmaking, swapMirror, type AdminRow, type ArchItem, type LBRow, type MatchResult, type MatchSession, type NetUser, type ScriptFrame, whoami, wireAttack, wireEnd, wireFusion, wireHeroPower, wirePlay } from './net';
import { bootStart, bootGate, warmIdle } from './boot';

/** 影片海报在 data 里是站根相对路径，得补上站点 base（/tcg/）；否则挂在子目录下全 404 */
const assetUrl = (u: string) => /^(https?:|data:)/.test(u) ? u
  : import.meta.env.BASE_URL.replace(/\/$/, '') + (u.startsWith('/') ? u : `/${u}`);

/** 海报类卡面统一走 384w 变体（scripts/make-thumbs.py 生成）；大图/详情页仍用原图 */
const thumbOf = (u: string) => u
  .replace('/cards/', '/cards/m/')
  .replace('/cinema-posters/', '/cinema-posters/m/')
  .replace(/\.(png|jpe?g|webp)$/i, '.webp');
import {
  type SaveData, loadSave, saveSave, grantNewbieGift,
  openPack, canOpenPack, craft, disenchant, checkDeck, resolveDeckCards, pityProgress,
  redeemCinemaCode, recordMatch, CINEMA_GRANTS, CINEMA_FILMS, CINEMA_FOLDER, isCinemaCard,
  OPPONENTS, deckFromIds, pickVenue, venueCards,
  COLLECTIBLE, PACK_COST, DECK_SIZE, FIELD_SIZE, MAX_COPIES, CRAFT_COST, DISCARD_GAIN,
  emptySave, autoFillDeck,
} from './meta';
import { $t, $tf, initLocale, setLocale, watchDom, curLocale, localizeDom, LOCALES, type Locale } from './i18n';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const KW_RAW: Record<string, string> = {
  Taunt: $t('嘲讽'), Shield: $t('圣盾'), Lifesteal: $t('吸血'), Venomous: $t('毒'), Stun: $t('眩晕'),
  Charge: $t('冲锋'), Battlecry: $t('战吼'), Deathrattle: $t('亡语'), Stealth: $t('潜行'), Reborn: $t('复生'),
};
const kwZh = (k: string) => $t(KW_RAW[k] ?? k);
const RARITY_RAW: Record<Rarity, string> = { Common: '普通', Uncommon: '精良', Rare: '稀有', Epic: '史诗', Legendary: '传说', Mythic: '隐藏' };
/** 渲染时查词条（别在模块作用域求值：那时候词典还没加载，会把中文锁死） */
const rarityZh = (r: Rarity) => $t(RARITY_RAW[r] ?? r);
const RARITY_ORDER: Rarity[] = ['Mythic', 'Legendary', 'Epic', 'Rare', 'Uncommon', 'Common'];

let save: SaveData = loadSave();
let st: BattleState;
let pendingAttack = -1;
let pendingFusion: string | null = null; // 合体召唤：已选配方，等点第二个素材
let currentOpp = OPPONENTS[0];
let prevSnap: ReturnType<typeof snapshot> | null = null;
let aiTimer = 0;
let aiGuard = 0;

// ── 联机态（与平行宇宙电影院账号打通）──
let netUser: NetUser | null = null;
let mm: MatchSession | null = null; // 匹配中会话
let online: { rid: string; role: 'host' | 'guest'; lastSeq: number; oppSeen: boolean; deckApplied: boolean; t0: number; stalled: boolean } | null = null;
let tickTimer = 0;
let localVersion = 0; // 房主状态版本号（guest 按版本变化重绘）
let remoteVersion = -1;
let netSeed = 0;
let netPlayerDeck: import('./types').CardDef[] = [];
let hostActed = false; // 房主已本地行动 → 不再接受 guest 卡组重建

// ────────────────────────── 存档上云（云端权威 · 本地缓存）──────────────────────────
// 登录后对齐一次：云端有档 → 拉下来覆盖本地；云端没档 → 把本地推上去。
// 之后每次改动 800ms 防抖推一次；服务器按 client_ts 判新旧，被管理员/多端改过回 409 并带回云端那份。
const CLOUD_TS_KEY = 'tcg_cloud_ts';
const DIRTY_KEY = 'tcg_dirty';
let cloudTs = localStorage.getItem(CLOUD_TS_KEY) || '';
let pushTimer = 0, pushBusy = false, pushQueued = false;
let accountSwitched = false; // 本机换了账号：云端没档时给这份新号开新档，别把上一个人的档推过去

const setCloudTs = (ts: string | null | undefined) => {
  cloudTs = ts || '';
  if (cloudTs) localStorage.setItem(CLOUD_TS_KEY, cloudTs); else localStorage.removeItem(CLOUD_TS_KEY);
};
const markDirty = (on: boolean) => on ? localStorage.setItem(DIRTY_KEY, '1') : localStorage.removeItem(DIRTY_KEY);
const isDirty = () => localStorage.getItem(DIRTY_KEY) === '1';

/** 所有存盘都走这里：写本地 + 排队上云 */
function persist(next: SaveData): SaveData {
  save = saveSave(next);
  if (netUser) { markDirty(true); schedulePush(); }
  return save;
}

function schedulePush() {
  clearTimeout(pushTimer);
  pushTimer = window.setTimeout(() => { void flushPush(); }, 800);
}

async function flushPush(): Promise<void> {
  if (!netUser) return;
  if (pushBusy) { pushQueued = true; return; }
  pushBusy = true;
  try {
    const r = await pushSave(save, cloudTs);
    setCloudTs(r.updated_at);
    markDirty(false);
  } catch (e: any) {
    if (e?.status === 409 && e?.payload?.data) {
      adoptCloud(e.payload.data, e.payload.updated_at);
      toast($t('云端存档有更新（多端或管理员改动），已改用云端那份'), 'warn');
    }
    // 其它错误（断网等）：留着 dirty 标记，回大厅或下次改动时再推
  } finally {
    pushBusy = false;
    if (pushQueued) { pushQueued = false; schedulePush(); }
  }
}

function adoptCloud(data: any, ts?: string | null) {
  const merged: SaveData = { ...emptySave(), ...(data || {}) };
  if (merged.deck.length < DECK_SIZE) merged.deck = autoFillDeck(merged.deck, merged.collection);
  save = saveSave(merged);
  markDirty(false);
  if (ts) setCloudTs(ts);
  if ($('view-battle') && $('view-battle').style.display === 'none') refreshAll();
  else renderNavWallet();
}

/** 登录 / 换端时对齐一次：本机没改过 → 云端说了算；云端没档 → 把本机推上去 */
async function syncSaveWithCloud() {
  if (!netUser) return;
  try {
    const r = await pullSave();
    if (r.data) {
      if (isDirty()) { void flushPush(); return; }   // 本机有没推上去的改动：本地优先
      if (r.updated_at && r.updated_at !== cloudTs) { adoptCloud(r.data, r.updated_at); toast($t('存档已与云端同步')); }
      else setCloudTs(r.updated_at);
    } else {
      // 云端还没这份档：换号就开新档（带新手礼盒），同一账号则把本机进度传上去
      if (accountSwitched) save = saveSave(grantNewbieGift(emptySave()));
      accountSwitched = false;
      const pr = await pushSave(save, '');
      setCloudTs(pr.updated_at);
      markDirty(false);
    }
  } catch { /* 断网照玩，下次再同步 */ }
}

/** 回大厅时轻量校验：管理员刚改过档 / 别的设备玩过 → 拉回来 */
async function refreshSaveFromCloud() {
  if (!netUser || isDirty()) return;
  try {
    const r = await pullSave();
    if (r.updated_at && r.updated_at !== cloudTs) { adoptCloud(r.data, r.updated_at); toast($t('检测到账号数据更新，已刷新')); }
  } catch { /* ignore */ }
}

// ────────────────────────── 视图路由（Gemini 借鉴：四独立整页 + 战斗页）──────────────────────────
type Page = 'home' | 'builder' | 'collection' | 'profile' | 'admin';
let curPage: Page = 'home';
const PAGE_VIEW: Record<Page, string> = { home: 'view-home', builder: 'view-builder', collection: 'view-collection', profile: 'view-profile', admin: 'view-admin' };

let warmedAll = false;
function warmAllOnce() {
  if (warmedAll) return;
  warmedAll = true;
  const c: any = (navigator as any).connection;
  if (c && (c.saveData || /2g/.test(c.effectiveType || ''))) return;   // 省流/2G 不预取
  if (window.matchMedia('(max-width:760px)').matches) return;          // 手机交给懒加载，别偷跑流量
  setTimeout(() => warmIdle(ALL_CARDS.filter(x => x.poster).map(x => x.poster!)), 2000);
}

function show(view: 'home' | 'battle') {
  const inBattle = view === 'battle';
  document.body.classList.toggle('in-battle', inBattle);
  // 战场底图跟着宇宙属性换：四个场地各一张（CSS 用 body[data-env] 选图）
  document.body.dataset.env = inBattle ? (st?.environment ?? '') : '';
  // BGM：战场曲跟宇宙属性绑，闸门没开就是登录曲，开了就是大厅曲
  playTrack(inBattle ? battleTrackFor(st?.environment) : netUser ? 'lobby' : 'login');
  $('topNav').style.display = inBattle ? 'none' : '';
  $('view-battle').style.display = inBattle ? '' : 'none';
  if (!inBattle) {
    void bootGate();
    warmAllOnce();          // 进厅后闲时把 146 张牌面拉完（省流/龟速网自动放弃）
  }
  if (inBattle) {
    for (const id of Object.values(PAGE_VIEW)) $(id).style.display = 'none';
  } else {
    showPage(curPage);
  }
}

function showPage(p0: Page) {
  const p: Page = (p0 === 'admin' && !(netUser && netUser.isAdmin)) ? 'home' : p0;
  curPage = p;
  document.body.classList.remove('in-battle');
  $('topNav').style.display = '';
  $('view-battle').style.display = 'none';
  for (const [k, id] of Object.entries(PAGE_VIEW)) $(id).style.display = k === p ? '' : 'none';
  document.querySelectorAll('#topNav .tabs button').forEach(b => b.classList.toggle('on', (b as HTMLElement).dataset.page === p));
  // 切页回顶（手机上构筑页能滚到 12000px，返回大厅时停在原地等于顶栏都看不见）
  try { window.scrollTo(0, 0); } catch { /* noop */ }
  // 入场动画重播
  const v = $(PAGE_VIEW[p]); v.style.animation = 'none'; void v.offsetHeight; v.style.animation = '';
  renderNavWallet();
  if (p === 'home') { renderLobby(); void refreshSaveFromCloud(); }
  else if (p === 'builder') renderBuilderPage();
  else if (p === 'collection') renderCollectionPage();
  else if (p === 'admin') renderAdminPage();
  else renderProfile();
}
/** 存档变了：刷新钱包 + 重绘当前页（面板/弹窗开着时也同步其 meta） */
function refreshAll() {
  renderNavWallet();
  if ($('view-battle').style.display !== 'none') return; // 战斗中不打断
  showPage(curPage);
  (window as any).__panelRerender?.();
}
document.querySelectorAll('#topNav .tabs button').forEach(b => {
  (b as HTMLElement).onclick = () => showPage((b as HTMLElement).dataset.page as Page);
});

function renderNavWallet() {
  const ab = $('navAdmin');
  if (ab) {
    const on = !!(netUser && netUser.isAdmin);
    ab.style.display = on ? '' : 'none';
    ab.classList.toggle('on', on && curPage === 'admin');
  }
  const el = $('navWallet'); if (!el) return;
  const owned = Object.keys(save.collection).length;
  el.innerHTML = $tf('◈ <b>{0}</b> · 💎 {1}<span class="w-colls"> · 图鉴 {2}/{3}</span>', [save.gold, save.dust, owned, COLLECTIBLE.length])
    + (netUser && typeof netUser.tokens === 'number' ? ' · ' + $tf('🎫 通证 {0}', [netUser.tokens]) : '');
}

/** 大厅数据格（独立函数：开包后要原地重画，不能重建整页，否则揭示结果被清掉） */
function homeStatsHTML() {
  const owned = Object.keys(save.collection).length;
  return $tf(`
    <div class="stat"><div class="v">{0}胜 {1}负</div><div class="k">战绩</div></div>
    <div class="stat"><div class="v" style="color:var(--gold)">◈ {2}</div><div class="k">碎片（100 = 1 包）</div></div>
    <div class="stat"><div class="v" style="color:var(--r-Epic)">💎 {3}</div><div class="k">粉尘（合成用）</div></div>
    <div class="stat"><div class="v">{4}/{5}</div><div class="k">已收藏卡种</div></div>`, [save.wins, save.losses, save.gold, save.dust, owned, COLLECTIBLE.length]);
}
/** 个人中心数据格 */
function profileStatsHTML() {
  const owned = Object.keys(save.collection).length;
  const winRate = save.wins + save.losses > 0 ? Math.round(save.wins / (save.wins + save.losses) * 100) : 0;
  return $tf(`
    <div class="stat"><div class="v">{0}胜 {1}负</div><div class="k">总战绩 · 胜率 {2}%</div></div>
    <div class="stat"><div class="v" style="color:var(--gold)">◈ {3}</div><div class="k">碎片</div></div>
    <div class="stat"><div class="v" style="color:var(--r-Epic)">💎 {4}</div><div class="k">粉尘</div></div>
    <div class="stat"><div class="v">{5}/{6}</div><div class="k">图鉴收集</div></div>
    <div class="stat"><div class="v" style="color:var(--amber)">{7}/{8}</div><div class="k">成就墙点亮</div></div>
    <div class="stat"><div class="v">{9}/{10}</div><div class="k">出战牌组</div></div>`, [save.wins, save.losses, winRate, save.gold, save.dust, owned, COLLECTIBLE.length, save.cinemaRedeemed.length, CINEMA_FILMS.length, save.deck.length, DECK_SIZE]);
}
/** 只重画数据格：凡是原地更新存档（开包、兑换成就码）的动作，都要叫一次，否则数字看着像没扣 */
function refreshStats() {
  const h = document.getElementById('homeStats'); if (h) h.innerHTML = homeStatsHTML();
  const p = document.getElementById('pfStats'); if (p) p.innerHTML = profileStatsHTML();
}

/** 费用曲线柱状图：只返回柱子（宿主元素自身带 .curve 类，勿再包一层 .curve——否则子项宽度塌成 0）。 */
function curveHTML(deck: CardDef[]) {
  const buckets = new Array(7).fill(0);
  for (const c of deck) buckets[Math.min(6, c.cost)]++;
  const maxB = Math.max(1, ...buckets);
  return buckets.map((n, i) =>
    `<div class="b" style="height:${(n / maxB) * 100}%"><span>${i === 6 ? '6+' : i}</span></div>`).join('');
}

// ── 页 1 · 对战大厅 ──
function renderLobby() {
  renderAcctBar();
  $('homeStats').innerHTML = homeStatsHTML();
  renderFxToggles();
  // 出战卡组确认条
  const deckCards = save.deck.map(id => CARD_BY_ID.get(id)!).filter(Boolean);
  const check = checkDeck(save.deck, save.collection);
  $('lobbyDeckDesc').innerHTML = $tf('<b style="color:var(--cyan);font-size:16px">{0}</b>/{1} 张 · {2}', [save.deck.length, DECK_SIZE, check.ok ? $t('<span style="color:var(--r-Uncommon)">✅ 可出战</span>') : '<span style="color:var(--magenta)">❌ ' + check.errors.join('；') + '</span>']);
  $('lobbyCurve').innerHTML = curveHTML(deckCards);
}

/** 大厅唯一入口：先找真人，匹配不到才由分身代打。虚拟对手不再供玩家挑。 */
function onStartBattle() {
  const check = checkDeck(save.deck, save.collection);
  if (!check.ok) {
    toast($tf('牌组还没编好：{0}', [check.errors[0]]), 'warn');
    showPage('builder');
    return;
  }
  if (!isLoggedIn()) { updateGate(); toast($t('先登录电影院账号再进场')); return; }
  if (mm) { mm.cancel(); mm = null; toast($t('已取消匹配')); return; }
  unlockAudio();
  currentVenue = pickVenue();
  $('battleBtn').textContent = $t('匹配中…');
  const deck = save.deck.slice(0, DECK_SIZE);
  toast($t('正在寻找真人对手…'));
  mm = startMatchmaking(
    myName(), deck,
    (m) => { mm = null; $('battleBtn').textContent = $t('开始对战'); startOnlineMatch(m); },
    () => {
      mm = null; $('battleBtn').textContent = $t('开始对战');
      // 真人等不到：分身自动入位（轮换推荐，不由玩家挑）
      currentOpp = OPPONENTS[(save.wins + save.losses) % OPPONENTS.length];
      toast($tf('没等到真人——「{0}」自动入位代打', [$t(currentOpp.name)]), 'warn');
      startMatch();
    },
    () => { $('battleBtn').textContent = $t('匹配中…'); },
  );
}

/** 真人没接上（房主等不到卡组 / 挑战者等不到牌桌）：分身接手，别把人卡在空桌 */
function aiTakeover(note: string) {
  clearInterval(tickTimer);
  const rid = online?.rid;
  online = null;
  if (rid) roomLeave(rid).catch(() => null);
  currentOpp = OPPONENTS[(save.wins + save.losses) % OPPONENTS.length];
  toast($tf('{0}，改由「{1}」代打', [note, $t(currentOpp.name)]), 'warn');
  startMatch();
}

// ── 特效/音效开关 ──
function renderFxToggles() {
  const host = $('fxToggles');
  if (!host) return;
  const s = getFxSettings();
  host.innerHTML = '';
  const mk = (label: string, key: 'sound' | 'motion') => {
    const b = document.createElement('button');
    b.className = 'fx-toggle' + (s[key] ? ' on' : '');
    b.textContent = `${label} ${s[key] ? $t('开') : $t('关')}`;
    b.onclick = () => {
      const cur = getFxSettings();
      setFxSettings({ ...cur, [key]: !cur[key] });
      if (key === 'sound' && !cur[key]) { unlockAudio(); SFX.turn(); }
      renderFxToggles();
    };
    host.appendChild(b);
  };
  mk($t('🔊 音效'), 'sound');
  mk($t('✨ 特效'), 'motion');
  const mb = document.createElement('button');
  const mon = getMusicOn();
  mb.className = 'fx-toggle' + (mon ? ' on' : '');
  mb.textContent = $tf('🎵 音乐 {0}', [mon ? $t('开') : $t('关')]);
  mb.onclick = () => { setMusicOn(!getMusicOn()); renderFxToggles(); };
  host.appendChild(mb);
}

// ────────────────────────── 对战流程 ──────────────────────────
let currentVenue: ReturnType<typeof pickVenue> | null = null;

// ⚑ TEMP 调试：本地对局注入电影院隐藏卡 —— 洗进出牌堆后，把 10 张全部提到
// 起手 3 张之后的抽牌顶：跳过开局手牌，此后每回合抽 1 张必是隐藏卡，双方对称，
// 对面 AI 同样早早打出给你试强度。验完玩法把 USE 置 false 即可；
// 不碰存档、不进构筑/抽卡池，联机对局不注入。
const CINEMA_TEST_INJECT = false; // 2026-12-09 试打验收通过，解除注入（需要时改 true）
function cinemaRig(st: BattleState) {
  if (!CINEMA_TEST_INJECT) return;
  const hidden = ALL_CARDS.filter(c => c.folder === CINEMA_FOLDER);
  for (const side of ['player', 'enemy'] as Side[]) {
    const deck = st[side].deck;
    for (const c of hidden) {
      const i = deck.findIndex(d => d.id === c.id);
      if (i >= 0) deck.splice(i, 1); // 同 id 若因收藏兑换已在卡组里，先摘掉旧的避免重复
    }
    deck.splice(3, 0, ...hidden); // 起手 3 张(索引0-2)之后按序上顶
  }
}

function startMatch() {
  save = grantNewbieGift(save); // 幂等；首次进入发礼盒
  unlockAudio();
  clearTimeout(aiTimer);
  currentVenue = pickVenue();
  const playerDeck = resolveDeckCards(save.deck);
  const enemyDeck = deckFromIds(currentOpp.deck);
  const field = venueCards(currentVenue);
  st = newBattle({
    seed: (Date.now() ^ (Math.random() * 1e9)) >>> 0,
    playerDeck, enemyDeck,
    environment: currentVenue.id, fieldCards: field,
  });
  cinemaRig(st);
  startBattle(st);
  pendingAttack = -1;
  resetFxCache();
  prevSnap = null;
  save = persist(save);
  show('battle');
  render();
  prevSnap = snapshot(st); // 首帧不 diff（避免开局手牌被当成"出牌"）
  setTimeout(() => venueIntro(currentVenue!.name, currentVenue!.desc), 350);
}

function endMatch(won: boolean | null, serverSettled = false) {
  // 逃跑(won=null)不计场；serverSettled=联机已由房间结算给双方记账，不再客户端重复上报
  if (won !== null) {
    const before = save.gold;
    save = recordMatch(save, won, { opp: $t(currentOpp.name), turns: st.turn, log: st.log });
    $('overR').textContent = won
      ? $tf('获得 ◈{0} 碎片', [save.gold - before])
      : $t('输了不扣钱，攒碎片靠赢');
  } else $('overR').textContent = $t('逃跑不计胜负、不发奖励');
  save = persist(save);
  if (!serverSettled && isLoggedIn() && won !== null) reportResult(won, myName()); // 全服战绩（模拟/单机局）
}

function render() {
  cacheMinionPositions(); // 先缓存旧 DOM 位置（死亡碎裂要用）
  renderZones();
  renderHand();
  renderBar();
  renderLog();
  syncAimLine();
  checkOver();
  if (prevSnap) diffAndPlayFx(prevSnap, st);
  prevSnap = snapshot(st);
}

// ── 攻击瞄准线（Gemini 交互借鉴：打脸还是打随从，贝塞尔连线比一圈描边清楚一个档）──
let aimOrigin: { x: number; y: number } | null = null;
let aimLast = { x: innerWidth / 2, y: innerHeight / 3 };
function syncAimLine() {
  const svg = $('aimSvg');
  const el = pendingAttack >= 0 && isPlayerTurn() ? $('playerSlots').children[pendingAttack] as HTMLElement | undefined : undefined;
  if (!el || $('view-battle').style.display === 'none') { aimOrigin = null; svg.style.display = 'none'; return; }
  const r = el.getBoundingClientRect();
  aimOrigin = { x: r.left + r.width / 2, y: r.bottom - 10 };
  svg.style.display = '';
  drawAim(aimLast.x, aimLast.y);
}
function drawAim(tx: number, ty: number) {
  if (!aimOrigin) return;
  const cx = (aimOrigin.x + tx) / 2, cy = Math.min(aimOrigin.y, ty) - 90;
  $('aimPath').setAttribute('d', `M ${aimOrigin.x} ${aimOrigin.y} Q ${cx} ${cy} ${tx} ${ty}`);
  $('aimRet').setAttribute('transform', `translate(${tx}, ${ty})`);
}
document.addEventListener('mousemove', (e) => {
  aimLast = { x: e.clientX, y: e.clientY };
  if (aimOrigin && !$('panel').classList.contains('open')) { $('aimSvg').style.display = ''; drawAim(e.clientX, e.clientY); }
  else if (aimOrigin) $('aimSvg').style.display = 'none';
});

function renderZones() {
  const eHero = $('enemyHero');
  eHero.querySelector('.name')!.textContent = $t(currentOpp.name) + (online && !online.oppSeen ? $t('（等待中）') : "");
  eHero.querySelector('.hp')!.textContent = String(st.enemy.health);
  const eDeck = $('enemyPile');
  eDeck.textContent = $tf('牌库 {0}', [st.enemy.deck.length]);
  // 选中随从准备打脸时，牌库牌不再抢点击——整块区域都算「打英雄」，否则手机上必点成开牌堆
  const aiming = pendingAttack >= 0 && isPlayerTurn();
  eDeck.classList.toggle('targeting', aiming);
  eDeck.onclick = (ev) => {
    ev.stopPropagation();
    if (aiming) { doAttack('hero'); return; }
    showPile('enemy');
  };
  eHero.classList.toggle('targetable', aiming);
  // 整块（英雄 + 牌库那条）都算打击区：牌库牌选中随从时虽然藏了，仍占位，别让那 28px 变成空点
  const eWrap = $('enemyHeroWrap');
  eWrap.onclick = () => { if (pendingAttack >= 0) doAttack('hero'); };
  eHero.onclick = () => { if (pendingAttack >= 0) doAttack('hero'); };

  // 敌方倒扣手牌：数量必须可见（Gemini 交互借鉴）——「她不抽卡任我打」的根因就是看不见
  renderEnemyHand();

  $('enemySlots').innerHTML = '';
  st.enemy.board.forEach((m, i) => {
    const el = minionEl(m, true);
    if (pendingAttack >= 0 && isPlayerTurn()) {
      el.classList.add('targetable');
      el.onclick = () => doAttack(i);
    }
    $('enemySlots').appendChild(el);
  });
  // 固定 5 轨战线（Gemini demo 同款）：空位画虚线轨占位，上下两排格线永远同列，数量不等也对称
  for (let i = st.enemy.board.length; i < CONST.MAX_BOARD; i++) {
    const lane = document.createElement('div'); lane.className = 'lane';
    $('enemySlots').appendChild(lane);
  }

  const pHero = $('playerHero');
  // 真人玩家 = 电影院账号 ID（未登录时显示「你」；联机对局里对手看到的就是这个）
  pHero.querySelector('.name')!.textContent = myName() || $t('你');
  pHero.querySelector('.hp')!.textContent = String(st.player.health);
  const pDeck = $('playerPile');
  pDeck.textContent = $tf('牌库 {0}', [st.player.deck.length]);
  pDeck.onclick = (ev) => { ev.stopPropagation(); showPile('player'); };
  $('playerSlots').innerHTML = '';
  const fusRecipe = pendingFusion ? FUSIONS.find(f => f.id === pendingFusion) : null;
  st.player.board.forEach((m, i) => {
    const el = minionEl(m, false);
    if (fusRecipe && fusRecipe.materials.includes(m.cardId)) {
      // 合体选材中：素材高亮，点击执行合体
      el.classList.add('fusion-mat');
      el.onclick = () => doFusion(fusRecipe.id);
    } else if (isPlayerTurn() && m.canAttack && !m.hasAttackedThisTurn && !m.stunned && m.attack > 0) {
      el.classList.add('ready');
      el.onclick = () => { pendingAttack = i; pendingFusion = null; render(); };
    }
    $('playerSlots').appendChild(el);
  });
  // 我方同轨：空位虚线轨占位，与敌排格线严格对齐
  for (let i = st.player.board.length; i < CONST.MAX_BOARD; i++) {
    const lane = document.createElement('div'); lane.className = 'lane';
    $('playerSlots').appendChild(lane);
  }
}

// ── 牌库检索窗（Gemini 交互借鉴：牌库内容不可见 = 「卡池空了」恐慌的一半来源）──
function renderEnemyHand() {
  const host = $('enemyHand');
  const n = st.enemy.hand.length;
  host.innerHTML = '';
  for (let i = 0; i < Math.min(n, 10); i++) {
    const cb = document.createElement('div');
    cb.className = 'cb';
    const off = i - (Math.min(n, 10) - 1) / 2;
    cb.style.transform = `rotate(${off * 4}deg) translateY(${Math.abs(off) * 2}px)`;
    host.appendChild(cb);
  }
  if (n > 10) {
    const more = document.createElement('div');
    more.style.cssText = 'color:var(--violet);font-size:11px;align-self:flex-end;margin-left:4px;font-family:Consolas,monospace;';
    more.textContent = `+${n - 10}`;
    host.appendChild(more);
  }
}

function showPile(side: Side) {
  const mine = side === 'player';
  const p = mine ? st.player : st.enemy;
  openPanel(mine ? $t('你的牌库（剩余顺序）') : $tf('{0}的牌库', [$t(currentOpp.name)]), $tf('{0} 张', [p.deck.length]), () => {
    const body = $('panelBody');
    if (!mine) {
      body.innerHTML = $tf(`<div style="color:var(--dim);text-align:center;padding:30px 0;line-height:2">
        对手的手牌与牌库是暗牌——按设定两条时间线互不可见。<br>
        <b style="color:var(--ink);font-size:16px">剩余 {0} 张</b> · 手牌 {1} 张 · 疲劳已叠 {2}</div>`, [p.deck.length, p.hand.length, p.fatigue]);
      return;
    }
    if (!p.deck.length) { body.innerHTML = $t('<div style="color:var(--dim);text-align:center;padding:30px 0">牌库已空——下次抽牌吃疲劳 💥') + (p.fatigue + 1) + '</div>'; return; }
    const fieldIds = new Set(currentVenue ? venueCards(currentVenue).map(c => c.id) : []);
    body.innerHTML = $tf(`<div style="color:var(--dim);font-size:12px;margin-bottom:8px">顶部＝下一张要抽的。宇宙卡（★）双方共用，不占卡组名额。</div>
      <div class="grid-cards">{0}</div>`, [p.deck.map(c => `
        <div class="gcard" style="border-color:var(--r-${c.rarity})">
          <div class="cost">${c.cost}</div>
          <div class="n">${fieldIds.has(c.id) ? '★ ' : ''}${$t(c.name)}</div>
          ${c.type === 'Monster' ? `<div class="atk-hp">⚔${c.attack} ♥${c.health}</div>` : ''}
        </div>`).join('')]);
  });
}

function minionEl(m: Minion, enemy: boolean) {
  const el = document.createElement('div');
  el.className = 'minion';
  el.dataset.uid = String(m.uid);
  const card = CARD_BY_ID.get(m.cardId);
  const skillTip = card?.skill ? $tf(' title="技能：{0}"', [$t(card.skill.text)]) : '';
  el.innerHTML = `
    <div class="mart">${card?.poster ? `<img src="${thumbOf(card.poster)}" alt="" loading="lazy" decoding="async" />` : (card ? minionArtSVG(m.cardId, card.rarity, m.keywords) : '')}</div>
    <div class="n"${skillTip}>${$t(m.name)}${card?.skill ? ' <span class="sk">技</span>' : ''}</div>
    ${m.poisonStacks ? `<div class="poison">毒×${m.poisonStacks}</div>` : ''}
    <div class="kw">${m.keywords.map(k => kwZh(k)).join(' ')}</div>
    <div class="st"><span class="atk">⚔${m.attack}</span><span class="hp">♥${m.health}</span></div>`;
  if (m.health <= 0) el.classList.add('dead');
  return el;
}

function renderHand() {
  const h = $('hand');
  h.innerHTML = '';
  const narrow = window.matchMedia('(max-width:760px)').matches || window.matchMedia('(max-height:520px)').matches;
  st.player.hand.forEach((c, i) => {
    const el = document.createElement('div');
    el.className = 'card';
    const playable = isPlayerTurn() && canPlayCard(st, 'player', i);
    el.classList.add(playable ? 'playable' : 'unplayable');
    const atkHp = c.type === 'Monster' ? `<span class="s"><span class="atk" style="color:var(--gold)">⚔${c.attack}</span><span class="hp" style="color:var(--hp)">♥${c.health}</span></span>` : '';
    const skillLine = c.skill ? `<div class="sk">✦ ${$t(c.skill.text)}</div>` : '';
    el.innerHTML = `<div class="cost">${c.cost}</div><div class="art">${cardArtHTML(c)}</div><div class="n">${$t(c.name)}</div><div class="d">${$t(c.desc) ?? ''}</div>${skillLine}${atkHp}`;
    el.style.borderColor = `var(--r-${c.rarity})`;
    // 持牌扇形（Gemini 构图同款）：绕手行下方的支点微旋 + 抛物线下坠 —— 光转角度弧味不够，中段必须比两翼实打实高出一截
    // 手机竖屏收窄弧角：±12° 在 390 宽上会把两端牌转到屏幕外，且没有 hover 抬平可救
    const mid = (st.player.hand.length - 1) / 2;
    const half = Math.max(1, mid);
    const t = (i - mid) / half;
    const lim = narrow ? 4 : 12;
    const deg = Math.max(-lim, Math.min(lim, (i - mid) * (narrow ? 1.2 : 2.4)));
    const dy = narrow ? 0 : Math.round(16 * t * t);
    el.style.transform = `translateY(${dy}px) rotate(${deg}deg)`;
    h.appendChild(el);
  });
  // 手牌定尺 + 叠压：窄屏先把卡宽算到「整行刚好塞进视口」（--cardw），仍不够才用负 margin 叠压
  const n = st.player.hand.length;
  if (n) {
    const gap = parseFloat(getComputedStyle(h).columnGap) || 8;
    const avail = Math.max(200, (h.clientWidth || window.innerWidth) - 16);
    if (narrow) {
      // 竖屏按宽度定卡；横屏（高 360 左右）还得按高度让步，否则战场会被手牌挤成一条缝
      // 比例 1.8 是「牌面 + 名 2 行 + 描述 2 行 + 技能 1 行 + 攻防」的实测下限；1.424 会把图案压没
      const AR = 1.8;
      // 牌面 + 名2行 + 描述2行 + 技能1行 + 攻防 = 实测 150px 下限；手牌一多卡就变窄，height 不能跟着 width 一起缩
      const MIN_CH = 158;
      const maxCH = Math.min(200, Math.round(window.innerHeight * 0.27));
      const byW = Math.floor((avail - gap * (n - 1)) / n);
      // 横屏高度只有 360 时 maxCH 会压到 97，光按宽度给 118 会让卡变成「宽扁条」，图案又只剩一条缝；
      // 所以卡宽还要被高度反推（maxCH/AR）夹住
      const byH = Math.floor(maxCH / AR);
      const cw0 = Math.max(52, Math.min(118, byW, Math.max(byH, 52)));
      h.style.setProperty('--cardw', `${cw0}px`);
      h.style.setProperty('--cardh', `${Math.max(Math.min(MIN_CH, maxCH), Math.min(maxCH, Math.round(cw0 * AR)))}px`);
    } else {
      h.style.removeProperty('--cardw');
      h.style.removeProperty('--cardh');
    }
    const cw = (h.firstElementChild as HTMLElement)?.offsetWidth ?? 150;
    const total = n * cw + (n - 1) * gap;
    // 扇形 rotate 会让卡片包围盒两端各外扩 cardH*sin(deg)，8 张时约 ±11px；
    // 这只算进「要塞多紧」，不进卡片宽度
    const chNow = (h.firstElementChild as HTMLElement)?.offsetHeight ?? 158;
    const rotSlack = narrow ? Math.round(2 * chNow * Math.sin(4 * Math.PI / 180)) : 0;
    const avail2 = avail - rotSlack;
    const fan = n > 1 && total > avail2 ? -Math.ceil((total - avail2) / (n - 1)) : 0;
    h.style.setProperty('--fan', `${fan}px`);
  }
}

function renderBar() {
  $('mana').textContent = $tf('法力 {0}/{1}', [st.player.mana, st.player.manaCrystals]);
  const env = envById(st.environment);
  $('env').textContent = env ? $tf('宇宙：{0}', [$t(env.name)]) : '';
  $('turn').textContent = $tf('第 {0} 回合 · {1}', [st.turn, isPlayerTurn() ? $t('你的回合') : $tf('{0}行动中', [$t(currentOpp.name)])]);
  const endB = $('endBtn') as HTMLButtonElement;
  endB.disabled = !isPlayerTurn();
  // 无事可做 → 琥珀色呼吸催按（Gemini 交互借鉴：结束回合不该靠玩家自己发呆找）
  const idle = isPlayerTurn() && !st.player.hand.some((c, i) => canPlayCard(st, 'player', i))
    && !st.player.board.some(m => m.canAttack && !m.hasAttackedThisTurn && !m.stunned && m.attack > 0)
    && !availableFusions(st, 'player').length;
  endB.classList.toggle('nudge', idle);
  ($('hpBtn') as HTMLButtonElement).disabled = !isPlayerTurn();
  // 合体按钮：有可用配方才亮
  const fbtn = $('fusBtn') as HTMLButtonElement;
  const avail = isPlayerTurn() ? availableFusions(st, 'player') : [];
  fbtn.style.display = avail.length || pendingFusion ? '' : 'none';
  fbtn.disabled = !isPlayerTurn();
  fbtn.textContent = pendingFusion ? $t('取消合体') : $tf('合体召唤 ({0})', [avail.length]);
  $('hint').textContent = pendingFusion
    ? $t('合体：点击场上任一发光素材，两条时间线合一（不耗法力）')
    : pendingAttack >= 0 ? $t('选择攻击目标（点击敌方角色或分身）') : '';
}

function renderLog() {
  const l = $('logBody');
  l.innerHTML = st.log.slice(-40).map(x => `<div class="${x.side}">${x.text}</div>`).join('');
  l.scrollTop = l.scrollHeight;
}

let matchSettled = false;
function checkOver() {
  const over = $('over');
  if (st.phase === 'playing') { over.style.display = 'none'; matchSettled = false; return; }
  over.style.display = 'grid';
  const map = { won: [$t('胜利！'), $t('对手的牌打光了。')], lost: [$t('战败'), $t('你的分身退回了元宇宙。')], draw: [$t('平局'), $t('两条时间线同时崩塌。')] } as const;
  const key = st.phase as 'won';
  const [t, d] = map[key] ?? [$t('结束'), ''];
  $('overT').textContent = t; $('overD').textContent = d;
  if (!matchSettled) {
    matchSettled = true;
    const wasOnline = !!online;
    if (wasOnline) {
      // 联机：房间级结算（服务端给双方记账，重复调用幂等）
      const meWin = st.phase === "won";
      const winner: "host" | "guest" = online!.role === "host" ? (meWin ? "host" : "guest") : (meWin ? "guest" : "host");
      endOnline(winner);
      $('againBtn').textContent = $t('再来一局·单机');
    }
    endMatch(st.phase === 'won', wasOnline);
  }
}

function isPlayerTurn() { return st.activeSide === 'player' && st.phase === 'playing'; }

function playFailReason(idx: number): string {
  const p = st.player;
  const c = p.hand[idx];
  if (!c) return '';
  if (!isPlayerTurn()) return $t('现在不是你的回合');
  if (c.cost > p.mana) return $tf('「{0}」需要 {1} 费，你只有 {2} 费', [$t(c.name), c.cost, p.mana]);
  if ((c.type === 'Monster' || c.type === 'Trap') && p.board.length + p.traps.length >= 5) return $t('场面已满（5 格）');
  return $t('无法打出');
}

// Toast 堆叠通知（Gemini 借鉴：单条会互相顶掉，右下角堆一摞、语义三色、自动消退）
function toast(msg: string, kind: 'ok' | 'warn' | 'info' = 'info') {
  const t = document.createElement('div');
  t.className = `toast-item ${kind}`;
  t.textContent = msg;
  $('toasts').appendChild(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 300);
  }, 2200);
}

function aiTurn() {
  // 分步驱动：每 550ms 一个动作，让特效有节奏；guard 防死循环
  aiGuard = 0;
  const step = () => {
    if (st.phase !== 'playing' || isPlayerTurn()) { render(); return; }
    if (aiGuard++ > 40) { render(); return; }
    const acted = aiStep(st, 'enemy');
    render();
    if (st.phase === 'playing' && !isPlayerTurn() && acted) {
      aiTimer = window.setTimeout(step, 550);
    } else if (st.phase === 'playing' && !isPlayerTurn()) {
      // aiStep 返回 false 时已 endTurn；若仍非玩家回合（异常兜底）再走一步
      aiTimer = window.setTimeout(step, 300);
    }
  };
  aiTimer = window.setTimeout(step, 500);
}

// ────────────────────────── 联机：账号 / 匹配 / 真人对局 / 排行榜 ──────────────────────────
const myName = () => (netUser && (netUser.name || netUser.email.split("@")[0])) || "";
const isLoggedIn = () => !!netUser;
/** 结算上报：本地/模拟对战由客户端上报；登录了才报 */
function reportIfLoggedIn(won: boolean | null) {
  if (won !== null && isLoggedIn()) reportResult(won, myName());
}

// ── 欢迎页卡阵：直接从卡表同步真实卡面（新增/替换卡自动出现在这里，每日换一批）──
function gateFanPick(n: number): CardDef[] {
  // 用当天日期做种子：同一天固定、隔天换一批，不落任何状态
  const day = new Date().toISOString().slice(0, 10);
  let seed = 2166136261;
  for (let i = 0; i < day.length; i++) { seed ^= day.charCodeAt(i); seed = Math.imul(seed, 16777619) >>> 0; }
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const pool = ALL_CARDS.filter(c => !!c.poster);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  // 先按稀有度各取一张，铺开档次；不够再按洗牌顺序补
  const out: CardDef[] = [];
  for (const r of ['Legendary', 'Epic', 'Rare', 'Uncommon', 'Common'] as Rarity[]) {
    if (out.length >= n) break;
    const hit = pool.find(c => c.rarity === r && !out.includes(c));
    if (hit) out.push(hit);
  }
  for (const c of pool) { if (out.length >= n) break; if (!out.includes(c)) out.push(c); }
  return out.slice(0, n);
}
function renderGateFan() {
  const fan = $('gateFan');
  if (!fan) return;
  const pick = gateFanPick(5);
  const mid = (pick.length - 1) / 2;
  fan.innerHTML = pick.map((c, i) => {
    const d = i - mid;
    const rot = (d * 4).toFixed(1), dy = Math.round(Math.abs(d) * 6);
    return `<div class="wcard r-${c.rarity}" style="--i:${i};--r:${rot}deg;--y:${dy}px" title="${$t(c.name)}"><img src="${thumbOf(c.poster!)}" alt="${$t(c.name)}" loading="eager" decoding="async" /><b>${$t(c.name)}</b></div>`;
  }).join('');
  const cap = $('gateFanCap');
  if (cap) cap.innerHTML = $tf('<b>{0}</b> 张卡牌 · <b>{1}</b> 个平行宇宙 · 每日换一批', [ALL_CARDS.length, ENVS.length]);
}
renderGateFan();

// ── 登录闸门：玩家名 = 平行宇宙电影院用户名，不登录不让玩 ──
function updateGate() {
  const g = $('gate');
  if (!g) return;
  // 门开着时锁住页面滚动：否则文档那条自定义金滚动条会露在最右缘，像一条多余金线
  document.documentElement.classList.toggle('gate-open', !netUser);
  if (netUser) {
    g.classList.remove('open');
    if (!document.body.classList.contains('in-battle')) playTrack('lobby');  // 存档已登录时补齐大厅曲
    return;
  }
  g.classList.add('open');
  playTrack('login');
  setTimeout(() => ($('gateEmail') as HTMLInputElement)?.focus(), 80);
}
async function gateGo(reg: boolean) {
  const email = ($('gateEmail') as HTMLInputElement).value.trim();
  const password = ($('gatePass') as HTMLInputElement).value;
  if (!email.includes('@')) { $('gateMsg').textContent = $t('玩家名=电影院账号，得填完整邮箱，如 yanaranft@gmail.com'); return; }
  if (!email || password.length < 6) { $('gateMsg').textContent = $t('邮箱和密码都要填对（密码 ≥6 位）'); return; }
  $('gateMsg').textContent = $t('连接电影院账号中心…');
  ($('gateLogin') as HTMLButtonElement).disabled = ($('gateReg') as HTMLButtonElement).disabled = true;
  try {
    netUser = reg ? await netRegister(email, password) : await netLogin(email, password);
    renderNavWallet();
    ($('gateEmail') as HTMLInputElement).value = ''; ($('gatePass') as HTMLInputElement).value = '';
    $('gateMsg').textContent = '';
    updateGate();
    show('home'); // 登录页的终点就是大厅：中途退出重登也从大厅进
    refreshAll();
    bindCloudUser();
    void syncSaveWithCloud();
    toast($tf('{0}，{1}', [reg ? $t('注册成功，欢迎') : $t('欢迎回来'), myName()]));
  } catch (e: any) {
    // 账号中心返回的是英文报文，翻成人话再落登录页
    const m = String(e.message || e);
    $('gateMsg').textContent = m === 'invalid email or password' ? $t('账号或密码不对——账号=电影院邮箱全名+影院密码')
      : m === 'email already registered' ? $t('这个邮箱已注册过，直接点「登录」')
      : m;
  } finally {
    ($('gateLogin') as HTMLButtonElement).disabled = ($('gateReg') as HTMLButtonElement).disabled = false;
  }
}
$('gateReg').onclick = () => gateGo(true);
$('gateForm').onsubmit = (e) => { e.preventDefault(); gateGo(false); };
($('gateEmail') as HTMLInputElement).onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); ($('gatePass') as HTMLInputElement).focus(); } };

// ── 账号条 ──
function doLogout() {
  netLogout();
  netUser = null;
  markDirty(false);          // 已退出：不再替上个账号往云端推
  if (curPage === 'admin') curPage = 'home';
  updateGate();
  refreshAll();
  toast($t('已退出登录，回到登录闸门'));
}

/** 换账号登录时清掉上一个人的云端同步标（否则会拿旧时间戳覆盖新账号的档）*/
function bindCloudUser() {
  const uid = netUser ? String(netUser.id) : '';
  if ((localStorage.getItem('tcg_cloud_uid') || '') !== uid) {
    localStorage.setItem('tcg_cloud_uid', uid);
    setCloudTs(null);
    markDirty(false);
    accountSwitched = true;
  }
}

function renderAcctBar() {
  const bar = $("acctBar");
  if (!bar) return;
  if (netUser) {
    bar.innerHTML = $tf(`<span class="who">☰ {0}{1}</span><span>· 平行宇宙电影院账号已登录</span>
      {2}
      <button id="acctLogout" class="ghost">退出登录</button>`, [myName(), netUser.isAdmin ? $t(' <b class="ad-tag">管理员</b>') : '', netUser.isAdmin ? $t('<button id="acctAdmin" class="ghost">管理后台</button>') : '']);
    const ab = $("acctAdmin"); if (ab) ab.onclick = () => showPage('admin');
    $("acctLogout").onclick = doLogout;
  } else {
    bar.innerHTML = $t('<span>未登录 · 电影院账号是进场门票</span><button id="acctLogin">登录 / 注册</button>');
    $("acctLogin").onclick = updateGate;
  }
}

// ── 启动时校验 token 有效性（服务器说了算）：有效放行闸门，失效/没登录则闸门挡路 ──
async function refreshWhoami() {
  const u = await whoami();
  if (u) netUser = u;
  else if (netUser) netUser = null; // token 失效（如服务器库重置）
  renderNavWallet();
  updateGate();
  if (netUser) { bindCloudUser(); void syncSaveWithCloud(); }
  refreshAll();
}

// ── 联机对局进场（大厅统一由 onStartBattle 发起）──
function startOnlineMatch(m: MatchResult) {
  netPlayerDeck = resolveDeckCards(save.deck);
  netSeed = m.seed >>> 0;
  hostActed = false;
  const oppName = m.you_are === "host" ? (m.guest_name || $t('挑战者')) : (m.host_name || $t('房主'));
  currentVenue = pickVenue();
  online = { rid: m.room_id, role: m.you_are, lastSeq: 0, oppSeen: false, deckApplied: false, t0: Date.now(), stalled: false };
  localVersion = 0; remoteVersion = -1;
  currentOpp = { name: oppName, desc: $t('真人玩家'), deck: [] };
  pendingAttack = -1;
  resetFxCache();
  prevSnap = null;
  // 挑战者要等房主推 state 才有牌面，空桌干等 30s 像「卡牌失踪」——先按同种子本地乐观发牌铺满，
  // 房主第一次 push(_v≥1) 到达时整桌镜像照常覆盖（remoteVersion 初始 -1，必应用），引擎由房主驱动不冲突。
  st = newBattle({ seed: netSeed, playerDeck: netPlayerDeck, enemyDeck: netPlayerDeck, environment: currentVenue.id, fieldCards: currentVenue ? venueCards(currentVenue) : [] });
  startBattle(st);
  show("battle");
  render();
  prevSnap = snapshot(st);
  setTimeout(() => venueIntro(currentVenue!.name, currentVenue!.desc), 350);
  if (m.you_are === "host") {
    beginHostLoop();
    toast(m.guest_name ? $tf('匹配成功：{0} 已就位，等他的卡组进场', [m.guest_name]) : $t('已建房，等待挑战者…'));
  } else {
    beginGuestLoop();
    $('hint').textContent = $t('等房主把牌桌推过来…');
    toast($tf('匹配成功：{0} 开局', [m.host_name || $t('房主')]));
  }
}
/** 房主收到挑战者卡组后正式开局（挑战者的 80 张 = 敌方卡组） */
function initHostBattle(guestDeckIds: string[]) {
  if (!online || online.deckApplied) return;
  online.deckApplied = true;
  const enemyDeck = guestDeckIds.length ? deckFromIds(guestDeckIds) : netPlayerDeck;
  st = newBattle({ seed: netSeed, playerDeck: netPlayerDeck, enemyDeck, environment: currentVenue?.id ?? null, fieldCards: currentVenue ? venueCards(currentVenue) : [] });
  startBattle(st);
  render();
  prevSnap = snapshot(st);
  pushHostState();
}

// ── 对局循环（800ms 心跳）──
function beginHostLoop() {
  clearInterval(tickTimer);
  tickTimer = window.setInterval(hostTick, 800);
}
async function hostTick() {
  if (!online || online.role !== "host") return;
  // 挑战者没把卡组送进来（网络断/客户端没开局）：别让房主卡在空桌上
  if (!online.deckApplied && Date.now() - online.t0 > 15000) { aiTakeover($t('对方的卡组一直没进场')); return; }
  try {
    const t = await roomGet(online.rid, online.lastSeq);
    if (!online.deckApplied && t.guest_deck?.length) initHostBattle(t.guest_deck);
    for (const a of t.actions) {
      online.lastSeq = Math.max(online.lastSeq, a.seq);
      if (!online.oppSeen) { online.oppSeen = true; }
      if (applyWire(st, "enemy", a.action)) { hostActed = true; pushHostState(); }
    }
    if (online.deckApplied && st.phase !== "playing") clearInterval(tickTimer);
    if (online && st.phase === "playing" && t.phase === "finished") {
      st.phase = t.winner === "host" ? "won" : "lost"; // 房主视角：winner=host 即我赢
    }
    render(); // 心跳顺带刷新对手在线/离线显示
    if (online && st.phase !== "playing") clearInterval(tickTimer);
  } catch { /* 抖一下，下轮重试 */ }
}
function pushHostState() {
  if (!online || online.role !== "host") return;
  localVersion++;
  roomPutState(online.rid, { ...serializeState(st), _v: localVersion }).catch(() => null);
}
function beginGuestLoop() {
  clearInterval(tickTimer);
  tickTimer = window.setInterval(guestTick, 800);
}
async function guestTick() {
  if (!online || online.role !== "guest" || !isLoggedIn()) return;
  try {
    const t = await roomGet(online.rid, online.lastSeq);
    for (const a of t.actions) online.lastSeq = Math.max(online.lastSeq, a.seq);
    // 房主迟迟没推牌桌过来：先提示，再超时就由分身接手，别空等
    if (!t.state && !online.stalled && Date.now() - online.t0 > 12000) {
      online.stalled = true;
      toast($t('对方的牌桌还没推过来，再等等…'), 'warn');
    }
    if (!t.state && Date.now() - online.t0 > 30000) { aiTakeover($t('对方的牌桌一直没推过来')); return; }
    if (!online.oppSeen && t.online.host) { online.oppSeen = true; toast($tf('{0} 已就位', [t.host_name])); }
    if (t.state) {
      if ($('hint').textContent === $t('等房主把牌桌推过来…')) $('hint').textContent = '';
      const mirror = swapMirror(hydrateState(t.state));
      if ((t.state._v ?? 0) !== remoteVersion) {
        remoteVersion = t.state._v ?? 0;
        st = mirror;
        render();
      }
    }
    // 房主逃跑/认输：服务端 finished 但我的镜像还是 playing → 合成胜负并重绘出结算
    if (st.phase === "playing" && t.phase === "finished") {
      st.phase = t.winner === "host" ? "lost" : "won"; // 我是 guest：winner=host 即我输
      render();
    }
    if (t.phase === "finished" && st.phase !== "playing") clearInterval(tickTimer);
  } catch { /* ignore */ }
}
const emptySide = (side: "player" | "enemy"): any => ({ side, health: 20, maxHealth: 20, mana: 0, manaCrystals: 0, hand: [], deck: [], board: [], traps: [], fatigue: 0, heroPowerCooldown: 0, heroPowerUsedThisTurn: false });

/** 攻击统一入口：单机本地执行；联机走线协议（乐观渲染） */
function doAttack(to: number | "hero") {
  const from = pendingAttack;
  pendingAttack = -1;
  if (online) { onlineSend(wireAttack(from, to), () => attack(st, "player", from, to)); return; }
  attack(st, "player", from, to);
  render();
}

/** 合体召唤：点素材即执行（引擎校验配方），联机走 'fus' 线协议 */
function doFusion(recipeId: string) {
  pendingFusion = null;
  pendingAttack = -1;
  if (online) { onlineSend(wireFusion(recipeId), () => fusionSummon(st, "player", recipeId)); return; }
  if (fusionSummon(st, "player", recipeId)) { SFX.draw(); render(); }
  else { toast($t('合体失败：素材或场面不满足')); render(); }
}

// ── 联机玩家操作：发送 → 立即本地执行（乐观渲染）；房主执行后立即推镜像 ──
function onlineSend(a: Parameters<typeof applyWire>[2], apply: () => void): boolean {
  if (!online) return false;
  roomSendAction(online.rid, a).catch(() => toast($t('动作发送失败，请检查网络')));
  apply();
  if (online.role === "host") pushHostState();
  render();
  return true;
}

/** 联机收尾。surrenderWinner: 逃跑/认输时指定胜方角色；对局自然结束传 null（用 st.phase 推） */
function endOnline(surrenderWinner: "host" | "guest" | null) {
  if (!online) return;
  clearInterval(tickTimer); tickTimer = 0;
  const meWin = surrenderWinner ? (surrenderWinner === online.role) : st.phase === "won";
  const winner: "host" | "guest" = surrenderWinner ?? (online.role === "host" ? (meWin ? "host" : "guest") : (meWin ? "guest" : "host"));
  if (surrenderWinner) roomResult(online.rid, winner).catch(() => null); // 逃跑/认输也记账
  roomLeave(online.rid).catch(() => null);
  online = null;
}

// ── 排行榜 ──
function openLeaderboard() {
  openPanel($t('全服排行榜'), $t('与平行宇宙电影院同账号体系 · 真人/模拟战绩均计入'), async () => {
    const body = $("panelBody");
    body.innerHTML = $t('<div style="color:var(--dim);font-size:13px;padding:8px 2px">读取排行榜…</div>');
    let lb = null;
    try { lb = await fetchLeaderboard(); } catch (e: any) { body.innerHTML = $tf('<div style="color:var(--dim);font-size:13px">账号中心不可达：{0}</div>', [e.message]); return; }
    if (!lb) { body.innerHTML = $t('<div style="color:var(--dim);font-size:13px">排行榜为空</div>'); return; }
    const row = (r: LBRow, i: number, me = false) => $tf(`
      <div class="lb-row{0}"><span class="rk">#{1}</span><span class="nm">{2}</span>
      <span class="wl">{3}胜 {4}负</span><span class="stk">{5}</span></div>`, [me ? " me" : "", r.rank, r.name, r.wins, r.losses, r.streak >= 2 ? $tf('🔥{0}连胜', [r.streak]) : r.best_streak ? $tf('最佳{0}连胜', [r.best_streak]) : ""]);
    body.innerHTML = $tf(`
      <div style="color:var(--dim);font-size:13px;margin-bottom:10px">按胜场排名 · 共 {0} 人上榜（登录打一场就能上榜）</div>
      {1}
      {2}`, [lb.top.length, lb.top.map((r, i) => row(r, i, !!lb.me && r.name === lb.me.name)).join("") || $t('<div style="color:var(--dim)">虚位以待</div>'), lb.me && !lb.top.some((r) => r.name === lb.me!.name) ? `<div style="margin-top:8px">${row(lb.me, 0, true)}</div>` : ""]);
  });
}

// ────────────────────────── 弹层框架 ──────────────────────────
function openPanel(title: string, meta: string, body: () => void) {
  $('panelTitle').textContent = title;
  $('panelMeta').textContent = meta;
  $('panel').classList.add('open');
  const rerender = () => { body(); $('panelMeta').textContent = panelMetaFor(); };
  (window as any).__panelRerender = rerender;
  rerender();
}
function panelMetaFor() { return `◈${save.gold} · 💎${save.dust}`; }
function closePanel() { $('panel').classList.remove('open'); }
$('panelClose').onclick = closePanel;

function rarityDot(r: Rarity) { return `<span class="rarity-dot" style="background:var(--r-${r})"></span>`; }

// ── 3D 视差 + 全息镭射（Gemini 借鉴：鼠标跟随倾角，光斑/箔纹 CSS 变量跟着走）──
// 直接挂到卡片元素本身（内联 transform 压过 :hover 位移，效果取代之）。
function tiltCard<T extends HTMLElement>(el: T): T {
  el.classList.add('tilt-card');
  const glare = document.createElement('div'); glare.className = 'holo-glare';
  const foil = document.createElement('div'); foil.className = 'holo-foil';
  el.appendChild(glare); el.appendChild(foil);
  el.addEventListener('mousemove', (e) => {
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width, py = (e.clientY - r.top) / r.height;
    const rx = (py - 0.5) * -14, ry = (px - 0.5) * 14;
    el.style.setProperty('--rx', rx.toFixed(1));
    el.style.setProperty('--ry', ry.toFixed(1));
    el.style.setProperty('--mx', (px * 100).toFixed(1) + '%');
    el.style.setProperty('--my', (py * 100).toFixed(1) + '%');
    el.classList.remove('is-resetting');
    el.style.transform = `perspective(1100px) rotateX(${rx}deg) rotateY(${ry}deg) translateZ(8px) scale(1.03)`;
  });
  el.addEventListener('mouseleave', () => {
    el.classList.add('is-resetting');
    el.style.transform = 'perspective(1100px) rotateX(0) rotateY(0)';
    el.style.boxShadow = '';
  });
  return el;
}

// ── 单卡详情弹窗（Gemini 借鉴：大图+全文+引言+动作区。内容全换衍月的：隐藏卡放影片与位面）──
let modalCard: CardDef | null = null;
function filmOf(c: CardDef) { return CINEMA_FILMS.find(f => f.cardId === c.id); }
function showCardModal(c: CardDef, opts: { preview?: boolean } = {}) {
  const preview = !!opts.preview;
  modalCard = c;
  const own = save.collection[c.id] ?? 0;
  const inDeck = save.deck.filter(x => x === c.id).length;
  const film = filmOf(c);
  const kw = (c.keywords ?? []).map(k => (KW_RAW[k] ? kwZh(k) : '')).filter(Boolean);
  const art = c.poster
    ? $tf('<img src="{0}" alt="{1} 海报卡面" />', [c.poster, $t(c.name)])
    : cardArtHTML(c, 210);
  const craftable = CRAFT_COST[c.rarity] <= save.dust;
  const hidden = isCinemaCard(c);
  // 对局中长按手牌 = 只读预览：保留卡面与效果全文，砍掉收藏/牌组动作（战斗中改牌组没意义还容易误触）
  const colSec = preview ? '' : $tf(`
    <div class="sec"><b>收藏与牌组</b>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span>拥有 <b style="color:var(--cyan)">{0}</b>/{1} 份 · 牌组 {2} 张{3}</span>
        <span>
          {4}
        </span>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:8px">
        <span style="color:var(--dim);font-size:12px">牌组 {5}/{6}</span>
        <span><button id="cmAdd" {7}>进牌组 +1</button>
        <button id="cmDel" {8}>移出 −1</button></span>
      </div>
    </div>`, [own, MAX_COPIES, inDeck, film ? $t(' · <span style="color:var(--gold)">不在抽卡池，凭成就码兑换</span>') : '', hidden
            ? $t('<span style="color:var(--gold);font-size:12.5px;letter-spacing:.04em">院线隐藏卡 · 不可合成 / 不可分解</span>')
            : $tf(`<button id="cmCraft" {0} title="{1}">合成 💎{2}</button>
          <button id="cmDispel" {3}>分解 +💎{4}</button>`, [craftable ? '' : 'disabled', craftable ? '' : $tf('粉尘不足 💎{0}', [CRAFT_COST[c.rarity]]), CRAFT_COST[c.rarity], own ? '' : 'disabled', DISCARD_GAIN[c.rarity]]), save.deck.length, DECK_SIZE, inDeck >= Math.min(own, MAX_COPIES) || save.deck.length >= DECK_SIZE ? 'disabled' : '', inDeck ? '' : 'disabled']);
  $('cardModalBody').innerHTML = $tf(`
    <div class="hdr">
      <div><div class="nm">{0}</div>
        <span class="badge" style="color:var(--r-{1})">{2} {3} · {4}</span></div>
      <button class="close-x" id="cmClose" style="width:34px;height:34px">✕</button>
    </div>
    <div class="bigart" style="padding:{5};border-color:{14}">{6}</div>
    <div class="sec"><b>效果</b>{7}
      {8}
      {9}
      {10}
    </div>
    {11}
    {12}
    <div class="acts"><button id="cmDone">{13}</button></div>`, [$t(c.name), c.rarity, rarityDot(c.rarity), rarityZh(c.rarity), c.folder, c.poster ? '0' : '10px', art, ($t(c.desc) || '—').replace(/\n/g, '<br/>'), c.type === 'Monster' ? `<span style="color:var(--dim)"> ⚔${c.attack} ♥${c.health}</span>` : '', kw.length ? `<div style="color:var(--dim);margin-top:4px">${kw.join(' / ')}</div>` : '', c.skill ? `<div style="color:#8fe8ff;margin-top:6px">✦ ${$t(c.skill.text)}</div>` : '', film ? $tf('<div class="flavor">隐藏卡 · 出自《{0}》{1}。能力取自原片剧情，卡面即海报。</div>', [$t(film.title), $t(film.planeName) ? $tf('（{0} 位面）', [$t(film.planeName)]) : '']) : '', colSec, preview ? $t('关闭') : $t('完成'), `var(--r-${c.rarity})`]);
  $('cardModal').classList.add('open');
  document.body.classList.add('modal-open');
  const again = () => { if (modalCard) showCardModal(modalCard, opts); };
  const act = (fn: () => void) => () => { fn(); again(); refreshAll(); };
  $('cmClose').onclick = $('cmDone').onclick = closeCardModal;
  if (preview) return;   // 预览模式没有收藏/牌组按钮
  const cmCraft = document.getElementById('cmCraft') as HTMLButtonElement | null;
  const cmDispel = document.getElementById('cmDispel') as HTMLButtonElement | null;
  if (cmCraft) cmCraft.onclick = act(() => { const r = craft(save, c.id); toast(r.ok ? $tf('合成「{0}」+1', [$t(c.name)]) : r.msg, r.ok ? 'ok' : 'warn'); if (r.ok) save = persist(r.save); });
  if (cmDispel) cmDispel.onclick = act(() => { const r = disenchant(save, c.id); toast(r.ok ? $tf('分解「{0}」+💎{1}', [$t(c.name), DISCARD_GAIN[c.rarity]]) : r.msg, r.ok ? 'ok' : 'warn'); if (r.ok) save = persist(r.save); });
  $('cmAdd').onclick = act(() => {
    if (inDeck >= Math.min(own, MAX_COPIES)) { toast($t('牌组里这个名额到顶了（同名上限/收藏份数）'), 'warn'); return; }
    if (save.deck.length >= DECK_SIZE) { toast($tf('牌库已满 {0} 张', [DECK_SIZE]), 'warn'); return; }
    save = persist({ ...save, deck: [...save.deck, c.id] });
    toast($tf('「{0}」进牌组', [$t(c.name)]), 'ok');
  });
  $('cmDel').onclick = act(() => {
    const i = save.deck.indexOf(c.id);
    if (i >= 0) { const d = [...save.deck]; d.splice(i, 1); save = persist({ ...save, deck: d }); toast($tf('「{0}」移出牌组', [$t(c.name)]), 'info'); }
  });
}
function closeCardModal() { modalCard = null; $('cardModal').classList.remove('open'); document.body.classList.remove('modal-open'); }
$('cardModal').onclick = (e) => { if (e.target === $('cardModal')) closeCardModal(); };

// ── 玩法规则（大厅速览区的「查看完整规则」+ 顶栏「玩法规则」共用一套内容）──
interface RuleSec { id: string; label: string; html: string }
const RULE_SECS: RuleSec[] = [
  {
    id: 'basic', label: $t('基本玩法'), html: $t(`
      <h3>你是谁</h3>
      <p>你是从元宇宙进场的一位玩家。进场时你拿到一具<b>分身</b>——英雄位那个就是你在本世界的身体，对面那个分身属于另一位玩家。</p>
      <h3>目标</h3>
      <p>把对手的<b>分身打到 0 血</b>就赢。双方各 20 血，场上最多 5 个角色。</p>
      <h3>一个回合做什么</h3>
      <ul>
        <li>回合开始：<b>法力水晶 +1</b>（上限 10），所有水晶回满。</li>
        <li>抽 1 张牌；起手 3 张，手牌上限 10，超出的直接烧掉。</li>
        <li>随便出牌、指挥场上角色攻击；什么时候停由你，最后点「结束回合」。</li>
      </ul>
      <h3>战斗细则</h3>
      <ul>
        <li>角色卡<b>上场当回合不能攻击</b>，带「冲锋」的除外；攻击后本回合即疲。</li>
        <li>角色对拼<b>互相扣血</b>：双方都按对方攻击力掉血，血到 0 当回合死亡。</li>
        <li>对手场上有<b>嘲讽</b>角色时，必须先打嘲讽，不能越过它打脸或打后排。</li>
        <li><b>潜行</b>角色不能被选为目标，它自己出手后现形。</li>
        <li><b>眩晕</b>：点一下该角色，消耗它本回合的一次行动。</li>
      </ul>
      <h3>英雄技能「回溯」</h3>
      <p>2 费<b>治疗 2</b>，每回合一次。血量吃紧时留着 2 费续命，往往比多下一张 3 费角色更值。</p>
      <h3>疲劳</h3>
      <p>牌库抽空后，每抽一次改为对自己分身扣血，且伤害逐次递增（1、2、3……）。拖到最后拼的是谁先抽空。</p>
      <div class="note">单机对战里随时可以逃，逃跑不计胜负；联机对局逃了算输，还会计进排行榜战报。</div>`),
  },
  {
    id: 'cards', label: $t('卡牌与关键词'), html: $t(`
      <h3>三种卡</h3>
      <ul>
        <li><b>角色卡</b>：打进场上变成战力，能攻击、能被攻击，靠血量站场。</li>
        <li><b>科技道具</b>：打出立刻结算一次性效果——伤害、治疗、抽牌、涨法力、改宇宙、群体增益或群体伤害。</li>
        <li><b>时空陷阱</b>：盖在场上，<b>不占角色位</b>，对手满足条件（发起攻击 / 打出卡牌 / 回合开始）时自动发动。</li>
      </ul>
      <h3>关键词</h3>
      <div class="kw">
        <div><b>嘲讽</b><span>对手必须先攻击它。</span></div>
        <div><b>冲锋</b><span>进场当回合就能攻击。</span></div>
        <div><b>圣盾</b><span>抵挡一次伤害后破碎。</span></div>
        <div><b>潜行</b><span>不能被选为目标，出手后现形。</span></div>
        <div><b>吸血</b><span>造成的伤害同时治疗自己分身。</span></div>
        <div><b>剧毒</b><span>对角色造成伤害即将其消灭。</span></div>
        <div><b>复生</b><span>首次死亡后以 1 血复活一次。</span></div>
        <div><b>眩晕</b><span>下一次行动会被消耗掉。</span></div>
        <div><b>战吼</b><span>进场时触发一次效果。</span></div>
        <div><b>亡语</b><span>死亡时触发一次效果。</span></div>
      </div>
      <h3>卡面上的金标</h3>
      <p>卡面下方带 <b>✦</b> 的那一行是该卡的<b>附条件技能</b>：满足条件时自动发动，每个技能每回合最多发动 1 次，少数卡例外。技能大多是小数值——±1、奶 1、抽 1，只有分身系列才给大招，所以别指望一张牌翻盘。</p>`),
  },
  {
    id: 'combo', label: $t('合体召唤'), html: $t(`
      <h3>场上凑素材，免费出融合体</h3>
      <p>三组固定配方，素材同时在场上就能合体：</p>
      <ul>
        <li>镜影少女 + 溯流少女 → <b>衍月·双月同天</b></li>
        <li>造星者 + 逐星信使 → <b>衍月·燃星投递员</b></li>
        <li>黑洞邮差 + 终幕观测者 → <b>衍月·视界尽头</b></li>
      </ul>
      <h4>合体规矩</h4>
      <ul>
        <li>不花法力，但素材要<b>真的站在场上</b>，不能从手牌凑。</li>
        <li>素材离场<b>不触发亡语</b>，别指望用它刷两次死亡收益。</li>
        <li>融合体召唤当回合<b>就能攻击</b>，这是它最大的价值——突然多 6~8 点打脸。</li>
        <li>融合体是特殊召唤物，不进卡池、不进收藏、不能合成。</li>
      </ul>
      <div class="note">合体按钮只在素材齐了才亮，亮之前先看场上有没有被嘲讽卡着——融合体也要遵守嘲讽。</div>`),
  },
  {
    id: 'env', label: $t('平行宇宙'), html: $t(`
      <h3>每局随机定一个宇宙，双方同受其害</h3>
      <ul>
        <li><b>日常宇宙</b>：无额外规则，最纯的牌技对局。</li>
        <li><b>熔核宇宙</b>：每个回合开始，<b>全场角色各受 1 点伤害</b>——小血量角色活不过几回合，快攻在这里特别凶。</li>
        <li><b>静默宇宙</b>：<b>治疗减半</b>，并且<b>抽牌变慢</b>（每 2 回合才抽 1 张）——控场和疲劳战的地盘，别带一堆回血。</li>
        <li><b>长明宇宙</b>：<b>道具系治疗 ×1.5</b>——奶卡、群奶在这局更值钱。</li>
      </ul>
      <p>宇宙由本局随机决定，双方各自从场地借 20 张宇宙专属卡进牌库，所以同一个卡组在不同宇宙里手感完全不同。</p>
      <div class="note">牌库是 80 张自带 + 20 张场地借入 = 100 张；同名卡最多 2 份。</div>`),
  },
  {
    id: 'economy', label: $t('碎片与抽卡'), html: $t(`
      <h3>碎片（◈）</h3>
      <ul>
        <li>胜利 <b>+12</b>，失败不给——攒碎片只看出赢。</li>
        <li>一包 <b>5 张卡 = 100 碎片</b>。</li>
        <li>新号有一笔新手礼碎片，够先开几包凑卡组。</li>
      </ul>
      <h3>保底</h3>
      <ul>
        <li>连 <b>100 抽</b>没出史诗，下一包必出史诗（紫）。</li>
        <li>连 <b>1000 抽</b>没出传说，下一包必出传说（金）。</li>
        <li>保底计数在图鉴页能看，进度条不会偷偷重置。</li>
      </ul>
      <h3>合成 / 分解</h3>
      <p>重复卡分解成粉尘，粉尘合成缺的卡：稀有度越高，合成越贵、分解越赚。同名卡最多带 2 份。</p>
      <h3>隐藏卡（影院限定）</h3>
      <p>隐藏卡<b>抽不到、合不了、也分不掉</b>。唯一入口是去平行宇宙电影院看片，同一部片刷满 10 次解锁成就码，用成就码在个人中心兑换——数值比同费金卡高一档（+1/+1）。</p>`),
  },
  {
    id: 'online', label: $t('联机与分身'), html: $t(`
      <h3>匹配</h3>
      <p>点「开始对战」先找真人（约 5 秒）；等不到真人，系统从<b>你自己的分身</b>里挑一位坐到你对面代打——都是你的分身，所以永远不必空等。</p>
      <h3>排行榜</h3>
      <p>联机胜场计入全服排行榜（胜场 / 连胜 / 胜率三榜）。单机对局不计入。</p>
      <h3>逃跑与断线</h3>
      <ul>
        <li>联机中逃跑或断线<b>算一局失败</b>，不发碎片。</li>
        <li>单机随时可逃，不计胜负、不扣奖励。</li>
      </ul>
      <h3>操作捷径</h3>
      <ul>
        <li>点自己场上角色 → 点对手角色 = 攻击；点对手分身 = 打脸。</li>
        <li><b>空格</b> = 结束回合；<b>Esc</b> = 取消选择 / 关当前面板。</li>
        <li>拖卡牌从手牌到场上 = 打出；点手牌看大图详情。</li>
      </ul>
      <div class="note">联机是房主权威模型：所有结算由房主一台机器判定，双端只做展示，所以你看到的数字永远一致。</div>`),
  },
];
let ruleSec = 'basic';
function showRuleSec(id: string) {
  const sec = RULE_SECS.find(s => s.id === id) ?? RULE_SECS[0];
  ruleSec = sec.id;
  $('rulesNav').innerHTML = RULE_SECS
    .map(s => `<button data-sec="${s.id}" class="${s.id === ruleSec ? 'on' : ''}">${$t(s.label)}</button>`)
    .join('');
  $('rulesNav').querySelectorAll('button').forEach(b => {
    (b as HTMLButtonElement).onclick = () => showRuleSec((b as HTMLButtonElement).dataset.sec!);
  });
  $('rulesBody').innerHTML = $t(sec.html); // 规则块是模块加载时求值的常量，渲染时再翻一次
  $('rulesBody').scrollTop = 0;
}
function openRules(id = ruleSec) {
  showRuleSec(id);
  $('rulesModal').classList.add('open');
  document.body.classList.add('modal-open');
}
function closeRules() { $('rulesModal').classList.remove('open'); document.body.classList.remove('modal-open'); }
$('rulesClose').onclick = closeRules;
$('navRules').onclick = () => openRules();
$('rulesModal').onclick = (e) => { if (e.target === $('rulesModal')) closeRules(); };
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && $('rulesModal').classList.contains('open')) { closeRules(); e.stopPropagation(); }
});

// ── 收藏（页 3 · 卡牌图鉴整页；原 openCollection 面板升格）──
let collQuery = '', collRarity = 'all', collOwned = 'all', collSort = 'default';
function renderCollectionPage() {
  const host = $('collHost');
  const owned = COLLECTIBLE.filter(c => (save.collection[c.id] ?? 0) > 0);
  host.innerHTML = $tf(`
    <div class="home-card">
      <div class="sec-head"><h2>全卡图鉴</h2><span class="sec-meta">点卡看详情：合成 💎→收藏 / 分解 收藏→💎 / 进牌组（隐藏卡只能院线成就码兑换）</span></div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px">
        <span style="font-size:12px;color:var(--dim);font-family:Consolas,monospace">图鉴 <b style="color:var(--cyan);font-size:16px">{0}</b> / {1}</span>
        <span style="font-size:12px;color:var(--dim)">{2}%</span>
      </div>
      <div class="coll-prog"><i style="width:{3}%"></i></div>
      <div class="coll-toolbar">
        <input id="collQ" placeholder="搜名称或效果…" value="{4}" style="flex:1;min-width:130px" />
        <select id="collR">
          <option value="all">全部稀有度</option>
          {5}
        </select>
        <select id="collO">
          <option value="all" {6}>已拥+未拥</option>
          <option value="owned" {7}>已拥有</option>
          <option value="missing" {8}>未拥有</option>
          <option value="cinema" {9}>电影院隐藏卡</option>
        </select>
        <select id="collS">
          <option value="default" {10}>已拥优先</option>
          <option value="cost" {11}>费用↑</option>
          <option value="rarity" {12}>稀有度↓</option>
        </select>
      </div>
      <div class="grid-cards" id="collGrid"></div>
    </div>`, [owned.length, COLLECTIBLE.length, Math.round(owned.length / COLLECTIBLE.length * 100), owned.length / COLLECTIBLE.length * 100, collQuery, RARITY_ORDER.map(r => `<option value="${r}" ${collRarity === r ? 'selected' : ''}>${rarityZh(r)}</option>`).join(''), collOwned === 'all' ? 'selected' : '', collOwned === 'owned' ? 'selected' : '', collOwned === 'missing' ? 'selected' : '', collOwned === 'cinema' ? 'selected' : '', collSort === 'default' ? 'selected' : '', collSort === 'cost' ? 'selected' : '', collSort === 'rarity' ? 'selected' : '']);
  const rerun = () => {
    const q = collQuery.trim().toLowerCase();
    const RORD: Record<Rarity, number> = { Common: 0, Uncommon: 1, Rare: 2, Epic: 3, Legendary: 4, Mythic: 5 };
    let list = COLLECTIBLE.filter(c => {
      if (collRarity !== 'all' && c.rarity !== collRarity) return false;
      const own = (save.collection[c.id] ?? 0) > 0;
      if (collOwned === 'owned' && !own) return false;
      if (collOwned === 'missing' && own) return false;
      if (collOwned === 'cinema' && !isCinemaCard(c)) return false;
      if (q && !(`${c.name} ${c.desc ?? ''} ${$t(c.name)} ${$t(c.desc ?? '')}`.toLowerCase().includes(q))) return false;
      return true;
    });
    list = [...list].sort((a, b) =>
      collSort === 'cost' ? a.cost - b.cost || RORD[b.rarity] - RORD[a.rarity] :
      collSort === 'rarity' ? RORD[b.rarity] - RORD[a.rarity] || a.cost - b.cost :
      (save.collection[b.id] ?? 0) - (save.collection[a.id] ?? 0) || RORD[b.rarity] - RORD[a.rarity]);
    const g = $('collGrid');
    g.innerHTML = '';
    if (!list.length) { g.innerHTML = $t('<div style="grid-column:1/-1;color:var(--dim);text-align:center;padding:30px 0">没有符合条件的卡</div>'); return; }
    for (const c of list) {
      const own = save.collection[c.id] ?? 0;
      const el = document.createElement('div');
      el.className = 'gcard' + (own > 0 ? '' : ' locked');
      el.style.borderColor = own > 0 ? `var(--r-${c.rarity})` : '';
      el.innerHTML = `
        <div class="cost">${c.cost}</div><div class="own">${own ? '×' + own : ''}</div>
        <div class="art">${cardArtHTML(c, 52)}</div>
        <div class="n">${$t(c.name)}</div>
        ${c.skill ? `<div style="color:#8fe8ff;font-size:10px;line-height:1.3;margin-top:2px">✦ ${$t(c.skill.text)}</div>` : ''}
        ${c.type === 'Monster' ? `<div class="atk-hp">⚔${c.attack} ♥${c.health}</div>` : ''}
        <div class="r" style="color:var(--r-${c.rarity})">${rarityDot(c.rarity)}${rarityZh(c.rarity)}</div>`;
      tiltCard(el);
      el.onclick = () => showCardModal(c);
      g.appendChild(el);
    }
  };
  const qEl = $('collQ') as HTMLInputElement;
  qEl.oninput = () => { collQuery = qEl.value; rerun(); qEl.focus(); const v = qEl.value; qEl.setSelectionRange(v.length, v.length); };
  ($('collR') as HTMLSelectElement).onchange = (e) => { collRarity = (e.target as HTMLSelectElement).value; rerun(); };
  ($('collO') as HTMLSelectElement).onchange = (e) => { collOwned = (e.target as HTMLSelectElement).value; rerun(); };
  ($('collS') as HTMLSelectElement).onchange = (e) => { collSort = (e.target as HTMLSelectElement).value; rerun(); };
  rerun();
}
function doCraft(id: string) {
  const r = craft(save, id);
  toast(r.ok ? $tf('合成「{0}」+1', [CARD_BY_ID.get(id)!.name]) : r.msg);
  if (r.ok) { save = persist(r.save); refreshAll(); }
}
function doDispel(id: string) {
  const r = disenchant(save, id);
  toast(r.ok ? $tf('分解「{0}」+💎{1}', [CARD_BY_ID.get(id)!.name, DISCARD_GAIN[CARD_BY_ID.get(id)!.rarity]]) : r.msg);
  if (r.ok) { save = persist(r.save); refreshAll(); }
}

// ── 构筑（页 2 · 左卡库右牌组双栏，Gemini builder 构图）──
let libQuery = '', libRarity = 'all', libCost = 'all';
function renderBuilderPage() {
  const deckCards = save.deck.map(id => CARD_BY_ID.get(id)!).filter(Boolean);
  const check = checkDeck(save.deck, save.collection);
  $('deckCnt').textContent = $tf('{0}/{1} 张', [save.deck.length, DECK_SIZE]);
  $('deckCurve').innerHTML = curveHTML(deckCards);
  $('deckCheck').innerHTML = check.ok ? $t('<span style="color:var(--r-Uncommon)">✅ 构筑合法 · 可出战</span>') : `<span style="color:var(--magenta)">❌ ${check.errors.join('；')}</span>`;
  // 右侧牌组：按费用归组列表
  const groups = new Map<number, { c: CardDef; n: number }[]>();
  const seen = new Map<string, number>();
  for (const c of deckCards) {
    const n = (seen.get(c.id) ?? 0) + 1; seen.set(c.id, n);
    if (n > 1) continue;
    const total = deckCards.filter(x => x.id === c.id).length;
    const key = Math.min(6, c.cost);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push({ c, n: total });
  }
  const dl = $('deckList');
  dl.innerHTML = deckCards.length ? [...groups.entries()].sort((a, b) => a[0] - b[0]).map(([cost, items]) => $tf(`
    <div class="dg"><div class="dg-h">{0} 费 · {1} 张</div>
    {2}</div>`, [cost === 6 ? '6+' : cost, items.reduce((s, x) => s + x.n, 0), items.map(({ c, n }) => $tf(`
      <div class="dg-row" data-id="{0}" title="点击移出 1 张">
        <span class="dg-cost">{1}</span>
        <span class="dg-n">{2}</span>
        <span class="dg-r" style="color:var(--r-{3})">{4}</span>
        <span class="dg-x">×{5}</span>
      </div>`, [c.id, c.cost, $t(c.name), c.rarity, rarityZh(c.rarity), n])).join('')])).join('')
    : $t('<div style="color:var(--dim);text-align:center;padding:30px 0">牌组是空的。<br>点左侧卡库加卡，或「自动补满」。</div>');
  dl.onclick = (e) => {
    const row = (e.target as HTMLElement).closest('.dg-row') as HTMLElement | null;
    if (!row) return;
    const id = row.dataset.id!;
    const i = save.deck.indexOf(id);
    if (i >= 0) {
      const d = [...save.deck]; d.splice(i, 1);
      save = persist({ ...save, deck: d });
      toast($tf('「{0}」移出牌组', [CARD_BY_ID.get(id)?.name]), 'info');
      renderBuilderPage();
    }
  };
  $('deckClear').onclick = () => { save = persist({ ...save, deck: [] }); toast($t('牌组已清空'), 'info'); renderBuilderPage(); renderNavWallet(); };
  $('deckAuto').onclick = () => {
    const d = [...save.deck];
    const count = (id: string) => d.filter(x => x === id).length;
    for (const c of COLLECTIBLE) {
      const own = save.collection[c.id] ?? 0;
      while (d.length < DECK_SIZE && count(c.id) < Math.min(own, MAX_COPIES)) d.push(c.id);
    }
    save = persist({ ...save, deck: d });
    toast(d.length === DECK_SIZE ? $tf('已按收藏补满 {0} 张', [DECK_SIZE]) : $tf('收藏不够，只凑到 {0} 张', [d.length]));
    renderBuilderPage(); renderNavWallet();
  };
  // 左侧卡库（只显示已拥有；搜索+稀有度+费用）
  const ownedCards = COLLECTIBLE.filter(c => (save.collection[c.id] ?? 0) > 0);
  $('libCnt').textContent = $tf('{0} 种可入组', [ownedCards.length]);
  const rarSel = $('libR') as HTMLSelectElement;
  rarSel.innerHTML = $t('<option value="all">全部稀有度</option>') + RARITY_ORDER.map(r => `<option value="${r}" ${libRarity === r ? 'selected' : ''}>${rarityZh(r)}</option>`).join('');
  const costSel = $('libC') as HTMLSelectElement;
  costSel.innerHTML = $t('<option value="all">全部费用</option>') + [0,1,2,3,4,5,6].map(n => $tf('<option value="{0}" {1}>{2} 费</option>', [n, libCost === String(n) ? 'selected' : '', n === 6 ? '6+' : n])).join('');
  const qEl = $('libQ') as HTMLInputElement;
  qEl.value = libQuery;
  const rerun = () => {
    const q = libQuery.trim().toLowerCase();
    const inDeckOf = (id: string) => save.deck.filter(x => x === id).length;
    const list = ownedCards.filter(c => {
      if (libRarity !== 'all' && c.rarity !== libRarity) return false;
      if (libCost !== 'all' && Math.min(6, c.cost) !== Number(libCost)) return false;
      if (q && !(`${c.name} ${c.desc ?? ''} ${$t(c.name)} ${$t(c.desc ?? '')}`.toLowerCase().includes(q))) return false;
      return true;
    }).sort((a, b) => a.cost - b.cost || a.name.localeCompare(b.name, 'zh'));
    const g = $('libGrid');
    g.innerHTML = '';
    if (!list.length) { g.innerHTML = $t('<div style="grid-column:1/-1;color:var(--dim);text-align:center;padding:30px 0">没有符合条件的卡</div>'); return; }
    for (const c of list) {
      const own = save.collection[c.id] ?? 0;
      const inDeck = inDeckOf(c.id);
      const el = document.createElement('div');
      el.className = 'gcard' + (inDeck ? ' in-deck' : '');
      el.dataset.id = c.id;
      el.style.borderColor = inDeck ? 'var(--r-Uncommon)' : `var(--r-${c.rarity})`;
      el.innerHTML = $tf(`
        <div class="cost">{0}</div>
        <div class="own">进{1}/有{2}</div>
        <div class="art">{3}</div>
        <div class="n">{4}</div>
        {5}
        <div class="r" style="color:var(--r-{6})">{7}</div>`, [c.cost, inDeck, own, cardArtHTML(c, 52), $t(c.name), c.type === 'Monster' ? `<div class="atk-hp">⚔${c.attack} ♥${c.health}</div>` : '', c.rarity, rarityZh(c.rarity)]);
      tiltCard(el);
      el.onclick = () => {
        if (inDeck >= MAX_COPIES) { toast($t('同名最多 2 份'), 'warn'); return; }
        if (inDeck >= own) { toast($tf('收藏里只有 {0} 份', [own]), 'warn'); return; }
        if (save.deck.length >= DECK_SIZE) { toast($tf('牌库已满 {0} 张，先在右侧点掉一张', [DECK_SIZE]), 'warn'); return; }
        save = persist({ ...save, deck: [...save.deck, c.id] });
        toast($tf('「{0}」进牌组', [$t(c.name)]), 'ok');
        renderBuilderPage();
      };
      g.appendChild(el);
    }
  };
  qEl.oninput = () => { libQuery = qEl.value; rerun(); };
  rarSel.onchange = () => { libRarity = rarSel.value; rerun(); };
  costSel.onchange = () => { libCost = costSel.value; rerun(); };
  rerun();
}

/** 保底进度组件：累计抽数 + 紫/金两条细进度。数字给足，别让玩家自己算。 */
function pityBarHTML(s: SaveData): string {
  const p = pityProgress(s);
  const ePct = Math.min(100, (p.epic / p.epicMax) * 100);
  const gPct = Math.min(100, (p.gold / p.goldMax) * 100);
  return $tf(`<div class="pity" id="pityBar">
    <div class="pity-h">累计 <b>{0}</b> 抽</div>
    <div class="meter e"><span class="lab">紫保底</span><span class="track"><i style="width:{1}%"></i></span><span class="num">{2}/{3}</span></div>
    <div class="meter g"><span class="lab">金保底</span><span class="track"><i style="width:{4}%"></i></span><span class="num">{5}/{6}</span></div>
  </div>`, [p.pulls, ePct.toFixed(1), p.epic, p.epicMax, gPct.toFixed(1), p.gold, p.goldMax]);
}

// ── 开包（个人中心分区；渲染进任意宿主）──
function renderPacksInto(host: HTMLElement) {
  host.innerHTML = $tf(`
    <div class="sec-head"><h2>开包</h2><span class="sec-meta">◈{0} · 一包 {1}</span></div>
    <div style="color:var(--dim);font-size:13px;margin-bottom:8px">
      每包 <b style="color:var(--warm)">5 张</b> · <b style="color:var(--warm)">20 碎片/张</b>；重复卡自动分解成粉尘（💎），粉尘可在图鉴详情里合成指定卡。
    </div>
    {2}
    <div><button id="buyPack" {3}>购买并开一包（◈{4}）</button></div>
    <div class="pack-cards" id="packOut"></div>`, [save.gold, PACK_COST, pityBarHTML(save), canOpenPack(save) ? '' : 'disabled', PACK_COST]);
  $('buyPack').onclick = () => {
    if (!canOpenPack(save)) return;
    const r = openPack(save);
    save = persist(r.save);
    $('packOut').innerHTML = r.cards.map((c, i) => `
      <div class="pack-card tilt-src" data-i="${i}" style="border-color:var(--r-${c.rarity});animation-delay:${i * 0.12}s">
        <div class="art">${cardArtHTML(CARD_BY_ID.get(c.id)!, 60)}</div>
        <div class="n">${$t(c.name)}</div>
        <div class="tags">
          <div class="tag" style="color:var(--r-${c.rarity})">${rarityZh(c.rarity)}</div>
          <div class="pity-slot">${c.pity ? `<span class="tag pity ${c.pity === 'gold' ? 'g' : 'e'}">${$tf('保底·{0}', [c.pity === 'gold' ? $t('金') : $t('紫')])}</span>` : ''}</div>
          <div class="tag ${c.duplicate ? 'dup' : 'new'}">${c.duplicate ? $tf('重复 → 💎+{0}', [c.dustRefund]) : $t('新卡！')}</div>
        </div>
      </div>`).join('');
    // 闪卡待遇：揭示出来的卡挂全息视差，点开可看详情
    Array.from($('packOut').children).forEach((el, i) => {
      tiltCard(el as HTMLElement);
      const card = CARD_BY_ID.get(r.cards[i].id);
      if (card) (el as HTMLElement).onclick = () => showCardModal(card);
    });
    SFX.pack();
    toast($tf('−◈{0} · 余 ◈{1}', [PACK_COST, save.gold]), 'ok');
    if (r.cards.some(c => c.rarity === 'Legendary')) setTimeout(() => SFX.legendary(), 400);
    // 只刷新货币/按钮态，不重建分区（否则开包揭示会被清空）
    renderNavWallet();
    refreshStats();
    ($('buyPack') as HTMLButtonElement).disabled = !canOpenPack(save);
    host.querySelector('.sec-meta')!.textContent = $tf('◈{0} · 一包 {1}', [save.gold, PACK_COST]);
    const pb = $('pityBar'); if (pb) pb.outerHTML = pityBarHTML(save);
  };
}

// ── 电影院兑换 + 成就墙（Gemini 借鉴：解锁彩色/灰锁+日期的卡片墙；内容=我们的十刷成就）──
function achDate(ts?: number): string {
  if (!ts) return '';
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function renderCinemaInto(host: HTMLElement) {
  host.innerHTML = $t(`
    <div class="sec-head"><h2>电影院 · 成就兑换</h2><span class="sec-meta">十刷成就码 → 隐藏卡</span></div>
    <div style="color:var(--dim);font-size:13px;line-height:1.8;margin-bottom:12px">
      在<span style="color:var(--gold)">平行宇宙电影院</span>把同一部片看到 <b style="color:var(--gold)">10 次</b>，自动获得观影成就，成就码在此兑换该片的<span style="color:var(--gold)">隐藏卡</span>（卡面即原片海报）。每个码只能领一次。
    </div>
    <div style="display:flex;gap:10px"><input class="code" id="codeInput" placeholder="输入成就码 TICKET-XXXX-XXXX" />
    <button id="redeemBtn">兑换</button></div>
    <div class="pack-cards" id="redeemOut"></div>
    <div class="ach-head"><h3>成就墙</h3><span class="cnt" id="achCnt"></span></div>
    <div class="ach-grid" id="achGrid"></div>`);
  const got = save.cinemaRedeemed.length;
  $('achCnt').textContent = $tf('已点亮 {0} / {1} 部位面', [got, CINEMA_FILMS.length]);
  $('achGrid').innerHTML = CINEMA_FILMS.map(f => {
    const c = CARD_BY_ID.get(f.cardId);
    const at = save.cinemaRedeemedAt?.[f.code];
    return $tf(`
      <div class="ach-card {0}">
        {1}
        <div class="t">《{2}》</div>
        <div class="pl">{3}{4}</div>
        <div class="cd" title="点击复制成就码" data-code="{5}">🎫 {6}</div>
        <div class="st">{7}</div>
      </div>`, [at ? 'got' : 'locked', f.poster ? `<img src="${thumbOf(assetUrl(f.poster))}" alt="${$t(f.title)}" loading="lazy" decoding="async" />` : '', $t(f.title), $t(f.planeName), c ? ` · ${rarityZh(c.rarity)}「${$t(c.name)}」` : '', f.code, f.code, at ? $tf('✦ 解锁于 {0}', [achDate(at)]) : $t('🔒 未点亮 · 码在影院成就页')]);
  }).join('');
  $('achGrid').onclick = (e) => {
    const cell = (e.target as HTMLElement).closest('.cd') as HTMLElement | null;
    if (!cell) return;
    const code = cell.dataset.code!;
    navigator.clipboard?.writeText(code).then(
      () => toast($tf('成就码 {0} 已复制', [code]), 'ok'),
      () => toast($tf('复制失败，手动记下：{0}', [code]), 'warn'));
  };
  const doRedeem = () => {
    const r = redeemCinemaCode(save, ($('codeInput') as HTMLInputElement).value);
    if (!r.ok) { toast(r.msg, 'warn'); return; }
    save = persist(r.save);
    $('redeemOut').innerHTML = r.cards.map(c => $tf(`
      <div class="pack-card" style="border-color:var(--r-{0})">
        {1}
        <div class="n">{2}</div>
        <div class="tag" style="color:var(--r-{3})">{4}</div>
        <div class="tag new">已入收藏</div>
      </div>`, [c.rarity, c.poster ? `<div class="art"><img class="art-poster" src="${thumbOf(c.poster)}" style="width:60px;border-radius:4px" loading="lazy" decoding="async" /></div>` : '', $t(c.name), c.rarity, rarityZh(c.rarity)])).join('');
    ($('codeInput') as HTMLInputElement).value = '';
    renderNavWallet();
    refreshStats();
    SFX.pack();
    toast(r.msg, 'ok');
    // 刷新成就墙点亮状态（保留刚兑换的揭示卡）
    const got2 = save.cinemaRedeemed.length;
    $('achCnt').textContent = $tf('已点亮 {0} / {1} 部位面', [got2, CINEMA_FILMS.length]);
    $('achGrid').innerHTML = CINEMA_FILMS.map(f => {
      const c = CARD_BY_ID.get(f.cardId);
      const at = save.cinemaRedeemedAt?.[f.code];
      return $tf(`
        <div class="ach-card {0}">
          {1}
          <div class="t">《{2}》</div>
          <div class="pl">{3}{4}</div>
          <div class="cd" title="点击复制成就码" data-code="{5}">🎫 {6}</div>
          <div class="st">{7}</div>
        </div>`, [at ? 'got' : 'locked', f.poster ? `<img src="${thumbOf(assetUrl(f.poster))}" alt="${$t(f.title)}" loading="lazy" decoding="async" />` : '', $t(f.title), $t(f.planeName), c ? ` · ${rarityZh(c.rarity)}「${$t(c.name)}」` : '', f.code, f.code, at ? $tf('✦ 解锁于 {0}', [achDate(at)]) : $t('🔒 未点亮 · 码在影院成就页')]);
    }).join('');
  };
  $('redeemBtn').onclick = doRedeem;
  $('codeInput').onkeydown = (e) => { if (e.key === 'Enter') doRedeem(); };
}

// ── 页 4 · 个人中心（Gemini profile 构图：身份横幅+签名卡+数据格+分区）──
let sigIdx = 0;
function renderProfile() {
  const name = myName() || $t('无名分身');
  $('pfName').textContent = name;
  $('pfSub').innerHTML = netUser
    ? $tf(`平行宇宙电影院账号 · {0}{1}
       {2}
       <button id="pfLogout" class="ghost mini">退出登录</button>`, [netUser.email, netUser.isAdmin ? $t(' <b class="ad-tag">管理员</b>') : '', netUser.isAdmin ? $t('<button id="pfAdmin" class="ghost mini">管理后台</button>') : ''])
    : $t('未登录 · 电影院账号是进场门票');
  $('pfAvatar').textContent = name.slice(0, 1);
  const logoutBtn = $('pfLogout'); if (logoutBtn) logoutBtn.onclick = doLogout;
  const pfAdminBtn = $('pfAdmin'); if (pfAdminBtn) pfAdminBtn.onclick = () => showPage('admin');
  // 数据格
  const hist = save.history ?? [];
  $('pfStats').innerHTML = profileStatsHTML();
  // 签名卡：拥有卡里稀有度最高的一张（可轮换），挂全息视差
  const ownedList = COLLECTIBLE.filter(c => (save.collection[c.id] ?? 0) > 0);
  const RORD: Record<Rarity, number> = { Common: 0, Uncommon: 1, Rare: 2, Epic: 3, Legendary: 4, Mythic: 5 };
  const sigPool = [...ownedList].sort((a, b) => RORD[b.rarity] - RORD[a.rarity] || b.cost - a.cost);
  const sigHost = $('pfSig');
  sigHost.innerHTML = '';
  if (sigPool.length) {
    const c = sigPool[sigIdx % sigPool.length];
    const el = document.createElement('div');
    el.className = 'gcard sig-card';
    el.style.borderColor = `var(--r-${c.rarity})`;
    el.innerHTML = `
      <div class="cost">${c.cost}</div>
      <div class="art">${cardArtHTML(c, 88)}</div>
      <div class="n">${$t(c.name)}</div>
      <div class="r" style="color:var(--r-${c.rarity})">${rarityDot(c.rarity)}${rarityZh(c.rarity)}</div>`;
    tiltCard(el);
    el.onclick = () => showCardModal(c);
    sigHost.appendChild(el);
  } else {
    sigHost.innerHTML = $t('<div style="color:var(--dim);font-size:12px;padding:20px">还没有收藏卡</div>');
  }
  $('sigCycle').onclick = () => { sigIdx++; renderProfile(); SFX.draw(); };
  // 分区：开包 / 成就兑换 / 对局档案
  renderPacksInto($('pfPacks'));
  renderCinemaInto($('pfCinema'));
  $('pfHistory').innerHTML = historyHTML();
}
function historyHTML() {
  const hist = save.history ?? [];
  return hist.length ? hist.map((h, i) => {
    const d = new Date(h.at);
    const when = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return $tf(`
      <details class="hist-item" {0}>
        <summary>
          <span class="res {1}">{2}</span>
          <span class="opp">对 {3}</span>
          <span class="meta">{4} 回合 · {5}{6}</span>
        </summary>
        <div class="timeline">{7}</div>
      </details>`, [i === 0 ? 'open' : '', h.won ? 'w' : 'l', h.won ? $t('胜') : $t('负'), h.opp, h.turns, when, h.gold ? ` · ◈+${h.gold}` : '', h.log.map(l => `<div class="tl-node"><span class="who ${l.side === 'player' ? 'me' : l.side === 'enemy' ? 'foe' : 'sys'}">${l.side === 'player' ? '你' : l.side === 'enemy' ? h.opp : '宇宙'}</span>${l.text}</div>`).join('')]);
  }).join('') : $t('<div style="color:var(--dim);text-align:center;padding:40px 0">还没有打完的局。<br>打完一场会自动存最近 20 场的关键节点。</div>');
}

// ── 对局复盘抽屉（Gemini 借鉴：右侧滑出 + 关键回合时间线；数据=我们自己的引擎日志）──
function openHistory() {
  const hist = save.history ?? [];
  $('drawerTitle').textContent = $tf('对局复盘 · 最近 {0} 场', [hist.length]);
  $('drawerBody').innerHTML = historyHTML();
  $('drawer').classList.add('open');
  $('drawerBack').classList.add('open');
}
function closeDrawer() { $('drawer').classList.remove('open'); $('drawerBack').classList.remove('open'); }
$('drawerClose').onclick = closeDrawer;
$('drawerBack').onclick = closeDrawer;

// ── 新手礼盒弹层（首次进入）──
function showWelcome() {
  const cards = save.welcomeCards.map(id => CARD_BY_ID.get(id)!);
  $('panelTitle').textContent = $t('欢迎！这是你的新手礼盒');
  $('panelMeta').textContent = panelMetaFor();
  $('panel').classList.add('open');
  $('panelBody').innerHTML = $tf(`
    <div style="color:var(--dim);font-size:14px;line-height:1.9;margin-bottom:18px">
      一套 <b style="color:var(--gold)">{0} 张</b>新手牌组已组好，直接开打就行。<br>
      每场固定 100 张进场：你的 {1} 张卡组 ＋ 宇宙借给双方的 {2} 张宇宙卡（双方相同、不占卡组名额）。<br>
      另外随机抽了 <b style="color:var(--gold)">{3} 张散卡</b>给你——对战赢碎片、开包、找电影院领赠礼码，慢慢攒出自己的卡池。<br>
      对面坐的都是虚拟玩家（程序代打）——按设定，他们同样是元宇宙玩家的分身，只不过学了真人那套：取网名、攒卡组。打赢一个换一个。
    </div>
    <div class="grid-cards">{4}</div>`, [DECK_SIZE, DECK_SIZE, FIELD_SIZE, cards.length, cards.map(c => `
      <div class="gcard" style="border-color:var(--r-${c.rarity})">
        <div class="cost">${c.cost}</div><div class="n">${$t(c.name)}</div>
        <div class="r" style="color:var(--r-${c.rarity})">${rarityZh(c.rarity)}</div>
      </div>`).join('')]);
}

// ────────────────────────── 事件绑定 ──────────────────────────
$('battleBtn').onclick = onStartBattle;
$('lobbyDeckBtn').onclick = () => showPage('builder');
$('lobbyCollBtn').onclick = () => showPage('collection');
// 开包抽卡：一步到「个人中心 · 开包」并把它滚进视野（手机上省掉翻页找入口）
$('lobbyPackBtn').onclick = () => {
  showPage('profile');
  const host = $('pfPacks');
  if (!host) return;
  // 必须等这一帧布局落定再量；同步量会把滚动算空（实测 scrollY 仍为 0）
  requestAnimationFrame(() => {
    const y = Math.max(0, host.getBoundingClientRect().top + window.scrollY - 96);
    try { window.scrollTo({ top: y, behavior: 'smooth' }); } catch { window.scrollTo(0, y); }
  });
};
$('rankBtn').onclick = openLeaderboard;
// 「查看完整规则」在大厅速览区（静态 DOM，重渲染不动它）
$('rulesBtn').onclick = () => openRules('basic');

function clickEndTurn() {
  if (!isPlayerTurn()) return;
  pendingAttack = -1;
  pendingFusion = null;
  if (online) { onlineSend(wireEnd(), () => endTurn(st)); return; }
  endTurn(st);
  render();
  if (st.phase === 'playing' && !isPlayerTurn()) setTimeout(aiTurn, 450);
}
$('endBtn').onclick = clickEndTurn;
// 快捷键（Gemini 交互借鉴）：空格=结束回合，Esc=取消选择/关弹层。输入框里打字不触发
document.addEventListener('keydown', (e) => {
  if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
  if (e.code === 'Space' && $('view-battle').style.display !== 'none' && !$('panel').classList.contains('open')) {
    e.preventDefault();
    clickEndTurn();
  } else if (e.code === 'Escape') {
    if ($('cardModal').classList.contains('open')) closeCardModal();
    else if ($('drawer').classList.contains('open')) closeDrawer();
    else if ($('panel').classList.contains('open')) closePanel();
    else if (pendingAttack >= 0 || pendingFusion) { pendingAttack = -1; pendingFusion = null; render(); }
  }
});
$('fusBtn').onclick = () => {
  if (!isPlayerTurn()) return;
  if (pendingFusion) { pendingFusion = null; render(); return; }
  const avail = availableFusions(st, 'player');
  if (!avail.length) { toast($t('没有可合体的素材对')); return; }
  pendingFusion = avail[0].recipe.id;
  pendingAttack = -1;
  const r = avail[0].recipe;
  toast($tf('合体「{0}」：{1}', [CARD_BY_ID.get(r.id)?.name, r.materials.map(id => CARD_BY_ID.get(id)?.name ?? id).join(' + ')]));
  render();
};
$('hpBtn').onclick = () => {
  if (online) {
    if (st.player.heroPowerUsedThisTurn) { toast($t('回溯本回合已用过')); return; }
    if (st.player.mana < 2) { toast($t('回溯需要 2 费')); return; }
    onlineSend(wireHeroPower(), () => useHeroPower(st, 'player'));
    return;
  }
  if (useHeroPower(st, 'player')) { render(); return; }
  if (!isPlayerTurn()) toast($t('现在不是你的回合'));
  else if (st.player.heroPowerUsedThisTurn) toast($t('回溯本回合已用过'));
  else if (st.player.mana < 2) toast($t('回溯需要 2 费'));
};
$('fleeBtn').onclick = () => {
  clearTimeout(aiTimer);
  if (online) { endOnline(online.role === "host" ? "guest" : "host"); } // 逃跑 = 认输
  endMatch(null);
  show('home');
};
$('againBtn').onclick = () => { $('over').style.display = 'none'; startMatch(); };
$('homeBtn').onclick = () => {
  $('over').style.display = 'none';
  if (online) { endOnline(online.role === "host" ? "guest" : "host"); } // 提前离开 = 认输
  show('home');
};
// 首次任意点击解锁音频（浏览器自动播放策略）
document.addEventListener('pointerdown', () => { unlockAudio(); unlockMusic(); }, { once: true });
document.addEventListener('keydown', unlockMusic, { once: true });

// 触屏长按手牌 = 看卡面全文（手机上手牌小、也没有 hover 可看详情；短按仍然是直接打出）
let holdTimer: number | undefined;
let holdFired = false;
let holdX = 0, holdY = 0;
const handEl = $('hand');
handEl.addEventListener('pointerdown', (e) => {
  const card = (e.target as HTMLElement).closest('.card') as HTMLElement | null;
  if (!card) return;
  const idx = [...handEl.children].indexOf(card);
  if (idx < 0) return;
  holdFired = false; holdX = e.clientX; holdY = e.clientY;
  clearTimeout(holdTimer);
  holdTimer = window.setTimeout(() => {
    const c = st.player.hand[idx];
    if (!c) return;
    holdFired = true;
    showCardModal(CARD_BY_ID.get(c.id) ?? c, { preview: true });
  }, 420);
}, { passive: true });
handEl.addEventListener('pointermove', (e) => {
  if (Math.abs(e.clientX - holdX) > 10 || Math.abs(e.clientY - holdY) > 10) clearTimeout(holdTimer); // 滑动时取消长按
}, { passive: true });
handEl.addEventListener('pointerup', () => clearTimeout(holdTimer));
handEl.addEventListener('pointercancel', () => clearTimeout(holdTimer));

// 点击手牌：可出则单击直接打出；不可出则弹出原因
$('hand').addEventListener('click', (e) => {
  if (holdFired) { holdFired = false; return; }   // 长按已弹预览，别顺手把牌打出去
  const card = (e.target as HTMLElement).closest('.card') as HTMLElement | null;
  if (!card) return;
  const idx = [...$('hand').children].indexOf(card);
  if (idx < 0) return;
  if (!isPlayerTurn()) { toast($t('现在不是你的回合')); return; }
  if (!canPlayCard(st, 'player', idx)) { toast(playFailReason(idx)); return; }
  if (online) {
    onlineSend(wirePlay(idx), () => playCard(st, 'player', idx));
    return;
  }
  playCard(st, 'player', idx);
  render();
  if (st.phase === 'playing' && !isPlayerTurn()) setTimeout(aiTurn, 450);
});

// ── 调试钩子（E2E 验收用；只读状态+引擎函数，不改玩法） ──
if (import.meta.env.DEV) {
  (window as any).__tcg = {
    get st() { return st; },
    render, playCard, attack, endTurn, useHeroPower, fusionSummon,
    availableFusions, CARD_BY_ID, makeMinion, startMatch,
    get save() { return save; }, setSave: (s: any) => { save = s; },
    // 特效联调：真实对局里也能直接触发/读取 pfx 状态（仅 DEV）
    fx: { previewFx, pfxDebug, resetFxCache },
  };
}

// 视口变化（横竖屏切换 / 地址栏收起）后重算手牌卡尺，别让上一屏的 --cardw 卡住
let resizeTimer: number | undefined;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    syncMobileLabels();
    if (document.body.classList.contains('in-battle')) renderHand();
  }, 160);
});

// 手机上「回溯 (2费·治疗2)」这个长标签会顶掉同行按钮，改成短标签，全称留着做 title
function syncMobileLabels() {
  const hb = $('hpBtn');
  const narrow = window.matchMedia('(max-width:760px)').matches;
  hb.textContent = narrow ? $t('回溯 2费') : $t('回溯 (2费·治疗2)');
  hb.title = $t('回溯：消耗 2 费，英雄恢复 2 点生命');
}
syncMobileLabels();

// ── 启动 ──
save = grantNewbieGift(save); // 首次进入即发礼盒
refreshWhoami();
if (!save.welcomeShown && save.welcomeCards.length) {
  save.welcomeShown = true;
  saveSave(save);
  showWelcome();
}
// ── 开机预热：登录页就开拉「大厅底图 + 本局牌面」，进大厅前补一个进度条；
//   进厅后闲时再把全部牌面慢慢拉完，图鉴/开包不再一张张冒
{
  const base = import.meta.env.BASE_URL;
  const mobile = window.matchMedia('(max-width:760px)').matches;
  const thumb = (u: string) => u.replace('/cards/', '/cards/m/').replace('/cinema-posters/', '/cinema-posters/m/');
  bootStart(() => [base + (mobile ? 'lobby-bg-m.webp' : 'lobby-bg.webp')]);
}
show('home');

// ────────────────────────── 页 5 · 管理后台（仅 is_admin 账号可见）──────────────────────────
const esc = (v: any) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

let adminRows: AdminRow[] = [];
let adminQuery = '';
let adminSel: number | null = null;
let adminDetail: any = null;

function adminRowsHTML(): string {
  if (!adminRows.length) return $t('<div class="ad-empty">没有匹配的玩家</div>');
  return adminRows.map((r) => {
    const nm = r.name || r.player_name || r.email.split('@')[0];
    const st = (!r.has_save && !r.wins && !r.losses) ? $t('<span class="ad-dim">未开局</span>')
      : $tf('{0}<i>胜</i> {1}<i>负</i>', [r.wins, r.losses]);
    return $tf(`<div class="ad-row{0}" data-id="{1}">
      <div class="ad-who"><b>{2}</b>{3}{4}
        <div class="ad-em">{5} · ID {6}</div></div>
      <div class="ad-n ad-gold{7}"><i class="ad-lb">碎片</i><b>{8}</b></div>
      <div class="ad-n ad-dust{9}"><i class="ad-lb">粉尘</i>{10}</div>
      <div class="ad-n"><i class="ad-lb">卡牌</i>{11}<span class="ad-dim">/{12}</span></div>
      <div class="ad-n"><i class="ad-lb">战绩</i>{13}</div>
      <div class="ad-n ad-dim">{14}</div>
      <button class="ghost mini ad-open" data-open="{15}">管理</button>
    </div>`, [adminSel === r.id ? ' sel' : '', r.id, esc(nm), r.is_admin ? $t('<span class="ad-badge adm">管理员</span>') : '', r.banned ? $t('<span class="ad-badge ban">已封禁</span>') : '', esc(r.email), r.id, r.gold ? '' : ' ad-zero', r.gold, r.dust ? '' : ' ad-zero', r.dust, r.cards, COLLECTIBLE.length, st, esc((r.save_at || r.last_login || r.created_at || '').slice(0, 16).replace('T', ' ')) || '—', r.id]);
  }).join('');
}

async function renderAdminPage() {
  const list = $('adList'); const box = $('adEditor');
  if (!list || !box) return;
  if (!(netUser && netUser.isAdmin)) {
    list.innerHTML = $t('<div class="ad-empty">仅管理员账号可进入</div>');
    box.innerHTML = '';
    return;
  }
  list.innerHTML = $t('<div class="ad-empty">正在读取玩家数据…</div>');
  try {
    const r = await adminUsers(adminQuery);
    adminRows = r.users;
  } catch (e: any) {
    list.innerHTML = $tf('<div class="ad-empty">读取失败：{0}</div>', [esc(e.message || e)]);
    return;
  }
  $('adCount').textContent = $tf('{0} 位玩家', [adminRows.length]);
  list.innerHTML = adminRowsHTML();
  list.querySelectorAll<HTMLElement>('[data-open]').forEach((el) => {
    el.onclick = (ev) => { ev.stopPropagation(); void openAdminEditor(Number(el.dataset.open)); };
  });
  list.querySelectorAll<HTMLElement>('.ad-row').forEach((el) => {
    el.onclick = () => void openAdminEditor(Number(el.dataset.id));
  });
  if (adminSel !== null) {
    if (adminRows.some((r) => r.id === adminSel)) void openAdminEditor(adminSel, true);
    else { adminSel = null; box.innerHTML = ''; }
  } else if (!box.innerHTML.trim()) {
    box.innerHTML = $t('<div class="home-card ad-hint">点玩家的「管理」调出存档编辑：碎片/粉尘/胜负/收藏/卡组都能直接改写。</div>');
  }
}

function adminFillEditor(d: any) {
  const r = d.user as AdminRow;
  const j = (d.save && typeof d.save === 'object') ? d.save : null;
  const cards = j ? Object.keys(j.collection || {}).length : 0;
  const deck = j && Array.isArray(j.deck) ? j.deck.length : 0;
  const nm = r.name || r.player_name || r.email.split('@')[0];
  $('adEditor').innerHTML = $tf(`<div class="home-card ad-editor">
    <div class="sec-head ad-ed-head"><h3 title="{0}">管理 · {1}</h3>
      <span class="sec-meta">{2}{3} · {4}</span></div>
    <div class="ad-ed-grid">
      <div class="ad-f ad-f-wide"><label>玩家名</label><input id="adName" maxlength="24" value="{5}" /></div>
      <div class="ad-f"><label>碎片</label><input id="adGold" type="number" min="0" value="{6}" /></div>
      <div class="ad-f"><label>粉尘</label><input id="adDust" type="number" min="0" value="{7}" /></div>
      <div class="ad-f"><label>胜场</label><input id="adWins" type="number" min="0" value="{8}" /></div>
      <div class="ad-f"><label>负场</label><input id="adLosses" type="number" min="0" value="{9}" /></div>
    </div>
    <div class="ad-actions">
      <button id="adSave">保存改动</button>
      <button id="adAllCards" class="ghost">解锁全部卡牌 ×{10}</button>
      <button id="adFillDeck" class="ghost">补满卡组</button>
      <button id="adReset" class="ghost">重置存档</button>
      <button id="adBan" class="ghost">{11}</button>
      <button id="adPass" class="ghost">设新密码</button>
    </div>
    <div id="adPassRow" class="ad-actions" style="display:none">
      <div class="ad-f" style="flex:1 1 200px"><label>新密码（≥6 位，会踢掉该账号现有登录）</label>
        <input id="adNewPass" type="text" autocomplete="off" placeholder="新密码" /></div>
      <button id="adPassGo" class="ghost">确认改密</button>
    </div>
    <div class="desc" id="adNote">卡牌 {12}/{13} · 卡组 {14}/{15} · 历史 {16} 局{17}</div>
  </div>`, [esc(nm), esc(nm), esc(r.email), r.is_admin ? $t(' · 管理员') : '', j ? $tf('存档 {0}', [esc(String(d.updated_at || r.save_at || '').slice(0, 16).replace('T', ' '))]) : $t('云端无存档'), esc(nm), j ? Number(j.gold) || 0 : 0, j ? Number(j.dust) || 0 : 0, Number(r.wins) || 0, Number(r.losses) || 0, MAX_COPIES, r.banned ? $t('解除封禁') : $t('封禁账号'), cards, COLLECTIBLE.length, deck, DECK_SIZE, j && Array.isArray(j.history) ? j.history.length : 0, r.banned ? $t(' · <b style="color:#ff8f8f">该账号已封禁，无法登录</b>') : '']);

  const curData = () => {
    const base: any = (adminDetail && adminDetail.save && typeof adminDetail.save === 'object')
      ? JSON.parse(JSON.stringify(adminDetail.save)) : { ...emptySave() };
    if (!base.collection) base.collection = {};
    if (!Array.isArray(base.deck)) base.deck = [];
    base.name = ($('adName') as HTMLInputElement).value.trim();
    base.gold = Math.max(0, Math.round(Number(($('adGold') as HTMLInputElement).value) || 0));
    base.dust = Math.max(0, Math.round(Number(($('adDust') as HTMLInputElement).value) || 0));
    base.wins = Math.max(0, Math.round(Number(($('adWins') as HTMLInputElement).value) || 0));
    base.losses = Math.max(0, Math.round(Number(($('adLosses') as HTMLInputElement).value) || 0));
    return base;
  };

  const commit = async (data: any, msg: string) => {
    try {
      await adminSaveUser(adminSel!, data);
      toast(msg);
      await renderAdminPage();
    } catch (e: any) { toast($tf('保存失败：{0}', [e.message || e]), 'warn'); }
  };

  $('adSave').onclick = () => { if (adminSel != null) void commit(curData(), $t('已保存，玩家回大厅即生效')); };

  $('adAllCards').onclick = () => {
    if (adminSel == null) return;
    const data = curData();
    for (const c of COLLECTIBLE) data.collection[c.id] = Math.max(Number(data.collection[c.id]) || 0, MAX_COPIES);
    data.deck = autoFillDeck(Array.isArray(data.deck) ? data.deck : [], data.collection);
    void commit(data, $tf('已解锁全部 {0} 种卡牌（每种 ×{1}）并补满卡组', [COLLECTIBLE.length, MAX_COPIES]));
  };

  $('adFillDeck').onclick = () => {
    if (adminSel == null) return;
    const data = curData();
    data.deck = autoFillDeck(Array.isArray(data.deck) ? data.deck : [], data.collection);
    void commit(data, $tf('卡组已按收藏补满（{0} 张）', [data.deck.length]));
  };

  // 危险动作：两段式确认（不弹系统原生 confirm）
  const armDanger = (btnId: string, label: string, run: () => void) => {
    const b = $(btnId) as HTMLButtonElement;
    let armed = 0;
    b.onclick = () => {
      const now = Date.now();
      if (now - armed < 4000) { armed = 0; b.classList.remove('arm'); b.textContent = label; run(); return; }
      armed = now;
      b.classList.add('arm');
      b.textContent = $tf('再点一次确认「{0}」', [label]);
      setTimeout(() => { if (armed && Date.now() - armed >= 3900) { armed = 0; b.classList.remove('arm'); b.textContent = label; } }, 4000);
    };
  };

  const row = () => adminRows.find((x) => x.id === adminSel)!;

  armDanger('adReset', $t('重置存档'), async () => {
    if (adminSel == null) return;
    try { await adminResetUser(adminSel); toast($t('该玩家存档已清空（下局从新手礼盒重开）'), 'warn'); await renderAdminPage(); }
    catch (e: any) { toast($tf('重置失败：{0}', [e.message || e]), 'warn'); }
  });

  const r0 = row();
  armDanger('adBan', r0.banned ? $t('解除封禁') : $t('封禁账号'), async () => {
    if (adminSel == null) return;
    const banned = !Number(row().banned);
    try { await adminBanUser(adminSel, banned); toast(banned ? $t('已封禁：该账号立即掉线且无法登录') : $t('已解封'), banned ? 'warn' : 'ok'); await renderAdminPage(); }
    catch (e: any) { toast($tf('操作失败：{0}', [e.message || e]), 'warn'); }
  });

  $('adPass').onclick = () => {
    const r = $('adPassRow') as HTMLElement;
    r.style.display = r.style.display === 'none' ? 'flex' : 'none';
    if (r.style.display === 'flex') ($('adNewPass') as HTMLInputElement).focus();
  };
  $('adPassGo').onclick = async () => {
    if (adminSel == null) return;
    const pw = ($('adNewPass') as HTMLInputElement).value;
    if (pw.length < 6) { toast($t('新密码至少 6 位'), 'warn'); return; }
    try { await adminSetPass(adminSel, pw); toast($t('新密码已生效（该账号现有登录已失效）')); ($('adNewPass') as HTMLInputElement).value = ''; $('adPassRow').style.display = 'none'; }
    catch (e: any) { toast($tf('改密失败：{0}', [e.message || e]), 'warn'); }
  };
}

async function openAdminEditor(id: number, keepList = false) {
  if (!(netUser && netUser.isAdmin)) return;
  adminSel = id;
  if (!keepList) {
    document.querySelectorAll('#adList .ad-row').forEach((el) => el.classList.toggle('sel', Number((el as HTMLElement).dataset.id) === id));
  }
  try {
    adminDetail = await adminUserDetail(id);
    adminFillEditor(adminDetail);
    // 等一帧让新面板排版完再滚（后台标签页里 rAF 会被节流，用定时器兜住）
    setTimeout(() => {
      const ed = $('adEditor');
      const y = ed.getBoundingClientRect().top + window.scrollY - 76;   // 留出顶栏
      window.scrollTo({ top: Math.max(0, y), behavior: 'auto' });
    }, 60);
  } catch (e: any) {
    $('adEditor').innerHTML = $tf('<div class="home-card ad-empty">读取该玩家失败：{0}</div>', [esc(e.message || e)]);
  }
}

// 搜索框（防抖）
{
  const box = $('adSearch') as HTMLInputElement | null;
  if (box) {
    let t = 0;
    box.oninput = () => { clearTimeout(t); t = window.setTimeout(() => { adminQuery = box.value.trim(); void renderAdminPage(); }, 260); };
  }
  const rb = $('adReload'); if (rb) rb.onclick = () => void renderAdminPage();
}

// ═══ 四语言：初始化 / 切换器（顶栏一键循环 + 登录页与个人中心药丸）═══
function paintLangButtons() {
  const cur = curLocale();
  for (const id of ['gateLang', 'pfLang']) {
    const host = $(id); if (!host) continue;
    host.innerHTML = LOCALES.map((l) => `<button class="lang-pill${l.id === cur ? ' on' : ''}" data-locale="${l.id}">${l.label}</button>`).join('');
    host.querySelectorAll<HTMLButtonElement>('.lang-pill').forEach((b) => {
      b.onclick = () => void switchLang(b.dataset.locale as Locale);
    });
  }
  const nb = $('navLang');
  if (nb) nb.textContent = LOCALES.find((l) => l.id === cur)!.short;
}

/** 换语言＝整页重画：词典是后加载的，首帧那些一次性填充（大厅数据格/登录页卡扇）必须再跑一遍 */
function repaintAll() {
  paintLangButtons();
  refreshAll();
  refreshStats();
  renderGateFan();
  renderFxToggles();
  updateGate();
  localizeDom(document.body);
}

async function switchLang(l: Locale) {
  if (l === curLocale()) return;
  await setLocale(l);
  repaintAll();
  toast(LOCALES.find((x) => x.id === l)!.label);
}

/** 战报 → 神谕师：一键把战斗记录写成剧本一页（随机风格，服务端扣 1 通证，失败不扣） */
function bindScriptPage(ovl: HTMLElement, r: { script: string }) {
  ovl.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    if (t === ovl) ovl.remove();
    else if (t.dataset.act === 'close') ovl.remove();
    else if (t.dataset.act === 'copy') {
      navigator.clipboard?.writeText(r.script).then(() => { t.textContent = $t('已复制'); }, () => {});
    }
  });
}
function finishScriptPage(ovl: HTMLElement, r: { style: string; title: string; script: string; tokens: number }) {
  if (netUser) { netUser.tokens = r.tokens; renderNavWallet(); }
  const page = ovl.querySelector('.scriptPage') as HTMLElement;
  page.innerHTML = `<div class="seal">${$t('神谕师')}</div>`
    + `<div class="stag">${esc(r.style)}</div><pre>${esc(r.script)}</pre>`
    + `<div class="sfoot"><span style="flex:1">${$tf('已消耗 1 通证 · 剩余 {0}', [r.tokens])}</span>`
    + `<button type="button" data-act="copy">${$t('复制文本')}</button>`
    + `<button type="button" class="ghost" data-act="close">${$t('收起')}</button></div>`;
}
function showScriptPage(r: { style: string; title: string; script: string; tokens: number }) {
  const ovl = document.createElement('div');
  ovl.className = 'scriptOvl';
  ovl.innerHTML = `<div class="scriptPage"></div>`;
  document.body.appendChild(ovl);
  finishScriptPage(ovl, r);
  bindScriptPage(ovl, r);
}
let scriptBusy = false;
async function scriptFromLog(clicked?: HTMLElement | null) {
  const btn = (clicked || $('scriptBtn')) as HTMLButtonElement;
  if (!btn || btn.disabled || scriptBusy) return;
  scriptBusy = true;
  if (!st || st.log.length < 3) { toast($t('战斗记录太短，先打满两个回合再写'), 'warn'); return; }
  btn.disabled = true;
  const label = btn.textContent || '';
  btn.textContent = $t('神谕师落笔中…');
  // 直播中的传说页：放映厅开场 → 陪伴文案 → 逐字落笔 → 末帧定稿
  const ovl = document.createElement('div');
  ovl.className = 'scriptOvl';
  ovl.innerHTML = `<div class="scriptPage"><div class="seal">${$t('神谕师')}</div>`
    + `<div class="stag"></div><pre><span class="ls-body"></span><span class="ls-tip">${$t('放映机升温中…')}</span><i class="ls-cur">&#9612;</i></pre></div>`;
  document.body.appendChild(ovl);
  const stag = ovl.querySelector('.stag') as HTMLElement;
  const bodyEl = ovl.querySelector('.ls-body') as HTMLElement;
  const tipEl = ovl.querySelector('.ls-tip') as HTMLElement;
  let live = '';
  try {
    const r = await scriptStream(st.log.map((x) => x.text), { me: myName(), opp: $t(currentOpp.name) }, (f: ScriptFrame) => {
      if (f.t === 'token') {
        live += f.d || '';
        bodyEl.textContent = live;
        if (tipEl.style.display !== 'none') tipEl.style.display = 'none';
      } else if (f.t === 'tip' || f.t === 'beat') {
        if (!live) { tipEl.textContent = f.d || ''; tipEl.style.display = ''; }
      }
    });
    if (r.ok && r.script) {
      finishScriptPage(ovl, r as { style: string; title: string; script: string; tokens: number });
      bindScriptPage(ovl, { script: r.script });
    } else {
      ovl.remove();
      toast(r.error || $t('神谕师没接住这单'), 'warn');
    }
  } catch (e: any) {
    ovl.remove();
    if (e?.status === 401) toast($t('先登录电影院账号再进场'), 'warn');
    else if (e?.status === 402) toast($t('通证不足，去影院大厅补一张'), 'warn');
    else toast(e?.message || $t('神谕师没接住这单'), 'warn');
  } finally {
    scriptBusy = false;
    btn.disabled = false;
    btn.textContent = label;
    void stag;
  }
}

const scriptBtnEl = $('scriptBtn');
if (scriptBtnEl) scriptBtnEl.onclick = (e) => scriptFromLog(e.currentTarget as HTMLElement);
$('overScriptBtn').onclick = (e) => scriptFromLog(e.currentTarget as HTMLElement);

$('overArchiveBtn').onclick = () => void openArchive();
if ($('navArch')) $('navArch').onclick = () => void openArchive();

function archDate(s0: string) {
  const d = new Date(s0.replace(' ', 'T') + 'Z');
  return isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
async function openArchive() {
  let items: ArchItem[];
  try { items = await myScripts(); } catch (e: any) {
    if (e?.status === 401) toast($t('先登录电影院账号再进场'), 'warn');
    else toast(e?.message || $t('传说档案没取回来'), 'warn');
    return;
  }
  const ovl = document.createElement('div');
  ovl.className = 'scriptOvl';
  const panel = document.createElement('div');
  panel.className = 'archPanel';
  panel.innerHTML = `<h3>${$t('我的传说')}</h3><div class="archList">`
    + (items.length ? items.map((it, i) => `<button type="button" class="archRow" data-i="${i}"><span class="at">${esc(it.title || $t('无题一页'))}</span><span class="as">${esc(it.style || '')}</span><span class="ad">${archDate(it.created_at)}</span></button>`).join('')
      : `<div class="archEmpty">${$t('还没有一页传说——打完一局点「战斗传说」让神谕师落笔')}</div>`)
    + `</div><button type="button" class="archClose" data-act="close">${$t('收起')}</button>`;
  ovl.appendChild(panel);
  document.body.appendChild(ovl);
  const close = () => ovl.remove();
  ovl.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    if (t === ovl || t.dataset.act === 'close') return close();
    const row = (t as HTMLElement).closest('.archRow') as HTMLElement | null;
    if (row) showArchView(items[Number(row.dataset.i)], close);
  });
}
function showArchView(it: ArchItem, onBack: () => void) {
  const ovl = document.createElement('div');
  ovl.className = 'scriptOvl';
  ovl.style.zIndex = '130';
  ovl.innerHTML = `<div class="scriptPage"><div class="seal">${$t('神谕师')}</div>`
    + `<div class="stag">${esc(it.style || '')}</div><pre>${it.body ? esc(it.body) : $t('这一页正文没存下来——那是存档上线前的老传说了')}</pre>`
    + `<div class="sfoot"><span style="flex:1">${archDate(it.created_at)}</span>`
    + `<button type="button" data-act="copy">${$t('复制文本')}</button>`
    + `<button type="button" class="ghost" data-act="back">${$t('返回')}</button></div>`;
  document.body.appendChild(ovl);
  ovl.addEventListener('click', (ev) => {
    const t = ev.target as HTMLElement;
    if (t === ovl) { ovl.remove(); onBack(); }
    else if (t.dataset.act === 'back') ovl.remove();
    else if (t.dataset.act === 'copy') {
      navigator.clipboard?.writeText(it.body).then(() => { t.textContent = $t('已复制'); }, () => {});
    }
  });
}

$('navLang').onclick = () => {
  const i = LOCALES.findIndex((l) => l.id === curLocale());
  void switchLang(LOCALES[(i + 1) % LOCALES.length].id);
};

void (async () => {
  await initLocale();
  paintLangButtons();
  watchDom();
  repaintAll();
})();
