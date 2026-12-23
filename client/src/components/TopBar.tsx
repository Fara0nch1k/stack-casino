import React from 'react';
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
          className="wallet-pill"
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
            {fmtChips(user.balance)}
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
