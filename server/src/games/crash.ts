import { db } from '../db.js';
import { computeCrashPoint, generateServerSeed, hashServerSeed } from '../rng.js';
import type { CrashHistoryItem, CrashPlayerBet, CrashSnapshot, FeedItem, PublicUser } from '../types.js';

export interface CrashCallbacks {
  onState: (snapshot: CrashSnapshot) => void;
  onTick: (data: { roundId: number; multiplier: number; elapsedMs: number }) => void;
  onUserUpdated: (user: PublicUser) => void;
  onFeed: (item: FeedItem) => void;
}

const WAIT_MS = 6500;
const CRASHED_MS = 3800;
const GROWTH_RATE = 0.000072; // ~9.6s to 2x, ~22.3s to 5x, ~32s to 10x

export function multiplierAtElapsed(ms: number): number {
  const m = Math.exp(GROWTH_RATE * Math.max(0, ms));
  return Math.max(1.0, Math.floor(m * 100) / 100);
}

export class CrashEngine {
  private roundId = 100;
  private phase: 'waiting' | 'flying' | 'crashed' = 'waiting';
  private serverSeed = '';
  private serverSeedHash = '';
  private lastServerSeed: string | null = null;
  private crashPoint = 1.0;
  private multiplier = 1.0;
  private startsAt = 0;
  private flightStartedAt = 0;
  private bets = new Map<string, CrashPlayerBet>();
  private history: CrashHistoryItem[] = [];
  private timer: NodeJS.Timeout | null = null;
  private tickInterval: NodeJS.Timeout | null = null;
  private cb: CrashCallbacks;

  constructor(cb: CrashCallbacks) {
    this.cb = cb;
    // Seed a short starting history visually only? No, keep honest empty or real rounds!
    this.startWaitingRound();
  }

