import type {
  Card,
  CaseDefinition,
  CaseDropDef,
  CaseId,
  CaseOpenResult,
  DiceRollResult,
  KenoResult,
  KenoRisk,
  PlinkoDropResult,
  PlinkoRisk,
  PlinkoRows,
  PublicUser,
  RouletteBetType,
  SlotSpinResult,
  SlotSymbol,
  TowerDifficulty,
  WheelRisk,
  WheelSegments,
  WheelSpinResult,
} from '../types';
import { rouletteColor } from './format';

// ---------- Deterministic & CSPRNG helpers (pure browser, zero Node deps) ----------
export function randHex(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function fastHash(input: string): string {
  // Deterministic 64-hex pseudo-SHA256 style digest (sync, fast across all browsers)
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  let h3 = 0x9e3779b9 ^ input.length;
  let h4 = 0x85ebca6b ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
    h3 = Math.imul(h3 ^ (ch << 1), 2246822507);
    h4 = Math.imul(h4 ^ (ch << 2), 3266489909);
  }
  const f = (x: number) => ((x ^ (x >>> 15)) >>> 0).toString(16).padStart(8, '0');
  return f(h1) + f(h2) + f(h3) + f(h4) + f(h1 ^ h3) + f(h2 ^ h4) + f(h1 + h2) + f(h3 + h4);
}

export function seededFloat(seedStr: string): number {
  const hex = fastHash(seedStr).slice(0, 8);
  return Number.parseInt(hex, 16) / 0x100000000;
}

