import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeterministicCommentary,
  buildMatchStatsSnapshot,
  checkDeterministicModeration,
  formatOvers,
  formatRunRate,
  isLegalDelivery,
  isPredictionOverUnlocked,
  mapRunsToBucket,
  scorePrediction,
  SlidingWindowRateLimiter,
  toMatchSummary,
} from './domain';
import type { BallRecord } from '../src/types/krikbuzz';

test('cricket legality and overs arithmetic across extras', () => {
  assert.equal(isLegalDelivery('none'), true);
  assert.equal(isLegalDelivery('bye'), true);
  assert.equal(isLegalDelivery('legbye'), true);
  assert.equal(isLegalDelivery('wide'), false);
  assert.equal(isLegalDelivery('noball'), false);

  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(14), '2.2');

  assert.equal(formatRunRate(0, 0), '0.00');
  assert.equal(formatRunRate(12, 6), '12.00');
  assert.equal(formatRunRate(18, 12), '9.00');
});

test('prediction bucket mapping and scoring', () => {
  assert.equal(mapRunsToBucket(0), '0-5');
  assert.equal(mapRunsToBucket(5), '0-5');
  assert.equal(mapRunsToBucket(6), '6-10');
  assert.equal(mapRunsToBucket(10), '6-10');
  assert.equal(mapRunsToBucket(11), '11+');
  assert.equal(mapRunsToBucket(24), '11+');

  assert.equal(scorePrediction('0-5', 3), 10);
  assert.equal(scorePrediction('0-5', 8), 3);
  assert.equal(scorePrediction('0-5', 14), 0);
  assert.equal(scorePrediction('6-10', 4), 3);
  assert.equal(scorePrediction('6-10', 10), 10);
  assert.equal(scorePrediction('6-10', 12), 3);
  assert.equal(scorePrediction('11+', 2), 0);
  assert.equal(scorePrediction('11+', 7), 3);
  assert.equal(scorePrediction('11+', 18), 10);
});

test('prediction locking boundary enforces first ball of target over', () => {
  // Over 3 starts at legalBalls === 12
  assert.equal(isPredictionOverUnlocked(1, 11, 1, 3), true);
  assert.equal(isPredictionOverUnlocked(1, 12, 1, 3), false);
  assert.equal(isPredictionOverUnlocked(2, 0, 1, 3), false);
  assert.equal(isPredictionOverUnlocked(1, 60, 2, 1), true);
  assert.equal(isPredictionOverUnlocked(1, 0, 1, 0), false);
  assert.equal(isPredictionOverUnlocked(1, 0, 1, 21), false);
});

