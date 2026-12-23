import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, hmacInt } from '../rng.js';
import type { Card, FeedItem, PublicUser } from '../types.js';

const SUITS: Card['suit'][] = ['S', 'H', 'D', 'C'];
const RANKS: Card['rank'][] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export function rankValue(rank: Card['rank']): number {
  return RANKS.indexOf(rank) + 1; // A=1 .. K=13
}

function drawCard(seed: string, clientSeed: string, nonce: number, cursor: number): Card {
  const idx = hmacInt(seed, clientSeed, nonce, 52, cursor);
  return {
    suit: SUITS[Math.floor(idx / 13)],
    rank: RANKS[idx % 13],
  };
}

export function hiloStepOdds(currentRank: Card['rank']): {
  higherMult: number;
  lowerMult: number;
  higherChance: number;
  lowerChance: number;
} {
  const v = rankValue(currentRank); // 1..13
  // Ties count as push-win if equal except on extremes? Classic Stake HiLo:
  // Higher means >= current (for A means strictly > A = 12/13; for K means = K = 1/13)
  const higherCount = v === 1 ? 12 : 14 - v;
  const lowerCount = v === 13 ? 12 : v;
  const higherChance = higherCount / 13;
  const lowerChance = lowerCount / 13;
  return {
    higherChance: Math.round(higherChance * 1000) / 10,
    lowerChance: Math.round(lowerChance * 1000) / 10,
    higherMult: Math.max(1.04, Math.floor((0.97 / higherChance) * 100) / 100),
    lowerMult: Math.max(1.04, Math.floor((0.97 / lowerChance) * 100) / 100),
  };
}

export interface HiLoState {
  active: boolean;
  gameId: string | null;
  bet: number;
  currentCard: Card | null;
  history: Card[];
  multiplier: number;
  potentialPayout: number;
  higherMult: number;
  lowerMult: number;
  higherChance: number;
  lowerChance: number;
  status: 'idle' | 'playing' | 'won' | 'lost';
  payout: number;
  serverSeedHash: string;
  serverSeed?: string;
}

interface InternalHiLo {
  gameId: string;
  userId: string;
  bet: number;
  currentCard: Card;
  history: Card[];
  cursor: number;
  multiplier: number;
  status: 'playing' | 'won' | 'lost';
  payout: number;
  serverSeed: string;
  serverSeedHash: string;
}

export class HiLoManager {
  private sessions = new Map<string, InternalHiLo>();

  public getState(userId: string): HiLoState {
    const s = this.sessions.get(userId);
    if (!s) {
      return {
        active: false,
        gameId: null,
        bet: 0,
        currentCard: null,
        history: [],
        multiplier: 1,
        potentialPayout: 0,
        higherMult: 0,
        lowerMult: 0,
        higherChance: 0,
        lowerChance: 0,
        status: 'idle',
        payout: 0,
        serverSeedHash: '',
      };
    }
    const odds = hiloStepOdds(s.currentCard.rank);
    const done = s.status !== 'playing';
    return {
      active: s.status === 'playing',
      gameId: s.gameId,
      bet: s.bet,
      currentCard: s.currentCard,
      history: s.history.slice(-10),
      multiplier: Math.round(s.multiplier * 100) / 100,
      potentialPayout: Math.round(s.bet * s.multiplier),
      ...odds,
      status: s.status,
      payout: s.payout,
      serverSeedHash: s.serverSeedHash,
      serverSeed: done ? s.serverSeed : undefined,
    };
  }

  public start(
    user: PublicUser,
    bet: number
  ): { ok: true; state: HiLoState; user: PublicUser } | { ok: false; error: string } {
    const prev = this.sessions.get(user.id);
    if (prev && prev.status === 'playing') {
      return { ok: false, error: 'Завершите текущую серию Hi-Lo' };
    }
    const amt = Math.round(bet);
    if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };
    const bal = db.debitBalance(user.id, amt);
    if (bal === null) return { ok: false, error: 'Недостаточно фишек' };

