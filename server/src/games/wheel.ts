import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, hmacInt } from '../rng.js';
import type { FeedItem, PublicUser } from '../types.js';

export type WheelRisk = 'low' | 'medium' | 'high';
export type WheelSegments = 10 | 20 | 30 | 50;

export function buildWheelMultipliers(segments: WheelSegments, risk: WheelRisk): number[] {
  if (risk === 'high') {
    const arr = new Array<number>(segments).fill(0);
    arr[0] = segments === 10 ? 9.7 : segments === 20 ? 19.4 : segments === 30 ? 29.1 : 48.5;
    return arr;
  }
  if (risk === 'low') {
    // Pattern of 1.5x, 1.2x, 0x (~0.97-0.99 RTP)
    const pattern = [1.5, 1.2, 1.2, 0, 1.2, 1.2, 1.5, 1.2, 0, 1.2];
    const out: number[] = [];
    for (let i = 0; i < segments; i++) out.push(pattern[i % pattern.length]);
    return out;
  }
  // medium
  const pattern =
    segments === 10
      ? [3.0, 0, 1.5, 0, 2.0, 0, 1.5, 0, 1.7, 0]
      : [4.0, 0, 1.5, 0, 2.0, 0, 1.5, 0, 3.0, 0];
  const out: number[] = [];
  for (let i = 0; i < segments; i++) out.push(pattern[i % pattern.length]);
  return out;
}

export interface WheelSpinResult {
  id: string;
  segments: WheelSegments;
  risk: WheelRisk;
  multipliers: number[];
  index: number;
  multiplier: number;
  bet: number;
  payout: number;
  serverSeedHash: string;
  serverSeed: string;
}

export function playWheel(
  user: PublicUser,
  bet: number,
  segments: WheelSegments,
  risk: WheelRisk
): { ok: true; result: WheelSpinResult; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
  const amt = Math.round(bet);
  if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };
  const bal = db.debitBalance(user.id, amt);
  if (bal === null) return { ok: false, error: 'Недостаточно фишек' };

  const multipliers = buildWheelMultipliers(segments, risk);
  const serverSeed = generateServerSeed();
  const serverSeedHash = hashServerSeed(serverSeed);
  const index = hmacInt(serverSeed, `wheel:${user.id}:${segments}:${risk}`, amt, segments);
  const multiplier = multipliers[index];
  const payout = Math.round(amt * multiplier);
  const id = `wh_${crypto.randomUUID().slice(0, 8)}`;

  const rec = db.recordBet({
    userId: user.id,
    game: 'wheel',
    bet: amt,
    payout,
    multiplier,
    meta: `${segments} сект. • ${risk} • ${multiplier}x`,
    creditPayout: true,
  });

  db.logFair({
    game: 'wheel',
    roundRef: id,
    serverSeedHash,
    serverSeed,
    clientSeed: `wheel:${user.id}`,
    nonce: amt,
    outcome: `seg=${index} (${multiplier}x)`,
  });

  return {
    ok: true,
    result: {
      id,
      segments,
      risk,
      multipliers,
      index,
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
