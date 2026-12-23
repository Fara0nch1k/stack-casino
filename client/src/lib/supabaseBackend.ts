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
  cardRankVal,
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
      realtime: { params: { eventsPerSecond: 10 } },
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

// Local session cache
let currentUserId: string | null = null;
let currentUserCache: PublicUser | null = null;
let currentGame: GameId = 'lobby';

// Active single-player sessions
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

// Serialized background queue for rapid Plinko waterfall drops
let plinkoCommitChain: Promise<void> = Promise.resolve();
let pendingPlinkoReserve = 0;

export function plinkoDropInstant(bet: number, rows: PlinkoRows, risk: PlinkoRisk) {
  if (!currentUserId || !currentUserCache) throw new Error('Требуется вход');
  if (currentUserCache.isBanned) throw new Error('Аккаунт заблокирован');
  const amt = Math.round(bet);
  if (amt < 10 || amt > currentUserCache.balance - pendingPlinkoReserve) {
    throw new Error('Недостаточно фишек');
  }
  const uSnap = { ...currentUserCache };
  const result = rollPlinkoResult(uSnap, amt, rows, risk);
  pendingPlinkoReserve += amt;
  broadcastEvent('plinko:drop', result);

  const commit = new Promise<PublicUser>((resolve, reject) => {
    plinkoCommitChain = plinkoCommitChain
      .then(async () => {
        try {
          await debit(uSnap.id, amt);
          const uAfter = await settleBet({
            user: uSnap,
            game: 'plinko',
            bet: result.bet,
            payout: result.payout,
            multiplier: result.multiplier,
            meta: `${rows}р • ${risk}`,
            creditPayout: true,
            seed: result.serverSeed,
            hash: result.serverSeedHash,
            roundRef: result.id,
          });
          resolve(uAfter);
        } catch (err) {
          reject(err);
        } finally {
          pendingPlinkoReserve = Math.max(0, pendingPlinkoReserve - amt);
        }
      })
      .catch(() => {
        pendingPlinkoReserve = Math.max(0, pendingPlinkoReserve - amt);
      });
  });

  return { result, commit };
}

// Track settled rounds so we never double-pay on client ticks
const settledCrashRounds = new Set<number>();
const settledRouletteRounds = new Set<number>();

