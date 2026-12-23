import React, { useCallback, useEffect, useState } from 'react';
import {
  Bomb,
  CircleDot,
  Crown,
  Dices,
  Disc3,
  Grid3X3,
  Home,
  Layers,
  Package,
  Spade,
  Swords,
  TrendingUp,
  Triangle,
  Trophy,
} from 'lucide-react';
import { api, getTelegramInitData, getTelegramUserUnsafe, getToken, setToken } from './lib/api';
import { isSupabaseMode } from './lib/supabaseBackend';
import { connectSocket, disconnectSocket, getSocket } from './lib/socket';
import { sound } from './lib/audio';
import { fmtChips, formatCountdown, GAME_LABELS } from './lib/format';
import { BrandLogo } from './components/Icons';
import { TopBar } from './components/TopBar';
import { LiveTicker, SocialDrawer } from './components/LiveBar';
import { FairModal, LeaderboardModal, ProfileModal, TipModal } from './components/Modals';
import { ToastLayer, type ToastItem } from './components/ToastLayer';
import { LobbyView } from './games/LobbyView';
import { CrashGame } from './games/CrashGame';
import { RouletteGame } from './games/RouletteGame';
import { DuelsGame } from './games/DuelsGame';
import { MinesGame } from './games/MinesGame';
import { PlinkoGame } from './games/PlinkoGame';
import { BlackjackGame } from './games/BlackjackGame';
import { SlotsGame } from './games/SlotsGame';
import { DiceGame } from './games/DiceGame';
import { TowerGame } from './games/TowerGame';
import { WheelGame } from './games/WheelGame';
import { HiLoGame } from './games/HiLoGame';
import { CasesGame } from './games/CasesGame';
import { KenoGame } from './games/KenoGame';
import { TournamentsView } from './games/TournamentsView';
import { AdminPanel } from './games/AdminPanel';
import type {
  AppConfig,
  BlackjackState,
  ChatMessage,
  CrashSnapshot,
  DuelRoom,
  FeedItem,
  GameId,
  HiLoState,
  MinesState,
  OnlinePlayer,
  PublicUser,
  RouletteSnapshot,
  TowerState,
  TournamentView,
} from './types';

const DEV_PRESETS = ['Алекс', 'Макс', 'Дима', 'Катя'];

