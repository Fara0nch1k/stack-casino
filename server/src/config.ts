import fs from 'node:fs';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// __dirname is server/src (dev) or server/dist (prod)
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

function toInt(val: string | undefined, fallback: number): number {
  const n = Number.parseInt(val ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

const dbPathResolved = path.resolve(__dirname, '..', process.env.DB_PATH ?? './data/casino.db');

function resolveAdminPin(): string {
  const fromEnv = (process.env.ADMIN_PIN ?? '').trim();
  if (fromEnv) return fromEnv;
  const pinFile = path.resolve(path.dirname(dbPathResolved), 'admin_pin.txt');
  try {
    if (fs.existsSync(pinFile)) {
      const existing = fs.readFileSync(pinFile, 'utf8').trim();
      if (existing.length >= 4) return existing;
    }
    fs.mkdirSync(path.dirname(pinFile), { recursive: true });
    const generated = String(crypto.randomInt(100000, 999999));
    fs.writeFileSync(pinFile, generated, 'utf8');
    return generated;
  } catch {
    return '777777';
  }
}

export const config = {
  port: toInt(process.env.PORT, 3001),
  botToken: (process.env.BOT_TOKEN ?? '').trim(),
  webappUrl: (process.env.WEBAPP_URL ?? 'http://localhost:5173').trim().replace(/\/+$/, ''),
  groupChatId: (process.env.GROUP_CHAT_ID ?? '').trim(),
  allowDevAuth: (process.env.ALLOW_DEV_AUTH ?? 'true').toLowerCase() !== 'false',
  adminTgIds: new Set(
    (process.env.ADMIN_TG_IDS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  ),
  hasExplicitAdminPin: Boolean((process.env.ADMIN_PIN ?? '').trim()),
  adminPin: resolveAdminPin(),
  dbPath: dbPathResolved,
  startingBalance: toInt(process.env.STARTING_BALANCE, 10000),
  dailyBonusAmount: toInt(process.env.DAILY_BONUS_AMOUNT, 2500),
  dailyBonusHours: toInt(process.env.DAILY_BONUS_HOURS, 12),
  brokeReloadAmount: toInt(process.env.BROKE_RELOAD_AMOUNT, 1000),
  corsOrigin: (process.env.CORS_ORIGIN ?? '*').trim(),
  jwtSecret:
    process.env.SESSION_SECRET ??
    (process.env.BOT_TOKEN ? `stk_${process.env.BOT_TOKEN.slice(0, 16)}` : 'stack-casino-local-secret-change-me'),
  clientDistPath: path.resolve(__dirname, '../../client/dist'),
};
