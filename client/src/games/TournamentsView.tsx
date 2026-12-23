import React, { useEffect, useState } from 'react';
import { Clock, Flag, Play, Plus, Trophy, Users, Wallet, X } from 'lucide-react';
import { api } from '../lib/api';
import { fmtChips, formatCountdown, initials } from '../lib/format';
import { sound } from '../lib/audio';
import type { PublicUser, TournamentView } from '../types';

const DURATION_PRESETS = [5, 10, 15, 20, 30, 60];
const BANK_PRESETS = [5000, 10000, 25000, 50000];
const BUYIN_PRESETS = [0, 250, 500, 1000, 2500];

export function TournamentsView({
  user,
  tournaments,
  onUserUpdate,
  onNotify,
  onGoPlay,
}: {
  user: PublicUser;
  tournaments: TournamentView[];
  onUserUpdate: (u: PublicUser) => void;
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
  onGoPlay: () => void;
}) {
  const [title, setTitle] = useState('');
  const [durationMin, setDurationMin] = useState(15);
  const [startBank, setStartBank] = useState(10000);
  const [buyIn, setBuyIn] = useState(0);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.createTournament({
        title: title.trim() || undefined,
        durationMin,
        startBank,
        buyIn,
      });
      setTitle('');
      sound.win();
      onNotify('Турнирное лобби создано!', 'gold');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const act = async (fn: () => Promise<unknown>, okMsg: string) => {
    setBusy(true);
    try {
      await fn();
      sound.chip();
      onNotify(okMsg, 'win');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const switchWallet = async (tid: string | null) => {
    setBusy(true);
    try {
      const r = await api.switchTournamentWallet(tid);
      onUserUpdate(r.user);
      sound.chip();
      onNotify(tid ? 'Активен турнирный счёт — играйте в любые игры!' : 'Переключено на основной баланс', tid ? 'gold' : 'win');
    } catch (err) {
      onNotify((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const running = tournaments.filter((t) => t.status === 'running');
  const lobbies = tournaments.filter((t) => t.status === 'lobby');
  const finished = tournaments.filter((t) => t.status === 'finished').slice(0, 8);

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Trophy size={20} color="#E9C472" />
          <span>Турниры и гонки</span>
          <span className="nav-badge gold" style={{ marginLeft: 4 }}>
            кто в профит
          </span>
        </div>
      </div>

      <div className="game-layout">
        {/* Create Tournament */}
        <form
          className="panel panel-controls"
          onSubmit={create}
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <div style={{ fontWeight: 700, fontSize: 15 }}>Создать соревнование</div>

          <div>
            <div className="field-label">
              <span>Название</span>
            </div>
            <input
              className="chat-input"
              style={{ width: '100%' }}
              maxLength={32}
              placeholder="Например: Вечерний занос"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div>
            <div className="field-label">
              <span>Длительность</span>
              <span className="mono" style={{ color: 'var(--gold-bright)' }}>{durationMin} мин</span>
            </div>
            <div className="preset-row" style={{ gridTemplateColumns: 'repeat(3, 1fr)', marginTop: 0 }}>
              {DURATION_PRESETS.map((m) => (
                <button
                  key={m}
                  type="button"
                  className={`preset-btn ${durationMin === m ? 'active' : ''}`}
                  onClick={() => setDurationMin(m)}
                >
                  {m} мин
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="field-label">
              <span>Выдать всем на старт</span>
              <span className="mono" style={{ color: 'var(--accent-bright)' }}>{fmtChips(startBank)} ◈</span>
            </div>
            <div className="preset-row" style={{ gridTemplateColumns: 'repeat(2, 1fr)', marginTop: 0 }}>
              {BANK_PRESETS.map((b) => (
                <button
                  key={b}
                  type="button"
                  className={`preset-btn ${startBank === b ? 'active' : ''}`}
                  onClick={() => setStartBank(b)}
                >
                  {fmtChips(b)} ◈
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="field-label">
              <span>Взнос (призовой фонд)</span>
              <span className="mono">{buyIn === 0 ? 'Бесплатно' : `${fmtChips(buyIn)} ◈`}</span>
            </div>
            <div className="preset-row" style={{ gridTemplateColumns: 'repeat(5, 1fr)', marginTop: 0 }}>
              {BUYIN_PRESETS.map((b) => (
                <button
                  key={b}
                  type="button"
                  className={`preset-btn ${buyIn === b ? 'active' : ''}`}
                  style={{ fontSize: 10 }}
                  onClick={() => setBuyIn(b)}
                >
                  {b === 0 ? 'FREE' : b >= 1000 ? `${b / 1000}K` : b}
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            className="btn-gold"
            disabled={busy || (buyIn > 0 && buyIn > user.mainBalance)}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
              <Plus size={16} />
              Создать лобби
            </span>
          </button>

          <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
            На время турнира у каждого отдельный счёт с одинаковым банком. Основной баланс заморожен и не рискуется.
            Играть можно во все игры кроме PvP-дуэлей.
          </div>
        </form>

        {/* Active / Lobbies / History */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Running */}
          {running.map((t) => {
            const leftMs = Math.max(0, (t.endsAt ?? 0) - now);
            const totalMs = t.durationSec * 1000;
            const pct = Math.min(100, Math.max(0, ((totalMs - leftMs) / totalMs) * 100));
            const amIn = t.participants.some((p) => p.userId === user.id);
            const isActiveWallet = user.activeTournamentId === t.id;
            const sorted = [...t.participants].sort((a, b) => b.balance - a.balance || b.wagered - a.wagered);

            return (
              <div
                key={t.id}
                className="panel"
                style={{
                  borderColor: 'var(--border-gold)',
                  background: 'radial-gradient(ellipse 70% 80% at 100% 0%, rgba(212,168,83,0.12), var(--bg-surface) 60%)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 10 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span className="live-pulse" />
                      <span style={{ fontWeight: 800, fontSize: 16 }}>{t.title}</span>
                      <span className="nav-badge gold">LIVE</span>
                    </div>
                    <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', marginTop: 2 }}>
                      Стартовый банк {fmtChips(t.startBank)} ◈
                      {t.prizePool > 0 && ` · Призовой фонд ${fmtChips(t.prizePool)} ◈`}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontSize: 10, color: 'var(--ink-muted)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>
                      Осталось
                    </div>
                    <div className="mono" style={{ fontSize: 22, fontWeight: 800, color: leftMs < 60000 ? 'var(--danger-bright)' : 'var(--gold-bright)' }}>
                      {formatCountdown(leftMs)}
                    </div>
                  </div>
                </div>

                {/* Progress bar */}
                <div style={{ height: 4, borderRadius: 999, background: 'rgba(255,255,255,0.08)', marginBottom: 14, overflow: 'hidden' }}>
                  <div style={{ width: `${pct}%`, height: '100%', background: 'linear-gradient(90deg, #10B981, #E9C472)' }} />
                </div>

                {/* Live Standings */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
                  {sorted.map((p, idx) => (
                    <div
                      key={p.userId}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '8px 11px',
                        borderRadius: 'var(--radius-sm)',
                        background: p.userId === user.id ? 'rgba(212,168,83,0.1)' : 'var(--bg-input)',
                        border: `1px solid ${p.userId === user.id ? 'var(--border-gold)' : 'var(--border)'}`,
                      }}
                    >
                      <span
                        className="mono"
                        style={{
                          width: 22,
                          textAlign: 'center',
                          fontWeight: 800,
                          color: idx === 0 ? 'var(--gold-bright)' : idx === 1 ? '#CBD5E1' : idx === 2 ? '#D97706' : 'var(--ink-muted)',
                        }}
                      >
                        {idx + 1}
                      </span>
                      <span className="avatar-dot" style={{ width: 26, height: 26, fontSize: 9.5, border: 'none', background: p.avatarColor }}>
                        {initials(p.displayName)}
                      </span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 600, fontSize: 13 }}>{p.displayName}</div>
                        <div style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                          {p.gamesPlayed} игр · банк {fmtChips(p.balance)} ◈
                        </div>
                      </div>
                      <div
                        className="mono"
                        style={{
                          fontWeight: 800,
                          fontSize: 13,
                          color: p.profit > 0 ? 'var(--accent-bright)' : p.profit < 0 ? 'var(--danger-bright)' : 'var(--ink-secondary)',
                        }}
                      >
                        {p.profit >= 0 ? '+' : ''}
                        {fmtChips(p.profit)} ◈
                      </div>
                    </div>
                  ))}
                </div>

                {amIn && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {isActiveWallet ? (
                      <>
                        <button type="button" className="btn-primary" style={{ flex: 1 }} onClick={onGoPlay}>
                          В игры на турнирный счёт
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          disabled={busy}
                          onClick={() => switchWallet(null)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                        >
                          <Wallet size={14} />
                          Основной счёт
                        </button>
                      </>
                    ) : (
                      <button type="button" className="btn-gold" disabled={busy} onClick={() => switchWallet(t.id)}>
                        Переключить на турнирный счёт
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Open Lobbies */}
          <div className="panel">
            <div className="field-label" style={{ marginBottom: 10 }}>
              <span>Сбор лобби</span>
              <span className="mono">{lobbies.length}</span>
            </div>
            {lobbies.length === 0 ? (
              <div style={{ color: 'var(--ink-muted)', fontSize: 12.5, padding: '6px 0' }}>
                Нет открытых сборов — создайте гонку на 15 минут и позовите друзей!
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {lobbies.map((t) => {
                  const amIn = t.participants.some((p) => p.userId === user.id);
                  const isHost = t.hostId === user.id;
                  return (
                    <div
                      key={t.id}
                      style={{
                        padding: '12px 14px',
                        borderRadius: 'var(--radius-md)',
                        background: 'var(--bg-elevated)',
                        border: '1px solid var(--border-strong)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 14.5 }}>{t.title}</div>
                          <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', display: 'flex', gap: 10, marginTop: 2 }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Clock size={12} /> {Math.round(t.durationSec / 60)} мин
                            </span>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                              <Users size={12} /> {t.participants.length} чел.
                            </span>
                            <span>Банк {fmtChips(t.startBank)} ◈</span>
                            {t.buyIn > 0 && <span style={{ color: 'var(--gold-bright)' }}>Взнос {fmtChips(t.buyIn)} ◈</span>}
                          </div>
                        </div>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {!amIn ? (
                            <button
                              type="button"
                              className="btn-primary"
                              style={{ width: 'auto', padding: '8px 14px', fontSize: 12.5 }}
                              disabled={busy || (t.buyIn > 0 && t.buyIn > user.mainBalance)}
                              onClick={() => act(() => api.joinTournament(t.id), 'Вы вступили в турнир')}
                            >
                              Вступить
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn-secondary"
                              style={{ padding: '7px 12px', fontSize: 12 }}
                              disabled={busy}
                              onClick={() => act(() => api.leaveTournament(t.id), 'Вы вышли из лобби')}
                            >
                              Выйти
                            </button>
                          )}
                          {isHost && (
                            <>
                              <button
                                type="button"
                                className="btn-gold"
                                style={{ width: 'auto', padding: '8px 14px', fontSize: 12.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}
                                disabled={busy}
                                onClick={() => act(() => api.startTournament(t.id), 'Турнир запущен!')}
                              >
                                <Play size={13} />
                                Старт
                              </button>
                              <button
                                type="button"
                                className="icon-btn"
                                title="Отменить лобби"
                                onClick={() => act(() => api.cancelTournament(t.id), 'Лобби отменено')}
                              >
                                <X size={14} />
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                        {t.participants.map((p) => (
                          <span
                            key={p.userId}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 6,
                              padding: '3px 9px',
                              borderRadius: 999,
                              background: 'var(--bg-input)',
                              border: '1px solid var(--border)',
                              fontSize: 11.5,
                            }}
                          >
                            <span className="avatar-dot" style={{ width: 16, height: 16, fontSize: 8, border: 'none', background: p.avatarColor }}>
                              {initials(p.displayName)}
                            </span>
                            {p.displayName}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Finished History */}
          {finished.length > 0 && (
            <div className="panel">
              <div className="field-label" style={{ marginBottom: 8 }}>
                <span>Завершённые турниры</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {finished.map((t) => {
                  const champ = t.participants[0];
                  return (
                    <div key={t.id} className="feed-row" style={{ padding: '9px 11px' }}>
                      <div className="feed-left">
                        <Flag size={14} color="#D4A853" />
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 12.5 }}>{t.title}</div>
                          <div className="feed-sub">
                            {t.participants.length} уч. · Победитель:{' '}
                            <strong style={{ color: 'var(--gold-bright)' }}>{champ?.displayName ?? '—'}</strong>
                          </div>
                        </div>
                      </div>
                      {champ && (
                        <div className="feed-right">
                          <div style={{ fontWeight: 700, color: champ.profit >= 0 ? 'var(--accent-bright)' : 'var(--danger-bright)' }}>
                            {champ.profit >= 0 ? '+' : ''}
                            {fmtChips(champ.profit)} ◈
                          </div>
                          {champ.prizeWon > 0 && (
                            <div style={{ fontSize: 10, color: 'var(--gold-bright)' }}>приз +{fmtChips(champ.prizeWon)}</div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