export function shuffleArr<T>(items: T[]): T[] {
  const a = [...items];
  const r = new Uint32Array(a.length);
  crypto.getRandomValues(r);
  for (let i = a.length - 1; i > 0; i--) {
    const j = r[i] % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function uid(prefix: string): string {
  return `${prefix}_${randHex(5)}`;
}

// ---------- Shared-Clock Synchronized Crash ----------
export const CRASH_GROWTH_RATE = 0.000072;
const CRASH_WAIT_MS = 6500;
const CRASH_END_MS = 3800;
const CRASH_SLOT_MS = 34000; // Fixed deterministic cycle so every friend watches identical round

export function crashMultiplierAt(ms: number): number {
  return Math.max(1.0, Math.floor(Math.exp(CRASH_GROWTH_RATE * Math.max(0, ms)) * 100) / 100);
}

export function crashPointForRound(roundId: number): number {
  const r = seededFloat(`stack-crash-v1:${roundId}`);
  if (Math.floor(r * 33) === 0) return 1.0;
  const raw = Math.floor(97 / (1 - Math.min(0.996, r))) / 100;
  // Cap flight duration cleanly inside the 34s global slot
  return Math.max(1.0, Math.min(4.8, raw));
}

export function getSyncedCrashClock(now = Date.now()) {
  const roundId = Math.floor(now / CRASH_SLOT_MS);
  const slotStart = roundId * CRASH_SLOT_MS;
  const offset = now - slotStart;
  const crashPoint = crashPointForRound(roundId);
  const flightMs = Math.round(Math.log(Math.max(1, crashPoint)) / CRASH_GROWTH_RATE);
  const seed = fastHash(`seed:crash:${roundId}`);
  const hash = fastHash(seed);

  if (offset < CRASH_WAIT_MS) {
    return {
      roundId,
      phase: 'waiting' as const,
      multiplier: 1.0,
      crashPoint,
      startsAt: slotStart + CRASH_WAIT_MS,
      elapsedMs: 0,
      serverSeedHash: hash,
      serverSeed: seed,
    };
  }
  const flyElapsed = offset - CRASH_WAIT_MS;
  if (flyElapsed < flightMs) {
    return {
      roundId,
      phase: 'flying' as const,
      multiplier: crashMultiplierAt(flyElapsed),
      crashPoint,
      startsAt: slotStart + CRASH_WAIT_MS,
      elapsedMs: flyElapsed,
      serverSeedHash: hash,
      serverSeed: seed,
    };
  }
  return {
    roundId,
    phase: 'crashed' as const,
    multiplier: crashPoint,
    crashPoint,
    startsAt: slotStart + CRASH_SLOT_MS + CRASH_WAIT_MS,
    elapsedMs: flightMs,
    serverSeedHash: hash,
    serverSeed: seed,
  };
}

export function getSyncedCrashHistory(currentRoundId: number) {
  const items = [];
  for (let i = 1; i <= 15; i++) {
    const rid = currentRoundId - i;
    const seed = fastHash(`seed:crash:${rid}`);
    items.push({
      roundId: rid,
      crashPoint: crashPointForRound(rid),
      serverSeedHash: fastHash(seed),
      serverSeed: seed,
      endedAt: (rid + 1) * CRASH_SLOT_MS - CRASH_END_MS,
    });
  }
  return items;
}

// ---------- Shared-Clock Synchronized Roulette ----------
const RLT_BET_MS = 14000;
const RLT_SPIN_MS = 6200;
const RLT_RES_MS = 4000;
const RLT_TOTAL_MS = RLT_BET_MS + RLT_SPIN_MS + RLT_RES_MS;

export function rouletteNumberForRound(roundId: number): number {
  return Math.floor(seededFloat(`stack-rlt-v1:${roundId}`) * 37);
}

export function getSyncedRouletteClock(now = Date.now()) {
  const roundId = Math.floor(now / RLT_TOTAL_MS);
  const slotStart = roundId * RLT_TOTAL_MS;
  const offset = now - slotStart;
  const resultNumber = rouletteNumberForRound(roundId);
  const resultColor = rouletteColor(resultNumber);
  const seed = fastHash(`seed:rlt:${roundId}`);
  const hash = fastHash(seed);

  if (offset < RLT_BET_MS) {
    return {
      roundId,
      phase: 'betting' as const,
      phaseEndsAt: slotStart + RLT_BET_MS,
      phaseDurationMs: RLT_BET_MS,
      resultNumber,
      resultColor,
      serverSeedHash: hash,
      serverSeed: seed,
      spinSeed: Math.floor(seededFloat(`spin:${roundId}`) * 10000),
    };
  }
  if (offset < RLT_BET_MS + RLT_SPIN_MS) {
    return {
      roundId,
      phase: 'spinning' as const,
      phaseEndsAt: slotStart + RLT_BET_MS + RLT_SPIN_MS,
      phaseDurationMs: RLT_SPIN_MS,
      resultNumber,
      resultColor,
      serverSeedHash: hash,
      serverSeed: seed,
      spinSeed: Math.floor(seededFloat(`spin:${roundId}`) * 10000),
    };
  }
  return {
    roundId,
    phase: 'result' as const,
    phaseEndsAt: slotStart + RLT_TOTAL_MS,
    phaseDurationMs: RLT_RES_MS,
    resultNumber,
    resultColor,
    serverSeedHash: hash,
    serverSeed: seed,
    spinSeed: Math.floor(seededFloat(`spin:${roundId}`) * 10000),
  };
}

export function getSyncedRouletteHistory(currentRoundId: number) {
  const items = [];
  for (let i = 1; i <= 15; i++) {
    const rid = currentRoundId - i;
    const num = rouletteNumberForRound(rid);
    const seed = fastHash(`seed:rlt:${rid}`);
    items.push({
      roundId: rid,
      number: num,
      color: rouletteColor(num),
      serverSeedHash: fastHash(seed),
      serverSeed: seed,
      endedAt: (rid + 1) * RLT_TOTAL_MS,
    });
  }
  return items;
}

export function evalRouletteBet(type: RouletteBetType, value: number | undefined, amount: number, resultNumber: number): number {
  const color = rouletteColor(resultNumber);
  switch (type) {
    case 'straight': return value === resultNumber ? amount * 36 : 0;
    case 'green': return resultNumber === 0 ? amount * 36 : 0;
    case 'red': return color === 'red' ? amount * 2 : 0;
    case 'black': return color === 'black' ? amount * 2 : 0;
    case 'even': return resultNumber > 0 && resultNumber % 2 === 0 ? amount * 2 : 0;
    case 'odd': return resultNumber > 0 && resultNumber % 2 === 1 ? amount * 2 : 0;
    case 'low': return resultNumber >= 1 && resultNumber <= 18 ? amount * 2 : 0;
    case 'high': return resultNumber >= 19 && resultNumber <= 36 ? amount * 2 : 0;
    case 'dozen1': return resultNumber >= 1 && resultNumber <= 12 ? amount * 3 : 0;
    case 'dozen2': return resultNumber >= 13 && resultNumber <= 24 ? amount * 3 : 0;
    case 'dozen3': return resultNumber >= 25 && resultNumber <= 36 ? amount * 3 : 0;
    case 'col1': return resultNumber > 0 && resultNumber % 3 === 1 ? amount * 3 : 0;
    case 'col2': return resultNumber > 0 && resultNumber % 3 === 2 ? amount * 3 : 0;
    case 'col3': return resultNumber > 0 && resultNumber % 3 === 0 ? amount * 3 : 0;
    default: return 0;
  }
}

// ---------- Mines ----------
export function minesMult(revealedCount: number, minesCount: number): number {
  if (revealedCount <= 0) return 1;
  let prob = 1;
  for (let i = 0; i < revealedCount; i++) {
    prob *= (25 - minesCount - i) / (25 - i);
  }
  return Math.max(1.01, Math.floor((0.97 / prob) * 100) / 100);
}

// ---------- Tower ----------
export const TOWER_CFG: Record<TowerDifficulty, { cols: number; safe: number; rows: number }> = {
  easy: { cols: 4, safe: 3, rows: 9 },
  medium: { cols: 3, safe: 2, rows: 9 },
  hard: { cols: 2, safe: 1, rows: 9 },
  insane: { cols: 3, safe: 1, rows: 8 },
};

export function towerMult(rowCount: number, d: TowerDifficulty): number {
  if (rowCount <= 0) return 1;
  const c = TOWER_CFG[d];
  return Math.max(1.01, Math.floor((0.97 / (c.safe / c.cols) ** rowCount) * 100) / 100);
}

// ---------- Blackjack / Hi-Lo Cards ----------
const SUITS: Card['suit'][] = ['S', 'H', 'D', 'C'];
const RANKS: Card['rank'][] = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];

export function freshShuffledDeck(): Card[] {
  const deck: Card[] = [];
  for (const suit of SUITS) for (const rank of RANKS) deck.push({ suit, rank });
  return shuffleArr(deck);
}

export function randomCard(): Card {
  const arr = new Uint8Array(2);
  crypto.getRandomValues(arr);
  return { suit: SUITS[arr[0] % 4], rank: RANKS[arr[1] % 13] };
}

export function cardRankVal(rank: Card['rank']): number {
  return RANKS.indexOf(rank) + 1;
}

export function bjHandTotal(cards: Card[]): number {
  let total = 0;
  let aces = 0;
  for (const c of cards) {
    if (c.rank === 'A') { total += 11; aces++; }
    else if (c.rank === 'K' || c.rank === 'Q' || c.rank === 'J') total += 10;
    else total += Number.parseInt(c.rank, 10);
  }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return total;
}

export function hiloOdds(rank: Card['rank']) {
  const v = cardRankVal(rank);
  const higherCount = v === 1 ? 12 : 14 - v;
  const lowerCount = v === 13 ? 12 : v;
  const hc = higherCount / 13;
  const lc = lowerCount / 13;
  return {
    higherChance: Math.round(hc * 1000) / 10,
    lowerChance: Math.round(lc * 1000) / 10,
    higherMult: Math.max(1.04, Math.floor((0.97 / hc) * 100) / 100),
    lowerMult: Math.max(1.04, Math.floor((0.97 / lc) * 100) / 100),
  };
}

// ---------- Plinko ----------
const PLINKO_TABLES: Record<PlinkoRows, Record<PlinkoRisk, number[]>> = {
  8: { low: [5.6, 2.1, 1.1, 1.0, 0.5, 1.0, 1.1, 2.1, 5.6], medium: [13, 3, 1.3, 0.7, 0.4, 0.7, 1.3, 3, 13], high: [29, 4, 1.5, 0.3, 0.2, 0.3, 1.5, 4, 29] },
  12: { low: [10, 3, 1.6, 1.4, 1.1, 1.0, 0.5, 1.0, 1.1, 1.4, 1.6, 3, 10], medium: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33], high: [120, 20, 6, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 6, 20, 120] },
  16: { low: [16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1.0, 0.5, 1.0, 1.1, 1.2, 1.4, 1.4, 2, 9, 16], medium: [80, 30, 10, 5, 3, 1.5, 1.0, 0.5, 0.3, 0.5, 1.0, 1.5, 3, 5, 10, 30, 80], high: [420, 85, 22, 8, 3, 1.4, 0.4, 0.2, 0.2, 0.2, 0.4, 1.4, 3, 8, 22, 85, 420] },
};

