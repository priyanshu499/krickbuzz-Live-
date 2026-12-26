import type {
  BallRecord,
  BatterStats,
  BowlerStats,
  ExtraType,
  MatchStatsSnapshot,
  MatchSummary,
  OverRunSummary,
  PredictionBucket,
} from '../src/types/krikbuzz';

export const TEAM_LINEUPS: Record<string, { batters: string[]; bowlers: string[] }> = {
  India: {
    batters: [
      'R. Sharma',
      'Y. Jaiswal',
      'V. Kohli',
      'S. Yadav',
      'H. Pandya',
      'R. Pant',
      'R. Jadeja',
      'A. Patel',
      'K. Yadav',
      'J. Bumrah',
      'M. Siraj',
    ],
    bowlers: ['J. Bumrah', 'M. Siraj', 'A. Patel', 'K. Yadav', 'H. Pandya', 'R. Jadeja'],
  },
  Australia: {
    batters: [
      'T. Head',
      'D. Warner',
      'M. Marsh',
      'G. Maxwell',
      'M. Stoinis',
      'T. David',
      'M. Wade',
      'P. Cummins',
      'M. Starc',
      'A. Zampa',
      'J. Hazlewood',
    ],
    bowlers: ['M. Starc', 'P. Cummins', 'J. Hazlewood', 'A. Zampa', 'G. Maxwell', 'M. Stoinis'],
  },
};

export function isLegalDelivery(extraType: ExtraType): boolean {
  return extraType !== 'wide' && extraType !== 'noball';
}

export function formatOvers(legalBalls: number): string {
  const safeBalls = Math.max(0, Math.floor(legalBalls));
  return `${Math.floor(safeBalls / 6)}.${safeBalls % 6}`;
}

export function formatRunRate(runs: number, legalBalls: number): string {
  if (legalBalls <= 0) return '0.00';
  return (runs / (legalBalls / 6)).toFixed(2);
}

export function getCurrentOver(legalBalls: number): number {
  return Math.floor(Math.max(0, legalBalls) / 6) + 1;
}

export function getNextPredictableOver(legalBalls: number, maxOvers = 20): number {
  const next = Math.floor(Math.max(0, legalBalls) / 6) + 2;
  return Math.min(next, maxOvers);
}

export function mapRunsToBucket(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

const BUCKET_INDEX: Record<PredictionBucket, number> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export function scorePrediction(predicted: PredictionBucket, actualRuns: number): number {
  const actualBucket = mapRunsToBucket(actualRuns);
  const diff = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actualBucket]);
  if (diff === 0) return 10;
  if (diff === 1) return 3;
  return 0;
}

export function isPredictionOverUnlocked(
  matchInnings: number,
  matchLegalBalls: number,
  targetInnings: number,
  targetOver: number,
  maxOvers = 20
): boolean {
  if (targetOver < 1 || targetOver > maxOvers) return false;
  if (targetInnings < matchInnings) return false;
  if (targetInnings > matchInnings) return true;
  // Over has not started iff legalBalls < (targetOver - 1) * 6
  return matchLegalBalls < (targetOver - 1) * 6;
}

export function toMatchSummary(row: {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  status: 'live' | 'innings_break' | 'completed';
  cycleId: number;
  innings: number;
  battingTeam: string;
  bowlingTeam: string;
  maxOvers: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  lastSeq: number;
}): MatchSummary {
  return {
    id: row.id,
    title: row.title,
    teamA: row.teamA,
    teamB: row.teamB,
    status: row.status,
    cycleId: row.cycleId,
    innings: row.innings,
    battingTeam: row.battingTeam,
    bowlingTeam: row.bowlingTeam,
    maxOvers: row.maxOvers,
    runs: row.runs,
    wickets: row.wickets,
    legalBalls: row.legalBalls,
    overs: formatOvers(row.legalBalls),
    runRate: formatRunRate(row.runs, row.legalBalls),
    target: row.target,
    currentOver: Math.min(getCurrentOver(row.legalBalls), row.maxOvers),
    nextPredictableOver: getNextPredictableOver(row.legalBalls, row.maxOvers),
    lastSeq: row.lastSeq,
  };
}

