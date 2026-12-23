import React, { useEffect, useState } from 'react';
import { ShieldCheck, Swords, Trash2 } from 'lucide-react';
import { BetControls } from '../components/BetControls';
import { CoinEmblem } from '../components/Icons';
import { fmtChips, initials, relTime } from '../lib/format';
import { sound } from '../lib/audio';
import { getSocket } from '../lib/socket';
import type { DuelRoom, PublicUser } from '../types';

export function DuelsGame({
  user,
  rooms,
  onNotify,
  onOpenFair,
}: {
  user: PublicUser;
  rooms: DuelRoom[];
  onNotify: (msg: string, kind?: 'win' | 'gold' | 'error') => void;
  onOpenFair: () => void;
}) {
  const [amount, setAmount] = useState(250);
  const [side, setSide] = useState<'heads' | 'tails'>('heads');
  const [busy, setBusy] = useState(false);

  const activeFlip = rooms.find((r) => r.status === 'flipping') ?? null;
  const [spinDeg, setSpinDeg] = useState(0);
  const [lastFlipId, setLastFlipId] = useState<string | null>(null);

  useEffect(() => {
    if (activeFlip && activeFlip.id !== lastFlipId) {
      setLastFlipId(activeFlip.id);
      sound.flip();
      // Land on 0 deg mod 360 for heads, 180 deg mod 360 for tails
      const baseSpins = 1800;
      const offset = activeFlip.resultSide === 'tails' ? 180 : 0;
      setSpinDeg((prev) => {
        const cleanBase = Math.ceil((prev + 360) / 360) * 360;
        return cleanBase + baseSpins + offset;
      });
    }
  }, [activeFlip, lastFlipId]);

  const create = () => {
    const socket = getSocket();
    if (!socket || busy) return;
    setBusy(true);
    socket.emit('duels:create', { amount, side }, (r: { ok: boolean; error?: string }) => {
      setBusy(false);
      if (!r.ok) onNotify(r.error || 'Не удалось создать дуэль', 'error');
      else {
        sound.chip();
        onNotify(`Вызов создан на ${fmtChips(amount)} ◈`, 'gold');
      }
    });
  };

  const join = (duelId: string) => {
    const socket = getSocket();
    if (!socket || busy) return;
    setBusy(true);
    socket.emit('duels:join', duelId, (r: { ok: boolean; error?: string }) => {
      setBusy(false);
      if (!r.ok) onNotify(r.error || 'Не удалось принять вызов', 'error');
    });
  };

  const cancel = (duelId: string) => {
    const socket = getSocket();
    if (!socket || busy) return;
    socket.emit('duels:cancel', duelId, (r: { ok: boolean; error?: string }) => {
      if (!r.ok) onNotify(r.error || 'Ошибка отмены', 'error');
      else onNotify('Дуэль отменена, фишки возвращены', 'win');
    });
  };

  const openRooms = rooms.filter((r) => r.status === 'open');
  const recentDone = rooms.filter((r) => r.status === 'done').slice(0, 10);

  return (
    <div>
      <div className="game-header">
        <div className="game-title">
          <Swords size={20} color="#E9C472" />
          <span>PvP Дуэли 1v1</span>
          <span className="nav-badge gold" style={{ marginLeft: 4 }}>
            0% комиссия
          </span>
        </div>
        <button type="button" className="fair-chip" onClick={onOpenFair}>
          <ShieldCheck size={12} color="#34D399" />
          SHA-256
        </button>
      </div>

      <div className="game-layout">
        {/* Create Duel */}
        <div className="panel panel-controls" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>Создать вызов</div>
          {user.activeTournamentId && (
            <div style={{ fontSize: 11.5, color: 'var(--gold-bright)', background: 'var(--gold-dim)', border: '1px solid var(--border-gold)', padding: '6px 9px', borderRadius: 8 }}>
              PvP-дуэли используют основной баланс ({fmtChips(user.mainBalance)} ◈), чтобы турниры оставались честными.
            </div>
          )}
          <BetControls amount={amount} onChange={setAmount} balance={user.mainBalance} label="Ставка (банк 2×)" />

          <div>
            <div className="field-label">
              <span>Сторона монеты</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                type="button"
                onClick={() => {
                  sound.chip();
                  setSide('heads');
                }}
                style={{
                  padding: '12px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: `1.5px solid ${side === 'heads' ? 'var(--gold-bright)' : 'var(--border)'}`,
                  background: side === 'heads' ? 'var(--gold-dim)' : 'var(--bg-input)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: '50%',
                    background: 'radial-gradient(circle at 30% 30%, #f1d384, #a97b2c)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <CoinEmblem side="heads" size={22} />
                </div>
                <span style={{ fontWeight: 700, fontSize: 12.5 }}>Орёл</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  sound.chip();
                  setSide('tails');
                }}
                style={{
                  padding: '12px 10px',
                  borderRadius: 'var(--radius-sm)',
                  border: `1.5px solid ${side === 'tails' ? '#CBD5E1' : 'var(--border)'}`,
                  background: side === 'tails' ? 'rgba(148,163,184,0.14)' : 'var(--bg-input)',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 6,
                  cursor: 'pointer',
                }}
              >
                <div
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: '50%',
                    background: 'radial-gradient(circle at 30% 30%, #e2e8f0, #64748b)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <CoinEmblem side="tails" size={22} />
                </div>
                <span style={{ fontWeight: 700, fontSize: 12.5 }}>Решка</span>
              </button>
            </div>
          </div>

          <button
            type="button"
            className="btn-gold"
            disabled={busy || amount < 50 || amount > user.mainBalance}
            onClick={create}
          >
            Создать дуэль · {fmtChips(amount)} ◈
          </button>

          <div style={{ fontSize: 11.5, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
            Вызов мгновенно увидят все друзья онлайн и в общем чате. Победитель забирает весь банк без комиссии.
          </div>
        </div>

        {/* Live Arena + Rooms */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {/* Synchronized Coin Flip Arena */}
          <div
            className="game-stage"
            style={{
              padding: '26px 20px',
              background:
                'radial-gradient(ellipse 75% 75% at 50% 45%, rgba(212,168,83,0.12), #10141d 70%)',
              textAlign: 'center',
            }}
          >
            {activeFlip ? (
              <div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 20,
                    marginBottom: 18,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ fontWeight: 700, color: activeFlip.creatorColor }}>
                    {activeFlip.creatorName} ({activeFlip.creatorSide === 'heads' ? 'Орёл' : 'Решка'})
                  </div>
                  <span className="mono" style={{ color: 'var(--gold-bright)', fontWeight: 800 }}>
                    {fmtChips(activeFlip.amount * 2)} ◈
                  </span>
                  <div style={{ fontWeight: 700, color: activeFlip.opponentColor ?? '#fff' }}>
                    {activeFlip.opponentName} ({activeFlip.creatorSide === 'heads' ? 'Решка' : 'Орёл'})
                  </div>
                </div>
                <div className="coin-stage">
                  <div className="coin-3d" style={{ transform: `rotateY(${spinDeg}deg)` }}>
                    <div className="coin-face coin-heads">
                      <CoinEmblem side="heads" size={52} />
                      <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.1em' }}>ОРЁЛ</span>
                    </div>
                    <div className="coin-face coin-tails">
                      <CoinEmblem side="tails" size={52} />
                      <span style={{ fontSize: 11, fontWeight: 800, letterSpacing: '0.1em' }}>РЕШКА</span>
                    </div>
                  </div>
                </div>
                <div style={{ marginTop: 14, fontSize: 12, color: 'var(--ink-secondary)' }}>
                  Монета в воздухе — синхронизированный бросок для всех зрителей
                </div>
              </div>
            ) : (
              <div>
                <div className="coin-stage" style={{ width: 92, height: 92 }}>
                  <div className="coin-3d" style={{ transform: `rotateY(${spinDeg}deg)` }}>
                    <div className="coin-face coin-heads">
                      <CoinEmblem side="heads" size={38} />
                    </div>
                    <div className="coin-face coin-tails">
                      <CoinEmblem side="tails" size={38} />
                    </div>
                  </div>
                </div>
                <div style={{ marginTop: 12, fontSize: 13, color: 'var(--ink-secondary)' }}>
                  {openRooms.length > 0
                    ? `Активных вызовов: ${openRooms.length} — выберите соперника ниже`
                    : 'Сейчас тихо — бросьте вызов друзьям первым'}
                </div>
              </div>
            )}
          </div>

          {/* Open rooms */}
          <div className="panel">
            <div className="field-label" style={{ marginBottom: 10 }}>
              <span>Открытые комнаты</span>
              <span className="mono">{openRooms.length}</span>
            </div>
            {openRooms.length === 0 ? (
              <div style={{ color: 'var(--ink-muted)', fontSize: 12.5, padding: '8px 0' }}>
                Нет открытых дуэлей
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {openRooms.map((d) => {
                  const isMine = d.creatorId === user.id;
                  return (
                    <div
                      key={d.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10,
                        padding: '10px 12px',
                        borderRadius: 'var(--radius-sm)',
                        background: 'var(--bg-elevated)',
                        border: `1px solid ${isMine ? 'var(--border-gold)' : 'var(--border)'}`,
                        flexWrap: 'wrap',
                      }}
                    >
                      <span
                        className="avatar-dot"
                        style={{ width: 32, height: 32, fontSize: 11, border: 'none', background: d.creatorColor }}
                      >
                        {initials(d.creatorName)}
                      </span>
                      <div style={{ flex: 1, minWidth: 120 }}>
                        <div style={{ fontWeight: 700, fontSize: 13.5 }}>{d.creatorName}</div>
                        <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                          Выбрал {d.creatorSide === 'heads' ? 'Орла' : 'Решку'} · {relTime(d.createdAt)}
                        </div>
                      </div>
                      <div className="mono" style={{ fontWeight: 800, fontSize: 14, color: 'var(--gold-bright)' }}>
                        {fmtChips(d.amount)} ◈
                      </div>
                      {isMine ? (
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '7px 11px' }}
                          onClick={() => cancel(d.id)}
                        >
                          <Trash2 size={13} />
                          Отменить
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn-primary"
                          style={{ width: 'auto', padding: '8px 14px', fontSize: 12.5 }}
                          disabled={busy || d.amount > user.mainBalance}
                          onClick={() => join(d.id)}
                        >
                          Принять ({d.creatorSide === 'heads' ? 'Решка' : 'Орёл'})
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Recent completed */}
          {recentDone.length > 0 && (
            <div className="panel">
              <div className="field-label" style={{ marginBottom: 8 }}>
                <span>Последние дуэли</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {recentDone.map((d) => (
                  <div key={d.id} className="feed-row">
                    <div style={{ fontSize: 12 }}>
                      <strong style={{ color: 'var(--accent-bright)' }}>{d.winnerName}</strong>{' '}
                      <span style={{ color: 'var(--ink-muted)' }}>
                        vs {d.winnerId === d.creatorId ? d.opponentName : d.creatorName} ·{' '}
                        {d.resultSide === 'heads' ? 'Орёл' : 'Решка'}
                      </span>
                    </div>
                    <div className="mono" style={{ fontWeight: 700, fontSize: 12, color: 'var(--gold-bright)' }}>
                      {fmtChips(d.amount * 2)} ◈
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
