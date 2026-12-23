import React, { useEffect, useRef, useState } from 'react';
import { Disc3, ShieldCheck } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { api } from '../lib/api';
import { getCachedUser, isSupabaseMode } from '../lib/supabaseBackend';
import { fmtChips, shortHash } from '../lib/format';
import { sound } from '../lib/audio';
import type { PublicUser, WheelRisk, WheelSegments, WheelSpinResult } from '../types';

function previewMultipliers(segments: WheelSegments, risk: WheelRisk): number[] {
  if (risk === 'high') {
    const arr = new Array<number>(segments).fill(0);
    arr[0] = segments === 10 ? 9.7 : segments === 20 ? 19.4 : segments === 30 ? 29.1 : 48.5;
    return arr;
  }
  if (risk === 'low') {
    const pat = [1.5, 1.2, 1.2, 0, 1.2, 1.2, 1.5, 1.2, 0, 1.2];
    return Array.from({ length: segments }, (_, i) => pat[i % pat.length]);
  }
  const pat =
    segments === 10
      ? [3.0, 0, 1.5, 0, 2.0, 0, 1.5, 0, 1.7, 0]
      : [4.0, 0, 1.5, 0, 2.0, 0, 1.5, 0, 3.0, 0];
  return Array.from({ length: segments }, (_, i) => pat[i % pat.length]);
}

function segColor(mult: number): string {
  if (mult >= 9) return '#E11D48';
  if (mult >= 3) return '#D4A853';
  if (mult >= 1.5) return '#10B981';
  if (mult >= 1.0) return '#0F766E';
  return '#222A38';
}

