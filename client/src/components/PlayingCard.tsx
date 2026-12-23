import React from 'react';
import type { Card } from '../types';

function SuitSvg({ suit, size = 16 }: { suit: Card['suit']; size?: number }) {
  const color = suit === 'H' || suit === 'D' ? '#BE123C' : '#111827';
  switch (suit) {
    case 'S':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <path d="M12 2C12 2 3.5 9 3.5 14.2C3.5 17.1 5.8 19 8.2 19C9.8 19 11 18.1 11.6 17L10 22H14L12.4 17C13 18.1 14.2 19 15.8 19C18.2 19 20.5 17.1 20.5 14.2C20.5 9 12 2 12 2Z" />
        </svg>
      );
    case 'H':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <path d="M12 21.2L10.55 19.88C5.4 15.2 2 12.1 2 8.3C2 5.2 4.42 2.8 7.5 2.8C9.24 2.8 10.91 3.61 12 4.88C13.09 3.61 14.76 2.8 16.5 2.8C19.58 2.8 22 5.2 22 8.3C22 12.1 18.6 15.2 13.45 19.89L12 21.2Z" />
        </svg>
      );
    case 'D':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <path d="M12 2L20 12L12 22L4 12L12 2Z" />
        </svg>
      );
    case 'C':
      return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill={color}>
          <circle cx="12" cy="7" r="4.5" />
          <circle cx="7.2" cy="13.5" r="4.2" />
          <circle cx="16.8" cy="13.5" r="4.2" />
          <path d="M10.5 15L9.5 22H14.5L13.5 15H10.5Z" />
        </svg>
      );
  }
}

export function PlayingCard({ card, hidden = false }: { card?: Card; hidden?: boolean }) {
  if (hidden || !card) {
    return (
      <div className="playing-card back" aria-label="Закрытая карта">
        <svg width="26" height="26" viewBox="0 0 32 32" fill="none">
          <path d="M16 4L28 16L16 28L4 16L16 4Z" stroke="rgba(212,168,83,0.65)" strokeWidth="1.6" />
          <circle cx="16" cy="16" r="3" fill="#D4A853" fillOpacity="0.65" />
        </svg>
      </div>
    );
  }

  const isRed = card.suit === 'H' || card.suit === 'D';
  const ink = isRed ? '#BE123C' : '#111827';
  const isFace = card.rank === 'J' || card.rank === 'Q' || card.rank === 'K';

  return (
    <div className="playing-card" style={{ color: ink }}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 18, lineHeight: 1 }}>
        <span style={{ fontWeight: 800, fontSize: 15, letterSpacing: '-0.03em', fontFamily: 'var(--font-mono)' }}>
          {card.rank}
        </span>
        <SuitSvg suit={card.suit} size={12} />
      </div>

      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
        {isFace ? (
          <div
            style={{
              width: 34,
              height: 46,
              borderRadius: 5,
              border: `1.5px solid ${isRed ? 'rgba(190,18,60,0.28)' : 'rgba(17,24,39,0.2)'}`,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
              background: isRed ? 'rgba(190,18,60,0.05)' : 'rgba(17,24,39,0.04)',
            }}
          >
            <svg width="16" height="12" viewBox="0 0 24 16" fill={ink} opacity="0.82">
              <path d="M2 14L4 4L9 9L12 2L15 9L20 4L22 14H2Z" />
            </svg>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 14, fontWeight: 800 }}>{card.rank}</span>
          </div>
        ) : (
          <SuitSvg suit={card.suit} size={26} />
        )}
      </div>

      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          width: 18,
          lineHeight: 1,
          alignSelf: 'flex-end',
          transform: 'rotate(180deg)',
        }}
      >
        <span style={{ fontWeight: 800, fontSize: 15, letterSpacing: '-0.03em', fontFamily: 'var(--font-mono)' }}>
          {card.rank}
        </span>
        <SuitSvg suit={card.suit} size={12} />
      </div>
    </div>
  );
}
