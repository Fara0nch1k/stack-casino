import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Trophy } from 'lucide-react';
import { fmtChips } from '../lib/format';
import type { CrashSnapshot, DuelRoom, GameId, OnlinePlayer, PublicUser, RouletteSnapshot } from '../types';

type Category = 'all' | 'live' | 'fast' | 'cards';

function CardArt({ id }: { id: GameId }) {
  switch (id) {
    case 'crash':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #0b2420 0%, #0b0f16 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            <defs>
              <linearGradient id="cg2" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#10B981" stopOpacity="0.4" />
                <stop offset="100%" stopColor="#10B981" stopOpacity="0" />
              </linearGradient>
            </defs>
            <g stroke="rgba(255,255,255,0.05)" strokeWidth="1">
              <line x1="0" y1="30" x2="260" y2="30" />
              <line x1="0" y1="60" x2="260" y2="60" />
              <line x1="0" y1="90" x2="260" y2="90" />
            </g>
            <path d="M 16 104 Q 115 96, 170 60 T 226 20 L 226 104 Z" fill="url(#cg2)" />
            <path d="M 16 104 Q 115 96, 170 60 T 226 20" stroke="#34D399" strokeWidth="3" fill="none" strokeLinecap="round" />
            <polygon points="234,15 217,19 224,23 224,31" fill="#F8FAFC" stroke="#34D399" strokeWidth="1.2" />
            <text x="22" y="40" fill="#EEF2F7" fontSize="22" fontWeight="800" fontFamily="JetBrains Mono, monospace">
              4.28×
            </text>
          </svg>
        </div>
      );
    case 'roulette':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #0b3428 0%, #0d1118 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            <g transform="translate(130, 74)">
              <circle r="60" fill="#1e130c" stroke="#D4A853" strokeWidth="2.8" />
              {Array.from({ length: 18 }).map((_, i) => {
                const a1 = (i * 20 * Math.PI) / 180;
                const a2 = ((i + 1) * 20 * Math.PI) / 180;
                const fill = i === 0 ? '#047857' : i % 2 === 0 ? '#991B1B' : '#1E2430';
                return (
                  <path
                    key={i}
                    d={`M 0 0 L ${Math.cos(a1) * 51} ${Math.sin(a1) * 51} A 51 51 0 0 1 ${Math.cos(a2) * 51} ${Math.sin(a2) * 51} Z`}
                    fill={fill}
                    stroke="rgba(212,168,83,0.45)"
                    strokeWidth="0.9"
                  />
                );
              })}
              <circle r="24" fill="#141821" stroke="#D4A853" strokeWidth="2.2" />
              <line x1="-14" y1="0" x2="14" y2="0" stroke="#D4A853" strokeWidth="2.4" />
              <line x1="0" y1="-14" x2="0" y2="14" stroke="#D4A853" strokeWidth="2.4" />
              <circle cx="30" cy="-24" r="4.2" fill="#F8FAFC" />
            </g>
          </svg>
        </div>
      );
    case 'duels':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #271d0f 0%, #0d1016 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            <circle cx="96" cy="59" r="32" fill="#D4A853" fillOpacity="0.22" stroke="#E9C472" strokeWidth="2.5" />
            <text x="96" y="64" textAnchor="middle" fill="#E9C472" fontSize="13" fontWeight="800" fontFamily="JetBrains Mono, monospace">ОР</text>
            <circle cx="164" cy="59" r="32" fill="#64748B" fillOpacity="0.22" stroke="#CBD5E1" strokeWidth="2.5" />
            <text x="164" y="64" textAnchor="middle" fill="#E2E8F0" fontSize="13" fontWeight="800" fontFamily="JetBrains Mono, monospace">РЕ</text>
            <circle cx="130" cy="59" r="14" fill="#0B0E13" stroke="rgba(233,196,114,0.45)" />
            <text x="130" y="63" textAnchor="middle" fill="#F8FAFC" fontSize="10" fontWeight="800" fontFamily="JetBrains Mono, monospace">VS</text>
          </svg>
        </div>
      );
    case 'tower':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #102420 0%, #0c1017 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            {[0, 1, 2, 3].map((row) =>
              [0, 1, 2].map((col) => {
                const x = 84 + col * 32;
                const y = 88 - row * 22;
                const safe = (row === 0 && col === 1) || (row === 1 && col === 2) || (row === 2 && col === 0);
                const cur = row === 3;
                return (
                  <rect
                    key={`${row}-${col}`}
                    x={x}
                    y={y}
                    width="26"
                    height="17"
                    rx="4"
                    fill={safe ? 'rgba(16,185,129,0.28)' : cur ? 'rgba(212,168,83,0.16)' : '#1C2432'}
                    stroke={safe ? '#34D399' : cur ? '#E9C472' : 'rgba(255,255,255,0.1)'}
                    strokeWidth="1.3"
                  />
                );
              })
            )}
          </svg>
        </div>
      );
    case 'wheel':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #211b12 0%, #0d1016 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            <g transform="translate(130, 62)">
              <circle r="44" fill="#181c24" stroke="#E9C472" strokeWidth="3" />
              {['#10B981', '#222A38', '#D4A853', '#222A38', '#E11D48', '#222A38', '#0F766E', '#222A38'].map((col, i) => {
                const a1 = (i * 45 * Math.PI) / 180;
                const a2 = ((i + 1) * 45 * Math.PI) / 180;
                return (
                  <path
                    key={i}
                    d={`M 0 0 L ${Math.cos(a1) * 40} ${Math.sin(a1) * 40} A 40 40 0 0 1 ${Math.cos(a2) * 40} ${Math.sin(a2) * 40} Z`}
                    fill={col}
                    stroke="rgba(255,255,255,0.14)"
                    strokeWidth="0.9"
                  />
                );
              })}
              <circle r="16" fill="#0e1219" stroke="#D4A853" strokeWidth="2" />
              <text y="4" textAnchor="middle" fill="#E9C472" fontSize="9" fontWeight="800" fontFamily="JetBrains Mono, monospace">50×</text>
            </g>
            <polygon points="130,22 124,10 136,10" fill="#E9C472" />
          </svg>
        </div>
      );
    case 'hilo':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #0b392e 0%, #0a1714 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            <g transform="translate(104, 22)">
              <rect width="52" height="74" rx="7" fill="#F5F5F0" stroke="#CBD5E1" />
              <text x="10" y="24" fill="#111827" fontSize="18" fontWeight="800" fontFamily="JetBrains Mono, monospace">7</text>
              <text x="26" y="54" textAnchor="middle" fill="#111827" fontSize="24">♠</text>
            </g>
            <polygon points="82,48 72,62 92,62" fill="#34D399" />
            <polygon points="178,70 168,56 188,56" fill="#FB7185" />
          </svg>
        </div>
      );
    case 'cases':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #251d10 0%, #0c1016 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            <rect x="30" y="31" width="54" height="56" rx="8" fill="#1a212f" stroke="#10B981" strokeWidth="1.6" />
            <rect x="102" y="25" width="56" height="68" rx="9" fill="rgba(212,168,83,0.18)" stroke="#E9C472" strokeWidth="2.2" />
            <rect x="176" y="31" width="54" height="56" rx="8" fill="#1a212f" stroke="#C084FC" strokeWidth="1.6" />
            <line x1="130" y1="16" x2="130" y2="102" stroke="#E9C472" strokeWidth="2.2" />
            <text x="130" y="65" textAnchor="middle" fill="#E9C472" fontSize="14" fontWeight="800" fontFamily="JetBrains Mono, monospace">100×</text>
          </svg>
        </div>
      );
    case 'keno':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #131c30 0%, #0d1016 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            {[0, 1, 2, 3, 4].map((c) =>
              [0, 1, 2].map((r) => {
                const x = 58 + c * 30;
                const y = 21 + r * 27;
                const hit = (c === 1 && r === 1) || (c === 3 && r === 0) || (c === 2 && r === 2);
                const pick = (c === 0 && r === 1) || (c === 4 && r === 2);
                return (
                  <rect
                    key={`${c}-${r}`}
                    x={x}
                    y={y}
                    width="24"
                    height="21"
                    rx="5"
                    fill={hit ? '#D4A853' : pick ? '#1d3452' : '#1b2230'}
                    stroke={hit ? '#FEF3C7' : pick ? '#60A5FA' : 'rgba(255,255,255,0.08)'}
                    strokeWidth="1.2"
                  />
                );
              })
            )}
          </svg>
        </div>
      );
    case 'mines':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #121d24 0%, #0e1218 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            {[0, 1, 2, 3].map((c) =>
              [0, 1, 2].map((r) => {
                const x = 66 + c * 33;
                const y = 14 + r * 32;
                const isGem = (c === 1 && r === 1) || (c === 2 && r === 0) || (c === 0 && r === 2);
                const isBomb = c === 2 && r === 2;
                return (
                  <g key={`${c}-${r}`}>
                    <rect
                      x={x} y={y} width="26" height="26" rx="6"
                      fill={isGem ? 'rgba(16,185,129,0.22)' : isBomb ? 'rgba(225,29,72,0.24)' : '#1C2432'}
                      stroke={isGem ? '#34D399' : isBomb ? '#FB7185' : 'rgba(255,255,255,0.09)'}
                      strokeWidth="1.4"
                    />
                    {isGem && <path d={`M ${x + 13} ${y + 6} L ${x + 20} ${y + 13} L ${x + 13} ${y + 20} L ${x + 6} ${y + 13} Z`} fill="#34D399" />}
                    {isBomb && <circle cx={x + 13} cy={y + 13} r="5.5" fill="#FB7185" />}
                  </g>
                );
              })
            )}
          </svg>
        </div>
      );
    case 'plinko':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #131826 0%, #0d1016 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            {[0, 1, 2, 3, 4].map((row) =>
              Array.from({ length: row + 3 }).map((_, i) => {
                const count = row + 3;
                return <circle key={`${row}-${i}`} cx={130 + (i - (count - 1) / 2) * 20} cy={20 + row * 18} r="2.6" fill="rgba(255,255,255,0.34)" />;
              })
            )}
            <circle cx="140" cy="48" r="5" fill="#E9C472" />
            <circle cx="118" cy="68" r="5" fill="#34D399" />
            {[['#E11D48', '29×'], ['#D97706', '4×'], ['#059669', '1.5'], ['#334155', '0.3'], ['#059669', '1.5'], ['#D97706', '4×'], ['#E11D48', '29×']].map(([col, txt], i) => (
              <g key={i}>
                <rect x={60 + i * 20.5} y={96} width="18" height="14" rx="3" fill={col} fillOpacity="0.86" />
                <text x={69 + i * 20.5} y={106} textAnchor="middle" fill="#fff" fontSize="6.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">{txt}</text>
              </g>
            ))}
          </svg>
        </div>
      );
    case 'blackjack':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #0b3c30 0%, #091815 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            <g transform="translate(106, 20) rotate(-11)">
              <rect width="52" height="76" rx="6" fill="#F5F5F0" stroke="#CBD5E1" />
              <text x="8" y="20" fill="#111827" fontSize="15" fontWeight="800" fontFamily="JetBrains Mono, monospace">A</text>
              <text x="26" y="52" textAnchor="middle" fill="#111827" fontSize="24">♠</text>
            </g>
            <g transform="translate(128, 22) rotate(10)">
              <rect width="52" height="76" rx="6" fill="#F8F8F4" stroke="#CBD5E1" />
              <text x="8" y="20" fill="#BE123C" fontSize="15" fontWeight="800" fontFamily="JetBrains Mono, monospace">K</text>
              <path d="M 26 30 L 35 42 L 26 54 L 17 42 Z" fill="#BE123C" />
            </g>
          </svg>
        </div>
      );
    case 'slots':
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #211b10 0%, #0d1016 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            {[0, 1, 2].map((i) => (
              <g key={i} transform={`translate(${64 + i * 46}, 26)`}>
                <rect width="40" height="66" rx="7" fill="#151B26" stroke="rgba(212,168,83,0.52)" strokeWidth="1.5" />
                <text x="20" y="45" textAnchor="middle" fill="#E9C472" fontSize="34" fontWeight="800" fontFamily="JetBrains Mono, monospace">7</text>
              </g>
            ))}
            <line x1="50" y1="59" x2="210" y2="59" stroke="#E9C472" strokeWidth="1.8" strokeOpacity="0.6" />
          </svg>
        </div>
      );
    default:
      return (
        <div className="game-card-art" style={{ background: 'linear-gradient(150deg, #121c19 0%, #0e1118 100%)' }}>
          <svg viewBox="0 0 260 118" style={{ width: '100%', height: '100%' }}>
            <rect x="34" y="54" width="192" height="12" rx="6" fill="#E11D48" fillOpacity="0.58" />
            <rect x="108" y="54" width="118" height="12" rx="6" fill="#10B981" />
            <rect x="98" y="45" width="18" height="30" rx="4" fill="#F1F5F9" />
            <text x="158" y="38" fill="#34D399" fontSize="14" fontWeight="800" fontFamily="JetBrains Mono, monospace">64.28</text>
          </svg>
        </div>
      );
  }
}