// ---------- Mappers ----------
async function mapUserRow(row: Record<string, unknown>): Promise<PublicUser> {
  const id = String(row.id);
  const tgId = row.tg_id ? String(row.tg_id) : null;
  const mainBalance = Number(row.balance);
  let activeTid: string | null = row.active_tournament_id ? String(row.active_tournament_id) : null;
  let tBal: number | null = null;

  if (activeTid) {
    const { data: tRow } = await sb()
      .from('tournaments')
      .select('status')
      .eq('id', activeTid)
      .maybeSingle();
    if (tRow && tRow.status === 'running') {
      const { data: tp } = await sb()
        .from('tournament_participants')
        .select('balance')
        .eq('tournament_id', activeTid)
        .eq('user_id', id)
        .maybeSingle();
      if (tp) tBal = Number(tp.balance);
      else activeTid = null;
    } else {
      activeTid = null;
    }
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

async function fetchEconomy(): Promise<EconomySettings> {
  const { data } = await sb().from('economy_settings').select('*').eq('id', 1).maybeSingle();
  return {
    startingBalance: Number(data?.starting_balance ?? 10000),
    dailyBonusAmount: Number(data?.daily_bonus_amount ?? 2500),
    dailyBonusHours: Number(data?.daily_bonus_hours ?? 12),
    brokeReloadAmount: Number(data?.broke_reload_amount ?? 1000),
  };
}

async function debit(userId: string, amount: number, wallet: 'active' | 'main' = 'active'): Promise<number> {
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

async function creditMain(userId: string, delta: number): Promise<void> {
  if (Math.round(delta) === 0) return;
  await sb().rpc('adjust_main_balance', { p_user_id: userId, p_delta: Math.round(delta) });
}

async function settleBet(params: {
  user: PublicUser;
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
}): Promise<PublicUser> {
  const betAmt = Math.round(params.bet);
  const payAmt = Math.round(Math.max(0, params.payout));
  const mult = Math.round(params.multiplier * 100) / 100;
  const now = Date.now();
  const net = payAmt - betAmt;
  const useT = params.wallet !== 'main' && Boolean(params.user.activeTournamentId);

  if (useT && params.user.activeTournamentId) {
    const tid = params.user.activeTournamentId;
    const { data: tp } = await sb()
      .from('tournament_participants')
      .select('balance, won, games_played, biggest_win')
      .eq('tournament_id', tid)
      .eq('user_id', params.user.id)
      .single();
    if (tp) {
      await sb()
        .from('tournament_participants')
        .update({
          balance: Number(tp.balance) + (params.creditPayout ? payAmt : 0),
          won: Number(tp.won) + payAmt,
          games_played: Number(tp.games_played) + 1,
          biggest_win: Math.max(Number(tp.biggest_win), Math.max(0, net)),
        })
        .eq('tournament_id', tid)
        .eq('user_id', params.user.id);
    }
  } else {
    if (params.creditPayout && payAmt > 0) {
      await creditMain(params.user.id, payAmt);
    }
    const { data: ur } = await sb()
      .from('users')
      .select('won, games_played, biggest_win, biggest_mult')
      .eq('id', params.user.id)
      .single();
    if (ur) {
      await sb()
        .from('users')
        .update({
          won: Number(ur.won) + payAmt,
          games_played: Number(ur.games_played) + 1,
          biggest_win: Math.max(Number(ur.biggest_win), Math.max(0, net)),
          biggest_mult: payAmt > 0 ? Math.max(Number(ur.biggest_mult), mult) : Number(ur.biggest_mult),
          last_seen_at: now,
        })
        .eq('id', params.user.id);
    }
  }

  const taggedMeta = useT ? `[Турнир] ${params.meta ?? ''}`.trim() : params.meta ?? null;
  const feedId = uid('b');
  await sb().from('bets').insert({
    id: feedId,
    user_id: params.user.id,
    display_name: params.user.displayName,
    avatar_color: params.user.avatarColor,
    game: params.game,
    bet: betAmt,
    payout: payAmt,
    multiplier: mult,
    meta: taggedMeta,
    created_at: now,
  });

  if (params.seed && params.hash) {
    await sb().from('fair_logs').insert({
      id: uid('f'),
      game: params.game,
      round_ref: params.roundRef ?? feedId,
      server_seed_hash: params.hash,
      server_seed: params.seed,
      client_seed: `${params.game}:${params.user.id}`,
      nonce: betAmt,
      outcome: params.outcome ?? `${mult}x`,
      created_at: now,
    });
  }

  const updated = await fetchUser(params.user.id);
  const feedItem: FeedItem = {
    id: feedId,
    userId: updated.id,
    displayName: updated.displayName,
    avatarColor: updated.avatarColor,
    game: params.game,
    bet: betAmt,
    payout: payAmt,
    multiplier: mult,
    isBig: payAmt >= betAmt * 5 || net >= 2500,
    meta: taggedMeta ?? undefined,
    createdAt: now,
  };
  if (feedItem.isBig) {
    broadcastEvent('toast:bigwin', feedItem);
  }
  return updated;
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
  if (!rows || rows.length === 0) return [];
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

  return rows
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
}

async function finishTournament(tid: string): Promise<void> {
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
  for (let i = 0; i < ranked.length; i++) {
    const p = ranked[i];
    const prize = t.prizePool > 0 && i < shares.length ? Math.round(t.prizePool * shares[i]) : 0;
    await sb()
      .from('tournament_participants')
      .update({ rank: i + 1, prize_won: prize })
      .eq('tournament_id', tid)
      .eq('user_id', p.userId);
    if (prize > 0) await creditMain(p.userId, prize);
  }
  await sb().from('users').update({ active_tournament_id: null }).eq('active_tournament_id', tid);
  const updated = (await fetchTournaments()).find((x) => x.id === tid);
  if (updated) {
    broadcastEvent('toast:tournament_end', updated);
    const w = updated.participants[0];
    if (w) {
      await pushSystemChat(
        `Турнир «${t.title}» завершён! Победитель: ${w.displayName} (${w.profit >= 0 ? '+' : ''}${w.profit.toLocaleString('ru-RU')} ◈)`
      );
    }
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

// ---------- Realtime Socket Shim ----------
type Listener = (...args: unknown[]) => void;
const listeners = new Map<string, Set<Listener>>();
let dbChannel: RealtimeChannel | null = null;
let broadcastChannel: RealtimeChannel | null = null;
let presenceChannel: RealtimeChannel | null = null;
let syncTimer: number | null = null;

function localEmit(event: string, ...args: unknown[]) {
  listeners.get(event)?.forEach((fn) => fn(...args));
}

function broadcastEvent(event: string, payload: unknown) {
  localEmit(event, payload);
  void broadcastChannel?.send({ type: 'broadcast', event, payload });
}

async function fetchCrashSnapshot(): Promise<CrashSnapshot> {
  const clk = getSyncedCrashClock();
  const { data } = await sb()
    .from('round_bets')
    .select('*')
    .eq('game', 'crash')
    .eq('round_id', clk.roundId);
  const bets: CrashPlayerBet[] = (data ?? []).map((b) => ({
    userId: String(b.user_id),
    displayName: String(b.display_name),
    avatarColor: String(b.avatar_color),
    amount: Number(b.amount),
    autoCashout: b.auto_cashout === null ? null : Number(b.auto_cashout),
    cashedOutAt: b.cashed_out_at === null ? null : Number(b.cashed_out_at),
    payout: Number(b.payout),
  }));
  return {
    roundId: clk.roundId,
    phase: clk.phase,
    multiplier: clk.multiplier,
    crashPoint: clk.phase === 'crashed' ? clk.crashPoint : null,
    startsAt: clk.startsAt,
    elapsedMs: clk.elapsedMs,
    serverSeedHash: clk.serverSeedHash,
    lastServerSeed: clk.phase === 'crashed' ? clk.serverSeed : null,
    bets,
    history: getSyncedCrashHistory(clk.roundId),
  };
}

async function fetchRouletteSnapshot(): Promise<RouletteSnapshot> {
  const clk = getSyncedRouletteClock();
  const { data } = await sb()
    .from('round_bets')
    .select('*')
    .eq('game', 'roulette')
    .eq('round_id', clk.roundId);
  const bets: RouletteBetEntry[] = (data ?? []).map((b) => ({
    id: String(b.id),
    userId: String(b.user_id),
    displayName: String(b.display_name),
    avatarColor: String(b.avatar_color),
    type: String(b.bet_type) as RouletteBetType,
    value: b.bet_value === null ? undefined : Number(b.bet_value),
    amount: Number(b.amount),
    payout: Number(b.payout),
  }));
  return {
    roundId: clk.roundId,
    phase: clk.phase,
    phaseEndsAt: clk.phaseEndsAt,
    phaseDurationMs: clk.phaseDurationMs,
    resultNumber: clk.phase === 'betting' ? null : clk.resultNumber,
    resultColor: clk.phase === 'betting' ? null : clk.resultColor,
    serverSeedHash: clk.serverSeedHash,
    lastServerSeed: clk.phase === 'result' ? clk.serverSeed : null,
    bets,
    history: getSyncedRouletteHistory(clk.roundId),
    spinSeed: clk.spinSeed,
  };
}

function trackPresence() {
  if (!presenceChannel || !currentUserCache) return;
  void presenceChannel.track({
    id: currentUserCache.id,
    displayName: currentUserCache.displayName,
    username: currentUserCache.username,
    avatarColor: currentUserCache.avatarColor,
    balance: currentUserCache.balance,
    currentGame,
  });
}

async function runSyncedTick() {
  if (!currentUserId || !currentUserCache) return;
  const now = Date.now();
  const cClk = getSyncedCrashClock(now);
  if (cClk.phase === 'flying') {
    localEmit('crash:tick', { roundId: cClk.roundId, multiplier: cClk.multiplier, elapsedMs: cClk.elapsedMs });
    // Check own auto-cashout
    const { data: myBets } = await sb()
      .from('round_bets')
      .select('*')
      .eq('game', 'crash')
      .eq('round_id', cClk.roundId)
      .eq('user_id', currentUserId)
      .is('cashed_out_at', null);
    for (const mb of myBets ?? []) {
      const auto = mb.auto_cashout === null ? null : Number(mb.auto_cashout);
      if (auto && cClk.multiplier >= auto && auto < cClk.crashPoint) {
        const pay = Math.round(Number(mb.amount) * auto);
        const { data: upd } = await sb()
          .from('round_bets')
          .update({ cashed_out_at: auto, payout: pay })
          .eq('id', mb.id)
          .is('cashed_out_at', null)
          .select('id');
        if (upd && upd.length > 0) {
          const u = await settleBet({
            user: currentUserCache, game: 'crash', bet: Number(mb.amount), payout: pay,
            multiplier: auto, meta: `${auto.toFixed(2)}× (авто)`, creditPayout: true,
            seed: cClk.serverSeed, hash: cClk.serverSeedHash, roundRef: `#${cClk.roundId}`,
          });
          localEmit('user:update', u);
        }
      }
    }
  } else if (cClk.phase === 'crashed' && !settledCrashRounds.has(cClk.roundId)) {
    settledCrashRounds.add(cClk.roundId);
    const { data: lostBets } = await sb()
      .from('round_bets')
      .select('*')
      .eq('game', 'crash')
      .eq('round_id', cClk.roundId)
      .eq('user_id', currentUserId)
      .is('cashed_out_at', null);
    for (const lb of lostBets ?? []) {
      const u = await settleBet({
        user: currentUserCache, game: 'crash', bet: Number(lb.amount), payout: 0,
        multiplier: 0, meta: `Краш ${cClk.crashPoint.toFixed(2)}×`, creditPayout: false,
      });
      localEmit('user:update', u);
    }
  }
  localEmit('crash:state', await fetchCrashSnapshot());

  const rClk = getSyncedRouletteClock(now);
  if (rClk.phase === 'result' && !settledRouletteRounds.has(rClk.roundId)) {
    settledRouletteRounds.add(rClk.roundId);
    const { data: myRB } = await sb()
      .from('round_bets')
      .select('*')
      .eq('game', 'roulette')
      .eq('round_id', rClk.roundId)
      .eq('user_id', currentUserId);
    if (myRB && myRB.length > 0) {
      let totBet = 0;
      let totWin = 0;
      for (const b of myRB) {
        const amt = Number(b.amount);
        const w = evalRouletteBet(String(b.bet_type) as RouletteBetType, b.bet_value === null ? undefined : Number(b.bet_value), amt, rClk.resultNumber);
        totBet += amt;
        totWin += w;
      }
      const u = await settleBet({
        user: currentUserCache, game: 'roulette', bet: totBet, payout: totWin,
        multiplier: totBet > 0 ? totWin / totBet : 0,
        meta: `Сектор ${rClk.resultNumber} (${rouletteColor(rClk.resultNumber)})`,
        creditPayout: true, seed: rClk.serverSeed, hash: rClk.serverSeedHash, roundRef: `#${rClk.roundId}`,
      });
      localEmit('user:update', u);
    }
  }
  localEmit('roulette:state', await fetchRouletteSnapshot());

  // Check expired tournaments
  const { data: runningT } = await sb().from('tournaments').select('id, ends_at').eq('status', 'running');
  for (const t of runningT ?? []) {
    if (t.ends_at && now >= Number(t.ends_at)) {
      await finishTournament(String(t.id));
    }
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
      currentGame = args[0] as GameId;
      trackPresence();
      return;
    }
    if (!currentUserId || !currentUserCache) return;

    if (event === 'chat:send') {
      const text = String(args[0] ?? '').trim().slice(0, 220);
      if (!text) return ack?.({ ok: false, error: 'Пустое сообщение' });
      if (currentUserCache.isBanned || currentUserCache.isMuted) {
        return ack?.({ ok: false, error: currentUserCache.isBanned ? 'Аккаунт заблокирован' : 'Вам отключили чат' });
      }
      void sb().from('chat_messages').insert({
        id: uid('m'), user_id: currentUserCache.id, display_name: currentUserCache.displayName,
        avatar_color: currentUserCache.avatarColor, text, is_system: false, created_at: Date.now(),
      }).then(({ error }) => ack?.(error ? { ok: false, error: error.message } : { ok: true }));
      return;
    }

    if (event === 'crash:bet') {
      const p = args[0] as { amount: number; autoCashout?: number | null };
      const clk = getSyncedCrashClock();
      if (clk.phase !== 'waiting') return ack?.({ ok: false, error: 'Раунд уже идёт' });
      void (async () => {
        try {
          await debit(currentUserId!, p.amount);
          await sb().from('round_bets').insert({
            id: uid('cb'), game: 'crash', round_id: clk.roundId,
            user_id: currentUserCache!.id, display_name: currentUserCache!.displayName,
            avatar_color: currentUserCache!.avatarColor, amount: Math.round(p.amount),
            auto_cashout: p.autoCashout ?? null, cashed_out_at: null, payout: 0, created_at: Date.now(),
          });
          localEmit('user:update', await fetchUser(currentUserId!));
          localEmit('crash:state', await fetchCrashSnapshot());
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: (e as Error).message });
        }
      })();
      return;
    }

    if (event === 'crash:cashout') {
      const clk = getSyncedCrashClock();
      if (clk.phase !== 'flying') return ack?.({ ok: false, error: 'Раунд не активен' });
      void (async () => {
        const { data: bet } = await sb().from('round_bets').select('*')
          .eq('game', 'crash').eq('round_id', clk.roundId).eq('user_id', currentUserId!)
          .is('cashed_out_at', null).maybeSingle();
        if (!bet) return ack?.({ ok: false, error: 'Нет активной ставки' });
        const mult = Math.min(clk.crashPoint, clk.multiplier);
        if (mult >= clk.crashPoint) return ack?.({ ok: false, error: 'График уже упал' });
        const payout = Math.round(Number(bet.amount) * mult);
        await sb().from('round_bets').update({ cashed_out_at: mult, payout }).eq('id', bet.id);
        const u = await settleBet({
          user: currentUserCache!, game: 'crash', bet: Number(bet.amount), payout, multiplier: mult,
          meta: `${mult.toFixed(2)}×`, creditPayout: true, seed: clk.serverSeed, hash: clk.serverSeedHash,
        });
        localEmit('user:update', u);
        localEmit('crash:state', await fetchCrashSnapshot());
        ack?.({ ok: true, payout, multiplier: mult });
      })();
      return;
    }

    if (event === 'roulette:bet') {
      const p = args[0] as { type: RouletteBetType; amount: number; value?: number };
      const clk = getSyncedRouletteClock();
      if (clk.phase !== 'betting') return ack?.({ ok: false, error: 'Приём ставок закрыт' });
      void (async () => {
        try {
          await debit(currentUserId!, p.amount);
          await sb().from('round_bets').insert({
            id: uid('rb'), game: 'roulette', round_id: clk.roundId,
            user_id: currentUserCache!.id, display_name: currentUserCache!.displayName,
            avatar_color: currentUserCache!.avatarColor, bet_type: p.type,
            bet_value: p.type === 'straight' ? p.value ?? 0 : null,
            amount: Math.round(p.amount), created_at: Date.now(),
          });
          localEmit('user:update', await fetchUser(currentUserId!));
          localEmit('roulette:state', await fetchRouletteSnapshot());
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: (e as Error).message });
        }
      })();
      return;
    }

    if (event === 'duels:create') {
      const p = args[0] as { amount: number; side: 'heads' | 'tails' };
      void (async () => {
        try {
          const amt = Math.round(p.amount);
          if (amt < 50) throw new Error('Минимальная дуэль — 50 ◈');
          await debit(currentUserId!, amt, 'main');
          const seed = randHex(16);
          const duel: Record<string, unknown> = {
            id: uid('d'), creator_id: currentUserCache!.id, creator_name: currentUserCache!.displayName,
            creator_color: currentUserCache!.avatarColor, creator_side: p.side, amount: amt,
            status: 'open', server_seed_hash: fastHash(seed), server_seed: seed, created_at: Date.now(),
          };
          await sb().from('duels').insert(duel);
          localEmit('user:update', await fetchUser(currentUserId!));
          broadcastEvent('toast:duel', mapDuelRow(duel));
          await pushSystemChat(`${currentUserCache!.displayName} создал дуэль на ${amt.toLocaleString('ru-RU')} ◈`);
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
        const { data: d } = await sb().from('duels').select('*').eq('id', id).maybeSingle();
        if (!d || d.status !== 'open' || d.creator_id !== currentUserId) return ack?.({ ok: false, error: 'Нельзя отменить' });
        await sb().from('duels').update({ status: 'cancelled' }).eq('id', id);
        await creditMain(currentUserId!, Number(d.amount));
        localEmit('user:update', await fetchUser(currentUserId!));
        ack?.({ ok: true });
      })();
      return;
    }

    if (event === 'duels:join') {
      const id = String(args[0] ?? '');
      void (async () => {
        try {
          const { data: d } = await sb().from('duels').select('*').eq('id', id).maybeSingle();
          if (!d || d.status !== 'open') throw new Error('Дуэль уже занята');
          if (d.creator_id === currentUserId) throw new Error('Нельзя против себя');
          const amt = Number(d.amount);
          await debit(currentUserId!, amt, 'main');
          const resultSide = Math.random() < 0.5 ? 'heads' : 'tails';
          const creatorWon = resultSide === d.creator_side;
          const winnerId = creatorWon ? String(d.creator_id) : currentUserId!;
          const winnerName = creatorWon ? String(d.creator_name) : currentUserCache!.displayName;
          await sb().from('duels').update({
            status: 'flipping', opponent_id: currentUserCache!.id, opponent_name: currentUserCache!.displayName,
            opponent_color: currentUserCache!.avatarColor, result_side: resultSide,
            winner_id: winnerId, winner_name: winnerName, flip_starts_at: Date.now(),
          }).eq('id', id);
          localEmit('user:update', await fetchUser(currentUserId!));
          setTimeout(() => {
            void (async () => {
              await sb().from('duels').update({ status: 'done', resolved_at: Date.now() }).eq('id', id);
              await creditMain(winnerId, amt * 2);
              const meAfter = await fetchUser(currentUserId!);
              localEmit('user:update', meAfter);
              await pushSystemChat(`${winnerName} забрал дуэль ${(amt * 2).toLocaleString('ru-RU')} ◈ (${resultSide === 'heads' ? 'Орёл' : 'Решка'})`);
            })();
          }, 2800);
          ack?.({ ok: true });
        } catch (e) {
          ack?.({ ok: false, error: (e as Error).message });
        }
      })();
    }
  },
};

export function connectSupabaseSocket() {
  if (dbChannel) void sb().removeChannel(dbChannel);
  if (broadcastChannel) void sb().removeChannel(broadcastChannel);
  if (presenceChannel) void sb().removeChannel(presenceChannel);
  if (syncTimer) window.clearInterval(syncTimer);

  // Initial sync payload
  void (async () => {
    if (!currentUserId) return;
    const [u, crash, roulette, duelsRes, tourns, feedRes, chatRes] = await Promise.all([
      fetchUser(currentUserId),
      fetchCrashSnapshot(),
      fetchRouletteSnapshot(),
      sb().from('duels').select('*').neq('status', 'cancelled').order('created_at', { ascending: false }).limit(25),
      fetchTournaments(),
      sb().from('bets').select('*').order('created_at', { ascending: false }).limit(35),
      sb().from('chat_messages').select('*').order('created_at', { ascending: false }).limit(50),
    ]);
    localEmit('sync:init', {
      user: u,
      crash,
      roulette,
      duels: (duelsRes.data ?? []).map((r) => mapDuelRow(r as Record<string, unknown>)),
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
    .on('postgres_changes', { event: '*', schema: 'public', table: 'duels' }, () => {
      void sb().from('duels').select('*').neq('status', 'cancelled').order('created_at', { ascending: false }).limit(25)
        .then(({ data }) => localEmit('duels:update', (data ?? []).map((r) => mapDuelRow(r as Record<string, unknown>))));
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tournaments' }, () => {
      void fetchTournaments().then((t) => localEmit('tournaments:update', t));
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'tournament_participants' }, () => {
      void fetchTournaments().then((t) => localEmit('tournaments:update', t));
      if (currentUserId) void fetchUser(currentUserId).then((u) => localEmit('user:update', u));
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'round_bets' }, () => {
      void fetchCrashSnapshot().then((s) => localEmit('crash:state', s));
      void fetchRouletteSnapshot().then((s) => localEmit('roulette:state', s));
    })
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'users' }, (p) => {
      if (currentUserId && String((p.new as Record<string, unknown>).id) === currentUserId) {
        void fetchUser(currentUserId).then((u) => localEmit('user:update', u));
      }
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
  presenceChannel
    .on('presence', { event: 'sync' }, () => {
      const state = presenceChannel!.presenceState<OnlinePlayer>();
      const list = Object.values(state).flat().filter((p) => Boolean(p?.id));
      localEmit('presence:update', list);
    })
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') trackPresence();
    });

  syncTimer = window.setInterval(() => {
    void runSyncedTick();
  }, 1000);

  return supabaseSocketShim;
}

export function disconnectSupabaseSocket() {
  if (dbChannel) void sb().removeChannel(dbChannel);
  if (broadcastChannel) void sb().removeChannel(broadcastChannel);
  if (presenceChannel) void sb().removeChannel(presenceChannel);
  if (syncTimer) window.clearInterval(syncTimer);
  dbChannel = broadcastChannel = presenceChannel = null;
  syncTimer = null;
}

// ---------- API Adapter (same contract as REST api.ts) ----------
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
      // Fallback: parse user straight from initData or URL hash #tgWebAppData=...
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
    let id: string;
    if (existing) {
      id = String(existing.id);
      const { error: updErr } = await sb().from('users').update({ username, display_name: displayName, last_seen_at: Date.now() }).eq('id', id);
      if (updErr) throw new Error(`Ошибка обновления: ${updErr.message}`);
    } else {
      id = uid('u');
      const eco = await fetchEconomy();
      const { error: insErr } = await sb().from('users').insert({
        id, tg_id: tgId, username, display_name: displayName, avatar_color: pickColor(tgId),
        balance: eco.startingBalance, last_seen_at: Date.now(), created_at: Date.now(),
      });
      if (insErr) throw new Error(`Ошибка создания профиля: ${insErr.message}`);
    }
    currentUserId = id;
    const user = await fetchUser(id);
    return { token: `sb:${id}`, user };
  },

  authDev: async (name: string) => {
    const clean = name.trim().slice(0, 22);
    if (clean.length < 2) throw new Error('Минимум 2 символа');
    const key = clean.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '_') || 'guest';
    const id = `dev_${key}`;
    const { data: existing, error: selErr } = await sb().from('users').select('*').eq('id', id).maybeSingle();
    if (selErr) throw new Error(`Ошибка базы: ${selErr.message}`);
    if (!existing) {
      const eco = await fetchEconomy();
      const { error: insErr } = await sb().from('users').insert({
        id, tg_id: null, username: `@${key}`, display_name: clean, avatar_color: pickColor(key),
        balance: eco.startingBalance, last_seen_at: Date.now(), created_at: Date.now(),
      });
      if (insErr) throw new Error(`Ошибка создания: ${insErr.message}`);
    }
    currentUserId = id;
    const user = await fetchUser(id);
    return { token: `sb:${id}`, user };
  },

  getMe: async (tokenOverride?: string | null) => {
    if (!currentUserId && tokenOverride?.startsWith('sb:')) currentUserId = tokenOverride.slice(3);
    if (!currentUserId) throw new Error('Требуется вход');
    const user = await fetchUser(currentUserId);
    const { data: bets } = await sb().from('bets').select('*').eq('user_id', currentUserId).order('created_at', { ascending: false }).limit(25);
    return {
      user,
      recentBets: (bets ?? []).map((r) => mapFeedRow(r as Record<string, unknown>)),
      minesState: getMinesState(),
      blackjackState: getBjState(),
      towerState: getTowerState(),
      hiloState: getHiLoState(),
    };
  },

  claimBonus: async () => {
    const eco = await fetchEconomy();
    const u = await fetchUser(currentUserId!);
    const nextAt = u.lastBonusAt + eco.dailyBonusHours * 3600 * 1000;
    if (Date.now() < nextAt) throw new Error('Бонус пока недоступен');
    await creditMain(u.id, eco.dailyBonusAmount);
    await sb().from('users').update({ last_bonus_at: Date.now() }).eq('id', u.id);
    const updated = await fetchUser(u.id);
    return { ok: true as const, amount: eco.dailyBonusAmount, balance: updated.mainBalance, user: updated };
  },

  brokeReload: async () => {
    const eco = await fetchEconomy();
    const u = await fetchUser(currentUserId!);
    if (u.mainBalance >= 100) throw new Error('Доступно при основном балансе меньше 100 ◈');
    await sb().from('users').update({ balance: eco.brokeReloadAmount }).eq('id', u.id);
    const updated = await fetchUser(u.id);
    return { ok: true as const, amount: eco.brokeReloadAmount - u.mainBalance, balance: eco.brokeReloadAmount, user: updated };
  },

  transfer: async (toUserId: string, amount: number, note?: string) => {
    const { data } = await sb().rpc('transfer_chips', {
      p_from_id: currentUserId!, p_to_id: toUserId, p_amount: Math.round(amount), p_note: note ?? null,
    });
    if (!data) throw new Error('Недостаточно фишек или неверный перевод');
    const updated = await fetchUser(currentUserId!);
    const to = await fetchUser(toUserId);
    broadcastEvent('toast:tip', { toUserId, fromName: updated.displayName, amount: Math.round(amount), note });
    await pushSystemChat(`${updated.displayName} перевёл ${Math.round(amount).toLocaleString('ru-RU')} ◈ → ${to.displayName}`);
    return { ok: true as const, user: updated };
  },

  getUsers: async () => {
    const { data } = await sb().from('users').select('*').order('balance', { ascending: false }).limit(100);
    return { users: await Promise.all((data ?? []).map((r) => mapUserRow(r as Record<string, unknown>))) };
  },

  getLeaderboard: async (sort: 'balance' | 'profit' | 'biggestWin' | 'wagered') => {
    const { data } = await sb().from('users').select('*').limit(100);
    const users = await Promise.all((data ?? []).map((r) => mapUserRow(r as Record<string, unknown>)));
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

  // Mines
  minesState: async () => getMinesState(),
  minesStart: async (bet: number, minesCount: number) => {
    await debit(currentUserId!, bet);
    const positions = Array.from({ length: 25 }, (_, i) => i);
    for (let i = positions.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [positions[i], positions[j]] = [positions[j], positions[i]]; }
    const seed = randHex(16);
    minesMem = { gameId: uid('mn'), bet: Math.round(bet), minesCount, minePositions: positions.slice(0, minesCount), revealed: [], status: 'playing', payout: 0, seed, hash: fastHash(seed) };
    return { state: getMinesState(), user: await fetchUser(currentUserId!) };
  },
  minesReveal: async (tileIndex: number) => {
    if (!minesMem || minesMem.status !== 'playing') throw new Error('Нет активной игры');
    if (minesMem.minePositions.includes(tileIndex)) {
      minesMem.status = 'lost'; minesMem.revealed.push(tileIndex);
      const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'mines', bet: minesMem.bet, payout: 0, multiplier: 0, meta: `${minesMem.minesCount} мин • взрыв`, seed: minesMem.seed, hash: minesMem.hash, roundRef: minesMem.gameId });
      return { state: getMinesState(), hitMine: true, user: u };
    }
    minesMem.revealed.push(tileIndex);
    if (minesMem.revealed.length >= 25 - minesMem.minesCount) {
      const m = minesMult(minesMem.revealed.length, minesMem.minesCount);
      const p = Math.round(minesMem.bet * m);
      minesMem.status = 'won'; minesMem.payout = p;
      const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'mines', bet: minesMem.bet, payout: p, multiplier: m, meta: `${minesMem.minesCount} мин • чисто`, creditPayout: true, seed: minesMem.seed, hash: minesMem.hash, roundRef: minesMem.gameId });
      return { state: getMinesState(), hitMine: false, user: u };
    }
    return { state: getMinesState(), hitMine: false };
  },
  minesCashout: async () => {
    if (!minesMem || minesMem.status !== 'playing' || minesMem.revealed.length === 0) throw new Error('Откройте клетку');
    const m = minesMult(minesMem.revealed.length, minesMem.minesCount);
    const p = Math.round(minesMem.bet * m);
    minesMem.status = 'won'; minesMem.payout = p;
    const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'mines', bet: minesMem.bet, payout: p, multiplier: m, meta: `${minesMem.minesCount} мин • ${minesMem.revealed.length} алм.`, creditPayout: true, seed: minesMem.seed, hash: minesMem.hash, roundRef: minesMem.gameId });
    return { state: getMinesState(), user: u };
  },

  // Plinko (kept compatible + instant queue path)
  plinkoDrop: async (bet: number, rows: PlinkoRows, risk: PlinkoRisk) => {
    const { result, commit } = plinkoDropInstant(bet, rows, risk);
    const user = await commit;
    return { result, user };
  },

  // Blackjack
  bjState: async () => getBjState(),
  bjDeal: async (bet: number) => {
    await debit(currentUserId!, bet);
    const deck = freshShuffledDeck();
    const seed = randHex(16);
    bjMem = { gameId: uid('bj'), bet: Math.round(bet), deck, playerCards: [deck.pop()!, deck.pop()!], dealerCards: [deck.pop()!, deck.pop()!], status: 'playing', payout: 0, seed, hash: fastHash(seed) };
    const pt = bjHandTotal(bjMem.playerCards);
    const dt = bjHandTotal(bjMem.dealerCards);
    if (pt === 21 || dt === 21) {
      const status = pt === 21 && dt === 21 ? 'push' : pt === 21 ? 'blackjack' : 'lose';
      const payout = status === 'blackjack' ? Math.round(bjMem.bet * 2.5) : status === 'push' ? bjMem.bet : 0;
      bjMem.status = status; bjMem.payout = payout;
      const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'blackjack', bet: bjMem.bet, payout, multiplier: payout / bjMem.bet, meta: status, creditPayout: true, seed, hash: bjMem.hash });
      return { state: getBjState(), user: u };
    }
    return { state: getBjState(), user: await fetchUser(currentUserId!) };
  },
  bjHit: async () => {
    if (!bjMem || bjMem.status !== 'playing') throw new Error('Нет раздачи');
    bjMem.playerCards.push(bjMem.deck.pop()!);
    const pt = bjHandTotal(bjMem.playerCards);
    if (pt > 21) {
      bjMem.status = 'bust'; bjMem.payout = 0;
      const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'blackjack', bet: bjMem.bet, payout: 0, multiplier: 0, meta: `Перебор ${pt}`, seed: bjMem.seed, hash: bjMem.hash });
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
    bjMem.status = status; bjMem.payout = payout;
    const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'blackjack', bet: bjMem.bet, payout, multiplier: payout / bjMem.bet, meta: `${pt}:${dt}`, creditPayout: true, seed: bjMem.seed, hash: bjMem.hash });
    return { state: getBjState(), user: u };
  },
  bjDouble: async () => {
    if (!bjMem || bjMem.status !== 'playing' || bjMem.playerCards.length !== 2) throw new Error('Недоступно');
    await debit(currentUserId!, bjMem.bet);
    bjMem.bet *= 2;
    bjMem.playerCards.push(bjMem.deck.pop()!);
    if (bjHandTotal(bjMem.playerCards) > 21) {
      bjMem.status = 'bust'; bjMem.payout = 0;
      const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'blackjack', bet: bjMem.bet, payout: 0, multiplier: 0, meta: 'Дабл • перебор', seed: bjMem.seed, hash: bjMem.hash });
      return { state: getBjState(), user: u };
    }
    return supabaseApi.bjStand();
  },

  // Slots, Dice, Wheel, Cases, Keno
  slotsSpin: async (bet: number) => {
    await debit(currentUserId!, bet);
    const result = rollSlotsResult(Math.round(bet));
    const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'slots', bet: result.bet, payout: result.payout, multiplier: result.multiplier, creditPayout: true, seed: result.serverSeed, hash: result.serverSeedHash, roundRef: result.id });
    return { result, user: u };
  },
  diceRoll: async (bet: number, target: number, direction: 'over' | 'under') => {
    await debit(currentUserId!, bet);
    const result = rollDiceResult(Math.round(bet), target, direction);
    const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'dice', bet: result.bet, payout: result.payout, multiplier: result.multiplier, meta: `${direction === 'over' ? '>' : '<'} ${target} → ${result.roll}`, creditPayout: true, seed: result.serverSeed, hash: result.serverSeedHash, roundRef: result.id });
    return { result, user: u };
  },
  wheelSpin: async (bet: number, segments: WheelSegments, risk: WheelRisk) => {
    await debit(currentUserId!, bet);
    const result = rollWheelResult(Math.round(bet), segments, risk);
    const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'wheel', bet: result.bet, payout: result.payout, multiplier: result.multiplier, creditPayout: true, seed: result.serverSeed, hash: result.serverSeedHash, roundRef: result.id });
    return { result, user: u };
  },
  casesList: async () => ({ cases: CLIENT_CASES }),
  caseOpen: async (caseId: CaseId) => {
    const def = CLIENT_CASES.find((c) => c.id === caseId)!;
    await debit(currentUserId!, def.price);
    const result = rollCaseResult(caseId);
    const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'cases', bet: result.price, payout: result.payout, multiplier: result.winner.mult, meta: `${def.name} → ${result.winner.label}`, creditPayout: true, seed: result.serverSeed, hash: result.serverSeedHash, roundRef: result.id });
    return { result, user: u };
  },
  kenoPlay: async (bet: number, picks: number[], risk: KenoRisk) => {
    await debit(currentUserId!, bet);
    const result = rollKenoResult(Math.round(bet), picks, risk);
    const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'keno', bet: result.bet, payout: result.payout, multiplier: result.multiplier, meta: `${result.hits.length}/${result.picks.length} совп.`, creditPayout: true, seed: result.serverSeed, hash: result.serverSeedHash, roundRef: result.id });
    return { result, user: u };
  },

  // Tower
  towerState: async () => getTowerState(),
  towerStart: async (bet: number, difficulty: TowerDifficulty) => {
    await debit(currentUserId!, bet);
    const c = TOWER_CFG[difficulty];
    const traps: number[][] = [];
    for (let r = 0; r < c.rows; r++) {
      const pool = Array.from({ length: c.cols }, (_, i) => i);
      const t: number[] = [];
      for (let k = 0; k < c.cols - c.safe; k++) t.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
      traps.push(t);
    }
    const seed = randHex(16);
    towerMem = { gameId: uid('tw'), bet: Math.round(bet), difficulty, cols: c.cols, rows: c.rows, traps, picks: [], status: 'playing', payout: 0, seed, hash: fastHash(seed) };
    return { state: getTowerState(), user: await fetchUser(currentUserId!) };
  },
  towerPick: async (col: number) => {
    if (!towerMem || towerMem.status !== 'playing') throw new Error('Нет игры');
    const row = towerMem.picks.length;
    towerMem.picks.push(col);
    if (towerMem.traps[row].includes(col)) {
      towerMem.status = 'lost';
      const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'tower', bet: towerMem.bet, payout: 0, multiplier: 0, meta: `этаж ${row + 1}`, seed: towerMem.seed, hash: towerMem.hash });
      return { state: getTowerState(), hitTrap: true, user: u };
    }
    if (towerMem.picks.length >= towerMem.rows) {
      const m = towerMult(towerMem.picks.length, towerMem.difficulty);
      const p = Math.round(towerMem.bet * m);
      towerMem.status = 'won'; towerMem.payout = p;
      const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'tower', bet: towerMem.bet, payout: p, multiplier: m, meta: 'Вершина', creditPayout: true, seed: towerMem.seed, hash: towerMem.hash });
      return { state: getTowerState(), hitTrap: false, user: u };
    }
    return { state: getTowerState(), hitTrap: false };
  },
  towerCashout: async () => {
    if (!towerMem || towerMem.status !== 'playing' || towerMem.picks.length === 0) throw new Error('Выберите плиту');
    const m = towerMult(towerMem.picks.length, towerMem.difficulty);
    const p = Math.round(towerMem.bet * m);
    towerMem.status = 'won'; towerMem.payout = p;
    const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'tower', bet: towerMem.bet, payout: p, multiplier: m, meta: `этаж ${towerMem.picks.length}`, creditPayout: true, seed: towerMem.seed, hash: towerMem.hash });
    return { state: getTowerState(), user: u };
  },

  // Hi-Lo
  hiloState: async () => getHiLoState(),
  hiloStart: async (bet: number) => {
    await debit(currentUserId!, bet);
    const c = randomCard();
    const seed = randHex(16);
    hiloMem = { gameId: uid('hl'), bet: Math.round(bet), currentCard: c, history: [c], multiplier: 1, status: 'playing', payout: 0, seed, hash: fastHash(seed) };
    return { state: getHiLoState(), user: await fetchUser(currentUserId!) };
  },
  hiloGuess: async (choice: 'higher' | 'lower') => {
    if (!hiloMem || hiloMem.status !== 'playing') throw new Error('Нет серии');
    const pv = cardRankVal(hiloMem.currentCard.rank);
    const odds = hiloOdds(hiloMem.currentCard.rank);
    const nc = randomCard();
    const nv = cardRankVal(nc.rank);
    const won = choice === 'higher' ? (pv === 1 ? nv > pv : nv >= pv) : (pv === 13 ? nv < pv : nv <= pv);
    hiloMem.currentCard = nc; hiloMem.history.push(nc);
    if (!won) {
      hiloMem.status = 'lost';
      const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'hilo', bet: hiloMem.bet, payout: 0, multiplier: 0, seed: hiloMem.seed, hash: hiloMem.hash });
      return { state: getHiLoState(), won: false, user: u };
    }
    hiloMem.multiplier = Math.min(500, hiloMem.multiplier * (choice === 'higher' ? odds.higherMult : odds.lowerMult));
    return { state: getHiLoState(), won: true };
  },
  hiloSkip: async () => {
    if (!hiloMem || hiloMem.status !== 'playing') throw new Error('Нет серии');
    const nc = randomCard();
    hiloMem.currentCard = nc; hiloMem.history.push(nc);
    return { state: getHiLoState() };
  },
  hiloCashout: async () => {
    if (!hiloMem || hiloMem.status !== 'playing' || hiloMem.multiplier <= 1) throw new Error('Угадайте карту');
    const m = Math.round(hiloMem.multiplier * 100) / 100;
    const p = Math.round(hiloMem.bet * m);
    hiloMem.status = 'won'; hiloMem.payout = p;
    const u = await settleBet({ user: await fetchUser(currentUserId!), game: 'hilo', bet: hiloMem.bet, payout: p, multiplier: m, creditPayout: true, seed: hiloMem.seed, hash: hiloMem.hash });
    return { state: getHiLoState(), user: u };
  },

  // Tournaments
  getTournaments: async () => ({ tournaments: await fetchTournaments() }),
  createTournament: async (data: { title?: string; durationMin: number; startBank: number; buyIn?: number }) => {
    const u = await fetchUser(currentUserId!);
    const buyIn = Math.max(0, Math.round(data.buyIn ?? 0));
    if (buyIn > 0) await debit(u.id, buyIn, 'main');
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
    await pushSystemChat(`${u.displayName} создал турнир «${title}» (${data.durationMin} мин, банк ${data.startBank.toLocaleString('ru-RU')} ◈)`);
    return { tournament: (await fetchTournaments()).find((x) => x.id === id)! };
  },
  joinTournament: async (id: string) => {
    const u = await fetchUser(currentUserId!);
    const t = (await fetchTournaments()).find((x) => x.id === id);
    if (!t || t.status !== 'lobby') throw new Error('Лобби недоступно');
    if (t.buyIn > 0) {
      await debit(u.id, t.buyIn, 'main');
      await sb().from('tournaments').update({ prize_pool: t.prizePool + t.buyIn }).eq('id', id);
    }
    await sb().from('tournament_participants').insert({
      tournament_id: id, user_id: u.id, display_name: u.displayName, avatar_color: u.avatarColor,
      balance: t.startBank, joined_at: Date.now(),
    });
    return { ok: true as const };
  },
  leaveTournament: async (id: string) => {
    const t = (await fetchTournaments()).find((x) => x.id === id);
    if (!t || t.status !== 'lobby') throw new Error('Нельзя выйти');
    if (t.buyIn > 0) {
      await creditMain(currentUserId!, t.buyIn);
      await sb().from('tournaments').update({ prize_pool: Math.max(0, t.prizePool - t.buyIn) }).eq('id', id);
    }
    await sb().from('tournament_participants').delete().eq('tournament_id', id).eq('user_id', currentUserId!);
    return { ok: true as const };
  },
  startTournament: async (id: string) => {
    const t = (await fetchTournaments()).find((x) => x.id === id);
    if (!t || t.status !== 'lobby') throw new Error('Нельзя запустить');
    const now = Date.now();
    await sb().from('tournaments').update({ status: 'running', started_at: now, ends_at: now + t.durationSec * 1000 }).eq('id', id);
    for (const p of t.participants) {
      await sb().from('users').update({ active_tournament_id: id }).eq('id', p.userId);
    }
    await pushSystemChat(`Турнир «${t.title}» стартовал! Удачи всем!`);
    return { ok: true as const };
  },
  cancelTournament: async (id: string) => {
    const t = (await fetchTournaments()).find((x) => x.id === id);
    if (!t) throw new Error('Не найден');
    if (t.buyIn > 0) {
      for (const p of t.participants) await creditMain(p.userId, t.buyIn);
    }
    await sb().from('tournaments').update({ status: 'cancelled' }).eq('id', id);
    await sb().from('users').update({ active_tournament_id: null }).eq('active_tournament_id', id);
    return { ok: true as const };
  },
  switchTournamentWallet: async (tournamentId: string | null) => {
    await sb().from('users').update({ active_tournament_id: tournamentId }).eq('id', currentUserId!);
    return { user: await fetchUser(currentUserId!) };
  },

  // Admin Panel (strictly owner TG ID)
  adminOverview: async (): Promise<AdminOverview> => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    const [usersRes, tourns, economy, logsRes] = await Promise.all([
      sb().from('users').select('*').order('balance', { ascending: false }).limit(100),
      fetchTournaments(),
      fetchEconomy(),
      sb().from('admin_logs').select('*').order('created_at', { ascending: false }).limit(40),
    ]);
    const users = await Promise.all((usersRes.data ?? []).map((r) => mapUserRow(r as Record<string, unknown>)));
    const onlineState = presenceChannel?.presenceState<OnlinePlayer>() ?? {};
    const onlineIds = [...new Set(Object.values(onlineState).flat().map((p) => p.id))];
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
    const target = await fetchUser(userId);
    const amt = Math.round(amount);
    const next = mode === 'add' ? target.mainBalance + amt : mode === 'sub' ? Math.max(0, target.mainBalance - amt) : Math.max(0, amt);
    await sb().from('users').update({ balance: next }).eq('id', userId);
    await sb().from('admin_logs').insert({ id: uid('al'), actor: currentUserCache.displayName, action: 'balance', target: target.displayName, details: `${mode} ${amt}`, created_at: Date.now() });
    broadcastEvent('toast:tip', { toUserId: userId, fromName: 'Администрация', amount: mode === 'sub' ? -amt : amt });
    return { user: await fetchUser(userId) };
  },
  adminResetUser: async (userId: string) => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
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
    const amt = Math.round(amount);
    const { data: users } = await sb().from('users').select('id');
    const onlineIds = new Set(Object.values(presenceChannel?.presenceState<OnlinePlayer>() ?? {}).flat().map((p) => p.id));
    const targets = (users ?? []).filter((u) => scope === 'all' || onlineIds.has(String(u.id)));
    for (const t of targets) {
      await creditMain(String(t.id), amt);
      broadcastEvent('toast:tip', { toUserId: String(t.id), fromName: 'Раздача клуба', amount: amt, note });
    }
    await pushSystemChat(`Раздача от владельца: +${amt.toLocaleString('ru-RU')} ◈ × ${targets.length} чел.`);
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
    return { economy: await fetchEconomy() };
  },
  adminTournamentAction: async (id: string, action: 'start' | 'finish' | 'cancel') => {
    if (!currentUserCache?.isAdmin) throw new Error('Доступ запрещён');
    if (action === 'start') await supabaseApi.startTournament(id);
    else if (action === 'finish') await finishTournament(id);
    else await supabaseApi.cancelTournament(id);
    return { ok: true as const };
  },
};
