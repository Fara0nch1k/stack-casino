import React, { useEffect, useState } from 'react';
import { Layers, ShieldCheck } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { BrassMine, DiamondGem } from '../components/Icons';
import { api } from '../lib/api';
import { fmtChips, shortHash } from '../lib/format';
import { sound } from '../lib/audio';
import type { PublicUser, TowerDifficulty, TowerState } from '../types';

const DIFF_META: Record<TowerDifficulty, { label: string; cols: number; safe: number; rows: number }> = {
  easy: { label: 'Лёгкий (3/4)', cols: 4, safe: 3, rows: 9 },
  medium: { label: 'Средний (2/3)', cols: 3, safe: 2, rows: 9 },
  hard: { label: 'Сложный (1/2)', cols: 2, safe: 1, rows: 9 },
  insane: { label: 'Безумие (1/3)', cols: 3, safe: 1, rows: 8 },
};

function calcRowMult(rowCount: number, d: TowerDifficulty): number {
  if (rowCount <= 0) return 1;
  const c = DIFF_META[d];
  return Math.max(1.01, Math.floor((0.97 / (c.safe / c.cols) ** rowCount) * 100) / 100);
}

export function TowerGame({
  user,
  initialState,
  onUserUpdate,
  onNotify,
  onOpenFair,
}: {
  user: PublicUser;
  initialState: TowerState | null;
  onUserUpdate: (u: PublicUser) => void;
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
  onOpenFair: () => void;
}) {
  const [bet, setBet] = useState(100);
  const [diff, setDiff] = useState<TowerDifficulty>('medium');
  const [state, setState] = useState<TowerState | null>(initialState);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);

  useEffect(() => {
    if (!initialState) api.towerState().then(setState).catch(() => {});
    else setState(initialState);
  }, [initialState]);

  const active = Boolean(state?.active);
  const activeDiff = active && state ? state.difficulty : diff;
  const cfg = DIFF_META[activeDiff];
  const done = state && (state.status === 'won' || state.status === 'lost');

  const start = async () => {
    setBusy(true);
    try {
      const r = await api.towerStart(bet, diff);
      setState(r.state);
      onUserUpdate(r.user);
      sound.chip();
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const pick = async (col: number) => {
    if (!active || busy) return;
    setBusy(true);
    try {
      const r = await api.towerPick(col);
      setState(r.state);
      if (r.user) onUserUpdate(r.user);
      if (r.hitTrap) {
        sound.bust();
        setShake(true);
        window.setTimeout(() => setShake(false), 320);
        onNotify('Плита обрушилась', 'error');
      } else if (r.state.status === 'won') {
        sound.bigWin();
        onNotify(`Вершина взята! +${fmtChips(r.state.payout)} ◈`, 'gold');
      } else {
        sound.win();
      }
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const cashOut = async () => {
    if (!active || busy || (state?.picks.length ?? 0) === 0) return;
    setBusy(true);
    try {
      const r = await api.towerCashout();
      setState(r.state);
      onUserUpdate(r.user);
      sound.cashout();
      onNotify(`Забрали ${fmtChips(r.state.payout)} ◈ (${r.state.currentMultiplier.toFixed(2)}×)`, 'win');
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Layers size={20} color="#E9C472" />
          <span>Башня</span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          {shortHash(state?.serverSeedHash ?? '')}
        </button>
      </div>

      <div className="game-layout">
        <div className="panel panel-controls" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <BetControls amount={bet} onChange={setBet} balance={user.balance} disabled={active} />

          <div>
            <div className="field-label">
              <span>Сложность</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              {(Object.keys(DIFF_META) as TowerDifficulty[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  disabled={active}
                  className={`preset-btn ${diff === k ? 'active' : ''}`}
                  style={{ padding: '8px 6px', fontFamily: 'var(--font-sans)' }}
                  onClick={() => {
                    sound.chip();
                    setDiff(k);
                  }}
                >
                  {DIFF_META[k].label}
                </button>
              ))}
            </div>
          </div>

          {active && state ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="stat-chip" style={{ minWidth: 0 }}>
                  <div className="stat-chip-lbl">Этаж</div>
                  <div className="stat-chip-val" style={{ color: 'var(--accent-bright)' }}>
                    {state.currentRow} / {state.rows}
                  </div>
                </div>
                <div className="stat-chip" style={{ minWidth: 0 }}>
                  <div className="stat-chip-lbl">Следующий</div>
                  <div className="stat-chip-val" style={{ color: 'var(--gold-bright)' }}>
                    {state.nextMultiplier.toFixed(2)}×
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="btn-gold"
                disabled={busy || state.picks.length === 0}
                onClick={cashOut}
              >
                Забрать {fmtChips(state.potentialPayout)} ◈ ({state.currentMultiplier.toFixed(2)}×)
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={busy || bet < 10 || bet > user.balance}
              onClick={start}
            >
              Начать подъём · {fmtChips(bet)} ◈
            </button>
          )}

          {done && state && (
            <div
              className="win-banner"
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                background: state.status === 'won' ? 'var(--accent-dim)' : 'var(--danger-dim)',
                border: `1px solid ${state.status === 'won' ? 'var(--border-accent)' : 'rgba(225,29,72,0.35)'}`,
                textAlign: 'center',
                fontWeight: 800,
                color: state.status === 'won' ? 'var(--accent-bright)' : 'var(--danger-bright)',
              }}
            >
              {state.status === 'won'
                ? `+${fmtChips(state.payout)} ◈ (${state.currentMultiplier.toFixed(2)}×)`
                : `Срыв на этаже ${state.picks.length}`}
            </div>
          )}
        </div>

        <div
          className="game-stage"
          style={{
            padding: '22px 18px',
            background: 'radial-gradient(ellipse 75% 85% at 50% 100%, rgba(16,185,129,0.09), #0e1219 65%)',
          }}
        >
          <div className={`tower-board ${shake ? 'board-shake' : ''}`}>
            {Array.from({ length: cfg.rows }).map((_, rIdx) => {
              const isCurrent = active && state?.currentRow === rIdx;
              const isCleared = Boolean(state && rIdx < state.picks.length && (state.status !== 'lost' || rIdx < state.picks.length - 1));
              const pickedCol = state && state.picks.length > rIdx ? state.picks[rIdx] : -1;
              const rowTraps = state?.traps?.[rIdx] ?? [];
              const rowMult = calcRowMult(rIdx + 1, activeDiff);

              return (
                <div
                  key={rIdx}
                  className="tower-row"
                  style={{ gridTemplateColumns: `56px repeat(${cfg.cols}, 1fr)` }}
                >
                  <div className={`tower-mult ${isCurrent ? 'active' : isCleared ? 'cleared' : ''}`}>
                    {rowMult >= 100 ? `${Math.round(rowMult)}×` : `${rowMult.toFixed(2)}×`}
                  </div>
                  {Array.from({ length: cfg.cols }).map((__, cIdx) => {
                    const isPicked = pickedCol === cIdx;
                    const isTrap = done && rowTraps.includes(cIdx);
                    const hitTrap = isPicked && isTrap;
                    const safePick = isPicked && !isTrap && (done || isCleared);

                    return (
                      <button
                        key={cIdx}
                        type="button"
                        disabled={!isCurrent || busy}
                        className={`tower-tile ${isCurrent ? 'selectable' : ''} ${safePick ? 'safe' : hitTrap ? 'trap' : isTrap ? 'trap-dim' : ''}`}
                        onClick={() => pick(cIdx)}
                      >
                        {safePick && <DiamondGem size={24} />}
                        {hitTrap && <BrassMine size={26} />}
                        {isTrap && !hitTrap && <BrassMine size={20} dim />}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
