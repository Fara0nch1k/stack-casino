import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type {
  AdminLogEntry,
  AdminOverview,
  AppConfig,
  BlackjackState,
  Card,
  CaseId,
  ChatMessage,
  CrashPlayerBet,
  CrashSnapshot,
  DuelRoom,
  EconomySettings,
  FairRecord,
  FeedItem,
  GameId,
  HiLoState,
  KenoRisk,
  MinesState,
  OnlinePlayer,
  PlinkoDropResult,
  PlinkoRisk,
  PlinkoRows,
  PublicUser,
  RouletteBetEntry,
  RouletteBetType,
  RouletteSnapshot,
  TowerDifficulty,
  TowerState,
  TournamentParticipant,
  TournamentView,
  WheelRisk,
  WheelSegments,
} from '../types';
import {
  bjHandTotal,
  cardRankVal,
  CLIENT_CASES,
  evalRouletteBet,
  fastHash,
  freshShuffledDeck,
  getSyncedCrashClock,
  getSyncedCrashHistory,
  getSyncedRouletteClock,
  getSyncedRouletteHistory,
  hiloOdds,
  minesMult,
  randHex,
  randomCard,
  rollCaseResult,
  rollDiceResult,
  rollKenoResult,
  rollPlinkoResult,
  rollSlotsResult,
  rollWheelResult,
  TOWER_CFG,
  towerMult,
  uid,
} from './localEngines';
import { rouletteColor } from './format';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL ?? '').trim();
const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
const ADMIN_TG_IDS = new Set(
  String(import.meta.env.VITE_ADMIN_TG_IDS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
);

export const isSupabaseMode = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let client: SupabaseClient | null = null;
function sb(): SupabaseClient {
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      realtime: { params: { eventsPerSecond: 15 } },
    });
  }
  return client;
}

const AVATAR_COLORS = ['#10B981', '#3B82F6', '#D4A853', '#E11D48', '#06B6D4', '#F59E0B', '#8B5CF6', '#14B8A6'];
function pickColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

// ---------- Local RAM Session & State Caches (0ms reads) ----------
let currentUserId: string | null = null;
let currentUserCache: PublicUser | null = null;
let currentGame: GameId = 'lobby';

const DEFAULT_ECONOMY: EconomySettings = {
  startingBalance: 10000,
  dailyBonusAmount: 2500,
  dailyBonusHours: 12,
  brokeReloadAmount: 1000,
};
let economyCache: EconomySettings | null = null;
let economyFetchedAt = 0;

let tournamentsCache: TournamentView[] = [];
let tournamentsLoaded = false;
let duelsCache: DuelRoom[] = [];

// Round bets cached purely in RAM (updated via Realtime + on entering game / round rollover)
let crashRoundLoaded = -1;
let crashBetsCache: CrashPlayerBet[] = [];
let lastCrashPhaseKey = '';

let rouletteRoundLoaded = -1;
let rouletteBetsCache: RouletteBetEntry[] = [];
let lastRoulettePhaseKey = '';

// Active single-player sessions (0ms state transitions)
let minesMem: {
  gameId: string; bet: number; minesCount: number; minePositions: number[];
  revealed: number[]; status: 'playing' | 'won' | 'lost'; payout: number; seed: string; hash: string;
} | null = null;

let towerMem: {
  gameId: string; bet: number; difficulty: TowerDifficulty; cols: number; rows: number;
  traps: number[][]; picks: number[]; status: 'playing' | 'won' | 'lost'; payout: number; seed: string; hash: string;
} | null = null;

let bjMem: {
  gameId: string; bet: number; deck: Card[]; playerCards: Card[]; dealerCards: Card[];
  status: BlackjackState['status']; payout: number; seed: string; hash: string;
} | null = null;

let hiloMem: {
  gameId: string; bet: number; currentCard: Card; history: Card[]; multiplier: number;
  status: 'playing' | 'won' | 'lost'; payout: number; seed: string; hash: string;
} | null = null;

const settledCrashRounds = new Set<number>();
const settledRouletteRounds = new Set<number>();
const cashedCrashBetIds = new Set<string>();

export function getCachedUser(): PublicUser | null {
  return currentUserCache ? { ...currentUserCache } : null;
}

// ---------- Batched Write Queue (0ms UI + 1-RTT coalesced DB persistence) ----------
interface BetRowPayload {
  id: string;
  user_id: string;
  display_name: string;
  avatar_color: string;
  game: GameId;
  bet: number;
  payout: number;
  multiplier: number;
  meta: string | null;
  created_at: number;
}

interface FairRowPayload {
  id: string;
  game: GameId;
  round_ref: string;
  server_seed_hash: string;
  server_seed: string;
  client_seed: string;
  nonce: number;
  outcome: string;
  created_at: number;
}

interface PendingMainDelta {
  balanceDelta: number;
  wagered: number;
  won: number;
  gamesPlayed: number;
  biggestWin: number;
  biggestMult: number;
  hasStats: boolean;
}

interface PendingTournamentDelta {
  tournamentId: string;
  balance: number;
  wagered: number;
  won: number;
  gamesPlayed: number;
  biggestWin: number;
}

let pendingMain: PendingMainDelta = {
  balanceDelta: 0,
  wagered: 0,
  won: 0,
  gamesPlayed: 0,
  biggestWin: 0,
  biggestMult: 0,
  hasStats: false,
};
const pendingTourns = new Map<string, PendingTournamentDelta>();
let pendingBetRows: BetRowPayload[] = [];
let pendingFairRows: FairRowPayload[] = [];

let flushTimer: number | null = null;
let flushChain: Promise<void> = Promise.resolve();
let inFlightFlushes = 0;
let lastFlushedAt = 0;
let lifecycleListenersBound = false;

function hasPendingWork(): boolean {
  return (
    pendingMain.balanceDelta !== 0 ||
    pendingMain.hasStats ||
    pendingTourns.size > 0 ||
    pendingBetRows.length > 0 ||
    pendingFairRows.length > 0
  );
}

function isWriteBusy(): boolean {
  return inFlightFlushes > 0 || hasPendingWork() || Date.now() - lastFlushedAt < 1200;
}

function scheduleFlush(delayMs = 35): void {
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushPendingWrites();
  }, delayMs);
}

export function flushPendingWrites(): Promise<void> {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!hasPendingWork() || !currentUserId) {
    return flushChain;
  }
  const userId = currentUserId;
  const mainSnap = { ...pendingMain };
  pendingMain = {
    balanceDelta: 0,
    wagered: currentUserCache?.wagered ?? 0,
    won: currentUserCache?.won ?? 0,
    gamesPlayed: currentUserCache?.gamesPlayed ?? 0,
    biggestWin: currentUserCache?.biggestWin ?? 0,
    biggestMult: currentUserCache?.biggestMult ?? 0,
    hasStats: false,
  };
  const tournSnaps = [...pendingTourns.values()];
  pendingTourns.clear();
  const betRows = pendingBetRows;
  pendingBetRows = [];
  const fairRows = pendingFairRows;
  pendingFairRows = [];

  inFlightFlushes += 1;
  const run = async () => {
    try {
      const ops: Array<PromiseLike<unknown>> = [];
      let balanceRpcIdx = -1;

      if (mainSnap.balanceDelta !== 0) {
        balanceRpcIdx = ops.length;
        ops.push(
          sb().rpc('adjust_main_balance', {
            p_user_id: userId,
            p_delta: Math.round(mainSnap.balanceDelta),
          })
        );
      }

      if (mainSnap.hasStats) {
        ops.push(
          sb()
            .from('users')
            .update({
              wagered: Math.round(mainSnap.wagered),
              won: Math.round(mainSnap.won),
              games_played: Math.round(mainSnap.gamesPlayed),
              biggest_win: Math.round(mainSnap.biggestWin),
              biggest_mult: Math.round(mainSnap.biggestMult * 100) / 100,
              last_seen_at: Date.now(),
            })
            .eq('id', userId)
        );
      }

      for (const td of tournSnaps) {
        ops.push(
          sb()
            .from('tournament_participants')
            .update({
              balance: Math.round(td.balance),
              wagered: Math.round(td.wagered),
              won: Math.round(td.won),
              games_played: Math.round(td.gamesPlayed),
              biggest_win: Math.round(td.biggestWin),
            })
            .eq('tournament_id', td.tournamentId)
            .eq('user_id', userId)
        );
      }

      if (betRows.length > 0) {
        ops.push(sb().from('bets').insert(betRows));
      }
      if (fairRows.length > 0) {
        ops.push(sb().from('fair_logs').insert(fairRows));
      }

      const results = await Promise.all(ops);
      lastFlushedAt = Date.now();

      // Reconcile server balance if no new client clicks queued while in-flight
      // (picks up concurrent admin grants / duel payouts atomically)
      if (balanceRpcIdx >= 0 && !hasPendingWork() && inFlightFlushes === 1 && currentUserCache) {
        const rpcRes = results[balanceRpcIdx] as { data?: unknown; error?: unknown };
        if (!rpcRes?.error && rpcRes?.data !== null && rpcRes?.data !== undefined) {
          const dbMain = Number(rpcRes.data);
          if (Number.isFinite(dbMain) && dbMain !== currentUserCache.mainBalance) {
            currentUserCache = {
              ...currentUserCache,
              mainBalance: dbMain,
              balance: currentUserCache.activeTournamentId ? currentUserCache.balance : dbMain,
            };
            localEmit('user:update', { ...currentUserCache });
          }
        }
      }
    } catch {
      // Transient mobile error: re-queue balanceDelta + rows for retry
      pendingMain.balanceDelta += mainSnap.balanceDelta;
      if (mainSnap.hasStats) {
        pendingMain.hasStats = true;
        pendingMain.wagered = Math.max(pendingMain.wagered, mainSnap.wagered);
        pendingMain.won = Math.max(pendingMain.won, mainSnap.won);
        pendingMain.gamesPlayed = Math.max(pendingMain.gamesPlayed, mainSnap.gamesPlayed);
        pendingMain.biggestWin = Math.max(pendingMain.biggestWin, mainSnap.biggestWin);
        pendingMain.biggestMult = Math.max(pendingMain.biggestMult, mainSnap.biggestMult);
      }
      for (const td of tournSnaps) {
        if (!pendingTourns.has(td.tournamentId)) pendingTourns.set(td.tournamentId, td);
      }
      pendingBetRows = [...betRows, ...pendingBetRows];
      pendingFairRows = [...fairRows, ...pendingFairRows];
      window.setTimeout(() => scheduleFlush(100), 1500);
    } finally {
      inFlightFlushes = Math.max(0, inFlightFlushes - 1);
    }
  };

  flushChain = flushChain.then(run, run);
  return flushChain;
}

function bindLifecycleFlush() {
  if (lifecycleListenersBound || typeof window === 'undefined') return;
  lifecycleListenersBound = true;
  const onLeave = () => {
    if (hasPendingWork()) void flushPendingWrites();
    presenceActive = false;
    untrackPresence();
  };
  const onReturn = () => {
    if (document.visibilityState === 'hidden') return;
    presenceActive = true;
    lastInteractionAt = Date.now();
    trackPresence();
  };
  const onInteract = () => {
    const now = Date.now();
    if (now - lastInteractionAt < 10_000 && isPresenceTracked) return;
    lastInteractionAt = now;
    if (!isPresenceTracked && presenceActive && document.visibilityState === 'visible') {
      trackPresence();
    }
  };
  window.addEventListener('pagehide', onLeave);
  window.addEventListener('beforeunload', onLeave);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') onLeave();
    else onReturn();
  });
  window.addEventListener('pointerdown', onInteract, { passive: true });
  window.addEventListener('keydown', onInteract, { passive: true });
  window.addEventListener('touchstart', onInteract, { passive: true });
  // Telegram Mini App v8+ fires deactivated/activated when minimized to the tab bar
  window.Telegram?.WebApp?.onEvent?.('deactivated', onLeave);
  window.Telegram?.WebApp?.onEvent?.('activated', onReturn);
}

function requireActiveUser(): PublicUser {
  if (!currentUserId || !currentUserCache) throw new Error('Требуется вход');
  if (currentUserCache.isBanned) throw new Error('Аккаунт заблокирован');
  return currentUserCache;
}

function getActiveRunningTournament(tid: string | null): TournamentView | null {
  if (!tid) return null;
  return tournamentsCache.find((t) => t.id === tid && t.status === 'running') ?? null;
}

