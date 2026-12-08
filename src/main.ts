/**
 * main.ts —— UI 路由层：大厅 → 对战 → 结算；收藏/构筑/开包/兑换弹层。
 *
 * 关键设定：对手也是一个「玩家」，只是由程序代打——
 * 他有自己的名字、主题牌组（meta.OPPONENTS 预设），输赢计入他的世界。
 */
import type { BattleState, Side, Minion, CardDef, Rarity } from './types';
import { newBattle, sideName, CARD_BY_ID } from './engine';
import { startBattle, playCard, attack, endTurn, useHeroPower, canPlayCard } from './battle';
import { aiStep } from './ai';
import { envById } from './engine';
import {
  snapshot, diffAndPlayFx, cacheMinionPositions, resetFxCache, venueIntro,
  unlockAudio, getFxSettings, setFxSettings, SFX,
} from './fx';
import { cardArtSVG, minionArtSVG } from './art';
import {
  type SaveData, loadSave, saveSave, grantNewbieGift,
  openPack, canOpenPack, craft, disenchant, checkDeck, resolveDeckCards,
  redeemCinemaCode, recordMatch, CINEMA_GRANTS,
  OPPONENTS, deckFromIds, pickVenue, venueCards,
  COLLECTIBLE, PACK_COST, DECK_SIZE, FIELD_SIZE, MAX_COPIES, CRAFT_COST, DISCARD_GAIN,
} from './meta';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const KW_ZH: Record<string, string> = {
  Taunt: '嘲讽', Shield: '圣盾', Lifesteal: '吸血', Venomous: '毒', Stun: '眩晕',
  Charge: '冲锋', Battlecry: '战吼', Deathrattle: '亡语', Stealth: '潜行', Reborn: '复生',
};
const RARITY_ZH: Record<Rarity, string> = { Common: '普通', Uncommon: '精良', Rare: '稀有', Epic: '史诗', Legendary: '传说' };

let save: SaveData = loadSave();
let st: BattleState;
let pendingAttack = -1;
let currentOpp = OPPONENTS[0];
let prevSnap: ReturnType<typeof snapshot> | null = null;
let aiTimer = 0;
let aiGuard = 0;

// ────────────────────────── 视图路由 ──────────────────────────
function show(view: 'home' | 'battle') {
  $('view-home').style.display = view === 'home' ? '' : 'none';
  $('view-battle').style.display = view === 'battle' ? '' : 'none';
  if (view === 'home') renderHome();
}

function renderHome() {
  const owned = Object.keys(save.collection).length;
  $('homeStats').innerHTML = `
    <div class="stat"><div class="v">${save.wins}胜 ${save.losses}负</div><div class="k">战绩</div></div>
    <div class="stat"><div class="v" style="color:var(--gold)">🪙 ${save.gold}</div><div class="k">金币（100 = 1 包）</div></div>
    <div class="stat"><div class="v" style="color:var(--r-Epic)">💎 ${save.dust}</div><div class="k">粉尘（合成用）</div></div>
    <div class="stat"><div class="v">${owned}/${COLLECTIBLE.length}</div><div class="k">已收藏卡种</div></div>`;
  renderOppPicker();
  renderFxToggles();
}