test('sliding window rate limiter allows 5 in 10s, rejects 6th, recovers after slide', () => {
  const limiter = new SlidingWindowRateLimiter(5, 10_000);
  const t0 = 1_000_000;

  for (let i = 0; i < 5; i += 1) {
    assert.equal(limiter.check('u1', t0 + i * 500).allowed, true);
  }
  const blocked = limiter.check('u1', t0 + 3000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  // Separate user is unaffected
  assert.equal(limiter.check('u2', t0 + 3000).allowed, true);

  // After oldest slides out of the 10s window
  assert.equal(limiter.check('u1', t0 + 10_001).allowed, true);
});

test('deterministic stats aggregator excludes wides from balls faced, byes from bowler runs, and run-outs from wickets', () => {
  const match = toMatchSummary({
    id: 'demo',
    title: 'IND vs AUS',
    teamA: 'India',
    teamB: 'Australia',
    status: 'live',
    cycleId: 1,
    innings: 1,
    battingTeam: 'India',
    bowlingTeam: 'Australia',
    maxOvers: 20,
    runs: 15,
    wickets: 2,
    legalBalls: 4,
    target: null,
    lastSeq: 5,
  });

  const balls: BallRecord[] = [
    {
      id: 'b1', matchId: 'demo', cycleId: 1, seq: 1, innings: 1, over: 1, ballInOver: 1, isLegal: true,
      batter: 'R. Sharma', bowler: 'M. Starc', runsBatter: 4, extras: 0, totalRuns: 4, extraType: 'none',
      isWicket: false, wicketType: null, dismissedBatter: null, commentary: null, createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'b2', matchId: 'demo', cycleId: 1, seq: 2, innings: 1, over: 1, ballInOver: 2, isLegal: false,
      batter: 'R. Sharma', bowler: 'M. Starc', runsBatter: 0, extras: 1, totalRuns: 1, extraType: 'wide',
      isWicket: false, wicketType: null, dismissedBatter: null, commentary: null, createdAt: '2026-01-01T00:00:01Z',
    },
    {
      id: 'b3', matchId: 'demo', cycleId: 1, seq: 3, innings: 1, over: 1, ballInOver: 2, isLegal: true,
      batter: 'R. Sharma', bowler: 'M. Starc', runsBatter: 0, extras: 2, totalRuns: 2, extraType: 'bye',
      isWicket: false, wicketType: null, dismissedBatter: null, commentary: null, createdAt: '2026-01-01T00:00:02Z',
    },
    {
      id: 'b4', matchId: 'demo', cycleId: 1, seq: 4, innings: 1, over: 1, ballInOver: 3, isLegal: true,
      batter: 'Y. Jaiswal', bowler: 'M. Starc', runsBatter: 6, extras: 0, totalRuns: 6, extraType: 'none',
      isWicket: true, wicketType: 'run out', dismissedBatter: 'R. Sharma', commentary: null, createdAt: '2026-01-01T00:00:03Z',
    },
    {
      id: 'b5', matchId: 'demo', cycleId: 1, seq: 5, innings: 1, over: 1, ballInOver: 4, isLegal: true,
      batter: 'V. Kohli', bowler: 'M. Starc', runsBatter: 0, extras: 0, totalRuns: 0, extraType: 'none',
      isWicket: true, wicketType: 'bowled', dismissedBatter: 'V. Kohli', commentary: null, createdAt: '2026-01-01T00:00:04Z',
    },
  ];

  const stats = buildMatchStatsSnapshot(match, balls);
  const rohit = stats.batting.find((b) => b.batter === 'R. Sharma')!;
  const jaiswal = stats.batting.find((b) => b.batter === 'Y. Jaiswal')!;
  const starc = stats.bowling.find((b) => b.bowler === 'M. Starc')!;

  assert.equal(rohit.runs, 4);
  assert.equal(rohit.ballsFaced, 2); // excludes the wide!
  assert.equal(rohit.isOut, true);
  assert.equal(stats.topScorer?.batter, 'Y. Jaiswal');
  assert.equal(jaiswal.runs, 6);

  // Starc conceded 4 (boundary) + 1 (wide) + 6 (six) = 11 (2 byes excluded!)
  assert.equal(starc.runsConceded, 11);
  // Only bowled counts; run out excluded!
  assert.equal(starc.wickets, 1);
  assert.equal(starc.legalBalls, 4);
  assert.equal(starc.wides, 1);
  assert.equal(stats.extrasBreakdown.byes, 2);
  assert.equal(stats.extrasBreakdown.wides, 1);
});

test('deterministic moderation and commentary fallback behave cleanly', () => {
  assert.equal(checkDeterministicModeration('What a massive six by Kohli!').allowed, true);
  assert.equal(checkDeterministicModeration('This match is fucking awesome').allowed, false);
  assert.equal(checkDeterministicModeration('kill yourself').allowed, false);

  const comm = buildDeterministicCommentary({
    over: 3,
    ballInOver: 4,
    batter: 'V. Kohli',
    bowler: 'M. Starc',
    runsBatter: 4,
    extras: 0,
    extraType: 'none',
    isWicket: false,
    wicketType: null,
    dismissedBatter: null,
  });
  assert.match(comm, /FOUR!/);
  assert.match(comm, /V\. Kohli/);
});
