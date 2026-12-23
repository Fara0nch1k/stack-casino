import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import { Server as SocketIOServer, type Socket } from 'socket.io';
import { z } from 'zod';
import { config } from './config.js';
import { db } from './db.js';
import {
  pickAvatarColor,
  resolveUserFromRequest,
  sanitizeDisplayName,
  signSessionToken,
  verifySessionToken,
  verifyTelegramInitData,
} from './auth.js';
import { CrashEngine } from './games/crash.js';
import { RouletteEngine } from './games/roulette.js';
import { DuelsManager } from './games/duels.js';
import { MinesManager } from './games/mines.js';
import { playPlinko, type PlinkoRisk, type PlinkoRows } from './games/plinko.js';
import { BlackjackManager } from './games/blackjack.js';
import { playSlots } from './games/slots.js';
import { playDice } from './games/dice.js';
import { TowerManager, type TowerDifficulty } from './games/tower.js';
import { playWheel, type WheelRisk, type WheelSegments } from './games/wheel.js';
import { HiLoManager } from './games/hilo.js';
import { CASES, openCase, type CaseId } from './games/cases.js';
import { playKeno, type KenoRisk } from './games/keno.js';
import { TournamentManager } from './games/tournaments.js';
import { TelegramBot } from './bot.js';
import type { FeedItem, GameId, OnlinePlayer, PublicUser, RouletteBetType } from './types.js';

declare module 'express-serve-static-core' {
  interface Request {
    user?: PublicUser;
  }
}

const app = express();
app.use(cors({ origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',') }));
app.use(express.json());

const httpServer = http.createServer(app);
const io = new SocketIOServer(httpServer, {
  cors: { origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',') },
});

const bot = new TelegramBot();

// Online presence tracking: socketId -> { userId, game }
const socketUsers = new Map<string, { userId: string; game: GameId }>();

function emitPresence(): void {
  const byUser = new Map<string, OnlinePlayer>();
  for (const entry of socketUsers.values()) {
    const u = db.getUserById(entry.userId);
    if (!u) continue;
    const prev = byUser.get(u.id);
    // Prefer non-lobby game if user has two tabs open
    const game = prev && prev.currentGame !== 'lobby' && entry.game === 'lobby' ? prev.currentGame : entry.game;
    byUser.set(u.id, {
      id: u.id,
      displayName: u.displayName,
      username: u.username,
      avatarColor: u.avatarColor,
      balance: u.balance,
      currentGame: game,
    });
  }
  io.emit('presence:update', [...byUser.values()]);
}

let tournamentsRef: TournamentManager | null = null;

function broadcastUser(user: PublicUser): void {
  io.to(`user:${user.id}`).emit('user:update', user);
  emitPresence();
  if (user.activeTournamentId && tournamentsRef) {
    tournamentsRef.emitList();
  }
}

function broadcastFeed(item: FeedItem): void {
  io.emit('feed:item', item);
  if (item.isBig) {
    io.emit('toast:bigwin', item);
    void bot.notifyBigWin(item);
  }
}

function pushSystemChat(text: string): void {
  const msg = db.addChatMessage({
    userId: 'system',
    displayName: 'STACK',
    avatarColor: '#D4A853',
    text,
    isSystem: true,
  });
  io.emit('chat:message', msg);
}

// ---------- Game Engines ----------
const crash = new CrashEngine({
  onState: (snap) => io.emit('crash:state', snap),
  onTick: (tick) => io.emit('crash:tick', tick),
  onUserUpdated: broadcastUser,
  onFeed: broadcastFeed,
});

const roulette = new RouletteEngine({
  onState: (snap) => io.emit('roulette:state', snap),
  onUserUpdated: broadcastUser,
  onFeed: broadcastFeed,
});

const duels = new DuelsManager({
  onUpdate: (rooms) => io.emit('duels:update', rooms),
  onUserUpdated: broadcastUser,
  onFeed: broadcastFeed,
  onDuelCreated: (duel) => {
    io.emit('toast:duel', duel);
    pushSystemChat(`${duel.creatorName} создал дуэль на ${duel.amount.toLocaleString('ru-RU')} ◈`);
    void bot.notifyDuelCreated(duel);
  },
  onDuelResolved: (duel) => {
    if (duel.winnerName) {
      pushSystemChat(
        `${duel.winnerName} забрал дуэль ${(duel.amount * 2).toLocaleString('ru-RU')} ◈ (${
          duel.resultSide === 'heads' ? 'Орёл' : 'Решка'
        })`
      );
    }
  },
});