function applyOptimisticDebit(bet: number, wallet: 'active' | 'main' = 'active'): PublicUser {
  const u = requireActiveUser();
  const amt = Math.round(bet);
  if (amt <= 0) throw new Error('Неверная ставка');

  const activeT = wallet !== 'main' ? getActiveRunningTournament(u.activeTournamentId) : null;
  if (activeT) {
    if (amt > u.balance) throw new Error('Недостаточно фишек');
    const nextTBal = u.balance - amt;
    const part = activeT.participants.find((p) => p.userId === u.id);
    const nextWagered = (part?.wagered ?? 0) + amt;
    const nextWon = part?.won ?? 0;
    const nextGames = part?.gamesPlayed ?? 0;
    const nextBig = part?.biggestWin ?? 0;
    if (part) {
      part.balance = nextTBal;
      part.profit = nextTBal - activeT.startBank;
      part.wagered = nextWagered;
    }
    pendingTourns.set(activeT.id, {
      tournamentId: activeT.id,
      balance: nextTBal,
      wagered: nextWagered,
      won: nextWon,
      gamesPlayed: nextGames,
      biggestWin: nextBig,
    });
    currentUserCache = { ...u, balance: nextTBal, tournamentBalance: nextTBal };
    localEmit('tournaments:update', [...tournamentsCache]);
  } else {
    if (amt > u.mainBalance) {
      throw new Error(wallet === 'main' ? 'Недостаточно фишек на основном балансе' : 'Недостаточно фишек');
    }
    const nextMain = u.mainBalance - amt;
    const nextWagered = u.wagered + amt;
    currentUserCache = {
      ...u,
      mainBalance: nextMain,
      balance: u.activeTournamentId ? u.balance : nextMain,
      wagered: nextWagered,
    };
    pendingMain.balanceDelta -= amt;
    pendingMain.wagered = nextWagered;
    pendingMain.won = currentUserCache.won;
    pendingMain.gamesPlayed = currentUserCache.gamesPlayed;
    pendingMain.biggestWin = currentUserCache.biggestWin;
    pendingMain.biggestMult = currentUserCache.biggestMult;
    pendingMain.hasStats = true;
  }
  scheduleFlush();
  return { ...currentUserCache };
}

function applyOptimisticSettle(params: {
  game: GameId;
  bet: number;
  payout: number;
  multiplier: number;
  meta?: string;
  creditPayout?: boolean;
  wallet?: 'active' | 'main';
  seed?: string;
  hash?: string;
  roundRef?: string;
  outcome?: string;
}): PublicUser {
  const u = requireActiveUser();
  const betAmt = Math.round(params.bet);
  const payAmt = Math.round(Math.max(0, params.payout));
  const credit = params.creditPayout ? payAmt : 0;
  const mult = Math.round(params.multiplier * 100) / 100;
  const net = payAmt - betAmt;
  const now = Date.now();
  const activeT = params.wallet !== 'main' ? getActiveRunningTournament(u.activeTournamentId) : null;

  if (activeT) {
    const nextTBal = u.balance + credit;
    const part = activeT.participants.find((p) => p.userId === u.id);
    const nextWon = (part?.won ?? 0) + payAmt;
    const nextGames = (part?.gamesPlayed ?? 0) + 1;
    const nextBig = Math.max(part?.biggestWin ?? 0, Math.max(0, net));
    const nextWagered = part?.wagered ?? 0;
    if (part) {
      part.balance = nextTBal;
      part.profit = nextTBal - activeT.startBank;
      part.won = nextWon;
      part.gamesPlayed = nextGames;
      part.biggestWin = nextBig;
    }
    pendingTourns.set(activeT.id, {
      tournamentId: activeT.id,
      balance: nextTBal,
      wagered: nextWagered,
      won: nextWon,
      gamesPlayed: nextGames,
      biggestWin: nextBig,
    });
    currentUserCache = { ...u, balance: nextTBal, tournamentBalance: nextTBal };
    localEmit('tournaments:update', [...tournamentsCache]);
  } else {
    const nextMain = u.mainBalance + credit;
    const nextWon = u.won + payAmt;
    const nextGames = u.gamesPlayed + 1;
    const nextBig = Math.max(u.biggestWin, Math.max(0, net));
    const nextBigMult = payAmt > 0 ? Math.max(u.biggestMult, mult) : u.biggestMult;
    currentUserCache = {
      ...u,
      mainBalance: nextMain,
      balance: u.activeTournamentId ? u.balance : nextMain,
      won: nextWon,
      gamesPlayed: nextGames,
      biggestWin: nextBig,
      biggestMult: nextBigMult,
      lastSeenAt: now,
    };
    pendingMain.balanceDelta += credit;
    pendingMain.wagered = currentUserCache.wagered;
    pendingMain.won = nextWon;
    pendingMain.gamesPlayed = nextGames;
    pendingMain.biggestWin = nextBig;
    pendingMain.biggestMult = nextBigMult;
    pendingMain.hasStats = true;
  }

  const taggedMeta = activeT ? `[Турнир] ${params.meta ?? ''}`.trim() : params.meta ?? null;
  const feedId = uid('b');
  pendingBetRows.push({
    id: feedId,
    user_id: currentUserCache.id,
    display_name: currentUserCache.displayName,
    avatar_color: currentUserCache.avatarColor,
    game: params.game,
    bet: betAmt,
    payout: payAmt,
    multiplier: mult,
    meta: taggedMeta,
    created_at: now,
  });

  if (params.seed && params.hash) {
    pendingFairRows.push({
      id: uid('f'),
      game: params.game,
      round_ref: params.roundRef ?? feedId,
      server_seed_hash: params.hash,
      server_seed: params.seed,
      client_seed: `${params.game}:${currentUserCache.id}`,
      nonce: betAmt,
      outcome: params.outcome ?? `${mult}x`,
      created_at: now,
    });
  }

  const feedItem: FeedItem = {
    id: feedId,
    userId: currentUserCache.id,
    displayName: currentUserCache.displayName,
    avatarColor: currentUserCache.avatarColor,
    game: params.game,
    bet: betAmt,
    payout: payAmt,
    multiplier: mult,
    isBig: payAmt >= betAmt * 5 || net >= 2500,
    meta: taggedMeta ?? undefined,
    createdAt: now,
  };
  localEmit('feed:item', feedItem);
  if (feedItem.isBig) {
    broadcastEvent('toast:bigwin', feedItem);
  }
  scheduleFlush();
  return { ...currentUserCache };
}

function applyOptimisticRound<T>(params: {
  bet: number;
  game: GameId;
  roll: () => { result: T; payout: number; multiplier: number; meta?: string; seed?: string; hash?: string; roundRef?: string; outcome?: string };
}): { result: T; user: PublicUser } {
  applyOptimisticDebit(params.bet);
  const r = params.roll();
  const user = applyOptimisticSettle({
    game: params.game,
    bet: params.bet,
    payout: r.payout,
    multiplier: r.multiplier,
    meta: r.meta,
    creditPayout: true,
    seed: r.seed,
    hash: r.hash,
    roundRef: r.roundRef,
    outcome: r.outcome,
  });
  return { result: r.result, user };
}

// ---------- Instant Plinko Drop (synchronous 0ms waterfall!) ----------
export function plinkoDropInstant(bet: number, rows: PlinkoRows, risk: PlinkoRisk): {
  result: PlinkoDropResult;
  user: PublicUser;
  balanceAfterDebit: number;
  commit: Promise<PublicUser>;
} {
  const u = requireActiveUser();
  const amt = Math.round(bet);
  if (amt < 10 || amt > u.balance) {
    throw new Error('Недостаточно фишек');
  }
  const balanceAfterDebit = u.balance - amt;
  const { result, user } = applyOptimisticRound({
    bet: amt,
    game: 'plinko',
    roll: () => {
      const res = rollPlinkoResult(u, amt, rows, risk);
      return {
        result: res,
        payout: res.payout,
        multiplier: res.multiplier,
        meta: `${rows}р • ${risk}`,
        seed: res.serverSeed,
        hash: res.serverSeedHash,
        roundRef: res.id,
      };
    },
  });
  broadcastEvent('plinko:drop', result);
  return { result, user, balanceAfterDebit, commit: Promise.resolve(user) };
}

// ---------- Mappers (Zero extra HTTP queries when tournamentsCache is warm!) ----------
function mapUserRowSync(row: Record<string, unknown>): PublicUser {
  const id = String(row.id);
  const tgId = row.tg_id ? String(row.tg_id) : null;
  const mainBalance = Number(row.balance);
  let activeTid: string | null = row.active_tournament_id ? String(row.active_tournament_id) : null;
  let tBal: number | null = null;

  if (activeTid) {
    const t = tournamentsCache.find((x) => x.id === activeTid && x.status === 'running');
    const tp = t?.participants.find((p) => p.userId === id);
    if (t && tp) tBal = tp.balance;
    else activeTid = null;
  }

  return {
    id,
    tgId,
    username: String(row.username),
    displayName: String(row.display_name),
    avatarColor: String(row.avatar_color),
    balance: tBal !== null ? tBal : mainBalance,
    mainBalance,
    activeTournamentId: activeTid,
    tournamentBalance: tBal,
    wagered: Number(row.wagered),
    won: Number(row.won),
    gamesPlayed: Number(row.games_played),
    biggestWin: Number(row.biggest_win),
    biggestMult: Number(row.biggest_mult),
    lastBonusAt: Number(row.last_bonus_at),
    lastSeenAt: Number(row.last_seen_at),
    createdAt: Number(row.created_at),
    isBanned: Boolean(row.is_banned),
    isMuted: Boolean(row.is_muted),
    isAdmin: Boolean(tgId && ADMIN_TG_IDS.has(tgId)),
  };
}

async function mapUserRow(row: Record<string, unknown>): Promise<PublicUser> {
  const activeTidRaw = row.active_tournament_id ? String(row.active_tournament_id) : null;
  if (activeTidRaw && !tournamentsLoaded) {
    await fetchTournaments();
  }
  return mapUserRowSync(row);
}

function mapFeedRow(r: Record<string, unknown>): FeedItem {
  const bet = Number(r.bet);
  const payout = Number(r.payout);
  return {
    id: String(r.id),
    userId: String(r.user_id),
    displayName: String(r.display_name),
    avatarColor: String(r.avatar_color),
    game: String(r.game) as GameId,
    bet,
    payout,
    multiplier: Number(r.multiplier),
    isBig: payout >= bet * 5 || payout - bet >= 2500,
    meta: r.meta ? String(r.meta) : undefined,
    createdAt: Number(r.created_at),
  };
}

function mapChatRow(r: Record<string, unknown>): ChatMessage {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    displayName: String(r.display_name),
    avatarColor: String(r.avatar_color),
    text: String(r.text),
    isSystem: Boolean(r.is_system),
    createdAt: Number(r.created_at),
  };
}

function mapDuelRow(r: Record<string, unknown>): DuelRoom {
  return {
    id: String(r.id),
    creatorId: String(r.creator_id),
    creatorName: String(r.creator_name),
    creatorColor: String(r.creator_color),
    creatorSide: r.creator_side === 'tails' ? 'tails' : 'heads',
    amount: Number(r.amount),
    status: String(r.status) as DuelRoom['status'],
    opponentId: r.opponent_id ? String(r.opponent_id) : null,
    opponentName: r.opponent_name ? String(r.opponent_name) : null,
    opponentColor: r.opponent_color ? String(r.opponent_color) : null,
    resultSide: r.result_side ? (String(r.result_side) as 'heads' | 'tails') : null,
    winnerId: r.winner_id ? String(r.winner_id) : null,
    winnerName: r.winner_name ? String(r.winner_name) : null,
    serverSeedHash: String(r.server_seed_hash),
    serverSeed: r.server_seed ? String(r.server_seed) : null,
    createdAt: Number(r.created_at),
    resolvedAt: r.resolved_at ? Number(r.resolved_at) : null,
    flipStartsAt: r.flip_starts_at ? Number(r.flip_starts_at) : null,
  };
}

async function fetchUser(id: string): Promise<PublicUser> {
  const { data, error } = await sb().from('users').select('*').eq('id', id).single();
  if (error || !data) throw new Error('Пользователь не найден');
  const u = await mapUserRow(data as Record<string, unknown>);
  if (id === currentUserId) currentUserCache = u;
  return u;
}

async function fetchEconomy(force = false): Promise<EconomySettings> {
  if (!force && economyCache && Date.now() - economyFetchedAt < 60000) {
    return economyCache;
  }
  const { data } = await sb().from('economy_settings').select('*').eq('id', 1).maybeSingle();
  economyCache = {
    startingBalance: Number(data?.starting_balance ?? DEFAULT_ECONOMY.startingBalance),
    dailyBonusAmount: Number(data?.daily_bonus_amount ?? DEFAULT_ECONOMY.dailyBonusAmount),
    dailyBonusHours: Number(data?.daily_bonus_hours ?? DEFAULT_ECONOMY.dailyBonusHours),
    brokeReloadAmount: Number(data?.broke_reload_amount ?? DEFAULT_ECONOMY.brokeReloadAmount),
  };
  economyFetchedAt = Date.now();
  return economyCache;
}