export function App() {
  const [appConfig, setAppConfig] = useState<AppConfig>({
    allowDevAuth: true,
    hasTelegramBot: false,
    startingBalance: 10000,
    dailyBonusAmount: 2500,
    dailyBonusHours: 12,
    brokeReloadAmount: 1000,
  });
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [devName, setDevName] = useState('');
  const [authError, setAuthError] = useState('');

  const [game, setGame] = useState<GameId>('lobby');
  const [online, setOnline] = useState<OnlinePlayer[]>([]);
  const [crash, setCrash] = useState<CrashSnapshot | null>(null);
  const [crashTick, setCrashTick] = useState<{
    roundId: number;
    multiplier: number;
    elapsedMs: number;
    localTs: number;
  } | null>(null);
  const [roulette, setRoulette] = useState<RouletteSnapshot | null>(null);
  const [duels, setDuels] = useState<DuelRoom[]>([]);
  const [tournaments, setTournaments] = useState<TournamentView[]>([]);
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [minesState, setMinesState] = useState<MinesState | null>(null);
  const [bjState, setBjState] = useState<BlackjackState | null>(null);
  const [towerState, setTowerState] = useState<TowerState | null>(null);
  const [hiloState, setHiloState] = useState<HiLoState | null>(null);
  const [hudNow, setHudNow] = useState(Date.now());

  const [soundEnabled, setSoundEnabled] = useState(sound.enabled);
  const [socialOpen, setSocialOpen] = useState(false);
  const [modal, setModal] = useState<'leaderboard' | 'profile' | 'fair' | 'admin' | null>(null);
  const [tipTarget, setTipTarget] = useState<PublicUser | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const isInTelegram = Boolean(getTelegramInitData());

  const notify = useCallback((text: string, kind: ToastItem['kind'] = 'win', sub?: string) => {
    const id = `${Date.now()}_${Math.random()}`;
    setToasts((prev) => [...prev.slice(-3), { id, text, kind, sub }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  // Configure Telegram WebApp chrome
  useEffect(() => {
    const wa = window.Telegram?.WebApp;
    if (wa) {
      wa.ready();
      wa.expand();
      wa.setHeaderColor?.('#0B0E13');
      wa.setBackgroundColor?.('#0B0E13');
    }
  }, []);

  // Initial auth check
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const cfgPromise = api.getConfig().then((cfg) => {
          if (active) setAppConfig(cfg);
          return cfg;
        });

        // Wait briefly for Telegram WebApp SDK if opened inside Telegram
        let initData = getTelegramInitData();
        let tgUser = getTelegramUserUnsafe();
        for (let i = 0; i < 6 && !initData && !tgUser; i++) {
          await new Promise((r) => setTimeout(r, 100));
          initData = getTelegramInitData();
          tgUser = getTelegramUserUnsafe();
        }

        if (initData || tgUser) {
          const [auth] = await Promise.all([api.authTelegram(initData || 'unsafe'), cfgPromise]);
          setToken(auth.token);
          if (isSupabaseMode) {
            if (active) setUser(auth.user);
          } else {
            const me = await api.getMe();
            if (active) {
              setUser(me.user);
              setMinesState(me.minesState);
              setBjState(me.blackjackState);
              setTowerState(me.towerState);
              setHiloState(me.hiloState);
            }
          }
        } else {
          await cfgPromise;
          if (getToken()) {
            try {
              const me = await api.getMe();
              if (active) {
                setUser(me.user);
                setMinesState(me.minesState);
                setBjState(me.blackjackState);
                setTowerState(me.towerState);
                setHiloState(me.hiloState);
              }
            } catch {
              setToken(null);
            }
          }
        }
      } catch (e) {
        if (active) setAuthError((e as Error).message);
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Socket.IO connection & real-time sync
  useEffect(() => {
    if (!user?.id) return;
    const sock = connectSocket();

    sock.on('sync:init', (payload: {
      user: PublicUser;
      crash: CrashSnapshot;
      roulette: RouletteSnapshot;
      duels: DuelRoom[];
      tournaments: TournamentView[];
      feed: FeedItem[];
      chat: ChatMessage[];
    }) => {
      if (payload.user) setUser(payload.user);
      setCrash(payload.crash);
      setRoulette(payload.roulette);
      setDuels(payload.duels);
      setTournaments(payload.tournaments ?? []);
      setFeed(payload.feed);
      setChat(payload.chat);
    });

    sock.on('presence:update', (list: OnlinePlayer[]) => setOnline(list));
    sock.on('user:update', (u: PublicUser) => setUser(u));
    sock.on('crash:state', (s: CrashSnapshot) => setCrash(s));
    sock.on('crash:tick', (t: { roundId: number; multiplier: number; elapsedMs: number }) =>
      setCrashTick({ ...t, localTs: Date.now() })
    );
    sock.on('roulette:state', (s: RouletteSnapshot) => setRoulette(s));
    sock.on('duels:update', (rooms: DuelRoom[]) => setDuels(rooms));
    sock.on('tournaments:update', (list: TournamentView[]) => setTournaments(list));
    sock.on('chat:cleared', () => setChat([]));
    sock.on('toast:tournament_end', (t: TournamentView) => {
      const winner = t.participants[0];
      sound.bigWin();
      notify(
        `Финал: «${t.title}»`,
        'gold',
        winner ? `Победил ${winner.displayName} (${winner.profit >= 0 ? '+' : ''}${fmtChips(winner.profit)} ◈)` : undefined
      );
    });
    sock.on('feed:item', (item: FeedItem) =>
      setFeed((prev) => [item, ...prev.filter((p) => p.id !== item.id)].slice(0, 45))
    );
    sock.on('chat:message', (msg: ChatMessage) =>
      setChat((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev.slice(-79), msg]))
    );
    sock.on('toast:bigwin', (item: FeedItem) => {
      notify(
        `${item.displayName} занёс +${fmtChips(item.payout - item.bet)} ◈`,
        'gold',
        `${GAME_LABELS[item.game]} · ${item.multiplier.toFixed(2)}×`
      );
    });
    sock.on('toast:duel', (duel: DuelRoom) => {
      if (duel.creatorId !== user.id) {
        notify(`${duel.creatorName} создал дуэль`, 'duel', `Ставка ${fmtChips(duel.amount)} ◈`);
      }
    });
    sock.on('toast:tip', (tip: { fromName: string; amount: number; note?: string }) => {
      sound.cashout();
      notify(`Получен перевод +${fmtChips(tip.amount)} ◈`, 'gold', `От ${tip.fromName}${tip.note ? `: ${tip.note}` : ''}`);
    });

    return () => {
      disconnectSocket();
    };
  }, [user?.id, notify]);

  // Announce active game for live friends presence & reset scroll position (only on game/account change, NOT every balance tick!)
  const stageRef = React.useRef<HTMLElement>(null);
  const userId = user?.id ?? null;
  useEffect(() => {
    const sock = getSocket();
    if (sock && userId) sock.emit('presence:game', game);
    stageRef.current?.scrollTo({ top: 0 });
  }, [game, userId]);

  const loginDev = async (name: string) => {
    const clean = name.trim();
    if (clean.length < 2) {
      setAuthError('Минимум 2 символа');
      return;
    }
    setAuthError('');
    try {
      const auth = await api.authDev(clean);
      setToken(auth.token);
      const me = await api.getMe();
      setUser(me.user);
      setMinesState(me.minesState);
      setBjState(me.blackjackState);
      setTowerState(me.towerState);
      setHiloState(me.hiloState);
    } catch (e) {
      setAuthError((e as Error).message);
    }
  };

  const switchAccount = () => {
    disconnectSocket();
    setToken(null);
    setUser(null);
    setModal(null);
    setGame('lobby');
  };

  const sendChat = (text: string) => {
    getSocket()?.emit('chat:send', text, (r: { ok: boolean; error?: string }) => {
      if (!r.ok) notify(r.error || 'Не отправлено', 'error');
    });
  };

  useEffect(() => {
    if (!user?.activeTournamentId) return;
    const t = setInterval(() => setHudNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [user?.activeTournamentId]);

  if (booting) {
    return (
      <div className="auth-screen">
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}>
          <BrandLogo size={44} />
          <span className="brand-wordmark" style={{ fontSize: 18 }}>STACK</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 11, marginBottom: 14 }}>
            <BrandLogo size={34} />
            <div>
              <div className="brand-wordmark" style={{ fontSize: 19 }}>STACK</div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Закрытый клуб для друзей</div>
            </div>
          </div>

          {appConfig.allowDevAuth ? (
            <>
              <p style={{ fontSize: 13, color: 'var(--ink-secondary)', margin: '0 0 16px', lineHeight: 1.5 }}>
                Вы открыли приложение в браузере (вне Telegram). Выберите ник — чтобы проверить синхронизацию,
                просто откройте вторую вкладку под другим именем.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 14 }}>
                {DEV_PRESETS.map((n) => (
                  <button
                    key={n}
                    type="button"
                    className="preset-btn"
                    style={{ padding: '8px 4px', fontFamily: 'var(--font-sans)' }}
                    onClick={() => loginDev(n)}
                  >
                    {n}
                  </button>
                ))}
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void loginDev(devName);
                }}
                style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
              >
                <input
                  className="chat-input"
                  style={{ width: '100%', padding: '11px 13px', fontSize: 14 }}
                  placeholder="Или свой ник..."
                  maxLength={22}
                  value={devName}
                  onChange={(e) => setDevName(e.target.value)}
                />
                {authError && <div style={{ color: 'var(--danger-bright)', fontSize: 12 }}>{authError}</div>}
                <button type="submit" className="btn-primary">
                  Войти в клуб
                </button>
              </form>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p style={{ fontSize: 13, color: 'var(--ink-secondary)', margin: 0, lineHeight: 1.5 }}>
                {authError
                  ? 'Не удалось автоматически войти через Telegram:'
                  : 'Откройте это приложение внутри Telegram-бота, чтобы войти под своим аккаунтом.'}
              </p>
              {authError && (
                <div style={{ color: 'var(--danger-bright)', fontSize: 12, padding: '8px 10px', borderRadius: 8, background: 'var(--danger-dim)', border: '1px solid rgba(225,29,72,0.35)' }}>
                  {authError}
                </div>
              )}
              <button
                type="button"
                className="btn-primary"
                onClick={() => window.location.reload()}
              >
                Повторить вход
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const bonusReady = Date.now() >= user.lastBonusAt + appConfig.dailyBonusHours * 3600 * 1000;
  const openDuelsCount = duels.filter((d) => d.status === 'open').length;
  const activeTournamentsCount = tournaments.filter((t) => t.status === 'running' || t.status === 'lobby').length;
  const myActiveTournament = user.activeTournamentId
    ? tournaments.find((t) => t.id === user.activeTournamentId && t.status === 'running') ?? null
    : null;
  const myTRank = myActiveTournament
    ? [...myActiveTournament.participants]
        .sort((a, b) => b.balance - a.balance || b.wagered - a.wagered)
        .findIndex((p) => p.userId === user.id) + 1
    : 0;
  const myTProfit = myActiveTournament
    ? (myActiveTournament.participants.find((p) => p.userId === user.id)?.profit ?? 0)
    : 0;

  const navSections: Array<{
    title: string;
    items: Array<{ id: GameId; label: string; icon: React.ReactNode; badge?: string; gold?: boolean }>;
  }> = [
    {
      title: 'Live столы',
      items: [
        { id: 'lobby', label: 'Лобби', icon: <Home size={15} className="nav-icon" /> },
        {
          id: 'tournaments',
          label: 'Турниры',
          icon: <Trophy size={15} className="nav-icon" />,
          badge: activeTournamentsCount > 0 ? String(activeTournamentsCount) : '15м',
          gold: true,
        },
        {
          id: 'crash',
          label: 'Crash',
          icon: <TrendingUp size={15} className="nav-icon" />,
          badge: crash?.phase === 'flying' ? `${crash.multiplier.toFixed(1)}×` : undefined,
        },
        { id: 'roulette', label: 'Рулетка', icon: <CircleDot size={15} className="nav-icon" /> },
        {
          id: 'duels',
          label: 'Дуэли 1v1',
          icon: <Swords size={15} className="nav-icon" />,
          badge: openDuelsCount > 0 ? String(openDuelsCount) : undefined,
          gold: true,
        },
      ],
    },
    {
      title: 'Быстрые',
      items: [
        { id: 'tower', label: 'Башня', icon: <Layers size={15} className="nav-icon" />, badge: 'NEW', gold: true },
        { id: 'wheel', label: 'Колесо', icon: <Disc3 size={15} className="nav-icon" />, badge: 'NEW', gold: true },
        { id: 'mines', label: 'Сапёр', icon: <Bomb size={15} className="nav-icon" /> },
        { id: 'plinko', label: 'Plinko', icon: <Triangle size={15} className="nav-icon" /> },
        { id: 'keno', label: 'Кено 40', icon: <Grid3X3 size={15} className="nav-icon" /> },
        { id: 'dice', label: 'Кости', icon: <Dices size={15} className="nav-icon" /> },
      ],
    },
    {
      title: 'Карты и кейсы',
      items: [
        { id: 'cases', label: 'Кейсы', icon: <Package size={15} className="nav-icon" />, badge: '100×', gold: true },
        { id: 'hilo', label: 'Hi-Lo', icon: <TrendingUp size={15} className="nav-icon" /> },
        { id: 'blackjack', label: 'Блэкджек', icon: <Spade size={15} className="nav-icon" /> },
        { id: 'slots', label: 'Слоты 5×3', icon: <Crown size={15} className="nav-icon" /> },
      ],
    },
  ];

  return (
    <div className="app-shell">
      <TopBar
        user={user}
        online={online}
        bonusReady={bonusReady}
        soundEnabled={soundEnabled}
        socialOpen={socialOpen}
        showAdminButton={Boolean(user.isAdmin || appConfig.adminPinEnabled)}
        onToggleSound={() => setSoundEnabled(sound.toggle())}
        onOpenLobby={() => setGame('lobby')}
        onOpenProfile={() => setModal('profile')}
        onOpenLeaderboard={() => setModal('leaderboard')}
        onOpenAdmin={() => setModal('admin')}
        onToggleSocial={() => setSocialOpen((v) => !v)}
      />

      <LiveTicker feed={feed} />

      {myActiveTournament && (
        <div
          style={{
            flexShrink: 0,
            padding: '6px 14px',
            background: 'linear-gradient(90deg, rgba(212,168,83,0.16), rgba(16,185,129,0.10))',
            borderBottom: '1px solid rgba(212,168,83,0.38)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            fontSize: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="live-pulse" />
            <strong style={{ color: 'var(--gold-bright)' }}>{myActiveTournament.title}</strong>
            <span className="mono" style={{ fontWeight: 700 }}>
              {formatCountdown(Math.max(0, (myActiveTournament.endsAt ?? 0) - hudNow))}
            </span>
            <span style={{ color: 'var(--ink-secondary)' }}>
              Место <strong className="mono">#{myTRank}/{myActiveTournament.participants.length}</strong>
            </span>
            <span
              className="mono"
              style={{ fontWeight: 700, color: myTProfit >= 0 ? 'var(--accent-bright)' : 'var(--danger-bright)' }}
            >
              {myTProfit >= 0 ? '+' : ''}
              {fmtChips(myTProfit)} ◈
            </span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className="preset-btn"
              style={{ padding: '3px 9px' }}
              onClick={() => setGame('tournaments')}
            >
              Таблица
            </button>
            <button
              type="button"
              className="preset-btn"
              style={{ padding: '3px 9px' }}
              onClick={() => {
                void api.switchTournamentWallet(null).then((r) => setUser(r.user));
              }}
            >
              Осн. счёт
            </button>
          </div>
        </div>
      )}

      <div className="app-body">
        <nav className="side-nav" aria-label="Игры">
          {navSections.map((sec) => (
            <React.Fragment key={sec.title}>
              <div className="nav-section-label">{sec.title}</div>
              {sec.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${game === item.id ? 'active' : ''}`}
                  style={{ padding: '8px 11px' }}
                  onClick={() => setGame(item.id)}
                >
                  {item.icon}
                  <span>{item.label}</span>
                  {item.badge && <span className={`nav-badge ${item.gold ? 'gold' : ''}`}>{item.badge}</span>}
                </button>
              ))}
            </React.Fragment>
          ))}
        </nav>

        <main className="main-stage" ref={stageRef}>
          {game === 'lobby' && (
            <LobbyView
              user={user}
              online={online}
              crash={crash}
              roulette={roulette}
              duels={duels}
              onSelectGame={setGame}
            />
          )}
          {game === 'crash' && (
            <CrashGame
              user={user}
              snapshot={crash}
              liveTick={crashTick}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'roulette' && (
            <RouletteGame
              user={user}
              snapshot={roulette}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'duels' && (
            <DuelsGame
              user={user}
              rooms={duels}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'mines' && (
            <MinesGame
              user={user}
              initialState={minesState}
              onUserUpdate={setUser}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'plinko' && (
            <PlinkoGame
              user={user}
              onUserUpdate={setUser}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'blackjack' && (
            <BlackjackGame
              user={user}
              initialState={bjState}
              onUserUpdate={setUser}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'slots' && (
            <SlotsGame
              user={user}
              onUserUpdate={setUser}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'dice' && (
            <DiceGame
              user={user}
              onUserUpdate={setUser}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'tower' && (
            <TowerGame
              user={user}
              initialState={towerState}
              onUserUpdate={setUser}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'wheel' && (
            <WheelGame
              user={user}
              onUserUpdate={setUser}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'hilo' && (
            <HiLoGame
              user={user}
              initialState={hiloState}
              onUserUpdate={setUser}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'cases' && (
            <CasesGame
              user={user}
              onUserUpdate={setUser}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'keno' && (
            <KenoGame
              user={user}
              onUserUpdate={setUser}
              onNotify={notify}
              onOpenFair={() => setModal('fair')}
            />
          )}
          {game === 'tournaments' && (
            <TournamentsView
              user={user}
              tournaments={tournaments}
              onUserUpdate={setUser}
              onNotify={notify}
              onGoPlay={() => setGame('lobby')}
            />
          )}
        </main>

        <SocialDrawer
          feed={feed}
          chat={chat}
          mobileOpen={socialOpen}
          onCloseMobile={() => setSocialOpen(false)}
          onSendChat={sendChat}
        />
      </div>

      {/* Mobile bottom bar */}
      <nav className="mobile-nav" aria-label="Навигация">
        {(
          [
            ['lobby', 'Лобби', <Home key="h" size={18} />],
            ['tournaments', 'Турниры', <Trophy key="t" size={18} />],
            ['crash', 'Crash', <TrendingUp key="c" size={18} />],
            ['roulette', 'Рулетка', <CircleDot key="r" size={18} />],
            ['duels', 'Дуэли', <Swords key="d" size={18} />],
          ] as const
        ).map(([id, label, icon]) => (
          <button
            key={id}
            type="button"
            className={`mobile-nav-btn ${game === id ? 'active' : ''}`}
            onClick={() => setGame(id)}
          >
            {icon}
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Modals */}
      {modal === 'leaderboard' && (
        <LeaderboardModal
          me={user}
          online={online}
          onClose={() => setModal(null)}
          onSendTip={(target) => {
            setModal(null);
            setTipTarget(target);
          }}
        />
      )}
      {modal === 'profile' && (
        <ProfileModal
          user={user}
          appConfig={appConfig}
          onClose={() => setModal(null)}
          onUserUpdate={setUser}
          onNotify={notify}
          onSwitchAccount={switchAccount}
          onOpenFair={() => setModal('fair')}
          canSwitchAccount={!isInTelegram && appConfig.allowDevAuth}
        />
      )}
      {modal === 'fair' && <FairModal onClose={() => setModal(null)} />}
      {modal === 'admin' && (
        <AdminPanel
          me={user}
          onClose={() => setModal(null)}
          onNotify={notify}
        />
      )}
      {tipTarget && (
        <TipModal
          target={tipTarget}
          balance={user.balance}
          onClose={() => setTipTarget(null)}
          onSuccess={(updatedUser, amt) => {
            setUser(updatedUser);
            notify(`Переведено ${fmtChips(amt)} ◈ → ${tipTarget.displayName}`, 'win');
            setTipTarget(null);
          }}
        />
      )}

      <ToastLayer toasts={toasts} />
    </div>
  );
}
export default App;
