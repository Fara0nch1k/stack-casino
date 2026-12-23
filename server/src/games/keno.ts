import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, shuffleWithSeed } from '../rng.js';
import type { FeedItem, PublicUser } from '../types.js';

export type KenoRisk = 'low' | 'medium' | 'high';

// Payout multipliers indexed by picks count (1..10), then hits count (0..picks)
export const KENO_PAYOUTS: Record<KenoRisk, Record<number, number[]>> = {
  low: {
    1: [0.7, 1.85],
    2: [0, 1.7, 3.6],
    3: [0, 1.1, 2.2, 12],
    4: [0, 0, 1.7, 6.5, 28],
    5: [0, 0, 1.3, 4.0, 15, 70],
    6: [0, 0, 1.0, 2.5, 9, 36, 120],
    7: [0, 0, 0.8, 2.0, 5.5, 18, 65, 220],
    8: [0, 0, 0.5, 1.5, 4.0, 12, 38, 120, 320],
    9: [0, 0, 0.4, 1.2, 3.0, 8, 24, 70, 180, 420],
    10: [0, 0, 0, 1.2, 2.5, 6, 16, 45, 120, 280, 550],
  },
  medium: {
    1: [0.4, 2.75],
    2: [0, 1.8, 5.1],
    3: [0, 0, 2.8, 42],
    4: [0, 0, 1.7, 10, 90],
    5: [0, 0, 1.4, 4.2, 18, 180],
    6: [0, 0, 0, 3.0, 10, 55, 320],
    7: [0, 0, 0, 2.2, 7, 25, 120, 450],
    8: [0, 0, 0, 2.0, 4.5, 16, 65, 240, 600],
    9: [0, 0, 0, 1.8, 3.8, 11, 42, 140, 380, 750],
    10: [0, 0, 0, 1.6, 3.2, 8, 25, 85, 240, 520, 900],
  },
  high: {
    1: [0, 3.88],
    2: [0, 0, 16],
    3: [0, 0, 0, 78],
    4: [0, 0, 0, 14, 240],
    5: [0, 0, 0, 5.5, 42, 420],
    6: [0, 0, 0, 0, 20, 130, 650],
    7: [0, 0, 0, 0, 12, 65, 280, 800],
    8: [0, 0, 0, 0, 8, 36, 150, 450, 950],
    9: [0, 0, 0, 0, 6, 24, 90, 260, 650, 1000],
    10: [0, 0, 0, 0, 4.5, 16, 60, 175, 440, 800, 1200],
  },
};

export interface KenoResult {
  id: string;
  picks: number[];
  drawn: number[];
  hits: number[];
  risk: KenoRisk;
  multiplier: number;
  bet: number;
  payout: number;
  serverSeedHash: string;
  serverSeed: string;
}

export function playKeno(
  user: PublicUser,
  bet: number,
  picks: number[],
  risk: KenoRisk
): { ok: true; result: KenoResult; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
  const amt = Math.round(bet);
  if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };
  const cleanPicks = [...new Set(picks.filter((n) => Number.isInteger(n) && n >= 1 && n <= 40))].sort((a, b) => a - b);
  if (cleanPicks.length < 1 || cleanPicks.length > 10) {
    return { ok: false, error: 'Выберите от 1 до 10 чисел' };
  }
  const table = KENO_PAYOUTS[risk]?.[cleanPicks.length];
  if (!table) return { ok: false, error: 'Неверный риск' };

  const bal = db.debitBalance(user.id, amt);
  if (bal === null) return { ok: false, error: 'Недостаточно фишек' };

  const serverSeed = generateServerSeed();
  const serverSeedHash = hashServerSeed(serverSeed);
  const pool = Array.from({ length: 40 }, (_, i) => i + 1);
  const drawn = shuffleWithSeed(pool, serverSeed, `keno:${user.id}:${risk}`, amt).slice(0, 10);
  const drawnSet = new Set(drawn);
  const hits = cleanPicks.filter((n) => drawnSet.has(n));
  const multiplier = table[hits.length] ?? 0;
  const payout = Math.round(amt * multiplier);
  const id = `kn_${crypto.randomUUID().slice(0, 8)}`;

  const rec = db.recordBet({
    userId: user.id,
    game: 'keno',
    bet: amt,
    payout,
    multiplier,
    meta: `${hits.length}/${cleanPicks.length} совп. • ${risk}`,
    creditPayout: true,
  });

  db.logFair({
    game: 'keno',
    roundRef: id,
    serverSeedHash,
    serverSeed,
    clientSeed: `keno:${user.id}`,
    nonce: amt,
    outcome: `hits=${hits.length}/${cleanPicks.length} (${multiplier}x)`,
  });

  return {
    ok: true,
    result: {
      id,
      picks: cleanPicks,
      drawn,
      hits,
      risk,
      multiplier,
      bet: amt,
      payout,
      serverSeedHash,
      serverSeed,
    },
    user: rec.user,
    feedItem: rec.feedItem,
  };
}