export function rollPlinkoResult(user: PublicUser, bet: number, rows: PlinkoRows, risk: PlinkoRisk): PlinkoDropResult {
  const seed = randHex(16);
  const path: number[] = [];
  let bucket = 0;
  for (let i = 0; i < rows; i++) {
    const dir = Math.random() < 0.5 ? 0 : 1;
    path.push(dir);
    bucket += dir;
  }
  const multiplier = PLINKO_TABLES[rows][risk][bucket];
  return {
    id: uid('pl'),
    userId: user.id,
    displayName: user.displayName,
    avatarColor: user.avatarColor,
    bet,
    rows,
    risk,
    path,
    bucket,
    multiplier,
    payout: Math.round(bet * multiplier),
    serverSeedHash: fastHash(seed),
    serverSeed: seed,
  };
}

// ---------- Slots ----------
const SLOT_WEIGHTS: Array<{ sym: SlotSymbol; w: number }> = [
  { sym: 'cherry', w: 28 }, { sym: 'bar', w: 24 }, { sym: 'bell', w: 20 },
  { sym: 'spade', w: 16 }, { sym: 'diamond', w: 12 }, { sym: 'crown', w: 7 }, { sym: 'seven', w: 4 },
];
const SLOT_TOTAL_W = SLOT_WEIGHTS.reduce((a, b) => a + b.w, 0);
const SLOT_PAY: Record<SlotSymbol, [number, number, number]> = {
  seven: [8, 35, 180], crown: [4, 16, 65], diamond: [2.5, 9, 32], spade: [1.5, 5, 16],
  bell: [1.0, 3.2, 10], bar: [0.6, 2.0, 6], cherry: [0.4, 1.4, 4.5],
};
const SLOT_LINES: number[][] = [
  [1, 1, 1, 1, 1], [0, 0, 0, 0, 0], [2, 2, 2, 2, 2], [0, 1, 2, 1, 0], [2, 1, 0, 1, 2],
  [0, 0, 1, 2, 2], [2, 2, 1, 0, 0], [1, 0, 0, 0, 1], [1, 2, 2, 2, 1], [0, 1, 1, 1, 0],
];

