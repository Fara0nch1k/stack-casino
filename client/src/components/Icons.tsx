import React from 'react';
import type { SlotSymbol } from '../types';

export function BrandLogo({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <rect width="32" height="32" rx="8" fill="#101822" stroke="rgba(212,168,83,0.45)" strokeWidth="1.2" />
      <path d="M16 6L24.5 12L16 18L7.5 12L16 6Z" fill="#D4A853" />
      <path d="M7.5 16.5L16 22.5L24.5 16.5" stroke="#10B981" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7.5 21.2L16 26.8L24.5 21.2" stroke="rgba(255,255,255,0.45)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function DiamondGem({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <path d="M10 14L16 7H24L30 14L20 33L10 14Z" fill="#10B981" fillOpacity="0.22" stroke="#34D399" strokeWidth="2" strokeLinejoin="round" />
      <path d="M10 14H30" stroke="#34D399" strokeWidth="1.8" />
      <path d="M16 7L15 14L20 33L25 14L24 7" stroke="#A7F3D0" strokeWidth="1.3" strokeLinejoin="round" opacity="0.7" />
      <path d="M16 14L20 9L24 14" fill="#6EE7B7" fillOpacity="0.45" />
    </svg>
  );
}

export function BrassMine({ size = 34, dim = false }: { size?: number; dim?: boolean }) {
  const c = dim ? '#9f4a5d' : '#FB7185';
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <circle cx="20" cy="21" r="9.5" fill={dim ? '#2f1820' : '#3a131f'} stroke={c} strokeWidth="2" />
      <circle cx="17" cy="18" r="2.2" fill={c} fillOpacity="0.55" />
      <path d="M20 7V11M20 31V35M6 21H10M30 21H34M10.5 11.5L13.5 14.5M26.5 27.5L29.5 30.5M29.5 11.5L26.5 14.5M13.5 27.5L10.5 30.5" stroke={c} strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

export function SlotSymbolSvg({ symbol, size = 48 }: { symbol: SlotSymbol; size?: number }) {
  switch (symbol) {
    case 'seven':
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none">
          <rect x="6" y="6" width="44" height="44" rx="10" fill="rgba(212,168,83,0.12)" stroke="rgba(233,196,114,0.45)" strokeWidth="1.5" />
          <path d="M17 16H39L26 42H20L32.5 20.5H17V16Z" fill="#E9C472" stroke="#F8E6B5" strokeWidth="1" strokeLinejoin="round" />
        </svg>
      );
    case 'crown':
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none">
          <path d="M10 38L13 18L22 27L28 14L34 27L43 18L46 38H10Z" fill="#D4A853" fillOpacity="0.24" stroke="#E9C472" strokeWidth="2.2" strokeLinejoin="round" />
          <rect x="10" y="39.5" width="36" height="4.5" rx="2" fill="#D4A853" />
          <circle cx="28" cy="12" r="2.3" fill="#F8E6B5" />
        </svg>
      );
    case 'diamond':
      return <DiamondGem size={size * 0.9} />;
    case 'spade':
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none">
          <path d="M28 10C28 10 12 22 12 31.5C12 37 16.5 40 21 40C24 40 26.2 38.4 27.3 36.4L24.5 45H31.5L28.7 36.4C29.8 38.4 32 40 35 40C39.5 40 44 37 44 31.5C44 22 28 10 28 10Z" fill="#CBD5E1" stroke="#F1F5F9" strokeWidth="1.6" strokeLinejoin="round" />
        </svg>
      );
    case 'bell':
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none">
          <path d="M28 12C20.5 12 16 17.5 16 25V33L11.5 39H44.5L40 33V25C40 17.5 35.5 12 28 12Z" fill="#F59E0B" fillOpacity="0.2" stroke="#FBBF24" strokeWidth="2.2" strokeLinejoin="round" />
          <path d="M24 40C24 42.5 25.8 44.5 28 44.5C30.2 44.5 32 42.5 32 40" stroke="#FBBF24" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="28" cy="10" r="2" fill="#FBBF24" />
        </svg>
      );
    case 'bar':
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none">
          <rect x="6" y="18" width="44" height="20" rx="5" fill="#1E293B" stroke="#94A3B8" strokeWidth="2" />
          <text x="28" y="32.5" textAnchor="middle" fill="#E2E8F0" fontSize="13" fontWeight="800" fontFamily="JetBrains Mono, monospace" letterSpacing="2">
            BAR
          </text>
        </svg>
      );
    case 'cherry':
      return (
        <svg width={size} height={size} viewBox="0 0 56 56" fill="none">
          <path d="M21 33C21 22 28 14 33 11M37 35C36 24 34 15 33 11" stroke="#34D399" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M33 11C38 11 42 13 43 16.5C39 17 35.5 15 33 11Z" fill="#10B981" />
          <circle cx="20" cy="37" r="7.5" fill="#BE123C" stroke="#FB7185" strokeWidth="1.8" />
          <circle cx="36" cy="38.5" r="7.5" fill="#BE123C" stroke="#FB7185" strokeWidth="1.8" />
          <circle cx="17.5" cy="34.5" r="1.8" fill="rgba(255,255,255,0.55)" />
          <circle cx="33.5" cy="36" r="1.8" fill="rgba(255,255,255,0.55)" />
        </svg>
      );
  }
}

export function CoinEmblem({ side, size = 44 }: { side: 'heads' | 'tails'; size?: number }) {
  if (side === 'heads') {
    return (
      <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
        <path d="M10 33L13 15L20 23L24 12L28 23L35 15L38 33H10Z" fill="#2A1B05" fillOpacity="0.88" stroke="#F8E6B5" strokeWidth="1.2" strokeLinejoin="round" />
        <rect x="10" y="34.5" width="28" height="3.8" rx="1.6" fill="#2A1B05" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <path d="M24 8L37 24L24 40L11 24L24 8Z" stroke="#0F172A" strokeWidth="2.8" fill="rgba(15,23,42,0.16)" strokeLinejoin="round" />
      <path d="M24 15L31 24L24 33L17 24L24 15Z" fill="#0F172A" fillOpacity="0.8" />
    </svg>
  );
}
