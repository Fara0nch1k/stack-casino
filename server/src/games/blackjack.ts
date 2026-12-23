import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, shuffleWithSeed } from '../rng.js';
import type { BlackjackState, Card, FeedItem, PublicUser } from '../types.js';

const SUITS: Card['suit'][] = ['S', 'H', 'D', 'C'];
const RANKS: Card['rank'][] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ suit, rank });
    }
  }
  return deck;
}

export function handTotal(cards: Card[]): number {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === 'A') {
      total += 11;
      aces += 1;
    } else if (c.rank === 'K' || c.rank === 'Q' || c.rank === 'J') {
      total += 10;
    } else {
      total += Number.parseInt(c.rank, 10);
    }
  }
  while (total > 21 && aces > 0) {
    total -= 10;
    aces -= 1;
  }
  return total;
}

interface InternalBJ {
  gameId: string;
  userId: string;
  bet: number;
  deck: Card[];
  playerCards: Card[];
  dealerCards: Card[];
  status: BlackjackState['status'];
  payout: number;
  serverSeed: string;
  serverSeedHash: string;
}

export class BlackjackManager {
  private sessions = new Map<string, InternalBJ>();

  public getState(userId: string): BlackjackState {
    const s = this.sessions.get(userId);
    if (!s) {
      return {
        active: false,
        bet: 0,
        playerCards: [],
        dealerCards: [],
        dealerHidden: false,
        playerTotal: 0,
        dealerTotal: 0,
        canDouble: false,
        status: 'idle',
        payout: 0,
        serverSeedHash: '',
      };
    }
    const hideDealer = s.status === 'playing';
    return {
      active: s.status === 'playing',
      bet: s.bet,
      playerCards: s.playerCards,
      dealerCards: hideDealer ? [s.dealerCards[0]] : s.dealerCards,
      dealerHidden: hideDealer,
      playerTotal: handTotal(s.playerCards),
      dealerTotal: hideDealer ? handTotal([s.dealerCards[0]]) : handTotal(s.dealerCards),
      canDouble: s.status === 'playing' && s.playerCards.length === 2,
      status: s.status,
      payout: s.payout,
      serverSeedHash: s.serverSeedHash,
      serverSeed: hideDealer ? undefined : s.serverSeed,
    };
  }

  public deal(
    user: PublicUser,
    bet: number
  ): { ok: true; state: BlackjackState; user: PublicUser; feedItem?: FeedItem } | { ok: false; error: string } {
    const existing = this.sessions.get(user.id);
    if (existing && existing.status === 'playing') {
      return { ok: false, error: 'Завершите текущую раздачу' };
    }
    const amt = Math.round(bet);
    if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };

    const bal = db.debitBalance(user.id, amt);
    if (bal === null) return { ok: false, error: 'Недостаточно фишек' };

    const serverSeed = generateServerSeed();
    const deck = shuffleWithSeed(createDeck(), serverSeed, `bj:${user.id}`, amt);

    const s: InternalBJ = {
      gameId: `bj_${crypto.randomUUID().slice(0, 8)}`,
      userId: user.id,
      bet: amt,
      deck,
      playerCards: [deck.pop()!, deck.pop()!],
      dealerCards: [deck.pop()!, deck.pop()!],
      status: 'playing',
      payout: 0,
      serverSeed,
      serverSeedHash: hashServerSeed(serverSeed),
    };
    this.sessions.set(user.id, s);

    const pTotal = handTotal(s.playerCards);
    const dTotal = handTotal(s.dealerCards);

    // Check natural blackjack
    if (pTotal === 21 || dTotal === 21) {
      if (pTotal === 21 && dTotal === 21) {
        const rec = this.settle(s, 'push', s.bet, 1, 'Ничья (BJ/BJ)');
        return { ok: true, state: this.getState(user.id), user: rec.user, feedItem: rec.feedItem };
      }
      if (pTotal === 21) {
        const rec = this.settle(s, 'blackjack', Math.round(s.bet * 2.5), 2.5, 'Блэкджек 21!');
        return { ok: true, state: this.getState(user.id), user: rec.user, feedItem: rec.feedItem };
      }
      const rec = this.settle(s, 'lose', 0, 0, 'Дилер собрал BJ');
      return { ok: true, state: this.getState(user.id), user: rec.user, feedItem: rec.feedItem };
    }

