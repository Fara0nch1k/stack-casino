import React from 'react';
import { fmtChips } from '../lib/format';
import { sound } from '../lib/audio';

const PRESETS = [50, 100, 500, 1000];

export function BetControls({
  amount,
  onChange,
  balance,
  disabled = false,
  label = 'Ставка',
}: {
  amount: number;
  onChange: (val: number) => void;
  balance: number;
  disabled?: boolean;
  label?: string;
}) {
  const clamp = (v: number) => Math.max(10, Math.min(Math.max(10, balance), Math.round(v)));

  return (
    <div>
      <div className="field-label">
        <span>{label}</span>
        <span className="mono" style={{ color: 'var(--ink-secondary)' }}>
          {fmtChips(balance)} <span className="chip-glyph">◈</span>
        </span>
      </div>
      <div className="bet-input-wrap">
        <span className="chip-glyph" style={{ paddingLeft: 8, fontSize: 14 }}>◈</span>
        <input
          className="bet-input"
          type="number"
          min={10}
          step={10}
          disabled={disabled}
          value={amount || ''}
          onChange={(e) => {
            const v = Number.parseInt(e.target.value, 10);
            onChange(Number.isFinite(v) ? Math.max(0, v) : 0);
          }}
          onBlur={() => onChange(clamp(amount || 100))}
        />
        <button
          type="button"
          className="bet-mod-btn"
          disabled={disabled}
          onClick={() => {
            sound.chip();
            onChange(Math.max(10, Math.floor((amount || 10) / 2)));
          }}
        >
          ½
        </button>
        <button
          type="button"
          className="bet-mod-btn"
          disabled={disabled}
          onClick={() => {
            sound.chip();
            onChange(clamp((amount || 10) * 2));
          }}
        >
          2×
        </button>
        <button
          type="button"
          className="bet-mod-btn"
          disabled={disabled}
          onClick={() => {
            sound.chip();
            onChange(Math.max(10, balance));
          }}
        >
          MAX
        </button>
      </div>
      <div className="preset-row">
        {PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            disabled={disabled}
            className={`preset-btn ${amount === p ? 'active' : ''}`}
            onClick={() => {
              sound.chip();
              onChange(Math.min(Math.max(10, balance), p));
            }}
          >
            {p}
          </button>
        ))}
      </div>
    </div>
  );
}
