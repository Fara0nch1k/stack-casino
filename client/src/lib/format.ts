import type { GameId } from '../types';

export function fmtChips(n: number): string {
  return Math.round(n).toLocaleString('ru-RU');
}

export function fmtCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (abs >= 10_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString('ru-RU');
}

export function fmtMult(m: number): string {
  return `${m.toFixed(2)}×`;
}

export function initials(name: string): string {
  const clean = name.trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function shortHash(hash: string): string {
  if (!hash) return '—';
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

export function relTime(ts: number): string {
  const diff = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diff < 10) return 'сейчас';
  if (diff < 60) return `${diff}с`;
  if (diff < 3600) return `${Math.floor(diff / 60)}м`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}ч`;
  return `${Math.floor(diff / 86400)}д`;
}

export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}ч ${String(m).padStart(2, '0')}м`;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

export const GAME_LABELS: Record<GameId, string> = {
  lobby: 'Лобби',
  crash: 'Crash',
  roulette: 'Рулетка',
  duels: 'Дуэли',
  mines: 'Сапёр',
  plinko: 'Plinko',
  blackjack: 'Блэкджек',
  slots: 'Слоты',
  dice: 'Кости',
  tower: 'Башня',
  wheel: 'Колесо',
  hilo: 'Hi-Lo',
  cases: 'Кейсы',
  keno: 'Кено',
  tournaments: 'Турниры',
};

export const WHEEL_ORDER = [
  0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14,
  31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26,
];

const RED_SET = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);

export function rouletteColor(n: number): 'red' | 'black' | 'green' {
  if (n === 0) return 'green';
  return RED_SET.has(n) ? 'red' : 'black';
}
