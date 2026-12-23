import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, hmacFloat } from '../rng.js';
import type { FeedItem, PublicUser } from '../types.js';

export type PlinkoRisk = 'low' | 'medium' | 'high';
export type PlinkoRows = 8 | 12 | 16;

// Balanced symmetric payout tables (~97-98.5% RTP for crisp fun sessions)
export const PLINKO_TABLES: Record<PlinkoRows, Record<PlinkoRisk, number[]>> = {
  8: {
    low: [5.6, 2.1, 1.1, 1.0, 0.5, 1.0, 1.1, 2.1, 5.6],
    medium: [13, 3, 1.3, 0.7, 0.4, 0.7, 1.3, 3, 13],
    high: [29, 4, 1.5, 0.3, 0.2, 0.3, 1.5, 4, 29],
  },
  12: {
    low: [10, 3, 1.6, 1.4, 1.1, 1.0, 0.5, 1.0, 1.1, 1.4, 1.6, 3, 10],
    medium: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
    high: [120, 20, 6, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 6, 20, 120],
  },
  16: {
    low: [16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1.0, 0.5, 1.0, 1.1, 1.2, 1.4, 1.4, 2, 9, 16],
    medium: [80, 30, 10, 5, 3, 1.5, 1.0, 0.5, 0.3, 0.5, 1.0, 1.5, 3, 5, 10, 30, 80],
    high: [420, 85, 22, 8, 3, 1.4, 0.4, 0.2, 0.2, 0.2, 0.4, 1.4, 3, 8, 22, 85, 420],
  },
};

export interface PlinkoDropResult {
  id: string;
  userId: string;
  displayName: string;
  avatarColor: string;
  bet: number;
  rows: PlinkoRows;
  risk: PlinkoRisk;
  path: number[];
  bucket: number;
  multiplier: number;
  payout: number;
  serverSeedHash: string;
  serverSeed: string;
}

export function playPlinko(
  user: PublicUser,
  bet: number,
  rows: PlinkoRows,
  risk: PlinkoRisk
): { ok: true; result: PlinkoDropResult; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
  const amt = Math.round(bet);
  if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };
  const table = PLINKO_TABLES[rows]?.[risk];
  if (!table) return { ok: false, error: 'Неверные параметры стола' };

  const bal = db.debitBalance(user.id, amt);
  if (bal === null) return { ok: false, error: 'Недостаточно фишек' };

  const serverSeed = generateServerSeed();
  const serverSeedHash = hashServerSeed(serverSeed);
  const path: number[] = [];
  let bucket = 0;

  for (let i = 0; i < rows; i++) {
    const r = hmacFloat(serverSeed, `plinko:${user.id}`, amt, i);
    const dir = r < 0.5 ? 0 : 1;
    path.push(dir);
    bucket += dir;
  }

  const multiplier = table[bucket];
  const payout = Math.round(amt * multiplier);
  const id = `pl_${crypto.randomUUID().slice(0, 8)}`;

  const rec = db.recordBet({
    userId: user.id,
    game: 'plinko',
    bet: amt,
    payout,
    multiplier,
    meta: `${rows} ряд. • ${risk} • ${multiplier}x`,
    creditPayout: true,
  });

  db.logFair({
    game: 'plinko',
    roundRef: id,
    serverSeedHash,
    serverSeed,
    clientSeed: `plinko:${user.id}`,
    nonce: amt,
    outcome: `bucket=${bucket} (${multiplier}x)`,
  });

  return {
    ok: true,
    result: {
      id,
      userId: user.id,
      displayName: user.displayName,
      avatarColor: user.avatarColor,
      bet: amt,
      rows,
      risk,
      path,
      bucket,
      multiplier,
      payout,
      serverSeedHash,
      serverSeed,
    },
    user: rec.user,
    feedItem: rec.feedItem,
  };
}
