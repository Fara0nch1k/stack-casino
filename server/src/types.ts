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
  balance: number; // active playable balance (tournament if active, otherwise main)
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
  crashPoint: number | null; // revealed only when crashed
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
  value?: number; // 0..36 for straight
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
  minePositions?: number[]; // revealed on bust/cashout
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
  dealerCards: Card[]; // hole card hidden while active
  dealerHidden: boolean;
  playerTotal: number;
  dealerTotal: number;
  canDouble: boolean;
  status: 'idle' | 'playing' | 'blackjack' | 'win' | 'lose' | 'push' | 'bust';
  payout: number;
  serverSeedHash: string;
  serverSeed?: string;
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
