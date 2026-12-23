import React, { useEffect, useState } from 'react';
import { ShieldCheck, Spade } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { PlayingCard } from '../components/PlayingCard';
import { api } from '../lib/api';
import { fmtChips, shortHash } from '../lib/format';
import { sound } from '../lib/audio';
import type { BlackjackState, PublicUser } from '../types';

const STATUS_LABELS: Record<BlackjackState['status'], { text: string; color: string }> = {
  idle: { text: 'Сделайте ставку и раздайте карты', color: 'var(--ink-muted)' },
  playing: { text: 'Ваш ход', color: 'var(--gold-bright)' },
  blackjack: { text: 'БЛЭКДЖЕК! Выплата 3:2', color: 'var(--gold-bright)' },
  win: { text: 'Победа!', color: 'var(--accent-bright)' },
  push: { text: 'Ничья — ставка возвращена', color: 'var(--ink-secondary)' },
  lose: { text: 'Дилер выиграл', color: 'var(--danger-bright)' },
  bust: { text: 'Перебор', color: 'var(--danger-bright)' },
};

export function BlackjackGame({
  user,
  initialState,
  onUserUpdate,
  onNotify,
  onOpenFair,
}: {
  user: PublicUser;
  initialState: BlackjackState | null;
  onUserUpdate: (u: PublicUser) => void;
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
  onOpenFair: () => void;
}) {
  const [bet, setBet] = useState(100);
  const [state, setState] = useState<BlackjackState | null>(initialState);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!initialState) api.bjState().then(setState).catch(() => {});
    else setState(initialState);
  }, [initialState]);

  const handleEndSound = (s: BlackjackState) => {
    if (s.status === 'blackjack') sound.bigWin();
    else if (s.status === 'win') sound.win();
    else if (s.status === 'lose' || s.status === 'bust') sound.bust();
    else if (s.status === 'push') sound.chip();
  };

  const deal = async () => {
    setBusy(true);
    try {
      const r = await api.bjDeal(bet);
      setState(r.state);
      onUserUpdate(r.user);
      sound.card();
      if (!r.state.active) handleEndSound(r.state);
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const hit = async () => {
    setBusy(true);
    try {
      const r = await api.bjHit();
      setState(r.state);
      if (r.user) onUserUpdate(r.user);
      sound.card();
      if (!r.state.active) handleEndSound(r.state);
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const stand = async () => {
    setBusy(true);
    try {
      const r = await api.bjStand();
      setState(r.state);
      onUserUpdate(r.user);
      handleEndSound(r.state);
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const doubleDown = async () => {
    setBusy(true);
    try {
      const r = await api.bjDouble();
      setState(r.state);
      onUserUpdate(r.user);
      sound.card();
      handleEndSound(r.state);
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const active = Boolean(state?.active);
  const st = state?.status ?? 'idle';
  const meta = STATUS_LABELS[st];

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Spade size={20} color="#34D399" />
          <span>Блэкджек 21</span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          {shortHash(state?.serverSeedHash ?? '')}
        </button>
      </div>

      <div className="game-layout">
        <div className="panel panel-controls" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <BetControls amount={bet} onChange={setBet} balance={user.balance} disabled={active} />

          {!active ? (
            <button
              type="button"
              className="btn-primary"
              disabled={busy || bet < 10 || bet > user.balance}
              onClick={deal}
            >
              Раздать карты · {fmtChips(bet)} ◈
            </button>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <button type="button" className="btn-primary" disabled={busy} onClick={hit}>
                  Ещё (Hit)
                </button>
                <button type="button" className="btn-danger" disabled={busy} onClick={stand}>
                  Стоп (Stand)
                </button>
              </div>
              {state?.canDouble && (
                <button
                  type="button"
                  className="btn-gold"
                  disabled={busy || (state.bet > user.balance)}
                  onClick={doubleDown}
                >
                  Удвоить (+{fmtChips(state.bet)} ◈)
                </button>
              )}
            </div>
          )}

          <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
            Классические правила: дилер добирает до 16 и стоит на 17. Натуральный блэкджек оплачивается 3:2.
          </div>
        </div>

        <div
          className="game-stage felt-surface"
          style={{
            minHeight: 410,
            padding: '28px 20px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 24,
          }}
        >
          {/* Dealer hand */}
          <div style={{ position: 'relative', zIndex: 2, textAlign: 'center', width: '100%' }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span style={{ fontSize: 11, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.68)', fontWeight: 700 }}>
                Дилер
              </span>
              {state && state.dealerCards.length > 0 && (
                <span
                  className="mono"
                  style={{
                    fontSize: 12,
                    fontWeight: 800,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'rgba(11,14,19,0.72)',
                    border: '1px solid rgba(255,255,255,0.16)',
                  }}
                >
                  {state.dealerTotal}
                </span>
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8, minHeight: 112 }}>
              {state && state.dealerCards.length > 0 ? (
                <>
                  {state.dealerCards.map((c, i) => (
                    <PlayingCard key={`${c.suit}${c.rank}-${i}`} card={c} />
                  ))}
                  {state.dealerHidden && <PlayingCard hidden />}
                </>
              ) : (
                <div style={{ display: 'flex', gap: 8, opacity: 0.45 }}>
                  <PlayingCard hidden />
                  <PlayingCard hidden />
                </div>
              )}
            </div>
          </div>

          {/* Classic Monte Carlo felt arc inscription */}
          <svg
            viewBox="0 0 600 130"
            style={{
              position: 'absolute',
              top: '50%',
              left: '50%',
              transform: 'translate(-50%, -50%)',
              width: '88%',
              maxWidth: 560,
              pointerEvents: 'none',
              zIndex: 1,
              opacity: 0.24,
            }}
          >
            <path d="M 40 20 Q 300 130 560 20" stroke="#D4A853" strokeWidth="1.4" fill="none" />
            <text
              x="300"
              y="98"
              textAnchor="middle"
              fill="#E9C472"
              fontSize="11"
              fontWeight="700"
              letterSpacing="3"
              fontFamily="JetBrains Mono, monospace"
            >
              BLACKJACK PAYS 3 TO 2 · DEALER STANDS ON 17
            </text>
          </svg>

          {/* Table center banner */}
          <div
            style={{
              position: 'relative',
              zIndex: 2,
              padding: '7px 18px',
              borderRadius: 999,
              background: 'rgba(7,18,15,0.7)',
              border: '1px solid rgba(212,168,83,0.3)',
              textAlign: 'center',
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 13.5, color: meta.color }}>{meta.text}</div>
            {state && state.payout > 0 && !active && (
              <div className="mono" style={{ fontSize: 12, color: 'var(--gold-bright)', marginTop: 1 }}>
                Выплата: {fmtChips(state.payout)} ◈
              </div>
            )}
          </div>

          {/* Player hand */}
          <div style={{ position: 'relative', zIndex: 2, textAlign: 'center', width: '100%' }}>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8, minHeight: 112 }}>
              {state && state.playerCards.length > 0 ? (
                state.playerCards.map((c, i) => <PlayingCard key={`${c.suit}${c.rank}-${i}`} card={c} />)
              ) : (
                <div style={{ display: 'flex', gap: 8, opacity: 0.32 }}>
                  <div style={{ width: 78, height: 112, borderRadius: 9, border: '1.5px dashed rgba(255,255,255,0.28)' }} />
                  <div style={{ width: 78, height: 112, borderRadius: 9, border: '1.5px dashed rgba(255,255,255,0.28)' }} />
                </div>
              )}
            </div>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
              <span style={{ fontSize: 11, letterSpacing: '0.12em', textTransform: 'uppercase', color: 'rgba(255,255,255,0.68)', fontWeight: 700 }}>
                {user.displayName}
              </span>
              {state && state.playerCards.length > 0 && (
                <span
                  className="mono"
                  style={{
                    fontSize: 12,
                    fontWeight: 800,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: state.playerTotal > 21 ? 'rgba(225,29,72,0.5)' : 'rgba(11,14,19,0.72)',
                    border: '1px solid rgba(255,255,255,0.16)',
                  }}
                >
                  {state.playerTotal}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
