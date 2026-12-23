import crypto from 'node:crypto';

export function generateServerSeed(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashServerSeed(serverSeed: string): string {
  return crypto.createHash('sha256').update(serverSeed).digest('hex');
}

/**
 * Deterministic HMAC-SHA256 float in [0, 1)
 */
export function hmacFloat(
  serverSeed: string,
  clientSeed: string,
  nonce: number,
  cursor = 0
): number {
  const hmac = crypto
    .createHmac('sha256', serverSeed)
    .update(`${clientSeed}:${nonce}:${cursor}`)
    .digest();
  // Use first 4 bytes (32 bits) for uniform float in [0, 1)
  const intVal = hmac.readUInt32BE(0);
  return intVal / 0x100000000;
}

export function hmacInt(
  serverSeed: string,
  clientSeed: string,
  nonce: number,
  maxExclusive: number,
  cursor = 0
): number {
  return Math.floor(hmacFloat(serverSeed, clientSeed, nonce, cursor) * maxExclusive);
}

/**
 * Classic provably fair Crash multiplier with ~3% house edge for fun friend play
 */
export function computeCrashPoint(serverSeed: string, roundId: number): number {
  const hmac = crypto
    .createHmac('sha256', serverSeed)
    .update(`crash:${roundId}`)
    .digest('hex');
  const h = Number.parseInt(hmac.slice(0, 13), 16);
  const e = 2 ** 52;
  // 3% instant bust on 1.00x
  if (h % 33 === 0) return 1.0;
  const raw = Math.floor(((100 * e - h) / (e - h))) / 100;
  return Math.max(1.0, Math.min(250.0, raw));
}

export function shuffleWithSeed<T>(items: T[], serverSeed: string, clientSeed: string, nonce: number): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = hmacInt(serverSeed, clientSeed, nonce, i + 1, i);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
