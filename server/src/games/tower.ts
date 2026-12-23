import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, hmacInt } from '../rng.js';
import type { FeedItem, PublicUser } from '../types.js';

export type TowerDifficulty = 'easy' | 'medium' | 'hard' | 'insane';

const TOWER_CONFIG: Record<TowerDifficulty, { cols: number; safe: number; rows: number }> = {
  easy: { cols: 4, safe: 3, rows: 9 },
  medium: { cols: 3, safe: 2, rows: 9 },
  hard: { cols: 2, safe: 1, rows: 9 },
  insane: { cols: 3, safe: 1, rows: 8 },
};

export function towerMultiplier(rowCount: number, difficulty: TowerDifficulty): number {
  if (rowCount <= 0) return 1;
  const cfg = TOWER_CONFIG[difficulty];
  const prob = (cfg.safe / cfg.cols) ** rowCount;
  return Math.max(1.01, Math.floor((0.97 / prob) * 100) / 100);
}

export interface TowerState {
  active: boolean;
  gameId: string | null;
  bet: number;
  difficulty: TowerDifficulty;
  cols: number;
  rows: number;
  currentRow: number;
  picks: number[]; // chosen col index per cleared row
  traps?: number[][]; // trap col indices per row (revealed on finish)
  currentMultiplier: number;
  nextMultiplier: number;
  potentialPayout: number;
  status: 'idle' | 'playing' | 'won' | 'lost';
  payout: number;
  serverSeedHash: string;
  serverSeed?: string;
}

interface InternalTower {
  gameId: string;
  userId: string;
  bet: number;
  difficulty: TowerDifficulty;
  cols: number;
  rows: number;
  traps: number[][]; // array length = rows, each lists trap column indices
  picks: number[];
  status: 'playing' | 'won' | 'lost';
  payout: number;
  serverSeed: string;
  serverSeedHash: string;
}

export class TowerManager {
  private sessions = new Map<string, InternalTower>();

  public getState(userId: string): TowerState {
    const s = this.sessions.get(userId);
    if (!s) {
      return {
        active: false,
        gameId: null,
        bet: 0,
        difficulty: 'medium',
        cols: 3,
        rows: 9,
        currentRow: 0,
        picks: [],
        currentMultiplier: 1,
        nextMultiplier: towerMultiplier(1, 'medium'),
        potentialPayout: 0,
        status: 'idle',
        payout: 0,
        serverSeedHash: '',
      };
    }
    const done = s.status !== 'playing';
    const currMult = towerMultiplier(s.picks.length, s.difficulty);
    const nextMult = towerMultiplier(s.picks.length + 1, s.difficulty);
    return {
      active: s.status === 'playing',
      gameId: s.gameId,
      bet: s.bet,
      difficulty: s.difficulty,
      cols: s.cols,
      rows: s.rows,
      currentRow: s.picks.length,
      picks: s.picks,
      traps: done ? s.traps : undefined,
      currentMultiplier: currMult,
      nextMultiplier: nextMult,
      potentialPayout: Math.round(s.bet * currMult),
      status: s.status,
      payout: s.payout,
      serverSeedHash: s.serverSeedHash,
      serverSeed: done ? s.serverSeed : undefined,
    };
  }

  public start(
    user: PublicUser,
    bet: number,
    difficulty: TowerDifficulty
  ): { ok: true; state: TowerState; user: PublicUser } | { ok: false; error: string } {
    const prev = this.sessions.get(user.id);
    if (prev && prev.status === 'playing') {
      return { ok: false, error: 'Завершите текущее восхождение' };
    }
    const cfg = TOWER_CONFIG[difficulty];
    if (!cfg) return { ok: false, error: 'Неверная сложность' };
    const amt = Math.round(bet);
    if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };

    const bal = db.debitBalance(user.id, amt);
    if (bal === null) return { ok: false, error: 'Недостаточно фишек' };