/**
 * Pure sliding-window rate limiter (default: max 5 requests per 10,000ms per userId).
 */
export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly buckets = new Map<string, number[]>();

  constructor(maxRequests = 5, windowMs = 10_000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
    const cutoff = now - this.windowMs;
    const prev = this.buckets.get(key) ?? [];
    const recent = prev.filter((ts) => ts > cutoff);

    if (recent.length >= this.maxRequests) {
      const oldest = recent[0];
      const retryAfterMs = Math.max(1000, oldest + this.windowMs - now);
      this.buckets.set(key, recent);
      return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
    }

    recent.push(now);
    this.buckets.set(key, recent);

    // Opportunistic pruning when map grows
    if (this.buckets.size > 500) {
      for (const [k, list] of this.buckets.entries()) {
        const filtered = list.filter((ts) => ts > cutoff);
        if (filtered.length === 0) this.buckets.delete(k);
        else this.buckets.set(k, filtered);
      }
    }

    return { allowed: true, retryAfterSec: 0 };
  }
}

const MODERATION_PATTERNS: Array<{ regex: RegExp; reason: string }> = [
  { regex: /\b(kill yourself|kys|die in a fire|murder you|bomb threat)\b/i, reason: 'Threat or self-harm language detected.' },
  { regex: /\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|bastard\w*|cunt\w*|motherfuck\w*|dickhead\w*)\b/i, reason: 'Profanity is not allowed in live fan chat.' },
  { regex: /\b(nigger|faggot|retard|spic|kike)\b/i, reason: 'Hate speech or slurs are strictly prohibited.' },
  { regex: /\b(scam link|free crypto|whatsapp me for fix|match fixing link)\b/i, reason: 'Spam or suspicious promotional message blocked.' },
];

export function checkDeterministicModeration(text: string): { allowed: boolean; reason?: string } {
  const normalized = text.replace(/\s+/g, ' ').trim();
  for (const rule of MODERATION_PATTERNS) {
    if (rule.regex.test(normalized)) {
      return { allowed: false, reason: rule.reason };
    }
  }
  return { allowed: true };
}

export function buildDeterministicCommentary(ball: {
  over: number;
  ballInOver: number;
  batter: string;
  bowler: string;
  runsBatter: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
}): string {
  const label = `${ball.over - 1}.${ball.ballInOver}`;
  if (ball.isWicket) {
    const how = ball.wicketType ?? 'out';
    const who = ball.dismissedBatter ?? ball.batter;
    return `${label} WICKET! ${who} is dismissed (${how}) off ${ball.bowler}.`;
  }
  if (ball.extraType === 'wide') {
    return `${label} Wide bowled by ${ball.bowler}, ${ball.extras} extra added to the total.`;
  }
  if (ball.extraType === 'noball') {
    return `${label} No-ball from ${ball.bowler}; ${ball.runsBatter + ball.extras} total runs added.`;
  }
  if (ball.extraType === 'bye' || ball.extraType === 'legbye') {
    return `${label} ${ball.extras} ${ball.extraType === 'bye' ? 'bye' : 'leg-bye'} taken off ${ball.bowler}.`;
  }
  if (ball.runsBatter === 6) {
    return `${label} SIX! ${ball.batter} launches ${ball.bowler} cleanly over the rope.`;
  }
  if (ball.runsBatter === 4) {
    return `${label} FOUR! Crisp boundary struck by ${ball.batter} off ${ball.bowler}.`;
  }
  if (ball.runsBatter === 0) {
    return `${label} Dot ball. ${ball.bowler} keeps it tight to ${ball.batter}.`;
  }
  const unit = ball.runsBatter === 1 ? 'run' : 'runs';
  return `${label} ${ball.batter} works ${ball.bowler} for ${ball.runsBatter} ${unit}.`;
}

/**
 * Pure, deterministic match stats aggregator used for scoreboard analytics and
 * strictly grounded "Ask the Match" LLM context (never let an LLM count raw balls!).
 */