// ── 对手三选一 ──
function renderOppPicker() {
  const host = $('oppPicker');
  if (!host) return;
  host.innerHTML = '';
  const recIdx = (save.wins + save.losses) % OPPONENTS.length;
  OPPONENTS.forEach((o, i) => {
    const el = document.createElement('div');
    el.className = 'opp-card' + (o === currentOpp ? ' sel' : '');
    el.innerHTML = `
      ${i === recIdx ? '<div class="rec">推荐</div>' : ''}
      <div class="on">${o.name}</div>
      <div class="od">${o.desc}</div>
      <div class="om">${o.deck.length} 张牌组</div>`;
    el.onclick = () => { currentOpp = o; renderOppPicker(); SFX.draw(); };
    host.appendChild(el);
  });
  $('oppName').textContent = `对手：${currentOpp.name}`;
  $('oppDesc').textContent = `${currentOpp.desc}。他也是玩家——有自己攒的牌组，只是由程序代打。`;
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
    b.textContent = `${label} ${s[key] ? '开' : '关'}`;
    b.onclick = () => {
      const cur = getFxSettings();
      setFxSettings({ ...cur, [key]: !cur[key] });
      if (key === 'sound' && !cur[key]) { unlockAudio(); SFX.turn(); }
      renderFxToggles();
    };
    host.appendChild(b);
  };
  mk('🔊 音效', 'sound');
  mk('✨ 特效', 'motion');
}

// ────────────────────────── 对战流程 ──────────────────────────
let currentVenue: ReturnType<typeof pickVenue> | null = null;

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
  startBattle(st);
  pendingAttack = -1;
  resetFxCache();
  prevSnap = null;
  save = saveSave(save);
  show('battle');
  render();
  prevSnap = snapshot(st); // 首帧不 diff（避免开局手牌被当成"出牌"）
  setTimeout(() => venueIntro(currentVenue!.name, currentVenue!.desc), 350);
}

function endMatch(won: boolean | null) {
  // 逃跑(won=null)不计场
  if (won !== null) {
    const before = save.gold;
    save = recordMatch(save, won);
    $('overR').textContent = won
      ? `获得 🪙${save.gold - before} 金币`
      : '输了不扣钱，攒金币靠赢';
  } else $('overR').textContent = '逃跑不计胜负、不发奖励';
  save = saveSave(save);
}

function render() {
  cacheMinionPositions(); // 先缓存旧 DOM 位置（死亡碎裂要用）
  renderZones();
  renderHand();
  renderBar();
  renderLog();
  checkOver();
  if (prevSnap) diffAndPlayFx(prevSnap, st);
  prevSnap = snapshot(st);
}

function renderZones() {
  const eHero = $('enemyHero');
  eHero.querySelector('.name')!.textContent = currentOpp.name;
  eHero.querySelector('.hp')!.textContent = String(st.enemy.health);
  eHero.querySelector('.deck')!.textContent = `牌库 ${st.enemy.deck.length}`;
  eHero.classList.toggle('targetable', pendingAttack >= 0 && isPlayerTurn());
  eHero.onclick = () => { if (pendingAttack >= 0) { attack(st, 'player', pendingAttack, 'hero'); pendingAttack = -1; render(); } };

  $('enemySlots').innerHTML = '';
  st.enemy.board.forEach((m, i) => {
    const el = minionEl(m, true);
    if (pendingAttack >= 0 && isPlayerTurn()) {
      el.classList.add('targetable');
      el.onclick = () => { attack(st, 'player', pendingAttack, i); pendingAttack = -1; render(); };
    }
    $('enemySlots').appendChild(el);
  });
  if (!st.enemy.board.length) $('enemySlots').appendChild(emptyHint(`${currentOpp.name}的场面`));

  const pHero = $('playerHero');
  pHero.querySelector('.hp')!.textContent = String(st.player.health);
  pHero.querySelector('.deck')!.textContent = `牌库 ${st.player.deck.length}`;
  $('playerSlots').innerHTML = '';
  st.player.board.forEach((m, i) => {
    const el = minionEl(m, false);
    if (isPlayerTurn() && m.canAttack && !m.hasAttackedThisTurn && !m.stunned && m.attack > 0) {
      el.classList.add('ready');
      el.onclick = () => { pendingAttack = i; render(); };
    }
    $('playerSlots').appendChild(el);
  });
  if (!st.player.board.length) $('playerSlots').appendChild(emptyHint('你的场面'));
}

