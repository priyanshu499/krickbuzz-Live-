import type { BallRecord, MatchStatsSnapshot, MatchSummary } from '../types/krikbuzz';

export interface WinProbabilityResult {
  teamAName: string;
  teamBName: string;
  teamAPct: number;
  teamBPct: number;
  favored: string;
  swingNote: string;
}

export interface PhaseBreakdown {
  id: 'powerplay' | 'middle' | 'death';
  label: string;
  range: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  runRate: string;
  boundaries: number;
  dotBalls: number;
  dotPct: number;
}

export interface FallOfWicketItem {
  wicketNumber: number;
  score: number;
  overNotation: string;
  batter: string;
  bowler: string;
  wicketType: string;
}

export interface OverStripItem {
  over: number;
  bowler: string;
  runs: number;
  wickets: number;
  balls: BallRecord[];
}

export interface PulseMetrics {
  recentRunRate: string;
  recentBallsCount: number;
  dotBallPct: number;
  boundaryPct: number;
  projectedAtCrr: number;
  projectedAt10: number;
  projectedAt12: number;
  partnershipRuns: number;
  partnershipBalls: number;
  remainingOvers: number;
  last12: BallRecord[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatOverNotation(legalBalls: number): string {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function computeWinProbability(
  match: MatchSummary,
  stats: MatchStatsSnapshot | null
): WinProbabilityResult {
  const maxBalls = Math.max(6, match.maxOvers * 6);
  const ballsUsed = clamp(match.legalBalls, 0, maxBalls);
  const ballsLeft = Math.max(0, maxBalls - ballsUsed);
  const wktsLeft = Math.max(0, 10 - match.wickets);
  const crr = Number(match.runRate) || 8.0;

  let battingPct = 50;
  let swingNote = 'Even contest';

  if (match.innings === 1) {
    const oversDone = ballsUsed / 6;
    const parRate = 8.4;
    const rateDelta = oversDone >= 0.5 ? crr - parRate : 0;
    const wicketImpact = (wktsLeft - (10 - (oversDone / match.maxOvers) * 6.5)) * 4.2;
    battingPct = clamp(Math.round(50 + rateDelta * 4.6 + wicketImpact), 12, 88);
    if (battingPct >= 62) {
      swingNote = `${match.battingTeam} ahead of par`;
    } else if (battingPct <= 38) {
      swingNote = `${match.bowlingTeam} building pressure`;
    } else {
      swingNote = 'Balanced first innings';
    }
  } else {
    const target = match.target ?? match.runs + 1;
    const needed = Math.max(0, target - match.runs);
    if (needed === 0) {
      battingPct = 98;
      swingNote = `${match.battingTeam} chasing victory`;
    } else if (ballsLeft === 0 || wktsLeft === 0) {
      battingPct = 2;
      swingNote = `${match.bowlingTeam} defending firmly`;
    } else {
      const rrr = needed / (ballsLeft / 6);
      const rrrEdge = clamp((9.2 - rrr) * 7.2, -36, 36);
      const wicketBoost = (wktsLeft - 5) * 4.5;
      const momentum = stats?.scoreboard.requiredRunRate
        ? (crr - Number(stats.scoreboard.requiredRunRate)) * 2.8
        : 0;
      battingPct = clamp(Math.round(50 + rrrEdge + wicketBoost + momentum), 5, 95);
      if (rrr > 12) {
        swingNote = `Steep ask: RRR ${rrr.toFixed(2)}`;
      } else if (rrr < 7.5 && wktsLeft >= 5) {
        swingNote = `${match.battingTeam} in command`;
      } else {
        swingNote = `Tight chase · ${needed} off ${ballsLeft}`;
      }
    }
  }

  const battingIsA = match.battingTeam === match.teamA;
  const teamAPct = battingIsA ? battingPct : 100 - battingPct;
  const teamBPct = 100 - teamAPct;
  const favored = teamAPct >= teamBPct ? match.teamA : match.teamB;

  return {
    teamAName: match.teamA,
    teamBName: match.teamB,
    teamAPct,
    teamBPct,
    favored,
    swingNote,
  };
}

export function computePulseMetrics(match: MatchSummary, balls: BallRecord[]): PulseMetrics {
  const inningsBalls = balls.filter(
    (b) => b.cycleId === match.cycleId && b.innings === match.innings
  );
  const last12 = inningsBalls.slice(-12);
  const last18 = inningsBalls.slice(-18);

  const recentLegal = last18.filter((b) => b.isLegal).length;
  const recentRuns = last18.reduce((sum, b) => sum + b.totalRuns, 0);
  const recentRunRate =
    recentLegal > 0 ? ((recentRuns / recentLegal) * 6).toFixed(2) : match.runRate;

  const legalCount = inningsBalls.filter((b) => b.isLegal).length;
  const dotCount = inningsBalls.filter((b) => b.isLegal && b.totalRuns === 0 && !b.isWicket).length;
  const boundaryCount = inningsBalls.filter((b) => b.runsBatter === 4 || b.runsBatter === 6).length;

  const dotBallPct = legalCount > 0 ? Math.round((dotCount / legalCount) * 100) : 0;
  const boundaryPct = inningsBalls.length > 0 ? Math.round((boundaryCount / inningsBalls.length) * 100) : 0;

  const remainingBalls = Math.max(0, match.maxOvers * 6 - match.legalBalls);
  const remainingOvers = remainingBalls / 6;
  const crr = Number(match.runRate) || 0;

  const projectedAtCrr = Math.round(match.runs + crr * remainingOvers);
  const projectedAt10 = Math.round(match.runs + 10 * remainingOvers);
  const projectedAt12 = Math.round(match.runs + 12 * remainingOvers);

  // Current unbroken partnership (runs & legal balls since last wicket in this innings)
  let partnershipRuns = 0;
  let partnershipBalls = 0;
  for (let i = inningsBalls.length - 1; i >= 0; i--) {
    const b = inningsBalls[i];
    if (b.isWicket) break;
    partnershipRuns += b.totalRuns;
    if (b.isLegal) partnershipBalls += 1;
  }

  return {
    recentRunRate,
    recentBallsCount: last18.length,
    dotBallPct,
    boundaryPct,
    projectedAtCrr,
    projectedAt10,
    projectedAt12,
    partnershipRuns,
    partnershipBalls,
    remainingOvers,
    last12,
  };
}

export function computePhaseBreakdowns(
  balls: BallRecord[],
  cycleId: number,
  innings: number
): PhaseBreakdown[] {
  const inningsBalls = balls.filter((b) => b.cycleId === cycleId && b.innings === innings);
  const defs: Array<{ id: PhaseBreakdown['id']; label: string; range: string; min: number; max: number }> = [
    { id: 'powerplay', label: 'Powerplay', range: 'Overs 1–6', min: 1, max: 6 },
    { id: 'middle', label: 'Middle Overs', range: 'Overs 7–15', min: 7, max: 15 },
    { id: 'death', label: 'Death Overs', range: 'Overs 16–20', min: 16, max: 20 },
  ];

  return defs.map((d) => {
    const phaseBalls = inningsBalls.filter((b) => b.over >= d.min && b.over <= d.max);
    const runs = phaseBalls.reduce((sum, b) => sum + b.totalRuns, 0);
    const wickets = phaseBalls.filter((b) => b.isWicket).length;
    const legalBalls = phaseBalls.filter((b) => b.isLegal).length;
    const boundaries = phaseBalls.filter((b) => b.runsBatter === 4 || b.runsBatter === 6).length;
    const dotBalls = phaseBalls.filter((b) => b.isLegal && b.totalRuns === 0 && !b.isWicket).length;
    const runRate = legalBalls > 0 ? ((runs / legalBalls) * 6).toFixed(2) : '0.00';
    const dotPct = legalBalls > 0 ? Math.round((dotBalls / legalBalls) * 100) : 0;

    return {
      id: d.id,
      label: d.label,
      range: d.range,
      runs,
      wickets,
      legalBalls,
      runRate,
      boundaries,
      dotBalls,
      dotPct,
    };
  });
}

export function computeFallOfWickets(
  balls: BallRecord[],
  cycleId: number,
  innings: number
): FallOfWicketItem[] {
  const inningsBalls = balls
    .filter((b) => b.cycleId === cycleId && b.innings === innings)
    .sort((a, b) => a.seq - b.seq);

  const fow: FallOfWicketItem[] = [];
  let runningRuns = 0;
  let runningWickets = 0;
  let runningLegal = 0;

  for (const b of inningsBalls) {
    runningRuns += b.totalRuns;
    if (b.isLegal) runningLegal += 1;
    if (b.isWicket) {
      runningWickets += 1;
      fow.push({
        wicketNumber: runningWickets,
        score: runningRuns,
        overNotation: formatOverNotation(runningLegal),
        batter: b.dismissedBatter ?? b.batter,
        bowler: b.bowler,
        wicketType: b.wicketType ?? 'out',
      });
    }
  }

  return fow;
}

export function computeOverStrips(
  balls: BallRecord[],
  cycleId: number,
  innings: number
): OverStripItem[] {
  const map = new Map<number, OverStripItem>();
  const inningsBalls = balls
    .filter((b) => b.cycleId === cycleId && b.innings === innings)
    .sort((a, b) => a.seq - b.seq);

  for (const b of inningsBalls) {
    const existing = map.get(b.over);
    if (!existing) {
      map.set(b.over, {
        over: b.over,
        bowler: b.bowler,
        runs: b.totalRuns,
        wickets: b.isWicket ? 1 : 0,
        balls: [b],
      });
    } else {
      existing.runs += b.totalRuns;
      existing.wickets += b.isWicket ? 1 : 0;
      existing.balls.push(b);
    }
  }

  return Array.from(map.values()).sort((a, b) => b.over - a.over);
}
