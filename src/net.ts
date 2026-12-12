/**
 * net.ts —— 联机层：与平行宇宙电影院（pc-center 账号中心）用户打通。
 *
 * 账号 = pc-center users 表，同邮箱密码两边通用；TCG 这边只存 token。
 * 对局 = 房主权威：房主跑引擎并推状态镜像，挑战者发动作、渲染镜像；服务器只转发。
 * 匹配 = 轮询 POST /api/tcg/match；5 秒配不到真人 → 客户端转模拟对手（AI 代打）。
 * 战绩 = tcg_players 表（服务器记账），排行榜 GET /api/tcg/leaderboard。
 */
import type { BattleState, Side } from './types';
import { playCard, attack, endTurn, useHeroPower, fusionSummon } from './battle';
import { $t, $tf } from './i18n';

export const DEFAULT_BASE = 'https://app.osmaigc.com/pc-submit';
/** 本机开发默认直连云端账号库（与线上/电影院同一套账号）；指本机 3310 测试库会在登录页吃「账号或密码错」—— yanara 12-10 踩坑，改指用「设置」 */
const DEV_BASE = ['127.0.0.1', 'localhost'].includes(location.hostname)
  ? 'https://app.osmaigc.com/pc-submit' : '';

export function serverBase(): string {
  return localStorage.getItem('tcg_base') || DEV_BASE || DEFAULT_BASE;
}
export function setServerBase(u: string) {
  const v = u.trim().replace(/\/+$/, '');
  if (v) localStorage.setItem('tcg_base', v); else localStorage.removeItem('tcg_base');
}

// ────────── 账号 ──────────
export interface NetUser { id: number; email: string; name: string; emailVerified?: boolean; isAdmin?: boolean; tokens?: number }

export const loadToken = () => localStorage.getItem('tcg_token') || '';
export const saveToken = (t: string) => t ? localStorage.setItem('tcg_token', t) : localStorage.removeItem('tcg_token');

export interface ScriptFrame { t?: string; d?: string; ok?: boolean; style?: string; title?: string; script?: string; tokens?: number; error?: string; message?: string }
/** 战斗传说：NDJSON 直播流（tip/beat 陪伴帧 + token 逐字帧 + 末帧权威结果；非流式网关退化为单末帧也能吃） */
export async function scriptStream(lines: string[], players: { me: string; opp: string } | null, onFrame: (f: ScriptFrame) => void): Promise<ScriptFrame> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const t = loadToken();
  if (t) headers.Authorization = `Bearer ${t}`;
  let r: Response;
  try {
    r = await fetch(serverBase() + '/api/tcg/script', { method: 'POST', headers, body: JSON.stringify({ lines, stream: 1, me: players?.me, opp: players?.opp }) });
  } catch {
    throw new Error($t('连不上账号中心（检查网络或服务地址）'));
  }
  if (!r.ok) {
    const err = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    throw Object.assign(new Error(err.error || err.msg || `HTTP ${r.status}`), { status: r.status, payload: err });
  }
  const reader = r.body!.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let final: ScriptFrame | null = null;
  const eat = (ln: string) => {
    if (!ln.trim()) return;
    let o: ScriptFrame;
    try { o = JSON.parse(ln); } catch { return; }
    if (o.t) onFrame(o);
    else final = o;
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const k = buf.lastIndexOf('\n');
    if (k < 0) continue;
    const whole = buf.slice(0, k);
    buf = buf.slice(k + 1);
    for (const ln of whole.split('\n')) eat(ln);
  }
  if (buf.trim()) eat(buf);
  if (!final) throw Object.assign(new Error($t('流中断了（未扣费，再试一次）')), { status: 0 });
  return final;
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any; auth?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.auth !== false) {
    const t = loadToken();
    if (t) headers.Authorization = `Bearer ${t}`;
  }
  let r: Response;
  try {
    r = await fetch(serverBase() + path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new Error($t('连不上账号中心（检查网络或服务地址）'));
  }
  if (!r.ok) {
    const err = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
    throw Object.assign(new Error(err.error || err.msg || `HTTP ${r.status}`), { status: r.status, payload: err });
  }
  return await r.json() as T;
}

