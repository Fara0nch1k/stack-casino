import React, { useState } from 'react';
import { Dices, ShieldCheck, ArrowLeftRight } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { api } from '../lib/api';
import { fmtChips, shortHash } from '../lib/format';
import { sound } from '../lib/audio';
import type { DiceRollResult, PublicUser } from '../types';

export function DiceGame({
  user,
  onUserUpdate,
  onNotify,
  onOpenFair,
}: {
  user: PublicUser;
  onUserUpdate: (u: PublicUser) => void;
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
  onOpenFair: () => void;
}) {
  const [bet, setBet] = useState(100);
  const [target, setTarget] = useState(50);
  const [direction, setDirection] = useState<'over' | 'under'>('over');
  const [lastResult, setLastResult] = useState<DiceRollResult | null>(null);
  const [history, setHistory] = useState<DiceRollResult[]>([]);
  const [busy, setBusy] = useState(false);

  const winChance = direction === 'over' ? 99.99 - target : target;
  const multiplier = Math.round((97 / winChance) * 100) / 100;
  const potentialProfit = Math.round(bet * multiplier) - bet;

  const roll = async () => {
    if (busy || bet < 10 || bet > user.balance) return;
    setBusy(true);
    try {
      const r = await api.diceRoll(bet, target, direction);
      onUserUpdate(r.user);
      setLastResult(r.result);
      setHistory((prev) => [r.result, ...prev].slice(0, 14));
      if (r.result.won) {
        if (r.result.multiplier >= 5) sound.bigWin();
        else sound.win();
      } else {
        sound.bust();
      }
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const trackBg =
    direction === 'over'
      ? `linear-gradient(90deg, #E11D48 0%, #E11D48 ${target}%, #10B981 ${target}%, #10B981 100%)`
      : `linear-gradient(90deg, #10B981 0%, #10B981 ${target}%, #E11D48 ${target}%, #E11D48 100%)`;

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Dices size={20} color="#34D399" />
          <span>Кости</span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          {shortHash(lastResult?.serverSeedHash ?? '')}
        </button>
      </div>

      <div className="game-layout">
        <div className="panel panel-controls" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <BetControls amount={bet} onChange={setBet} balance={user.balance} />

          <div className="stat-chip" style={{ minWidth: 0 }}>
            <div className="stat-chip-lbl">Чистый профит при победе</div>
            <div className="stat-chip-val" style={{ color: 'var(--accent-bright)' }}>
              +{fmtChips(Math.max(0, potentialProfit))} <span className="chip-glyph">◈</span>
            </div>
          </div>

          <button
            type="button"
            className="btn-primary"
            disabled={busy || bet < 10 || bet > user.balance}
            onClick={roll}
          >
            Бросить · {fmtChips(bet)} ◈
          </button>
        </div>

        <div
          className="game-stage"
          style={{
            padding: '28px 26px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            minHeight: 340,
            background: 'radial-gradient(ellipse 75% 70% at 50% 45%, #161c28, #0e1219 75%)',
          }}
        >
          {/* Recent rolls strip */}
          <div className="history-strip" style={{ justifyContent: 'flex-end', minHeight: 28 }}>
            {history.map((h) => (
              <span key={h.id} className={`hist-pill ${h.won ? 'mid' : 'low'}`}>
                {h.roll.toFixed(2)}
              </span>
            ))}
          </div>

          {/* Interactive slider */}
          <div style={{ padding: '46px 10px 26px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--ink-muted)', marginBottom: 14 }} className="mono">
              <span>0</span>
              <span>25</span>
              <span>50</span>
              <span>75</span>
              <span>100</span>
            </div>

            <div className="dice-track" style={{ background: trackBg }}>
              {lastResult && (
                <div
                  key={lastResult.id}
                  className={`dice-marker ${lastResult.won ? 'won' : 'lost'}`}
                  style={{ left: `${Math.min(97, Math.max(3, lastResult.roll))}%` }}
                >
                  {lastResult.roll.toFixed(2)}
                </div>
              )}
              <div className="dice-handle" style={{ left: `${target}%` }} />
              <input
                type="range"
                min={2}
                max={98}
                step={1}
                value={target}
                className="dice-range-input"
                onChange={(e) => setTarget(Number.parseInt(e.target.value, 10))}
              />
            </div>
          </div>

          {/* Bottom parameter cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
            <div className="stat-chip" style={{ minWidth: 0 }}>
              <div className="stat-chip-lbl">Множитель</div>
              <div className="stat-chip-val" style={{ color: 'var(--gold-bright)' }}>
                {multiplier.toFixed(2)}×
              </div>
            </div>

            <button
              type="button"
              className="stat-chip"
              style={{
                minWidth: 0,
                textAlign: 'left',
                cursor: 'pointer',
                borderColor: 'var(--border-strong)',
              }}
              onClick={() => {
                sound.chip();
                setDirection((d) => (d === 'over' ? 'under' : 'over'));
              }}
            >
              <div className="stat-chip-lbl" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span>{direction === 'over' ? 'Больше чем' : 'Меньше чем'}</span>
                <ArrowLeftRight size={12} />
              </div>
              <div className="stat-chip-val">{target.toFixed(0)}</div>
            </button>

            <div className="stat-chip" style={{ minWidth: 0 }}>
              <div className="stat-chip-lbl">Шанс победы</div>
              <div className="stat-chip-val">{winChance.toFixed(1)}%</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
