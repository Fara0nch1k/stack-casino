import crypto from 'node:crypto';
import { config } from './config.js';
import type { PublicUser } from './types.js';
import { db } from './db.js';

export interface VerifiedTelegramUser {
  tgId: string;
  username: string;
  displayName: string;
}

const AVATAR_COLORS = [
  '#10B981',
  '#3B82F6',
  '#D4A853',
  '#E11D48',
  '#06B6D4',
  '#F59E0B',
  '#8B5CF6',
  '#14B8A6',
  '#EC4899',
  '#84CC16',
];

export function pickAvatarColor(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

export function verifyTelegramInitData(initData: string): VerifiedTelegramUser | null {
  if (!config.botToken || !initData) return null;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) return null;
    params.delete('hash');

    const sorted = [...params.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');

    const secretKey = crypto
      .createHmac('sha256', 'WebAppData')
      .update(config.botToken)
      .digest();

    const expected = crypto
      .createHmac('sha256', secretKey)
      .update(sorted)
      .digest('hex');

    if (expected.length !== hash.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(hash, 'hex'))) {
      return null;
    }

    const userJson = params.get('user');
    if (!userJson) return null;
    const raw = JSON.parse(userJson) as {
      id: number;
      first_name?: string;
      last_name?: string;
      username?: string;
    };

    const tgId = String(raw.id);
    const fullName = [raw.first_name, raw.last_name].filter(Boolean).join(' ').trim();
    const displayName = fullName || raw.username || `Player ${tgId.slice(-4)}`;
    const username = raw.username ? `@${raw.username}` : `id${tgId.slice(-5)}`;
    return { tgId, username, displayName };
  } catch {
    return null;
  }
}

export function signSessionToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, iat: Date.now() }),
    'utf8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', config.jwtSecret)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): string | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac('sha256', config.jwtSecret)
    .update(payload)
    .digest('base64url');
  if (sig.length !== expected.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
      return null;
    }
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string;
    };
    return typeof decoded.uid === 'string' ? decoded.uid : null;
  } catch {
    return null;
  }
}

export function resolveUserFromRequest(authHeader?: string, initDataHeader?: string): PublicUser | null {
  if (initDataHeader) {
    const tg = verifyTelegramInitData(initDataHeader);
    if (tg) {
      return db.upsertTelegramUser(tg.tgId, tg.username, tg.displayName, pickAvatarColor(tg.tgId));
    }
  }
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    const uid = verifySessionToken(token);
    if (uid) {
      return db.getUserById(uid);
    }
  }
  return null;
}

export function sanitizeDisplayName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, 22);
}
