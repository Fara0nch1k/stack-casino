import React, { useEffect, useState } from 'react';
import { Bomb, ShieldCheck } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { BrassMine, DiamondGem } from '../components/Icons';
import { api } from '../lib/api';
import { fmtChips, shortHash } from '../lib/format';
import { sound } from '../lib/audio';
import type { MinesState, PublicUser } from '../types';

const MINE_PRESETS = [1, 3, 5, 10, 15, 20];

export function MinesGame({
  user,
  initialState,
  onUserUpdate,
  onNotify,
  onOpenFair,
}: {
  user: PublicUser;
  initialState: MinesState | null;
  onUserUpdate: (u: PublicUser) => void;
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
  onOpenFair: () => void;
}) {
  const [bet, setBet] = useState(100);
  const [minesCount, setMinesCount] = useState(3);
  const [state, setState] = useState<MinesState | null>(initialState);
  const [busy, setBusy] = useState(false);
  const [shake, setShake] = useState(false);

  useEffect(() => {
    if (!initialState) {
      api.minesState().then(setState).catch(() => {});
    } else {
      setState(initialState);
    }
  }, [initialState]);

  const active = Boolean(state?.active);

  const start = async () => {
    setBusy(true);
    try {
      const r = await api.minesStart(bet, minesCount);
      setState(r.state);
      onUserUpdate(r.user);
      sound.chip();
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const reveal = async (index: number) => {
    if (!active || busy || state?.revealed.includes(index)) return;
    setBusy(true);
    try {
      const r = await api.minesReveal(index);
      setState(r.state);
      if (r.user) onUserUpdate(r.user);
      if (r.hitMine) {
        sound.bust();
        setShake(true);
        window.setTimeout(() => setShake(false), 320);
        onNotify('Попали на мину', 'error');
      } else if (r.state.status === 'won') {
        sound.bigWin();
        onNotify(`Чистое поле! +${fmtChips(r.state.payout)} ◈`, 'gold');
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
    if (!active || busy || (state?.revealed.length ?? 0) === 0) return;
    setBusy(true);
    try {
      const r = await api.minesCashout();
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

  const done = state && (state.status === 'won' || state.status === 'lost');

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Bomb size={20} color="#34D399" />
          <span>Сапёр 5×5</span>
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
              <span>Количество мин</span>
              <span className="mono" style={{ color: 'var(--danger-bright)' }}>
                {active ? state?.minesCount : minesCount} / 24
              </span>
            </div>
            <div className="preset-row" style={{ gridTemplateColumns: 'repeat(6, 1fr)', marginTop: 0 }}>
              {MINE_PRESETS.map((m) => (
                <button
                  key={m}
                  type="button"
                  disabled={active}
                  className={`preset-btn ${minesCount === m ? 'active' : ''}`}
                  onClick={() => {
                    sound.chip();
                    setMinesCount(m);
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          {active && state ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <div className="stat-chip" style={{ minWidth: 0 }}>
                  <div className="stat-chip-lbl">Текущий</div>
                  <div className="stat-chip-val" style={{ color: 'var(--accent-bright)' }}>
                    {state.currentMultiplier.toFixed(2)}×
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
                disabled={busy || state.revealed.length === 0}
                onClick={cashOut}
              >
                Забрать {fmtChips(state.potentialPayout)} ◈
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={busy || bet < 10 || bet > user.balance}
              onClick={start}
            >
              Начать игру · {fmtChips(bet)} ◈
            </button>
          )}

          {done && state && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--radius-sm)',
                background: state.status === 'won' ? 'var(--accent-dim)' : 'var(--danger-dim)',
                border: `1px solid ${state.status === 'won' ? 'var(--border-accent)' : 'rgba(225,29,72,0.35)'}`,
                textAlign: 'center',
              }}
            >
              <div style={{ fontWeight: 800, fontSize: 15, color: state.status === 'won' ? 'var(--accent-bright)' : 'var(--danger-bright)' }}>
                {state.status === 'won'
                  ? `+${fmtChips(state.payout)} ◈ (${state.currentMultiplier.toFixed(2)}×)`
                  : 'Подрыв на мине'}
              </div>
            </div>
          )}
        </div>

        <div className="game-stage" style={{ padding: '26px 18px', background: 'radial-gradient(circle at 50% 45%, #161d29, #0e1219)' }}>
          <div className={`mines-grid ${shake ? 'board-shake' : ''}`}>
            {Array.from({ length: 25 }).map((_, idx) => {
              const isRevealed = state?.revealed.includes(idx) ?? false;
              const isMine = state?.minePositions?.includes(idx) ?? false;
              const hitThisMine = isRevealed && isMine;
              const dimMine = !isRevealed && isMine && done;
              const isGem = isRevealed && !isMine;

              return (
                <button
                  key={idx}
                  type="button"
                  disabled={!active || isRevealed || busy}
                  className={`mine-tile ${isGem ? 'gem' : hitThisMine ? 'bomb' : dimMine ? 'bomb-dim' : ''}`}
                  onClick={() => reveal(idx)}
                  aria-label={`Клетка ${idx + 1}`}
                >
                  {isGem && <DiamondGem size={34} />}
                  {hitThisMine && <BrassMine size={36} />}
                  {dimMine && <BrassMine size={30} dim />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
