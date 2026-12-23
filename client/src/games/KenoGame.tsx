import React, { useEffect, useRef, useState } from 'react';
import { Grid3X3, ShieldCheck, Shuffle, Trash2 } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { api } from '../lib/api';
import { getCachedUser, isSupabaseMode } from '../lib/supabaseBackend';
import { fmtChips, shortHash } from '../lib/format';
import { sound } from '../lib/audio';
import type { KenoResult, KenoRisk, PublicUser } from '../types';

const KENO_PAYOUTS: Record<KenoRisk, Record<number, number[]>> = {
  low: {
    1: [0.7, 1.85], 2: [0, 1.7, 3.6], 3: [0, 1.1, 2.2, 12], 4: [0, 0, 1.7, 6.5, 28],
    5: [0, 0, 1.3, 4.0, 15, 70], 6: [0, 0, 1.0, 2.5, 9, 36, 120],
    7: [0, 0, 0.8, 2.0, 5.5, 18, 65, 220], 8: [0, 0, 0.5, 1.5, 4.0, 12, 38, 120, 320],
    9: [0, 0, 0.4, 1.2, 3.0, 8, 24, 70, 180, 420], 10: [0, 0, 0, 1.2, 2.5, 6, 16, 45, 120, 280, 550],
  },
  medium: {
    1: [0.4, 2.75], 2: [0, 1.8, 5.1], 3: [0, 0, 2.8, 42], 4: [0, 0, 1.7, 10, 90],
    5: [0, 0, 1.4, 4.2, 18, 180], 6: [0, 0, 0, 3.0, 10, 55, 320],
    7: [0, 0, 0, 2.2, 7, 25, 120, 450], 8: [0, 0, 0, 2.0, 4.5, 16, 65, 240, 600],
    9: [0, 0, 0, 1.8, 3.8, 11, 42, 140, 380, 750], 10: [0, 0, 0, 1.6, 3.2, 8, 25, 85, 240, 520, 900],
  },
  high: {
    1: [0, 3.88], 2: [0, 0, 16], 3: [0, 0, 0, 78], 4: [0, 0, 0, 14, 240],
    5: [0, 0, 0, 5.5, 42, 420], 6: [0, 0, 0, 0, 20, 130, 650],
    7: [0, 0, 0, 0, 12, 65, 280, 800], 8: [0, 0, 0, 0, 8, 36, 150, 450, 950],
    9: [0, 0, 0, 0, 6, 24, 90, 260, 650, 1000], 10: [0, 0, 0, 0, 4.5, 16, 60, 175, 440, 800, 1200],
  },
};

