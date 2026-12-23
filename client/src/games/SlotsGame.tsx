import React, { useEffect, useRef, useState } from 'react';
import { Crown, ShieldCheck, Zap } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { SlotSymbolSvg } from '../components/Icons';
import { api } from '../lib/api';
import { getCachedUser, isSupabaseMode } from '../lib/supabaseBackend';
import { fmtChips, shortHash } from '../lib/format';
import { sound } from '../lib/audio';
import type { PublicUser, SlotSpinResult, SlotSymbol } from '../types';

const PAYLINES: number[][] = [
  [1, 1, 1, 1, 1],
  [0, 0, 0, 0, 0],
  [2, 2, 2, 2, 2],
  [0, 1, 2, 1, 0],
  [2, 1, 0, 1, 2],
  [0, 0, 1, 2, 2],
  [2, 2, 1, 0, 0],
  [1, 0, 0, 0, 1],
  [1, 2, 2, 2, 1],
  [0, 1, 1, 1, 0],
];

const LINE_COLORS = ['#E9C472', '#34D399', '#60A5FA', '#FB7185', '#C084FC'];
const STRIP_SYMS: SlotSymbol[] = ['cherry', 'seven', 'bell', 'diamond', 'bar', 'crown', 'spade'];
const STRIP_LOOP: SlotSymbol[] = [...STRIP_SYMS, ...STRIP_SYMS];

const INITIAL_GRID: SlotSymbol[][] = [
  ['cherry', 'seven', 'bar'],
  ['diamond', 'seven', 'bell'],
  ['crown', 'seven', 'spade'],
  ['bell', 'crown', 'cherry'],
  ['bar', 'diamond', 'spade'],
];

const PAYTABLE: Array<[SlotSymbol, string]> = [
  ['seven', '8× / 35× / 180×'],
  ['crown', '4× / 16× / 65×'],
  ['diamond', '2.5× / 9× / 32×'],
  ['spade', '1.5× / 5× / 16×'],
  ['bell', '1× / 3.2× / 10×'],
  ['bar', '0.6× / 2× / 6×'],
  ['cherry', '0.4× / 1.4× / 4.5×'],
];