export function buildMatchStatsSnapshot(
  match: MatchSummary,
  cycleBalls: BallRecord[]
): MatchStatsSnapshot {
  const batterMap = new Map<string, BatterStats>();
  const bowlerMap = new Map<string, BowlerStats>();
  const overMap = new Map<string, OverRunSummary>();
  const extras = { total: 0, wides: 0, noballs: 0, byes: 0, legbyes: 0 };

  let lastWicket: MatchStatsSnapshot['lastWicket'] = null;
  const currentInningsActiveBatters: string[] = [];
  const currentInningsOutBatters = new Set<string>();

  for (const ball of cycleBalls) {
    // Extras breakdown (current innings)
    if (ball.innings === match.innings) {
      extras.total += ball.extras;
      if (ball.extraType === 'wide') extras.wides += ball.extras;
      else if (ball.extraType === 'noball') extras.noballs += ball.extras;
      else if (ball.extraType === 'bye') extras.byes += ball.extras;
      else if (ball.extraType === 'legbye') extras.legbyes += ball.extras;

      if (!currentInningsActiveBatters.includes(ball.batter)) {
        currentInningsActiveBatters.push(ball.batter);
      }
      if (ball.isWicket) {
        currentInningsOutBatters.add(ball.dismissedBatter ?? ball.batter);
      }
    }

    // Batter stats keyed by (innings, batter)
    const batKey = `${ball.innings}:${ball.batter}`;
    let bat = batterMap.get(batKey);
    if (!bat) {
      bat = {
        innings: ball.innings,
        batter: ball.batter,
        runs: 0,
        ballsFaced: 0,
        fours: 0,
        sixes: 0,
        strikeRate: '0.0',
        isOut: false,
        dismissal: null,
      };
      batterMap.set(batKey, bat);
    }

    bat.runs += ball.runsBatter;
    // Wides do NOT count as a ball faced by the batter
    if (ball.extraType !== 'wide') {
      bat.ballsFaced += 1;
    }
    if (ball.runsBatter === 4) bat.fours += 1;
    if (ball.runsBatter === 6) bat.sixes += 1;
    bat.strikeRate = bat.ballsFaced > 0 ? ((bat.runs / bat.ballsFaced) * 100).toFixed(1) : '0.0';

    if (ball.isWicket) {
      const dismissedName = ball.dismissedBatter ?? ball.batter;
      const dismissedKey = `${ball.innings}:${dismissedName}`;
      let dismissedBat = batterMap.get(dismissedKey);
      if (!dismissedBat) {
        dismissedBat = {
          innings: ball.innings,
          batter: dismissedName,
          runs: 0,
          ballsFaced: 0,
          fours: 0,
          sixes: 0,
          strikeRate: '0.0',
          isOut: true,
          dismissal: ball.wicketType ?? 'out',
        };
        batterMap.set(dismissedKey, dismissedBat);
      } else {
        dismissedBat.isOut = true;
        dismissedBat.dismissal = ball.wicketType ?? 'out';
      }

      lastWicket = {
        innings: ball.innings,
        over: ball.over,
        ballInOver: ball.ballInOver,
        batter: dismissedName,
        bowler: ball.bowler,
        wicketType: ball.wicketType,
      };
    }

    // Bowler stats keyed by (innings, bowler)
    const bowlKey = `${ball.innings}:${ball.bowler}`;
    let bowl = bowlerMap.get(bowlKey);
    if (!bowl) {
      bowl = {
        innings: ball.innings,
        bowler: ball.bowler,
        legalBalls: 0,
        overs: '0.0',
        runsConceded: 0,
        wickets: 0,
        economy: '0.00',
        wides: 0,
        noBalls: 0,
      };
      bowlerMap.set(bowlKey, bowl);
    }

    if (ball.isLegal) {
      bowl.legalBalls += 1;
    }
    // Byes & legbyes are NOT charged to bowler's runs conceded
    if (ball.extraType === 'none') {
      bowl.runsConceded += ball.runsBatter;
    } else if (ball.extraType === 'wide') {
      bowl.runsConceded += ball.extras;
      bowl.wides += 1;
    } else if (ball.extraType === 'noball') {
      bowl.runsConceded += ball.runsBatter + ball.extras;
      bowl.noBalls += 1;
    }
    // Run-outs are NOT credited to the bowler
    if (ball.isWicket && ball.wicketType?.toLowerCase() !== 'run out') {
      bowl.wickets += 1;
    }
    bowl.overs = formatOvers(bowl.legalBalls);
    bowl.economy = formatRunRate(bowl.runsConceded, bowl.legalBalls);

    // Over-by-over summary
    const overKey = `${ball.innings}:${ball.over}`;
    let ov = overMap.get(overKey);
    if (!ov) {
      ov = { innings: ball.innings, over: ball.over, runs: 0, wickets: 0 };
      overMap.set(overKey, ov);
    }
    ov.runs += ball.totalRuns;
    if (ball.isWicket) ov.wickets += 1;
  }

  const batting = Array.from(batterMap.values());
  const bowling = Array.from(bowlerMap.values());
  const currentBatting = batting.filter((b) => b.innings === match.innings);
  const currentBowling = bowling.filter((b) => b.innings === match.innings);

  const sortBatters = (a: BatterStats, b: BatterStats) =>
    b.runs - a.runs || a.ballsFaced - b.ballsFaced || a.batter.localeCompare(b.batter);

  const sortBowlers = (a: BowlerStats, b: BowlerStats) =>
    b.wickets - a.wickets ||
    Number(a.economy) - Number(b.economy) ||
    a.bowler.localeCompare(b.bowler);

  const topScorer = [...currentBatting].sort(sortBatters)[0] ?? null;
  const overallTopScorer = [...batting].sort(sortBatters)[0] ?? null;
  const bestBowler = [...currentBowling].sort(sortBowlers)[0] ?? null;

  const remainingLegalBalls =
    match.innings === 2 && match.target !== null
      ? Math.max(0, match.maxOvers * 6 - match.legalBalls)
      : null;
  const requiredRuns =
    match.innings === 2 && match.target !== null
      ? Math.max(0, match.target - match.runs)
      : null;
  const requiredRunRate =
    remainingLegalBalls !== null && requiredRuns !== null && remainingLegalBalls > 0
      ? (requiredRuns / (remainingLegalBalls / 6)).toFixed(2)
      : null;

  const notOutBatters = currentInningsActiveBatters.filter(
    (name) => !currentInningsOutBatters.has(name)
  );
  const fallbackTeam = TEAM_LINEUPS[match.battingTeam]?.batters ?? ['Batter 1', 'Batter 2'];
  const currentBatters =
    notOutBatters.length >= 2
      ? notOutBatters.slice(-2)
      : [...notOutBatters, ...fallbackTeam.filter((n) => !currentInningsOutBatters.has(n) && !notOutBatters.includes(n))].slice(0, 2);

  return {
    matchId: match.id,
    cycleId: match.cycleId,
    title: match.title,
    teamA: match.teamA,
    teamB: match.teamB,
    battingTeam: match.battingTeam,
    bowlingTeam: match.bowlingTeam,
    innings: match.innings,
    scoreboard: {
      runs: match.runs,
      wickets: match.wickets,
      overs: match.overs,
      runRate: match.runRate,
      innings: match.innings,
      target: match.target,
      requiredRuns,
      remainingLegalBalls,
      requiredRunRate,
    },
    batting,
    bowling,
    topScorer,
    overallTopScorer,
    bestBowler,
    lastWicket,
    currentBatters,
    recentBalls: cycleBalls.slice(-12).map((b) => ({
      seq: b.seq,
      over: b.over,
      ballInOver: b.ballInOver,
      batter: b.batter,
      bowler: b.bowler,
      runsBatter: b.runsBatter,
      extras: b.extras,
      extraType: b.extraType,
      totalRuns: b.totalRuns,
      isWicket: b.isWicket,
      wicketType: b.wicketType,
    })),
    extrasBreakdown: extras,
    overByOverRuns: Array.from(overMap.values()).sort(
      (a, b) => a.innings - b.innings || a.over - b.over
    ),
  };
}

