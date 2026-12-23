import React, { useEffect, useRef, useState } from 'react';
import { ShieldCheck, Triangle } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { api } from '../lib/api';
import { getCachedUser, isSupabaseMode, plinkoDropInstant } from '../lib/supabaseBackend';
import { fmtChips } from '../lib/format';
import { sound } from '../lib/audio';
import { getSocket } from '../lib/socket';
import type { PlinkoDropResult, PlinkoRisk, PlinkoRows, PublicUser } from '../types';

const PLINKO_TABLES: Record<PlinkoRows, Record<PlinkoRisk, number[]>> = {
  8: {
    low: [5.6, 2.1, 1.1, 1.0, 0.5, 1.0, 1.1, 2.1, 5.6],
    medium: [13, 3, 1.3, 0.7, 0.4, 0.7, 1.3, 3, 13],
    high: [29, 4, 1.5, 0.3, 0.2, 0.3, 1.5, 4, 29],
  },
  12: {
    low: [10, 3, 1.6, 1.4, 1.1, 1.0, 0.5, 1.0, 1.1, 1.4, 1.6, 3, 10],
    medium: [33, 11, 4, 2, 1.1, 0.6, 0.3, 0.6, 1.1, 2, 4, 11, 33],
    high: [120, 20, 6, 2, 0.7, 0.2, 0.2, 0.2, 0.7, 2, 6, 20, 120],
  },
  16: {
    low: [16, 9, 2, 1.4, 1.4, 1.2, 1.1, 1.0, 0.5, 1.0, 1.1, 1.2, 1.4, 1.4, 2, 9, 16],
    medium: [80, 30, 10, 5, 3, 1.5, 1.0, 0.5, 0.3, 0.5, 1.0, 1.5, 3, 5, 10, 30, 80],
    high: [420, 85, 22, 8, 3, 1.4, 0.4, 0.2, 0.2, 0.2, 0.4, 1.4, 3, 8, 22, 85, 420],
  },
};

function bucketColor(mult: number): string {
  if (mult >= 20) return '#E11D48';
  if (mult >= 5) return '#D97706';
  if (mult >= 1.5) return '#059669';
  if (mult >= 1.0) return '#0F766E';
  return '#334155';
}

interface ActiveBall {
  result: PlinkoDropResult;
  startAt: number;
  isMine: boolean;
  lastStep: number;
  stepMs: number;
}

interface FloatPopup {
  x: number;
  y: number;
  text: string;
  col: string;
  life: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  col: string;
  life: number;
  size: number;
}

interface RippleRing {
  x: number;
  y: number;
  r: number;
  maxR: number;
  col: string;
  life: number;
}

