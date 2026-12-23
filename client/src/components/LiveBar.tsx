import React, { useEffect, useRef, useState } from 'react';
import { Activity, MessageSquare, Send, X } from 'lucide-react';
import { fmtCompact, GAME_LABELS, initials, relTime } from '../lib/format';
import type { ChatMessage, FeedItem } from '../types';

export function LiveTicker({ feed }: { feed: FeedItem[] }) {
  const winners = feed.filter((f) => f.payout > 0).slice(0, 18);
  return (
    <div className="live-ticker">
      <div className="ticker-label">
        <span className="live-pulse" style={{ width: 6, height: 6 }} />
        <span>Live</span>
      </div>
      <div className="ticker-track">
        {winners.length === 0 ? (
          <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
            Сделайте первую ставку — все заносы друзей появятся здесь в реальном времени
          </span>
        ) : (
          winners.map((item) => (
            <div
              key={item.id}
              className={`ticker-item ${item.isBig ? 'big' : item.payout > item.bet ? 'win' : ''}`}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: item.avatarColor,
                }}
              />
              <span style={{ fontWeight: 600, color: 'var(--ink)' }}>{item.displayName}</span>
              <span style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>
                {GAME_LABELS[item.game]}
              </span>
              <span
                className="mono"
                style={{
                  fontWeight: 700,
                  color: item.isBig ? 'var(--gold-bright)' : 'var(--accent-bright)',
                }}
              >
                +{fmtCompact(item.payout)} ◈
              </span>
              {item.multiplier > 1 && (
                <span className="mono" style={{ color: 'var(--ink-muted)', fontSize: 10.5 }}>
                  {item.multiplier.toFixed(1)}×
                </span>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function SocialDrawer({
  feed,
  chat,
  mobileOpen,
  onCloseMobile,
  onSendChat,
}: {
  feed: FeedItem[];
  chat: ChatMessage[];
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSendChat: (text: string) => void;
}) {
  const [tab, setTab] = useState<'chat' | 'feed'>('chat');
  const [text, setText] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (tab === 'chat' && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [chat.length, tab]);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    onSendChat(clean);
    setText('');
  };

  return (
    <aside className={`social-drawer ${mobileOpen ? 'mobile-open' : ''}`}>
      <div className="social-tabs">
        <button
          type="button"
          className={`tab-btn ${tab === 'chat' ? 'active' : ''}`}
          onClick={() => setTab('chat')}
        >
          <MessageSquare size={13} />
          Чат
        </button>
        <button
          type="button"
          className={`tab-btn ${tab === 'feed' ? 'active' : ''}`}
          onClick={() => setTab('feed')}
        >
          <Activity size={13} />
          Лента
        </button>
        {mobileOpen && (
          <button
            type="button"
            className="icon-btn"
            onClick={onCloseMobile}
            style={{ position: 'absolute', right: 8, top: 8, width: 26, height: 26, display: 'none' }}
          >
            <X size={14} />
          </button>
        )}
      </div>

      {tab === 'chat' ? (
        <>
          <div className="social-scroll" ref={scrollRef}>
            {chat.length === 0 ? (
              <div style={{ color: 'var(--ink-muted)', fontSize: 12, textAlign: 'center', marginTop: 24 }}>
                Общий чат клуба пуст. Напишите друзьям!
              </div>
            ) : (
              chat.map((m) =>
                m.isSystem ? (
                  <div key={m.id} className="chat-msg system">
                    {m.text}
                  </div>
                ) : (
                  <div key={m.id} className="chat-msg">
                    <div className="chat-msg-head">
                      <span
                        className="avatar-dot"
                        style={{
                          width: 18,
                          height: 18,
                          fontSize: 8,
                          border: 'none',
                          background: m.avatarColor,
                        }}
                      >
                        {initials(m.displayName)}
                      </span>
                      <span className="chat-msg-name" style={{ color: m.avatarColor }}>
                        {m.displayName}
                      </span>
                      <span className="chat-msg-time">{relTime(m.createdAt)}</span>
                    </div>
                    <div style={{ color: 'var(--ink)' }}>{m.text}</div>
                  </div>
                )
              )
            )}
          </div>
          <form className="chat-input-bar" onSubmit={submit}>
            <input
              className="chat-input"
              placeholder="Написать в чат..."
              value={text}
              maxLength={220}
              onChange={(e) => setText(e.target.value)}
            />
            <button
              type="submit"
              className="icon-btn active"
              style={{ width: 36, height: 36, flexShrink: 0 }}
              title="Отправить"
            >
              <Send size={15} />
            </button>
          </form>
        </>
      ) : (
        <div className="social-scroll">
          {feed.length === 0 ? (
            <div style={{ color: 'var(--ink-muted)', fontSize: 12, textAlign: 'center', marginTop: 24 }}>
              Пока нет завершённых раундов
            </div>
          ) : (
            feed.map((f) => {
              const net = f.payout - f.bet;
              const won = f.payout > f.bet;
              return (
                <div key={f.id} className={`feed-row ${f.isBig ? 'big' : ''}`}>
                  <div className="feed-left">
                    <span
                      className="avatar-dot"
                      style={{ width: 26, height: 26, fontSize: 9.5, border: 'none', background: f.avatarColor }}
                    >
                      {initials(f.displayName)}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div className="feed-name">{f.displayName}</div>
                      <div className="feed-sub">
                        {GAME_LABELS[f.game]} · {relTime(f.createdAt)}
                      </div>
                    </div>
                  </div>
                  <div className="feed-right">
                    <div
                      style={{
                        fontWeight: 700,
                        fontSize: 12,
                        color: f.isBig
                          ? 'var(--gold-bright)'
                          : won
                            ? 'var(--accent-bright)'
                            : f.payout === f.bet
                              ? 'var(--ink-secondary)'
                              : 'var(--ink-muted)',
                      }}
                    >
                      {net >= 0 ? `+${fmtCompact(net)}` : fmtCompact(net)} ◈
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--ink-muted)' }}>
                      {f.multiplier.toFixed(2)}×
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
}