export function buildDeterministicInningsHighlights(
  snapshot: MatchStatsSnapshot,
  inningsNum: number
): [string, string, string] {
  const topBat = snapshot.batting
    .filter((b) => b.innings === inningsNum)
    .sort((a, b) => b.runs - a.runs)[0];
  const topBowl = snapshot.bowling
    .filter((b) => b.innings === inningsNum)
    .sort((a, b) => b.wickets - a.wickets || Number(a.economy) - Number(b.economy))[0];
  const h1 = `${snapshot.battingTeam} posted ${snapshot.scoreboard.runs}/${snapshot.scoreboard.wickets} in ${snapshot.scoreboard.overs} overs (RR ${snapshot.scoreboard.runRate}).`;
  const h2 = topBat
    ? `${topBat.batter} led with ${topBat.runs} off ${topBat.ballsFaced} balls (${topBat.fours} fours, ${topBat.sixes} sixes).`
    : 'Balanced batting contributions across the order.';
  const h3 = topBowl
    ? `${topBowl.bowler} returned figures of ${topBowl.wickets}/${topBowl.runsConceded} in ${topBowl.overs} overs.`
    : 'Economical spells across the bowling attack.';
  return [h1, h2, h3];
}

export interface GeneratedDelivery {
  batter: string;
  bowler: string;
  runsBatter: number;
  extras: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: string | null;
  dismissedBatter: string | null;
}