    const serverSeed = generateServerSeed();
    const traps: number[][] = [];
    const trapCount = cfg.cols - cfg.safe;
    for (let r = 0; r < cfg.rows; r++) {
      const rowCols = Array.from({ length: cfg.cols }, (_, i) => i);
      const chosen: number[] = [];
      for (let t = 0; t < trapCount; t++) {
        const idx = hmacInt(serverSeed, `tower:${user.id}:r${r}`, amt, rowCols.length, r * 10 + t);
        chosen.push(rowCols.splice(idx, 1)[0]);
      }
      traps.push(chosen);
    }

    this.sessions.set(user.id, {
      gameId: `tw_${crypto.randomUUID().slice(0, 8)}`,
      userId: user.id,
      bet: amt,
      difficulty,
      cols: cfg.cols,
      rows: cfg.rows,
      traps,
      picks: [],
      status: 'playing',
      payout: 0,
      serverSeed,
      serverSeedHash: hashServerSeed(serverSeed),
    });

    return { ok: true, state: this.getState(user.id), user: db.getUserById(user.id)! };
  }

  public pick(
    userId: string,
    col: number
  ): { ok: true; state: TowerState; hitTrap: boolean; user?: PublicUser; feedItem?: FeedItem } | { ok: false; error: string } {
    const s = this.sessions.get(userId);
    if (!s || s.status !== 'playing') return { ok: false, error: 'Нет активной игры' };
    if (!Number.isInteger(col) || col < 0 || col >= s.cols) {
      return { ok: false, error: 'Неверная плита' };
    }

    const rowIdx = s.picks.length;
    const isTrap = s.traps[rowIdx].includes(col);
    s.picks.push(col);

    if (isTrap) {
      s.status = 'lost';
      s.payout = 0;
      const rec = db.recordBet({
        userId,
        game: 'tower',
        bet: s.bet,
        payout: 0,
        multiplier: 0,
        meta: `${s.difficulty} • этаж ${rowIdx + 1}`,
      });
      db.logFair({
        game: 'tower',
        roundRef: s.gameId,
        serverSeedHash: s.serverSeedHash,
        serverSeed: s.serverSeed,
        clientSeed: `tower:${userId}`,
        nonce: s.bet,
        outcome: `trap row ${rowIdx + 1}`,
      });
      return { ok: true, state: this.getState(userId), hitTrap: true, user: rec.user, feedItem: rec.feedItem };
    }

    if (s.picks.length >= s.rows) {
      const rec = this.finishWin(s);
      return { ok: true, state: this.getState(userId), hitTrap: false, user: rec.user, feedItem: rec.feedItem };
    }
    return { ok: true, state: this.getState(userId), hitTrap: false };
  }

  public cashOut(
    userId: string
  ): { ok: true; state: TowerState; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
    const s = this.sessions.get(userId);
    if (!s || s.status !== 'playing') return { ok: false, error: 'Нет активной игры' };
    if (s.picks.length === 0) return { ok: false, error: 'Пройдите хотя бы первый этаж' };
    const rec = this.finishWin(s);
    return { ok: true, state: this.getState(userId), user: rec.user, feedItem: rec.feedItem };
  }

  private finishWin(s: InternalTower): { user: PublicUser; feedItem: FeedItem } {
    const mult = towerMultiplier(s.picks.length, s.difficulty);
    const payout = Math.round(s.bet * mult);
    s.status = 'won';
    s.payout = payout;
    const rec = db.recordBet({
      userId: s.userId,
      game: 'tower',
      bet: s.bet,
      payout,
      multiplier: mult,
      meta: `${s.difficulty} • этаж ${s.picks.length}/${s.rows}`,
      creditPayout: true,
    });
    db.logFair({
      game: 'tower',
      roundRef: s.gameId,
      serverSeedHash: s.serverSeedHash,
      serverSeed: s.serverSeed,
      clientSeed: `tower:${s.userId}`,
      nonce: s.bet,
      outcome: `cashout row ${s.picks.length} (${mult}x)`,
    });
    return rec;
  }
}