export function PlinkoGame({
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
  const [rows, setRows] = useState<PlinkoRows>(12);
  const [risk, setRisk] = useState<PlinkoRisk>('medium');
  const [lastHits, setLastHits] = useState<Array<{ id: string; mult: number; name: string; mine: boolean }>>([]);

  const ballsRef = useRef<ActiveBall[]>([]);
  const pegGlowRef = useRef<Map<string, number>>(new Map());
  const bucketBounceRef = useRef<Map<number, number>>(new Map());
  const popupsRef = useRef<FloatPopup[]>([]);
  const sparksRef = useRef<Spark[]>([]);
  const ringsRef = useRef<RippleRing[]>([]);
  const rowsRef = useRef<PlinkoRows>(rows);
  const riskRef = useRef<PlinkoRisk>(risk);
  const userRef = useRef(user);
  const lastLaunchRef = useRef(0);
  const pendingLandingPayoutRef = useRef(0);
  const onUserUpdateRef = useRef(onUserUpdate);
  rowsRef.current = rows;
  riskRef.current = risk;
  userRef.current = user;
  onUserUpdateRef.current = onUserUpdate;

  // Always reconcile authoritative RAM balance if user navigates away mid-drop
  useEffect(() => {
    return () => {
      if (isSupabaseMode && pendingLandingPayoutRef.current > 0) {
        pendingLandingPayoutRef.current = 0;
        const fresh = getCachedUser();
        if (fresh) onUserUpdateRef.current(fresh);
      }
    };
  }, []);

  // Listen for friends' live ball drops too!
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;
    const handler = (drop: PlinkoDropResult) => {
      if (drop.userId === user.id) return;
      if (drop.rows !== rowsRef.current) return;
      ballsRef.current.push({
        result: drop,
        startAt: performance.now(),
        isMine: false,
        lastStep: -1,
        stepMs: drop.rows === 16 ? 105 : drop.rows === 12 ? 125 : 150,
      });
    };
    socket.on('plinko:drop', handler);
    return () => {
      socket.off('plinko:drop', handler);
    };
  }, [user.id]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;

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

    const draw = (now: number) => {
      const rect = canvas.getBoundingClientRect();
      const W = rect.width;
      const H = rect.height;
      ctx.clearRect(0, 0, W, H);

      const R = rowsRef.current;
      const table = PLINKO_TABLES[R][riskRef.current];
      const topY = 34;
      const botY = H - 56;
      const pegSpanY = botY - topY;
      const rowGap = pegSpanY / R;
      const maxCols = R + 2;
      const spacingX = Math.min((W - 44) / maxCols, rowGap * 1.18);
      const pegRadius = R === 16 ? 3 : R === 12 ? 3.8 : 4.6;
      const ballRadius = R === 16 ? 5.6 : R === 12 ? 6.8 : 8;

      const pegPos = (row: number, col: number) => {
        const count = row + 3;
        const x = W / 2 + (col - (count - 1) / 2) * spacingX;
        const y = topY + row * rowGap;
        return { x, y };
      };

      // Subtle ambient pyramid aura
      const aura = ctx.createRadialGradient(W / 2, H * 0.45, 20, W / 2, H * 0.5, Math.min(W, H) * 0.55);
      aura.addColorStop(0, 'rgba(212,168,83,0.06)');
      aura.addColorStop(0.55, 'rgba(16,185,129,0.035)');
      aura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, W, H);

      // Draw pegs + crisp golden ripple glow
      for (let r = 0; r < R; r++) {
        const count = r + 3;
        for (let c = 0; c < count; c++) {
          const { x, y } = pegPos(r, c);
          const key = `${r}:${c}`;
          const glow = pegGlowRef.current.get(key) ?? 0;
          if (glow > 0.02) {
            ctx.beginPath();
            ctx.arc(x, y, pegRadius + glow * 8.5, 0, Math.PI * 2);
            ctx.fillStyle = `rgba(233,196,114,${glow * 0.28})`;
            ctx.fill();
            ctx.beginPath();
            ctx.arc(x, y, pegRadius + (1 - glow) * 14, 0, Math.PI * 2);
            ctx.strokeStyle = `rgba(248,230,181,${glow * 0.55})`;
            ctx.lineWidth = 1.2;
            ctx.stroke();
            pegGlowRef.current.set(key, glow * 0.88);
          }
          ctx.beginPath();
          ctx.arc(x, y, pegRadius, 0, Math.PI * 2);
          ctx.fillStyle = glow > 0.15 ? '#FFF3C4' : 'rgba(226,232,240,0.52)';
          ctx.fill();
        }
      }

      // Draw multiplier buckets
      const bucketCount = table.length;
      const bucketY = botY + 14;
      const bucketW = Math.max(18, spacingX - 4);
      const bucketH = 26;

      for (let i = 0; i < bucketCount; i++) {
        const x = W / 2 + (i - (bucketCount - 1) / 2) * spacingX;
        const bounce = bucketBounceRef.current.get(i) ?? 0;
        if (bounce > 0.02) bucketBounceRef.current.set(i, bounce * 0.86);
        const by = bucketY + bounce * 6;
        const col = bucketColor(table[i]);

        ctx.fillStyle = col;
        ctx.globalAlpha = bounce > 0.1 ? 1 : 0.86;
        ctx.beginPath();
        ctx.roundRect(x - bucketW / 2, by, bucketW, bucketH, 5);
        ctx.fill();
        ctx.globalAlpha = 1;

        if (bounce > 0.1) {
          ctx.strokeStyle = '#F8FAFC';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        ctx.fillStyle = '#F8FAFC';
        ctx.font = `700 ${R === 16 ? 8.5 : 10}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const label = table[i] >= 100 ? `${table[i]}` : `${table[i]}×`;
        ctx.fillText(label, x, by + bucketH / 2 + 0.5);
      }

      // Animate balls
      const balls = ballsRef.current;
      for (let i = balls.length - 1; i >= 0; i--) {
        const b = balls[i];
        const totalMs = b.result.rows * b.stepMs;
        const elapsed = now - b.startAt;
        if (elapsed < 0) continue;
        const progress = elapsed / b.stepMs;

        if (elapsed >= totalMs + 140) {
          // Ball landed — spawn crisp Canvas sparks, shockwave ring & floating payout number
          const landX = W / 2 + (b.result.bucket - (bucketCount - 1) / 2) * spacingX;
          const landY = bucketY + 6;
          const m = b.result.multiplier;
          const fxCol = m >= 20 ? '#FB7185' : m >= 5 ? '#F5C663' : m >= 1.5 ? '#34D399' : '#E9C472';
          bucketBounceRef.current.set(b.result.bucket, 1);

          if (b.isMine) {
            popupsRef.current.push({
              x: landX,
              y: landY - 8,
              text: m >= 1 ? `+${fmtChips(b.result.payout)}` : `${m}×`,
              col: m >= 5 ? '#FDE68A' : m >= 1 ? '#6EE7B7' : '#94A3B8',
              life: 1,
            });
            const sparkCount = m >= 20 ? 22 : m >= 5 ? 14 : m >= 1.5 ? 8 : 0;
            if (sparkCount > 0) {
              ringsRef.current.push({ x: landX, y: landY + 8, r: 6, maxR: m >= 20 ? 64 : 42, col: fxCol, life: 1 });
              for (let s = 0; s < sparkCount; s++) {
                const ang = -Math.PI + Math.random() * Math.PI;
                const spd = 1.6 + Math.random() * (m >= 20 ? 4.8 : 3.2);
                sparksRef.current.push({
                  x: landX,
                  y: landY + 4,
                  vx: Math.cos(ang) * spd,
                  vy: Math.sin(ang) * spd - 0.8,
                  col: s % 2 === 0 ? '#FFFBEB' : fxCol,
                  life: 1,
                  size: 1.8 + Math.random() * 2.4,
                });
              }
            }
            if (m >= 5) sound.bigWin();
            else if (m >= 1) sound.win();
            else sound.chip();

            if (isSupabaseMode) {
              pendingLandingPayoutRef.current = Math.max(0, pendingLandingPayoutRef.current - b.result.payout);
              const fresh = getCachedUser();
              if (fresh) {
                const shown = {
                  ...fresh,
                  balance: Math.max(0, fresh.balance - pendingLandingPayoutRef.current),
                };
                userRef.current = shown;
                onUserUpdateRef.current(shown);
              }
            }
          }
          setLastHits((prev) =>
            [
              { id: b.result.id, mult: b.result.multiplier, name: b.result.displayName, mine: b.isMine },
              ...prev,
            ].slice(0, 12)
          );
          balls.splice(i, 1);
          continue;
        }

        const stepIdx = Math.min(b.result.rows - 1, Math.max(0, Math.floor(progress)));
        const frac = Math.min(1, Math.max(0, progress - stepIdx));

        // Compute current column along path
        let sumBefore = 0;
        for (let k = 0; k < stepIdx; k++) sumBefore += b.result.path[k];
        const dir = b.result.path[stepIdx];
        const colFrom = sumBefore + 1;
        const colTo = colFrom + dir;

        if (stepIdx > b.lastStep) {
          b.lastStep = stepIdx;
          pegGlowRef.current.set(`${stepIdx}:${colFrom}`, 1);
          if (b.isMine) sound.peg();
        }

        const startPt = pegPos(stepIdx, colFrom);
        const endPt =
          stepIdx === b.result.rows - 1
            ? {
                x: W / 2 + (b.result.bucket - (bucketCount - 1) / 2) * spacingX,
                y: bucketY + 4,
              }
            : pegPos(stepIdx + 1, colTo);

        // Smooth gravity hop arc between pegs
        const bx = startPt.x + (endPt.x - startPt.x) * frac;
        const arc = Math.sin(frac * Math.PI) * (rowGap * 0.28);
        const by = startPt.y + (endPt.y - startPt.y) * frac - arc;

        // Soft metallic motion tail behind falling ball
        const prevFrac = Math.max(0, frac - 0.34);
        const tx = startPt.x + (endPt.x - startPt.x) * prevFrac;
        const ty = startPt.y + (endPt.y - startPt.y) * prevFrac - Math.sin(prevFrac * Math.PI) * (rowGap * 0.28);

        ctx.save();
        ctx.globalAlpha = b.isMine ? 1 : 0.45;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(bx, by);
        ctx.strokeStyle = b.isMine ? 'rgba(233,196,114,0.42)' : b.result.avatarColor;
        ctx.lineWidth = ballRadius * 1.15;
        ctx.lineCap = 'round';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(bx, by, ballRadius, 0, Math.PI * 2);
        const bg = ctx.createRadialGradient(bx - 2, by - 2, 1, bx, by, ballRadius);
        if (b.isMine) {
          bg.addColorStop(0, '#FFF5D6');
          bg.addColorStop(0.55, '#E9C472');
          bg.addColorStop(1, '#9E6E1E');
        } else {
          bg.addColorStop(0, '#E2E8F0');
          bg.addColorStop(1, b.result.avatarColor);
        }
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }

      // Shockwave rings
      for (let i = ringsRef.current.length - 1; i >= 0; i--) {
        const rg = ringsRef.current[i];
        rg.r += (rg.maxR - rg.r) * 0.14;
        rg.life -= 0.036;
        if (rg.life <= 0) { ringsRef.current.splice(i, 1); continue; }
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
        ctx.strokeStyle = rg.col;
        ctx.globalAlpha = rg.life * 0.72;
        ctx.lineWidth = 2.2 * rg.life;
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Landing sparks
      for (let i = sparksRef.current.length - 1; i >= 0; i--) {
        const sp = sparksRef.current[i];
        sp.x += sp.vx;
        sp.y += sp.vy;
        sp.vy += 0.11;
        sp.life -= 0.028;
        if (sp.life <= 0) { sparksRef.current.splice(i, 1); continue; }
        ctx.globalAlpha = sp.life;
        ctx.fillStyle = sp.col;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size * sp.life, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Floating payout popups
      ctx.font = '800 11.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = popupsRef.current.length - 1; i >= 0; i--) {
        const pop = popupsRef.current[i];
        pop.y -= 0.9;
        pop.life -= 0.022;
        if (pop.life <= 0) { popupsRef.current.splice(i, 1); continue; }
        ctx.globalAlpha = Math.min(1, pop.life * 1.4);
        ctx.fillStyle = 'rgba(11,14,19,0.72)';
        ctx.fillText(pop.text, pop.x + 1, pop.y + 1);
        ctx.fillStyle = pop.col;
        ctx.fillText(pop.text, pop.x, pop.y);
      }
      ctx.globalAlpha = 1;

      raf = requestAnimationFrame(draw);
    };

    raf = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  const drop = () => {
    const curUser = userRef.current;
    if (bet < 10 || bet > curUser.balance) {
      if (bet > curUser.balance) onNotify('Недостаточно фишек', 'error');
      return;
    }

    const stepMs = rows === 16 ? 78 : rows === 12 ? 94 : 114;
    const nowPerf = performance.now();
    // Tiny stagger if spamming rapid clicks so balls cascade cleanly instead of overlapping
    const launchAt = Math.max(nowPerf, lastLaunchRef.current + 32);
    lastLaunchRef.current = launchAt;

    if (isSupabaseMode) {
      try {
        const { result, user: latest } = plinkoDropInstant(bet, rows, risk);
        pendingLandingPayoutRef.current += result.payout;
        const shownBalance = Math.max(0, latest.balance - pendingLandingPayoutRef.current);
        const optimisticUser = { ...latest, balance: shownBalance };
        userRef.current = optimisticUser;
        onUserUpdate(optimisticUser);
        ballsRef.current.push({
          result,
          startAt: launchAt,
          isMine: true,
          lastStep: -1,
          stepMs,
        });
        sound.chip();
      } catch (e) {
        onNotify((e as Error).message, 'error');
      }
      return;
    }

    // REST server mode (localhost:3001)
    void api
      .plinkoDrop(bet, rows, risk)
      .then((r) => {
        userRef.current = r.user;
        onUserUpdate(r.user);
        ballsRef.current.push({
          result: r.result,
          startAt: performance.now(),
          isMine: true,
          lastStep: -1,
          stepMs,
        });
        sound.chip();
      })
      .catch((e) => {
        onNotify((e as Error).message, 'error');
      });
  };

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Triangle size={19} color="#E9C472" />
          <span>Plinko</span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          SHA-256
        </button>
      </div>

      <div className="game-layout">
        <div className="panel panel-controls" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <BetControls amount={bet} onChange={setBet} balance={user.balance} />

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
              <span>Ряды</span>
            </div>
            <div className="segmented" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
              {([8, 12, 16] as PlinkoRows[]).map((r) => (
                <button
                  key={r}
                  type="button"
                  className={`seg-btn mono ${rows === r ? 'active' : ''}`}
                  onClick={() => {
                    sound.chip();
                    setRows(r);
                  }}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>

          <button type="button" className="btn-primary" disabled={bet < 10 || bet > user.balance} onClick={drop}>
            Бросить шар · {fmtChips(bet)} ◈
          </button>

          <div>
            <div className="field-label" style={{ marginBottom: 6 }}>
              <span>Последние попадания</span>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {lastHits.length === 0 ? (
                <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Шары друзей отображаются вживую</span>
              ) : (
                lastHits.map((h) => (
                  <span
                    key={h.id}
                    className={`hist-pill ${h.mult >= 5 ? 'high' : h.mult >= 1 ? 'mid' : 'low'}`}
                    style={{ opacity: h.mine ? 1 : 0.72 }}
                  >
                    {h.mine ? '' : `${h.name.slice(0, 5)} `}
                    {h.mult}×
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        <div
          className="game-stage"
          style={{
            background: 'radial-gradient(ellipse 70% 70% at 50% 45%, #171d29, #0e1219 75%)',
          }}
        >
          <canvas ref={canvasRef} style={{ width: '100%', height: 430, display: 'block' }} />
        </div>
      </div>
    </div>
  );
}
