import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, hmacFloat } from '../rng.js';
import type { FeedItem, PublicUser } from '../types.js';

export interface DiceRollResult {
  id: string;
  roll: number; // 0.00 .. 99.99
  target: number;
  direction: 'over' | 'under';
  winChance: number;
  won: boolean;
  bet: number;
  payout: number;
  multiplier: number;
  serverSeedHash: string;
  serverSeed: string;
}

export function playDice(
  user: PublicUser,
  bet: number,
  target: number,
  direction: 'over' | 'under'
): { ok: true; result: DiceRollResult; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
  const amt = Math.round(bet);
  if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };
  const tgt = Math.round(target * 100) / 100;
  if (!Number.isFinite(tgt) || tgt < 2 || tgt > 98) {
    return { ok: false, error: 'Цель должна быть от 2 до 98' };
  }

  const bal = db.debitBalance(user.id, amt);
  if (bal === null) return { ok: false, error: 'Недостаточно фишек' };

  const serverSeed = generateServerSeed();
  const serverSeedHash = hashServerSeed(serverSeed);
  const f = hmacFloat(serverSeed, `dice:${user.id}`, amt, Math.round(tgt * 100));
  const roll = Math.floor(f * 10000) / 100;

  const winChance = direction === 'over' ? 99.99 - tgt : tgt;
  const multiplier = Math.round((97 / winChance) * 100) / 100;
  const won = direction === 'over' ? roll > tgt : roll < tgt;
  const payout = won ? Math.round(amt * multiplier) : 0;
  const id = `dc_${crypto.randomUUID().slice(0, 8)}`;

  const rec = db.recordBet({
    userId: user.id,
    game: 'dice',
    bet: amt,
    payout,
    multiplier: won ? multiplier : 0,
    meta: `${direction === 'over' ? '>' : '<'} ${tgt.toFixed(0)} → ${roll.toFixed(2)}`,
    creditPayout: true,
  });

  db.logFair({
    game: 'dice',
    roundRef: id,
    serverSeedHash,
    serverSeed,
    clientSeed: `dice:${user.id}`,
    nonce: amt,
    outcome: `${roll.toFixed(2)} (${won ? 'win' : 'lose'})`,
  });

  return {
    ok: true,
    result: {
      id,
      roll,
      target: tgt,
      direction,
      winChance: Math.round(winChance * 100) / 100,
      won,
      bet: amt,
      payout,
      multiplier,
      serverSeedHash,
      serverSeed,
    },
    user: rec.user,
    feedItem: rec.feedItem,
  };
}
