import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, hmacInt } from '../rng.js';
import type { DuelRoom, FeedItem, PublicUser } from '../types.js';

export interface DuelsCallbacks {
  onUpdate: (rooms: DuelRoom[]) => void;
  onUserUpdated: (user: PublicUser) => void;
  onFeed: (item: FeedItem) => void;
  onDuelCreated?: (duel: DuelRoom) => void;
  onDuelResolved?: (duel: DuelRoom) => void;
}

const FLIP_DURATION_MS = 2800;

export class DuelsManager {
  private cb: DuelsCallbacks;
  private seeds = new Map<string, string>();

  constructor(cb: DuelsCallbacks) {
    this.cb = cb;
  }

  public getRooms(): DuelRoom[] {
    return db.getRecentDuels(28);
  }

  public createDuel(
    user: PublicUser,
    amount: number,
    side: 'heads' | 'tails'
  ): { ok: true; duel: DuelRoom } | { ok: false; error: string } {
    const amt = Math.round(amount);
    if (!Number.isFinite(amt) || amt < 50) return { ok: false, error: 'Минимальная дуэль — 50 ◈' };

    const openMine = this.getRooms().filter((d) => d.status === 'open' && d.creatorId === user.id).length;
    if (openMine >= 3) return { ok: false, error: 'Максимум 3 открытые дуэли одновременно' };

    const newBalance = db.debitBalance(user.id, amt, { wallet: 'main' });
    if (newBalance === null) return { ok: false, error: 'Недостаточно фишек на основном балансе' };

    const seed = generateServerSeed();
    const id = `d_${crypto.randomUUID().slice(0, 8)}`;
    const duel: DuelRoom = {
      id,
      creatorId: user.id,
      creatorName: user.displayName,
      creatorColor: user.avatarColor,
      creatorSide: side === 'tails' ? 'tails' : 'heads',
      amount: amt,
      status: 'open',
      opponentId: null,
      opponentName: null,
      opponentColor: null,
      resultSide: null,
      winnerId: null,
      winnerName: null,
      serverSeedHash: hashServerSeed(seed),
      serverSeed: null,
      createdAt: Date.now(),
      resolvedAt: null,
      flipStartsAt: null,
    };

    this.seeds.set(id, seed);
    db.insertDuel(duel);
    this.cb.onUserUpdated(db.getUserById(user.id)!);
    this.cb.onUpdate(this.getRooms());
    this.cb.onDuelCreated?.(duel);
    return { ok: true, duel };
  }

  public cancelDuel(userId: string, duelId: string): { ok: true } | { ok: false; error: string } {
    const duel = db.getDuelById(duelId);
    if (!duel) return { ok: false, error: 'Дуэль не найдена' };
    if (duel.creatorId !== userId) return { ok: false, error: 'Это не ваша дуэль' };
    if (duel.status !== 'open') return { ok: false, error: 'Дуэль уже началась' };

    duel.status = 'cancelled';
    db.updateDuel(duel);
    this.seeds.delete(duelId);

    db.creditBalance(userId, duel.amount, { wallet: 'main' });
    this.cb.onUserUpdated(db.getUserById(userId)!);
    this.cb.onUpdate(this.getRooms());
    return { ok: true };
  }

  public joinDuel(user: PublicUser, duelId: string): { ok: true; duel: DuelRoom } | { ok: false; error: string } {
    const duel = db.getDuelById(duelId);
    if (!duel) return { ok: false, error: 'Дуэль не найдена' };
    if (duel.status !== 'open') return { ok: false, error: 'Эта дуэль уже занята' };
    if (duel.creatorId === user.id) return { ok: false, error: 'Нельзя играть против самого себя' };

    const newBalance = db.debitBalance(user.id, duel.amount, { wallet: 'main' });
    if (newBalance === null) return { ok: false, error: 'Недостаточно фишек на основном балансе' };

    const serverSeed = this.seeds.get(duelId) ?? generateServerSeed();
    const flip = hmacInt(serverSeed, `duel:${duel.creatorId}:${user.id}`, duel.amount, 2);
    const resultSide: 'heads' | 'tails' = flip === 0 ? 'heads' : 'tails';
    const creatorWon = resultSide === duel.creatorSide;

    duel.status = 'flipping';
    duel.opponentId = user.id;
    duel.opponentName = user.displayName;
    duel.opponentColor = user.avatarColor;
    duel.resultSide = resultSide;
    duel.winnerId = creatorWon ? duel.creatorId : user.id;
    duel.winnerName = creatorWon ? duel.creatorName : user.displayName;
    duel.flipStartsAt = Date.now();
    duel.serverSeed = serverSeed;

    db.updateDuel(duel);
    this.cb.onUserUpdated(db.getUserById(user.id)!);
    this.cb.onUpdate(this.getRooms());

    // Resolve payout right after synchronized flip animation
    setTimeout(() => {
      duel.status = 'done';
      duel.resolvedAt = Date.now();
      db.updateDuel(duel);
      this.seeds.delete(duelId);

      const pot = duel.amount * 2;
      const loserId = creatorWon ? user.id : duel.creatorId;
      const winnerId = creatorWon ? duel.creatorId : user.id;

      const winRec = db.recordBet({
        userId: winnerId,
        game: 'duels',
        bet: duel.amount,
        payout: pot,
        multiplier: 2,
        meta: `Победа над ${creatorWon ? user.displayName : duel.creatorName}`,
        creditPayout: true,
        wallet: 'main',
      });
      const loseRec = db.recordBet({
        userId: loserId,
        game: 'duels',
        bet: duel.amount,
        payout: 0,
        multiplier: 0,
        meta: `Дуэль (${resultSide === 'heads' ? 'Орёл' : 'Решка'})`,
        wallet: 'main',
      });

      db.logFair({
        game: 'duels',
        roundRef: duel.id,
        serverSeedHash: duel.serverSeedHash,
        serverSeed,
        clientSeed: `duel:${duel.creatorId}:${user.id}`,
        nonce: duel.amount,
        outcome: `${resultSide} → ${duel.winnerName}`,
      });

      this.cb.onUserUpdated(winRec.user);
      this.cb.onUserUpdated(loseRec.user);
      this.cb.onFeed(winRec.feedItem);
      this.cb.onUpdate(this.getRooms());
      this.cb.onDuelResolved?.(duel);
    }, FLIP_DURATION_MS);

    return { ok: true, duel };
  }
}