function emptyHint(label: string) {
  const d = document.createElement('div');
  d.style.cssText = 'color:var(--dim);font-size:12px;padding:38px 12px;letter-spacing:1px;';
  d.textContent = `（${label}为空）`;
  return d;
}

function minionEl(m: Minion, enemy: boolean) {
  const el = document.createElement('div');
  el.className = 'minion';
  el.dataset.uid = String(m.uid);
  const card = CARD_BY_ID.get(m.cardId);
  el.innerHTML = `
    <div class="mart">${card ? minionArtSVG(m.cardId, card.rarity, m.keywords) : ''}</div>
    <div class="n">${m.name}</div>
    ${m.poisonStacks ? `<div class="poison">毒×${m.poisonStacks}</div>` : ''}
    <div class="kw">${m.keywords.map(k => KW_ZH[k] ?? k).join(' ')}</div>
    <div style="display:flex;justify-content:space-between"><span class="atk">⚔${m.attack}</span><span class="hp">♥${m.health}</span></div>`;
  if (m.health <= 0) el.classList.add('dead');
  return el;
}

function renderHand() {
  const h = $('hand');
  h.innerHTML = '';
  st.player.hand.forEach((c, i) => {
    const el = document.createElement('div');
    el.className = 'card';
    const playable = isPlayerTurn() && canPlayCard(st, 'player', i);
    el.classList.add(playable ? 'playable' : 'unplayable');
    const atkHp = c.type === 'Monster' ? `<span class="s"><span class="atk" style="color:var(--gold)">⚔${c.attack}</span><span class="hp" style="color:var(--hp)">♥${c.health}</span></span>` : '';
    el.innerHTML = `<div class="cost">${c.cost}</div><div class="art">${cardArtSVG(c)}</div><div class="n">${c.name}</div><div class="d">${c.desc ?? ''}</div>${atkHp}`;
    el.style.borderColor = `var(--r-${c.rarity})`;
    h.appendChild(el);
  });
  // 窄屏手牌扇形叠压：总宽超出容器时逐张负 margin，hover 抬升仍可见全貌
  const n = st.player.hand.length;
  if (n > 1) {
    const cw = (h.firstElementChild as HTMLElement)?.offsetWidth ?? 150;
    const gap = parseFloat(getComputedStyle(h).columnGap) || 8;
    const avail = h.clientWidth - 20;
    const total = n * cw + (n - 1) * gap;
    const fan = total > avail ? -Math.ceil((total - avail) / (n - 1)) : 0;
    h.style.setProperty('--fan', `${fan}px`);
  }
}

function renderBar() {
  $('mana').textContent = `法力 ${st.player.mana}/${st.player.manaCrystals}`;
  const env = envById(st.environment);
  $('env').textContent = env ? `场地：${env.name}` : '';
  $('turn').textContent = `第 ${st.turn} 回合 · ${isPlayerTurn() ? '你的回合' : `${currentOpp.name}行动中`}`;
  ($('endBtn') as HTMLButtonElement).disabled = !isPlayerTurn();
  ($('hpBtn') as HTMLButtonElement).disabled = !isPlayerTurn();
  $('hint').textContent = pendingAttack >= 0 ? '选择攻击目标（点击敌方随从或英雄）' : '';
}

function renderLog() {
  const l = $('log');
  l.innerHTML = st.log.slice(-40).map(x => `<div class="${x.side}">${x.text}</div>`).join('');
  l.scrollTop = l.scrollHeight;
}

let matchSettled = false;
function checkOver() {
  const over = $('over');
  if (st.phase === 'playing') { over.style.display = 'none'; matchSettled = false; return; }
  over.style.display = 'grid';
  const map = { won: ['胜利！', '对手的牌打光了。'], lost: ['战败', '你的英雄倒下了。'], draw: ['平局', '双方同时倒下。'] } as const;
  const key = st.phase as 'won';
  const [t, d] = map[key] ?? ['结束', ''];
  $('overT').textContent = t; $('overD').textContent = d;
  if (!matchSettled) { matchSettled = true; endMatch(st.phase === 'won'); }
}

