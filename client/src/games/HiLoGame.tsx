import React, { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ShieldCheck, SkipForward, TrendingUp } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { PlayingCard } from '../components/PlayingCard';
import { api } from '../lib/api';
import { fmtChips, shortHash } from '../lib/format';
import { sound } from '../lib/audio';
import type { HiLoState, PublicUser } from '../types';

export function HiLoGame({
  user,
  initialState,
  onUserUpdate,
  onNotify,
  onOpenFair,
}: {
  user: PublicUser;
  initialState: HiLoState | null;
  onUserUpdate: (u: PublicUser) => void;
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
  onOpenFair: () => void;
}) {
  const [bet, setBet] = useState(100);
  const [state, setState] = useState<HiLoState | null>(initialState);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!initialState) api.hiloState().then(setState).catch(() => {});
    else setState(initialState);
  }, [initialState]);

  const active = Boolean(state?.active);

  const start = async () => {
    setBusy(true);
    try {
      const r = await api.hiloStart(bet);
      setState(r.state);
      onUserUpdate(r.user);
      sound.card();
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const guess = async (choice: 'higher' | 'lower') => {
    if (!active || busy) return;
    setBusy(true);
    try {
      const r = await api.hiloGuess(choice);
      setState(r.state);
      if (r.user) onUserUpdate(r.user);
      if (r.won) {
        sound.win();
      } else {
        sound.bust();
        onNotify('Не угадали — серия сгорела', 'error');
      }
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const skip = async () => {
    if (!active || busy) return;
    setBusy(true);
    try {
      const r = await api.hiloSkip();
      setState(r.state);
      sound.card();
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const cashOut = async () => {
    if (!active || busy || (state?.multiplier ?? 1) <= 1) return;
    setBusy(true);
    try {
      const r = await api.hiloCashout();
      setState(r.state);
      onUserUpdate(r.user);
      sound.cashout();
      onNotify(`Забрали ${fmtChips(r.state.payout)} ◈ (${r.state.multiplier.toFixed(2)}×)`, 'win');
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
          <TrendingUp size={20} color="#E9C472" />
          <span>Hi-Lo (Выше / Ниже)</span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          {shortHash(state?.serverSeedHash ?? '')}
        </button>
      </div>

      <div className="game-layout">
        <div className="panel panel-controls" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <BetControls amount={bet} onChange={setBet} balance={user.balance} disabled={active} />

          {active && state ? (
            <>
              <div className="stat-chip" style={{ minWidth: 0 }}>
                <div className="stat-chip-lbl">Текущая серия</div>
                <div className="stat-chip-val" style={{ color: 'var(--gold-bright)' }}>
                  {state.multiplier.toFixed(2)}× · {fmtChips(state.potentialPayout)} ◈
                </div>
              </div>

              <button
                type="button"
                className="btn-primary"
                disabled={busy}
                onClick={() => guess('higher')}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <ArrowUp size={16} />
                  {state.currentCard?.rank === 'A' ? 'Выше' : state.currentCard?.rank === 'K' ? 'Равно' : 'Выше или ='}
                </span>
                <span className="mono">{state.higherMult.toFixed(2)}× ({state.higherChance}%)</span>
              </button>

              <button
                type="button"
                className="btn-danger"
                disabled={busy}
                onClick={() => guess('lower')}
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <ArrowDown size={16} />
                  {state.currentCard?.rank === 'K' ? 'Ниже' : state.currentCard?.rank === 'A' ? 'Равно' : 'Ниже или ='}
                </span>
                <span className="mono">{state.lowerMult.toFixed(2)}× ({state.lowerChance}%)</span>
              </button>

              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={skip}
                style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
              >
                <SkipForward size={14} />
                Пропустить карту
              </button>

              <button
                type="button"
                className="btn-gold"
                disabled={busy || state.multiplier <= 1}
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
              Начать серию · {fmtChips(bet)} ◈
            </button>
          )}
        </div>

        <div
          className="game-stage felt-surface"
          style={{
            minHeight: 410,
            padding: '32px 20px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 24,
          }}
        >
          <div style={{ position: 'relative', zIndex: 2, fontSize: 11, fontWeight: 700, letterSpacing: '0.16em', color: 'rgba(233,196,114,0.65)', textTransform: 'uppercase' }}>
            ACE (НИЗ) · 2 → K (ВЕРХ)
          </div>

          <div style={{ position: 'relative', zIndex: 2, display: 'flex', alignItems: 'center', gap: 22 }} className="hilo-hero-card">
            <PlayingCard
              key={`${state?.currentCard?.suit ?? 'back'}-${state?.currentCard?.rank ?? '0'}-${state?.history.length ?? 0}`}
              card={state?.currentCard ?? undefined}
              hidden={!state?.currentCard}
            />
          </div>

          {/* Card history ribbon */}
          <div style={{ position: 'relative', zIndex: 2, width: '100%' }}>
            <div className="history-strip" style={{ justifyContent: 'center', gap: 8 }}>
              {(state?.history ?? []).length === 0 ? (
                <span style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)' }}>История серии появится здесь</span>
              ) : (
                state!.history.map((c, idx) => {
                  const isRed = c.suit === 'H' || c.suit === 'D';
                  return (
                    <span
                      key={idx}
                      className="hist-pill"
                      style={{
                        background: '#F5F5F0',
                        color: isRed ? '#BE123C' : '#111827',
                        borderColor: idx === state!.history.length - 1 ? '#E9C472' : '#CBD5E1',
                        padding: '5px 10px',
                        fontSize: 12.5,
                      }}
                    >
                      {c.rank}
                      {c.suit === 'H' ? '♥' : c.suit === 'D' ? '♦' : c.suit === 'C' ? '♣' : '♠'}
                    </span>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