async function debitRpc(userId: string, amount: number, wallet: 'active' | 'main' = 'active'): Promise<number> {
  const amt = Math.round(amount);
  const { data, error } = await sb().rpc('debit_active_balance', {
    p_user_id: userId,
    p_amount: amt,
    p_wallet: wallet,
  });
  if (error || data === null || data === undefined) {
    throw new Error(wallet === 'main' ? 'Недостаточно фишек на основном балансе' : 'Недостаточно фишек');
  }
  return Number(data);
}

async function creditMainRpc(userId: string, delta: number): Promise<void> {
  if (Math.round(delta) === 0) return;
  await sb().rpc('adjust_main_balance', { p_user_id: userId, p_delta: Math.round(delta) });
}

async function pushSystemChat(text: string): Promise<void> {
  await sb().from('chat_messages').insert({
    id: uid('m'),
    user_id: 'system',
    display_name: 'STACK',
    avatar_color: '#D4A853',
    text,
    is_system: true,
    created_at: Date.now(),
  });
}

async function fetchTournaments(): Promise<TournamentView[]> {
  const { data: rows } = await sb()
    .from('tournaments')
    .select('*')
    .neq('status', 'cancelled')
    .order('created_at', { ascending: false })
    .limit(20);
  if (!rows || rows.length === 0) {
    tournamentsCache = [];
    tournamentsLoaded = true;
    return [];
  }
  const ids = rows.map((r) => String(r.id));
  const { data: parts } = await sb()
    .from('tournament_participants')
    .select('*')
    .in('tournament_id', ids);

  const byT = new Map<string, TournamentParticipant[]>();
  for (const p of parts ?? []) {
    const tid = String(p.tournament_id);
    const list = byT.get(tid) ?? [];
    list.push({
      tournamentId: tid,
      userId: String(p.user_id),
      displayName: String(p.display_name),
      avatarColor: String(p.avatar_color),
      balance: Number(p.balance),
      profit: 0,
      wagered: Number(p.wagered),
      won: Number(p.won),
      gamesPlayed: Number(p.games_played),
      biggestWin: Number(p.biggest_win),
      rank: p.rank === null || p.rank === undefined ? null : Number(p.rank),
      prizeWon: Number(p.prize_won),
      joinedAt: Number(p.joined_at),
    });
    byT.set(tid, list);
  }

  tournamentsCache = rows
    .map((r) => {
      const startBank = Number(r.start_bank);
      const list = (byT.get(String(r.id)) ?? [])
        .map((p) => ({ ...p, profit: p.balance - startBank }))
        .sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999) || b.balance - a.balance);
      return {
        id: String(r.id),
        title: String(r.title),
        hostId: String(r.host_id),
        hostName: String(r.host_name),
        durationSec: Number(r.duration_sec),
        startBank,
        buyIn: Number(r.buy_in),
        prizePool: Number(r.prize_pool),
        status: String(r.status) as TournamentView['status'],
        startedAt: r.started_at ? Number(r.started_at) : null,
        endsAt: r.ends_at ? Number(r.ends_at) : null,
        createdAt: Number(r.created_at),
        participants: list,
      };
    })
    .sort((a, b) => {
      const order = { running: 0, lobby: 1, finished: 2, cancelled: 3 };
      return order[a.status] - order[b.status] || b.createdAt - a.createdAt;
    });
  tournamentsLoaded = true;
  return tournamentsCache;
}

const finishingTourns = new Set<string>();
async function finishTournament(tid: string): Promise<void> {
  if (finishingTourns.has(tid)) return;
  finishingTourns.add(tid);
  try {
    await flushPendingWrites();
    const list = await fetchTournaments();
    const t = list.find((x) => x.id === tid);
    if (!t || t.status !== 'running') return;
    // Atomic claim so two clients don't double-finish
    const { data: claimed } = await sb()
      .from('tournaments')
      .update({ status: 'finished', ends_at: Date.now() })
      .eq('id', tid)
      .eq('status', 'running')
      .select('id');
    if (!claimed || claimed.length === 0) return;

    const ranked = [...t.participants].sort((a, b) => b.balance - a.balance || b.wagered - a.wagered);
    const shares = ranked.length >= 3 ? [0.6, 0.3, 0.1] : [1.0];
    await Promise.all(
      ranked.map(async (p, i) => {
        const prize = t.prizePool > 0 && i < shares.length ? Math.round(t.prizePool * shares[i]) : 0;
        await sb()
          .from('tournament_participants')
          .update({ rank: i + 1, prize_won: prize })
          .eq('tournament_id', tid)
          .eq('user_id', p.userId);
        if (prize > 0) await creditMainRpc(p.userId, prize);
      })
    );
    await sb().from('users').update({ active_tournament_id: null }).eq('active_tournament_id', tid);
    if (currentUserCache?.activeTournamentId === tid) {
      currentUserCache = {
        ...currentUserCache,
        activeTournamentId: null,
        tournamentBalance: null,
        balance: currentUserCache.mainBalance,
      };
      localEmit('user:update', { ...currentUserCache });
    }
    const updated = (await fetchTournaments()).find((x) => x.id === tid);
    if (updated) {
      localEmit('tournaments:update', [...tournamentsCache]);
      broadcastEvent('toast:tournament_end', updated);
      const w = updated.participants[0];
      if (w) {
        await pushSystemChat(
          `Турнир «${t.title}» завершён! Победитель: ${w.displayName} (${w.profit >= 0 ? '+' : ''}${w.profit.toLocaleString('ru-RU')} ◈)`
        );
      }
    }
  } finally {
    finishingTourns.delete(tid);
  }
}

// ---------- State Builders ----------
function getMinesState(): MinesState {
  if (!minesMem) {
    return { active: false, gameId: null, bet: 0, minesCount: 3, revealed: [], currentMultiplier: 1, nextMultiplier: minesMult(1, 3), potentialPayout: 0, serverSeedHash: '', status: 'idle', payout: 0 };
  }
  const done = minesMem.status !== 'playing';
  const cm = minesMult(minesMem.revealed.length, minesMem.minesCount);
  const nm = minesMult(minesMem.revealed.length + 1, minesMem.minesCount);
  return {
    active: !done, gameId: minesMem.gameId, bet: minesMem.bet, minesCount: minesMem.minesCount,
    revealed: minesMem.revealed, minePositions: done ? minesMem.minePositions : undefined,
    currentMultiplier: cm, nextMultiplier: nm, potentialPayout: Math.round(minesMem.bet * cm),
    serverSeedHash: minesMem.hash, serverSeed: done ? minesMem.seed : undefined,
    status: minesMem.status, payout: minesMem.payout,
  };
}

function getTowerState(): TowerState {
  if (!towerMem) {
    return { active: false, gameId: null, bet: 0, difficulty: 'medium', cols: 3, rows: 9, currentRow: 0, picks: [], currentMultiplier: 1, nextMultiplier: towerMult(1, 'medium'), potentialPayout: 0, status: 'idle', payout: 0, serverSeedHash: '' };
  }
  const done = towerMem.status !== 'playing';
  const cm = towerMult(towerMem.picks.length, towerMem.difficulty);
  const nm = towerMult(towerMem.picks.length + 1, towerMem.difficulty);
  return {
    active: !done, gameId: towerMem.gameId, bet: towerMem.bet, difficulty: towerMem.difficulty,
    cols: towerMem.cols, rows: towerMem.rows, currentRow: towerMem.picks.length, picks: towerMem.picks,
    traps: done ? towerMem.traps : undefined, currentMultiplier: cm, nextMultiplier: nm,
    potentialPayout: Math.round(towerMem.bet * cm), status: towerMem.status, payout: towerMem.payout,
    serverSeedHash: towerMem.hash, serverSeed: done ? towerMem.seed : undefined,
  };
}

function getBjState(): BlackjackState {
  if (!bjMem) {
    return { active: false, bet: 0, playerCards: [], dealerCards: [], dealerHidden: false, playerTotal: 0, dealerTotal: 0, canDouble: false, status: 'idle', payout: 0, serverSeedHash: '' };
  }
  const hide = bjMem.status === 'playing';
  return {
    active: hide, bet: bjMem.bet, playerCards: bjMem.playerCards,
    dealerCards: hide ? [bjMem.dealerCards[0]] : bjMem.dealerCards,
    dealerHidden: hide, playerTotal: bjHandTotal(bjMem.playerCards),
    dealerTotal: hide ? bjHandTotal([bjMem.dealerCards[0]]) : bjHandTotal(bjMem.dealerCards),
    canDouble: hide && bjMem.playerCards.length === 2,
    status: bjMem.status, payout: bjMem.payout, serverSeedHash: bjMem.hash,
    serverSeed: hide ? undefined : bjMem.seed,
  };
}

function getHiLoState(): HiLoState {
  if (!hiloMem) {
    return { active: false, gameId: null, bet: 0, currentCard: null, history: [], multiplier: 1, potentialPayout: 0, higherMult: 0, lowerMult: 0, higherChance: 0, lowerChance: 0, status: 'idle', payout: 0, serverSeedHash: '' };
  }
  const done = hiloMem.status !== 'playing';
  const odds = hiloOdds(hiloMem.currentCard.rank);
  return {
    active: !done, gameId: hiloMem.gameId, bet: hiloMem.bet, currentCard: hiloMem.currentCard,
    history: hiloMem.history.slice(-10), multiplier: Math.round(hiloMem.multiplier * 100) / 100,
    potentialPayout: Math.round(hiloMem.bet * hiloMem.multiplier), ...odds,
    status: hiloMem.status, payout: hiloMem.payout, serverSeedHash: hiloMem.hash,
    serverSeed: done ? hiloMem.seed : undefined,
  };
}

// ---------- Realtime Socket Shim (zero polling!) ----------
type Listener = (...args: unknown[]) => void;
const listeners = new Map<string, Set<Listener>>();
let dbChannel: RealtimeChannel | null = null;
let broadcastChannel: RealtimeChannel | null = null;
let presenceChannel: RealtimeChannel | null = null;
let syncTimer: number | null = null;
let presenceHeartbeatTimer: number | null = null;

// Active presence state (prevents ghost "online" in minimized/idle Telegram tabs)
const IDLE_OFFLINE_MS = 180_000; // 3 min without interaction -> offline
const BEAT_STALE_MS = 75_000;    // 25s heartbeat; drop stale entries after 75s locally (clock-skew safe)
let presenceActive = true;
let isPresenceTracked = false;
let lastInteractionAt = Date.now();
const remotePresenceBeat = new Map<string, { beat: number; seenAt: number }>();

function localEmit(event: string, ...args: unknown[]) {
  listeners.get(event)?.forEach((fn) => fn(...args));
}

function broadcastEvent(event: string, payload: unknown) {
  localEmit(event, payload);
  void broadcastChannel?.send({ type: 'broadcast', event, payload });
}

function buildCrashSnapshot(now = Date.now()): CrashSnapshot {
  const clk = getSyncedCrashClock(now);
  return {
    roundId: clk.roundId,
    phase: clk.phase,
    multiplier: clk.multiplier,
    crashPoint: clk.phase === 'crashed' ? clk.crashPoint : null,
    startsAt: clk.startsAt,
    elapsedMs: clk.elapsedMs,
    serverSeedHash: clk.serverSeedHash,
    lastServerSeed: clk.phase === 'crashed' ? clk.serverSeed : null,
    bets: crashRoundLoaded === clk.roundId ? crashBetsCache : [],
    history: getSyncedCrashHistory(clk.roundId),
  };
}

function buildRouletteSnapshot(now = Date.now()): RouletteSnapshot {
  const clk = getSyncedRouletteClock(now);
  return {
    roundId: clk.roundId,
    phase: clk.phase,
    phaseEndsAt: clk.phaseEndsAt,
    phaseDurationMs: clk.phaseDurationMs,
    resultNumber: clk.phase === 'betting' ? null : clk.resultNumber,
    resultColor: clk.phase === 'betting' ? null : clk.resultColor,
    serverSeedHash: clk.serverSeedHash,
    lastServerSeed: clk.phase === 'result' ? clk.serverSeed : null,
    bets: rouletteRoundLoaded === clk.roundId ? rouletteBetsCache : [],
    history: getSyncedRouletteHistory(clk.roundId),
    spinSeed: clk.spinSeed,
  };
}

