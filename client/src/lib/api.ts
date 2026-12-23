import type {
  AdminOverview,
  AppConfig,
  BlackjackState,
  CaseDefinition,
  CaseId,
  CaseOpenResult,
  DiceRollResult,
  EconomySettings,
  FairRecord,
  FeedItem,
  HiLoState,
  KenoResult,
  KenoRisk,
  MinesState,
  PlinkoDropResult,
  PlinkoRisk,
  PlinkoRows,
  PublicUser,
  SlotSpinResult,
  TowerDifficulty,
  TowerState,
  TournamentView,
  WheelRisk,
  WheelSegments,
  WheelSpinResult,
  ChatMessage,
} from '../types';
import { isSupabaseMode, supabaseApi } from './supabaseBackend';

const TOKEN_KEY = 'stack_session_token';
const ADMIN_TOKEN_KEY = 'stack_admin_token';

let sessionToken: string | null = null;
try {
  sessionToken = localStorage.getItem(TOKEN_KEY);
} catch {
  sessionToken = null;
}

let adminToken: string | null = null;
try {
  adminToken = sessionStorage.getItem(ADMIN_TOKEN_KEY);
} catch {
  adminToken = null;
}

export function getAdminToken(): string | null {
  return adminToken;
}

export function setAdminToken(token: string | null): void {
  adminToken = token;
  try {
    if (token) sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    else sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function getToken(): string | null {
  return sessionToken;
}

export function setToken(token: string | null): void {
  sessionToken = token;
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

export function getTelegramInitData(): string {
  const fromWa = window.Telegram?.WebApp?.initData;
  if (fromWa && fromWa.length > 0) return fromWa;
  try {
    const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
    const hp = new URLSearchParams(hash);
    const fromHash = hp.get('tgWebAppData');
    if (fromHash) return fromHash;
    const sp = new URLSearchParams(window.location.search);
    const fromSearch = sp.get('tgWebAppData');
    if (fromSearch) return fromSearch;
  } catch {
    // ignore
  }
  return '';
}

export function getTelegramUserUnsafe(): {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
} | null {
  const direct = window.Telegram?.WebApp?.initDataUnsafe?.user;
  if (direct?.id) return direct;
  try {
    const raw = getTelegramInitData();
    if (raw) {
      const p = new URLSearchParams(raw);
      const uStr = p.get('user');
      if (uStr) {
        const parsed = JSON.parse(uStr) as { id?: number; first_name?: string; last_name?: string; username?: string };
        if (parsed?.id) return { id: parsed.id, first_name: parsed.first_name, last_name: parsed.last_name, username: parsed.username };
      }
    }
  } catch {
    // ignore
  }
  return null;
}

async function req<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) ?? {}),
  };
  if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
  if (adminToken) headers['X-Admin-Token'] = adminToken;
  const initData = getTelegramInitData();
  if (initData) headers['X-TG-Init-Data'] = initData;

  const res = await fetch(path, { ...options, headers });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Ошибка запроса (${res.status})`);
  }
  return data;
}

const restApi = {
  getConfig: () => req<AppConfig>('/api/config'),
  authTelegram: (initData: string) =>
    req<{ token: string; user: PublicUser }>('/api/auth/telegram', {
      method: 'POST',
      body: JSON.stringify({ initData }),
    }),
  authDev: (name: string) =>
    req<{ token: string; user: PublicUser }>('/api/auth/dev', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  getMe: () =>
    req<{
      user: PublicUser;
      recentBets: FeedItem[];
      minesState: MinesState;
      blackjackState: BlackjackState;
      towerState: TowerState;
      hiloState: HiLoState;
    }>('/api/me'),
  claimBonus: () => req<{ ok: true; amount: number; balance: number; user: PublicUser }>('/api/bonus', { method: 'POST' }),
  brokeReload: () => req<{ ok: true; amount: number; balance: number; user: PublicUser }>('/api/reload', { method: 'POST' }),
  transfer: (toUserId: string, amount: number, note?: string) =>
    req<{ ok: true; user: PublicUser }>('/api/transfer', {
      method: 'POST',
      body: JSON.stringify({ toUserId, amount, note }),
    }),
  getUsers: () => req<{ users: PublicUser[] }>('/api/users'),
  getLeaderboard: (sort: 'balance' | 'profit' | 'biggestWin' | 'wagered') =>
    req<{ users: PublicUser[] }>(`/api/leaderboard?sort=${sort}`),
  getFeed: () => req<{ items: FeedItem[] }>('/api/feed'),
  getChat: () => req<{ messages: ChatMessage[] }>('/api/chat'),
  getFair: () => req<{ records: FairRecord[] }>('/api/fair'),

  minesState: () => req<MinesState>('/api/mines/state'),
  minesStart: (bet: number, minesCount: number) =>
    req<{ state: MinesState; user: PublicUser }>('/api/mines/start', { method: 'POST', body: JSON.stringify({ bet, minesCount }) }),
  minesReveal: (tileIndex: number) =>
    req<{ state: MinesState; hitMine: boolean; user?: PublicUser }>('/api/mines/reveal', { method: 'POST', body: JSON.stringify({ tileIndex }) }),
  minesCashout: () => req<{ state: MinesState; user: PublicUser }>('/api/mines/cashout', { method: 'POST' }),

  plinkoDrop: (bet: number, rows: PlinkoRows, risk: PlinkoRisk) =>
    req<{ result: PlinkoDropResult; user: PublicUser }>('/api/plinko/drop', { method: 'POST', body: JSON.stringify({ bet, rows, risk }) }),

  bjState: () => req<BlackjackState>('/api/blackjack/state'),
  bjDeal: (bet: number) => req<{ state: BlackjackState; user: PublicUser }>('/api/blackjack/deal', { method: 'POST', body: JSON.stringify({ bet }) }),
  bjHit: () => req<{ state: BlackjackState; user?: PublicUser }>('/api/blackjack/hit', { method: 'POST' }),
  bjStand: () => req<{ state: BlackjackState; user: PublicUser }>('/api/blackjack/stand', { method: 'POST' }),
  bjDouble: () => req<{ state: BlackjackState; user: PublicUser }>('/api/blackjack/double', { method: 'POST' }),

  slotsSpin: (bet: number) => req<{ result: SlotSpinResult; user: PublicUser }>('/api/slots/spin', { method: 'POST', body: JSON.stringify({ bet }) }),
  diceRoll: (bet: number, target: number, direction: 'over' | 'under') =>
    req<{ result: DiceRollResult; user: PublicUser }>('/api/dice/roll', { method: 'POST', body: JSON.stringify({ bet, target, direction }) }),

  towerState: () => req<TowerState>('/api/tower/state'),
  towerStart: (bet: number, difficulty: TowerDifficulty) =>
    req<{ state: TowerState; user: PublicUser }>('/api/tower/start', { method: 'POST', body: JSON.stringify({ bet, difficulty }) }),
  towerPick: (col: number) => req<{ state: TowerState; hitTrap: boolean; user?: PublicUser }>('/api/tower/pick', { method: 'POST', body: JSON.stringify({ col }) }),
  towerCashout: () => req<{ state: TowerState; user: PublicUser }>('/api/tower/cashout', { method: 'POST' }),

  wheelSpin: (bet: number, segments: WheelSegments, risk: WheelRisk) =>
    req<{ result: WheelSpinResult; user: PublicUser }>('/api/wheel/spin', { method: 'POST', body: JSON.stringify({ bet, segments, risk }) }),

  hiloState: () => req<HiLoState>('/api/hilo/state'),
  hiloStart: (bet: number) => req<{ state: HiLoState; user: PublicUser }>('/api/hilo/start', { method: 'POST', body: JSON.stringify({ bet }) }),
  hiloGuess: (choice: 'higher' | 'lower') => req<{ state: HiLoState; won: boolean; user?: PublicUser }>('/api/hilo/guess', { method: 'POST', body: JSON.stringify({ choice }) }),
  hiloSkip: () => req<{ state: HiLoState }>('/api/hilo/skip', { method: 'POST' }),
  hiloCashout: () => req<{ state: HiLoState; user: PublicUser }>('/api/hilo/cashout', { method: 'POST' }),

  casesList: () => req<{ cases: CaseDefinition[] }>('/api/cases/list'),
  caseOpen: (caseId: CaseId) => req<{ result: CaseOpenResult; user: PublicUser }>('/api/cases/open', { method: 'POST', body: JSON.stringify({ caseId }) }),
  kenoPlay: (bet: number, picks: number[], risk: KenoRisk) =>
    req<{ result: KenoResult; user: PublicUser }>('/api/keno/play', { method: 'POST', body: JSON.stringify({ bet, picks, risk }) }),

  getTournaments: () => req<{ tournaments: TournamentView[] }>('/api/tournaments'),
  createTournament: (data: { title?: string; durationMin: number; startBank: number; buyIn?: number }) =>
    req<{ tournament: TournamentView }>('/api/tournaments/create', { method: 'POST', body: JSON.stringify(data) }),
  joinTournament: (id: string) => req<{ ok: true }>(`/api/tournaments/${id}/join`, { method: 'POST' }),
  leaveTournament: (id: string) => req<{ ok: true }>(`/api/tournaments/${id}/leave`, { method: 'POST' }),
  startTournament: (id: string) => req<{ ok: true }>(`/api/tournaments/${id}/start`, { method: 'POST' }),
  cancelTournament: (id: string) => req<{ ok: true }>(`/api/tournaments/${id}/cancel`, { method: 'POST' }),
  switchTournamentWallet: (tournamentId: string | null) =>
    req<{ user: PublicUser }>('/api/tournaments/wallet', { method: 'POST', body: JSON.stringify({ tournamentId }) }),

  adminLogin: (pin: string) => req<{ token: string }>('/api/admin/login', { method: 'POST', body: JSON.stringify({ pin }) }),
  adminOverview: () => req<AdminOverview>('/api/admin/overview'),
  adminBalance: (userId: string, mode: 'add' | 'sub' | 'set', amount: number, note?: string) =>
    req<{ user: PublicUser }>(`/api/admin/users/${userId}/balance`, { method: 'POST', body: JSON.stringify({ mode, amount, note }) }),
  adminResetUser: (userId: string) => req<{ user: PublicUser }>(`/api/admin/users/${userId}/reset`, { method: 'POST' }),
  adminSetFlags: (userId: string, flags: { banned?: boolean; muted?: boolean }) =>
    req<{ user: PublicUser }>(`/api/admin/users/${userId}/flags`, { method: 'POST', body: JSON.stringify(flags) }),
  adminRain: (amount: number, scope: 'all' | 'online', note?: string) =>
    req<{ ok: true; count: number }>('/api/admin/rain', { method: 'POST', body: JSON.stringify({ amount, scope, note }) }),
  adminAnnounce: (text: string, sendTelegram: boolean) =>
    req<{ ok: true }>('/api/admin/announce', { method: 'POST', body: JSON.stringify({ text, sendTelegram }) }),
  adminClearChat: () => req<{ ok: true }>('/api/admin/chat/clear', { method: 'POST' }),
  adminSaveEconomy: (patch: Partial<EconomySettings>) =>
    req<{ economy: EconomySettings }>('/api/admin/economy', { method: 'POST', body: JSON.stringify(patch) }),
  adminTournamentAction: (id: string, action: 'start' | 'finish' | 'cancel') =>
    req<{ ok: true }>(`/api/admin/tournaments/${id}/action`, { method: 'POST', body: JSON.stringify({ action }) }),
};

export const api = isSupabaseMode
  ? {
      ...restApi,
      ...supabaseApi,
      getMe: () => supabaseApi.getMe(sessionToken),
      adminLogin: async () => {
        throw new Error('Вход в админ-панель только по Telegram ID владельца');
      },
    }
  : restApi;
