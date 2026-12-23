import crypto from 'node:crypto';
import { db } from '../db.js';
import { generateServerSeed, hashServerSeed, hmacFloat } from '../rng.js';
import type { FeedItem, PublicUser } from '../types.js';

export type CaseId = 'bronze' | 'emerald' | 'obsidian' | 'crown';
export type CaseRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export interface CaseDropDef {
  id: string;
  label: string;
  rarity: CaseRarity;
  mult: number;
  weight: number;
}

export interface CaseDefinition {
  id: CaseId;
  name: string;
  price: number;
  accent: string;
  drops: CaseDropDef[];
}

export const CASES: CaseDefinition[] = [
  {
    id: 'bronze',
    name: 'Клубный бронзовый',
    price: 100,
    accent: '#D97706',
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
    id: 'emerald',
    name: 'Изумрудный сейф',
    price: 500,
    accent: '#10B981',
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
    id: 'obsidian',
    name: 'Obsidian VIP',
    price: 1500,
    accent: '#94A3B8',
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
    id: 'crown',
    name: 'Crown Royale',
    price: 5000,
    accent: '#E9C472',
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

function pickDrop(def: CaseDefinition, r: number): CaseDropDef {
  const total = def.drops.reduce((a, b) => a + b.weight, 0);
  let cursor = r * total;
  for (const d of def.drops) {
    cursor -= d.weight;
    if (cursor <= 0) return d;
  }
  return def.drops[0];
}

export interface CaseOpenResult {
  id: string;
  caseId: CaseId;
  caseName: string;
  price: number;
  winner: CaseDropDef;
  payout: number;
  strip: CaseDropDef[]; // 42 items with winner placed at index 34
  winIndex: number;
  serverSeedHash: string;
  serverSeed: string;
}

export function openCase(
  user: PublicUser,
  caseId: CaseId
): { ok: true; result: CaseOpenResult; user: PublicUser; feedItem: FeedItem } | { ok: false; error: string } {
  const def = CASES.find((c) => c.id === caseId);
  if (!def) return { ok: false, error: 'Кейс не найден' };

  const bal = db.debitBalance(user.id, def.price);
  if (bal === null) return { ok: false, error: 'Недостаточно фишек' };

  const serverSeed = generateServerSeed();
  const serverSeedHash = hashServerSeed(serverSeed);
  const winnerRoll = hmacFloat(serverSeed, `case:${user.id}:${caseId}`, def.price, 0);
  const winner = pickDrop(def, winnerRoll);
  const winIndex = 34;

  const strip: CaseDropDef[] = [];
  for (let i = 0; i < 42; i++) {
    if (i === winIndex) {
      strip.push(winner);
    } else {
      const f = hmacFloat(serverSeed, `strip:${user.id}:${caseId}`, def.price, i + 1);
      strip.push(pickDrop(def, f));
    }
  }

  const payout = Math.round(def.price * winner.mult);
  const id = `cs_${crypto.randomUUID().slice(0, 8)}`;

  const rec = db.recordBet({
    userId: user.id,
    game: 'cases',
    bet: def.price,
    payout,
    multiplier: winner.mult,
    meta: `${def.name} → ${winner.label} (${winner.mult}×)`,
    creditPayout: true,
  });

  db.logFair({
    game: 'cases',
    roundRef: id,
    serverSeedHash,
    serverSeed,
    clientSeed: `case:${user.id}:${caseId}`,
    nonce: def.price,
    outcome: `${winner.label} (${winner.mult}x)`,
  });

  return {
    ok: true,
    result: {
      id,
      caseId: def.id,
      caseName: def.name,
      price: def.price,
      winner,
      payout,
      strip,
      winIndex,
      serverSeedHash,
      serverSeed,
    },
    user: rec.user,
    feedItem: rec.feedItem,
  };
}
