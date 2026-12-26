export type UserRole = 'fan' | 'admin';
export type MatchStatus = 'live' | 'innings_break' | 'completed';
export type ExtraType = 'none' | 'wide' | 'noball' | 'bye' | 'legbye';
export type PredictionBucket = '0-5' | '6-10' | '11+';
export type ConnectionState = 'connecting' | 'replaying' | 'live' | 'reconnecting' | 'offline';
export type MotionMode = 'broadcast' | 'crisp' | 'reduced';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface MatchSummary {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: MatchStatus;
  cycleId: number;
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  maxOvers: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: string;
  target: number | null;
  currentOver: number;
  nextPredictableOver: number;
  lastSeq: number;
}

export interface BallRecord {
  id: string;
  matchId: string;
  cycleId: number;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  isLegal: boolean;
  batter: string;
  bowler: string;
  runsBatter: number;
  extras: number;
  totalRuns: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
  commentary: string | null;
  commentarySource?: 'ai' | 'fallback' | null;
  createdAt: string;
}

export interface PredictionRecord {
  id: string;
  matchId: string;
  cycleId: number;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  actualRuns: number | null;
  points: number | null;
  scoredAt: string | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  userId: string;
  name: string;
  totalPoints: number;
  exactHits: number;
  adjacentHits: number;
  predictionsCount: number;
}

export interface ChatMessageRecord {
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

export interface BatterStats {
  innings: number;
  batter: string;
  runs: number;
  ballsFaced: number;
  fours: number;
  sixes: number;
  strikeRate: string;
  isOut: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  innings: number;
  bowler: string;
  legalBalls: number;
  overs: string;
  runsConceded: number;
  wickets: number;
  economy: string;
  wides: number;
  noBalls: number;
}

export interface OverRunSummary {
  innings: number;
  over: number;
  runs: number;
  wickets: number;
}

export interface MatchStatsSnapshot {
  matchId: string;
  cycleId: number;
  title: string;
  teamA: string;
  teamB: string;
  battingTeam: string;
  bowlingTeam: string;
  innings: number;
  scoreboard: {
    runs: number;
    wickets: number;
    overs: string;
    runRate: string;
    innings: number;
    target: number | null;
    requiredRuns: number | null;
    remainingLegalBalls: number | null;
    requiredRunRate: string | null;
  };
  batting: BatterStats[];
  bowling: BowlerStats[];
  topScorer: BatterStats | null;
  overallTopScorer: BatterStats | null;
  bestBowler: BowlerStats | null;
  lastWicket: {
    innings: number;
    over: number;
    ballInOver: number;
    batter: string;
    bowler: string;
    wicketType: string | null;
  } | null;
  currentBatters: string[];
  recentBalls: Array<{
    seq: number;
    over: number;
    ballInOver: number;
    batter: string;
    bowler: string;
    runsBatter: number;
    extras: number;
    extraType: ExtraType;
    totalRuns: number;
    isWicket: boolean;
    wicketType: string | null;
  }>;
  extrasBreakdown: {
    total: number;
    wides: number;
    noballs: number;
    byes: number;
    legbyes: number;
  };
  overByOverRuns: OverRunSummary[];
}

export interface InningsSummaryEvent {
  type: 'innings_summary';
  innings: number;
  highlights: [string, string, string];
}

export type WsServerEvent =
  | {
      type: 'snapshot';
      match: MatchSummary;
      recentBalls: BallRecord[];
      recentChat: ChatMessageRecord[];
      leaderboard: LeaderboardEntry[];
      stats: MatchStatsSnapshot;
      inningsSummaries: Array<{ innings: number; highlights: [string, string, string] }>;
    }
  | {
      type: 'ball';
      seq: number;
      innings: number;
      over: number;
      ballNumber: number;
      batter: string;
      bowler: string;
      batterRuns: number;
      extras: number;
      totalRuns: number;
      isLegal: boolean;
      wicket: boolean;
      score: {
        runs: number;
        wickets: number;
        overs: string;
        runRate: string;
      };
      ball: BallRecord;
      match: MatchSummary;
      stats: MatchStatsSnapshot;
      emittedAt: number;
    }
  | {
      type: 'commentary';
      seq: number;
      commentary: string;
      source: 'ai' | 'fallback';
    }
  | {
      type: 'chat';
      id: string;
      matchId: string;
      userId: string;
      userName: string;
      text: string;
      createdAt: string;
    }
  | {
      type: 'leaderboard_update';
      matchId: string;
      cycleId: number;
      leaderboard: LeaderboardEntry[];
    }
  | InningsSummaryEvent
  | {
      type: 'match_reset';
      cycleId: number;
      lastSeq: number;
      match: MatchSummary;
      stats: MatchStatsSnapshot;
    }
  | {
      type: 'error';
      code: string;
      message: string;
    };

export interface SimulateDeliveryPayload {
  runsBatter?: number;
  extraType?: ExtraType;
  extras?: number;
  isWicket?: boolean;
  wicketType?: string;
  batter?: string;
  bowler?: string;
}

export type RecommendationCategory = 'prediction' | 'strategy' | 'player' | 'match';
export type RecommendationConfidence = 'High' | 'Medium' | 'Low';

export interface AiRecommendationItem {
  title: string;
  category: RecommendationCategory;
  confidence: RecommendationConfidence;
  reason: string;
}

export interface AiRecommendTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiRecommendResponse {
  reply: string;
  recommendations: AiRecommendationItem[];
  source: 'ai';
}

