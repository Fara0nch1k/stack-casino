import React, { useEffect, useRef, useState } from 'react';
import {
  Gift,
  MessageSquare,
  Shield,
  Trophy,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BrandLogo } from './Icons';
import { fmtChips, initials } from '../lib/format';
import type { OnlinePlayer, PublicUser } from '../types';

function AnimatedChips({ value }: { value: number }) {
  const [shown, setShown] = useState(value);
  const currentRef = useRef(value);
  useEffect(() => {
    const start = currentRef.current;
    const target = value;
    if (start === target) return;
    const startTime = performance.now();
    const duration = 260;
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - p, 3);
      const next = Math.round(start + (target - start) * ease);
      currentRef.current = next;
      setShown(next);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{fmtChips(shown)}</>;
}

export function TopBar({
  user,
  online,
  bonusReady,
  soundEnabled,
  socialOpen,
  showAdminButton,
  onToggleSound,
  onOpenLobby,
  onOpenProfile,
  onOpenLeaderboard,
  onOpenAdmin,
  onToggleSocial,
}: {
  user: PublicUser;
  online: OnlinePlayer[];
  bonusReady: boolean;
  soundEnabled: boolean;
  socialOpen: boolean;
  showAdminButton: boolean;
  onToggleSound: () => void;
  onOpenLobby: () => void;
  onOpenProfile: () => void;
  onOpenLeaderboard: () => void;
  onOpenAdmin: () => void;
  onToggleSocial: () => void;
}) {
  const inTournament = Boolean(user.activeTournamentId);
  const prevBalRef = useRef(user.balance);
  const [flash, setFlash] = useState<'win' | 'loss' | null>(null);
  useEffect(() => {
    const prev = prevBalRef.current;
    prevBalRef.current = user.balance;
    if (user.balance === prev) return;
    setFlash(user.balance > prev ? 'win' : 'loss');
    const t = window.setTimeout(() => setFlash(null), 420);
    return () => window.clearTimeout(t);
  }, [user.balance]);
  return (
    <header className="topbar">
      <button type="button" className="brand-btn" onClick={onOpenLobby}>
        <BrandLogo size={26} />
        <span className="brand-wordmark">STACK</span>
        <span className="brand-badge">club</span>
      </button>

      <div className="topbar-center">
        <button
          type="button"
          className="online-pill"
          onClick={onOpenLeaderboard}
          title="Игроки онлайн"
        >
          <span className="live-pulse" />
          <div className="avatar-stack">
            {online.slice(0, 3).map((p) => (
              <span
                key={p.id}
                className="avatar-dot"
                style={{ background: p.avatarColor }}
              >
                {initials(p.displayName)}
              </span>
            ))}
          </div>
          <span className="mono" style={{ fontSize: 12, fontWeight: 700 }}>
            {Math.max(1, online.length)}
          </span>
          <span className="online-pill-label" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
            онлайн
          </span>
        </button>
      </div>

      <div className="topbar-right">
        <button
          type="button"
          className={`wallet-pill ${flash ? `flash-${flash}` : ''}`}
          style={
            inTournament
              ? { borderColor: 'var(--gold-bright)', background: 'rgba(212,168,83,0.12)' }
              : undefined
          }
          onClick={onOpenProfile}
          title={inTournament ? 'Турнирный счёт (основной заморожен)' : 'Баланс и бонусы'}
        >
          <span className="wallet-val">
            {inTournament && (
              <span
                style={{
                  fontSize: 9.5,
                  fontWeight: 800,
                  padding: '1px 5px',
                  borderRadius: 4,
                  background: 'var(--gold)',
                  color: '#1c1204',
                  marginRight: 2,
                }}
              >
                T
              </span>
            )}
            <span className="chip-glyph">◈</span>
            <AnimatedChips value={user.balance} />
          </span>
          <span className="wallet-plus">
            <Gift size={13} strokeWidth={2.4} />
            {bonusReady && <span className="bonus-dot" />}
          </span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onOpenLeaderboard}
          title="Таблица лидеров"
        >
          <Trophy size={16} />
        </button>

        {showAdminButton && (
          <button
            type="button"
            className="icon-btn"
            onClick={onOpenAdmin}
            title="Панель владельца"
          >
            <Shield size={15} color={user.isAdmin ? '#E9C472' : undefined} />
          </button>
        )}

        <button
          type="button"
          className={`icon-btn ${soundEnabled ? '' : 'muted'}`}
          onClick={onToggleSound}
          title={soundEnabled ? 'Выключить звук' : 'Включить звук'}
        >
          {soundEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
        </button>

        <button
          type="button"
          className={`icon-btn ${socialOpen ? 'active' : ''}`}
          onClick={onToggleSocial}
          title="Чат и лента"
        >
          <MessageSquare size={16} />
        </button>
      </div>
    </header>
  );
}