export async function login(email: string, password: string) {
  const r = await api<{ token: string; user: NetUser }>('/api/auth/login', { method: 'POST', body: { email, password }, auth: false });
  saveToken(r.token);
  return r.user;
}
export async function register(email: string, password: string) {
  const r = await api<{ token: string; user: NetUser }>('/api/auth/register', { method: 'POST', body: { email, password }, auth: false });
  saveToken(r.token);
  return r.user;
}
export async function whoami(): Promise<NetUser | null> {
  if (!loadToken()) return null;
  try { return await api<NetUser>('/api/user'); } catch { return null; }
}
export const logout = () => saveToken('');

export interface ArchItem { id: number; style: string; title: string; body: string; created_at: string }
/** 我的传说：历次生成的战斗传说（服务端 tcg_scripts 档案，含正文） */
export function cinemaGrants(): Promise<{ grants: { filmId: string; grantedAt: string }[] }> {
  return api('/api/tcg/grants');
}

export async function myScripts(): Promise<ArchItem[]> {
  const r = await api<{ items?: ArchItem[] }>('/api/tcg/scripts');
  return r.items || [];
}

// ────────── 存档上云（与电影院 App 共用 /api/save；云端是权威，本地是缓存）──────────
export interface CloudSave { data: any; updated_at: string | null }

export const pullSave = () => api<CloudSave>('/api/save');
/** clientTs = 本机最后同步到的云端时间戳；云端比它新时服务器回 409 + 云端那份（多端/管理员改档） */
export const pushSave = (data: any, clientTs = '') =>
  api<{ ok: boolean; updated_at: string }>('/api/save', { method: 'PUT', body: { data, client_ts: clientTs } });

// ────────── 管理后台（管理员查看/改写其他玩家数据）──────────
export interface AdminRow {
  id: number; email: string; name: string; is_admin: number; banned: number; verified: number;
  created_at: string; last_login: string;
  wins: number; losses: number; streak: number; best_streak: number; player_name: string;
  save_at: string | null; gold: number; dust: number; cards: number; deck: number; has_save: boolean;
}
export interface AdminDetail { ok: boolean; user: AdminRow; stats: any; save: any; updated_at: string | null }

export const adminUsers = (q = '') =>
  api<{ ok: boolean; users: AdminRow[] }>(`/api/tcg/admin/users?q=${encodeURIComponent(q)}`);
export const adminUserDetail = (id: number) => api<AdminDetail>(`/api/tcg/admin/users/${id}`);
export const adminSaveUser = (id: number, data: any) =>
  api<{ ok: boolean; updated_at: string }>(`/api/tcg/admin/users/${id}/save`, { method: 'PUT', body: { data } });
export const adminResetUser = (id: number) =>
  api(`/api/tcg/admin/users/${id}/reset`, { method: 'POST', body: {} });
export const adminBanUser = (id: number, banned: boolean) =>
  api(`/api/tcg/admin/users/${id}/ban`, { method: 'POST', body: { banned } });
export const adminSetPass = (id: number, password: string) =>
  api(`/api/tcg/admin/users/${id}/pass`, { method: 'POST', body: { password } });

// ────────── 战绩 / 排行榜 ──────────
export interface LBRow { name: string; wins: number; losses: number; streak: number; best_streak: number; rank: number }
export interface Leaderboard { top: LBRow[]; me: LBRow | null }

/** 本地/模拟对战结算上报（登录后才调；失败静默，不打断单机流程） */
export const reportResult = (won: boolean, name: string) =>
  api('/api/tcg/result', { method: 'POST', body: { won, name } }).catch(() => null);

export const fetchLeaderboard = () => api<Leaderboard>('/api/tcg/leaderboard');

// ────────── 匹配 ──────────
export interface MatchResult {
  status: 'matched'; room_id: string; seed: number; host_id: number; guest_id: number;
  host_name: string; guest_name: string; you_are: 'host' | 'guest';
}
export interface MatchSession { cancel(): void }

/**
 * 开始匹配：每 700ms 轮一次（服务端契约：首调入队，再调查询是否被配对）。
 * 5 秒配不到真人 → onSim()（本地 AI 代打，按单机流程走）。
 */