    const serverSeed = generateServerSeed();
    const first = drawCard(serverSeed, `hilo:${user.id}`, amt, 0);
    this.sessions.set(user.id, {
      gameId: `hl_${crypto.randomUUID().slice(0, 8)}`,
      userId: user.id,
      bet: amt,
      currentCard: first,
      history: [first],
      cursor: 1,
      multiplier: 1,
      status: 'playing',
      payout: 0,
      serverSeed,
      serverSeedHash: hashServerSeed(serverSeed),
    });

    return { ok: true, state: this.getState(user.id), user: db.getUserById(user.id)! };
  }

  public guess(
    userId: string,
    choice: 'higher' | 'lower'
  ): { ok: true; state: HiLoState; won: boolean; user?: PublicUser; feedItem?: FeedItem } | { ok: false; error: string } {
    const s = this.sessions.get(userId);
    if (!s || s.status !== 'playing') return { ok: false, error: 'Нет активной серии' };

    const prevVal = rankValue(s.currentCard.rank);
    const odds = hiloStepOdds(s.currentCard.rank);
    const nextCard = drawCard(s.serverSeed, `hilo:${userId}`, s.bet, s.cursor++);
    const nextVal = rankValue(nextCard.rank);

    const won =
      choice === 'higher'
        ? prevVal === 1
          ? nextVal > prevVal
          : nextVal >= prevVal
        : prevVal === 13
          ? nextVal < prevVal
          : nextVal <= prevVal;

    s.currentCard = nextCard;
    s.history.push(nextCard);

    if (!won) {
      s.status = 'lost';
      s.payout = 0;
      const rec = db.recordBet({
        userId,
        game: 'hilo',
        bet: s.bet,
        payout: 0,
        multiplier: 0,
        meta: `Серия ${s.history.length - 2} шагов`,
      });
      db.logFair({
        game: 'hilo',
        roundRef: s.gameId,
        serverSeedHash: s.serverSeedHash,
        serverSeed: s.serverSeed,
        clientSeed: `hilo:${userId}`,
        nonce: s.bet,
        outcome: `lost at ${nextCard.rank}`,
      });
      return { ok: true, state: this.getState(userId), won: false, user: rec.user, feedItem: rec.feedItem };
    }

    const stepMult = choice === 'higher' ? odds.higherMult : odds.lowerMult;
    s.multiplier = Math.min(500, s.multiplier * stepMult);
    return { ok: true, state: this.getState(userId), won: true };
  }

  public skip(userId: string): { ok: true; state: HiLoState } | { ok: false; error: string } {
    const s = this.sessions.get(userId);
    if (!s || s.status !== 'playing') return { ok: false, error: 'Нет активной серии' };
    if (s.history.length > 25) return { ok: false, error: 'Достигнут лимит пропусков' };
    const nextCard = drawCard(s.serverSeed, `hilo:${userId}`, s.bet, s.cursor++);
    s.currentCard = nextCard;
    s.history.push(nextCard);
    return { ok: true, state: this.getState(userId) };
  }

  public cashOut(
    userId: string
  ): { ok: true; state: HiLoState; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
    const s = this.sessions.get(userId);
    if (!s || s.status !== 'playing') return { ok: false, error: 'Нет активной серии' };
    if (s.multiplier <= 1.0) return { ok: false, error: 'Сначала угадайте хотя бы одну карту' };

    const mult = Math.round(s.multiplier * 100) / 100;
    const payout = Math.round(s.bet * mult);
    s.status = 'won';
    s.payout = payout;
    const rec = db.recordBet({
      userId,
      game: 'hilo',
      bet: s.bet,
      payout,
      multiplier: mult,
      meta: `Серия Hi-Lo • ${mult.toFixed(2)}x`,
      creditPayout: true,
    });
    db.logFair({
      game: 'hilo',
      roundRef: s.gameId,
      serverSeedHash: s.serverSeedHash,
      serverSeed: s.serverSeed,
      clientSeed: `hilo:${userId}`,
      nonce: s.bet,
      outcome: `cashout ${mult}x`,
    });
    return { ok: true, state: this.getState(userId), user: rec.user, feedItem: rec.feedItem };
  }
}
