export type GameId =
  | 'lobby'
  | 'crash'
  | 'roulette'
  | 'duels'
  | 'mines'
  | 'plinko'
  | 'blackjack'
  | 'slots'
  | 'dice'
  | 'tower'
  | 'wheel'
  | 'hilo'
  | 'cases'
  | 'keno'
  | 'tournaments';

export interface PublicUser {
  id: string;
  tgId: string | null;
  username: string;
  displayName: string;
  avatarColor: string;
  balance: number;
  mainBalance: number;
  activeTournamentId: string | null;
  tournamentBalance: number | null;
  wagered: number;
  won: number;
  gamesPlayed: number;
  biggestWin: number;
  biggestMult: number;
  lastBonusAt: number;
  lastSeenAt: number;
  createdAt: number;
  isBanned: boolean;
  isMuted: boolean;
  isAdmin: boolean;
}

export interface TournamentParticipant {
  tournamentId: string;
  userId: string;
  displayName: string;
  avatarColor: string;
  balance: number;
  profit: number;
  wagered: number;
  won: number;
  gamesPlayed: number;
  biggestWin: number;
  rank: number | null;
  prizeWon: number;
  joinedAt: number;
}

export interface TournamentView {
  id: string;
  title: string;
  hostId: string;
  hostName: string;
  durationSec: number;
  startBank: number;
  buyIn: number;
  prizePool: number;
  status: 'lobby' | 'running' | 'finished' | 'cancelled';
  startedAt: number | null;
  endsAt: number | null;
  createdAt: number;
  participants: TournamentParticipant[];
}

export interface AdminLogEntry {
  id: string;
  actor: string;
  action: string;
  target: string;
  details: string;
  createdAt: number;
}

export interface EconomySettings {
  startingBalance: number;
  dailyBonusAmount: number;
  dailyBonusHours: number;
  brokeReloadAmount: number;
}

export interface AdminOverview {
  summary: {
    totalUsers: number;
    totalBalance: number;
    totalWagered: number;
    totalBets: number;
    bannedCount: number;
  };
  onlineCount: number;
  onlineIds: string[];
  users: PublicUser[];
  tournaments: TournamentView[];
  economy: EconomySettings;
  logs: AdminLogEntry[];
}

export interface OnlinePlayer {
  id: string;
  displayName: string;
  username: string;
  avatarColor: string;
  balance: number;
  currentGame: GameId;
}

export interface FeedItem {
  id: string;
  userId: string;
  displayName: string;
  avatarColor: string;
  game: GameId;
  bet: number;
  payout: number;
  multiplier: number;
  isBig: boolean;
  meta?: string;
  createdAt: number;
}

export interface ChatMessage {
  id: string;
  userId: string;
  displayName: string;
  avatarColor: string;
  text: string;
  isSystem?: boolean;
  createdAt: number;
}

export interface CrashPlayerBet {
  userId: string;
  displayName: string;
  avatarColor: string;
  amount: number;
  autoCashout: number | null;
  cashedOutAt: number | null;
  payout: number;
}

export interface CrashHistoryItem {
  roundId: number;
  crashPoint: number;
  serverSeedHash: string;
  serverSeed: string;
  endedAt: number;
}

export interface CrashSnapshot {
  roundId: number;
  phase: 'waiting' | 'flying' | 'crashed';
  multiplier: number;
  crashPoint: number | null;
  startsAt: number;
  elapsedMs: number;
  serverSeedHash: string;
  lastServerSeed: string | null;
  bets: CrashPlayerBet[];
  history: CrashHistoryItem[];
}

export type RouletteBetType =
  | 'red'
  | 'black'
  | 'green'
  | 'even'
  | 'odd'
  | 'low'
  | 'high'
  | 'dozen1'
  | 'dozen2'
  | 'dozen3'
  | 'col1'
  | 'col2'
  | 'col3'
  | 'straight';

export interface RouletteBetEntry {
  id: string;
  userId: string;
  displayName: string;
  avatarColor: string;
  type: RouletteBetType;
  value?: number;
  amount: number;
  payout?: number;
}

export interface RouletteHistoryItem {
  roundId: number;
  number: number;
  color: 'red' | 'black' | 'green';
  serverSeedHash: string;
  serverSeed: string;
  endedAt: number;
}

export interface RouletteSnapshot {
  roundId: number;
  phase: 'betting' | 'spinning' | 'result';
  phaseEndsAt: number;
  phaseDurationMs: number;
  resultNumber: number | null;
  resultColor: 'red' | 'black' | 'green' | null;
  serverSeedHash: string;
  lastServerSeed: string | null;
  bets: RouletteBetEntry[];
  history: RouletteHistoryItem[];
  spinSeed: number;
}

export interface DuelRoom {
  id: string;
  creatorId: string;
  creatorName: string;
  creatorColor: string;
  creatorSide: 'heads' | 'tails';
  amount: number;
  status: 'open' | 'flipping' | 'done' | 'cancelled';
  opponentId: string | null;
  opponentName: string | null;
  opponentColor: string | null;
  resultSide: 'heads' | 'tails' | null;
  winnerId: string | null;
  winnerName: string | null;
  serverSeedHash: string;
  serverSeed: string | null;
  createdAt: number;
  resolvedAt: number | null;
  flipStartsAt: number | null;
}

export interface Card {
  suit: 'S' | 'H' | 'D' | 'C';
  rank: 'A' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '10' | 'J' | 'Q' | 'K';
}