export function startMatchmaking(
  name: string, deck: string[],
  onReal: (m: MatchResult) => void,
  onSim: () => void,
  onQueued?: (waitedMs: number) => void,
): MatchSession {
  let stopped = false, waited = 0;
  const tick = async () => {
    if (stopped) return;
    try {
      const m = await api<MatchResult>('/api/tcg/match', { method: 'POST', body: { name, deck } });
      if (stopped || !m) return;
      if (m.status === 'matched') { onReal(m); return; }
    } catch { /* 网络抖一下，下一轮重试 */ }
    waited += 700;
    onQueued?.(waited);
    if (waited >= 5000) { onSim(); return; }
    if (!stopped) timer = window.setTimeout(tick, 700);
  };
  let timer = window.setTimeout(tick, 0);
  return {
    cancel: () => {
      stopped = true;
      clearTimeout(timer);
      api('/api/tcg/match/cancel', { method: 'POST', body: {} }).catch(() => null);
    },
  };
}

// ────────── 真人对局协议（房主权威中继） ──────────
export type WireAction =
  | { t: 'end' }
  | { t: 'play'; idx: number }
  | { t: 'atk'; from: number; to: number | 'hero' }
  | { t: 'fus'; recipeId: string }
  | { t: 'hp' }
  | { t: 'sur' };

export interface RoomTick {
  room_id: string; role: 'host' | 'guest'; phase: string; winner: string;
  host_name: string; guest_name: string; seed: number;
  state: any | null;                    // guest 收房主镜像
  guest_deck?: string[];                // host 收挑战者卡组 id 列表
  actions: { seq: number; actor: 'host' | 'guest'; action: WireAction }[];
  online: { host: boolean; guest: boolean };
}

export const roomGet = (rid: string, since: number) =>
  api<RoomTick>(`/api/tcg/rooms/${rid}?since=${since}`);
export const roomPutState = (rid: string, blob: any) =>
  api(`/api/tcg/rooms/${rid}/state`, { method: 'PUT', body: blob });
export const roomSendAction = (rid: string, action: WireAction) =>
  api(`/api/tcg/rooms/${rid}/action`, { method: 'POST', body: { action } });
export const roomResult = (rid: string, winner: 'host' | 'guest') =>
  api(`/api/tcg/rooms/${rid}/result`, { method: 'POST', body: { winner } });
export const roomLeave = (rid: string) =>
  api(`/api/tcg/rooms/${rid}/leave`, { method: 'POST', body: {} });

/** 房主序列化：剥掉 rng 闭包（JSON 会丢），挑战者只渲染不调引擎，无需还原 */
export function serializeState(st: BattleState): any {
  const { rng, ...rest } = st;
  return rest;
}
/** 挑战者还原：补一个占位 rng 让 BattleState 类型完整（镜像不驱动引擎） */
export const hydrateState = (blob: any): BattleState => ({ ...blob, rng: Math.random });

/** 挑战者视角翻转：镜像以房主为 'player'，翻成以我为 player；胜负、日志称谓同步翻 */
export function swapMirror(s: BattleState): BattleState {
  const flip = (x: string) => (x === 'player' ? 'enemy' : 'player');
  const rw = (t: string) => String(t).replace(/你/g, '\u0000').replace(/对手/g, $t('你')).replace(/\u0000/g, $t('对手'));
  return {
    ...s,
    player: s.enemy,
    enemy: s.player,
    activeSide: flip(s.activeSide) as Side,
    phase: s.phase === 'won' ? 'lost' : s.phase === 'lost' ? 'won' : s.phase,
    log: (s.log || []).map((l: any) => ({ ...l, side: flip(l.side), text: rw(l.text) })),
  };
}

/** 本地动作 → 线上协议 */
export const wireEnd = (): WireAction => ({ t: 'end' });
export const wirePlay = (idx: number): WireAction => ({ t: 'play', idx });
export const wireAttack = (from: number, to: number | 'hero'): WireAction => ({ t: 'atk', from, to });
export const wireHeroPower = (): WireAction => ({ t: 'hp' });
export const wireFusion = (recipeId: string): WireAction => ({ t: 'fus', recipeId });
export const wireSurrender = (): WireAction => ({ t: 'sur' });

/**
 * 把对端动作应用到本地引擎（房主消费挑战者动作：side='enemy'）。
 * 索引在镜像翻转下保持一致（数组同源），可直接透传。
 */
export function applyWire(st: BattleState, side: Side, a: WireAction): boolean {
  switch (a.t) {
    case 'end': endTurn(st); return true;
    case 'play': return playCard(st, side, a.idx);
    case 'atk': return attack(st, side, a.from, a.to);
    case 'fus': return fusionSummon(st, side, a.recipeId);
    case 'hp': return useHeroPower(st, side);
    case 'sur': return false; // 认输由调用方处理
  }
}
