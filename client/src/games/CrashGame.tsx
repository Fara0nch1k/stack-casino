import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck, TrendingUp } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { fmtChips, initials, shortHash } from '../lib/format';
import { sound } from '../lib/audio';
import { getSocket } from '../lib/socket';
import { getSyncedCrashClock } from '../lib/localEngines';
import { isSupabaseMode } from '../lib/supabaseBackend';
import type { CrashSnapshot, PublicUser } from '../types';

const GROWTH_RATE = 0.000072;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  size: number;
  col: string;
}

interface Star {
  x: number;
  y: number;
  r: number;
  s: number;
}

export function CrashGame({
  user,
  snapshot,
  liveTick,
  onNotify,
  onOpenFair,
}: {
  user: PublicUser;
  snapshot: CrashSnapshot | null;
  liveTick: { roundId: number; multiplier: number; elapsedMs: number; localTs: number } | null;
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
  onOpenFair: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [betAmount, setBetAmount] = useState(100);
  const [autoCash, setAutoCash] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [displayMult, setDisplayMult] = useState(1.0);
  const [waitLeftMs, setWaitLeftMs] = useState(0);

  const snapRef = useRef<CrashSnapshot | null>(snapshot);
  const tickRef = useRef(liveTick);
  const autoRef = useRef(autoCash);
  const particlesRef = useRef<Particle[]>([]);
  const starsRef = useRef<Star[]>(
    Array.from({ length: 34 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 0.7 + Math.random() * 1.4,
      s: 0.4 + Math.random() * 1.1,
    }))
  );
  const lastPhaseRef = useRef<string>('');
  const tipRef = useRef({ x: 60, y: 200 });
  const shakeRef = useRef(0);
  const shockRef = useRef<{ x: number; y: number; r: number; life: number } | null>(null);

  snapRef.current = snapshot;
  tickRef.current = liveTick;
  autoRef.current = autoCash;

  const myBet = snapshot?.bets.find((b) => b.userId === user.id) ?? null;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let lastUiUpdate = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const W = rect.width;
      const H = rect.height;
      const padL = 56;
      const padR = 30;
      const padT = 28;
      const padB = 34;
      const plotW = Math.max(10, W - padL - padR);
      const plotH = Math.max(10, H - padT - padB);

      ctx.clearRect(0, 0, W, H);
      ctx.save();
      if (shakeRef.current > 0.2) {
        const sx = (Math.random() - 0.5) * shakeRef.current * 14;
        const sy = (Math.random() - 0.5) * shakeRef.current * 14;
        ctx.translate(sx, sy);
        shakeRef.current *= 0.86;
      } else {
        shakeRef.current = 0;
      }

      const snap = snapRef.current;
      const phase = snap?.phase ?? 'waiting';

      if (phase !== lastPhaseRef.current) {
        if (phase === 'crashed') {
          sound.bust();
          shakeRef.current = 1;
          const { x, y } = tipRef.current;
          shockRef.current = { x, y, r: 8, life: 1 };
          for (let i = 0; i < 42; i++) {
            const ang = (Math.PI * 2 * i) / 36 + Math.random() * 0.25;
            const spd = 1.4 + Math.random() * 5.6;
            particlesRef.current.push({
              x,
              y,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              life: 1,
              size: 2 + Math.random() * 3.2,
              col: i % 3 === 0 ? '#E9C472' : i % 2 === 0 ? '#FB7185' : '#FFF1F2',
            });
          }
        }
        lastPhaseRef.current = phase;
      }

      let elapsedMs = 0;
      let mult = 1.0;

      if (snap) {
        if (phase === 'waiting') {
          mult = 1.0;
        } else if (phase === 'flying') {
          if (isSupabaseMode) {
            const clk = getSyncedCrashClock();
            elapsedMs = clk.phase === 'flying' ? clk.elapsedMs : snap.elapsedMs;
            mult = clk.phase === 'flying' ? Math.max(1.0, Math.exp(GROWTH_RATE * Math.max(0, elapsedMs))) : snap.multiplier;
          } else {
            const tick = tickRef.current;
            if (tick && tick.roundId === snap.roundId) {
              elapsedMs = tick.elapsedMs + (Date.now() - tick.localTs);
            } else {
              elapsedMs = snap.elapsedMs;
            }
            mult = Math.max(1.0, Math.exp(GROWTH_RATE * Math.max(0, elapsedMs)));
          }
        } else {
          mult = snap.crashPoint ?? snap.multiplier;
          elapsedMs = Math.log(Math.max(1, mult)) / GROWTH_RATE;
        }
      }

      const nowPerf = performance.now();
      if (nowPerf - lastUiUpdate > 50 || phase !== 'flying') {
        lastUiUpdate = nowPerf;
        if (snap && phase === 'waiting') setWaitLeftMs(Math.max(0, snap.startsAt - Date.now()));
        setDisplayMult(mult);
      }

      // Subtle parallax depth stars moving down-left faster as multiplier rises
      const starSpeed = phase === 'flying' ? Math.min(0.008, 0.0007 * (1 + mult * 0.25)) : 0.00018;
      for (const st of starsRef.current) {
        st.x -= starSpeed * st.s;
        st.y += starSpeed * st.s * 0.55;
        if (st.x < 0) st.x = 1;
        if (st.y > 1) st.y = 0;
        ctx.fillStyle = phase === 'crashed' ? 'rgba(251,113,133,0.18)' : 'rgba(226,232,240,0.22)';
        ctx.beginPath();
        ctx.arc(st.x * W, st.y * H, st.r, 0, Math.PI * 2);
        ctx.fill();
      }

      const maxT = Math.max(7000, elapsedMs * 1.14);
      const maxM = Math.max(2.0, mult * 1.2);

      const mapX = (t: number) => padL + (t / maxT) * plotW;
      const mapY = (m: number) => padT + plotH - ((m - 1) / (maxM - 1)) * plotH;

      // Axes & crisp dashed grid
      ctx.lineWidth = 1;
      ctx.font = '600 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';

      const ySteps = 4;
      for (let i = 0; i <= ySteps; i++) {
        const val = 1 + ((maxM - 1) * i) / ySteps;
        const y = mapY(val);
        ctx.strokeStyle = i === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.05)';
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(W - padR, y);
        ctx.stroke();

        ctx.fillStyle = '#687386';
        ctx.fillText(`${val.toFixed(val >= 10 ? 0 : 1)}×`, padL - 10, y);
      }

      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let i = 0; i <= 4; i++) {
        const t = (maxT * i) / 4;
        const x = mapX(t);
        ctx.strokeStyle = 'rgba(255,255,255,0.035)';
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, padT + plotH);
        ctx.stroke();
        ctx.fillStyle = '#535e70';
        ctx.fillText(`${Math.round(t / 1000)}s`, x, padT + plotH + 9);
      }

      // Auto-cashout target dashed line
      const parsedAuto = Number.parseFloat(autoRef.current.replace(',', '.'));
      if (Number.isFinite(parsedAuto) && parsedAuto >= 1.05 && parsedAuto <= maxM) {
        const ay = mapY(parsedAuto);
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = 'rgba(212,168,83,0.52)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(padL, ay);
        ctx.lineTo(W - padR, ay);
        ctx.stroke();
        ctx.fillStyle = '#E9C472';
        ctx.font = '700 9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`AUTO ${parsedAuto.toFixed(2)}×`, W - padR - 4, ay - 9);
        ctx.restore();
      }

      // Curve
      if (phase === 'flying' || phase === 'crashed') {
        const isCrash = phase === 'crashed';
        const tipX = mapX(elapsedMs);
        const tipY = mapY(mult);
        tipRef.current = { x: tipX, y: tipY };

        // Ambient glow halo trailing the tip
        const halo = ctx.createRadialGradient(tipX, tipY, 4, tipX, tipY, 130);
        if (isCrash) {
          halo.addColorStop(0, 'rgba(225,29,72,0.28)');
          halo.addColorStop(1, 'rgba(225,29,72,0)');
        } else {
          halo.addColorStop(0, 'rgba(16,185,129,0.26)');
          halo.addColorStop(1, 'rgba(16,185,129,0)');
        }
        ctx.fillStyle = halo;
        ctx.fillRect(0, 0, W, H);

        // Area fill
        const samples = 80;
        const grad = ctx.createLinearGradient(0, tipY, 0, padT + plotH);
        if (isCrash) {
          grad.addColorStop(0, 'rgba(225,29,72,0.34)');
          grad.addColorStop(1, 'rgba(225,29,72,0)');
        } else if (mult >= 5) {
          grad.addColorStop(0, 'rgba(212,168,83,0.32)');
          grad.addColorStop(0.6, 'rgba(16,185,129,0.14)');
          grad.addColorStop(1, 'rgba(16,185,129,0)');
        } else {
          grad.addColorStop(0, 'rgba(16,185,129,0.30)');
          grad.addColorStop(1, 'rgba(16,185,129,0)');
        }

        ctx.beginPath();
        for (let i = 0; i <= samples; i++) {
          const t = (elapsedMs * i) / samples;
          const m = Math.exp(GROWTH_RATE * t);
          if (i === 0) ctx.moveTo(mapX(t), mapY(m));
          else ctx.lineTo(mapX(t), mapY(m));
        }
        ctx.lineTo(tipX, padT + plotH);
        ctx.lineTo(padL, padT + plotH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Outer soft bloom stroke
        const lineColor = isCrash ? '#FB7185' : mult >= 5 ? '#E9C472' : '#34D399';
        ctx.beginPath();
        for (let i = 0; i <= samples; i++) {
          const t = (elapsedMs * i) / samples;
          const m = Math.exp(GROWTH_RATE * t);
          if (i === 0) ctx.moveTo(mapX(t), mapY(m));
          else ctx.lineTo(mapX(t), mapY(m));
        }
        ctx.strokeStyle = isCrash ? 'rgba(251,113,133,0.28)' : mult >= 5 ? 'rgba(233,196,114,0.32)' : 'rgba(52,211,153,0.28)';
        ctx.lineWidth = 8.5;
        ctx.lineCap = 'round';
        ctx.stroke();

        // Crisp core line
        ctx.strokeStyle = lineColor;
        ctx.lineWidth = 3;
        ctx.stroke();

        // Friend cashout badges along curve
        if (snap) {
          for (const b of snap.bets) {
            if (b.cashedOutAt !== null && b.cashedOutAt <= mult) {
              const ct = Math.log(Math.max(1, b.cashedOutAt)) / GROWTH_RATE;
              const cx = mapX(ct);
              const cy = mapY(b.cashedOutAt);
              ctx.beginPath();
              ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
              ctx.fillStyle = b.avatarColor;
              ctx.fill();
              ctx.strokeStyle = '#0B0E13';
              ctx.lineWidth = 1.6;
              ctx.stroke();

              const tag = `${initials(b.displayName)} ${b.cashedOutAt.toFixed(2)}×`;
              ctx.font = '700 9px "JetBrains Mono", monospace';
              const tw = ctx.measureText(tag).width + 10;
              ctx.fillStyle = 'rgba(11,14,19,0.88)';
              ctx.strokeStyle = b.avatarColor;
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.roundRect(cx - tw / 2, cy - 22, tw, 15, 7);
              ctx.fill();
              ctx.stroke();
              ctx.fillStyle = '#EEF2F7';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(tag, cx, cy - 14.5);
            }
          }
        }

        // Angled precision geometric dart beacon
        if (!isCrash) {
          const prevT = Math.max(0, elapsedMs - 140);
          const dx = tipX - mapX(prevT);
          const dy = tipY - mapY(Math.exp(GROWTH_RATE * prevT));
          const angle = Math.atan2(dy, dx);

          ctx.save();
          ctx.translate(tipX, tipY);
          ctx.rotate(angle);

          // Exhaust flare
          const ex = ctx.createLinearGradient(-22, 0, -4, 0);
          ex.addColorStop(0, 'rgba(52,211,153,0)');
          ex.addColorStop(1, mult >= 5 ? 'rgba(248,230,181,0.85)' : 'rgba(167,243,208,0.85)');
          ctx.fillStyle = ex;
          ctx.beginPath();
          ctx.moveTo(-22, 0);
          ctx.lineTo(-4, -5);
          ctx.lineTo(-4, 5);
          ctx.closePath();
          ctx.fill();

          // Sleek dart hull
          ctx.beginPath();
          ctx.moveTo(11, 0);
          ctx.lineTo(-7, -7);
          ctx.lineTo(-3, 0);
          ctx.lineTo(-7, 7);
          ctx.closePath();
          ctx.fillStyle = '#F8FAFC';
          ctx.fill();
          ctx.strokeStyle = lineColor;
          ctx.lineWidth = 1.6;
          ctx.stroke();
          ctx.restore();
        }
      }

      // Speed streak lines when multiplier accelerates >= 2x
      if (phase === 'flying' && mult >= 2) {
        const intensity = Math.min(1, (mult - 2) / 2.5);
        ctx.strokeStyle = `rgba(52,211,153,${0.05 + intensity * 0.08})`;
        ctx.lineWidth = 1;
        for (let i = 0; i < 6; i++) {
          const sy = ((i * 67 + nowPerf * 0.06) % H);
          const sx = W - ((nowPerf * (0.28 + intensity * 0.32) + i * 190) % (W + 140));
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(sx + 58 + intensity * 44, sy + 18);
          ctx.stroke();
        }
      }

      // Shockwave explosion ring on crash
      if (shockRef.current && shockRef.current.life > 0) {
        const sh = shockRef.current;
        sh.r += 8.5;
        sh.life -= 0.032;
        ctx.beginPath();
        ctx.arc(sh.x, sh.y, sh.r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(251,113,133,${sh.life * 0.75})`;
        ctx.lineWidth = 3 * sh.life;
        ctx.stroke();
        ctx.fillStyle = `rgba(225,29,72,${sh.life * 0.14})`;
        ctx.fillRect(0, 0, W, H);
      }

      // Particles on crash
      const ps = particlesRef.current;
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i];
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.09;
        p.life -= 0.022;
        if (p.life <= 0) {
          ps.splice(i, 1);
          continue;
        }
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.col;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const placeBet = () => {
    const socket = getSocket();
    if (!socket || submitting) return;
    const autoVal = autoCash.trim() ? Number.parseFloat(autoCash.replace(',', '.')) : null;
    setSubmitting(true);
    socket.emit(
      'crash:bet',
      { amount: betAmount, autoCashout: autoVal && autoVal >= 1.05 ? autoVal : null },
      (res: { ok: boolean; error?: string }) => {
        setSubmitting(false);
        if (!res.ok) onNotify(res.error || 'Не удалось сделать ставку', 'error');
        else sound.chip();
      }
    );
  };

  const cashOut = () => {
    const socket = getSocket();
    if (!socket || submitting) return;
    setSubmitting(true);
    socket.emit('crash:cashout', (res: { ok: boolean; error?: string; payout?: number; multiplier?: number }) => {
      setSubmitting(false);
      if (!res.ok) onNotify(res.error || 'Не удалось забрать', 'error');
      else {
        sound.cashout();
        onNotify(`Забрали ${fmtChips(res.payout ?? 0)} ◈ на ${(res.multiplier ?? 1).toFixed(2)}×`, 'win');
      }
    });
  };

  const phase = snapshot?.phase ?? 'waiting';
  const canBet = phase === 'waiting' && !myBet;
  const canCash = phase === 'flying' && myBet && myBet.cashedOutAt === null;
  const potential = myBet ? Math.round(myBet.amount * displayMult) : 0;

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <TrendingUp size={20} color="#34D399" />
          <span>Crash</span>
          <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
            #{snapshot?.roundId ?? '—'}
          </span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          {shortHash(snapshot?.serverSeedHash ?? '')}
        </button>
      </div>

      <div className="history-strip" style={{ marginBottom: 12 }}>
        {(snapshot?.history ?? []).length === 0 ? (
          <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>История раундов появится после первого полёта</span>
        ) : (
          snapshot!.history.map((h) => (
            <span
              key={h.roundId}
              className={`hist-pill ${h.crashPoint >= 10 ? 'high' : h.crashPoint >= 2 ? 'mid' : 'low'}`}
            >
              {h.crashPoint.toFixed(2)}×
            </span>
          ))
        )}
      </div>

      <div className="game-layout">
        <div className="panel panel-controls" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <BetControls amount={betAmount} onChange={setBetAmount} balance={user.balance} disabled={!canBet} />

          <div>
            <div className="field-label">
              <span>Авто-вывод (×)</span>
              <span style={{ fontSize: 10 }}>линия на графике</span>
            </div>
            <div className="bet-input-wrap">
              <input
                className="bet-input"
                type="text"
                inputMode="decimal"
                placeholder="Например: 2.00"
                disabled={!canBet}
                value={autoCash}
                onChange={(e) => setAutoCash(e.target.value)}
              />
              <span className="mono" style={{ paddingRight: 10, color: 'var(--ink-muted)', fontWeight: 700 }}>
                ×
              </span>
            </div>
          </div>

          {canCash ? (
            <button type="button" className="btn-gold" disabled={submitting} onClick={cashOut}>
              Забрать {fmtChips(potential)} ◈ ({displayMult.toFixed(2)}×)
            </button>
          ) : myBet && myBet.cashedOutAt !== null ? (
            <button type="button" className="btn-secondary" disabled style={{ width: '100%', padding: 13 }}>
              Выведено: {fmtChips(myBet.payout)} ◈ ({myBet.cashedOutAt.toFixed(2)}×)
            </button>
          ) : myBet ? (
            <button type="button" className="btn-secondary" disabled style={{ width: '100%', padding: 13 }}>
              Ставка принята: {fmtChips(myBet.amount)} ◈
            </button>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={!canBet || submitting || betAmount < 10 || betAmount > user.balance}
              onClick={placeBet}
            >
              {phase === 'waiting' ? `Поставить ${fmtChips(betAmount)} ◈` : 'Ожидайте следующий раунд'}
            </button>
          )}

          <div>
            <div className="field-label" style={{ marginBottom: 8 }}>
              <span>Игроки в раунде</span>
              <span className="mono">{snapshot?.bets.length ?? 0}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 240, overflowY: 'auto' }}>
              {(snapshot?.bets ?? []).length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', padding: '8px 0' }}>
                  Пока никто не поставил
                </div>
              ) : (
                snapshot!.bets.map((b) => (
                  <div
                    key={b.userId}
                    className="feed-row"
                    style={{
                      padding: '6px 9px',
                      borderColor:
                        b.cashedOutAt !== null
                          ? 'rgba(16,185,129,0.35)'
                          : phase === 'crashed'
                            ? 'rgba(225,29,72,0.28)'
                            : undefined,
                    }}
                  >
                    <div className="feed-left">
                      <span
                        className="avatar-dot"
                        style={{ width: 22, height: 22, fontSize: 9, border: 'none', background: b.avatarColor }}
                      >
                        {initials(b.displayName)}
                      </span>
                      <span style={{ fontWeight: 600, fontSize: 12 }}>{b.displayName}</span>
                    </div>
                    <div className="feed-right" style={{ fontSize: 11.5 }}>
                      {b.cashedOutAt !== null ? (
                        <span style={{ color: 'var(--accent-bright)', fontWeight: 700 }}>
                          {b.cashedOutAt.toFixed(2)}× · +{fmtChips(b.payout)}
                        </span>
                      ) : phase === 'crashed' ? (
                        <span style={{ color: 'var(--danger-bright)' }}>-{fmtChips(b.amount)}</span>
                      ) : (
                        <span style={{ color: 'var(--ink-secondary)' }}>{fmtChips(b.amount)} ◈</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        <div
          className="game-stage"
          style={{
            minHeight: 400,
            background:
              phase === 'crashed'
                ? 'radial-gradient(ellipse 75% 65% at 50% 45%, rgba(225,29,72,0.16), #0d1018 72%)'
                : displayMult >= 5
                  ? 'radial-gradient(ellipse 75% 65% at 50% 45%, rgba(212,168,83,0.13), #0d1018 72%)'
                  : 'radial-gradient(ellipse 75% 65% at 50% 45%, rgba(16,185,129,0.10), #0d1018 72%)',
          }}
        >
          <canvas ref={canvasRef} style={{ width: '100%', height: 400, display: 'block' }} />

          <div
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              paddingBottom: 24,
            }}
          >
            {phase === 'waiting' ? (
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: 11, letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--ink-muted)', fontWeight: 700 }}>
                  Следующий запуск
                </div>
                <div className="mono" style={{ fontSize: 50, fontWeight: 800, color: 'var(--ink)', lineHeight: 1.1 }}>
                  {(waitLeftMs / 1000).toFixed(1)}s
                </div>
                <div
                  style={{
                    width: 190,
                    height: 4,
                    borderRadius: 999,
                    background: 'rgba(255,255,255,0.08)',
                    margin: '12px auto 0',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${Math.min(100, (waitLeftMs / 6500) * 100)}%`,
                      height: '100%',
                      background: 'linear-gradient(90deg, #10B981, #E9C472)',
                    }}
                  />
                </div>
              </div>
            ) : (
              <div style={{ textAlign: 'center' }}>
                <div
                  className="mono"
                  style={{
                    fontSize: 'clamp(46px, 7.5vw, 72px)',
                    fontWeight: 800,
                    letterSpacing: '-0.03em',
                    color: phase === 'crashed' ? 'var(--danger-bright)' : displayMult >= 5 ? 'var(--gold-bright)' : 'var(--ink)',
                    textShadow: '0 10px 32px rgba(0,0,0,0.72)',
                  }}
                >
                  {displayMult.toFixed(2)}×
                </div>
                {phase === 'crashed' && (
                  <div
                    style={{
                      fontSize: 12,
                      fontWeight: 800,
                      letterSpacing: '0.2em',
                      color: 'var(--danger-bright)',
                      textTransform: 'uppercase',
                      marginTop: 2,
                    }}
                  >
                    РАУНД ЗАВЕРШЁН
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