export function rollSlotsResult(bet: number): SlotSpinResult {
  const seed = randHex(16);
  const pick = (): SlotSymbol => {
    let cur = Math.random() * SLOT_TOTAL_W;
    for (const s of SLOT_WEIGHTS) { cur -= s.w; if (cur <= 0) return s.sym; }
    return 'cherry';
  };
  const grid = Array.from({ length: 5 }, () => [pick(), pick(), pick()]);
  const winningLines: SlotSpinResult['winningLines'] = [];
  let payout = 0;
  SLOT_LINES.forEach((rows, lineIndex) => {
    const first = grid[0][rows[0]];
    let count = 1;
    for (let r = 1; r < 5; r++) { if (grid[r][rows[r]] === first) count++; else break; }
    if (count >= 3) {
      const lp = Math.round(bet * SLOT_PAY[first][count - 3]);
      payout += lp;
      winningLines.push({ lineIndex, symbol: first, count, payout: lp, rows });
    }
  });
  return {
    id: uid('sl'),
    grid,
    winningLines,
    bet,
    payout,
    multiplier: bet > 0 ? Math.round((payout / bet) * 100) / 100 : 0,
    serverSeedHash: fastHash(seed),
    serverSeed: seed,
  };
}

// ---------- Dice ----------
export function rollDiceResult(bet: number, target: number, direction: 'over' | 'under'): DiceRollResult {
  const seed = randHex(16);
  const roll = Math.floor(Math.random() * 10000) / 100;
  const winChance = direction === 'over' ? 99.99 - target : target;
  const multiplier = Math.round((97 / winChance) * 100) / 100;
  const won = direction === 'over' ? roll > target : roll < target;
  return {
    id: uid('dc'),
    roll,
    target,
    direction,
    winChance: Math.round(winChance * 100) / 100,
    won,
    bet,
    payout: won ? Math.round(bet * multiplier) : 0,
    multiplier: won ? multiplier : 0,
    serverSeedHash: fastHash(seed),
    serverSeed: seed,
  };
}

