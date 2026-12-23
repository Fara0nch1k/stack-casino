import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Coins,
  Megaphone,
  MessageSquareOff,
  RotateCcw,
  Shield,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api, getAdminToken, setAdminToken } from '../lib/api';
import { fmtChips, initials, relTime } from '../lib/format';
import type { AdminOverview, EconomySettings, PublicUser } from '../types';

export function AdminPanel({
  me,
  onClose,
  onNotify,
}: {
  me: PublicUser;
  onClose: () => void;
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
}) {
  const [unlocked, setUnlocked] = useState(Boolean(me.isAdmin || getAdminToken()));
  const [pin, setPin] = useState('');
  const [authErr, setAuthErr] = useState('');
  const [tab, setTab] = useState<'users' | 'controls' | 'economy' | 'logs'>('users');
  const [data, setData] = useState<AdminOverview | null>(null);
  const [search, setSearch] = useState('');
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [rainAmt, setRainAmt] = useState('1000');
  const [rainScope, setRainScope] = useState<'all' | 'online'>('all');
  const [rainNote, setRainNote] = useState('');
  const [announceText, setAnnounceText] = useState('');
  const [announceTg, setAnnounceTg] = useState(false);
  const [ecoDraft, setEcoDraft] = useState<EconomySettings | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setAuthErr('');
      const ov = await api.adminOverview();
      setData(ov);
      setEcoDraft(ov.economy);
      setUnlocked(true);
    } catch (e) {
      if (me.isAdmin) {
        // Never drop verified Telegram owner back to a dead PIN prompt
        setAuthErr((e as Error).message || 'Не удалось загрузить панель');
      } else {
        setAdminToken(null);
        setUnlocked(false);
      }
    }
  }, [me.isAdmin]);

  useEffect(() => {
    if (unlocked) void load();
  }, [unlocked, load]);

  const login = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthErr('');
    try {
      const r = await api.adminLogin(pin.trim());
      setAdminToken(r.token);
      setPin('');
      await load();
    } catch (err) {
      setAuthErr((err as Error).message);
    }
  };

  const adjustBalance = async (u: PublicUser, mode: 'add' | 'sub' | 'set', explicitAmt?: number) => {
    const raw = explicitAmt ?? Number.parseInt(amounts[u.id] || '1000', 10);
    if (!Number.isFinite(raw) || raw < 0) return;
    setBusy(true);
    try {
      await api.adminBalance(u.id, mode, raw);
      onNotify(
        mode === 'add'
          ? `Выдано +${fmtChips(raw)} ◈ → ${u.displayName}`
          : mode === 'sub'
            ? `Списано -${fmtChips(raw)} ◈ у ${u.displayName}`
            : `Баланс ${u.displayName} = ${fmtChips(raw)} ◈`,
        'gold'
      );
      await load();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const toggleFlag = async (u: PublicUser, flags: { banned?: boolean; muted?: boolean }) => {
    setBusy(true);
    try {
      await api.adminSetFlags(u.id, flags);
      await load();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const resetUser = async (u: PublicUser) => {
    setBusy(true);
    try {
      await api.adminResetUser(u.id);
      onNotify(`Статистика ${u.displayName} сброшена`, 'win');
      await load();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const sendRain = async () => {
    const amt = Number.parseInt(rainAmt, 10);
    if (!Number.isFinite(amt) || amt < 10) return;
    setBusy(true);
    try {
      const r = await api.adminRain(amt, rainScope, rainNote.trim() || undefined);
      setRainNote('');
      onNotify(`Раздача выполнена: +${fmtChips(amt)} ◈ × ${r.count} чел.`, 'gold');
      await load();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const sendAnnounce = async () => {
    if (!announceText.trim()) return;
    setBusy(true);
    try {
      await api.adminAnnounce(announceText.trim(), announceTg);
      setAnnounceText('');
      onNotify('Объявление отправлено', 'win');
      await load();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const saveEconomy = async () => {
    if (!ecoDraft) return;
    setBusy(true);
    try {
      await api.adminSaveEconomy(ecoDraft);
      onNotify('Настройки экономики сохранены', 'win');
      await load();
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!unlocked) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 370 }}>
          <div className="modal-head">
            <div className="modal-title">
              <Shield size={17} color="#E9C472" />
              Панель владельца
            </div>
            <button type="button" className="icon-btn" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
          <form className="modal-body" onSubmit={login} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', lineHeight: 1.5 }}>
              Введите PIN-код владельца (хранится в <code>server/data/admin_pin.txt</code> или <code>ADMIN_PIN</code> в{' '}
              <code>.env</code>). В Telegram можно привязать свой ID через <code>ADMIN_TG_IDS</code>.
            </div>
            <input
              className="chat-input mono"
              style={{ width: '100%', fontSize: 18, letterSpacing: '0.2em', textAlign: 'center', fontWeight: 700 }}
              type="password"
              placeholder="••••••"
              value={pin}
              onChange={(e) => setPin(e.target.value)}
              autoFocus
            />
            {authErr && <div style={{ color: 'var(--danger-bright)', fontSize: 12 }}>{authErr}</div>}
            <button type="submit" className="btn-gold">
              Войти
            </button>
          </form>
        </div>
      </div>
    );
  }

  const onlineSet = new Set(data?.onlineIds ?? []);
  const filteredUsers = (data?.users ?? []).filter(
    (u) =>
      !search.trim() ||
      u.displayName.toLowerCase().includes(search.toLowerCase()) ||
      u.username.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 760, maxHeight: '90vh' }}>
        <div className="modal-head">
          <div className="modal-title">
            <Shield size={18} color="#E9C472" />
            Панель администратора
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            {!me.isAdmin && (
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '5px 10px', fontSize: 11.5 }}
                onClick={() => {
                  setAdminToken(null);
                  setUnlocked(false);
                }}
              >
                Заблокировать
              </button>
            )}
            <button type="button" className="icon-btn" onClick={onClose}>
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {authErr && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '9px 12px',
                borderRadius: 10,
                background: 'var(--danger-dim)',
                border: '1px solid rgba(225,29,72,0.4)',
                color: 'var(--danger-bright)',
                fontSize: 12.5,
              }}
            >
              <span>{authErr}</span>
              <button type="button" className="preset-btn" onClick={() => void load()}>
                Повторить
              </button>
            </div>
          )}
          {/* Summary Stats */}
          {data && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 8 }}>
              <div className="stat-chip" style={{ minWidth: 0 }}>
                <div className="stat-chip-lbl">Игроков</div>
                <div className="stat-chip-val">{data.summary.totalUsers}</div>
              </div>
              <div className="stat-chip" style={{ minWidth: 0 }}>
                <div className="stat-chip-lbl">Онлайн</div>
                <div className="stat-chip-val" style={{ color: 'var(--accent-bright)' }}>{data.onlineCount}</div>
              </div>
              <div className="stat-chip" style={{ minWidth: 0 }}>
                <div className="stat-chip-lbl">Всего в обороте</div>
                <div className="stat-chip-val" style={{ color: 'var(--gold-bright)', fontSize: 14 }}>
                  {fmtChips(data.summary.totalBalance)} ◈
                </div>
              </div>
              <div className="stat-chip" style={{ minWidth: 0 }}>
                <div className="stat-chip-lbl">Сыграно ставок</div>
                <div className="stat-chip-val">{data.summary.totalBets}</div>
              </div>
            </div>
          )}

          {/* Tabs */}
          <div className="segmented" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
            {(
              [
                ['users', 'Игроки'],
                ['controls', 'Управление'],
                ['economy', 'Экономика'],
                ['logs', 'Лог'],
              ] as const
            ).map(([k, lbl]) => (
              <button key={k} type="button" className={`seg-btn ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
                {lbl}
              </button>
            ))}
          </div>

          {tab === 'users' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                className="chat-input"
                placeholder="Поиск по нику..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 380, overflowY: 'auto' }}>
                {filteredUsers.map((u) => (
                  <div
                    key={u.id}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 'var(--radius-sm)',
                      background: 'var(--bg-elevated)',
                      border: `1px solid ${u.isBanned ? 'rgba(225,29,72,0.45)' : 'var(--border)'}`,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <span className="avatar-dot" style={{ width: 28, height: 28, fontSize: 10, border: 'none', background: u.avatarColor }}>
                        {initials(u.displayName)}
                      </span>
                      <div style={{ flex: 1, minWidth: 140 }}>
                        <div style={{ fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span>{u.displayName}</span>
                          {onlineSet.has(u.id) && <span className="nav-badge">онлайн</span>}
                          {u.isBanned && <span className="hist-pill low" style={{ padding: '1px 6px', fontSize: 9.5 }}>БАН</span>}
                          {u.isMuted && <span className="hist-pill" style={{ padding: '1px 6px', fontSize: 9.5 }}>МУТ</span>}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                          {u.username} · {u.gamesPlayed} игр · профит{' '}
                          <span className="mono">{fmtChips(u.won - u.wagered)}</span>
                        </div>
                      </div>
                      <div className="mono" style={{ fontWeight: 800, fontSize: 14.5, color: 'var(--gold-bright)' }}>
                        {fmtChips(u.mainBalance)} ◈
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <input
                        className="chat-input mono"
                        type="number"
                        style={{ width: 108, padding: '6px 8px', fontSize: 12 }}
                        placeholder="1000"
                        value={amounts[u.id] ?? ''}
                        onChange={(e) => setAmounts((p) => ({ ...p, [u.id]: e.target.value }))}
                      />
                      <button
                        type="button"
                        className="btn-primary"
                        style={{ width: 'auto', padding: '6px 10px', fontSize: 11.5 }}
                        disabled={busy}
                        onClick={() => adjustBalance(u, 'add')}
                      >
                        + Выдать
                      </button>
                      <button
                        type="button"
                        className="btn-danger"
                        style={{ width: 'auto', padding: '6px 10px', fontSize: 11.5 }}
                        disabled={busy}
                        onClick={() => adjustBalance(u, 'sub')}
                      >
                        − Забрать
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        style={{ padding: '6px 10px', fontSize: 11.5 }}
                        disabled={busy}
                        onClick={() => adjustBalance(u, 'set')}
                      >
                        = Задать
                      </button>
                      <button
                        type="button"
                        className="preset-btn"
                        style={{ padding: '5px 8px' }}
                        disabled={busy}
                        onClick={() => adjustBalance(u, 'add', 5000)}
                      >
                        +5K
                      </button>
                      <button
                        type="button"
                        className="preset-btn"
                        style={{ padding: '5px 8px' }}
                        disabled={busy}
                        onClick={() => adjustBalance(u, 'add', 50000)}
                      >
                        +50K
                      </button>
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: 5 }}>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 28, height: 28 }}
                          title={u.isMuted ? 'Включить чат' : 'Мут чата'}
                          onClick={() => toggleFlag(u, { muted: !u.isMuted })}
                        >
                          <MessageSquareOff size={13} color={u.isMuted ? '#FB7185' : undefined} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 28, height: 28 }}
                          title={u.isBanned ? 'Разбанить' : 'Забанить'}
                          onClick={() => toggleFlag(u, { banned: !u.isBanned })}
                        >
                          <Ban size={13} color={u.isBanned ? '#FB7185' : undefined} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          style={{ width: 28, height: 28 }}
                          title="Сбросить баланс и статистику"
                          onClick={() => resetUser(u)}
                        >
                          <RotateCcw size={13} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'controls' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {/* Rain / Airdrop */}
              <div className="panel panel-tight" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Sparkles size={15} color="#E9C472" />
                  Раздача фишек (Rain)
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="chat-input mono"
                    type="number"
                    style={{ width: 120 }}
                    value={rainAmt}
                    onChange={(e) => setRainAmt(e.target.value)}
                  />
                  <div className="segmented" style={{ gridTemplateColumns: '1fr 1fr', width: 180 }}>
                    <button type="button" className={`seg-btn ${rainScope === 'all' ? 'active' : ''}`} onClick={() => setRainScope('all')}>
                      Всем
                    </button>
                    <button type="button" className={`seg-btn ${rainScope === 'online' ? 'active' : ''}`} onClick={() => setRainScope('online')}>
                      Онлайн
                    </button>
                  </div>
                  <input
                    className="chat-input"
                    placeholder="Комментарий..."
                    value={rainNote}
                    onChange={(e) => setRainNote(e.target.value)}
                  />
                  <button type="button" className="btn-gold" style={{ width: 'auto', padding: '8px 16px' }} disabled={busy} onClick={sendRain}>
                    Раздать
                  </button>
                </div>
              </div>

              {/* Announcement */}
              <div className="panel panel-tight" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Megaphone size={15} color="#34D399" />
                  Объявление от ADMIN
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="chat-input"
                    placeholder="Например: Через 5 минут турнир на 50 000 ◈!"
                    value={announceText}
                    onChange={(e) => setAnnounceText(e.target.value)}
                  />
                  <button type="button" className="btn-primary" style={{ width: 'auto', padding: '8px 16px' }} disabled={busy} onClick={sendAnnounce}>
                    Отправить
                  </button>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--ink-secondary)', cursor: 'pointer' }}>
                    <input type="checkbox" checked={announceTg} onChange={(e) => setAnnounceTg(e.target.checked)} />
                    Дублировать в Telegram-группу
                  </label>
                  <button
                    type="button"
                    className="btn-danger"
                    style={{ width: 'auto', padding: '6px 12px', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    disabled={busy}
                    onClick={async () => {
                      await api.adminClearChat();
                      onNotify('Чат очищен', 'win');
                      await load();
                    }}
                  >
                    <Trash2 size={13} />
                    Очистить чат
                  </button>
                </div>
              </div>

              {/* Manage Tournaments */}
              <div className="panel panel-tight" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontWeight: 700, fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 7 }}>
                  <Coins size={15} color="#E9C472" />
                  Турниры
                </div>
                {(data?.tournaments ?? []).filter((t) => t.status === 'lobby' || t.status === 'running').length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Нет активных турниров</div>
                ) : (
                  (data?.tournaments ?? [])
                    .filter((t) => t.status === 'lobby' || t.status === 'running')
                    .map((t) => (
                      <div key={t.id} className="feed-row">
                        <div>
                          <div style={{ fontWeight: 600 }}>{t.title}</div>
                          <div className="feed-sub">{t.status} · {t.participants.length} уч.</div>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          {t.status === 'lobby' && (
                            <button
                              type="button"
                              className="btn-primary"
                              style={{ width: 'auto', padding: '5px 10px', fontSize: 11.5 }}
                              onClick={async () => {
                                await api.adminTournamentAction(t.id, 'start');
                                await load();
                              }}
                            >
                              Старт
                            </button>
                          )}
                          {t.status === 'running' && (
                            <button
                              type="button"
                              className="btn-gold"
                              style={{ width: 'auto', padding: '5px 10px', fontSize: 11.5 }}
                              onClick={async () => {
                                await api.adminTournamentAction(t.id, 'finish');
                                await load();
                              }}
                            >
                              Завершить
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-danger"
                            style={{ width: 'auto', padding: '5px 10px', fontSize: 11.5 }}
                            onClick={async () => {
                              await api.adminTournamentAction(t.id, 'cancel');
                              await load();
                            }}
                          >
                            Отменить
                          </button>
                        </div>
                      </div>
                    ))
                )}
              </div>
            </div>
          )}

          {tab === 'economy' && ecoDraft && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <div className="field-label"><span>Стартовый баланс новых игроков</span></div>
                  <input
                    className="chat-input mono"
                    type="number"
                    style={{ width: '100%' }}
                    value={ecoDraft.startingBalance}
                    onChange={(e) => setEcoDraft({ ...ecoDraft, startingBalance: Number.parseInt(e.target.value, 10) || 0 })}
                  />
                </div>
                <div>
                  <div className="field-label"><span>Ежедневный бонус (◈)</span></div>
                  <input
                    className="chat-input mono"
                    type="number"
                    style={{ width: '100%' }}
                    value={ecoDraft.dailyBonusAmount}
                    onChange={(e) => setEcoDraft({ ...ecoDraft, dailyBonusAmount: Number.parseInt(e.target.value, 10) || 0 })}
                  />
                </div>
                <div>
                  <div className="field-label"><span>Перезарядка бонуса (часов)</span></div>
                  <input
                    className="chat-input mono"
                    type="number"
                    style={{ width: '100%' }}
                    value={ecoDraft.dailyBonusHours}
                    onChange={(e) => setEcoDraft({ ...ecoDraft, dailyBonusHours: Number.parseInt(e.target.value, 10) || 1 })}
                  />
                </div>
                <div>
                  <div className="field-label"><span>Страховка от тильта (до ◈)</span></div>
                  <input
                    className="chat-input mono"
                    type="number"
                    style={{ width: '100%' }}
                    value={ecoDraft.brokeReloadAmount}
                    onChange={(e) => setEcoDraft({ ...ecoDraft, brokeReloadAmount: Number.parseInt(e.target.value, 10) || 0 })}
                  />
                </div>
              </div>
              <button type="button" className="btn-primary" disabled={busy} onClick={saveEconomy}>
                Сохранить экономику
              </button>
            </div>
          )}

          {tab === 'logs' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 360, overflowY: 'auto' }}>
              {(data?.logs ?? []).length === 0 ? (
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>Пока нет действий</div>
              ) : (
                data!.logs.map((l) => (
                  <div key={l.id} className="feed-row">
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600 }}>
                        {l.actor} · <span style={{ color: 'var(--gold-bright)' }}>{l.action}</span> → {l.target}
                      </div>
                      <div className="feed-sub">{l.details}</div>
                    </div>
                    <div className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                      {relTime(l.createdAt)}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
