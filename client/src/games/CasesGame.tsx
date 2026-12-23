import React, { useEffect, useRef, useState } from 'react';
import { Package, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';
import { CLIENT_CASES } from '../lib/localEngines';
import { getCachedUser, isSupabaseMode } from '../lib/supabaseBackend';
import { fmtChips, shortHash } from '../lib/format';
import { sound } from '../lib/audio';
import type { CaseDefinition, CaseDropDef, CaseId, CaseOpenResult, CaseRarity, PublicUser } from '../types';

const RARITY_COLORS: Record<CaseRarity, string> = {
  common: '#64748B',
  uncommon: '#38BDF8',
  rare: '#10B981',
  epic: '#C084FC',
  legendary: '#F5C663',
};

function CaseEmblem({ color, size = 40 }: { color: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <rect x="6" y="14" width="36" height="26" rx="5" fill={color} fillOpacity="0.16" stroke={color} strokeWidth="2.2" />
      <path d="M6 24H42" stroke={color} strokeWidth="1.8" strokeOpacity="0.65" />
      <rect x="19" y="20" width="10" height="8" rx="2" fill={color} />
      <path d="M16 14V11C16 9.3 17.3 8 19 8H29C30.7 8 32 9.3 32 11V14" stroke={color} strokeWidth="2.2" />
    </svg>
  );
}

function DropGlyph({ rarity, size = 34 }: { rarity: CaseRarity; size?: number }) {
  const c = RARITY_COLORS[rarity];
  if (rarity === 'legendary') {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none">
        <path d="M6 29L9 13L16 20L20 9L24 20L31 13L34 29H6Z" fill={c} fillOpacity="0.3" stroke={c} strokeWidth="2" strokeLinejoin="round" />
      </svg>
    );
  }
  if (rarity === 'epic' || rarity === 'rare') {
    return (
      <svg width={size} height={size} viewBox="0 0 40 40" fill="none">
        <path d="M20 5L33 20L20 35L7 20L20 5Z" fill={c} fillOpacity="0.24" stroke={c} strokeWidth="2" strokeLinejoin="round" />
        <path d="M20 12L26 20L20 28L14 20L20 12Z" fill={c} fillOpacity="0.5" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" fill="none">
      <circle cx="20" cy="20" r="11" fill={c} fillOpacity="0.18" stroke={c} strokeWidth="2" />
      <circle cx="20" cy="20" r="4" fill={c} />
    </svg>
  );
}

export function CasesGame({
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
  const [cases, setCases] = useState<CaseDefinition[]>(() => (isSupabaseMode ? CLIENT_CASES : []));
  const [selectedId, setSelectedId] = useState<CaseId>('bronze');
  const [opening, setOpening] = useState(false);
  const [strip, setStrip] = useState<CaseDropDef[]>(() =>
    isSupabaseMode && CLIENT_CASES[0]
      ? Array.from({ length: 16 }, (_, i) => CLIENT_CASES[0].drops[i % CLIENT_CASES[0].drops.length])
      : []
  );
  const [lastResult, setLastResult] = useState<CaseOpenResult | null>(null);
  const [offsetPx, setOffsetPx] = useState(0);
  const viewportRef = useRef<HTMLDivElement>(null);
  const timersRef = useRef<number[]>([]);
  const onUserUpdateRef = useRef(onUserUpdate);
  onUserUpdateRef.current = onUserUpdate;

  useEffect(() => {
    if (!isSupabaseMode) {
      api.casesList().then((r) => {
        setCases(r.cases);
        const first = r.cases[0];
        if (first) {
          setStrip(Array.from({ length: 16 }, (_, i) => first.drops[i % first.drops.length]));
        }
      }).catch(() => {});
    }
    return () => {
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
      if (isSupabaseMode) {
        const fresh = getCachedUser();
        if (fresh) onUserUpdateRef.current(fresh);
      }
    };
  }, []);

  const selectedCase = cases.find((c) => c.id === selectedId) ?? null;

  const selectCase = (def: CaseDefinition) => {
    if (opening) return;
    sound.chip();
    setSelectedId(def.id);
    setLastResult(null);
    setOffsetPx(0);
    setStrip(Array.from({ length: 16 }, (_, i) => def.drops[i % def.drops.length]));
  };

  const open = async () => {
    if (!selectedCase || opening || selectedCase.price > user.balance) return;
    setOpening(true);
    setLastResult(null);
    sound.chip();
    if (isSupabaseMode) {
      onUserUpdate({ ...user, balance: Math.max(0, user.balance - selectedCase.price) });
    }

    try {
      const r = await api.caseOpen(selectedCase.id);
      setStrip(r.result.strip);
      setOffsetPx(0);

      // Measure viewport so winning card lands dead-center on the brass needle
      const viewW = viewportRef.current?.clientWidth ?? 560;
      const itemW = 120; // 112px card + 8px gap
      const jitter = (Math.random() - 0.5) * 44;
      const target = r.result.winIndex * itemW + 56 + 12 - viewW / 2 + jitter;

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setOffsetPx(target);
        });
      });

      // Subtle mechanical ticks as strip decelerates
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
      const tickSchedule = [140, 260, 390, 540, 720, 940, 1180, 1460, 1780, 2140, 2520, 2860];
      tickSchedule.forEach((ms) => {
        timersRef.current.push(window.setTimeout(() => sound.tick(), ms));
      });

      timersRef.current.push(window.setTimeout(() => {
        onUserUpdateRef.current(r.user);
        setLastResult(r.result);
        setOpening(false);
        if (r.result.winner.mult >= 4) {
          sound.bigWin();
          onNotify(`Выбили ${r.result.winner.label} (${r.result.winner.mult}×) · +${fmtChips(r.result.payout)} ◈`, 'gold');
        } else if (r.result.winner.mult >= 1) {
          sound.win();
        } else {
          sound.chip();
        }
      }, 3150));
    } catch (e) {
      setOpening(false);
      onNotify((e as Error).message, 'error');
    }
  };

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Package size={20} color="#E9C472" />
          <span>Кейсы</span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          {shortHash(lastResult?.serverSeedHash ?? '')}
        </button>
      </div>

      {/* Case Selector Cards */}
      <div className="cases-grid">
        {cases.map((c) => (
          <button
            key={c.id}
            type="button"
            className={`case-select-card ${selectedId === c.id ? 'active' : ''}`}
            disabled={opening}
            onClick={() => selectCase(c)}
          >
            <CaseEmblem color={c.accent} size={42} />
            <div style={{ fontWeight: 700, fontSize: 13.5 }}>{c.name}</div>
            <div className="mono" style={{ fontSize: 13, fontWeight: 800, color: c.accent }}>
              {fmtChips(c.price)} ◈
            </div>
          </button>
        ))}
      </div>

      {/* Opener Strip */}
      <div className="panel" style={{ padding: 18 }}>
        <div
          className={`case-viewport ${lastResult && !opening && lastResult.winner.rarity !== 'common' ? `reveal-${lastResult.winner.rarity}` : ''}`}
          ref={viewportRef}
        >
          <div className="case-needle" />
          <div
            className="case-strip"
            style={{
              transform: `translateX(${-offsetPx}px)`,
              transition: opening ? 'transform 3.05s cubic-bezier(0.12, 0.85, 0.18, 1)' : 'none',
            }}
          >
            {strip.map((item, idx) => (
              <div key={`${item.id}-${idx}`} className={`case-item-card rarity-${item.rarity}`}>
                <DropGlyph rarity={item.rarity} size={34} />
                <div style={{ fontSize: 11, fontWeight: 700 }}>{item.label}</div>
                <div className="mono" style={{ fontSize: 11, color: RARITY_COLORS[item.rarity], fontWeight: 800 }}>
                  {item.mult}×
                </div>
              </div>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, marginTop: 16, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-gold"
            style={{ maxWidth: 320 }}
            disabled={opening || !selectedCase || selectedCase.price > user.balance}
            onClick={open}
          >
            {opening
              ? 'Открытие...'
              : selectedCase
                ? `Открыть кейс · ${fmtChips(selectedCase.price)} ◈`
                : 'Загрузка...'}
          </button>

          {lastResult && !opening && (
            <div
              className="win-banner"
              style={{
                padding: '9px 16px',
                borderRadius: 'var(--radius-sm)',
                background: 'var(--bg-elevated)',
                border: `1.5px solid ${RARITY_COLORS[lastResult.winner.rarity]}`,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <DropGlyph rarity={lastResult.winner.rarity} size={24} />
              <div>
                <div style={{ fontWeight: 800, fontSize: 13 }}>{lastResult.winner.label} ({lastResult.winner.mult}×)</div>
                <div className="mono" style={{ fontSize: 12, color: 'var(--gold-bright)' }}>
                  Выплата: {fmtChips(lastResult.payout)} ◈
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Loot Contents */}
        {selectedCase && (
          <div style={{ marginTop: 20 }}>
            <div className="field-label" style={{ marginBottom: 8 }}>
              <span>Содержимое кейса</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: 8 }}>
              {selectedCase.drops.map((d) => (
                <div
                  key={d.id}
                  className={`case-item-card rarity-${d.rarity}`}
                  style={{ width: '100%', height: 92 }}
                >
                  <DropGlyph rarity={d.rarity} size={26} />
                  <div style={{ fontSize: 11, fontWeight: 600 }}>{d.label}</div>
                  <div className="mono" style={{ fontSize: 10.5, color: RARITY_COLORS[d.rarity] }}>
                    {d.mult}× · {d.weight}%
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
