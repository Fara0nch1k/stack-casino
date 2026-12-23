import React, { useEffect, useRef, useState } from 'react';
import { CircleDot, ShieldCheck } from 'lucide-react';
import { fmtCompact, initials, rouletteColor, shortHash, WHEEL_ORDER } from '../lib/format';
import { sound } from '../lib/audio';
import { getSocket } from '../lib/socket';
import type { PublicUser, RouletteBetType, RouletteSnapshot } from '../types';

const CHIP_VALUES = [25, 100, 500, 1000, 5000];
const BET_TYPE_LABELS: Record<RouletteBetType, string> = {
  red: 'красное',
  black: 'чёрное',
  green: 'зеро',
  even: 'чёт',
  odd: 'нечёт',
  low: '1–18',
  high: '19–36',
  dozen1: '1–12',
  dozen2: '13–24',
  dozen3: '25–36',
  col1: 'ряд 1',
  col2: 'ряд 2',
  col3: 'ряд 3',
  straight: '',
};
const ROWS = [
  [3, 6, 9, 12, 15, 18, 21, 24, 27, 30, 33, 36],
  [2, 5, 8, 11, 14, 17, 20, 23, 26, 29, 32, 35],
  [1, 4, 7, 10, 13, 16, 19, 22, 25, 28, 31, 34],
];

