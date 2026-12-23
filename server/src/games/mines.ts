import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, shuffleWithSeed } from '../rng.js';
import type { FeedItem, MinesState, PublicUser } from '../types.js';

interface InternalMines {
  gameId: string;
  userId: string;
  bet: number;
  minesCount: number;
  minePositions: number[];
  revealed: number[];
  serverSeed: string;
  serverSeedHash: string;
  status: 'playing' | 'won' | 'lost';
  payout: number;
}

const TOTAL_TILES = 25;

export function minesMultiplier(revealedCount: number, minesCount: number): number {
  if (revealedCount <= 0) return 1;
  let prob = 1;
  for (let i = 0; i < revealedCount; i++) {
    prob *= (TOTAL_TILES - minesCount - i) / (TOTAL_TILES - i);
  }
  const raw = (0.97 / prob);
  return Math.max(1.01, Math.floor(raw * 100) / 100);
}

export class MinesManager {
  private sessions = new Map<string, InternalMines>();

  public getState(userId: string): MinesState {
    const s = this.sessions.get(userId);
    if (!s) {
      return {
        active: false,
        gameId: null,
        bet: 0,
        minesCount: 3,
        revealed: [],
        currentMultiplier: 1,
        nextMultiplier: minesMultiplier(1, 3),
        potentialPayout: 0,
        serverSeedHash: '',
        status: 'idle',
        payout: 0,
      };
    }
    const currMult = minesMultiplier(s.revealed.length, s.minesCount);
    const nextMult = minesMultiplier(s.revealed.length + 1, s.minesCount);
    const done = s.status !== 'playing';
    return {
      active: s.status === 'playing',
      gameId: s.gameId,
      bet: s.bet,
      minesCount: s.minesCount,
      revealed: s.revealed,
      minePositions: done ? s.minePositions : undefined,
      currentMultiplier: currMult,
      nextMultiplier: nextMult,
      potentialPayout: Math.round(s.bet * currMult),
      serverSeedHash: s.serverSeedHash,
      serverSeed: done ? s.serverSeed : undefined,
      status: s.status,
      payout: s.payout,
    };
  }

  public start(
    user: PublicUser,
    bet: number,
    minesCount: number
  ): { ok: true; state: MinesState; user: PublicUser } | { ok: false; error: string } {
    const existing = this.sessions.get(user.id);
    if (existing && existing.status === 'playing') {
      return { ok: false, error: 'Завершите текущую игру в Сапёр' };
    }
    const amt = Math.round(bet);
    const mines = Math.round(minesCount);
    if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };
    if (mines < 1 || mines > 24) return { ok: false, error: 'От 1 до 24 мин' };

    const bal = db.debitBalance(user.id, amt);
    if (bal === null) return { ok: false, error: 'Недостаточно фишек' };

    const serverSeed = generateServerSeed();
    const indices = Array.from({ length: TOTAL_TILES }, (_, i) => i);
    const shuffled = shuffleWithSeed(indices, serverSeed, `mines:${user.id}`, amt);
    const minePositions = shuffled.slice(0, mines).sort((a, b) => a - b);

    const session: InternalMines = {
      gameId: `mn_${crypto.randomUUID().slice(0, 8)}`,
      userId: user.id,
      bet: amt,
      minesCount: mines,
      minePositions,
      revealed: [],
      serverSeed,
      serverSeedHash: hashServerSeed(serverSeed),
      status: 'playing',
      payout: 0,
    };

    this.sessions.set(user.id, session);
    return { ok: true, state: this.getState(user.id), user: db.getUserById(user.id)! };
  }

  public reveal(
    userId: string,
    tileIndex: number
  ): { ok: true; state: MinesState; hitMine: boolean; user?: PublicUser; feedItem?: FeedItem } | { ok: false; error: string } {
    const s = this.sessions.get(userId);
    if (!s || s.status !== 'playing') return { ok: false, error: 'Нет активной игры' };
    if (!Number.isInteger(tileIndex) || tileIndex < 0 || tileIndex >= TOTAL_TILES) {
      return { ok: false, error: 'Неверная клетка' };
    }
    if (s.revealed.includes(tileIndex)) {
      return { ok: false, error: 'Клетка уже открыта' };
    }

    if (s.minePositions.includes(tileIndex)) {
      s.status = 'lost';
      s.revealed.push(tileIndex);
      s.payout = 0;

      const { user, feedItem } = db.recordBet({
        userId,
        game: 'mines',
        bet: s.bet,
        payout: 0,
        multiplier: 0,
        meta: `${s.minesCount} мин • взрыв`,
      });
      db.logFair({
        game: 'mines',
        roundRef: s.gameId,
        serverSeedHash: s.serverSeedHash,
        serverSeed: s.serverSeed,
        clientSeed: `mines:${userId}`,
        nonce: s.bet,
        outcome: `mines=[${s.minePositions.join(',')}]`,
      });
      return { ok: true, state: this.getState(userId), hitMine: true, user, feedItem };
    }

    s.revealed.push(tileIndex);
    const safeTotal = TOTAL_TILES - s.minesCount;
    if (s.revealed.length >= safeTotal) {
      const cash = this.finishWin(s);
      return { ok: true, state: this.getState(userId), hitMine: false, user: cash.user, feedItem: cash.feedItem };
    }
    return { ok: true, state: this.getState(userId), hitMine: false };
  }

  public cashOut(
    userId: string
  ): { ok: true; state: MinesState; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
    const s = this.sessions.get(userId);
    if (!s || s.status !== 'playing') return { ok: false, error: 'Нет активной игры' };
    if (s.revealed.length === 0) return { ok: false, error: 'Откройте хотя бы одну клетку' };

    const { user, feedItem } = this.finishWin(s);
    return { ok: true, state: this.getState(userId), user, feedItem };
  }

  private finishWin(s: InternalMines): { user: PublicUser; feedItem: FeedItem } {
    const mult = minesMultiplier(s.revealed.length, s.minesCount);
    const payout = Math.round(s.bet * mult);
    s.status = 'won';
    s.payout = payout;

    const rec = db.recordBet({
      userId: s.userId,
      game: 'mines',
      bet: s.bet,
      payout,
      multiplier: mult,
      meta: `${s.minesCount} мин • ${s.revealed.length} алм.`,
      creditPayout: true,
    });
    db.logFair({
      game: 'mines',
      roundRef: s.gameId,
      serverSeedHash: s.serverSeedHash,
      serverSeed: s.serverSeed,
      clientSeed: `mines:${s.userId}`,
      nonce: s.bet,
      outcome: `mines=[${s.minePositions.join(',')}]`,
    });
    return rec;
  }
}