async function loadCrashBets(roundId: number): Promise<void> {
  const { data } = await sb()
    .from('round_bets')
    .select('*')
    .eq('game', 'crash')
    .eq('round_id', roundId);
  if (getSyncedCrashClock().roundId !== roundId) return;
  crashRoundLoaded = roundId;
  crashBetsCache = (data ?? []).map((b) => ({
    userId: String(b.user_id),
    displayName: String(b.display_name),
    avatarColor: String(b.avatar_color),
    amount: Number(b.amount),
    autoCashout: b.auto_cashout === null ? null : Number(b.auto_cashout),
    cashedOutAt: b.cashed_out_at === null ? null : Number(b.cashed_out_at),
    payout: Number(b.payout),
  }));
  localEmit('crash:state', buildCrashSnapshot());
}

async function loadRouletteBets(roundId: number): Promise<void> {
  const { data } = await sb()
    .from('round_bets')
    .select('*')
    .eq('game', 'roulette')
    .eq('round_id', roundId);
  if (getSyncedRouletteClock().roundId !== roundId) return;
  rouletteRoundLoaded = roundId;
  rouletteBetsCache = (data ?? []).map((b) => ({
    id: String(b.id),
    userId: String(b.user_id),
    displayName: String(b.display_name),
    avatarColor: String(b.avatar_color),
    type: String(b.bet_type) as RouletteBetType,
    value: b.bet_value === null ? undefined : Number(b.bet_value),
    amount: Number(b.amount),
    payout: Number(b.payout),
  }));
  localEmit('roulette:state', buildRouletteSnapshot());
}

function getOnlinePlayers(): OnlinePlayer[] {
  if (!presenceChannel) return [];
  const state = presenceChannel.presenceState<OnlinePlayer & { beat?: number }>();
  const now = Date.now();
  const byId = new Map<string, OnlinePlayer>();
  for (const entries of Object.values(state)) {
    for (const p of entries) {
      if (!p?.id) continue;
      if (typeof p.beat === 'number') {
        const prev = remotePresenceBeat.get(p.id);
        if (!prev || prev.beat !== p.beat) {
          remotePresenceBeat.set(p.id, { beat: p.beat, seenAt: now });
        } else if (p.id !== currentUserId && now - prev.seenAt > BEAT_STALE_MS) {
          continue;
        }
      }
      byId.set(p.id, {
        id: p.id,
        displayName: p.displayName,
        username: p.username,
        avatarColor: p.avatarColor,
        balance: p.balance,
        currentGame: p.currentGame,
      });
    }
  }
  for (const id of remotePresenceBeat.keys()) {
    if (!byId.has(id)) remotePresenceBeat.delete(id);
  }
  return [...byId.values()];
}

function trackPresence() {
  if (!presenceChannel || !currentUserCache) return;
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
  if (!presenceActive || Date.now() - lastInteractionAt >= IDLE_OFFLINE_MS) return;
  isPresenceTracked = true;
  void presenceChannel.track({
    id: currentUserCache.id,
    displayName: currentUserCache.displayName,
    username: currentUserCache.username,
    avatarColor: currentUserCache.avatarColor,
    balance: currentUserCache.balance,
    currentGame,
    beat: Math.floor(Date.now() / 1000),
  });
}

function untrackPresence() {
  if (!isPresenceTracked && !presenceChannel) return;
  isPresenceTracked = false;
  void presenceChannel?.untrack();
}

// Pure RAM clock tick (ZERO HTTP requests per second!)
function runSyncedClockTick() {
  if (!currentUserId || !currentUserCache) return;
  const now = Date.now();

  // Crash clock
  const cClk = getSyncedCrashClock(now);
  if (crashRoundLoaded !== cClk.roundId && (currentGame === 'crash' || currentGame === 'lobby')) {
    crashRoundLoaded = cClk.roundId;
    crashBetsCache = [];
    void loadCrashBets(cClk.roundId);
  }

  if (cClk.phase === 'flying') {
    if (currentGame === 'crash') {
      localEmit('crash:tick', { roundId: cClk.roundId, multiplier: cClk.multiplier, elapsedMs: cClk.elapsedMs });
    }
    // Instant auto-cashout strictly from RAM cache
    const myBet = crashRoundLoaded === cClk.roundId
      ? crashBetsCache.find((b) => b.userId === currentUserId && b.cashedOutAt === null)
      : undefined;
    if (
      myBet &&
      myBet.autoCashout &&
      cClk.multiplier >= myBet.autoCashout &&
      myBet.autoCashout < cClk.crashPoint &&
      !cashedCrashBetIds.has(`${cClk.roundId}:${currentUserId}`)
    ) {
      cashedCrashBetIds.add(`${cClk.roundId}:${currentUserId}`);
      const mult = myBet.autoCashout;
      const pay = Math.round(myBet.amount * mult);
      myBet.cashedOutAt = mult;
      myBet.payout = pay;
      const u = applyOptimisticSettle({
        game: 'crash',
        bet: myBet.amount,
        payout: pay,
        multiplier: mult,
        meta: `${mult.toFixed(2)}× (авто)`,
        creditPayout: true,
        seed: cClk.serverSeed,
        hash: cClk.serverSeedHash,
        roundRef: `#${cClk.roundId}`,
      });
      localEmit('user:update', u);
      localEmit('crash:state', buildCrashSnapshot(now));
      void sb()
        .from('round_bets')
        .update({ cashed_out_at: mult, payout: pay })
        .eq('game', 'crash')
        .eq('round_id', cClk.roundId)
        .eq('user_id', currentUserId)
        .is('cashed_out_at', null);
    }
  } else if (cClk.phase === 'crashed' && !settledCrashRounds.has(cClk.roundId)) {
    settledCrashRounds.add(cClk.roundId);
    const lostBet = crashRoundLoaded === cClk.roundId
      ? crashBetsCache.find((b) => b.userId === currentUserId && b.cashedOutAt === null)
      : undefined;
    if (lostBet) {
      const u = applyOptimisticSettle({
        game: 'crash',
        bet: lostBet.amount,
        payout: 0,
        multiplier: 0,
        meta: `Краш ${cClk.crashPoint.toFixed(2)}×`,
        creditPayout: false,
      });
      localEmit('user:update', u);
    }
  }

  const cKey = `${cClk.roundId}:${cClk.phase}`;
  if (cKey !== lastCrashPhaseKey) {
    lastCrashPhaseKey = cKey;
    if (currentGame === 'crash' || currentGame === 'lobby') {
      localEmit('crash:state', buildCrashSnapshot(now));
    }
  }

  // Roulette clock
  const rClk = getSyncedRouletteClock(now);
  if (rouletteRoundLoaded !== rClk.roundId && (currentGame === 'roulette' || currentGame === 'lobby')) {
    rouletteRoundLoaded = rClk.roundId;
    rouletteBetsCache = [];
    void loadRouletteBets(rClk.roundId);
  }

  if (rClk.phase === 'result' && !settledRouletteRounds.has(rClk.roundId)) {
    settledRouletteRounds.add(rClk.roundId);
    const myRB = rouletteRoundLoaded === rClk.roundId
      ? rouletteBetsCache.filter((b) => b.userId === currentUserId)
      : [];
    if (myRB.length > 0) {
      let totBet = 0;
      let totWin = 0;
      for (const b of myRB) {
        const w = evalRouletteBet(b.type, b.value, b.amount, rClk.resultNumber);
        b.payout = w;
        totBet += b.amount;
        totWin += w;
      }
      const u = applyOptimisticSettle({
        game: 'roulette',
        bet: totBet,
        payout: totWin,
        multiplier: totBet > 0 ? totWin / totBet : 0,
        meta: `Сектор ${rClk.resultNumber} (${rouletteColor(rClk.resultNumber)})`,
        creditPayout: true,
        seed: rClk.serverSeed,
        hash: rClk.serverSeedHash,
        roundRef: `#${rClk.roundId}`,
      });
      localEmit('user:update', u);
    }
  }

  const rKey = `${rClk.roundId}:${rClk.phase}`;
  if (rKey !== lastRoulettePhaseKey) {
    lastRoulettePhaseKey = rKey;
    if (currentGame === 'roulette' || currentGame === 'lobby') {
      localEmit('roulette:state', buildRouletteSnapshot(now));
    }
  }

  // Check expired tournaments strictly from RAM cache (0 HTTP unless expired!)
  for (const t of tournamentsCache) {
    if (t.status === 'running' && t.endsAt && now >= t.endsAt) {
      void finishTournament(t.id);
    }
  }

  // Drop self to offline after idle timeout
  if (isPresenceTracked && now - lastInteractionAt >= IDLE_OFFLINE_MS) {
    untrackPresence();
  }
}