export function LobbyView({
  user,
  online,
  crash,
  roulette,
  duels,
  onSelectGame,
}: {
  user: PublicUser;
  online: OnlinePlayer[];
  crash: CrashSnapshot | null;
  roulette: RouletteSnapshot | null;
  duels: DuelRoom[];
  onSelectGame: (g: GameId) => void;
}) {
  const [now, setNow] = useState(Date.now());
  const [cat, setCat] = useState<Category>('all');
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  const openDuels = duels.filter((d) => d.status === 'open').length;
  const rltLeft = roulette ? Math.max(0, Math.ceil((roulette.phaseEndsAt - now) / 1000)) : 0;

  const cards: Array<{
    id: GameId;
    name: string;
    desc: string;
    badge: string;
    cat: Category;
    badgeKind?: 'live' | 'gold';
  }> = [
    {
      id: 'crash',
      name: 'Crash',
      desc: 'Общий график в реальном времени с авто-выводом и метками друзей.',
      badge: crash?.phase === 'flying' ? `${crash.multiplier.toFixed(2)}× LIVE` : crash?.phase === 'crashed' ? `КРАШ ${crash.crashPoint?.toFixed(2)}×` : 'СТАВКИ',
      badgeKind: crash?.phase === 'flying' ? 'live' : undefined,
      cat: 'live',
    },
    {
      id: 'roulette',
      name: 'Рулетка',
      desc: 'Европейское колесо с общим таймером и фишками друзей на столе.',
      badge: roulette?.phase === 'betting' ? `СТАРТ ${rltLeft}с` : roulette?.phase === 'spinning' ? 'КРУТИТСЯ' : 'ИТОГ',
      badgeKind: 'live',
      cat: 'live',
    },
    {
      id: 'duels',
      name: 'PvP Дуэли',
      desc: 'Монетка 1v1 против друзей без комиссии. Банк 2× победителю.',
      badge: openDuels > 0 ? `${openDuels} ОТКРЫТО` : 'PVP 1v1',
      badgeKind: openDuels > 0 ? 'gold' : undefined,
      cat: 'live',
    },
    {
      id: 'tower',
      name: 'Башня',
      desc: 'Поднимайся по этажам от 1 до 9 и удваивай ставку на каждом шаге.',
      badge: 'NEW',
      badgeKind: 'gold',
      cat: 'fast',
    },
    {
      id: 'wheel',
      name: 'Колесо фортуны',
      desc: '10/20/30/50 секторов с физикой язычка и множителем до 48.5×.',
      badge: 'NEW',
      badgeKind: 'gold',
      cat: 'fast',
    },
    {
      id: 'cases',
      name: 'Кейсы',
      desc: '4 клубных сейфа с рулеткой открытия и дропами до 100×.',
      badge: 'ДО 100×',
      badgeKind: 'gold',
      cat: 'cards',
    },
    {
      id: 'hilo',
      name: 'Hi-Lo',
      desc: 'Угадывай следующую карту выше или ниже — строй длинную серию.',
      badge: 'NEW',
      badgeKind: 'live',
      cat: 'cards',
    },
    {
      id: 'keno',
      name: 'Кено 40',
      desc: 'Выбери до 10 чисел на доске 8×5 и лови золотые шары до 1200×.',
      badge: 'ДО 1200×',
      badgeKind: 'gold',
      cat: 'fast',
    },
    {
      id: 'mines',
      name: 'Сапёр',
      desc: 'От 1 до 24 мин на поле 5×5 с гибким выходом на любом ходу.',
      badge: '5×5',
      cat: 'fast',
    },
    {
      id: 'plinko',
      name: 'Plinko',
      desc: 'Физическая доска с шариками, следами и общими бросками друзей.',
      badge: 'ДО 420×',
      badgeKind: 'gold',
      cat: 'fast',
    },
    {
      id: 'blackjack',
      name: 'Блэкджек',
      desc: 'Классическое сукно 21 против дилера. Выплата 3:2 за натуральный BJ.',
      badge: 'СТОЛ 21',
      cat: 'cards',
    },
    {
      id: 'slots',
      name: 'Слоты 5×3',
      desc: '10 линий выплат со световыми лучами и геометрическими символами.',
      badge: '10 ЛИНИЙ',
      cat: 'cards',
    },
    {
      id: 'dice',
      name: 'Кости',
      desc: 'Мгновенный ползунок шанса 2%–98% для быстрых серий.',
      badge: 'МГНОВЕННО',
      cat: 'fast',
    },
  ];

  const visible = cat === 'all' ? cards : cards.filter((c) => c.cat === cat);
  const profit = user.won - user.wagered;

  return (
    <div>
      <section className="lobby-hero">
        <div>
          <h1 className="lobby-hero-title">Закрытый клуб STACK</h1>
          <p className="lobby-hero-sub">
            13 игр, синхронизированные столы, живой чат, дуэли 1 на 1 и честная SHA-256 верификация каждого раунда.
          </p>
        </div>
        <div className="lobby-stats">
          <div className="stat-chip">
            <div className="stat-chip-lbl">Баланс</div>
            <div className="stat-chip-val">
              {fmtChips(user.balance)} <span className="chip-glyph">◈</span>
            </div>
          </div>
          <div className="stat-chip">
            <div className="stat-chip-lbl">Профит</div>
            <div className="stat-chip-val" style={{ color: profit >= 0 ? 'var(--accent-bright)' : 'var(--danger-bright)' }}>
              {profit >= 0 ? '+' : ''}
              {fmtChips(profit)}
            </div>
          </div>
          <div className="stat-chip">
            <div className="stat-chip-lbl">В клубе</div>
            <div className="stat-chip-val" style={{ color: 'var(--gold-bright)' }}>
              {Math.max(1, online.length)}
            </div>
          </div>
          <button
            type="button"
            className="btn-gold"
            style={{ width: 'auto', padding: '10px 16px', fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 7, alignSelf: 'stretch' }}
            onClick={() => onSelectGame('tournaments')}
          >
            <Trophy size={15} />
            Турниры
          </button>
        </div>
      </section>

      <div className="lobby-filters">
        {(
          [
            ['all', `Все игры · ${cards.length}`],
            ['live', 'Live столы · 3'],
            ['fast', 'Быстрые · 6'],
            ['cards', 'Карты и кейсы · 4'],
          ] as const
        ).map(([k, lbl]) => (
          <button key={k} type="button" className={`filter-pill ${cat === k ? 'active' : ''}`} onClick={() => setCat(k)}>
            {lbl}
          </button>
        ))}
      </div>

      <div className="games-grid">
        {visible.map((c) => {
          const playersHere = online.filter((p) => p.currentGame === c.id).length;
          return (
            <button key={c.id} type="button" className="game-card" onClick={() => onSelectGame(c.id)}>
              <CardArt id={c.id} />
              <span className={`game-card-badge ${c.badgeKind ?? ''}`}>{c.badge}</span>
              <div className="game-card-body">
                <div className="game-card-name">
                  <span>{c.name}</span>
                  <ArrowUpRight size={15} color="var(--ink-muted)" />
                </div>
                <div className="game-card-desc">{c.desc}</div>
                {playersHere > 0 && (
                  <div style={{ marginTop: 8, display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 10.5, color: 'var(--accent-bright)' }}>
                    <span className="live-pulse" style={{ width: 5, height: 5 }} />
                    {playersHere} в игре
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