const mines = new MinesManager();
const blackjack = new BlackjackManager();
const tower = new TowerManager();
const hilo = new HiLoManager();
const tournaments = new TournamentManager({
  onUpdate: (list) => io.emit('tournaments:update', list),
  onUserUpdated: (user) => {
    io.to(`user:${user.id}`).emit('user:update', user);
    emitPresence();
  },
  onAnnounce: (text) => {
    pushSystemChat(text);
    void bot.notifyText(text);
  },
  onFinished: (t) => io.emit('toast:tournament_end', t),
});
tournamentsRef = tournaments;

// ---------- Admin Auth Helpers ----------
function signAdminToken(actor: string): string {
  const payload = Buffer.from(
    JSON.stringify({ admin: true, actor, exp: Date.now() + 24 * 3600 * 1000 }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', config.jwtSecret).update(`adm:${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAdminToken(token: string | undefined): string | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', config.jwtSecret).update(`adm:${payload}`).digest('base64url');
  if (sig.length !== expected.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      admin?: boolean;
      actor?: string;
      exp?: number;
    };
    if (!data.admin || !data.exp || Date.now() > data.exp) return null;
    return data.actor ?? 'Owner';
  } catch {
    return null;
  }
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const user = resolveUserFromRequest(req.header('authorization'), req.header('x-tg-init-data'));
  if (user?.isAdmin) {
    (req as Request & { adminActor?: string }).adminActor = user.displayName;
    next();
    return;
  }
  const tokenActor = verifyAdminToken(req.header('x-admin-token'));
  if (tokenActor) {
    (req as Request & { adminActor?: string }).adminActor = tokenActor;
    next();
    return;
  }
  res.status(403).json({ error: 'Требуется доступ администратора' });
}

// ---------- Auth Middleware ----------
function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const user = resolveUserFromRequest(req.header('authorization'), req.header('x-tg-init-data'));
  if (!user) {
    res.status(401).json({ error: 'Требуется авторизация' });
    return;
  }
  req.user = user;
  next();
}

// ---------- Public Endpoints ----------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, ts: Date.now(), online: socketUsers.size });
});

app.get('/api/config', (_req, res) => {
  const eco = db.getEconomy();
  res.json({
    allowDevAuth: config.allowDevAuth,
    hasTelegramBot: Boolean(config.botToken),
    adminPinEnabled: config.allowDevAuth || config.hasExplicitAdminPin || config.adminTgIds.size === 0,
    ...eco,
  });
});

// Telegram Mini App Auth
app.post('/api/auth/telegram', (req, res) => {
  const initData = String(req.body?.initData ?? '');
  const tg = verifyTelegramInitData(initData);
  if (!tg) {
    res.status(401).json({ error: 'Неверная подпись Telegram initData' });
    return;
  }
  const user = db.upsertTelegramUser(tg.tgId, tg.username, tg.displayName, pickAvatarColor(tg.tgId));
  const token = signSessionToken(user.id);
  res.json({ token, user });
});