export const supabaseSocketShim = {
  on(event: string, fn: Listener) {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(fn);
  },
  off(event: string, fn: Listener) {
    listeners.get(event)?.delete(fn);
  },
  emit(event: string, ...args: unknown[]) {
    const ack = typeof args[args.length - 1] === 'function' ? (args[args.length - 1] as (r: unknown) => void) : undefined;
    if (event === 'presence:game') {
      const nextGame = args[0] as GameId;
      currentGame = nextGame;
      trackPresence();
      if (nextGame === 'crash') {
        const rid = getSyncedCrashClock().roundId;
        localEmit('crash:state', buildCrashSnapshot());
        if (crashRoundLoaded !== rid) void loadCrashBets(rid);
      } else if (nextGame === 'roulette') {
        const rid = getSyncedRouletteClock().roundId;
        localEmit('roulette:state', buildRouletteSnapshot());
        if (rouletteRoundLoaded !== rid) void loadRouletteBets(rid);
      } else if (nextGame === 'lobby') {
        localEmit('crash:state', buildCrashSnapshot());
        localEmit('roulette:state', buildRouletteSnapshot());
      }
      return;
    }
    if (!currentUserId || !currentUserCache) return;

    if (event === 'chat:send') {
      const text = String(args[0] ?? '').trim().slice(0, 220);
      if (!text) return ack?.({ ok: false, error: 'Пустое сообщение' });
      if (currentUserCache.isBanned || currentUserCache.isMuted) {
        return ack?.({ ok: false, error: currentUserCache.isBanned ? 'Аккаунт заблокирован' : 'Вам отключили чат' });
      }
      const msgId = uid('m');
      const now = Date.now();
      localEmit('chat:message', {
        id: msgId,
        userId: currentUserCache.id,
        displayName: currentUserCache.displayName,
        avatarColor: currentUserCache.avatarColor,
        text,
        isSystem: false,
        createdAt: now,
      } satisfies ChatMessage);
      ack?.({ ok: true });
      void sb().from('chat_messages').insert({
        id: msgId,
        user_id: currentUserCache.id,
        display_name: currentUserCache.displayName,
        avatar_color: currentUserCache.avatarColor,
        text,
        is_system: false,
        created_at: now,
      });
      return;
    }

    if (event === 'crash:bet') {
      const p = args[0] as { amount: number; autoCashout?: number | null };
      const clk = getSyncedCrashClock();
      if (clk.phase !== 'waiting') return ack?.({ ok: false, error: 'Раунд уже идёт' });
      if (crashRoundLoaded === clk.roundId && crashBetsCache.some((b) => b.userId === currentUserId)) {
        return ack?.({ ok: false, error: 'Ставка уже сделана' });
      }
      try {
        const amt = Math.round(p.amount);
        const u = applyOptimisticDebit(amt);
        const auto = p.autoCashout && p.autoCashout >= 1.05 ? p.autoCashout : null;
        if (crashRoundLoaded !== clk.roundId) {
          crashRoundLoaded = clk.roundId;
          crashBetsCache = [];
        }
        const entry: CrashPlayerBet = {
          userId: u.id,
          displayName: u.displayName,
          avatarColor: u.avatarColor,
          amount: amt,
          autoCashout: auto,
          cashedOutAt: null,
          payout: 0,
        };
        crashBetsCache = [...crashBetsCache, entry];
        localEmit('user:update', u);
        localEmit('crash:state', buildCrashSnapshot());
        ack?.({ ok: true });
        void sb().from('round_bets').insert({
          id: uid('cb'),
          game: 'crash',
          round_id: clk.roundId,
          user_id: u.id,
          display_name: u.displayName,
          avatar_color: u.avatarColor,
          amount: amt,
          auto_cashout: auto,
          cashed_out_at: null,
          payout: 0,
          created_at: Date.now(),
        });
      } catch (e) {
        ack?.({ ok: false, error: (e as Error).message });
      }
      return;
    }

    if (event === 'crash:cashout') {
      const clk = getSyncedCrashClock();
      if (clk.phase !== 'flying') return ack?.({ ok: false, error: 'Раунд не активен' });
      const bet = crashRoundLoaded === clk.roundId
        ? crashBetsCache.find((b) => b.userId === currentUserId && b.cashedOutAt === null)
        : undefined;
      if (!bet) return ack?.({ ok: false, error: 'Нет активной ставки' });
      if (cashedCrashBetIds.has(`${clk.roundId}:${currentUserId}`)) {
        return ack?.({ ok: false, error: 'Уже выведено' });
      }
      const mult = Math.min(clk.crashPoint, clk.multiplier);
      if (mult >= clk.crashPoint) return ack?.({ ok: false, error: 'График уже упал' });
      cashedCrashBetIds.add(`${clk.roundId}:${currentUserId}`);
      const payout = Math.round(bet.amount * mult);
      bet.cashedOutAt = mult;
      bet.payout = payout;
      const u = applyOptimisticSettle({
        game: 'crash',
        bet: bet.amount,
        payout,
        multiplier: mult,
        meta: `${mult.toFixed(2)}×`,
        creditPayout: true,
        seed: clk.serverSeed,
        hash: clk.serverSeedHash,
        roundRef: `#${clk.roundId}`,
      });
      localEmit('user:update', u);
      localEmit('crash:state', buildCrashSnapshot());
      ack?.({ ok: true, payout, multiplier: mult });
      void sb()
        .from('round_bets')
        .update({ cashed_out_at: mult, payout })
        .eq('game', 'crash')
        .eq('round_id', clk.roundId)
        .eq('user_id', currentUserId)
        .is('cashed_out_at', null);
      return;
    }

    if (event === 'roulette:bet') {
      const p = args[0] as { type: RouletteBetType; amount: number; value?: number };
      const clk = getSyncedRouletteClock();
      if (clk.phase !== 'betting') return ack?.({ ok: false, error: 'Приём ставок закрыт' });
      try {
        const amt = Math.round(p.amount);
        const u = applyOptimisticDebit(amt);
        if (rouletteRoundLoaded !== clk.roundId) {
          rouletteRoundLoaded = clk.roundId;
          rouletteBetsCache = [];
        }
        const betId = uid('rb');
        const entry: RouletteBetEntry = {
          id: betId,
          userId: u.id,
          displayName: u.displayName,
          avatarColor: u.avatarColor,
          type: p.type,
          value: p.type === 'straight' ? p.value ?? 0 : undefined,
          amount: amt,
          payout: 0,
        };
        rouletteBetsCache = [...rouletteBetsCache, entry];
        localEmit('user:update', u);
        localEmit('roulette:state', buildRouletteSnapshot());
        ack?.({ ok: true });
        void sb().from('round_bets').insert({
          id: betId,
          game: 'roulette',
          round_id: clk.roundId,
          user_id: u.id,
          display_name: u.displayName,
          avatar_color: u.avatarColor,
          bet_type: p.type,
          bet_value: p.type === 'straight' ? p.value ?? 0 : null,
          amount: amt,
          created_at: Date.now(),
        });
      } catch (e) {
        ack?.({ ok: false, error: (e as Error).message });
      }
      return;
    }

    if (event === 'duels:create') {
      const p = args[0] as { amount: number; side: 'heads' | 'tails' };
      void (async () => {
        try {
          const amt = Math.round(p.amount);
          if (amt < 50) throw new Error('Минимальная дуэль — 50 ◈');
          await flushPendingWrites();
          await debitRpc(currentUserId!, amt, 'main');
          const seed = randHex(16);
          const duel: Record<string, unknown> = {
            id: uid('d'), creator_id: currentUserCache!.id, creator_name: currentUserCache!.displayName,
            creator_color: currentUserCache!.avatarColor, creator_side: p.side, amount: amt,
            status: 'open', server_seed_hash: fastHash(seed), server_seed: seed, created_at: Date.now(),
          };
          const mapped = mapDuelRow(duel);
          duelsCache = [mapped, ...duelsCache];
          currentUserCache = {
            ...currentUserCache!,
            mainBalance: currentUserCache!.mainBalance - amt,
            balance: currentUserCache!.activeTournamentId ? currentUserCache!.balance : currentUserCache!.mainBalance - amt,
          };
          localEmit('user:update', { ...currentUserCache });
          localEmit('duels:update', duelsCache);
          await sb().from('duels').insert(duel);
          broadcastEvent('toast:duel', mapped);
          void pushSystemChat(`${currentUserCache!.displayName} создал дуэль на ${amt.toLocaleString('ru-RU')} ◈`);
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: (e as Error).message });
        }
      })();
      return;
    }

    if (event === 'duels:cancel') {
      const id = String(args[0] ?? '');
      void (async () => {
        await flushPendingWrites();
        const { data: d } = await sb().from('duels').select('*').eq('id', id).maybeSingle();
        if (!d || d.status !== 'open' || d.creator_id !== currentUserId) return ack?.({ ok: false, error: 'Нельзя отменить' });
        await Promise.all([
          sb().from('duels').update({ status: 'cancelled' }).eq('id', id),
          creditMainRpc(currentUserId!, Number(d.amount)),
        ]);
        duelsCache = duelsCache.filter((x) => x.id !== id);
        localEmit('duels:update', duelsCache);
        localEmit('user:update', await fetchUser(currentUserId!));
        ack?.({ ok: true });
      })();
      return;
    }

    if (event === 'duels:join') {
      const id = String(args[0] ?? '');
      void (async () => {
        try {
          await flushPendingWrites();
          const { data: d } = await sb().from('duels').select('*').eq('id', id).maybeSingle();
          if (!d || d.status !== 'open') throw new Error('Дуэль уже занята');
          if (d.creator_id === currentUserId) throw new Error('Нельзя против себя');
          const amt = Number(d.amount);
          await debitRpc(currentUserId!, amt, 'main');
          const resultSide = Math.random() < 0.5 ? 'heads' : 'tails';
          const creatorWon = resultSide === d.creator_side;
          const winnerId = creatorWon ? String(d.creator_id) : currentUserId!;
          const winnerName = creatorWon ? String(d.creator_name) : currentUserCache!.displayName;
          const patch = {
            status: 'flipping', opponent_id: currentUserCache!.id, opponent_name: currentUserCache!.displayName,
            opponent_color: currentUserCache!.avatarColor, result_side: resultSide,
            winner_id: winnerId, winner_name: winnerName, flip_starts_at: Date.now(),
          };
          await sb().from('duels').update(patch).eq('id', id);
          currentUserCache = {
            ...currentUserCache!,
            mainBalance: currentUserCache!.mainBalance - amt,
            balance: currentUserCache!.activeTournamentId ? currentUserCache!.balance : currentUserCache!.mainBalance - amt,
          };
          localEmit('user:update', { ...currentUserCache });
          setTimeout(() => {
            void (async () => {
              await Promise.all([
                sb().from('duels').update({ status: 'done', resolved_at: Date.now() }).eq('id', id),
                creditMainRpc(winnerId, amt * 2),
              ]);
              if (winnerId === currentUserId) {
                await flushPendingWrites();
                localEmit('user:update', await fetchUser(currentUserId!));
              }
              void pushSystemChat(`${winnerName} забрал дуэль ${(amt * 2).toLocaleString('ru-RU')} ◈ (${resultSide === 'heads' ? 'Орёл' : 'Решка'})`);
            })();
          }, 2600);
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: (e as Error).message });
        }
      })();
    }
  },
};

export function connectSupabaseSocket() {
  bindLifecycleFlush();
  if (dbChannel) void sb().removeChannel(dbChannel);
  if (broadcastChannel) void sb().removeChannel(broadcastChannel);
  if (presenceChannel) void sb().removeChannel(presenceChannel);
  if (syncTimer) window.clearInterval(syncTimer);

  // Initial sync payload (single parallel Promise.all)
  void (async () => {
    if (!currentUserId) return;
    const cClk = getSyncedCrashClock();
    const rClk = getSyncedRouletteClock();
    const [duelsRes, tourns, feedRes, chatRes, crashBetsRes, rltBetsRes] = await Promise.all([
      sb().from('duels').select('*').neq('status', 'cancelled').order('created_at', { ascending: false }).limit(25),
      fetchTournaments(),
      sb().from('bets').select('*').order('created_at', { ascending: false }).limit(35),
      sb().from('chat_messages').select('*').order('created_at', { ascending: false }).limit(50),
      sb().from('round_bets').select('*').eq('game', 'crash').eq('round_id', cClk.roundId),
      sb().from('round_bets').select('*').eq('game', 'roulette').eq('round_id', rClk.roundId),
    ]);
    duelsCache = (duelsRes.data ?? []).map((r) => mapDuelRow(r as Record<string, unknown>));
    crashRoundLoaded = cClk.roundId;
    crashBetsCache = (crashBetsRes.data ?? []).map((b) => ({
      userId: String(b.user_id),
      displayName: String(b.display_name),
      avatarColor: String(b.avatar_color),
      amount: Number(b.amount),
      autoCashout: b.auto_cashout === null ? null : Number(b.auto_cashout),
      cashedOutAt: b.cashed_out_at === null ? null : Number(b.cashed_out_at),
      payout: Number(b.payout),
    }));
    rouletteRoundLoaded = rClk.roundId;
    rouletteBetsCache = (rltBetsRes.data ?? []).map((b) => ({
      id: String(b.id),
      userId: String(b.user_id),
      displayName: String(b.display_name),
      avatarColor: String(b.avatar_color),
      type: String(b.bet_type) as RouletteBetType,
      value: b.bet_value === null ? undefined : Number(b.bet_value),
      amount: Number(b.amount),
      payout: Number(b.payout),
    }));

    // Re-sync cached user's tournament wallet once tournamentsCache is warm
    const u = currentUserCache;
    localEmit('sync:init', {
      user: u,
      crash: buildCrashSnapshot(),
      roulette: buildRouletteSnapshot(),
      duels: duelsCache,
      tournaments: tourns,
      feed: (feedRes.data ?? []).map((r) => mapFeedRow(r as Record<string, unknown>)),
      chat: (chatRes.data ?? []).reverse().map((r) => mapChatRow(r as Record<string, unknown>)),
    });
  })();

  dbChannel = sb()
    .channel('stack:db')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (p) => {
      localEmit('chat:message', mapChatRow(p.new as Record<string, unknown>));
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bets' }, (p) => {
      localEmit('feed:item', mapFeedRow(p.new as Record<string, unknown>));
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'duels' }, (p) => {
      const row = (p.new ?? p.old) as Record<string, unknown> | undefined;
      if (!row?.id) return;
      const id = String(row.id);
      if (p.eventType === 'DELETE' || String(row.status) === 'cancelled') {
        duelsCache = duelsCache.filter((d) => d.id !== id);
      } else {
        const mapped = mapDuelRow(row);
        const idx = duelsCache.findIndex((d) => d.id === id);
        if (idx >= 0) {
          duelsCache = [...duelsCache];
          duelsCache[idx] = mapped;
        } else {
          duelsCache = [mapped, ...duelsCache].slice(0, 25);
        }
      }
      localEmit('duels:update', duelsCache);
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tournaments' }, () => {
      void fetchTournaments().then((t) => localEmit('tournaments:update', t));
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tournament_participants' }, (p) => {
      const row = (p.new ?? p.old) as Record<string, unknown> | undefined;
      // Ignore echoed writes from our own rapid tournament bets
      if (row && String(row.user_id) === currentUserId && isWriteBusy()) return;
      void fetchTournaments().then((t) => {
        localEmit('tournaments:update', t);
        if (currentUserId && row && String(row.user_id) === currentUserId && currentUserCache) {
          const activeT = t.find((x) => x.id === currentUserCache!.activeTournamentId && x.status === 'running');
          const tp = activeT?.participants.find((pt) => pt.userId === currentUserId);
          if (activeT && tp) {
            currentUserCache = { ...currentUserCache, balance: tp.balance, tournamentBalance: tp.balance };
            localEmit('user:update', { ...currentUserCache });
          }
        }
      });
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'round_bets' }, (p) => {
      const row = (p.new ?? p.old) as Record<string, unknown> | undefined;
      if (!row?.game) return;
      const game = String(row.game);
      const rid = Number(row.round_id);
      if (game === 'crash' && rid === getSyncedCrashClock().roundId) {
        if (String(row.user_id) === currentUserId && p.eventType === 'INSERT' && crashBetsCache.some((b) => b.userId === currentUserId)) {
          return;
        }
        const entry: CrashPlayerBet = {
          userId: String(row.user_id),
          displayName: String(row.display_name),
          avatarColor: String(row.avatar_color),
          amount: Number(row.amount),
          autoCashout: row.auto_cashout === null ? null : Number(row.auto_cashout),
          cashedOutAt: row.cashed_out_at === null ? null : Number(row.cashed_out_at),
          payout: Number(row.payout),
        };
        const idx = crashBetsCache.findIndex((b) => b.userId === entry.userId);
        crashRoundLoaded = rid;
        if (p.eventType === 'DELETE') {
          crashBetsCache = crashBetsCache.filter((b) => b.userId !== entry.userId);
        } else if (idx >= 0) {
          crashBetsCache = [...crashBetsCache];
          crashBetsCache[idx] = entry;
        } else {
          crashBetsCache = [...crashBetsCache, entry];
        }
        if (currentGame === 'crash' || currentGame === 'lobby') {
          localEmit('crash:state', buildCrashSnapshot());
        }
      } else if (game === 'roulette' && rid === getSyncedRouletteClock().roundId) {
        const entryId = String(row.id);
        if (String(row.user_id) === currentUserId && p.eventType === 'INSERT' && rouletteBetsCache.some((b) => b.id === entryId)) {
          return;
        }
        const entry: RouletteBetEntry = {
          id: entryId,
          userId: String(row.user_id),
          displayName: String(row.display_name),
          avatarColor: String(row.avatar_color),
          type: String(row.bet_type) as RouletteBetType,
          value: row.bet_value === null ? undefined : Number(row.bet_value),
          amount: Number(row.amount),
          payout: Number(row.payout),
        };
        rouletteRoundLoaded = rid;
        const idx = rouletteBetsCache.findIndex((b) => b.id === entryId);
        if (p.eventType === 'DELETE') {
          rouletteBetsCache = rouletteBetsCache.filter((b) => b.id !== entryId);
        } else if (idx >= 0) {
          rouletteBetsCache = [...rouletteBetsCache];
          rouletteBetsCache[idx] = entry;
        } else {
          rouletteBetsCache = [...rouletteBetsCache, entry];
        }
        if (currentGame === 'roulette' || currentGame === 'lobby') {
          localEmit('roulette:state', buildRouletteSnapshot());
        }
      }
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'users' }, (p) => {
      const row = p.new as Record<string, unknown>;
      if (!currentUserId || String(row.id) !== currentUserId) return;
      // Ignore echoed updates triggered by our own pending/in-flight writes!
      if (isWriteBusy()) return;
      const mapped = mapUserRowSync(row);
      currentUserCache = mapped;
      localEmit('user:update', mapped);
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'economy_settings' }, (p) => {
      const d = p.new as Record<string, unknown>;
      economyCache = {
        startingBalance: Number(d.starting_balance ?? DEFAULT_ECONOMY.startingBalance),
        dailyBonusAmount: Number(d.daily_bonus_amount ?? DEFAULT_ECONOMY.dailyBonusAmount),
        dailyBonusHours: Number(d.daily_bonus_hours ?? DEFAULT_ECONOMY.dailyBonusHours),
        brokeReloadAmount: Number(d.broke_reload_amount ?? DEFAULT_ECONOMY.brokeReloadAmount),
      };
      economyFetchedAt = Date.now();
    })
    .subscribe();

  broadcastChannel = sb()
    .channel('stack:events', { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'plinko:drop' }, ({ payload }) => localEmit('plinko:drop', payload))
    .on('broadcast', { event: 'toast:bigwin' }, ({ payload }) => localEmit('toast:bigwin', payload))
    .on('broadcast', { event: 'toast:duel' }, ({ payload }) => localEmit('toast:duel', payload))
    .on('broadcast', { event: 'toast:tip' }, ({ payload }) => {
      if ((payload as { toUserId?: string }).toUserId === currentUserId) localEmit('toast:tip', payload);
    })
    .on('broadcast', { event: 'toast:tournament_end' }, ({ payload }) => localEmit('toast:tournament_end', payload))
    .on('broadcast', { event: 'chat:cleared' }, () => localEmit('chat:cleared'))
    .subscribe();

  presenceChannel = sb().channel('stack:presence', { config: { presence: { key: currentUserId ?? 'anon' } } });
  presenceActive = typeof document === 'undefined' || document.visibilityState !== 'hidden';
  lastInteractionAt = Date.now();
  const emitPresence = () => localEmit('presence:update', getOnlinePlayers());
  presenceChannel
    .on('presence', { event: 'sync' }, emitPresence)
    .on('presence', { event: 'join' }, emitPresence)
    .on('presence', { event: 'leave' }, emitPresence)
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') trackPresence();
    });

  if (presenceHeartbeatTimer) window.clearInterval(presenceHeartbeatTimer);
  presenceHeartbeatTimer = window.setInterval(() => {
    if (isPresenceTracked && presenceActive && document.visibilityState === 'visible') {
      trackPresence();
    }
    emitPresence();
  }, 25_000);

  // Pure RAM clock tick every 300ms (0 network requests!)
  syncTimer = window.setInterval(runSyncedClockTick, 300);

  return supabaseSocketShim;
}

