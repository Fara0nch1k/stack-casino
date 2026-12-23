import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, hmacFloat } from '../rng.js';
import type { FeedItem, PublicUser } from '../types.js';

export type SlotSymbol = 'seven' | 'crown' | 'diamond' | 'spade' | 'bell' | 'bar' | 'cherry';

const WEIGHTED_SYMBOLS: Array<{ sym: SlotSymbol; weight: number }> = [
  { sym: 'cherry', weight: 28 },
  { sym: 'bar', weight: 24 },
  { sym: 'bell', weight: 20 },
  { sym: 'spade', weight: 16 },
  { sym: 'diamond', weight: 12 },
  { sym: 'crown', weight: 7 },
  { sym: 'seven', weight: 4 },
];

const TOTAL_WEIGHT = WEIGHTED_SYMBOLS.reduce((acc, s) => acc + s.weight, 0);

// Payout multipliers per total bet for 3 / 4 / 5 of a kind across 10 paylines
export const SLOT_PAYTABLE: Record<SlotSymbol, [number, number, number]> = {
  seven: [8, 35, 180],
  crown: [4, 16, 65],
  diamond: [2.5, 9, 32],
  spade: [1.5, 5, 16],
  bell: [1.0, 3.2, 10],
  bar: [0.6, 2.0, 6],
  cherry: [0.4, 1.4, 4.5],
};

// 10 classic paylines expressed as row index (0..2) for each of the 5 reels
export const PAYLINES: number[][] = [
  [1, 1, 1, 1, 1], // middle
  [0, 0, 0, 0, 0], // top
  [2, 2, 2, 2, 2], // bottom
  [0, 1, 2, 1, 0], // V
  [2, 1, 0, 1, 2], // ^
  [0, 0, 1, 2, 2], // diag down
  [2, 2, 1, 0, 0], // diag up
  [1, 0, 0, 0, 1], // flat top hat
  [1, 2, 2, 2, 1], // flat bottom bowl
  [0, 1, 1, 1, 0], // dip
];

export interface WinningLine {
  lineIndex: number;
  symbol: SlotSymbol;
  count: number;
  payout: number;
  rows: number[];
}

export interface SlotSpinResult {
  id: string;
  grid: SlotSymbol[][]; // 5 reels x 3 rows
  winningLines: WinningLine[];
  bet: number;
  payout: number;
  multiplier: number;
  serverSeedHash: string;
  serverSeed: string;
}

function pickSymbol(r: number): SlotSymbol {
  let cursor = r * TOTAL_WEIGHT;
  for (const item of WEIGHTED_SYMBOLS) {
    cursor -= item.weight;
    if (cursor <= 0) return item.sym;
  }
  return 'cherry';
}

export function playSlots(
  user: PublicUser,
  bet: number
): { ok: true; result: SlotSpinResult; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
  const amt = Math.round(bet);
  if (!Number.isFinite(amt) || amt < 10) return { ok: false, error: 'Минимум 10 ◈' };

  const bal = db.debitBalance(user.id, amt);
  if (bal === null) return { ok: false, error: 'Недостаточно фишек' };

  const serverSeed = generateServerSeed();
  const serverSeedHash = hashServerSeed(serverSeed);
  const grid: SlotSymbol[][] = [];

  for (let reel = 0; reel < 5; reel++) {
    const col: SlotSymbol[] = [];
    for (let row = 0; row < 3; row++) {
      const f = hmacFloat(serverSeed, `slots:${user.id}`, amt, reel * 3 + row);
      col.push(pickSymbol(f));
    }
    grid.push(col);
  }

  const winningLines: WinningLine[] = [];
  let totalPayout = 0;

  PAYLINES.forEach((rows, lineIndex) => {
    const first = grid[0][rows[0]];
    let count = 1;
    for (let reel = 1; reel < 5; reel++) {
      if (grid[reel][rows[reel]] === first) count++;
      else break;
    }
    if (count >= 3) {
      const mult = SLOT_PAYTABLE[first][count - 3];
      const payout = Math.round(amt * mult);
      totalPayout += payout;
      winningLines.push({ lineIndex, symbol: first, count, payout, rows });
    }
  });

  const multiplier = amt > 0 ? Math.round((totalPayout / amt) * 100) / 100 : 0;
  const id = `sl_${crypto.randomUUID().slice(0, 8)}`;

  const rec = db.recordBet({
    userId: user.id,
    game: 'slots',
    bet: amt,
    payout: totalPayout,
    multiplier,
    meta:
      winningLines.length > 0
        ? `${winningLines.length} лин. • ${multiplier.toFixed(2)}x`
        : 'Мимо',
    creditPayout: true,
  });

  db.logFair({
    game: 'slots',
    roundRef: id,
    serverSeedHash,
    serverSeed,
    clientSeed: `slots:${user.id}`,
    nonce: amt,
    outcome: `${winningLines.length} lines (${multiplier}x)`,
  });

  return {
    ok: true,
    result: {
      id,
      grid,
      winningLines,
      bet: amt,
      payout: totalPayout,
      multiplier,
      serverSeedHash,
      serverSeed,
    },
    user: rec.user,
    feedItem: rec.feedItem,
  };
}