export function KenoGame({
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
  const [risk, setRisk] = useState<KenoRisk>('medium');
  const [picks, setPicks] = useState<number[]>([7, 14, 21, 28, 35]);
  const [revealedDrawn, setRevealedDrawn] = useState<number[]>([]);
  const [lastResult, setLastResult] = useState<KenoResult | null>(null);
  const [busy, setBusy] = useState(false);
  const timersRef = useRef<number[]>([]);
  const onUserUpdateRef = useRef(onUserUpdate);
  onUserUpdateRef.current = onUserUpdate;

  useEffect(() => {
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
      if (isSupabaseMode) {
        const fresh = getCachedUser();
        if (fresh) onUserUpdateRef.current(fresh);
      }
    };
  }, []);

  const toggle = (n: number) => {
    if (busy) return;
    setRevealedDrawn([]);
    setLastResult(null);
    sound.chip();
    setPicks((prev) => {
      if (prev.includes(n)) return prev.filter((x) => x !== n);
      if (prev.length >= 10) return prev;
      return [...prev, n].sort((a, b) => a - b);
    });
  };

  const autoPick = () => {
    if (busy) return;
    setRevealedDrawn([]);
    setLastResult(null);
    const pool = Array.from({ length: 40 }, (_, i) => i + 1);
    const chosen: number[] = [];
    const target = picks.length >= 1 ? picks.length : 5;
    for (let i = 0; i < target; i++) {
      chosen.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    }
    setPicks(chosen.sort((a, b) => a - b));
    sound.chip();
  };

  const draw = async () => {
    if (busy || picks.length === 0 || bet < 10 || bet > user.balance) return;
    setBusy(true);
    setRevealedDrawn([]);
    setLastResult(null);
    sound.chip();
    if (isSupabaseMode) {
      onUserUpdate({ ...user, balance: Math.max(0, user.balance - bet) });
    }

    try {
      const r = await api.kenoPlay(bet, picks, risk);
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
      r.result.drawn.forEach((num, idx) => {
        timersRef.current.push(window.setTimeout(() => {
          setRevealedDrawn((prev) => [...prev, num]);
          if (picks.includes(num)) sound.peg();
          else sound.tick();
        }, 78 * idx + 20));
      });

      timersRef.current.push(window.setTimeout(() => {
        onUserUpdateRef.current(r.user);
        setLastResult(r.result);
        setBusy(false);
        if (r.result.multiplier >= 5) {
          sound.bigWin();
          onNotify(`Кено ${r.result.hits.length}/${picks.length} · +${fmtChips(r.result.payout)} ◈`, 'gold');
        } else if (r.result.payout > 0) {
          sound.win();
        } else {
          sound.bust();
        }
      }, 78 * r.result.drawn.length + 50));
    } catch (e) {
      setBusy(false);
      onNotify((e as Error).message, 'error');
    }
  };

  const table = picks.length > 0 ? KENO_PAYOUTS[risk][picks.length] : [];
  const drawnSet = new Set(revealedDrawn);

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Grid3X3 size={20} color="#60A5FA" />
          <span>Кено 40</span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          {shortHash(lastResult?.serverSeedHash ?? '')}
        </button>
      </div>

      <div className="game-layout">
        <div className="panel panel-controls" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <BetControls amount={bet} onChange={setBet} balance={user.balance} disabled={busy} />

          <div>
            <div className="field-label">
              <span>Риск</span>
            </div>
            <div className="segmented" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
              {(
                [
                  ['low', 'Низкий'],
                  ['medium', 'Средний'],
                  ['high', 'Высокий'],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  disabled={busy}
                  className={`seg-btn ${risk === k ? 'active' : ''}`}
                  onClick={() => {
                    sound.chip();
                    setRisk(k);
                  }}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={autoPick}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              <Shuffle size={14} />
              Автовыбор
            </button>
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={() => {
                setPicks([]);
                setRevealedDrawn([]);
                setLastResult(null);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            >
              <Trash2 size={14} />
              Очистить
            </button>
          </div>

          <button
            type="button"
            className="btn-primary"
            disabled={busy || picks.length === 0 || bet < 10 || bet > user.balance}
            onClick={draw}
          >
            {busy ? 'Розыгрыш...' : `Играть (${picks.length}/10) · ${fmtChips(bet)} ◈`}
          </button>

          {lastResult && !busy && (
            <div
              className="stat-chip win-banner"
              style={{
                minWidth: 0,
                textAlign: 'center',
                borderColor: lastResult.payout > 0 ? 'var(--border-gold)' : 'rgba(225,29,72,0.35)',
              }}
            >
              <div className="stat-chip-lbl">Совпадений: {lastResult.hits.length} из {lastResult.picks.length}</div>
              <div
                className="stat-chip-val"
                style={{ color: lastResult.payout > 0 ? 'var(--gold-bright)' : 'var(--danger-bright)' }}
              >
                {lastResult.payout > 0 ? `+${fmtChips(lastResult.payout)} ◈ (${lastResult.multiplier}×)` : 'Мимо 0×'}
              </div>
            </div>
          )}
        </div>

        <div
          className="game-stage"
          style={{
            padding: '22px 18px',
            background: 'radial-gradient(ellipse 75% 70% at 50% 45%, #161e2e, #0d1016 74%)',
          }}
        >
          <div className="keno-grid">
            {Array.from({ length: 40 }, (_, i) => i + 1).map((n) => {
              const isPicked = picks.includes(n);
              const isDrawn = drawnSet.has(n);
              const isHit = isPicked && isDrawn;
              const isMiss = !isPicked && isDrawn;

              return (
                <button
                  key={n}
                  type="button"
                  disabled={busy}
                  className={`keno-tile ${isHit ? 'hit' : isMiss ? 'miss' : isPicked ? 'picked' : ''}`}
                  onClick={() => toggle(n)}
                >
                  {n}
                </button>
              );
            })}
          </div>

          {table.length > 0 && (
            <div className="keno-strip">
              {table.map((mult, hits) => (
                <div
                  key={hits}
                  className={`keno-payout-box ${lastResult && lastResult.hits.length === hits ? 'hit' : ''}`}
                >
                  <div style={{ fontSize: 10, color: 'var(--ink-muted)' }}>{hits}× совп.</div>
                  <div style={{ fontSize: 12, fontWeight: 700, marginTop: 2 }}>{mult}×</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