function isPlayerTurn() { return st.activeSide === 'player' && st.phase === 'playing'; }

function playFailReason(idx: number): string {
  const p = st.player;
  const c = p.hand[idx];
  if (!c) return '';
  if (!isPlayerTurn()) return '现在不是你的回合';
  if (c.cost > p.mana) return `「${c.name}」需要 ${c.cost} 费，你只有 ${p.mana} 费`;
  if ((c.type === 'Monster' || c.type === 'Trap') && p.board.length + p.traps.length >= 5) return '场面已满（5 格）';
  return '无法打出';
}

let toastTimer = 0;
function toast(msg: string) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t.classList.remove('show'), 1800);
}
// 面板里也要能弹提示（toast 定位在视口底部，全局可用）
function toastPanel(msg: string) {
  const t = $('toast');
  t.style.bottom = '40px';
  toast(msg);
  setTimeout(() => (t.style.bottom = '150px'), 100);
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

// ────────────────────────── 弹层框架 ──────────────────────────
function openPanel(title: string, meta: string, body: () => void) {
  $('panelTitle').textContent = title;
  $('panelMeta').textContent = meta;
  $('panel').classList.add('open');
  const rerender = () => { body(); $('panelMeta').textContent = panelMetaFor(); };
  (window as any).__panelRerender = rerender;
  rerender();
}
function panelMetaFor() { return `🪙${save.gold} · 💎${save.dust}`; }
function closePanel() { $('panel').classList.remove('open'); }
$('panelClose').onclick = closePanel;

function rarityDot(r: Rarity) { return `<span class="rarity-dot" style="background:var(--r-${r})"></span>`; }

// ── 收藏 ──
function openCollection() {
  openPanel('我的收藏', '', () => {
    const owned = COLLECTIBLE.filter(c => (save.collection[c.id] ?? 0) > 0);
    const body = $('panelBody');
    body.innerHTML = `<div class="deck-side" style="margin-bottom:12px;color:var(--dim);font-size:13px">
        已收集 ${owned.length}/${COLLECTIBLE.length} 种。点卡可${'' /* 说明 */}
        合成（💎→收藏）或分解（收藏→💎），同名上限 ${MAX_COPIES} 份。
      </div><div class="grid-cards" id="collGrid"></div>`;
    const g = $('collGrid');
    // 已拥有排前面
    const sorted = [...COLLECTIBLE].sort((a, b) => (save.collection[b.id] ?? 0) - (save.collection[a.id] ?? 0));
    for (const c of sorted) {
      const own = save.collection[c.id] ?? 0;
      const el = document.createElement('div');
      el.className = 'gcard' + (own > 0 ? '' : ' locked');
      el.style.borderColor = own > 0 ? `var(--r-${c.rarity})` : '';
      el.innerHTML = `
        <div class="cost">${c.cost}</div><div class="own">${own ? '×' + own : ''}</div>
        <div class="art">${cardArtSVG(c)}</div>
        <div class="n">${c.name}</div>
        <div style="color:var(--dim);font-size:10px">${(c.desc ?? '').slice(0, 30)}</div>
        ${c.type === 'Monster' ? `<div class="atk-hp">⚔${c.attack} ♥${c.health}</div>` : ''}
        <div class="r" style="color:var(--r-${c.rarity})">${rarityDot(c.rarity)}${RARITY_ZH[c.rarity]}</div>`;
      el.onclick = () => {
        const act = own > 0 ? (own >= MAX_COPIES ? 'dispel' : 'both') : 'craft';
        if (own > 0) {
          // 已有：选择合成/分解
          if (confirm(`「${c.name}」已有 ${own} 份\n\n确定=花 💎${CRAFT_COST[c.rarity]} 合成第 ${own + 1} 份\n取消=分解回收 💎${DISCARD_GAIN[c.rarity]}`)) {
            doCraft(c.id);
          } else doDispel(c.id);
        } else doCraft(c.id);
      };
      g.appendChild(el);
    }
  });
}
function doCraft(id: string) {
  const r = craft(save, id);
  toast(r.ok ? `合成「${CARD_BY_ID.get(id)!.name}」+1` : r.msg);
  if (r.ok) { save = saveSave(r.save); (window as any).__panelRerender?.(); }
}
function doDispel(id: string) {
  const r = disenchant(save, id);
  toast(r.ok ? `分解「${CARD_BY_ID.get(id)!.name}」+💎${DISCARD_GAIN[CARD_BY_ID.get(id)!.rarity]}` : r.msg);
  if (r.ok) { save = saveSave(r.save); (window as any).__panelRerender?.(); }
}

// ── 构筑 ──
function openDeckBuilder() {
  openPanel('构筑牌组', `${save.deck.length}/${DECK_SIZE} 张`, () => {
    const body = $('panelBody');
    const deckCards = save.deck.map(id => CARD_BY_ID.get(id)!);
    // 法力曲线
    const buckets = new Array(7).fill(0); // 0..6+
    for (const c of deckCards) buckets[Math.min(6, c.cost)]++;
    const maxB = Math.max(1, ...buckets);
    const check = checkDeck(save.deck, save.collection);
    body.innerHTML = `
      <div class="curve-wrap"><div class="curve">${buckets.map((n, i) =>
        `<div class="b" style="height:${(n / maxB) * 100}%"><span>${i === 6 ? '6+' : i}</span></div>`).join('')}</div>
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span style="color:var(--dim);font-size:13px">法力曲线 · ${check.ok ? '✅ 构筑合法' : '❌ ' + check.errors.join('；')}</span>
        <span><button id="deckAuto">自动按收藏补满</button> <button id="deckClear">清空</button></span>
      </div></div>
      <div class="grid-cards" id="deckGrid" style="margin-top:14px"></div>`;
    $('deckClear').onclick = () => { save = saveSave({ ...save, deck: [] }); (window as any).__panelRerender(); };
    $('deckAuto').onclick = () => {
      const d = [...save.deck];
      const count = (id: string) => d.filter(x => x === id).length;
      for (const c of COLLECTIBLE) {
        const own = save.collection[c.id] ?? 0;
        while (d.length < DECK_SIZE && count(c.id) < Math.min(own, MAX_COPIES)) d.push(c.id);
      }
      save = saveSave({ ...save, deck: d });
      toast(d.length === DECK_SIZE ? `已按收藏补满 ${DECK_SIZE} 张` : `收藏不够，只凑到 ${d.length} 张`);
      (window as any).__panelRerender();
    };
    const g = $('deckGrid');
    for (const c of COLLECTIBLE) {
      const own = save.collection[c.id] ?? 0;
      if (!own) continue; // 构筑器只显示已拥有
      const inDeck = save.deck.filter(x => x === c.id).length;
      const el = document.createElement('div');
      el.className = 'gcard' + (inDeck ? ' in-deck' : '');
      el.style.borderColor = inDeck ? 'var(--r-Uncommon)' : `var(--r-${c.rarity})`;
      el.innerHTML = `
        <div class="cost">${c.cost}</div>
        <div class="own">进${inDeck}/有${own}</div>
        <div class="n">${c.name}</div>
        ${c.type === 'Monster' ? `<div class="atk-hp">⚔${c.attack} ♥${c.health}</div>` : ''}
        <div class="r" style="color:var(--r-${c.rarity})">${RARITY_ZH[c.rarity]}</div>`;
      el.onclick = () => {
        if (inDeck >= MAX_COPIES) { toast('同名最多 2 份'); return; }
        if (inDeck >= own) { toast(`收藏里只有 ${own} 份`); return; }
        if (save.deck.length >= DECK_SIZE) { toast(`牌库已满 ${DECK_SIZE} 张，先点掉的卡移出一张`); return; }
        save = saveSave({ ...save, deck: [...save.deck, c.id] });
        (window as any).__panelRerender();
      };
      g.appendChild(el);
    }
  });
}

// ── 开包 ──
function openPacks() {
  openPanel('开包', `🪙${save.gold}（一包 ${PACK_COST}）`, () => {
    const body = $('panelBody');
    body.innerHTML = `
      <div style="text-align:center;color:var(--dim);font-size:13px;margin-bottom:6px">
        每包 5 张随机卡，首张必出<b style="color:var(--r-Rare)">稀有</b>及以上；
        重复卡自动分解成粉尘（💎），粉尘可在收藏里合成指定卡。
      </div>
      <div style="text-align:center"><button id="buyPack" ${canOpenPack(save) ? '' : 'disabled'}>购买并开一包（🪙${PACK_COST}）</button></div>
      <div class="pack-cards" id="packOut"></div>`;
    $('buyPack').onclick = () => {
      if (!canOpenPack(save)) return;
      const r = openPack(save);
      save = saveSave(r.save);
      $('packOut').innerHTML = r.cards.map((c, i) => `
        <div class="pack-card" style="border-color:var(--r-${c.rarity});animation-delay:${i * 0.12}s">
          <div class="art">${cardArtSVG(CARD_BY_ID.get(c.id)!)}</div>
          <div class="n">${c.name}</div>
          <div class="tag" style="color:var(--r-${c.rarity})">${RARITY_ZH[c.rarity]}</div>
          <div class="tag ${c.duplicate ? 'dup' : 'new'}">${c.duplicate ? `重复 → 💎+${c.dustRefund}` : '新卡！'}</div>
        </div>`).join('');
      SFX.pack();
      if (r.cards.some(c => c.rarity === 'Legendary')) setTimeout(() => SFX.legendary(), 400);
      // 只刷新货币显示，不重建面板（否则开包揭示会被清空）
      $('panelMeta').textContent = panelMetaFor();
      ($('buyPack') as HTMLButtonElement).disabled = !canOpenPack(save);
    };
  });
}

// ── 电影院兑换 ──
function openCinema() {
  openPanel('平行宇宙电影院 · 赠礼兑换', '', () => {
    const body = $('panelBody');
    body.innerHTML = `
      <div style="color:var(--dim);font-size:13px;line-height:1.8;margin-bottom:16px">
        在<span style="color:var(--gold)">平行宇宙电影院</span>看完电影，凭片尾赠礼码来这里领卡。<br>
        每个码只能领一次。已领：<span style="color:var(--gold)">${save.cinemaRedeemed.join('、') || '无'}</span><br>
        <span style="font-size:12px;opacity:.7">示例码（可先试）：${Object.keys(CINEMA_GRANTS).join('、')}</span>
      </div>
      <div style="display:flex;gap:10px"><input class="code" id="codeInput" placeholder="输入赠礼码" />
      <button id="redeemBtn">兑换</button></div>
      <div class="pack-cards" id="redeemOut"></div>`;
    const doRedeem = () => {
      const r = redeemCinemaCode(save, ($('codeInput') as HTMLInputElement).value);
      if (!r.ok) { toastPanel(r.msg); return; }
      save = saveSave(r.save);
      $('redeemOut').innerHTML = r.cards.map(c => `
        <div class="pack-card" style="border-color:var(--r-${c.rarity})">
          <div class="n">${c.name}</div>
          <div class="tag" style="color:var(--r-${c.rarity})">${RARITY_ZH[c.rarity]}</div>
          <div class="tag new">已入收藏</div>
        </div>`).join('');
      ($('codeInput') as HTMLInputElement).value = '';
      $('panelMeta').textContent = panelMetaFor();
      SFX.pack();
    };
    $('redeemBtn').onclick = doRedeem;
    $('codeInput').onkeydown = (e) => { if (e.key === 'Enter') doRedeem(); };
  });
}

// ── 新手礼盒弹层（首次进入）──
function showWelcome() {
  const cards = save.welcomeCards.map(id => CARD_BY_ID.get(id)!);
  $('panelTitle').textContent = '欢迎！这是你的新手礼盒';
  $('panelMeta').textContent = panelMetaFor();
  $('panel').classList.add('open');
  $('panelBody').innerHTML = `
    <div style="color:var(--dim);font-size:14px;line-height:1.9;margin-bottom:18px">
      一套 <b style="color:var(--gold)">${DECK_SIZE} 张</b>新手牌组已组好，直接开打就行。<br>
      每场固定 100 张进场：你的 ${DECK_SIZE} 张卡组 ＋ 场地借给双方的 ${FIELD_SIZE} 张场地卡（双方相同、不占卡组名额）。<br>
      另外随机抽了 <b style="color:var(--gold)">${cards.length} 张散卡</b>给你——对战赢金币、开包、找电影院领赠礼码，慢慢攒出自己的卡池。<br>
      你的对手也是玩家（由程序代打），各有各的主题牌组，打赢一个换一个。
    </div>
    <div class="grid-cards">${cards.map(c => `
      <div class="gcard" style="border-color:var(--r-${c.rarity})">
        <div class="cost">${c.cost}</div><div class="n">${c.name}</div>
        <div class="r" style="color:var(--r-${c.rarity})">${RARITY_ZH[c.rarity]}</div>
      </div>`).join('')}</div>`;
}

// ────────────────────────── 事件绑定 ──────────────────────────
$('battleBtn').onclick = startMatch;
$('deckBtn').onclick = openDeckBuilder;
$('collBtn').onclick = openCollection;
$('packBtn').onclick = openPacks;
$('cinemaBtn').onclick = openCinema;

$('endBtn').onclick = () => {
  if (!isPlayerTurn()) return;
  pendingAttack = -1;
  endTurn(st);
  render();
  if (st.phase === 'playing' && !isPlayerTurn()) setTimeout(aiTurn, 450);
};
$('hpBtn').onclick = () => {
  if (useHeroPower(st, 'player')) { render(); return; }
  if (!isPlayerTurn()) toast('现在不是你的回合');
  else if (st.player.heroPowerUsedThisTurn) toast('英雄技能本回合已用过');
  else if (st.player.mana < 2) toast('英雄技能需要 2 费');
};
$('fleeBtn').onclick = () => { clearTimeout(aiTimer); endMatch(null); show('home'); };
$('againBtn').onclick = () => { $('over').style.display = 'none'; startMatch(); };
$('homeBtn').onclick = () => { $('over').style.display = 'none'; show('home'); };
// 首次任意点击解锁音频（浏览器自动播放策略）
document.addEventListener('pointerdown', unlockAudio, { once: true });

// 点击手牌：可出则单击直接打出；不可出则弹出原因
$('hand').addEventListener('click', (e) => {
  const card = (e.target as HTMLElement).closest('.card') as HTMLElement | null;
  if (!card) return;
  const idx = [...$('hand').children].indexOf(card);
  if (idx < 0) return;
  if (!isPlayerTurn()) { toast('现在不是你的回合'); return; }
  if (!canPlayCard(st, 'player', idx)) { toast(playFailReason(idx)); return; }
  playCard(st, 'player', idx);
  render();
  if (st.phase === 'playing' && !isPlayerTurn()) setTimeout(aiTurn, 450);
});

// ── 启动 ──
save = grantNewbieGift(save); // 首次进入即发礼盒
if (!save.welcomeShown && save.welcomeCards.length) {
  save.welcomeShown = true;
  saveSave(save);
  showWelcome();
}
show('home');