export function RouletteGame({
  user,
  snapshot,
  onNotify,
  onOpenFair,
}: {
  user: PublicUser;
  snapshot: RouletteSnapshot | null;
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
  onOpenFair: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [chip, setChip] = useState(100);
  const [timeLeft, setTimeLeft] = useState(0);
  const animStateRef = useRef({
    wheelAngle: 0,
    ballAngle: -Math.PI / 2,
    ballRadius: 1,
    lastRoundId: -1,
    spinStartWheel: 0,
    spinTargetWheel: 0,
    spinStartBall: -Math.PI / 2,
    spinTargetBall: -Math.PI / 2,
    spinStartTime: 0,
  });
  const snapRef = useRef(snapshot);
  snapRef.current = snapshot;

  useEffect(() => {
    const t = setInterval(() => {
      if (snapRef.current) {
        setTimeLeft(Math.max(0, snapRef.current.phaseEndsAt - Date.now()));
      }
    }, 100);
    return () => clearInterval(t);
  }, []);

  // Configure spin target when entering spinning phase
  useEffect(() => {
    if (!snapshot) return;
    const st = animStateRef.current;
    if (snapshot.phase === 'spinning' && snapshot.resultNumber !== null && st.lastRoundId !== snapshot.roundId) {
      st.lastRoundId = snapshot.roundId;
      const dur = snapshot.phaseDurationMs || 6200;
      const alreadyElapsed = Math.max(0, dur - Math.max(0, snapshot.phaseEndsAt - Date.now()));
      st.spinStartTime = Date.now() - alreadyElapsed;
      const idx = WHEEL_ORDER.indexOf(snapshot.resultNumber);
      const slice = (Math.PI * 2) / 37;
      // Rotate wheel + ball so that pocket center meets ball precisely at angle -PI/2 (top pointer)
      const wheelSpins = 4 * Math.PI * 2;
      st.spinStartWheel = st.wheelAngle % (Math.PI * 2);
      const desiredWheelMod = -Math.PI / 2 - (idx + 0.5) * slice;
      let deltaW = desiredWheelMod - st.spinStartWheel;
      while (deltaW < 0) deltaW += Math.PI * 2;
      st.spinTargetWheel = st.spinStartWheel + wheelSpins + deltaW;

      st.spinStartBall = -Math.PI / 2;
      // Ball travels opposite direction and settles at -PI/2 (top center where target pocket arrives)
      st.spinTargetBall = -Math.PI / 2 - 7 * Math.PI * 2;
    }
  }, [snapshot]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    const draw = () => {
      const size = 250;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== size * dpr) {
        canvas.width = size * dpr;
        canvas.height = size * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      const cx = size / 2;
      const cy = size / 2;
      const R = 114;
      const slice = (Math.PI * 2) / 37;
      const snap = snapRef.current;
      const st = animStateRef.current;

      if (snap?.phase === 'spinning') {
        const dur = snap.phaseDurationMs || 6200;
        const p = Math.min(1, Math.max(0, (Date.now() - st.spinStartTime) / dur));
        const easeW = 1 - Math.pow(1 - p, 3.3);
        const easeB = 1 - Math.pow(1 - p, 4.1);
        st.wheelAngle = st.spinStartWheel + (st.spinTargetWheel - st.spinStartWheel) * easeW;
        st.ballAngle = st.spinStartBall + (st.spinTargetBall - st.spinStartBall) * easeB;
        // Ball drops from outer track into pocket ring near the end
        const dropP = p < 0.62 ? 0 : (p - 0.62) / 0.38;
        const easeDrop = dropP * dropP;
        const bounce = dropP > 0.72 ? Math.sin((dropP - 0.72) * 34) * 3 * (1 - dropP) : 0;
        st.ballRadius = R - 13 - easeDrop * 15 + bounce;
      } else if (snap?.phase === 'result' && snap.resultNumber !== null) {
        const idx = WHEEL_ORDER.indexOf(snap.resultNumber);
        st.wheelAngle = -Math.PI / 2 - (idx + 0.5) * slice;
        st.ballAngle = -Math.PI / 2;
        st.ballRadius = R - 28;
      } else {
        st.wheelAngle += 0.0024;
        st.ballRadius = R - 12;
      }

      ctx.clearRect(0, 0, size, size);

      // Outer walnut/mahogany beveled bowl
      ctx.beginPath();
      ctx.arc(cx, cy + 3, R + 9, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.46)';
      ctx.fill();

      const outerWood = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
      outerWood.addColorStop(0, '#3a2417');
      outerWood.addColorStop(0.5, '#19110d');
      outerWood.addColorStop(1, '#412819');
      ctx.beginPath();
      ctx.arc(cx, cy, R + 7, 0, Math.PI * 2);
      ctx.fillStyle = outerWood;
      ctx.fill();
      ctx.strokeStyle = 'rgba(212,168,83,0.72)';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // Track ring with 8 brass diamond ball deflectors
      ctx.beginPath();
      ctx.arc(cx, cy, R - 2, 0, Math.PI * 2);
      ctx.fillStyle = '#0d1016';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.09)';
      ctx.lineWidth = 1;
      ctx.stroke();

      for (let d = 0; d < 8; d++) {
        const da = (d * Math.PI) / 4 + Math.PI / 8;
        ctx.save();
        ctx.translate(cx + Math.cos(da) * (R - 10), cy + Math.sin(da) * (R - 10));
        ctx.rotate(da);
        ctx.fillStyle = '#D4A853';
        ctx.beginPath();
        ctx.moveTo(0, -3.2);
        ctx.lineTo(2.4, 0);
        ctx.lineTo(0, 3.2);
        ctx.lineTo(-2.4, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Rotating pockets
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(st.wheelAngle);

      for (let i = 0; i < 37; i++) {
        const n = WHEEL_ORDER[i];
        const col = rouletteColor(n);
        const a0 = i * slice;
        const a1 = a0 + slice;

        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, R - 18, a0, a1);
        ctx.closePath();
        ctx.fillStyle = col === 'green' ? '#047857' : col === 'red' ? '#9B1C23' : '#1E2430';
        ctx.fill();
        ctx.strokeStyle = 'rgba(212,168,83,0.55)';
        ctx.lineWidth = 0.85;
        ctx.stroke();

        // Highlight winning pocket during result
        if (snap?.phase === 'result' && snap.resultNumber === n) {
          ctx.beginPath();
          ctx.arc(0, 0, R - 18, a0, a1);
          ctx.arc(0, 0, 52, a1, a0, true);
          ctx.closePath();
          ctx.strokeStyle = '#E9C472';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }

        // Number text
        ctx.save();
        ctx.rotate(a0 + slice / 2);
        ctx.fillStyle = '#F1F5F9';
        ctx.font = '700 8.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.translate(R - 29, 0);
        ctx.rotate(Math.PI / 2);
        ctx.fillText(String(n), 0, 0);
        ctx.restore();
      }

      // Inner turret rim
      ctx.beginPath();
      ctx.arc(0, 0, 52, 0, Math.PI * 2);
      const hubGrad = ctx.createRadialGradient(-10, -10, 4, 0, 0, 52);
      hubGrad.addColorStop(0, '#2a2f3a');
      hubGrad.addColorStop(1, '#12151d');
      ctx.fillStyle = hubGrad;
      ctx.fill();
      ctx.strokeStyle = '#D4A853';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Brass cross spindle
      ctx.strokeStyle = '#D4A853';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-24, 0);
      ctx.lineTo(24, 0);
      ctx.moveTo(0, -24);
      ctx.lineTo(0, 24);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#E9C472';
      ctx.fill();
      ctx.restore();

      // Steel ball
      if (snap?.phase === 'spinning' || snap?.phase === 'result') {
        const bx = cx + Math.cos(st.ballAngle) * st.ballRadius;
        const by = cy + Math.sin(st.ballAngle) * st.ballRadius;
        ctx.beginPath();
        ctx.arc(bx + 1, by + 2, 5.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,0,0,0.45)';
        ctx.fill();

        const bGrad = ctx.createRadialGradient(bx - 1.5, by - 1.5, 0.5, bx, by, 5.2);
        bGrad.addColorStop(0, '#FFFFFF');
        bGrad.addColorStop(0.55, '#CBD5E1');
        bGrad.addColorStop(1, '#64748B');
        ctx.beginPath();
        ctx.arc(bx, by, 5, 0, Math.PI * 2);
        ctx.fillStyle = bGrad;
        ctx.fill();
      }

      // Top brass pointer
      ctx.beginPath();
      ctx.moveTo(cx, cy - R + 1);
      ctx.lineTo(cx - 6, cy - R - 10);
      ctx.lineTo(cx + 6, cy - R - 10);
      ctx.closePath();
      ctx.fillStyle = '#E9C472';
      ctx.fill();

      // Subtle glossy dome highlight over roulette bowl
      const dome = ctx.createRadialGradient(cx - 32, cy - 36, 8, cx, cy, R);
      dome.addColorStop(0, 'rgba(255,255,255,0.09)');
      dome.addColorStop(0.55, 'rgba(255,255,255,0.015)');
      dome.addColorStop(1, 'rgba(0,0,0,0.22)');
      ctx.beginPath();
      ctx.arc(cx, cy, R - 2, 0, Math.PI * 2);
      ctx.fillStyle = dome;
      ctx.fill();

      // Pulsing golden halo on winning result
      if (snap?.phase === 'result') {
        const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.01);
        ctx.beginPath();
        ctx.arc(cx, cy, R + 4 + pulse * 3, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(233,196,114,${0.32 + pulse * 0.45})`;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const placeBet = (type: RouletteBetType, value?: number) => {
    const socket = getSocket();
    if (!socket || snapshot?.phase !== 'betting') {
      onNotify('Приём ставок закрыт', 'error');
      return;
    }
    if (chip > user.balance) {
      onNotify('Недостаточно фишек', 'error');
      return;
    }
    socket.emit('roulette:bet', { type, amount: chip, value }, (r: { ok: boolean; error?: string }) => {
      if (!r.ok) onNotify(r.error || 'Ошибка ставки', 'error');
      else sound.chip();
    });
  };

  // Aggregate chips placed by ALL friends per cell
  const zoneTotals = (type: RouletteBetType, value?: number) => {
    const list = (snapshot?.bets ?? []).filter((b) => b.type === type && b.value === value);
    if (list.length === 0) return null;
    const total = list.reduce((a, b) => a + b.amount, 0);
    const mine = list.some((b) => b.userId === user.id);
    const color = mine ? '#E9C472' : list[list.length - 1].avatarColor;
    return { total, color, count: list.length };
  };

  const renderBadge = (type: RouletteBetType, value?: number) => {
    const z = zoneTotals(type, value);
    if (!z) return null;
    return (
      <span key={`${z.total}-${z.count}`} className="chip-badge" style={{ background: z.color }}>
        {fmtCompact(z.total)}
      </span>
    );
  };

  const phase = snapshot?.phase ?? 'betting';
  const winNum = phase === 'result' ? (snapshot?.resultNumber ?? null) : null;

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <CircleDot size={20} color="#D4A853" />
          <span>Европейская рулетка</span>
          <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
            #{snapshot?.roundId ?? '—'}
          </span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          {shortHash(snapshot?.serverSeedHash ?? '')}
        </button>
      </div>

      {/* History */}
      <div className="history-strip" style={{ marginBottom: 12 }}>
        {(snapshot?.history ?? []).length === 0 ? (
          <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Ждём первый спин колеса</span>
        ) : (
          snapshot!.history.map((h) => (
            <span
              key={h.roundId}
              className="hist-pill"
              style={{
                background:
                  h.color === 'green' ? '#047857' : h.color === 'red' ? '#991B1B' : '#1E2430',
                color: '#F8FAFC',
                borderColor: 'rgba(255,255,255,0.16)',
              }}
            >
              {h.number}
            </span>
          ))
        )}
      </div>

      <div className="game-stage felt-surface" style={{ padding: 18 }}>
        <div style={{ position: 'relative', zIndex: 2 }}>
          {/* Wheel + Status Row */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 28,
              flexWrap: 'wrap',
              marginBottom: 18,
            }}
          >
            <canvas ref={canvasRef} style={{ width: 250, height: 250 }} />

            <div style={{ minWidth: 210, textAlign: 'center' }}>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: '0.14em',
                  textTransform: 'uppercase',
                  color: 'rgba(238,242,247,0.68)',
                }}
              >
                {phase === 'betting' ? 'Приём ставок' : phase === 'spinning' ? 'Шарик в игре' : 'Выпавший сектор'}
              </div>

              {phase === 'result' && winNum !== null ? (
                <div
                  className="mono"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 82,
                    height: 82,
                    borderRadius: '50%',
                    marginTop: 10,
                    fontSize: 34,
                    fontWeight: 800,
                    background:
                      rouletteColor(winNum) === 'green'
                        ? '#047857'
                        : rouletteColor(winNum) === 'red'
                          ? '#A82026'
                          : '#1E2430',
                    border: '3px solid #E9C472',
                    boxShadow: '0 10px 28px rgba(0,0,0,0.45)',
                  }}
                >
                  {winNum}
                </div>
              ) : (
                <div className="mono" style={{ fontSize: 44, fontWeight: 800, marginTop: 4 }}>
                  {phase === 'betting' ? `${(timeLeft / 1000).toFixed(1)}s` : '•••'}
                </div>
              )}

              {/* Chip Selector */}
              <div style={{ marginTop: 14 }}>
                <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.6)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                  Номинал фишки
                </div>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 6, flexWrap: 'wrap' }}>
                  {CHIP_VALUES.map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => {
                        sound.chip();
                        setChip(v);
                      }}
                      style={{
                        width: 42,
                        height: 42,
                        borderRadius: '50%',
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11,
                        fontWeight: 800,
                        cursor: 'pointer',
                        border: chip === v ? '2.5px solid #E9C472' : '2px dashed rgba(255,255,255,0.35)',
                        background:
                          v >= 5000
                            ? '#7C2D12'
                            : v >= 1000
                              ? '#1E293B'
                              : v >= 500
                                ? '#881337'
                                : v >= 100
                                  ? '#065F46'
                                  : '#334155',
                        color: '#F8FAFC',
                        transform: chip === v ? 'scale(1.1)' : 'scale(1)',
                        boxShadow: chip === v ? '0 0 14px rgba(233,196,114,0.45)' : '0 4px 10px rgba(0,0,0,0.4)',
                        transition: 'transform 0.12s',
                      }}
                    >
                      {v >= 1000 ? `${v / 1000}K` : v}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Interactive Betting Board */}
          <div style={{ overflowX: 'auto', paddingBottom: 4 }}>
            <div style={{ minWidth: 520 }}>
              <div className="rlt-grid">
                <button
                  type="button"
                  className={`rlt-cell green ${winNum === 0 ? 'winner' : ''}`}
                  style={{ gridRow: '1 / span 3' }}
                  disabled={phase !== 'betting'}
                  onClick={() => placeBet('straight', 0)}
                >
                  0
                  {renderBadge('straight', 0)}
                </button>

                {ROWS.map((row, ri) =>
                  row.map((num) => (
                    <button
                      key={num}
                      type="button"
                      className={`rlt-cell ${rouletteColor(num)} ${winNum === num ? 'winner' : ''}`}
                      disabled={phase !== 'betting'}
                      onClick={() => placeBet('straight', num)}
                    >
                      {num}
                      {renderBadge('straight', num)}
                    </button>
                  ))
                )}

                {(['col3', 'col2', 'col1'] as const).map((col, idx) => (
                  <button
                    key={col}
                    type="button"
                    className="rlt-cell outside"
                    style={{ gridColumn: 14, gridRow: idx + 1 }}
                    disabled={phase !== 'betting'}
                    onClick={() => placeBet(col)}
                  >
                    2:1
                    {renderBadge(col)}
                  </button>
                ))}
              </div>

              {/* Dozens */}
              <div style={{ display: 'grid', gridTemplateColumns: '44px 1fr 1fr 1fr 36px', gap: 3, marginTop: 3 }}>
                <div />
                {(
                  [
                    ['dozen1', '1–12'],
                    ['dozen2', '13–24'],
                    ['dozen3', '25–36'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    className="rlt-cell outside"
                    style={{ height: 34 }}
                    disabled={phase !== 'betting'}
                    onClick={() => placeBet(k)}
                  >
                    {lbl}
                    {renderBadge(k)}
                  </button>
                ))}
                <div />
              </div>

              {/* Even money outside bets */}
              <div style={{ display: 'grid', gridTemplateColumns: '44px repeat(6, 1fr) 36px', gap: 3, marginTop: 3 }}>
                <div />
                {(
                  [
                    ['low', '1–18', 'outside'],
                    ['even', 'ЧЁТ', 'outside'],
                    ['red', 'КРАСН', 'red'],
                    ['black', 'ЧЁРН', 'black'],
                    ['odd', 'НЕЧЁТ', 'outside'],
                    ['high', '19–36', 'outside'],
                  ] as const
                ).map(([k, lbl, cls]) => (
                  <button
                    key={k}
                    type="button"
                    className={`rlt-cell ${cls}`}
                    style={{ height: 36, fontFamily: 'var(--font-sans)', fontSize: 11 }}
                    disabled={phase !== 'betting'}
                    onClick={() => placeBet(k)}
                  >
                    {lbl}
                    {renderBadge(k)}
                  </button>
                ))}
                <div />
              </div>
            </div>
          </div>

          {/* Live Bets List */}
          {(snapshot?.bets ?? []).length > 0 && (
            <div style={{ marginTop: 14, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {snapshot!.bets.slice(-12).map((b) => (
                <div
                  key={b.id}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                    padding: '4px 9px',
                    borderRadius: 999,
                    background: 'rgba(11,14,19,0.72)',
                    border: '1px solid rgba(255,255,255,0.12)',
                    fontSize: 11,
                  }}
                >
                  <span className="avatar-dot" style={{ width: 16, height: 16, fontSize: 8, border: 'none', background: b.avatarColor }}>
                    {initials(b.displayName)}
                  </span>
                  <span style={{ fontWeight: 600 }}>{b.displayName}</span>
                  <span className="mono" style={{ color: 'var(--gold-bright)' }}>
                    {fmtCompact(b.amount)}
                  </span>
                  <span style={{ color: 'var(--ink-muted)' }}>
                    {b.type === 'straight' ? `#${b.value}` : BET_TYPE_LABELS[b.type]}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
