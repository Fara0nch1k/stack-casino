import React, { useEffect, useState } from 'react';
import {
  Gift,
  LogOut,
  RefreshCw,
  Send,
  ShieldCheck,
  Trophy,
  User,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { fmtChips, formatCountdown, GAME_LABELS, initials, relTime, shortHash } from '../lib/format';
import type { AppConfig, FairRecord, FeedItem, OnlinePlayer, PublicUser } from '../types';

export function LeaderboardModal({
  me,
  online,
  onClose,
  onSendTip,
}: {
  me: PublicUser;
  online: OnlinePlayer[];
  onClose: () => void;
  onSendTip: (target: PublicUser) => void;
}) {
  const [sort, setSort] = useState<'balance' | 'profit' | 'biggestWin' | 'wagered'>('balance');
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    api
      .getLeaderboard(sort)
      .then((r) => setUsers(r.users))
      .finally(() => setLoading(false));
  }, [sort]);

  const onlineMap = new Map(online.map((o) => [o.id, o]));

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 540 }}>
        <div className="modal-head">
          <div className="modal-title">
            <Trophy size={18} color="#D4A853" />
            Таблица лидеров
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <div className="segmented" style={{ gridTemplateColumns: 'repeat(4, 1fr)', marginBottom: 14 }}>
            {(
              [
                ['balance', 'Баланс'],
                ['profit', 'Профит'],
                ['biggestWin', 'Занос'],
                ['wagered', 'Оборот'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={`seg-btn ${sort === k ? 'active' : ''}`}
                onClick={() => setSort(k)}
              >
                {label}
              </button>
            ))}
          </div>

          {loading ? (
            <div style={{ textAlign: 'center', color: 'var(--ink-muted)', padding: 28 }}>Загрузка...</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {users.map((u, idx) => {
                const isOnline = onlineMap.get(u.id);
                const profit = u.won - u.wagered;
                const val =
                  sort === 'profit'
                    ? profit
                    : sort === 'biggestWin'
                      ? u.biggestWin
                      : sort === 'wagered'
                        ? u.wagered
                        : u.balance;
                return (
                  <div
                    key={u.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      padding: '9px 11px',
                      borderRadius: 'var(--radius-sm)',
                      background: u.id === me.id ? 'rgba(16,185,129,0.08)' : 'var(--bg-elevated)',
                      border: `1px solid ${u.id === me.id ? 'var(--border-accent)' : 'var(--border)'}`,
                    }}
                  >
                    <span
                      className="mono"
                      style={{
                        width: 24,
                        textAlign: 'center',
                        fontWeight: 800,
                        color:
                          idx === 0
                            ? 'var(--gold-bright)'
                            : idx === 1
                              ? '#cbd5e1'
                              : idx === 2
                                ? '#d97706'
                                : 'var(--ink-muted)',
                      }}
                    >
                      {idx + 1}
                    </span>
                    <span
                      className="avatar-dot"
                      style={{ width: 30, height: 30, fontSize: 11, border: 'none', background: u.avatarColor }}
                    >
                      {initials(u.displayName)}
                    </span>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span>{u.displayName}</span>
                        {isOnline && (
                          <span
                            style={{
                              fontSize: 10,
                              color: 'var(--accent-bright)',
                              background: 'var(--accent-dim)',
                              padding: '1px 6px',
                              borderRadius: 999,
                            }}
                          >
                            {GAME_LABELS[isOnline.currentGame]}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        {u.username} · {u.gamesPlayed} игр · макс {u.biggestMult.toFixed(1)}×
                      </div>
                    </div>
                    <div className="mono" style={{ textAlign: 'right', fontWeight: 700 }}>
                      <span
                        style={{
                          color:
                            sort === 'profit'
                              ? val >= 0
                                ? 'var(--accent-bright)'
                                : 'var(--danger-bright)'
                              : 'var(--ink)',
                        }}
                      >
                        {sort === 'profit' && val > 0 ? '+' : ''}
                        {fmtChips(val)}
                      </span>{' '}
                      <span className="chip-glyph">◈</span>
                    </div>
                    {u.id !== me.id && (
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ width: 30, height: 30 }}
                        title="Перевести фишки"
                        onClick={() => onSendTip(u)}
                      >
                        <Send size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function ProfileModal({
  user,
  appConfig,
  onClose,
  onUserUpdate,
  onNotify,
  onSwitchAccount,
  onOpenFair,
  canSwitchAccount,
}: {
  user: PublicUser;
  appConfig: AppConfig;
  onClose: () => void;
  onUserUpdate: (u: PublicUser) => void;
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
  onSwitchAccount: () => void;
  onOpenFair: () => void;
  canSwitchAccount: boolean;
}) {
  const [recent, setRecent] = useState<FeedItem[]>([]);
  const [now, setNow] = useState(Date.now());
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.getMe().then((r) => setRecent(r.recentBets)).catch(() => {});
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const cooldownMs = appConfig.dailyBonusHours * 3600 * 1000;
  const remaining = Math.max(0, user.lastBonusAt + cooldownMs - now);
  const profit = user.won - user.wagered;

  const claimBonus = async () => {
    setBusy(true);
    try {
      const r = await api.claimBonus();
      onUserUpdate(r.user);
      onNotify(`Бонус получен: +${fmtChips(r.amount)} ◈`, 'gold');
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const reload = async () => {
    setBusy(true);
    try {
      const r = await api.brokeReload();
      onUserUpdate(r.user);
      onNotify(`Страховка: баланс пополнен до ${fmtChips(r.balance)} ◈`, 'win');
    } catch (e) {
      onNotify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="modal-title">
            <User size={17} />
            Профиль и банк
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span
              className="avatar-dot"
              style={{ width: 46, height: 46, fontSize: 16, border: 'none', background: user.avatarColor }}
            >
              {initials(user.displayName)}
            </span>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 17, fontWeight: 700 }}>{user.displayName}</div>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{user.username} · виртуальные фишки</div>
            </div>
            <div className="mono" style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 18, fontWeight: 800 }}>
                {fmtChips(user.balance)} <span className="chip-glyph">◈</span>
              </div>
              <div style={{ fontSize: 11, color: profit >= 0 ? 'var(--accent-bright)' : 'var(--danger-bright)' }}>
                {profit >= 0 ? '+' : ''}
                {fmtChips(profit)} профит
              </div>
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <div className="stat-chip" style={{ minWidth: 0 }}>
              <div className="stat-chip-lbl">Игр</div>
              <div className="stat-chip-val">{user.gamesPlayed}</div>
            </div>
            <div className="stat-chip" style={{ minWidth: 0 }}>
              <div className="stat-chip-lbl">Макс занос</div>
              <div className="stat-chip-val">{fmtChips(user.biggestWin)}</div>
            </div>
            <div className="stat-chip" style={{ minWidth: 0 }}>
              <div className="stat-chip-lbl">Макс икс</div>
              <div className="stat-chip-val" style={{ color: 'var(--gold-bright)' }}>
                {user.biggestMult.toFixed(2)}×
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button type="button" className="btn-gold" disabled={busy || remaining > 0} onClick={claimBonus}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <Gift size={16} />
                {remaining > 0
                  ? `Бонус через ${formatCountdown(remaining)}`
                  : `Забрать бонус +${fmtChips(appConfig.dailyBonusAmount)} ◈`}
              </span>
            </button>

            {user.balance < 100 && (
              <button type="button" className="btn-primary" disabled={busy} onClick={reload}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                  <RefreshCw size={15} />
                  Страховка от тильта: до {fmtChips(appConfig.brokeReloadAmount)} ◈
                </span>
              </button>
            )}
          </div>

          <div>
            <div className="field-label" style={{ marginBottom: 8 }}>
              <span>Последние игры</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 190, overflowY: 'auto' }}>
              {recent.length === 0 ? (
                <div style={{ color: 'var(--ink-muted)', fontSize: 12 }}>Пока нет сыгранных раундов</div>
              ) : (
                recent.map((b) => {
                  const net = b.payout - b.bet;
                  return (
                    <div key={b.id} className="feed-row">
                      <div>
                        <div style={{ fontWeight: 600, fontSize: 12 }}>{GAME_LABELS[b.game]}</div>
                        <div className="feed-sub">
                          {b.meta ?? `ставка ${fmtChips(b.bet)}`} · {relTime(b.createdAt)}
                        </div>
                      </div>
                      <div className="feed-right">
                        <div style={{ fontWeight: 700, color: net >= 0 ? 'var(--accent-bright)' : 'var(--ink-muted)' }}>
                          {net >= 0 ? `+${fmtChips(net)}` : fmtChips(net)} ◈
                        </div>
                        <div style={{ fontSize: 10, color: 'var(--ink-muted)' }}>{b.multiplier.toFixed(2)}×</div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn-secondary" style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }} onClick={onOpenFair}>
              <ShieldCheck size={14} />
              Честность SHA-256
            </button>
            {canSwitchAccount && (
              <button
                type="button"
                className="btn-secondary"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                onClick={onSwitchAccount}
              >
                <LogOut size={14} />
                Сменить ник
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function TipModal({
  target,
  balance,
  onClose,
  onSuccess,
}: {
  target: PublicUser;
  balance: number;
  onClose: () => void;
  onSuccess: (u: PublicUser, amount: number) => void;
}) {
  const [amount, setAmount] = useState(Math.min(500, Math.max(10, balance)));
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api.transfer(target.id, amount, note.trim() || undefined);
      onSuccess(r.user, amount);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 380 }}>
        <div className="modal-head">
          <div className="modal-title">
            <Send size={16} />
            Перевод для {target.displayName}
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <form className="modal-body" onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div>
            <div className="field-label">
              <span>Сумма (доступно {fmtChips(balance)} ◈)</span>
            </div>
            <input
              className="chat-input mono"
              style={{ width: '100%', fontSize: 16, fontWeight: 700 }}
              type="number"
              min={10}
              max={balance}
              value={amount}
              onChange={(e) => setAmount(Number.parseInt(e.target.value, 10) || 0)}
            />
          </div>
          <div>
            <div className="field-label">
              <span>Комментарий (необязательно)</span>
            </div>
            <input
              className="chat-input"
              style={{ width: '100%' }}
              placeholder="На отмазку..."
              maxLength={60}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          {error && <div style={{ color: 'var(--danger-bright)', fontSize: 12 }}>{error}</div>}
          <button type="submit" className="btn-primary" disabled={busy || amount < 10 || amount > balance}>
            Перевести {fmtChips(amount)} ◈
          </button>
        </form>
      </div>
    </div>
  );
}

export function FairModal({ onClose }: { onClose: () => void }) {
  const [records, setRecords] = useState<FairRecord[]>([]);
  useEffect(() => {
    api.getFair().then((r) => setRecords(r.records)).catch(() => {});
  }, []);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
        <div className="modal-head">
          <div className="modal-title">
            <ShieldCheck size={17} color="#34D399" />
            Provably Fair (SHA-256)
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
            Перед началом каждого раунда сервер фиксирует SHA-256 хеш секретного сида. После завершения раунда сид
            раскрывается — вы можете убедиться, что <code>SHA-256(seed) == hash</code>, и результат не менялся после
            ставок.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, maxHeight: 380, overflowY: 'auto' }}>
            {records.length === 0 ? (
              <div style={{ color: 'var(--ink-muted)', fontSize: 12, textAlign: 'center', padding: 20 }}>
                Завершите первый раунд, чтобы увидеть логи хешей
              </div>
            ) : (
              records.map((r) => (
                <div
                  key={r.id}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-elevated)',
                    border: '1px solid var(--border)',
                    fontSize: 11.5,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                    <span style={{ fontWeight: 700 }}>
                      {GAME_LABELS[r.game]} · <span className="mono">{r.roundRef}</span>
                    </span>
                    <span className="mono" style={{ color: 'var(--gold-bright)' }}>{r.outcome}</span>
                  </div>
                  <div className="mono" style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>
                    Hash: {shortHash(r.serverSeedHash)} · Seed: {shortHash(r.serverSeed)}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