const WICKET_TYPES = ['caught', 'bowled', 'lbw', 'caught behind', 'run out'];

export function generateWeightedDelivery(params: {
  battingTeam: string;
  bowlingTeam: string;
  legalBalls: number;
  wickets: number;
  recentBatters: string[];
  rng?: () => number;
}): GeneratedDelivery {
  const rand = params.rng ?? Math.random;
  const batLineup = TEAM_LINEUPS[params.battingTeam]?.batters ?? TEAM_LINEUPS.India.batters;
  const bowlLineup = TEAM_LINEUPS[params.bowlingTeam]?.bowlers ?? TEAM_LINEUPS.Australia.bowlers;

  const overIdx = Math.floor(params.legalBalls / 6);
  const bowler = bowlLineup[overIdx % bowlLineup.length];

  const strikerPool =
    params.recentBatters.length > 0
      ? params.recentBatters
      : [batLineup[Math.min(params.wickets, batLineup.length - 1)]];
  const batter = strikerPool[Math.floor(rand() * strikerPool.length)] ?? batLineup[0];

  const roll = rand();
  let extraType: ExtraType = 'none';
  let extras = 0;
  let runsBatter = 0;
  let isWicket = false;
  let wicketType: string | null = null;
  let dismissedBatter: string | null = null;

  if (roll < 0.05) {
    extraType = 'wide';
    extras = 1;
  } else if (roll < 0.08) {
    extraType = 'noball';
    extras = 1;
    runsBatter = rand() < 0.35 ? 4 : rand() < 0.5 ? 1 : 0;
  } else if (roll < 0.11) {
    extraType = rand() < 0.5 ? 'bye' : 'legbye';
    extras = rand() < 0.7 ? 1 : 2;
  } else if (roll < 0.175) {
    isWicket = true;
    wicketType = WICKET_TYPES[Math.floor(rand() * WICKET_TYPES.length)];
    dismissedBatter = batter;
  } else if (roll < 0.245) {
    runsBatter = 6;
  } else if (roll < 0.37) {
    runsBatter = 4;
  } else if (roll < 0.42) {
    runsBatter = 3;
  } else if (roll < 0.54) {
    runsBatter = 2;
  } else if (roll < 0.79) {
    runsBatter = 1;
  } else {
    runsBatter = 0;
  }

  return {
    batter,
    bowler,
    runsBatter,
    extras,
    extraType,
    isWicket,
    wicketType,
    dismissedBatter,
  };
}