export interface MinesState {
  active: boolean;
  gameId: string | null;
  bet: number;
  minesCount: number;
  revealed: number[];
  minePositions?: number[];
  currentMultiplier: number;
  nextMultiplier: number;
  potentialPayout: number;
  serverSeedHash: string;
  serverSeed?: string;
  status: 'idle' | 'playing' | 'won' | 'lost';
  payout: number;
}

export interface BlackjackState {
  active: boolean;
  bet: number;
  playerCards: Card[];
  dealerCards: Card[];
  dealerHidden: boolean;
  playerTotal: number;
  dealerTotal: number;
  canDouble: boolean;
  status: 'idle' | 'playing' | 'blackjack' | 'win' | 'lose' | 'push' | 'bust';
  payout: number;
  serverSeedHash: string;
  serverSeed?: string;
}

export type PlinkoRisk = 'low' | 'medium' | 'high';
export type PlinkoRows = 8 | 12 | 16;

export interface PlinkoDropResult {
  id: string;
  userId: string;
  displayName: string;
  avatarColor: string;
  bet: number;
  rows: PlinkoRows;
  risk: PlinkoRisk;
  path: number[];
  bucket: number;
  multiplier: number;
  payout: number;
  serverSeedHash: string;
  serverSeed: string;
}

export type SlotSymbol = 'seven' | 'crown' | 'diamond' | 'spade' | 'bell' | 'bar' | 'cherry';

export interface SlotSpinResult {
  id: string;
  grid: SlotSymbol[][];
  winningLines: Array<{
    lineIndex: number;
    symbol: SlotSymbol;
    count: number;
    payout: number;
    rows: number[];
  }>;
  bet: number;
  payout: number;
  multiplier: number;
  serverSeedHash: string;
  serverSeed: string;
}

export interface DiceRollResult {
  id: string;
  roll: number;
  target: number;
  direction: 'over' | 'under';
  winChance: number;
  won: boolean;
  bet: number;
  payout: number;
  multiplier: number;
  serverSeedHash: string;
  serverSeed: string;
}

export type TowerDifficulty = 'easy' | 'medium' | 'hard' | 'insane';

export interface TowerState {
  active: boolean;
  gameId: string | null;
  bet: number;
  difficulty: TowerDifficulty;
  cols: number;
  rows: number;
  currentRow: number;
  picks: number[];
  traps?: number[][];
  currentMultiplier: number;
  nextMultiplier: number;
  potentialPayout: number;
  status: 'idle' | 'playing' | 'won' | 'lost';
  payout: number;
  serverSeedHash: string;
  serverSeed?: string;
}

export type WheelRisk = 'low' | 'medium' | 'high';
export type WheelSegments = 10 | 20 | 30 | 50;

export interface WheelSpinResult {
  id: string;
  segments: WheelSegments;
  risk: WheelRisk;
  multipliers: number[];
  index: number;
  multiplier: number;
  bet: number;
  payout: number;
  serverSeedHash: string;
  serverSeed: string;
}

export interface HiLoState {
  active: boolean;
  gameId: string | null;
  bet: number;
  currentCard: Card | null;
  history: Card[];
  multiplier: number;
  potentialPayout: number;
  higherMult: number;
  lowerMult: number;
  higherChance: number;
  lowerChance: number;
  status: 'idle' | 'playing' | 'won' | 'lost';
  payout: number;
  serverSeedHash: string;
  serverSeed?: string;
}

export type CaseId = 'bronze' | 'emerald' | 'obsidian' | 'crown';
export type CaseRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export interface CaseDropDef {
  id: string;
  label: string;
  rarity: CaseRarity;
  mult: number;
  weight: number;
}

export interface CaseDefinition {
  id: CaseId;
  name: string;
  price: number;
  accent: string;
  drops: CaseDropDef[];
}

export interface CaseOpenResult {
  id: string;
  caseId: CaseId;
  caseName: string;
  price: number;
  winner: CaseDropDef;
  payout: number;
  strip: CaseDropDef[];
  winIndex: number;
  serverSeedHash: string;
  serverSeed: string;
}

export type KenoRisk = 'low' | 'medium' | 'high';

export interface KenoResult {
  id: string;
  picks: number[];
  drawn: number[];
  hits: number[];
  risk: KenoRisk;
  multiplier: number;
  bet: number;
  payout: number;
  serverSeedHash: string;
  serverSeed: string;
}

export interface FairRecord {
  id: string;
  game: GameId;
  roundRef: string;
  serverSeedHash: string;
  serverSeed: string;
  clientSeed: string;
  nonce: number;
  outcome: string;
  createdAt: number;
}

export interface AppConfig {
  allowDevAuth: boolean;
  hasTelegramBot: boolean;
  adminPinEnabled?: boolean;
  startingBalance: number;
  dailyBonusAmount: number;
  dailyBonusHours: number;
  brokeReloadAmount: number;
}

declare global {
  interface Window {
    Telegram?: {
      WebApp?: {
        initData: string;
        initDataUnsafe?: {
          user?: {
            id: number;
            first_name?: string;
            last_name?: string;
            username?: string;
          };
        };
        ready: () => void;
        expand: () => void;
        setHeaderColor?: (color: string) => void;
        setBackgroundColor?: (color: string) => void;
        onEvent?: (eventType: string, callback: () => void) => void;
        offEvent?: (eventType: string, callback: () => void) => void;
        HapticFeedback?: {
          impactOccurred: (style: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft') => void;
          notificationOccurred: (type: 'error' | 'success' | 'warning') => void;
        };
      };
    };
  }
}