// ---------- Wheel ----------
export function rollWheelResult(bet: number, segments: WheelSegments, risk: WheelRisk): WheelSpinResult {
  const seed = randHex(16);
  let mults: number[];
  if (risk === 'high') {
    mults = new Array<number>(segments).fill(0);
    mults[0] = segments === 10 ? 9.7 : segments === 20 ? 19.4 : segments === 30 ? 29.1 : 48.5;
  } else if (risk === 'low') {
    const p = [1.5, 1.2, 1.2, 0, 1.2, 1.2, 1.5, 1.2, 0, 1.2];
    mults = Array.from({ length: segments }, (_, i) => p[i % p.length]);
  } else {
    const p = segments === 10 ? [3.0, 0, 1.5, 0, 2.0, 0, 1.5, 0, 1.7, 0] : [4.0, 0, 1.5, 0, 2.0, 0, 1.5, 0, 3.0, 0];
    mults = Array.from({ length: segments }, (_, i) => p[i % p.length]);
  }
  const index = Math.floor(Math.random() * segments);
  const multiplier = mults[index];
  return {
    id: uid('wh'),
    segments,
    risk,
    multipliers: mults,
    index,
    multiplier,
    bet,
    payout: Math.round(bet * multiplier),
    serverSeedHash: fastHash(seed),
    serverSeed: seed,
  };
}

// ---------- Cases ----------
export const CLIENT_CASES: CaseDefinition[] = [
  {
    id: 'bronze', name: 'Клубный бронзовый', price: 100, accent: '#D97706',
    drops: [
      { id: 'b1', label: 'Токен', rarity: 'common', mult: 0.3, weight: 38 },
      { id: 'b2', label: 'Фишка', rarity: 'common', mult: 0.6, weight: 28 },
      { id: 'b3', label: 'Стек', rarity: 'uncommon', mult: 1.2, weight: 18 },
      { id: 'b4', label: 'Дилер', rarity: 'rare', mult: 2.5, weight: 10 },
      { id: 'b5', label: 'Золото', rarity: 'epic', mult: 6.0, weight: 4.5 },
      { id: 'b6', label: 'Джекпот', rarity: 'legendary', mult: 18.0, weight: 1.5 },
    ],
  },
  {
    id: 'emerald', name: 'Изумрудный сейф', price: 500, accent: '#10B981',
    drops: [
      { id: 'e1', label: 'Осколок', rarity: 'common', mult: 0.2, weight: 42 },
      { id: 'e2', label: 'Жетон', rarity: 'common', mult: 0.5, weight: 24 },
      { id: 'e3', label: 'Кристалл', rarity: 'uncommon', mult: 1.4, weight: 17 },
      { id: 'e4', label: 'Изумруд', rarity: 'rare', mult: 3.2, weight: 10 },
      { id: 'e5', label: 'Хранилище', rarity: 'epic', mult: 9.0, weight: 5.5 },
      { id: 'e6', label: 'Алмаз 25×', rarity: 'legendary', mult: 25.0, weight: 1.5 },
    ],
  },
  {
    id: 'obsidian', name: 'Obsidian VIP', price: 1500, accent: '#94A3B8',
    drops: [
      { id: 'o1', label: 'Графит', rarity: 'common', mult: 0.15, weight: 46 },
      { id: 'o2', label: 'Слиток', rarity: 'common', mult: 0.45, weight: 24 },
      { id: 'o3', label: 'Карта VIP', rarity: 'uncommon', mult: 1.6, weight: 15 },
      { id: 'o4', label: 'Кварц', rarity: 'rare', mult: 4.5, weight: 9 },
      { id: 'o5', label: 'Обсидиан', rarity: 'epic', mult: 12.0, weight: 4.8 },
      { id: 'o6', label: 'Королевский', rarity: 'legendary', mult: 45.0, weight: 1.2 },
    ],
  },
  {
    id: 'crown', name: 'Crown Royale', price: 5000, accent: '#E9C472',
    drops: [
      { id: 'c1', label: 'Пыль', rarity: 'common', mult: 0.1, weight: 52 },
      { id: 'c2', label: 'Монета', rarity: 'common', mult: 0.35, weight: 22 },
      { id: 'c3', label: 'Перстень', rarity: 'uncommon', mult: 1.8, weight: 12 },
      { id: 'c4', label: 'Орден', rarity: 'rare', mult: 5.5, weight: 8 },
      { id: 'c5', label: 'Скипетр', rarity: 'epic', mult: 16.0, weight: 5 },
      { id: 'c6', label: 'Корона 100×', rarity: 'legendary', mult: 100.0, weight: 1 },
    ],
  },
];

