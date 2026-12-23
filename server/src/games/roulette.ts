import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, hmacInt } from '../rng.js';
import type {
  FeedItem,
  PublicUser,
  RouletteBetEntry,
  RouletteBetType,
  RouletteHistoryItem,
  RouletteSnapshot,
} from '../types.js';

export const WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14,
  31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

const RED_NUMBERS = new Set([
  1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36,
]);

export function getNumberColor(n: number): 'red' | 'black' | 'green' {
  if (n === 0) return 'green';
  return RED_NUMBERS.has(n) ? 'red' : 'black';
}

function evaluateBet(bet: RouletteBetEntry, resultNumber: number): number {
  const color = getNumberColor(resultNumber);
  switch (bet.type) {
    case 'straight':
      return bet.value === resultNumber ? bet.amount * 36 : 0;
    case 'green':
      return resultNumber === 0 ? bet.amount * 36 : 0;
    case 'red':
      return color === 'red' ? bet.amount * 2 : 0;
    case 'black':
      return color === 'black' ? bet.amount * 2 : 0;
    case 'even':
      return resultNumber > 0 && resultNumber % 2 === 0 ? bet.amount * 2 : 0;
    case 'odd':
      return resultNumber > 0 && resultNumber % 2 === 1 ? bet.amount * 2 : 0;
    case 'low':
      return resultNumber >= 1 && resultNumber <= 18 ? bet.amount * 2 : 0;
    case 'high':
      return resultNumber >= 19 && resultNumber <= 36 ? bet.amount * 2 : 0;
    case 'dozen1':
      return resultNumber >= 1 && resultNumber <= 12 ? bet.amount * 3 : 0;
    case 'dozen2':
      return resultNumber >= 13 && resultNumber <= 24 ? bet.amount * 3 : 0;
    case 'dozen3':
      return resultNumber >= 25 && resultNumber <= 36 ? bet.amount * 3 : 0;
    case 'col1':
      return resultNumber > 0 && resultNumber % 3 === 1 ? bet.amount * 3 : 0;
    case 'col2':
      return resultNumber > 0 && resultNumber % 3 === 2 ? bet.amount * 3 : 0;
    case 'col3':
      return resultNumber > 0 && resultNumber % 3 === 0 ? bet.amount * 3 : 0;
    default:
      return 0;
  }
}

export interface RouletteCallbacks {
  onState: (snapshot: RouletteSnapshot) => void;
  onUserUpdated: (user: PublicUser) => void;
  onFeed: (item: FeedItem) => void;
}

const BETTING_MS = 14000;
const SPINNING_MS = 6200;
const RESULT_MS = 4000;

export class RouletteEngine {
  private roundId = 100;
  private phase: 'betting' | 'spinning' | 'result' = 'betting';
  private phaseEndsAt = 0;
  private phaseDurationMs = BETTING_MS;
  private serverSeed = '';
  private serverSeedHash = '';
  private lastServerSeed: string | null = null;
  private resultNumber = 0;
  private spinSeed = 0;
  private bets: RouletteBetEntry[] = [];
  private history: RouletteHistoryItem[] = [];
  private timer: NodeJS.Timeout | null = null;
  private cb: RouletteCallbacks;

  constructor(cb: RouletteCallbacks) {
    this.cb = cb;
    this.startBetting();
  }