export function WheelGame({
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
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [bet, setBet] = useState(100);
  const [risk, setRisk] = useState<WheelRisk>('medium');
  const [segments, setSegments] = useState<WheelSegments>(20);
  const [spinning, setSpinning] = useState(false);
  const [lastResult, setLastResult] = useState<WheelSpinResult | null>(null);
  const [history, setHistory] = useState<WheelSpinResult[]>([]);
  const endTimerRef = useRef<number | null>(null);
  const onUserUpdateRef = useRef(onUserUpdate);
  onUserUpdateRef.current = onUserUpdate;

  useEffect(() => {
    return () => {
      if (endTimerRef.current !== null) window.clearTimeout(endTimerRef.current);
      if (isSupabaseMode) {
        const fresh = getCachedUser();
        if (fresh) onUserUpdateRef.current(fresh);
      }
    };
  }, []);

  const stateRef = useRef({
    angle: 0,
    startAngle: 0,
    targetAngle: 0,
    startTime: 0,
    duration: 2350,
    active: false,
    lastPegIdx: -1,
    flapperKick: 0,
    mults: previewMultipliers(20, 'medium'),
    resultLabel: '',
    winIndex: -1,
    winGlow: 0,
  });
  const sparksRef = useRef<Array<{ x: number; y: number; vx: number; vy: number; life: number; col: string }>>([]);

  useEffect(() => {
    if (!spinning) {
      stateRef.current.mults = previewMultipliers(segments, risk);
    }
  }, [segments, risk, spinning]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    const draw = () => {
      const size = 356;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      if (canvas.width !== size * dpr) {
        canvas.width = size * dpr;
        canvas.height = size * dpr;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
      const cx = size / 2;
      const cy = size / 2 + 6;
      const R = 148;
      const st = stateRef.current;
      const count = st.mults.length;
      const slice = (Math.PI * 2) / count;

      if (st.active) {
        const p = Math.min(1, (performance.now() - st.startTime) / st.duration);
        const ease = 1 - Math.pow(1 - p, 3.8);
        st.angle = st.startAngle + (st.targetAngle - st.startAngle) * ease;

        // Detect peg passing top pointer for tactile click + flapper physics
        const pegIdx = Math.floor(((-st.angle - Math.PI / 2) / slice) % count);
        if (pegIdx !== st.lastPegIdx) {
          st.lastPegIdx = pegIdx;
          st.flapperKick = 1;
          sound.tick();
        }

        if (p >= 1) {
          st.active = false;
        }
      }
      st.flapperKick *= 0.78;

      ctx.clearRect(0, 0, size, size);

      // Ambient shadow under wheel
      ctx.beginPath();
      ctx.arc(cx, cy + 5, R + 12, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,0,0,0.48)';
      ctx.fill();

      // Brushed brass outer bezel
      const rimGrad = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
      rimGrad.addColorStop(0, '#4a3d24');
      rimGrad.addColorStop(0.28, '#e6c57a');
      rimGrad.addColorStop(0.55, '#8f6928');
      rimGrad.addColorStop(0.82, '#e2be71');
      rimGrad.addColorStop(1, '#3c2e19');
      ctx.beginPath();
      ctx.arc(cx, cy, R + 10, 0, Math.PI * 2);
      ctx.fillStyle = rimGrad;
      ctx.fill();

      // Inner dark ring
      ctx.beginPath();
      ctx.arc(cx, cy, R + 2, 0, Math.PI * 2);
      ctx.fillStyle = '#0d1016';
      ctx.fill();

      // Rotating segments
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(st.angle);

      for (let i = 0; i < count; i++) {
        const m = st.mults[i];
        const a0 = i * slice;
        const a1 = a0 + slice;

        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.arc(0, 0, R - 2, a0, a1);
        ctx.closePath();
        ctx.fillStyle = segColor(m);
        ctx.fill();
        if (!st.active && st.winIndex === i && st.winGlow > 0.05) {
          ctx.fillStyle = `rgba(255,245,200,${st.winGlow * 0.28})`;
          ctx.fill();
        }
        ctx.strokeStyle = !st.active && st.winIndex === i && st.winGlow > 0.05 ? '#FDE68A' : 'rgba(255,255,255,0.14)';
        ctx.lineWidth = !st.active && st.winIndex === i && st.winGlow > 0.05 ? 2.2 : count >= 30 ? 0.8 : 1.4;
        ctx.stroke();

        // Outer metallic peg dot on each divider
        ctx.beginPath();
        ctx.arc(Math.cos(a0) * (R - 5), Math.sin(a0) * (R - 5), count >= 30 ? 2 : 3.2, 0, Math.PI * 2);
        ctx.fillStyle = '#F8E6B5';
        ctx.fill();

        // Segment label (show when readable)
        if (count <= 20 || (count === 30 && m > 0) || (count === 50 && m >= 10)) {
          ctx.save();
          ctx.rotate(a0 + slice / 2);
          ctx.fillStyle = m === 0 ? 'rgba(255,255,255,0.45)' : '#FFFFFF';
          ctx.font = `800 ${count <= 10 ? 12 : count <= 20 ? 10 : 9}px "JetBrains Mono", monospace`;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(m === 0 ? '0×' : `${m}×`, R - 18, 0);
          ctx.restore();
        }
      }

      // Subtle glossy top-left specular sweep over wheel face
      const shine = ctx.createRadialGradient(-R * 0.35, -R * 0.35, 10, 0, 0, R);
      shine.addColorStop(0, 'rgba(255,255,255,0.14)');
      shine.addColorStop(0.5, 'rgba(255,255,255,0.02)');
      shine.addColorStop(1, 'rgba(0,0,0,0.28)');
      ctx.beginPath();
      ctx.arc(0, 0, R - 2, 0, Math.PI * 2);
      ctx.fillStyle = shine;
      ctx.fill();

      ctx.restore();

      // Center titanium & brass hub
      ctx.beginPath();
      ctx.arc(cx, cy, 52, 0, Math.PI * 2);
      const hubGrad = ctx.createRadialGradient(cx - 12, cy - 14, 6, cx, cy, 52);
      hubGrad.addColorStop(0, '#2a3242');
      hubGrad.addColorStop(1, '#0e1219');
      ctx.fillStyle = hubGrad;
      ctx.fill();
      ctx.strokeStyle = '#D4A853';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = st.resultLabel
        ? st.resultLabel === '0.00×'
          ? '#FB7185'
          : '#E9C472'
        : '#EEF2F7';
      ctx.font = '800 20px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(st.resultLabel || 'SPIN', cx, cy + 1);

      // Animated top steel/brass flapper needle
      ctx.save();
      ctx.translate(cx, cy - R - 10);
      ctx.rotate(st.flapperKick * 0.32);
      ctx.beginPath();
      ctx.moveTo(0, 26);
      ctx.lineTo(-10, -2);
      ctx.lineTo(10, -2);
      ctx.closePath();
      ctx.fillStyle = '#E9C472';
      ctx.fill();
      ctx.strokeStyle = '#3c2e19';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
      ctx.fillStyle = '#F8FAFC';
      ctx.fill();
      ctx.restore();

      st.winGlow *= 0.985;
      for (let i = sparksRef.current.length - 1; i >= 0; i--) {
        const sp = sparksRef.current[i];
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.vy += 0.1;
        sp.life -= 0.025;
        if (sp.life <= 0) { sparksRef.current.splice(i, 1); continue; }
        ctx.globalAlpha = sp.life;
        ctx.fillStyle = sp.col;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 2.6 * sp.life, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);

  const spin = async () => {
    if (spinning || bet < 10 || bet > user.balance) return;
    setSpinning(true);
    stateRef.current.resultLabel = '';
    stateRef.current.winIndex = -1;
    stateRef.current.winGlow = 0;
    sound.chip();
    if (isSupabaseMode) {
      onUserUpdate({ ...user, balance: Math.max(0, user.balance - bet) });
    }

    try {
      const r = await api.wheelSpin(bet, segments, risk);
      const st = stateRef.current;
      st.mults = r.result.multipliers;
      const slice = (Math.PI * 2) / r.result.segments;
      const currentMod = st.angle % (Math.PI * 2);
      // Target segment center aligned with top pointer (-PI/2)
      const desired = -Math.PI / 2 - (r.result.index + 0.5) * slice;
      let delta = desired - currentMod;
      while (delta < 0) delta += Math.PI * 2;
      st.startAngle = st.angle;
      st.targetAngle = st.angle + 5 * Math.PI * 2 + delta;
      st.startTime = performance.now();
      st.duration = 2350;
      st.active = true;

      if (endTimerRef.current !== null) window.clearTimeout(endTimerRef.current);
      endTimerRef.current = window.setTimeout(() => {
        onUserUpdateRef.current(r.user);
        setLastResult(r.result);
        setHistory((prev) => [r.result, ...prev].slice(0, 12));
        st.resultLabel = `${r.result.multiplier.toFixed(2)}×`;
        st.winIndex = r.result.index;
        st.winGlow = r.result.multiplier > 0 ? 1 : 0.35;
        if (r.result.multiplier > 0) {
          const count = r.result.multiplier >= 4 ? 22 : 12;
          for (let i = 0; i < count; i++) {
            const ang = (Math.PI * 2 * i) / count;
            const spd = 1.4 + Math.random() * 3.4;
            sparksRef.current.push({
              x: 178,
              y: 34,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              life: 1,
              col: i % 2 === 0 ? '#FEF3C7' : r.result.multiplier >= 4 ? '#E9C472' : '#34D399',
            });
          }
        }
        setSpinning(false);
        if (r.result.multiplier >= 4) {
          sound.bigWin();
          onNotify(`Колесо дало ${r.result.multiplier}× · +${fmtChips(r.result.payout)} ◈`, 'gold');
        } else if (r.result.multiplier > 0) {
          sound.win();
        } else {
          sound.bust();
        }
      }, 2400);
    } catch (e) {
      setSpinning(false);
      onNotify((e as Error).message, 'error');
    }
  };

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Disc3 size={20} color="#E9C472" />
          <span>Колесо фортуны</span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          {shortHash(lastResult?.serverSeedHash ?? '')}
        </button>
      </div>

      <div className="history-strip" style={{ marginBottom: 12, minHeight: 28 }}>
        {history.map((h) => (
          <span
            key={h.id}
            className={`hist-pill ${h.multiplier >= 4 ? 'high' : h.multiplier > 0 ? 'mid' : 'low'}`}
          >
            {h.multiplier.toFixed(2)}×
          </span>
        ))}
      </div>

      <div className="game-layout">
        <div className="panel panel-controls" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <BetControls amount={bet} onChange={setBet} balance={user.balance} disabled={spinning} />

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
                  disabled={spinning}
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

          <div>
            <div className="field-label">
              <span>Секторы</span>
            </div>
            <div className="segmented" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
              {([10, 20, 30, 50] as WheelSegments[]).map((n) => (
                <button
                  key={n}
                  type="button"
                  disabled={spinning}
                  className={`seg-btn mono ${segments === n ? 'active' : ''}`}
                  onClick={() => {
                    sound.chip();
                    setSegments(n);
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="btn-gold"
            disabled={spinning || bet < 10 || bet > user.balance}
            onClick={spin}
          >
            {spinning ? 'Крутим колесо...' : `Крутить · ${fmtChips(bet)} ◈`}
          </button>

          {lastResult && !spinning && (
            <div
              className="stat-chip win-banner"
              style={{
                minWidth: 0,
                textAlign: 'center',
                borderColor: lastResult.multiplier > 0 ? 'var(--border-gold)' : 'rgba(225,29,72,0.35)',
              }}
            >
              <div className="stat-chip-lbl">Последний спин</div>
              <div
                className="stat-chip-val"
                style={{ color: lastResult.multiplier > 0 ? 'var(--gold-bright)' : 'var(--danger-bright)' }}
              >
                {lastResult.multiplier > 0 ? `+${fmtChips(lastResult.payout)} ◈ (${lastResult.multiplier}×)` : 'Мимо 0×'}
              </div>
            </div>
          )}
        </div>

        <div
          className="game-stage"
          style={{
            padding: '24px 16px',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 16,
            background: 'radial-gradient(ellipse 75% 75% at 50% 45%, #1c1a15, #0d1016 74%)',
          }}
        >
          <canvas ref={canvasRef} style={{ width: 356, height: 356, maxWidth: '100%' }} />
        </div>
      </div>
    </div>
  );
}
