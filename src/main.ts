import type { BattleState, Side, Minion } from './types';
import { newBattle, sideName } from './engine';
import { startBattle, playCard, attack, endTurn, useHeroPower, canPlayCard } from './battle';
import { aiTakeTurn } from './ai';
import { envById } from './engine';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const KW_ZH: Record<string, string> = {
  Taunt: '嘲讽', Shield: '圣盾', Lifesteal: '吸血', Venomous: '毒', Stun: '眩晕',
  Charge: '冲锋', Battlecry: '战吼', Deathrattle: '亡语', Stealth: '潜行', Reborn: '复生',
};

let st: BattleState;
let selectedHand = -1;      // 选中待出的手牌索引
let pendingAttack = -1;     // 选中待攻击的己方随从索引

function fresh() {
  st = newBattle({ seed: (Date.now() ^ (Math.random() * 1e9)) >>> 0 });
  startBattle(st);
  selectedHand = -1; pendingAttack = -1;
  render();
}

function render() {
  renderZones();
  renderHand();
  renderBar();
  renderLog();
  checkOver();
}

function renderZones() {
  // 敌方
  const eHero = $('enemyHero');
  eHero.querySelector('.hp')!.textContent = String(st.enemy.health);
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
  if (!st.enemy.board.length) $('enemySlots').appendChild(emptyHint('对手场面'));

  const pHero = $('playerHero');
  pHero.querySelector('.hp')!.textContent = String(st.player.health);
  $('playerSlots').innerHTML = '';
  st.player.board.forEach((m, i) => {
    const el = minionEl(m, false);
    if (isPlayerTurn() && m.canAttack && !m.hasAttackedThisTurn && !m.keywords.includes('Stun') && m.attack > 0) {
      el.classList.add('ready');
      el.onclick = () => { pendingAttack = i; selectedHand = -1; render(); };
    }
    $('playerSlots').appendChild(el);
  });
  if (!st.player.board.length) $('playerSlots').appendChild(emptyHint('你的场面'));
}

function emptyHint(label: string) {
  const d = document.createElement('div');
  d.style.cssText = 'color:#3a352c;font-size:12px;padding:38px 12px;';
  d.textContent = `（${label}为空）`;
  return d;
}

function minionEl(m: Minion, enemy: boolean) {
  const el = document.createElement('div');
  el.className = 'minion';
  el.innerHTML = `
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
    if (playable) el.classList.add('playable');
    if (i === selectedHand) el.classList.add('selected');
    const atkHp = c.type === 'Monster' ? `<span class="s"><span class="atk" style="color:var(--gold)">⚔${c.attack}</span><span class="hp" style="color:var(--hp)">♥${c.health}</span></span>` : '';
    el.innerHTML = `<div class="cost">${c.cost}</div><div class="n">${c.name}</div><div class="d">${c.desc ?? ''}</div>${atkHp}`;
    // 点击逻辑统一交给 #hand 容器监听（见文件底部），避免双击确认被 onclick 抢先
    h.appendChild(el);
  });
}

function renderBar() {
  $('mana').textContent = `法力 ${st.player.mana}/${st.player.manaCrystals}`;
  const env = envById(st.environment);
  $('env').textContent = env ? `环境：${env.name}` : '';
  $('turn').textContent = `第 ${st.turn} 回合 · ${isPlayerTurn() ? '你的回合' : '对手回合'}`;
  ($('endBtn') as HTMLButtonElement).disabled = !isPlayerTurn();
  ($('hpBtn') as HTMLButtonElement).disabled = !isPlayerTurn();
  $('hint').textContent = selectedHand >= 0 ? '再次点击该牌确认打出' : pendingAttack >= 0 ? '选择攻击目标' : '';
}

function renderLog() {
  const l = $('log');
  l.innerHTML = st.log.slice(-40).map(x => `<div class="${x.side}">${x.text}</div>`).join('');
  l.scrollTop = l.scrollHeight;
}

function checkOver() {
  const over = $('over');
  if (st.phase === 'playing') { over.style.display = 'none'; return; }
  over.style.display = 'grid';
  const map = { won: ['胜利！', '对手英雄倒下了。'], lost: ['战败', '你的英雄倒下了。'], draw: ['平局', '双方同时倒下。'] } as const;
  const [t, d] = map[st.phase as 'won'] ?? ['结束', ''];
  $('overT').textContent = t; $('overD').textContent = d;
}

function isPlayerTurn() { return st.activeSide === 'player' && st.phase === 'playing'; }

// 再次点击已选中的手牌 = 确认打出（自动选合法目标：随从直接铺场，法术打脸/增益己方）
function confirmSelectedCard() {
  if (selectedHand < 0) return false;
  const c = st.player.hand[selectedHand];
  const idx = selectedHand;
  selectedHand = -1;
  const ok = playCard(st, 'player', idx);
  render();
  if (ok && st.phase === 'playing' && !isPlayerTurn()) setTimeout(aiTurn, 450);
  return ok;
}

function aiTurn() {
  if (st.phase !== 'playing') { render(); return; }
  aiTakeTurn(st, 'enemy');
  render();
}

// ---- 事件绑定 ----
$('endBtn').onclick = () => {
  if (!isPlayerTurn()) return;
  selectedHand = -1; pendingAttack = -1;
  endTurn(st);
  render();
  if (st.phase === 'playing' && !isPlayerTurn()) setTimeout(aiTurn, 450);
};
$('hpBtn').onclick = () => { if (useHeroPower(st, 'player')) render(); };
$('againBtn').onclick = fresh;

// 点击手牌：选中；再次点击已选中的确认打出
$('hand').addEventListener('click', (e) => {
  const card = (e.target as HTMLElement).closest('.card') as HTMLElement | null;
  if (!card) return;
  const idx = [...$('hand').children].indexOf(card);
  if (idx < 0) return;
  if (idx === selectedHand) { confirmSelectedCard(); }
  else { selectedHand = idx; pendingAttack = -1; render(); }
});

fresh();