  public stop(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.tickInterval) clearInterval(this.tickInterval);
  }

  public getSnapshot(): CrashSnapshot {
    const elapsedMs =
      this.phase === 'flying'
        ? Date.now() - this.flightStartedAt
        : this.phase === 'crashed'
          ? Math.round(Math.log(Math.max(1, this.crashPoint)) / GROWTH_RATE)
          : 0;
    return {
      roundId: this.roundId,
      phase: this.phase,
      multiplier: this.multiplier,
      crashPoint: this.phase === 'crashed' ? this.crashPoint : null,
      startsAt: this.startsAt,
      elapsedMs,
      serverSeedHash: this.serverSeedHash,
      lastServerSeed: this.lastServerSeed,
      bets: [...this.bets.values()].sort((a, b) => b.amount - a.amount),
      history: this.history.slice(0, 20),
    };
  }

  public placeBet(
    user: PublicUser,
    amount: number,
    autoCashout: number | null
  ): { ok: true; balance: number } | { ok: false; error: string } {
    if (this.phase !== 'waiting') {
      return { ok: false, error: 'Раунд уже идёт — дождитесь следующего' };
    }
    const amt = Math.round(amount);
    if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимальная ставка 10 ◈' };
    if (this.bets.has(user.id)) return { ok: false, error: 'Ставка в этом раунде уже сделана' };

    const cleanAuto =
      autoCashout && Number.isFinite(autoCashout) && autoCashout >= 1.05
        ? Math.min(250, Math.round(autoCashout * 100) / 100)
        : null;

    const newBalance = db.debitBalance(user.id, amt);
    if (newBalance === null) return { ok: false, error: 'Недостаточно фишек' };

    this.bets.set(user.id, {
      userId: user.id,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      amount: amt,
      autoCashout: cleanAuto,
      cashedOutAt: null,
      payout: 0,
    });

    const updated = db.getUserById(user.id)!;
    this.cb.onUserUpdated(updated);
    this.cb.onState(this.getSnapshot());
    return { ok: true, balance: newBalance };
  }

  public cashOut(userId: string): { ok: true; payout: number; multiplier: number } | { ok: false; error: string } {
    if (this.phase !== 'flying') {
      return { ok: false, error: 'Раунд не активен' };
    }
    const bet = this.bets.get(userId);
    if (!bet) return { ok: false, error: 'У вас нет ставки в этом раунде' };
    if (bet.cashedOutAt !== null) return { ok: false, error: 'Вы уже забрали выигрыш' };

    const elapsed = Date.now() - this.flightStartedAt;
    const current = Math.min(this.crashPoint, multiplierAtElapsed(elapsed));
    if (current >= this.crashPoint) {
      return { ok: false, error: 'Не успели — график упал' };
    }

    return this.executeCashout(bet, current);
  }

  private executeCashout(bet: CrashPlayerBet, atMultiplier: number): { ok: true; payout: number; multiplier: number } {
    const mult = Math.max(1.0, Math.floor(atMultiplier * 100) / 100);
    const payout = Math.round(bet.amount * mult);
    bet.cashedOutAt = mult;
    bet.payout = payout;

    const { user, feedItem } = db.recordBet({
      userId: bet.userId,
      game: 'crash',
      bet: bet.amount,
      payout,
      multiplier: mult,
      meta: `${mult.toFixed(2)}x (Раунд #${this.roundId})`,
      creditPayout: true,
    });

    this.cb.onUserUpdated(user);
    this.cb.onFeed(feedItem);
    this.cb.onState(this.getSnapshot());
    return { ok: true, payout, multiplier: mult };
  }

  private startWaitingRound(): void {
    this.roundId = db.getCounter('crash_round', 1001);
    this.phase = 'waiting';
    this.serverSeed = generateServerSeed();
    this.serverSeedHash = hashServerSeed(this.serverSeed);
    this.crashPoint = computeCrashPoint(this.serverSeed, this.roundId);
    this.multiplier = 1.0;
    this.bets.clear();
    this.startsAt = Date.now() + WAIT_MS;

    this.cb.onState(this.getSnapshot());
    this.timer = setTimeout(() => this.startFlight(), WAIT_MS);
  }

  private startFlight(): void {
    this.phase = 'flying';
    this.flightStartedAt = Date.now();
    this.multiplier = 1.0;
    this.cb.onState(this.getSnapshot());

    if (this.crashPoint <= 1.0) {
      this.endRound();
      return;
    }

    this.tickInterval = setInterval(() => {
      const elapsed = Date.now() - this.flightStartedAt;
      const liveMult = multiplierAtElapsed(elapsed);

      // Process auto-cashouts strictly below crashPoint
      for (const bet of this.bets.values()) {
        if (bet.cashedOutAt === null && bet.autoCashout !== null && liveMult >= bet.autoCashout) {
          if (bet.autoCashout < this.crashPoint) {
            this.executeCashout(bet, bet.autoCashout);
          }
        }
      }

      if (liveMult >= this.crashPoint) {
        this.multiplier = this.crashPoint;
        this.endRound();
        return;
      }

      this.multiplier = liveMult;
      this.cb.onTick({ roundId: this.roundId, multiplier: liveMult, elapsedMs: elapsed });
    }, 75);
  }

  private endRound(): void {
    if (this.tickInterval) {
      clearInterval(this.tickInterval);
      this.tickInterval = null;
    }
    this.phase = 'crashed';
    this.multiplier = this.crashPoint;
    this.lastServerSeed = this.serverSeed;

    // Record losses for everyone who didn't cash out
    for (const bet of this.bets.values()) {
      if (bet.cashedOutAt === null) {
        const { user, feedItem } = db.recordBet({
          userId: bet.userId,
          game: 'crash',
          bet: bet.amount,
          payout: 0,
          multiplier: 0,
          meta: `Краш ${this.crashPoint.toFixed(2)}x`,
        });
        this.cb.onUserUpdated(user);
        this.cb.onFeed(feedItem);
      }
    }

    const histItem: CrashHistoryItem = {
      roundId: this.roundId,
      crashPoint: this.crashPoint,
      serverSeedHash: this.serverSeedHash,
      serverSeed: this.serverSeed,
      endedAt: Date.now(),
    };
    this.history.unshift(histItem);
    if (this.history.length > 30) this.history.pop();

    db.logFair({
      game: 'crash',
      roundRef: `#${this.roundId}`,
      serverSeedHash: this.serverSeedHash,
      serverSeed: this.serverSeed,
      clientSeed: `crash:${this.roundId}`,
      nonce: this.roundId,
      outcome: `${this.crashPoint.toFixed(2)}x`,
    });

    this.cb.onState(this.getSnapshot());
    this.timer = setTimeout(() => this.startWaitingRound(), CRASHED_MS);
  }
}