export function rollCaseResult(caseId: CaseId): CaseOpenResult {
  const def = CLIENT_CASES.find((c) => c.id === caseId)!;
  const total = def.drops.reduce((a, b) => a + b.weight, 0);
  const pick = (): CaseDropDef => {
    let cur = Math.random() * total;
    for (const d of def.drops) { cur -= d.weight; if (cur <= 0) return d; }
    return def.drops[0];
  };
  const winner = pick();
  const winIndex = 34;
  const strip = Array.from({ length: 42 }, (_, i) => (i === winIndex ? winner : pick()));
  const seed = randHex(16);
  return {
    id: uid('cs'),
    caseId: def.id,
    caseName: def.name,
    price: def.price,
    winner,
    payout: Math.round(def.price * winner.mult),
    strip,
    winIndex,
    serverSeedHash: fastHash(seed),
    serverSeed: seed,
  };
}

// ---------- Keno ----------
const KENO_PAYOUTS: Record<KenoRisk, Record<number, number[]>> = {
  low: {
    1: [0.7, 1.85], 2: [0, 1.7, 3.6], 3: [0, 1.1, 2.2, 12], 4: [0, 0, 1.7, 6.5, 28],
    5: [0, 0, 1.3, 4.0, 15, 70], 6: [0, 0, 1.0, 2.5, 9, 36, 120],
    7: [0, 0, 0.8, 2.0, 5.5, 18, 65, 220], 8: [0, 0, 0.5, 1.5, 4.0, 12, 38, 120, 320],
    9: [0, 0, 0.4, 1.2, 3.0, 8, 24, 70, 180, 420], 10: [0, 0, 0, 1.2, 2.5, 6, 16, 45, 120, 280, 550],
  },
  medium: {
    1: [0.4, 2.75], 2: [0, 1.8, 5.1], 3: [0, 0, 2.8, 42], 4: [0, 0, 1.7, 10, 90],
    5: [0, 0, 1.4, 4.2, 18, 180], 6: [0, 0, 0, 3.0, 10, 55, 320],
    7: [0, 0, 0, 2.2, 7, 25, 120, 450], 8: [0, 0, 0, 2.0, 4.5, 16, 65, 240, 600],
    9: [0, 0, 0, 1.8, 3.8, 11, 42, 140, 380, 750], 10: [0, 0, 0, 1.6, 3.2, 8, 25, 85, 240, 520, 900],
  },
  high: {
    1: [0, 3.88], 2: [0, 0, 16], 3: [0, 0, 0, 78], 4: [0, 0, 0, 14, 240],
    5: [0, 0, 0, 5.5, 42, 420], 6: [0, 0, 0, 0, 20, 130, 650],
    7: [0, 0, 0, 0, 12, 65, 280, 800], 8: [0, 0, 0, 0, 8, 36, 150, 450, 950],
    9: [0, 0, 0, 0, 6, 24, 90, 260, 650, 1000], 10: [0, 0, 0, 0, 4.5, 16, 60, 175, 440, 800, 1200],
  },
};

export function rollKenoResult(bet: number, picks: number[], risk: KenoRisk): KenoResult {
  const seed = randHex(16);
  const clean = [...new Set(picks)].sort((a, b) => a - b);
  const drawn = shuffleArr(Array.from({ length: 40 }, (_, i) => i + 1)).slice(0, 10);
  const set = new Set(drawn);
  const hits = clean.filter((n) => set.has(n));
  const mult = KENO_PAYOUTS[risk][clean.length]?.[hits.length] ?? 0;
  return {
    id: uid('kn'),
    picks: clean,
    drawn,
    hits,
    risk,
    multiplier: mult,
    bet,
    payout: Math.round(bet * mult),
    serverSeedHash: fastHash(seed),
    serverSeed: seed,
  };
}