export function SlotsGame({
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
  const [grid, setGrid] = useState<SlotSymbol[][]>(INITIAL_GRID);
  const [spinningReels, setSpinningReels] = useState<boolean[]>([false, false, false, false, false]);
  const [landedReels, setLandedReels] = useState<boolean[]>([false, false, false, false, false]);
  const [lastResult, setLastResult] = useState<SlotSpinResult | null>(null);
  const [turbo, setTurbo] = useState(false);
  const [showTable, setShowTable] = useState(false);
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

  const winCellSet = new Set<string>();
  if (lastResult && !spinningReels.some(Boolean)) {
    for (const line of lastResult.winningLines) {
      for (let r = 0; r < line.count; r++) {
        winCellSet.add(`${r}:${line.rows[r]}`);
      }
    }
  }

  const spin = async () => {
    if (busy || bet < 10 || bet > user.balance) return;
    setBusy(true);
    setLastResult(null);
    setLandedReels([false, false, false, false, false]);
    setSpinningReels([true, true, true, true, true]);
    sound.chip();
    if (isSupabaseMode) {
      onUserUpdate({ ...user, balance: Math.max(0, user.balance - bet) });
    }

    try {
      const res = await api.slotsSpin(bet);

      // Stagger reel stops smoothly & snappily
      const base = turbo ? 55 : 115;
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
      for (let reel = 0; reel < 5; reel++) {
        const tid = window.setTimeout(() => {
          setGrid((prev) => {
            const copy = prev.map((c) => [...c]);
            copy[reel] = res.result.grid[reel];
            return copy;
          });
          setSpinningReels((prev) => {
            const next = [...prev];
            next[reel] = false;
            return next;
          });
          setLandedReels((prev) => {
            const next = [...prev];
            next[reel] = true;
            return next;
          });
          sound.tick();
        }, base * (reel + 1));
        timersRef.current.push(tid);
      }

      const endId = window.setTimeout(() => {
        onUserUpdateRef.current(res.user);
        setLastResult(res.result);
        setBusy(false);
        if (res.result.payout > 0) {
          if (res.result.multiplier >= 5) {
            sound.bigWin();
            onNotify(`Занос ${res.result.multiplier.toFixed(2)}× · +${fmtChips(res.result.payout)} ◈`, 'gold');
          } else {
            sound.win();
          }
        }
      }, base * 5 + 35);
      timersRef.current.push(endId);
    } catch (e) {
      setSpinningReels([false, false, false, false, false]);
      setBusy(false);
      onNotify((e as Error).message, 'error');
    }
  };

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Crown size={20} color="#E9C472" />
          <span>Слоты 5×3</span>
          <span className="nav-badge gold" style={{ marginLeft: 4 }}>10 линий</span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          {shortHash(lastResult?.serverSeedHash ?? '')}
        </button>
      </div>

      <div className="game-layout">
        <div className="panel panel-controls" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <BetControls amount={bet} onChange={setBet} balance={user.balance} disabled={busy} />

          <button
            type="button"
            className="btn-gold"
            disabled={busy || bet < 10 || bet > user.balance}
            onClick={spin}
          >
            {busy ? 'Вращение...' : `Крутить · ${fmtChips(bet)} ◈`}
          </button>

          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className={`btn-secondary ${turbo ? 'active' : ''}`}
              style={{
                flex: 1,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                borderColor: turbo ? 'var(--border-gold)' : undefined,
                color: turbo ? 'var(--gold-bright)' : undefined,
              }}
              onClick={() => setTurbo((v) => !v)}
            >
              <Zap size={14} />
              Турбо {turbo ? 'ВКЛ' : 'ВЫКЛ'}
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ flex: 1 }}
              onClick={() => setShowTable((v) => !v)}
            >
              Таблица выплат
            </button>
          </div>

          {showTable && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 2 }}>
              {PAYTABLE.map(([sym, vals]) => (
                <div
                  key={sym}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '4px 8px',
                    borderRadius: 6,
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <SlotSymbolSvg symbol={sym} size={26} />
                  <span className="mono" style={{ fontSize: 11, color: 'var(--ink-secondary)' }}>
                    {vals}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="game-stage" style={{ padding: 20, background: 'radial-gradient(ellipse 80% 70% at 50% 45%, #201a11, #0c0f15 74%)' }}>
          <div
            className={`slot-frame ${lastResult && !spinningReels.some(Boolean) && lastResult.payout > 0 ? 'win-glow' : ''}`}
            style={{ borderColor: 'rgba(212,168,83,0.34)' }}
          >
            <div className="slot-reels">
              {grid.map((col, rIdx) => (
                <div key={rIdx} className={`slot-col ${landedReels[rIdx] && !spinningReels[rIdx] ? 'landed' : ''}`}>
                  {spinningReels[rIdx] && (
                    <div className="slot-strip-overlay" aria-hidden="true">
                      <div
                        className="slot-strip-track"
                        style={{ animationDuration: `${turbo ? 0.16 : 0.24}s`, animationDelay: `-${rIdx * 0.05}s` }}
                      >
                        {STRIP_LOOP.map((s, si) => (
                          <div key={si} className="slot-cell" style={{ width: '100%', flexShrink: 0, border: 'none', background: 'transparent' }}>
                            <SlotSymbolSvg symbol={s} size={52} />
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {col.map((sym, rowIdx) => {
                    const isWin = winCellSet.has(`${rIdx}:${rowIdx}`);
                    return (
                      <div
                        key={rowIdx}
                        className={`slot-cell ${isWin ? 'win' : ''}`}
                        style={{ visibility: spinningReels[rIdx] ? 'hidden' : 'visible' }}
                      >
                        <SlotSymbolSvg symbol={sym} size={56} />
                      </div>
                    );
                  })}
                </div>
              ))}

              {/* Glowing vector payline overlays on winning spins */}
              {lastResult && !spinningReels.some(Boolean) && lastResult.winningLines.length > 0 && (
                <svg
                  viewBox="0 0 100 60"
                  preserveAspectRatio="none"
                  style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', zIndex: 5 }}
                >
                  {lastResult.winningLines.map((wl, i) => {
                    const rows = PAYLINES[wl.lineIndex] ?? wl.rows;
                    const pts = rows
                      .slice(0, wl.count)
                      .map((row, col) => `${10 + col * 20},${10 + row * 20}`)
                      .join(' ');
                    const col = LINE_COLORS[i % LINE_COLORS.length];
                    return (
                      <g key={wl.lineIndex}>
                        <polyline points={pts} fill="none" stroke={col} strokeWidth="2.8" strokeOpacity="0.32" strokeLinecap="round" strokeLinejoin="round" />
                        <polyline points={pts} fill="none" stroke={col} strokeWidth="1.05" strokeLinecap="round" strokeLinejoin="round" />
                      </g>
                    );
                  })}
                </svg>
              )}
            </div>
          </div>

          {/* Payout summary */}
          <div
            style={{
              marginTop: 16,
              minHeight: 46,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: 'var(--radius-sm)',
              background: lastResult && lastResult.payout > 0 ? 'var(--gold-dim)' : 'var(--bg-input)',
              border: `1px solid ${lastResult && lastResult.payout > 0 ? 'var(--border-gold)' : 'var(--border)'}`,
              padding: '10px 16px',
            }}
          >
            {lastResult && !spinningReels.some(Boolean) ? (
              lastResult.payout > 0 ? (
                <div style={{ textAlign: 'center' }}>
                  <div className="mono" style={{ fontSize: 20, fontWeight: 800, color: 'var(--gold-bright)' }}>
                    +{fmtChips(lastResult.payout)} ◈ ({lastResult.multiplier.toFixed(2)}×)
                  </div>
                  <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                    Выиграло линий: {lastResult.winningLines.length}
                  </div>
                </div>
              ) : (
                <span style={{ color: 'var(--ink-muted)', fontSize: 13 }}>Мимо — крутите снова</span>
              )
            ) : (
              <span style={{ color: 'var(--ink-muted)', fontSize: 12.5 }}>
                Собирайте 3–5 одинаковых символов слева направо на 10 линиях
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
