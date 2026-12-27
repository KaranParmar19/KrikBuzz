export type UserRole = 'fan' | 'admin';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye';

export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped';

export type BallEvent = 'dot' | 'run' | 'four' | 'six' | 'wicket' | 'extra';

export type CommentarySource = 'ai' | 'template';

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface BallRuns {
  bat: number;
  extras: number;
  extraType: ExtraType | null;
  total: number;
}

export interface BallWicket {
  kind: WicketKind;
  playerOut: string;
  fielder: string | null;
}

export interface ScoreSnapshot {
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  battingTeam: string;
  target?: number;
  requiredRunRate?: number;
}

export interface BallMessage {
  type: 'ball';
  matchId: string;
  seq: number;
  cycle: number;
  innings: 1 | 2;
  /** 0-based over index (e.g. ball 4.3 has over=4, ball=3). */
  over: number;
  /** 1-based legal ball index within the over (or current count before next legal ball for extras). */
  ball: number;
  legal: boolean;
  batter: string;
  nonStriker: string;
  bowler: string;
  runs: BallRuns;
  wicket: BallWicket | null;
  event: BallEvent;
  freeHit: boolean;
  score: ScoreSnapshot;
  commentary: string | null;
  commentarySource: CommentarySource | null;
  ts: string;
}

/** Raw delivery data without server-assigned seq/score/commentary/ts. */
export interface BallDeliveryInput {
  innings: 1 | 2;
  over: number;
  ball: number;
  legal: boolean;
  batter: string;
  nonStriker: string;
  bowler: string;
  runs: BallRuns;
  wicket: BallWicket | null;
  event: BallEvent;
  freeHit: boolean;
  battingTeam: string;
  target?: number;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
  wides: number;
  noBalls: number;
}

export interface FallOfWicket {
  wicketNumber: number;
  runs: number;
  overs: string;
  playerOut: string;
  dismissal: string;
}

export interface InningsScorecard {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  score: ScoreSnapshot;
  batters: BatterStats[];
  bowlers: BowlerStats[];
  extras: {
    total: number;
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
  };
  fallOfWickets: FallOfWicket[];
  runsByOver: Array<{ over: number; runs: number; wickets: number; pips: string[] }>;
}

export interface MatchSummary {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  teamACode?: string;
  teamBCode?: string;
  series?: string;
  venue?: string;
  formatOvers: number;
  status: string;
  isSimulated: boolean;
  cycle: number;
  latestSeq: number;
  score: ScoreSnapshot | null;
}

export type LiveMatchCategory = 'international' | 'league' | 'domestic' | 'women';

export interface LiveExternalMatch {
  id: string;
  leagueId?: string;
  rawTitle: string;
  teamA: string;
  teamACode?: string;
  teamALogo?: string;
  teamAScore: string | null;
  teamAOvers?: string | null;
  teamABatting: boolean;
  teamB: string;
  teamBCode?: string;
  teamBLogo?: string;
  teamBScore: string | null;
  teamBOvers?: string | null;
  teamBBatting: boolean;
  status: 'live' | 'upcoming';
  statusText?: string;
  series?: string;
  matchTitle?: string;
  venue?: string;
  category?: LiveMatchCategory;
  country?: string;
  groupLabel?: string;
  url: string;
  source: string;
}

export interface LiveBatterRow {
  name: string;
  dismissal: string;
  runs: string;
  balls: string;
  fours: string;
  sixes: string;
  notOut: boolean;
}

export interface LiveBowlerRow {
  name: string;
  overs: string;
  maidens: string;
  runs: string;
  wickets: string;
  economy: string;
}

export interface LivePartnershipRow {
  wicket: string;
  runs: string;
  overs: string;
  batter1: string;
  batter1Runs: string;
  batter2: string;
  batter2Runs: string;
}

export interface LiveCommentaryBall {
  id: string;
  overLabel: string;
  overNumber: number;
  ballNumber: number;
  periodText: string;
  shortText: string;
  text: string;
  runs: number;
  pip: string;
  isFour: boolean;
  isSix: boolean;
  isWicket: boolean;
  batter: string;
  bowler: string;
  scoreText: string;
}

export interface LiveScoreTick {
  ts: string;
  rawTitle: string;
  teamAScore: string | null;
  teamBScore: string | null;
  note: string;
}

export interface LiveExternalMatchDetail {
  match: LiveExternalMatch;
  chatMatchId: string;
  updatedAt: string;
  stale: boolean;
  summary: string;
  matchSubline?: string;
  toss?: string;
  currentRunRate?: number | null;
  thisOverPips: string[];
  wicketsInHand: number | null;
  leadOrTrail: string | null;
  battingTeamLabel?: string;
  bowlingTeamLabel?: string;
  battingNow: LiveBatterRow[];
  bowlingNow: LiveBowlerRow[];
  battingCard: LiveBatterRow[];
  bowlingCard: LiveBowlerRow[];
  partnerships: LivePartnershipRow[];
  recentBalls: LiveCommentaryBall[];
  matchNotes: string[];
  timeline: LiveScoreTick[];
  otherLive: LiveExternalMatch[];
}

export interface LiveScoresResponse {
  source: string;
  updatedAt: string;
  stale: boolean;
  matches: LiveExternalMatch[];
}

export interface PredictionWindow {
  innings: 1 | 2;
  over: number;
  locksWhen: string;
  ballsLeftInCurrentOver: number;
}

export interface MatchDetail extends MatchSummary {
  liveInnings: 1 | 2;
  liveOver: number;
  liveOverStarted: boolean;
  predictionWindow: PredictionWindow | null;
  scorecard: InningsScorecard[];
  thisOver: string[];
  striker: BatterStats | null;
  nonStriker: BatterStats | null;
  currentBowler: BowlerStats | null;
  target: number | null;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exact: number;
  predictions: number;
}

export interface ChatMessageDTO {
  id: number;
  matchId: string;
  user: { id: string; name: string };
  text: string;
  ts: string;
}

export interface InningsSummaryDTO {
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  headline: string;
  highlights: string[];
  source: CommentarySource;
  ts: string;
}

/**
 * WebSocket server-to-client messages.
 * IMPORTANT: Only `type: 'ball'` carries a top-level `seq` field so contract
 * tests filtering by `seq` never confuse non-ball messages.
 */
export type WsHelloMessage = {
  type: 'hello';
  matchId: string;
  latestSeq: number;
  cycle: number;
  score: ScoreSnapshot | null;
  serverTime: string;
};

export type WsCommentaryMessage = {
  type: 'commentary';
  matchId: string;
  ballSeq: number;
  text: string;
  source: CommentarySource;
};

export type WsChatMessage = {
  type: 'chat';
  matchId: string;
  id: number;
  user: { id: string; name: string };
  text: string;
  ts: string;
};

export type WsOverResultMessage = {
  type: 'over_result';
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  runs: number;
  bucket: PredictionBucket;
};

export type WsLeaderboardMessage = {
  type: 'leaderboard';
  matchId: string;
  top: LeaderboardEntry[];
};

export type WsInningsSummaryMessage = {
  type: 'innings_summary';
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  headline: string;
  highlights: string[];
  source: CommentarySource;
  ts: string;
};

export type WsPresenceMessage = {
  type: 'presence';
  matchId: string;
  watching: number;
};

export type WsServerMessage =
  | WsHelloMessage
  | BallMessage
  | WsCommentaryMessage
  | WsChatMessage
  | WsOverResultMessage
  | WsLeaderboardMessage
  | WsInningsSummaryMessage
  | WsPresenceMessage;