export function disconnectSupabaseSocket() {
  if (hasPendingWork()) void flushPendingWrites();
  untrackPresence();
  if (dbChannel) void sb().removeChannel(dbChannel);
  if (broadcastChannel) void sb().removeChannel(broadcastChannel);
  if (presenceChannel) void sb().removeChannel(presenceChannel);
  if (syncTimer) window.clearInterval(syncTimer);
  if (presenceHeartbeatTimer) window.clearInterval(presenceHeartbeatTimer);
  dbChannel = broadcastChannel = presenceChannel = null;
  syncTimer = presenceHeartbeatTimer = null;
  remotePresenceBeat.clear();
}

// ---------- API Adapter (0ms optimistic instant & turn-based games!) ----------
export const supabaseApi = {
  getConfig: async (): Promise<AppConfig> => {
    const eco = await fetchEconomy();
    return {
      allowDevAuth: true, // Telegram Web fallback only; admin stays strictly locked to verified tgId
      hasTelegramBot: true,
      adminPinEnabled: false,
      ...eco,
    };
  },

  authTelegram: async () => {
    let tgUser = window.Telegram?.WebApp?.initDataUnsafe?.user ?? null;
    if (!tgUser?.id) {
      try {
        const hash = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : window.location.hash;
        const raw =
          window.Telegram?.WebApp?.initData ||
          new URLSearchParams(hash).get('tgWebAppData') ||
          new URLSearchParams(window.location.search).get('tgWebAppData') ||
          '';
        if (raw) {
          const uStr = new URLSearchParams(raw).get('user');
          if (uStr) {
            const parsed = JSON.parse(uStr) as { id?: number; first_name?: string; last_name?: string; username?: string };
            if (parsed?.id) tgUser = { id: parsed.id, first_name: parsed.first_name, last_name: parsed.last_name, username: parsed.username };
          }
        }
      } catch {
        // ignore
      }
    }
    if (!tgUser?.id) throw new Error('Telegram не передал профиль пользователя. Откройте бота через кнопку «Лудить» заново.');
    const tgId = String(tgUser.id);
    const displayName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').trim() || tgUser.username || `Игрок ${tgId.slice(-4)}`;
    const username = tgUser.username ? `@${tgUser.username}` : `id${tgId.slice(-5)}`;
    const { data: existing, error: selErr } = await sb().from('users').select('*').eq('tg_id', tgId).maybeSingle();
    if (selErr) throw new Error(`Ошибка базы: ${selErr.message}`);
    let userRow: Record<string, unknown>;
    if (existing) {
      const { data: updated, error: updErr } = await sb()
        .from('users')
        .update({ username, display_name: displayName, last_seen_at: Date.now() })
        .eq('id', String(existing.id))
        .select('*')
        .single();
      if (updErr || !updated) throw new Error(`Ошибка обновления: ${updErr?.message ?? 'unknown'}`);
      userRow = updated as Record<string, unknown>;
    } else {
      const id = uid('u');
      const eco = await fetchEconomy();
      const { data: inserted, error: insErr } = await sb()
        .from('users')
        .insert({
          id, tg_id: tgId, username, display_name: displayName, avatar_color: pickColor(tgId),
          balance: eco.startingBalance, last_seen_at: Date.now(), created_at: Date.now(),
        })
        .select('*')
        .single();
      if (insErr || !inserted) throw new Error(`Ошибка создания профиля: ${insErr?.message ?? 'unknown'}`);
      userRow = inserted as Record<string, unknown>;
    }
    currentUserId = String(userRow.id);
    const user = await mapUserRow(userRow);
    currentUserCache = user;
    return { token: `sb:${currentUserId}`, user };
  },

  authDev: async (name: string) => {
    const clean = name.trim().slice(0, 22);
    if (clean.length < 2) throw new Error('Минимум 2 символа');
    const key = clean.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '_') || 'guest';
    const id = `dev_${key}`;
    const { data: existing, error: selErr } = await sb().from('users').select('*').eq('id', id).maybeSingle();
    if (selErr) throw new Error(`Ошибка базы: ${selErr.message}`);
    let userRow: Record<string, unknown>;
    if (!existing) {
      const eco = await fetchEconomy();
      const { data: inserted, error: insErr } = await sb()
        .from('users')
        .insert({
          id, tg_id: null, username: `@${key}`, display_name: clean, avatar_color: pickColor(key),
          balance: eco.startingBalance, last_seen_at: Date.now(), created_at: Date.now(),
        })
        .select('*')
        .single();
      if (insErr || !inserted) throw new Error(`Ошибка создания: ${insErr?.message ?? 'unknown'}`);
      userRow = inserted as Record<string, unknown>;
    } else {
      userRow = existing as Record<string, unknown>;
    }
    currentUserId = id;
    const user = await mapUserRow(userRow);
    currentUserCache = user;
    return { token: `sb:${id}`, user };
  },

  getMe: async (tokenOverride?: string | null) => {
    if (!currentUserId && tokenOverride?.startsWith('sb:')) currentUserId = tokenOverride.slice(3);
    if (!currentUserId) throw new Error('Требуется вход');
    const [user, betsRes] = await Promise.all([
      currentUserCache ? Promise.resolve(currentUserCache) : fetchUser(currentUserId),
      sb().from('bets').select('*').eq('user_id', currentUserId).order('created_at', { ascending: false }).limit(25),
    ]);
    return {
      user,
      recentBets: (betsRes.data ?? []).map((r) => mapFeedRow(r as Record<string, unknown>)),
      minesState: getMinesState(),
      blackjackState: getBjState(),
      towerState: getTowerState(),
      hiloState: getHiLoState(),
    };
  },

  claimBonus: async () => {
    await flushPendingWrites();
    const [eco, u] = await Promise.all([fetchEconomy(), fetchUser(currentUserId!)]);
    const nextAt = u.lastBonusAt + eco.dailyBonusHours * 3600 * 1000;
    if (Date.now() < nextAt) throw new Error('Бонус пока недоступен');
    await Promise.all([
      creditMainRpc(u.id, eco.dailyBonusAmount),
      sb().from('users').update({ last_bonus_at: Date.now() }).eq('id', u.id),
    ]);
    const updated = await fetchUser(u.id);
    return { ok: true as const, amount: eco.dailyBonusAmount, balance: updated.mainBalance, user: updated };
  },

  brokeReload: async () => {
    await flushPendingWrites();
    const [eco, u] = await Promise.all([fetchEconomy(), fetchUser(currentUserId!)]);
    if (u.mainBalance >= 100) throw new Error('Доступно при основном балансе меньше 100 ◈');
    await sb().from('users').update({ balance: eco.brokeReloadAmount }).eq('id', u.id);
    const updated = await fetchUser(u.id);
    return { ok: true as const, amount: eco.brokeReloadAmount - u.mainBalance, balance: eco.brokeReloadAmount, user: updated };
  },

  transfer: async (toUserId: string, amount: number, note?: string) => {
    await flushPendingWrites();
    const { data } = await sb().rpc('transfer_chips', {
      p_from_id: currentUserId!, p_to_id: toUserId, p_amount: Math.round(amount), p_note: note ?? null,
    });
    if (!data) throw new Error('Недостаточно фишек или неверный перевод');
    const [updated, to] = await Promise.all([fetchUser(currentUserId!), fetchUser(toUserId)]);
    broadcastEvent('toast:tip', { toUserId, fromName: updated.displayName, amount: Math.round(amount), note });
    void pushSystemChat(`${updated.displayName} перевёл ${Math.round(amount).toLocaleString('ru-RU')} ◈ → ${to.displayName}`);
    return { ok: true as const, user: updated };
  },

  getUsers: async () => {
    if (!tournamentsLoaded) await fetchTournaments();
    const { data } = await sb().from('users').select('*').order('balance', { ascending: false }).limit(100);
    return { users: (data ?? []).map((r) => mapUserRowSync(r as Record<string, unknown>)) };
  },

  getLeaderboard: async (sort: 'balance' | 'profit' | 'biggestWin' | 'wagered') => {
    if (!tournamentsLoaded) await fetchTournaments();
    const { data } = await sb().from('users').select('*').limit(100);
    const users = (data ?? []).map((r) => mapUserRowSync(r as Record<string, unknown>));
    users.sort((a, b) => {
      if (sort === 'profit') return (b.won - b.wagered) - (a.won - a.wagered);
      if (sort === 'biggestWin') return b.biggestWin - a.biggestWin;
      if (sort === 'wagered') return b.wagered - a.wagered;
      return b.mainBalance - a.mainBalance;
    });
    return { users: users.slice(0, 30) };
  },

  getFeed: async () => {
    const { data } = await sb().from('bets').select('*').order('created_at', { ascending: false }).limit(40);
    return { items: (data ?? []).map((r) => mapFeedRow(r as Record<string, unknown>)) };
  },

  getChat: async () => {
    const { data } = await sb().from('chat_messages').select('*').order('created_at', { ascending: false }).limit(60);
    return { messages: (data ?? []).reverse().map((r) => mapChatRow(r as Record<string, unknown>)) };
  },

  getFair: async () => {
    const { data } = await sb().from('fair_logs').select('*').order('created_at', { ascending: false }).limit(40);
    const records: FairRecord[] = (data ?? []).map((r) => ({
      id: String(r.id), game: String(r.game) as GameId, roundRef: String(r.round_ref),
      serverSeedHash: String(r.server_seed_hash), serverSeed: String(r.server_seed),
      clientSeed: String(r.client_seed), nonce: Number(r.nonce), outcome: String(r.outcome), createdAt: Number(r.created_at),
    }));
    return { records };
  },

  // Mines (0ms!)
  minesState: async () => getMinesState(),
  minesStart: async (bet: number, minesCount: number) => {
    const u = applyOptimisticDebit(bet);
    const positions = Array.from({ length: 25 }, (_, i) => i);
    for (let i = positions.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [positions[i], positions[j]] = [positions[j], positions[i]];
    }
    const seed = randHex(16);
    minesMem = {
      gameId: uid('mn'), bet: Math.round(bet), minesCount,
      minePositions: positions.slice(0, minesCount), revealed: [],
      status: 'playing', payout: 0, seed, hash: fastHash(seed),
    };
    return { state: getMinesState(), user: u };
  },
  minesReveal: async (tileIndex: number) => {
    if (!minesMem || minesMem.status !== 'playing') throw new Error('Нет активной игры');
    if (minesMem.minePositions.includes(tileIndex)) {
      minesMem.status = 'lost';
      minesMem.revealed.push(tileIndex);
      const u = applyOptimisticSettle({
        game: 'mines', bet: minesMem.bet, payout: 0, multiplier: 0,
        meta: `${minesMem.minesCount} мин • взрыв`, seed: minesMem.seed, hash: minesMem.hash, roundRef: minesMem.gameId,
      });
      return { state: getMinesState(), hitMine: true, user: u };
    }
    minesMem.revealed.push(tileIndex);
    if (minesMem.revealed.length >= 25 - minesMem.minesCount) {
      const m = minesMult(minesMem.revealed.length, minesMem.minesCount);
      const p = Math.round(minesMem.bet * m);
      minesMem.status = 'won';
      minesMem.payout = p;
      const u = applyOptimisticSettle({
        game: 'mines', bet: minesMem.bet, payout: p, multiplier: m,
        meta: `${minesMem.minesCount} мин • чисто`, creditPayout: true, seed: minesMem.seed, hash: minesMem.hash, roundRef: minesMem.gameId,
      });
      return { state: getMinesState(), hitMine: false, user: u };
    }
    return { state: getMinesState(), hitMine: false };
  },
  minesCashout: async () => {
    if (!minesMem || minesMem.status !== 'playing' || minesMem.revealed.length === 0) throw new Error('Откройте клетку');
    const m = minesMult(minesMem.revealed.length, minesMem.minesCount);
    const p = Math.round(minesMem.bet * m);
    minesMem.status = 'won';
    minesMem.payout = p;
    const u = applyOptimisticSettle({
      game: 'mines', bet: minesMem.bet, payout: p, multiplier: m,
      meta: `${minesMem.minesCount} мин • ${minesMem.revealed.length} алм.`, creditPayout: true, seed: minesMem.seed, hash: minesMem.hash, roundRef: minesMem.gameId,
    });
    return { state: getMinesState(), user: u };
  },

  // Plinko
  plinkoDrop: async (bet: number, rows: PlinkoRows, risk: PlinkoRisk) => {
    const { result, user } = plinkoDropInstant(bet, rows, risk);
    return { result, user };
  },

  // Blackjack (0ms!)
  bjState: async () => getBjState(),
  bjDeal: async (bet: number) => {
    const uAfterDebit = applyOptimisticDebit(bet);
    const deck = freshShuffledDeck();
    const seed = randHex(16);
    bjMem = {
      gameId: uid('bj'), bet: Math.round(bet), deck,
      playerCards: [deck.pop()!, deck.pop()!], dealerCards: [deck.pop()!, deck.pop()!],
      status: 'playing', payout: 0, seed, hash: fastHash(seed),
    };
    const pt = bjHandTotal(bjMem.playerCards);
    const dt = bjHandTotal(bjMem.dealerCards);
    if (pt === 21 || dt === 21) {
      const status = pt === 21 && dt === 21 ? 'push' : pt === 21 ? 'blackjack' : 'lose';
      const payout = status === 'blackjack' ? Math.round(bjMem.bet * 2.5) : status === 'push' ? bjMem.bet : 0;
      bjMem.status = status;
      bjMem.payout = payout;
      const u = applyOptimisticSettle({
        game: 'blackjack', bet: bjMem.bet, payout, multiplier: payout / bjMem.bet,
        meta: status, creditPayout: true, seed, hash: bjMem.hash,
      });
      return { state: getBjState(), user: u };
    }
    return { state: getBjState(), user: uAfterDebit };
  },
  bjHit: async () => {
    if (!bjMem || bjMem.status !== 'playing') throw new Error('Нет раздачи');
    bjMem.playerCards.push(bjMem.deck.pop()!);
    const pt = bjHandTotal(bjMem.playerCards);
    if (pt > 21) {
      bjMem.status = 'bust';
      bjMem.payout = 0;
      const u = applyOptimisticSettle({
        game: 'blackjack', bet: bjMem.bet, payout: 0, multiplier: 0,
        meta: `Перебор ${pt}`, seed: bjMem.seed, hash: bjMem.hash,
      });
      return { state: getBjState(), user: u };
    }
    if (pt === 21) return supabaseApi.bjStand();
    return { state: getBjState() };
  },
  bjStand: async () => {
    if (!bjMem || bjMem.status !== 'playing') throw new Error('Нет раздачи');
    while (bjHandTotal(bjMem.dealerCards) < 17) bjMem.dealerCards.push(bjMem.deck.pop()!);
    const pt = bjHandTotal(bjMem.playerCards);
    const dt = bjHandTotal(bjMem.dealerCards);
    const status = dt > 21 || pt > dt ? 'win' : pt === dt ? 'push' : 'lose';
    const payout = status === 'win' ? bjMem.bet * 2 : status === 'push' ? bjMem.bet : 0;
    bjMem.status = status;
    bjMem.payout = payout;
    const u = applyOptimisticSettle({
      game: 'blackjack', bet: bjMem.bet, payout, multiplier: payout / bjMem.bet,
      meta: `${pt}:${dt}`, creditPayout: true, seed: bjMem.seed, hash: bjMem.hash,
    });
    return { state: getBjState(), user: u };
  },
  bjDouble: async () => {
    if (!bjMem || bjMem.status !== 'playing' || bjMem.playerCards.length !== 2) throw new Error('Недоступно');
    applyOptimisticDebit(bjMem.bet);
    bjMem.bet *= 2;
    bjMem.playerCards.push(bjMem.deck.pop()!);
    if (bjHandTotal(bjMem.playerCards) > 21) {
      bjMem.status = 'bust';
      bjMem.payout = 0;
      const u = applyOptimisticSettle({
        game: 'blackjack', bet: bjMem.bet, payout: 0, multiplier: 0,
        meta: 'Дабл • перебор', seed: bjMem.seed, hash: bjMem.hash,
      });
      return { state: getBjState(), user: u };
    }
    return supabaseApi.bjStand();
  },

  // Slots, Dice, Wheel, Cases, Keno (0ms!)
  slotsSpin: async (bet: number) =>
    applyOptimisticRound({
      bet,
      game: 'slots',
      roll: () => {
        const res = rollSlotsResult(Math.round(bet));
        return { result: res, payout: res.payout, multiplier: res.multiplier, seed: res.serverSeed, hash: res.serverSeedHash, roundRef: res.id };
      },
    }),
  diceRoll: async (bet: number, target: number, direction: 'over' | 'under') =>
    applyOptimisticRound({
      bet,
      game: 'dice',
      roll: () => {
        const res = rollDiceResult(Math.round(bet), target, direction);
        return {
          result: res, payout: res.payout, multiplier: res.multiplier,
          meta: `${direction === 'over' ? '>' : '<'} ${target} → ${res.roll}`,
          seed: res.serverSeed, hash: res.serverSeedHash, roundRef: res.id,
        };
      },
    }),
  wheelSpin: async (bet: number, segments: WheelSegments, risk: WheelRisk) =>
    applyOptimisticRound({
      bet,
      game: 'wheel',
      roll: () => {
        const res = rollWheelResult(Math.round(bet), segments, risk);
        return { result: res, payout: res.payout, multiplier: res.multiplier, seed: res.serverSeed, hash: res.serverSeedHash, roundRef: res.id };
      },
    }),
  casesList: async () => ({ cases: CLIENT_CASES }),
  caseOpen: async (caseId: CaseId) => {
    const def = CLIENT_CASES.find((c) => c.id === caseId)!;
    return applyOptimisticRound({
      bet: def.price,
      game: 'cases',
      roll: () => {
        const res = rollCaseResult(caseId);
        return {
          result: res, payout: res.payout, multiplier: res.winner.mult,
          meta: `${def.name} → ${res.winner.label}`,
          seed: res.serverSeed, hash: res.serverSeedHash, roundRef: res.id,
        };
      },
    });
  },
  kenoPlay: async (bet: number, picks: number[], risk: KenoRisk) =>
    applyOptimisticRound({
      bet,
      game: 'keno',
      roll: () => {
        const res = rollKenoResult(Math.round(bet), picks, risk);
        return {
          result: res, payout: res.payout, multiplier: res.multiplier,
          meta: `${res.hits.length}/${res.picks.length} совп.`,
          seed: res.serverSeed, hash: res.serverSeedHash, roundRef: res.id,
        };
      },
    }),

  // Tower (0ms!)
  towerState: async () => getTowerState(),
  towerStart: async (bet: number, difficulty: TowerDifficulty) => {
    const u = applyOptimisticDebit(bet);
    const c = TOWER_CFG[difficulty];
    const traps: number[][] = [];
    for (let r = 0; r < c.rows; r++) {
      const pool = Array.from({ length: c.cols }, (_, i) => i);
      const t: number[] = [];
      for (let k = 0; k < c.cols - c.safe; k++) t.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      traps.push(t);
    }
    const seed = randHex(16);
    towerMem = {
      gameId: uid('tw'), bet: Math.round(bet), difficulty,
      cols: c.cols, rows: c.rows, traps, picks: [],
      status: 'playing', payout: 0, seed, hash: fastHash(seed),
    };
    return { state: getTowerState(), user: u };
  },
  towerPick: async (col: number) => {
    if (!towerMem || towerMem.status !== 'playing') throw new Error('Нет игры');
    const row = towerMem.picks.length;
    towerMem.picks.push(col);
    if (towerMem.traps[row].includes(col)) {
      towerMem.status = 'lost';
      const u = applyOptimisticSettle({
        game: 'tower', bet: towerMem.bet, payout: 0, multiplier: 0,
        meta: `этаж ${row + 1}`, seed: towerMem.seed, hash: towerMem.hash,
      });
      return { state: getTowerState(), hitTrap: true, user: u };
    }
    if (towerMem.picks.length >= towerMem.rows) {
      const m = towerMult(towerMem.picks.length, towerMem.difficulty);
      const p = Math.round(towerMem.bet * m);
      towerMem.status = 'won';
      towerMem.payout = p;
      const u = applyOptimisticSettle({
        game: 'tower', bet: towerMem.bet, payout: p, multiplier: m,
        meta: 'Вершина', creditPayout: true, seed: towerMem.seed, hash: towerMem.hash,
      });
      return { state: getTowerState(), hitTrap: false, user: u };
    }
    return { state: getTowerState(), hitTrap: false };
  },
  towerCashout: async () => {
    if (!towerMem || towerMem.status !== 'playing' || towerMem.picks.length === 0) throw new Error('Выберите плиту');
    const m = towerMult(towerMem.picks.length, towerMem.difficulty);
    const p = Math.round(towerMem.bet * m);
    towerMem.status = 'won';
    towerMem.payout = p;
    const u = applyOptimisticSettle({
      game: 'tower', bet: towerMem.bet, payout: p, multiplier: m,
      meta: `этаж ${towerMem.picks.length}`, creditPayout: true, seed: towerMem.seed, hash: towerMem.hash,
    });
    return { state: getTowerState(), user: u };
  },

  // Hi-Lo (0ms!)
  hiloState: async () => getHiLoState(),
  hiloStart: async (bet: number) => {
    const u = applyOptimisticDebit(bet);
    const c = randomCard();
    const seed = randHex(16);
    hiloMem = {
      gameId: uid('hl'), bet: Math.round(bet), currentCard: c,
      history: [c], multiplier: 1, status: 'playing', payout: 0, seed, hash: fastHash(seed),
    };
    return { state: getHiLoState(), user: u };
  },
  hiloGuess: async (choice: 'higher' | 'lower') => {
    if (!hiloMem || hiloMem.status !== 'playing') throw new Error('Нет серии');
    const pv = cardRankVal(hiloMem.currentCard.rank);
    const odds = hiloOdds(hiloMem.currentCard.rank);
    const nc = randomCard();
    const nv = cardRankVal(nc.rank);
    const won = choice === 'higher' ? (pv === 1 ? nv > pv : nv >= pv) : (pv === 13 ? nv < pv : nv <= pv);
    hiloMem.currentCard = nc;
    hiloMem.history.push(nc);
    if (!won) {
      hiloMem.status = 'lost';
      const u = applyOptimisticSettle({
        game: 'hilo', bet: hiloMem.bet, payout: 0, multiplier: 0,
        seed: hiloMem.seed, hash: hiloMem.hash,
      });
      return { state: getHiLoState(), won: false, user: u };
    }
    hiloMem.multiplier = Math.min(500, hiloMem.multiplier * (choice === 'higher' ? odds.higherMult : odds.lowerMult));
    return { state: getHiLoState(), won: true };
  },
  hiloSkip: async () => {
    if (!hiloMem || hiloMem.status !== 'playing') throw new Error('Нет серии');
    const nc = randomCard();
    hiloMem.currentCard = nc;
    hiloMem.history.push(nc);
    return { state: getHiLoState() };
  },
  hiloCashout: async () => {
    if (!hiloMem || hiloMem.status !== 'playing' || hiloMem.multiplier <= 1) throw new Error('Угадайте карту');
    const m = Math.round(hiloMem.multiplier * 100) / 100;
    const p = Math.round(hiloMem.bet * m);
    hiloMem.status = 'won';
    hiloMem.payout = p;
    const u = applyOptimisticSettle({
      game: 'hilo', bet: hiloMem.bet, payout: p, multiplier: m,
      creditPayout: true, seed: hiloMem.seed, hash: hiloMem.hash,
    });
    return { state: getHiLoState(), user: u };
  },

  // Tournaments
  getTournaments: async () => ({ tournaments: await fetchTournaments() }),
  createTournament: async (data: { title?: string; durationMin: number; startBank: number; buyIn?: number }) => {
    await flushPendingWrites();
    const u = await fetchUser(currentUserId!);
    const buyIn = Math.max(0, Math.round(data.buyIn ?? 0));
    if (buyIn > 0) await debitRpc(u.id, buyIn, 'main');
    const id = uid('tr');
    const title = (data.title ?? '').trim().slice(0, 32) || `Гонка ${data.durationMin} мин`;
    await sb().from('tournaments').insert({
      id, title, host_id: u.id, host_name: u.displayName, duration_sec: data.durationMin * 60,
      start_bank: Math.round(data.startBank), buy_in: buyIn, prize_pool: buyIn, status: 'lobby', created_at: Date.now(),
    });
    await sb().from('tournament_participants').insert({
      tournament_id: id, user_id: u.id, display_name: u.displayName, avatar_color: u.avatarColor,
      balance: Math.round(data.startBank), joined_at: Date.now(),
    });
    void pushSystemChat(`${u.displayName} создал турнир «${title}» (${data.durationMin} мин, банк ${data.startBank.toLocaleString('ru-RU')} ◈)`);
    return { tournament: (await fetchTournaments()).find((x) => x.id === id)! };
  },
  joinTournament: async (id: string) => {
    await flushPendingWrites();
    const [u, list] = await Promise.all([fetchUser(currentUserId!), fetchTournaments()]);
    const t = list.find((x) => x.id === id);
    if (!t || t.status !== 'lobby') throw new Error('Лобби недоступно');
    if (t.buyIn > 0) {
      await debitRpc(u.id, t.buyIn, 'main');
      await sb().from('tournaments').update({ prize_pool: t.prizePool + t.buyIn }).eq('id', id);
    }
    await sb().from('tournament_participants').insert({
      tournament_id: id, user_id: u.id, display_name: u.displayName, avatar_color: u.avatarColor,
      balance: t.startBank, joined_at: Date.now(),
    });
    return { ok: true as const };
  },
  leaveTournament: async (id: string) => {
    await flushPendingWrites();
    const t = (await fetchTournaments()).find((x) => x.id === id);
    if (!t || t.status !== 'lobby') throw new Error('Нельзя выйти');
    if (t.buyIn > 0) {
      await creditMainRpc(currentUserId!, t.buyIn);
      await sb().from('tournaments').update({ prize_pool: Math.max(0, t.prizePool - t.buyIn) }).eq('id', id);
    }
    await sb().from('tournament_participants').delete().eq('tournament_id', id).eq('user_id', currentUserId!);
    return { ok: true as const };
  },
  startTournament: async (id: string) => {
    await flushPendingWrites();
    const t = (await fetchTournaments()).find((x) => x.id === id);
    if (!t || t.status !== 'lobby') throw new Error('Нельзя запустить');
    const now = Date.now();
    await sb().from('tournaments').update({ status: 'running', started_at: now, ends_at: now + t.durationSec * 1000 }).eq('id', id);
    await Promise.all(
      t.participants.map((p) => sb().from('users').update({ active_tournament_id: id }).eq('id', p.userId))
    );
    await fetchTournaments();
    if (currentUserId && t.participants.some((p) => p.userId === currentUserId)) {
      localEmit('user:update', await fetchUser(currentUserId));
    }
    void pushSystemChat(`Турнир «${t.title}» стартовал! Удачи всем!`);
    return { ok: true as const };
  },
  cancelTournament: async (id: string) => {
    await flushPendingWrites();
    const t = (await fetchTournaments()).find((x) => x.id === id);
    if (!t) throw new Error('Не найден');
    if (t.buyIn > 0) {
      await Promise.all(t.participants.map((p) => creditMainRpc(p.userId, t.buyIn)));
    }
    await Promise.all([
      sb().from('tournaments').update({ status: 'cancelled' }).eq('id', id),
      sb().from('users').update({ active_tournament_id: null }).eq('active_tournament_id', id),
    ]);
    await fetchTournaments();
    return { ok: true as const };
  },
  switchTournamentWallet: async (tournamentId: string | null) => {
    await flushPendingWrites();
    await sb().from('users').update({ active_tournament_id: tournamentId }).eq('id', currentUserId!);
    await fetchTournaments();
    return { user: await fetchUser(currentUserId!) };
  },

  // Admin Panel (strictly owner TG ID)
  adminOverview: async (): Promise<AdminOverview> => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    await flushPendingWrites();
    const [usersRes, tourns, economy, logsRes] = await Promise.all([
      sb().from('users').select('*').order('balance', { ascending: false }).limit(100),
      fetchTournaments(),
      fetchEconomy(true),
      sb().from('admin_logs').select('*').order('created_at', { ascending: false }).limit(40),
    ]);
    const users = (usersRes.data ?? []).map((r) => mapUserRowSync(r as Record<string, unknown>));
    const onlineIds = getOnlinePlayers().map((p) => p.id);
    const logs: AdminLogEntry[] = (logsRes.data ?? []).map((l) => ({
      id: String(l.id), actor: String(l.actor), action: String(l.action),
      target: String(l.target), details: String(l.details), createdAt: Number(l.created_at),
    }));
    return {
      summary: {
        totalUsers: users.length,
        totalBalance: users.reduce((a, b) => a + b.mainBalance, 0),
        totalWagered: users.reduce((a, b) => a + b.wagered, 0),
        totalBets: users.reduce((a, b) => a + b.gamesPlayed, 0),
        bannedCount: users.filter((u) => u.isBanned).length,
      },
      onlineCount: onlineIds.length,
      onlineIds,
      users,
      tournaments: tourns,
      economy,
      logs,
    };
  },
  adminBalance: async (userId: string, mode: 'add' | 'sub' | 'set', amount: number) => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    await flushPendingWrites();
    const target = await fetchUser(userId);
    const amt = Math.round(amount);
    const next = mode === 'add' ? target.mainBalance + amt : mode === 'sub' ? Math.max(0, target.mainBalance - amt) : Math.max(0, amt);
    await Promise.all([
      sb().from('users').update({ balance: next }).eq('id', userId),
      sb().from('admin_logs').insert({ id: uid('al'), actor: currentUserCache.displayName, action: 'balance', target: target.displayName, details: `${mode} ${amt}`, created_at: Date.now() }),
    ]);
    broadcastEvent('toast:tip', { toUserId: userId, fromName: 'Администрация', amount: mode === 'sub' ? -amt : amt });
    return { user: await fetchUser(userId) };
  },
  adminResetUser: async (userId: string) => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    await flushPendingWrites();
    const eco = await fetchEconomy();
    await sb().from('users').update({ balance: eco.startingBalance, wagered: 0, won: 0, games_played: 0, biggest_win: 0, biggest_mult: 0 }).eq('id', userId);
    return { user: await fetchUser(userId) };
  },
  adminSetFlags: async (userId: string, flags: { banned?: boolean; muted?: boolean }) => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    const patch: Record<string, boolean> = {};
    if (typeof flags.banned === 'boolean') patch.is_banned = flags.banned;
    if (typeof flags.muted === 'boolean') patch.is_muted = flags.muted;
    await sb().from('users').update(patch).eq('id', userId);
    return { user: await fetchUser(userId) };
  },
  adminRain: async (amount: number, scope: 'all' | 'online', note?: string) => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    await flushPendingWrites();
    const amt = Math.round(amount);
    const { data: users } = await sb().from('users').select('id');
    const onlineIds = new Set(getOnlinePlayers().map((p) => p.id));
    const targets = (users ?? []).filter((u) => scope === 'all' || onlineIds.has(String(u.id)));
    await Promise.all(
      targets.map(async (t) => {
        await creditMainRpc(String(t.id), amt);
        broadcastEvent('toast:tip', { toUserId: String(t.id), fromName: 'Раздача клуба', amount: amt, note });
      })
    );
    void pushSystemChat(`Раздача от владельца: +${amt.toLocaleString('ru-RU')} ◈ × ${targets.length} чел.`);
    return { ok: true as const, count: targets.length };
  },
  adminAnnounce: async (text: string) => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    await pushSystemChat(`[ADMIN] ${text}`);
    return { ok: true as const };
  },
  adminClearChat: async () => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    await sb().from('chat_messages').delete().neq('id', '');
    broadcastEvent('chat:cleared', {});
    return { ok: true as const };
  },
  adminSaveEconomy: async (patch: Partial<EconomySettings>) => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    const dbPatch: Record<string, number> = { updated_at: Date.now() };
    if (patch.startingBalance !== undefined) dbPatch.starting_balance = Math.round(patch.startingBalance);
    if (patch.dailyBonusAmount !== undefined) dbPatch.daily_bonus_amount = Math.round(patch.dailyBonusAmount);
    if (patch.dailyBonusHours !== undefined) dbPatch.daily_bonus_hours = Math.max(1, Math.round(patch.dailyBonusHours));
    if (patch.brokeReloadAmount !== undefined) dbPatch.broke_reload_amount = Math.round(patch.brokeReloadAmount);
    await sb().from('economy_settings').update(dbPatch).eq('id', 1);
    return { economy: await fetchEconomy(true) };
  },
  adminTournamentAction: async (id: string, action: 'start' | 'finish' | 'cancel') => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    if (action === 'start') await supabaseApi.startTournament(id);
    else if (action === 'finish') await finishTournament(id);
    else await supabaseApi.cancelTournament(id);
    return { ok: true as const };
  },
};