  public stop(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  public getSnapshot(): RouletteSnapshot {
    return {
      roundId: this.roundId,
      phase: this.phase,
      phaseEndsAt: this.phaseEndsAt,
      phaseDurationMs: this.phaseDurationMs,
      resultNumber: this.phase === 'betting' ? null : this.resultNumber,
      resultColor: this.phase === 'betting' ? null : getNumberColor(this.resultNumber),
      serverSeedHash: this.serverSeedHash,
      lastServerSeed: this.lastServerSeed,
      bets: this.bets,
      history: this.history.slice(0, 20),
      spinSeed: this.spinSeed,
    };
  }

  public placeBet(
    user: PublicUser,
    type: RouletteBetType,
    amount: number,
    value?: number
  ): { ok: true; balance: number } | { ok: false; error: string } {
    if (this.phase !== 'betting') {
      return { ok: false, error: 'Приём ставок закрыт — колесо крутится' };
    }
    const amt = Math.round(amount);
    if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };
    if (type === 'straight') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 36) {
        return { ok: false, error: 'Неверное число' };
      }
    }
    const userCount = this.bets.filter((b) => b.userId === user.id).length;
    if (userCount >= 18) return { ok: false, error: 'Слишком много ставок в одном раунде' };

    const newBalance = db.debitBalance(user.id, amt);
    if (newBalance === null) return { ok: false, error: 'Недостаточно фишек' };

    this.bets.push({
      id: `rb_${crypto.randomUUID().slice(0, 8)}`,
      userId: user.id,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      type,
      value: type === 'straight' ? value : undefined,
      amount: amt,
    });

    this.cb.onUserUpdated(db.getUserById(user.id)!);
    this.cb.onState(this.getSnapshot());
    return { ok: true, balance: newBalance };
  }

  private startBetting(): void {
    this.roundId = db.getCounter('roulette_round', 501);
    this.phase = 'betting';
    this.phaseDurationMs = BETTING_MS;
    this.phaseEndsAt = Date.now() + BETTING_MS;
    this.serverSeed = generateServerSeed();
    this.serverSeedHash = hashServerSeed(this.serverSeed);
    this.resultNumber = hmacInt(this.serverSeed, `roulette:${this.roundId}`, this.roundId, 37);
    this.spinSeed = hmacInt(this.serverSeed, `spin:${this.roundId}`, this.roundId, 10000);
    this.bets = [];

    this.cb.onState(this.getSnapshot());
    this.timer = setTimeout(() => this.startSpin(), BETTING_MS);
  }

  private startSpin(): void {
    this.phase = 'spinning';
    this.phaseDurationMs = SPINNING_MS;
    this.phaseEndsAt = Date.now() + SPINNING_MS;
    this.cb.onState(this.getSnapshot());
    this.timer = setTimeout(() => this.finishSpin(), SPINNING_MS);
  }

  private finishSpin(): void {
    this.phase = 'result';
    this.phaseDurationMs = RESULT_MS;
    this.phaseEndsAt = Date.now() + RESULT_MS;
    this.lastServerSeed = this.serverSeed;

    const color = getNumberColor(this.resultNumber);
    // Group bets per user so feed isn't spammed if a friend covers 6 numbers
    const perUser = new Map<string, { bet: number; payout: number }>();
    for (const bet of this.bets) {
      const win = evaluateBet(bet, this.resultNumber);
      bet.payout = win;
      const prev = perUser.get(bet.userId) ?? { bet: 0, payout: 0 };
      prev.bet += bet.amount;
      prev.payout += win;
      perUser.set(bet.userId, prev);
    }

    for (const [userId, totals] of perUser.entries()) {
      const mult = totals.bet > 0 ? totals.payout / totals.bet : 0;
      const { user, feedItem } = db.recordBet({
        userId,
        game: 'roulette',
        bet: totals.bet,
        payout: totals.payout,
        multiplier: mult,
        meta: `Сектор ${this.resultNumber} (${color === 'red' ? 'красное' : color === 'black' ? 'чёрное' : 'зеро'})`,
        creditPayout: true,
      });
      this.cb.onUserUpdated(user);
      this.cb.onFeed(feedItem);
    }

    this.history.unshift({
      roundId: this.roundId,
      number: this.resultNumber,
      color,
      serverSeedHash: this.serverSeedHash,
      serverSeed: this.serverSeed,
      endedAt: Date.now(),
    });
    if (this.history.length > 30) this.history.pop();

    db.logFair({
      game: 'roulette',
      roundRef: `#${this.roundId}`,
      serverSeedHash: this.serverSeedHash,
      serverSeed: this.serverSeed,
      clientSeed: `roulette:${this.roundId}`,
      nonce: this.roundId,
      outcome: `${this.resultNumber} (${color})`,
    });

    this.cb.onState(this.getSnapshot());
    this.timer = setTimeout(() => this.startBetting(), RESULT_MS);
  }
}