    return { ok: true, state: this.getState(user.id), user: db.getUserById(user.id)! };
  }

  public hit(
    userId: string
  ): { ok: true; state: BlackjackState; user?: PublicUser; feedItem?: FeedItem } | { ok: false; error: string } {
    const s = this.sessions.get(userId);
    if (!s || s.status !== 'playing') return { ok: false, error: 'Нет активной раздачи' };

    s.playerCards.push(s.deck.pop()!);
    const total = handTotal(s.playerCards);
    if (total > 21) {
      const rec = this.settle(s, 'bust', 0, 0, `Перебор (${total})`);
      return { ok: true, state: this.getState(userId), user: rec.user, feedItem: rec.feedItem };
    }
    if (total === 21) {
      return this.stand(userId);
    }
    return { ok: true, state: this.getState(userId) };
  }

  public stand(
    userId: string
  ): { ok: true; state: BlackjackState; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
    const s = this.sessions.get(userId);
    if (!s || s.status !== 'playing') return { ok: false, error: 'Нет активной раздачи' };

    while (handTotal(s.dealerCards) < 17) {
      s.dealerCards.push(s.deck.pop()!);
    }

    const pTotal = handTotal(s.playerCards);
    const dTotal = handTotal(s.dealerCards);

    let rec;
    if (dTotal > 21 || pTotal > dTotal) {
      rec = this.settle(s, 'win', s.bet * 2, 2, `${pTotal} против ${dTotal}`);
    } else if (pTotal === dTotal) {
      rec = this.settle(s, 'push', s.bet, 1, `Ничья ${pTotal}:${dTotal}`);
    } else {
      rec = this.settle(s, 'lose', 0, 0, `${pTotal} против ${dTotal}`);
    }
    return { ok: true, state: this.getState(userId), user: rec.user, feedItem: rec.feedItem };
  }

  public doubleDown(
    user: PublicUser
  ): { ok: true; state: BlackjackState; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
    const s = this.sessions.get(user.id);
    if (!s || s.status !== 'playing') return { ok: false, error: 'Нет активной раздачи' };
    if (s.playerCards.length !== 2) return { ok: false, error: 'Удвоение доступно только на первых 2 картах' };

    const bal = db.debitBalance(user.id, s.bet);
    if (bal === null) return { ok: false, error: 'Недостаточно фишек для удвоения' };
    s.bet *= 2;
    s.playerCards.push(s.deck.pop()!);

    if (handTotal(s.playerCards) > 21) {
      const rec = this.settle(s, 'bust', 0, 0, `Дабл • перебор ${handTotal(s.playerCards)}`);
      return { ok: true, state: this.getState(user.id), user: rec.user, feedItem: rec.feedItem };
    }
    return this.stand(user.id);
  }

  private settle(
    s: InternalBJ,
    status: BlackjackState['status'],
    payout: number,
    mult: number,
    meta: string
  ): { user: PublicUser; feedItem: FeedItem } {
    s.status = status;
    s.payout = payout;
    const rec = db.recordBet({
      userId: s.userId,
      game: 'blackjack',
      bet: s.bet,
      payout,
      multiplier: mult,
      meta,
      creditPayout: true,
    });
    db.logFair({
      game: 'blackjack',
      roundRef: s.gameId,
      serverSeedHash: s.serverSeedHash,
      serverSeed: s.serverSeed,
      clientSeed: `bj:${s.userId}`,
      nonce: s.bet,
      outcome: `${status} (${handTotal(s.playerCards)}:${handTotal(s.dealerCards)})`,
    });
    return rec;
  }
}
