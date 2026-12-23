import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import type {
  AdminLogEntry,
  ChatMessage,
  DuelRoom,
  EconomySettings,
  FairRecord,
  FeedItem,
  GameId,
  PublicUser,
  TournamentParticipant,
  TournamentView,
} from './types.js';

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

const sqlite = new DatabaseSync(config.dbPath);
sqlite.exec('PRAGMA journal_mode = WAL;');
sqlite.exec('PRAGMA busy_timeout = 5000;');

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    tg_id TEXT UNIQUE,
    username TEXT NOT NULL,
    display_name TEXT NOT NULL,
    avatar_color TEXT NOT NULL,
    balance INTEGER NOT NULL,
    wagered INTEGER NOT NULL DEFAULT 0,
    won INTEGER NOT NULL DEFAULT 0,
    games_played INTEGER NOT NULL DEFAULT 0,
    biggest_win INTEGER NOT NULL DEFAULT 0,
    biggest_mult REAL NOT NULL DEFAULT 0,
    last_bonus_at INTEGER NOT NULL DEFAULT 0,
    last_seen_at INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    game TEXT NOT NULL,
    bet INTEGER NOT NULL,
    payout INTEGER NOT NULL,
    multiplier REAL NOT NULL,
    meta TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_bets_created ON bets(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_bets_user ON bets(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    avatar_color TEXT NOT NULL,
    text TEXT NOT NULL,
    is_system INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_chat_created ON chat_messages(created_at DESC);

  CREATE TABLE IF NOT EXISTS duels (
    id TEXT PRIMARY KEY,
    creator_id TEXT NOT NULL,
    creator_name TEXT NOT NULL,
    creator_color TEXT NOT NULL,
    creator_side TEXT NOT NULL,
    amount INTEGER NOT NULL,
    status TEXT NOT NULL,
    opponent_id TEXT,
    opponent_name TEXT,
    opponent_color TEXT,
    result_side TEXT,
    winner_id TEXT,
    winner_name TEXT,
    server_seed_hash TEXT NOT NULL,
    server_seed TEXT,
    created_at INTEGER NOT NULL,
    resolved_at INTEGER,
    flip_starts_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS transfers (
    id TEXT PRIMARY KEY,
    from_user_id TEXT NOT NULL,
    to_user_id TEXT NOT NULL,
    amount INTEGER NOT NULL,
    note TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS fair_logs (
    id TEXT PRIMARY KEY,
    game TEXT NOT NULL,
    round_ref TEXT NOT NULL,
    server_seed_hash TEXT NOT NULL,
    server_seed TEXT NOT NULL,
    client_seed TEXT NOT NULL,
    nonce INTEGER NOT NULL,
    outcome TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tournaments (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    host_id TEXT NOT NULL,
    host_name TEXT NOT NULL,
    duration_sec INTEGER NOT NULL,
    start_bank INTEGER NOT NULL,
    buy_in INTEGER NOT NULL DEFAULT 0,
    prize_pool INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL,
    started_at INTEGER,
    ends_at INTEGER,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tournament_participants (
    tournament_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    avatar_color TEXT NOT NULL,
    balance INTEGER NOT NULL,
    wagered INTEGER NOT NULL DEFAULT 0,
    won INTEGER NOT NULL DEFAULT 0,
    games_played INTEGER NOT NULL DEFAULT 0,
    biggest_win INTEGER NOT NULL DEFAULT 0,
    rank INTEGER,
    prize_won INTEGER NOT NULL DEFAULT 0,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (tournament_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS admin_logs (
    id TEXT PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    details TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
`);

// Safe additive migrations for existing databases
for (const alterSql of [
  'ALTER TABLE users ADD COLUMN is_banned INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE users ADD COLUMN is_muted INTEGER NOT NULL DEFAULT 0',
  'ALTER TABLE users ADD COLUMN active_tournament_id TEXT',
]) {
  try {
    sqlite.exec(alterSql);
  } catch {
    // column already exists
  }
}

function getEconomyInternal(): EconomySettings {
  const readNum = (k: string, fallback: number) => {
    const r = sqlite.prepare('SELECT value FROM kv WHERE key = ?').get(k) as { value: string } | undefined;
    const n = r ? Number.parseInt(r.value, 10) : NaN;
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    startingBalance: readNum('eco_starting_balance', config.startingBalance),
    dailyBonusAmount: readNum('eco_daily_bonus_amount', config.dailyBonusAmount),
    dailyBonusHours: Math.max(1, readNum('eco_daily_bonus_hours', config.dailyBonusHours)),
    brokeReloadAmount: readNum('eco_broke_reload_amount', config.brokeReloadAmount),
  };
}

function getActiveRunningTournamentId(userRow: Record<string, unknown>): { id: string; balance: number } | null {
  const tid = userRow.active_tournament_id ? String(userRow.active_tournament_id) : null;
  if (!tid) return null;
  const trow = sqlite
    .prepare(
      `SELECT t.status, t.ends_at, tp.balance
       FROM tournaments t
       JOIN tournament_participants tp ON tp.tournament_id = t.id AND tp.user_id = ?
       WHERE t.id = ?`
    )
    .get(String(userRow.id), tid) as { status: string; ends_at: number | null; balance: number } | undefined;
  if (!trow || trow.status !== 'running') {
    return null;
  }
  return { id: tid, balance: Number(trow.balance) };
}

function mapUser(row: Record<string, unknown> | undefined): PublicUser | null {
  if (!row) return null;
  const mainBalance = Number(row.balance);
  const activeT = getActiveRunningTournamentId(row);
  const tgId = row.tg_id ? String(row.tg_id) : null;
  return {
    id: String(row.id),
    tgId,
    username: String(row.username),
    displayName: String(row.display_name),
    avatarColor: String(row.avatar_color),
    balance: activeT ? activeT.balance : mainBalance,
    mainBalance,
    activeTournamentId: activeT ? activeT.id : null,
    tournamentBalance: activeT ? activeT.balance : null,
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
    isAdmin: Boolean(tgId && config.adminTgIds.has(tgId)),
  };
}

function mapDuel(row: Record<string, unknown>): DuelRoom {
  return {
    id: String(row.id),
    creatorId: String(row.creator_id),
    creatorName: String(row.creator_name),
    creatorColor: String(row.creator_color),
    creatorSide: row.creator_side === 'tails' ? 'tails' : 'heads',
    amount: Number(row.amount),
    status: String(row.status) as DuelRoom['status'],
    opponentId: row.opponent_id ? String(row.opponent_id) : null,
    opponentName: row.opponent_name ? String(row.opponent_name) : null,
    opponentColor: row.opponent_color ? String(row.opponent_color) : null,
    resultSide: row.result_side ? (String(row.result_side) as 'heads' | 'tails') : null,
    winnerId: row.winner_id ? String(row.winner_id) : null,
    winnerName: row.winner_name ? String(row.winner_name) : null,
    serverSeedHash: String(row.server_seed_hash),
    serverSeed: row.server_seed ? String(row.server_seed) : null,
    createdAt: Number(row.created_at),
    resolvedAt: row.resolved_at ? Number(row.resolved_at) : null,
    flipStartsAt: row.flip_starts_at ? Number(row.flip_starts_at) : null,
  };
}

export const db = {
  getCounter(key: string, startAt = 1000): number {
    const row = sqlite.prepare('SELECT value FROM kv WHERE key = ?').get(key) as { value: string } | undefined;
    const next = row ? Number.parseInt(row.value, 10) + 1 : startAt;
    sqlite
      .prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, String(next));
    return next;
  },

  getUserById(id: string): PublicUser | null {
    const row = sqlite.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return mapUser(row);
  },

  getUserByTgId(tgId: string): PublicUser | null {
    const row = sqlite.prepare('SELECT * FROM users WHERE tg_id = ?').get(tgId) as Record<string, unknown> | undefined;
    return mapUser(row);
  },

  getAllUsers(): PublicUser[] {
    const rows = sqlite.prepare('SELECT * FROM users ORDER BY balance DESC LIMIT 100').all() as Record<string, unknown>[];
    return rows.map((r) => mapUser(r)!);
  },

  upsertTelegramUser(tgId: string, username: string, displayName: string, avatarColor: string): PublicUser {
    const existing = this.getUserByTgId(tgId);
    const now = Date.now();
    if (existing) {
      sqlite
        .prepare('UPDATE users SET username = ?, display_name = ?, last_seen_at = ? WHERE id = ?')
        .run(username, displayName, now, existing.id);
      return this.getUserById(existing.id)!;
    }
    const id = `u_${crypto.randomUUID().slice(0, 12)}`;
    const eco = getEconomyInternal();
    sqlite
      .prepare(
        `INSERT INTO users (id, tg_id, username, display_name, avatar_color, balance, last_seen_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, tgId, username, displayName, avatarColor, eco.startingBalance, now, now);
    return this.getUserById(id)!;
  },

  upsertDevUser(key: string, displayName: string, avatarColor: string): PublicUser {
    const id = `dev_${key}`;
    const existing = this.getUserById(id);
    const now = Date.now();
    const handle = `@${key}`;
    if (existing) {
      sqlite
        .prepare('UPDATE users SET display_name = ?, last_seen_at = ? WHERE id = ?')
        .run(displayName, now, id);
      return this.getUserById(id)!;
    }
    const eco = getEconomyInternal();
    sqlite
      .prepare(
        `INSERT INTO users (id, tg_id, username, display_name, avatar_color, balance, last_seen_at, created_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, handle, displayName, avatarColor, eco.startingBalance, now, now);
    return this.getUserById(id)!;
  },

  touchUser(id: string): void {
    sqlite.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(Date.now(), id);
  },

  /**
   * Atomically deduct bet from active wallet (tournament balance if playing a running tournament, else main).
   */
  debitBalance(userId: string, amount: number, opts?: { wallet?: 'active' | 'main' }): number | null {
    const amt = Math.round(amount);
    if (!Number.isFinite(amt) || amt <= 0) return null;
    const rawUser = sqlite.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
    if (!rawUser || rawUser.is_banned) return null;

    const useMain = opts?.wallet === 'main';
    const activeT = !useMain ? getActiveRunningTournamentId(rawUser) : null;

    if (activeT) {
      const res = sqlite
        .prepare(
          'UPDATE tournament_participants SET balance = balance - ?, wagered = wagered + ? WHERE tournament_id = ? AND user_id = ? AND balance >= ?'
        )
        .run(amt, amt, activeT.id, userId, amt);
      if (Number(res.changes) === 0) return null;
      const tp = sqlite
        .prepare('SELECT balance FROM tournament_participants WHERE tournament_id = ? AND user_id = ?')
        .get(activeT.id, userId) as { balance: number };
      return Number(tp.balance);
    }

    const result = sqlite
      .prepare('UPDATE users SET balance = balance - ?, wagered = wagered + ? WHERE id = ? AND balance >= ?')
      .run(amt, amt, userId, amt);
    if (Number(result.changes) === 0) return null;
    return this.getUserById(userId)?.mainBalance ?? null;
  },

  /**
   * Atomically refund or credit active wallet (or explicit main wallet).
   */
  creditBalance(userId: string, amount: number, opts?: { wallet?: 'active' | 'main' }): number {
    const amt = Math.round(amount);
    if (!Number.isFinite(amt) || amt <= 0) {
      return this.getUserById(userId)?.balance ?? 0;
    }
    const rawUser = sqlite.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
    if (!rawUser) return 0;

    const useMain = opts?.wallet === 'main';
    const activeT = !useMain ? getActiveRunningTournamentId(rawUser) : null;

    if (activeT) {
      sqlite
        .prepare('UPDATE tournament_participants SET balance = balance + ? WHERE tournament_id = ? AND user_id = ?')
        .run(amt, activeT.id, userId);
      const tp = sqlite
        .prepare('SELECT balance FROM tournament_participants WHERE tournament_id = ? AND user_id = ?')
        .get(activeT.id, userId) as { balance: number };
      return Number(tp.balance);
    }

    sqlite.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(amt, userId);
    return this.getUserById(userId)?.mainBalance ?? 0;
  },

  /**
   * Record finished game bet + update stats (routes payout to tournament wallet when active).
   */
  recordBet(params: {
    userId: string;
    game: GameId;
    bet: number;
    payout: number;
    multiplier: number;
    meta?: string;
    alreadyDebited?: boolean;
    creditPayout?: boolean;
    wallet?: 'active' | 'main';
  }): { user: PublicUser; feedItem: FeedItem; tournamentUpdated?: string } {
    const betAmt = Math.round(params.bet);
    const payAmt = Math.round(Math.max(0, params.payout));
    const mult = Math.round(params.multiplier * 100) / 100;
    const now = Date.now();
    const netProfit = payAmt - betAmt;

    const rawUser = sqlite.prepare('SELECT * FROM users WHERE id = ?').get(params.userId) as Record<string, unknown> | undefined;
    const activeT = rawUser && params.wallet !== 'main' ? getActiveRunningTournamentId(rawUser) : null;
    let tournamentUpdated: string | undefined;

    if (activeT) {
      if (params.creditPayout && payAmt > 0) {
        sqlite
          .prepare('UPDATE tournament_participants SET balance = balance + ? WHERE tournament_id = ? AND user_id = ?')
          .run(payAmt, activeT.id, params.userId);
      }
      sqlite
        .prepare(
          `UPDATE tournament_participants
           SET won = won + ?,
               games_played = games_played + 1,
               biggest_win = CASE WHEN ? > biggest_win THEN ? ELSE biggest_win END
           WHERE tournament_id = ? AND user_id = ?`
        )
        .run(payAmt, Math.max(0, netProfit), Math.max(0, netProfit), activeT.id, params.userId);
      sqlite.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, params.userId);
      tournamentUpdated = activeT.id;
    } else {
      if (params.creditPayout && payAmt > 0) {
        sqlite.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(payAmt, params.userId);
      }
      sqlite
        .prepare(
          `UPDATE users
           SET games_played = games_played + 1,
               won = won + ?,
               biggest_win = CASE WHEN ? > biggest_win THEN ? ELSE biggest_win END,
               biggest_mult = CASE WHEN ? > biggest_mult AND ? > 0 THEN ? ELSE biggest_mult END,
               last_seen_at = ?
           WHERE id = ?`
        )
        .run(
          payAmt,
          Math.max(0, netProfit),
          Math.max(0, netProfit),
          mult,
          payAmt,
          mult,
          now,
          params.userId
        );
    }

    const id = `b_${crypto.randomUUID().slice(0, 12)}`;
    const taggedMeta = activeT ? `[Турнир] ${params.meta ?? ''}`.trim() : params.meta ?? null;
    sqlite
      .prepare(
        `INSERT INTO bets (id, user_id, game, bet, payout, multiplier, meta, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, params.userId, params.game, betAmt, payAmt, mult, taggedMeta, now);

    const user = this.getUserById(params.userId)!;
    const feedItem: FeedItem = {
      id,
      userId: user.id,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      game: params.game,
      bet: betAmt,
      payout: payAmt,
      multiplier: mult,
      isBig: payAmt >= betAmt * 5 || netProfit >= 2500,
      meta: taggedMeta ?? undefined,
      createdAt: now,
    };
    return { user, feedItem, tournamentUpdated };
  },

  claimDailyBonus(userId: string): { ok: true; amount: number; balance: number } | { ok: false; nextAt: number } {
    const user = this.getUserById(userId);
    if (!user) throw new Error('User not found');
    const eco = getEconomyInternal();
    const cooldownMs = eco.dailyBonusHours * 3600 * 1000;
    const now = Date.now();
    const nextAt = user.lastBonusAt + cooldownMs;
    if (now < nextAt) {
      return { ok: false, nextAt };
    }
    sqlite
      .prepare('UPDATE users SET balance = balance + ?, last_bonus_at = ? WHERE id = ?')
      .run(eco.dailyBonusAmount, now, userId);
    return { ok: true, amount: eco.dailyBonusAmount, balance: this.getUserById(userId)!.mainBalance };
  },

  brokeReload(userId: string): { ok: true; amount: number; balance: number } | { ok: false; reason: string } {
    const user = this.getUserById(userId);
    if (!user) return { ok: false, reason: 'Пользователь не найден' };
    if (user.mainBalance >= 100) {
      return { ok: false, reason: 'Пополнение доступно при основном балансе меньше 100 ◈' };
    }
    const eco = getEconomyInternal();
    const target = eco.brokeReloadAmount;
    const add = target - user.mainBalance;
    sqlite.prepare('UPDATE users SET balance = ? WHERE id = ?').run(target, userId);
    return { ok: true, amount: add, balance: target };
  },

  transferChips(
    fromUserId: string,
    toUserId: string,
    amount: number,
    note?: string
  ): { ok: true; from: PublicUser; to: PublicUser } | { ok: false; error: string } {
    const amt = Math.round(amount);
    if (fromUserId === toUserId) return { ok: false, error: 'Нельзя отправить самому себе' };
    if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };
    const to = this.getUserById(toUserId);
    if (!to) return { ok: false, error: 'Получатель не найден' };

    const res = sqlite
      .prepare('UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?')
      .run(amt, fromUserId, amt);
    if (Number(res.changes) === 0) return { ok: false, error: 'Недостаточно фишек' };

    sqlite.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(amt, toUserId);
    sqlite
      .prepare('INSERT INTO transfers (id, from_user_id, to_user_id, amount, note, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(`tr_${crypto.randomUUID().slice(0, 10)}`, fromUserId, toUserId, amt, note ?? null, Date.now());

    return {
      ok: true,
      from: this.getUserById(fromUserId)!,
      to: this.getUserById(toUserId)!,
    };
  },

  getRecentFeed(limit = 35): FeedItem[] {
    const rows = sqlite
      .prepare(
        `SELECT b.*, u.display_name, u.avatar_color
         FROM bets b
         JOIN users u ON u.id = b.user_id
         ORDER BY b.created_at DESC
         LIMIT ?`
      )
      .all(limit) as Record<string, unknown>[];

    return rows.map((r) => {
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
    });
  },

  getUserBets(userId: string, limit = 25): FeedItem[] {
    const rows = sqlite
      .prepare(
        `SELECT b.*, u.display_name, u.avatar_color
         FROM bets b
         JOIN users u ON u.id = b.user_id
         WHERE b.user_id = ?
         ORDER BY b.created_at DESC
         LIMIT ?`
      )
      .all(userId, limit) as Record<string, unknown>[];

    return rows.map((r) => {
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
    });
  },

  getLeaderboard(sortBy: 'balance' | 'profit' | 'biggestWin' | 'wagered' = 'balance'): PublicUser[] {
    const order =
      sortBy === 'profit'
        ? '(won - wagered) DESC'
        : sortBy === 'biggestWin'
          ? 'biggest_win DESC'
          : sortBy === 'wagered'
            ? 'wagered DESC'
            : 'balance DESC';
    const rows = sqlite
      .prepare(`SELECT * FROM users ORDER BY ${order} LIMIT 30`)
      .all() as Record<string, unknown>[];
    return rows.map((r) => mapUser(r)!);
  },

  addChatMessage(msg: Omit<ChatMessage, 'id' | 'createdAt'>): ChatMessage {
    const id = `m_${crypto.randomUUID().slice(0, 10)}`;
    const now = Date.now();
    sqlite
      .prepare(
        `INSERT INTO chat_messages (id, user_id, display_name, avatar_color, text, is_system, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, msg.userId, msg.displayName, msg.avatarColor, msg.text, msg.isSystem ? 1 : 0, now);
    return { ...msg, id, createdAt: now };
  },

  getRecentChat(limit = 60): ChatMessage[] {
    const rows = sqlite
      .prepare('SELECT * FROM chat_messages ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows
      .reverse()
      .map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        displayName: String(r.display_name),
        avatarColor: String(r.avatar_color),
        text: String(r.text),
        isSystem: Boolean(r.is_system),
        createdAt: Number(r.created_at),
      }));
  },

  insertDuel(duel: DuelRoom): void {
    sqlite
      .prepare(
        `INSERT INTO duels (
          id, creator_id, creator_name, creator_color, creator_side, amount, status,
          opponent_id, opponent_name, opponent_color, result_side, winner_id, winner_name,
          server_seed_hash, server_seed, created_at, resolved_at, flip_starts_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        duel.id,
        duel.creatorId,
        duel.creatorName,
        duel.creatorColor,
        duel.creatorSide,
        duel.amount,
        duel.status,
        duel.opponentId,
        duel.opponentName,
        duel.opponentColor,
        duel.resultSide,
        duel.winnerId,
        duel.winnerName,
        duel.serverSeedHash,
        duel.serverSeed,
        duel.createdAt,
        duel.resolvedAt,
        duel.flipStartsAt
      );
  },

  updateDuel(duel: DuelRoom): void {
    sqlite
      .prepare(
        `UPDATE duels SET
          status = ?, opponent_id = ?, opponent_name = ?, opponent_color = ?,
          result_side = ?, winner_id = ?, winner_name = ?, server_seed = ?,
          resolved_at = ?, flip_starts_at = ?
         WHERE id = ?`
      )
      .run(
        duel.status,
        duel.opponentId,
        duel.opponentName,
        duel.opponentColor,
        duel.resultSide,
        duel.winnerId,
        duel.winnerName,
        duel.serverSeed,
        duel.resolvedAt,
        duel.flipStartsAt,
        duel.id
      );
  },

  getRecentDuels(limit = 30): DuelRoom[] {
    const rows = sqlite
      .prepare(
        `SELECT * FROM duels
         WHERE status != 'cancelled'
         ORDER BY CASE status WHEN 'open' THEN 0 WHEN 'flipping' THEN 1 ELSE 2 END, created_at DESC
         LIMIT ?`
      )
      .all(limit) as Record<string, unknown>[];
    return rows.map(mapDuel);
  },

  getDuelById(id: string): DuelRoom | null {
    const row = sqlite.prepare('SELECT * FROM duels WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    return row ? mapDuel(row) : null;
  },

  logFair(entry: Omit<FairRecord, 'id' | 'createdAt'>): FairRecord {
    const id = `f_${crypto.randomUUID().slice(0, 10)}`;
    const now = Date.now();
    sqlite
      .prepare(
        `INSERT INTO fair_logs (id, game, round_ref, server_seed_hash, server_seed, client_seed, nonce, outcome, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        entry.game,
        entry.roundRef,
        entry.serverSeedHash,
        entry.serverSeed,
        entry.clientSeed,
        entry.nonce,
        entry.outcome,
        now
      );
    return { ...entry, id, createdAt: now };
  },

  getFairLogs(limit = 30): FairRecord[] {
    const rows = sqlite
      .prepare('SELECT * FROM fair_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      game: String(r.game) as GameId,
      roundRef: String(r.round_ref),
      serverSeedHash: String(r.server_seed_hash),
      serverSeed: String(r.server_seed),
      clientSeed: String(r.client_seed),
      nonce: Number(r.nonce),
      outcome: String(r.outcome),
      createdAt: Number(r.created_at),
    }));
  },

  // ---------- Economy Settings ----------
  getEconomy(): EconomySettings {
    return getEconomyInternal();
  },

  updateEconomy(patch: Partial<EconomySettings>): EconomySettings {
    const setVal = (k: string, v: number) => {
      sqlite
        .prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(k, String(Math.max(0, Math.round(v))));
    };
    if (patch.startingBalance !== undefined) setVal('eco_starting_balance', patch.startingBalance);
    if (patch.dailyBonusAmount !== undefined) setVal('eco_daily_bonus_amount', patch.dailyBonusAmount);
    if (patch.dailyBonusHours !== undefined) setVal('eco_daily_bonus_hours', Math.max(1, patch.dailyBonusHours));
    if (patch.brokeReloadAmount !== undefined) setVal('eco_broke_reload_amount', patch.brokeReloadAmount);
    return getEconomyInternal();
  },

  // ---------- Admin Methods ----------
  adminAdjustBalance(userId: string, delta: number): PublicUser | null {
    const u = this.getUserById(userId);
    if (!u) return null;
    const next = Math.max(0, Math.round(u.mainBalance + delta));
    sqlite.prepare('UPDATE users SET balance = ? WHERE id = ?').run(next, userId);
    return this.getUserById(userId);
  },

  adminSetBalance(userId: string, exactBalance: number): PublicUser | null {
    const u = this.getUserById(userId);
    if (!u) return null;
    const next = Math.max(0, Math.round(exactBalance));
    sqlite.prepare('UPDATE users SET balance = ? WHERE id = ?').run(next, userId);
    return this.getUserById(userId);
  },

  adminResetStats(userId: string): PublicUser | null {
    const eco = getEconomyInternal();
    const res = sqlite
      .prepare(
        'UPDATE users SET balance = ?, wagered = 0, won = 0, games_played = 0, biggest_win = 0, biggest_mult = 0 WHERE id = ?'
      )
      .run(eco.startingBalance, userId);
    if (Number(res.changes) === 0) return null;
    return this.getUserById(userId);
  },

  adminSetBan(userId: string, banned: boolean): PublicUser | null {
    const res = sqlite.prepare('UPDATE users SET is_banned = ? WHERE id = ?').run(banned ? 1 : 0, userId);
    if (Number(res.changes) === 0) return null;
    return this.getUserById(userId);
  },

  adminSetMute(userId: string, muted: boolean): PublicUser | null {
    const res = sqlite.prepare('UPDATE users SET is_muted = ? WHERE id = ?').run(muted ? 1 : 0, userId);
    if (Number(res.changes) === 0) return null;
    return this.getUserById(userId);
  },

  clearChat(): void {
    sqlite.prepare('DELETE FROM chat_messages').run();
  },

  logAdmin(actor: string, action: string, target: string, details: string): AdminLogEntry {
    const id = `al_${crypto.randomUUID().slice(0, 10)}`;
    const now = Date.now();
    sqlite
      .prepare(
        'INSERT INTO admin_logs (id, actor, action, target, details, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(id, actor, action, target, details, now);
    return { id, actor, action, target, details, createdAt: now };
  },

  getAdminLogs(limit = 50): AdminLogEntry[] {
    const rows = sqlite
      .prepare('SELECT * FROM admin_logs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Record<string, unknown>[];
    return rows.map((r) => ({
      id: String(r.id),
      actor: String(r.actor),
      action: String(r.action),
      target: String(r.target),
      details: String(r.details),
      createdAt: Number(r.created_at),
    }));
  },

  getAdminSummary(): {
    totalUsers: number;
    totalBalance: number;
    totalWagered: number;
    totalBets: number;
    bannedCount: number;
  } {
    const row = sqlite
      .prepare(
        'SELECT COUNT(*) as cnt, COALESCE(SUM(balance),0) as bal, COALESCE(SUM(wagered),0) as wag, COALESCE(SUM(games_played),0) as gp, COALESCE(SUM(is_banned),0) as bn FROM users'
      )
      .get() as Record<string, unknown>;
    return {
      totalUsers: Number(row.cnt),
      totalBalance: Number(row.bal),
      totalWagered: Number(row.wag),
      totalBets: Number(row.gp),
      bannedCount: Number(row.bn),
    };
  },

  // ---------- Tournaments ----------
  insertTournament(t: Omit<TournamentView, 'participants'>): void {
    sqlite
      .prepare(
        `INSERT INTO tournaments (id, title, host_id, host_name, duration_sec, start_bank, buy_in, prize_pool, status, started_at, ends_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        t.id,
        t.title,
        t.hostId,
        t.hostName,
        t.durationSec,
        t.startBank,
        t.buyIn,
        t.prizePool,
        t.status,
        t.startedAt,
        t.endsAt,
        t.createdAt
      );
  },

  addTournamentParticipant(tournamentId: string, user: PublicUser, startBank: number): void {
    sqlite
      .prepare(
        `INSERT OR IGNORE INTO tournament_participants (tournament_id, user_id, display_name, avatar_color, balance, joined_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(tournamentId, user.id, user.displayName, user.avatarColor, startBank, Date.now());
  },

  removeTournamentParticipant(tournamentId: string, userId: string): void {
    sqlite
      .prepare('DELETE FROM tournament_participants WHERE tournament_id = ? AND user_id = ?')
      .run(tournamentId, userId);
  },

  updateTournamentState(
    tournamentId: string,
    fields: { status?: TournamentView['status']; prizePool?: number; startedAt?: number | null; endsAt?: number | null }
  ): void {
    if (fields.status !== undefined) {
      sqlite.prepare('UPDATE tournaments SET status = ? WHERE id = ?').run(fields.status, tournamentId);
    }
    if (fields.prizePool !== undefined) {
      sqlite.prepare('UPDATE tournaments SET prize_pool = ? WHERE id = ?').run(fields.prizePool, tournamentId);
    }
    if (fields.startedAt !== undefined) {
      sqlite.prepare('UPDATE tournaments SET started_at = ? WHERE id = ?').run(fields.startedAt, tournamentId);
    }
    if (fields.endsAt !== undefined) {
      sqlite.prepare('UPDATE tournaments SET ends_at = ? WHERE id = ?').run(fields.endsAt, tournamentId);
    }
  },

  setTournamentParticipantResult(tournamentId: string, userId: string, rank: number, prizeWon: number): void {
    sqlite
      .prepare('UPDATE tournament_participants SET rank = ?, prize_won = ? WHERE tournament_id = ? AND user_id = ?')
      .run(rank, prizeWon, tournamentId, userId);
  },

  setActiveTournamentForUser(userId: string, tournamentId: string | null): void {
    sqlite.prepare('UPDATE users SET active_tournament_id = ? WHERE id = ?').run(tournamentId, userId);
  },

  clearActiveTournament(tournamentId: string): void {
    sqlite.prepare('UPDATE users SET active_tournament_id = NULL WHERE active_tournament_id = ?').run(tournamentId);
  },

  getTournamentById(tournamentId: string): TournamentView | null {
    const r = sqlite.prepare('SELECT * FROM tournaments WHERE id = ?').get(tournamentId) as Record<string, unknown> | undefined;
    if (!r) return null;
    const startBank = Number(r.start_bank);
    const pRows = sqlite
      .prepare(
        `SELECT * FROM tournament_participants
         WHERE tournament_id = ?
         ORDER BY CASE WHEN rank IS NOT NULL THEN rank ELSE 9999 END ASC, balance DESC, wagered DESC`
      )
      .all(tournamentId) as Record<string, unknown>[];

    const participants: TournamentParticipant[] = pRows.map((p) => {
      const bal = Number(p.balance);
      return {
        tournamentId,
        userId: String(p.user_id),
        displayName: String(p.display_name),
        avatarColor: String(p.avatar_color),
        balance: bal,
        profit: bal - startBank,
        wagered: Number(p.wagered),
        won: Number(p.won),
        gamesPlayed: Number(p.games_played),
        biggestWin: Number(p.biggest_win),
        rank: p.rank === null || p.rank === undefined ? null : Number(p.rank),
        prizeWon: Number(p.prize_won),
        joinedAt: Number(p.joined_at),
      };
    });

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
      participants,
    };
  },

  getTournaments(limit = 25): TournamentView[] {
    const rows = sqlite
      .prepare(
        `SELECT id FROM tournaments
         WHERE status != 'cancelled'
         ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'lobby' THEN 1 ELSE 2 END, created_at DESC
         LIMIT ?`
      )
      .all(limit) as { id: string }[];
    return rows.map((r) => this.getTournamentById(r.id)!).filter(Boolean);
  },

  getRunningTournamentIds(): Array<{ id: string; endsAt: number }> {
    const rows = sqlite
      .prepare("SELECT id, ends_at FROM tournaments WHERE status = 'running'")
      .all() as Array<{ id: string; ends_at: number }>;
    return rows.map((r) => ({ id: r.id, endsAt: Number(r.ends_at) }));
  },
};