// Local Dev Friend Auth (only enabled when ALLOW_DEV_AUTH=true)
app.post('/api/auth/dev', (req, res) => {
  if (!config.allowDevAuth) {
    res.status(403).json({ error: 'Вход без Telegram отключён' });
    return;
  }
  const parsed = z
    .object({ name: z.string().min(2).max(22) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Введите имя от 2 до 22 символов' });
    return;
  }
  const displayName = sanitizeDisplayName(parsed.data.name);
  const key = displayName
    .toLowerCase()
    .replace(/[^a-z0-9а-яё]+/gi, '_')
    .replace(/^_|_$/g, '') || 'guest';
  const user = db.upsertDevUser(key, displayName, pickAvatarColor(key));
  const token = signSessionToken(user.id);
  res.json({ token, user });
});

// ---------- Authenticated Endpoints ----------
app.get('/api/me', requireAuth, (req, res) => {
  const user = db.getUserById(req.user!.id)!;
  res.json({
    user,
    recentBets: db.getUserBets(user.id, 25),
    minesState: mines.getState(user.id),
    blackjackState: blackjack.getState(user.id),
    towerState: tower.getState(user.id),
    hiloState: hilo.getState(user.id),
  });
});

app.post('/api/bonus', requireAuth, (req, res) => {
  const result = db.claimDailyBonus(req.user!.id);
  if (!result.ok) {
    res.status(400).json({ error: 'Бонус пока недоступен', nextAt: result.nextAt });
    return;
  }
  const updated = db.getUserById(req.user!.id)!;
  broadcastUser(updated);
  res.json({ ...result, user: updated });
});

app.post('/api/reload', requireAuth, (req, res) => {
  const result = db.brokeReload(req.user!.id);
  if (!result.ok) {
    res.status(400).json({ error: result.reason });
    return;
  }
  const updated = db.getUserById(req.user!.id)!;
  broadcastUser(updated);
  res.json({ ...result, user: updated });
});

app.post('/api/transfer', requireAuth, (req, res) => {
  const parsed = z
    .object({
      toUserId: z.string().min(1),
      amount: z.number().finite().min(10).max(1_000_000),
      note: z.string().max(60).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверные данные перевода' });
    return;
  }
  const result = db.transferChips(req.user!.id, parsed.data.toUserId, parsed.data.amount, parsed.data.note);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  broadcastUser(result.from);
  broadcastUser(result.to);
  io.to(`user:${result.to.id}`).emit('toast:tip', {
    fromName: result.from.displayName,
    amount: Math.round(parsed.data.amount),
    note: parsed.data.note,
  });
  pushSystemChat(
    `${result.from.displayName} перевёл ${Math.round(parsed.data.amount).toLocaleString('ru-RU')} ◈ игроку ${result.to.displayName}`
  );
  res.json({ ok: true, user: result.from });
});

app.get('/api/users', requireAuth, (_req, res) => {
  res.json({ users: db.getAllUsers() });
});

app.get('/api/leaderboard', requireAuth, (req, res) => {
  const raw = String(req.query.sort ?? 'balance');
  const sort = ['balance', 'profit', 'biggestWin', 'wagered'].includes(raw)
    ? (raw as 'balance' | 'profit' | 'biggestWin' | 'wagered')
    : 'balance';
  res.json({ users: db.getLeaderboard(sort) });
});

app.get('/api/feed', requireAuth, (_req, res) => {
  res.json({ items: db.getRecentFeed(40) });
});

app.get('/api/chat', requireAuth, (_req, res) => {
  res.json({ messages: db.getRecentChat(60) });
});

app.get('/api/fair', requireAuth, (_req, res) => {
  res.json({ records: db.getFairLogs(40) });
});

// Game Snapshots
app.get('/api/crash/state', requireAuth, (_req, res) => res.json(crash.getSnapshot()));
app.get('/api/roulette/state', requireAuth, (_req, res) => res.json(roulette.getSnapshot()));
app.get('/api/duels', requireAuth, (_req, res) => res.json({ rooms: duels.getRooms() }));

// ---------- Instant Games (REST + live Socket broadcast) ----------
// Mines
app.get('/api/mines/state', requireAuth, (req, res) => res.json(mines.getState(req.user!.id)));
app.post('/api/mines/start', requireAuth, (req, res) => {
  const parsed = z
    .object({ bet: z.number().finite().min(10), minesCount: z.number().int().min(1).max(24) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверные параметры' });
    return;
  }
  const r = mines.start(req.user!, parsed.data.bet, parsed.data.minesCount);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  res.json({ state: r.state, user: r.user });
});
app.post('/api/mines/reveal', requireAuth, (req, res) => {
  const parsed = z.object({ tileIndex: z.number().int().min(0).max(24) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверная клетка' });
    return;
  }
  const r = mines.reveal(req.user!.id, parsed.data.tileIndex);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  if (r.user) broadcastUser(r.user);
  if (r.feedItem) broadcastFeed(r.feedItem);
  res.json({ state: r.state, hitMine: r.hitMine, user: r.user });
});
app.post('/api/mines/cashout', requireAuth, (req, res) => {
  const r = mines.cashOut(req.user!.id);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  broadcastFeed(r.feedItem);
  res.json({ state: r.state, user: r.user });
});

// Plinko
app.post('/api/plinko/drop', requireAuth, (req, res) => {
  const parsed = z
    .object({
      bet: z.number().finite().min(10),
      rows: z.union([z.literal(8), z.literal(12), z.literal(16)]),
      risk: z.enum(['low', 'medium', 'high']),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверные параметры' });
    return;
  }
  const r = playPlinko(req.user!, parsed.data.bet, parsed.data.rows as PlinkoRows, parsed.data.risk as PlinkoRisk);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  // Delay feed emit slightly so the ball visibly lands first
  setTimeout(() => broadcastFeed(r.feedItem), 1600);
  // Broadcast live ball drop to other friends watching Plinko
  io.emit('plinko:drop', r.result);
  res.json({ result: r.result, user: r.user });
});

// Blackjack
app.get('/api/blackjack/state', requireAuth, (req, res) => res.json(blackjack.getState(req.user!.id)));
app.post('/api/blackjack/deal', requireAuth, (req, res) => {
  const parsed = z.object({ bet: z.number().finite().min(10) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверная ставка' });
    return;
  }
  const r = blackjack.deal(req.user!, parsed.data.bet);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  if (r.feedItem) broadcastFeed(r.feedItem);
  res.json({ state: r.state, user: r.user });
});
app.post('/api/blackjack/hit', requireAuth, (req, res) => {
  const r = blackjack.hit(req.user!.id);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  if (r.user) broadcastUser(r.user);
  if (r.feedItem) broadcastFeed(r.feedItem);
  res.json({ state: r.state, user: r.user });
});
app.post('/api/blackjack/stand', requireAuth, (req, res) => {
  const r = blackjack.stand(req.user!.id);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  broadcastFeed(r.feedItem);
  res.json({ state: r.state, user: r.user });
});
app.post('/api/blackjack/double', requireAuth, (req, res) => {
  const r = blackjack.doubleDown(req.user!);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  broadcastFeed(r.feedItem);
  res.json({ state: r.state, user: r.user });
});

// Slots
app.post('/api/slots/spin', requireAuth, (req, res) => {
  const parsed = z.object({ bet: z.number().finite().min(10) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверная ставка' });
    return;
  }
  const r = playSlots(req.user!, parsed.data.bet);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  // Delay feed item slightly until reels settle
  setTimeout(() => broadcastFeed(r.feedItem), 950);
  res.json({ result: r.result, user: r.user });
});

// Dice
app.post('/api/dice/roll', requireAuth, (req, res) => {
  const parsed = z
    .object({
      bet: z.number().finite().min(10),
      target: z.number().finite().min(2).max(98),
      direction: z.enum(['over', 'under']),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверные параметры' });
    return;
  }
  const r = playDice(req.user!, parsed.data.bet, parsed.data.target, parsed.data.direction);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  broadcastFeed(r.feedItem);
  res.json({ result: r.result, user: r.user });
});

// Tower
app.get('/api/tower/state', requireAuth, (req, res) => res.json(tower.getState(req.user!.id)));
app.post('/api/tower/start', requireAuth, (req, res) => {
  const parsed = z
    .object({ bet: z.number().finite().min(10), difficulty: z.enum(['easy', 'medium', 'hard', 'insane']) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверные параметры' });
    return;
  }
  const r = tower.start(req.user!, parsed.data.bet, parsed.data.difficulty as TowerDifficulty);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  res.json({ state: r.state, user: r.user });
});
app.post('/api/tower/pick', requireAuth, (req, res) => {
  const parsed = z.object({ col: z.number().int().min(0).max(3) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверная плита' });
    return;
  }
  const r = tower.pick(req.user!.id, parsed.data.col);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  if (r.user) broadcastUser(r.user);
  if (r.feedItem) broadcastFeed(r.feedItem);
  res.json({ state: r.state, hitTrap: r.hitTrap, user: r.user });
});
app.post('/api/tower/cashout', requireAuth, (req, res) => {
  const r = tower.cashOut(req.user!.id);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  broadcastFeed(r.feedItem);
  res.json({ state: r.state, user: r.user });
});

// Wheel
app.post('/api/wheel/spin', requireAuth, (req, res) => {
  const parsed = z
    .object({
      bet: z.number().finite().min(10),
      segments: z.union([z.literal(10), z.literal(20), z.literal(30), z.literal(50)]),
      risk: z.enum(['low', 'medium', 'high']),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверные параметры' });
    return;
  }
  const r = playWheel(req.user!, parsed.data.bet, parsed.data.segments as WheelSegments, parsed.data.risk as WheelRisk);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  setTimeout(() => broadcastFeed(r.feedItem), 3400);
  res.json({ result: r.result, user: r.user });
});

// Hi-Lo
app.get('/api/hilo/state', requireAuth, (req, res) => res.json(hilo.getState(req.user!.id)));
app.post('/api/hilo/start', requireAuth, (req, res) => {
  const parsed = z.object({ bet: z.number().finite().min(10) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверная ставка' });
    return;
  }
  const r = hilo.start(req.user!, parsed.data.bet);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  res.json({ state: r.state, user: r.user });
});
app.post('/api/hilo/guess', requireAuth, (req, res) => {
  const parsed = z.object({ choice: z.enum(['higher', 'lower']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверный выбор' });
    return;
  }
  const r = hilo.guess(req.user!.id, parsed.data.choice);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  if (r.user) broadcastUser(r.user);
  if (r.feedItem) broadcastFeed(r.feedItem);
  res.json({ state: r.state, won: r.won, user: r.user });
});
app.post('/api/hilo/skip', requireAuth, (req, res) => {
  const r = hilo.skip(req.user!.id);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  res.json({ state: r.state });
});
app.post('/api/hilo/cashout', requireAuth, (req, res) => {
  const r = hilo.cashOut(req.user!.id);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  broadcastFeed(r.feedItem);
  res.json({ state: r.state, user: r.user });
});

// Cases
app.get('/api/cases/list', requireAuth, (_req, res) => res.json({ cases: CASES }));
app.post('/api/cases/open', requireAuth, (req, res) => {
  const parsed = z.object({ caseId: z.enum(['bronze', 'emerald', 'obsidian', 'crown']) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Кейс не найден' });
    return;
  }
  const r = openCase(req.user!, parsed.data.caseId as CaseId);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  setTimeout(() => broadcastFeed(r.feedItem), 4300);
  res.json({ result: r.result, user: r.user });
});

// Keno
app.post('/api/keno/play', requireAuth, (req, res) => {
  const parsed = z
    .object({
      bet: z.number().finite().min(10),
      picks: z.array(z.number().int().min(1).max(40)).min(1).max(10),
      risk: z.enum(['low', 'medium', 'high']),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Выберите от 1 до 10 чисел' });
    return;
  }
  const r = playKeno(req.user!, parsed.data.bet, parsed.data.picks, parsed.data.risk as KenoRisk);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  broadcastUser(r.user);
  setTimeout(() => broadcastFeed(r.feedItem), 1500);
  res.json({ result: r.result, user: r.user });
});

// ---------- Tournaments Endpoints ----------
app.get('/api/tournaments', requireAuth, (_req, res) => {
  res.json({ tournaments: tournaments.list() });
});

app.post('/api/tournaments/create', requireAuth, (req, res) => {
  const parsed = z
    .object({
      title: z.string().max(32).optional(),
      durationMin: z.number().int().min(1).max(180),
      startBank: z.number().finite().min(500).max(1_000_000),
      buyIn: z.number().finite().min(0).max(1_000_000).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверные параметры турнира' });
    return;
  }
  const r = tournaments.create(req.user!, parsed.data);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  res.json({ tournament: r.tournament });
});

app.post('/api/tournaments/:id/join', requireAuth, (req, res) => {
  const r = tournaments.join(req.user!, String(req.params.id));
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/tournaments/:id/leave', requireAuth, (req, res) => {
  const r = tournaments.leave(req.user!.id, String(req.params.id));
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/tournaments/:id/start', requireAuth, (req, res) => {
  const r = tournaments.start(req.user!.id, String(req.params.id), req.user!.isAdmin);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/tournaments/:id/cancel', requireAuth, (req, res) => {
  const r = tournaments.cancel(req.user!.id, String(req.params.id), req.user!.isAdmin);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/tournaments/wallet', requireAuth, (req, res) => {
  const tid = req.body?.tournamentId ? String(req.body.tournamentId) : null;
  const r = tournaments.switchWallet(req.user!.id, tid);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  res.json({ user: r.user });
});

// ---------- Owner Admin Panel API ----------
app.post('/api/admin/login', (req, res) => {
  if (!config.allowDevAuth && config.adminTgIds.size > 0 && !config.hasExplicitAdminPin) {
    res.status(403).json({ error: 'Вход в админ-панель разрешён только по Telegram ID владельца' });
    return;
  }
  const pin = String(req.body?.pin ?? '').trim();
  const a = Buffer.from(pin);
  const b = Buffer.from(config.adminPin);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(401).json({ error: 'Неверный PIN-код владельца' });
    return;
  }
  const token = signAdminToken('Owner');
  res.json({ token });
});

app.get('/api/admin/overview', requireAdmin, (_req, res) => {
  const onlineSet = new Set([...socketUsers.values()].map((s) => s.userId));
  res.json({
    summary: db.getAdminSummary(),
    onlineCount: onlineSet.size,
    onlineIds: [...onlineSet],
    users: db.getAllUsers(),
    tournaments: tournaments.list(),
    economy: db.getEconomy(),
    logs: db.getAdminLogs(40),
  });
});

app.post('/api/admin/users/:id/balance', requireAdmin, (req, res) => {
  const actor = (req as Request & { adminActor?: string }).adminActor ?? 'Owner';
  const parsed = z
    .object({
      mode: z.enum(['add', 'sub', 'set']),
      amount: z.number().finite().min(0).max(100_000_000),
      note: z.string().max(80).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверные параметры' });
    return;
  }
  const targetId = String(req.params.id);
  const prev = db.getUserById(targetId);
  if (!prev) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }
  const amt = Math.round(parsed.data.amount);
  const updated =
    parsed.data.mode === 'add'
      ? db.adminAdjustBalance(targetId, amt)
      : parsed.data.mode === 'sub'
        ? db.adminAdjustBalance(targetId, -amt)
        : db.adminSetBalance(targetId, amt);

  if (!updated) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }

  const label =
    parsed.data.mode === 'add'
      ? `+${amt.toLocaleString('ru-RU')} ◈`
      : parsed.data.mode === 'sub'
        ? `-${amt.toLocaleString('ru-RU')} ◈`
        : `= ${amt.toLocaleString('ru-RU')} ◈`;
  db.logAdmin(actor, 'balance', updated.displayName, `${label}${parsed.data.note ? ` (${parsed.data.note})` : ''}`);
  broadcastUser(updated);
  io.to(`user:${updated.id}`).emit('toast:tip', {
    fromName: 'Администрация',
    amount: parsed.data.mode === 'sub' ? -amt : amt,
    note: parsed.data.note || (parsed.data.mode === 'set' ? `Баланс установлен: ${amt.toLocaleString('ru-RU')} ◈` : undefined),
  });
  res.json({ user: updated });
});

app.post('/api/admin/users/:id/reset', requireAdmin, (req, res) => {
  const actor = (req as Request & { adminActor?: string }).adminActor ?? 'Owner';
  const updated = db.adminResetStats(String(req.params.id));
  if (!updated) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }
  db.logAdmin(actor, 'reset', updated.displayName, 'Сброс баланса и статистики');
  broadcastUser(updated);
  res.json({ user: updated });
});

app.post('/api/admin/users/:id/flags', requireAdmin, (req, res) => {
  const actor = (req as Request & { adminActor?: string }).adminActor ?? 'Owner';
  const id = String(req.params.id);
  let updated: PublicUser | null = db.getUserById(id);
  if (!updated) {
    res.status(404).json({ error: 'Игрок не найден' });
    return;
  }
  if (typeof req.body?.banned === 'boolean') {
    updated = db.adminSetBan(id, req.body.banned);
    db.logAdmin(actor, req.body.banned ? 'ban' : 'unban', updated!.displayName, req.body.banned ? 'Заблокирован' : 'Разблокирован');
  }
  if (typeof req.body?.muted === 'boolean') {
    updated = db.adminSetMute(id, req.body.muted);
    db.logAdmin(actor, req.body.muted ? 'mute' : 'unmute', updated!.displayName, req.body.muted ? 'Чат отключён' : 'Чат включён');
  }
  if (updated) broadcastUser(updated);
  res.json({ user: updated });
});

app.post('/api/admin/rain', requireAdmin, (req, res) => {
  const actor = (req as Request & { adminActor?: string }).adminActor ?? 'Owner';
  const parsed = z
    .object({
      amount: z.number().finite().min(10).max(10_000_000),
      scope: z.enum(['all', 'online']),
      note: z.string().max(80).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверная сумма' });
    return;
  }
  const amt = Math.round(parsed.data.amount);
  const onlineSet = new Set([...socketUsers.values()].map((s) => s.userId));
  const targets = db
    .getAllUsers()
    .filter((u) => parsed.data.scope === 'all' || onlineSet.has(u.id));

  for (const t of targets) {
    const upd = db.adminAdjustBalance(t.id, amt);
    if (upd) {
      broadcastUser(upd);
      io.to(`user:${upd.id}`).emit('toast:tip', {
        fromName: 'Раздача клуба',
        amount: amt,
        note: parsed.data.note,
      });
    }
  }
  db.logAdmin(
    actor,
    'rain',
    parsed.data.scope === 'all' ? 'Все игроки' : 'Онлайн',
    `+${amt.toLocaleString('ru-RU')} ◈ × ${targets.length} чел.`
  );
  pushSystemChat(
    `Раздача от владельца: +${amt.toLocaleString('ru-RU')} ◈ получили ${targets.length} игроков${
      parsed.data.note ? ` — ${parsed.data.note}` : ''
    }`
  );
  res.json({ ok: true, count: targets.length });
});

app.post('/api/admin/announce', requireAdmin, (req, res) => {
  const actor = (req as Request & { adminActor?: string }).adminActor ?? 'Owner';
  const text = String(req.body?.text ?? '').trim().slice(0, 240);
  if (!text) {
    res.status(400).json({ error: 'Пустое объявление' });
    return;
  }
  pushSystemChat(`[ADMIN] ${text}`);
  if (req.body?.sendTelegram) void bot.notifyText(text);
  db.logAdmin(actor, 'announce', 'Чат', text);
  res.json({ ok: true });
});

app.post('/api/admin/chat/clear', requireAdmin, (req, res) => {
  const actor = (req as Request & { adminActor?: string }).adminActor ?? 'Owner';
  db.clearChat();
  io.emit('chat:cleared');
  db.logAdmin(actor, 'clear_chat', 'Чат', 'История очищена');
  res.json({ ok: true });
});

app.post('/api/admin/economy', requireAdmin, (req, res) => {
  const actor = (req as Request & { adminActor?: string }).adminActor ?? 'Owner';
  const parsed = z
    .object({
      startingBalance: z.number().finite().min(100).max(10_000_000).optional(),
      dailyBonusAmount: z.number().finite().min(0).max(10_000_000).optional(),
      dailyBonusHours: z.number().finite().min(1).max(168).optional(),
      brokeReloadAmount: z.number().finite().min(0).max(1_000_000).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Неверные значения' });
    return;
  }
  const economy = db.updateEconomy(parsed.data);
  db.logAdmin(actor, 'economy', 'Экономика', JSON.stringify(economy));
  res.json({ economy });
});

app.post('/api/admin/tournaments/:id/action', requireAdmin, (req, res) => {
  const actor = (req as Request & { adminActor?: string }).adminActor ?? 'Owner';
  const action = String(req.body?.action ?? '');
  const id = String(req.params.id);
  const r =
    action === 'start'
      ? tournaments.start('admin', id, true)
      : action === 'finish'
        ? tournaments.finish(id)
        : tournaments.cancel('admin', id, true);
  if (!r.ok) {
    res.status(400).json({ error: r.error });
    return;
  }
  db.logAdmin(actor, `tournament_${action}`, id, action);
  res.json({ ok: true });
});

// ---------- Socket.IO Auth & Real-Time Actions ----------
io.use((socket, next) => {
  const token = socket.handshake.auth?.token as string | undefined;
  const initData = socket.handshake.auth?.initData as string | undefined;
  let user: PublicUser | null = null;
  if (initData) {
    const tg = verifyTelegramInitData(initData);
    if (tg) {
      user = db.upsertTelegramUser(tg.tgId, tg.username, tg.displayName, pickAvatarColor(tg.tgId));
    }
  }
  if (!user && token) {
    const uid = verifySessionToken(token);
    if (uid) user = db.getUserById(uid);
  }
  if (!user) {
    next(new Error('Unauthorized'));
    return;
  }
  socket.data.userId = user.id;
  next();
});

io.on('connection', (socket: Socket) => {
  const userId = String(socket.data.userId);
  socket.join(`user:${userId}`);
  socketUsers.set(socket.id, { userId, game: 'lobby' });
  db.touchUser(userId);

  // Send immediate full sync snapshot
  socket.emit('sync:init', {
    user: db.getUserById(userId),
    crash: crash.getSnapshot(),
    roulette: roulette.getSnapshot(),
    duels: duels.getRooms(),
    tournaments: tournaments.list(),
    feed: db.getRecentFeed(35),
    chat: db.getRecentChat(50),
  });
  emitPresence();

  socket.on('presence:game', (game: GameId) => {
    const allowed: GameId[] = [
      'lobby',
      'crash',
      'roulette',
      'duels',
      'mines',
      'plinko',
      'blackjack',
      'slots',
      'dice',
      'tower',
      'wheel',
      'hilo',
      'cases',
      'keno',
      'tournaments',
    ];
    if (!allowed.includes(game)) return;
    socketUsers.set(socket.id, { userId, game });
    emitPresence();
  });

  socket.on('chat:send', (rawText: string, ack?: (r: { ok: boolean; error?: string }) => void) => {
    const user = db.getUserById(userId);
    if (!user) return;
    if (user.isBanned || user.isMuted) {
      ack?.({ ok: false, error: user.isBanned ? 'Аккаунт заблокирован' : 'Вам отключили чат' });
      return;
    }
    const text = String(rawText ?? '').trim().slice(0, 220);
    if (!text) {
      ack?.({ ok: false, error: 'Пустое сообщение' });
      return;
    }
    const msg = db.addChatMessage({
      userId: user.id,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      text,
    });
    io.emit('chat:message', msg);
    ack?.({ ok: true });
  });

  socket.on(
    'crash:bet',
    (payload: { amount: number; autoCashout?: number | null }, ack?: (r: { ok: boolean; error?: string }) => void) => {
      const user = db.getUserById(userId);
      if (!user) return;
      const r = crash.placeBet(user, payload?.amount, payload?.autoCashout ?? null);
      ack?.(r.ok ? { ok: true } : { ok: false, error: r.error });
    }
  );

  socket.on('crash:cashout', (ack?: (r: { ok: boolean; error?: string; payout?: number; multiplier?: number }) => void) => {
    const r = crash.cashOut(userId);
    ack?.(r.ok ? { ok: true, payout: r.payout, multiplier: r.multiplier } : { ok: false, error: r.error });
  });

  socket.on(
    'roulette:bet',
    (
      payload: { type: RouletteBetType; amount: number; value?: number },
      ack?: (r: { ok: boolean; error?: string }) => void
    ) => {
      const user = db.getUserById(userId);
      if (!user) return;
      const r = roulette.placeBet(user, payload?.type, payload?.amount, payload?.value);
      ack?.(r.ok ? { ok: true } : { ok: false, error: r.error });
    }
  );

  socket.on(
    'duels:create',
    (
      payload: { amount: number; side: 'heads' | 'tails' },
      ack?: (r: { ok: boolean; error?: string }) => void
    ) => {
      const user = db.getUserById(userId);
      if (!user) return;
      const r = duels.createDuel(user, payload?.amount, payload?.side);
      ack?.(r.ok ? { ok: true } : { ok: false, error: r.error });
    }
  );

  socket.on('duels:cancel', (duelId: string, ack?: (r: { ok: boolean; error?: string }) => void) => {
    const r = duels.cancelDuel(userId, String(duelId ?? ''));
    ack?.(r.ok ? { ok: true } : { ok: false, error: r.error });
  });

  socket.on('duels:join', (duelId: string, ack?: (r: { ok: boolean; error?: string }) => void) => {
    const user = db.getUserById(userId);
    if (!user) return;
    const r = duels.joinDuel(user, String(duelId ?? ''));
    ack?.(r.ok ? { ok: true } : { ok: false, error: r.error });
  });

  socket.on('disconnect', () => {
    socketUsers.delete(socket.id);
    emitPresence();
  });
});

// ---------- Serve built React client in production ----------
if (fs.existsSync(config.clientDistPath)) {
  app.use(express.static(config.clientDistPath));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/socket.io')) {
      next();
      return;
    }
    res.sendFile(path.join(config.clientDistPath, 'index.html'));
  });
}

httpServer.listen(config.port, () => {
  console.log(`[stack-server] Запущен на http://localhost:${config.port}`);
  console.log(`[admin] PIN-код владельца: ${config.adminPin} (меняется через ADMIN_PIN в .env или server/data/admin_pin.txt)`);
  void bot.start();
});

process.on('SIGINT', () => {
  crash.stop();
  roulette.stop();
  tournaments.stop();
  bot.stop();
  httpServer.close();
  process.exit(0);
});
