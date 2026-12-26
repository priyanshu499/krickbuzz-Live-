import {
  generateGroundedBallCommentary,
  generateInningsSummary,
} from './ai';
import {
  createId,
  getCycleBalls,
  getLeaderboard,
  getMatchRow,
  markOutboxPublished,
  resetDbOnCorruption,
  runInTransaction,
  saveInningsSummary,
  updateBallCommentary,
} from './db';
import {
  buildDeterministicCommentary,
  buildMatchStatsSnapshot,
  generateWeightedDelivery,
  isLegalDelivery,
  scorePrediction,
  TEAM_LINEUPS,
  toMatchSummary,
} from './domain';
import { buildWsBallEvent, wsHub } from './wsHub';
import type {
  BallRecord,
  ExtraType,
  MatchSummary,
  PredictionBucket,
  SimulateDeliveryPayload,
} from '../src/types/krikbuzz';

export interface IngestResult {
  ball: BallRecord;
  match: MatchSummary;
  predictionsScored: boolean;
  inningsEnded: number | null;
  matchReset: boolean;
}

export function ingestBall(matchId: string, override?: SimulateDeliveryPayload): IngestResult {
  const txStart = performance.now();

  const txResult = runInTransaction((db) => {
    // 1. Atomically lock/increment monotonic last_seq
    const matchRaw = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as
      | Record<string, unknown>
      | undefined;
    if (!matchRaw) {
      throw new Error(`MATCH_NOT_FOUND:${matchId}`);
    }

    const cycleId = Number(matchRaw.cycle_id);
    const innings = Number(matchRaw.innings);
    const battingTeam = String(matchRaw.batting_team);
    const bowlingTeam = String(matchRaw.bowling_team);
    const teamA = String(matchRaw.team_a);
    const teamB = String(matchRaw.team_b);
    const maxOvers = Number(matchRaw.max_overs);
    const currentRuns = Number(matchRaw.runs);
    const currentWickets = Number(matchRaw.wickets);
    const currentLegalBalls = Number(matchRaw.legal_balls);
    const currentTarget =
      matchRaw.target === null || matchRaw.target === undefined ? null : Number(matchRaw.target);
    const nextSeq = Number(matchRaw.last_seq) + 1;

    // Determine recent active batters in current innings
    const recentRows = db
      .prepare(
        `SELECT batter, is_wicket, dismissed_batter FROM balls
         WHERE match_id = ? AND cycle_id = ? AND innings = ?
         ORDER BY seq ASC`
      )
      .all(matchId, cycleId, innings) as Array<{
      batter: string;
      is_wicket: number;
      dismissed_batter: string | null;
    }>;

    const outSet = new Set<string>();
    const seenBatters: string[] = [];
    for (const r of recentRows) {
      if (!seenBatters.includes(r.batter)) seenBatters.push(r.batter);
      if (r.is_wicket) outSet.add(r.dismissed_batter ?? r.batter);
    }
    const battingLineup = TEAM_LINEUPS[battingTeam]?.batters ?? TEAM_LINEUPS.India.batters;
    const activeBatters = seenBatters.filter((n) => !outSet.has(n));
    while (activeBatters.length < 2) {
      const candidate = battingLineup.find(
        (n) => !outSet.has(n) && !activeBatters.includes(n)
      );
      if (!candidate) break;
      activeBatters.push(candidate);
    }

    const generated = generateWeightedDelivery({
      battingTeam,
      bowlingTeam,
      legalBalls: currentLegalBalls,
      wickets: currentWickets,
      recentBatters: activeBatters,
    });

    const extraType: ExtraType = override?.extraType ?? generated.extraType;
    const isLegal = isLegalDelivery(extraType);
    const defaultExtras =
      extraType === 'wide' || extraType === 'noball'
        ? 1
        : extraType === 'bye' || extraType === 'legbye'
          ? generated.extras || 1
          : 0;
    const extras = override?.extras !== undefined ? override.extras : override?.extraType ? defaultExtras : generated.extras;
    const runsBatter =
      override?.runsBatter !== undefined
        ? override.runsBatter
        : override?.extraType === 'wide' || override?.extraType === 'bye' || override?.extraType === 'legbye'
          ? 0
          : generated.runsBatter;
    const isWicket = override?.isWicket !== undefined ? override.isWicket : generated.isWicket;
    const wicketType = isWicket ? override?.wicketType ?? generated.wicketType ?? 'caught' : null;
    const batter = override?.batter ?? generated.batter;
    const bowler = override?.bowler ?? generated.bowler;
    const dismissedBatter = isWicket ? batter : null;

    const overNum = Math.floor(currentLegalBalls / 6) + 1;
    const ballInOver = isLegal ? (currentLegalBalls % 6) + 1 : Math.min((currentLegalBalls % 6) + 1, 6);
    const totalRuns = runsBatter + extras;

    const newRuns = currentRuns + totalRuns;
    const newWickets = currentWickets + (isWicket ? 1 : 0);
    const newLegalBalls = currentLegalBalls + (isLegal ? 1 : 0);
    const now = new Date().toISOString();

    const ballId = createId('ball');
    const ball: BallRecord = {
      id: ballId,
      matchId,
      cycleId,
      seq: nextSeq,
      innings,
      over: overNum,
      ballInOver,
      isLegal,
      batter,
      bowler,
      runsBatter,
      extras,
      totalRuns,
      extraType,
      isWicket,
      wicketType,
      dismissedBatter,
      commentary: null,
      createdAt: now,
    };

    db.prepare(
      `INSERT INTO balls (
        id, match_id, cycle_id, seq, innings, over_num, ball_in_over, is_legal,
        batter, bowler, runs_batter, extras, total_runs, extra_type,
        is_wicket, wicket_type, dismissed_batter, commentary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      ball.id,
      ball.matchId,
      ball.cycleId,
      ball.seq,
      ball.innings,
      ball.over,
      ball.ballInOver,
      ball.isLegal ? 1 : 0,
      ball.batter,
      ball.bowler,
      ball.runsBatter,
      ball.extras,
      ball.totalRuns,
      ball.extraType,
      ball.isWicket ? 1 : 0,
      ball.wicketType,
      ball.dismissedBatter,
      null,
      ball.createdAt
    );

    const outboxId = createId('outbox');
    db.prepare(
      `INSERT INTO outbox_events (id, match_id, event_type, seq, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(outboxId, matchId, 'ball', nextSeq, JSON.stringify(ball), now);

    const inningsEndedNow =
      newLegalBalls >= maxOvers * 6 ||
      newWickets >= 10 ||
      (innings === 2 && currentTarget !== null && newRuns >= currentTarget);

    // 2. Score predictions if over closed OR innings ended mid-over
    let predictionsScored = false;
    if ((isLegal && newLegalBalls % 6 === 0) || inningsEndedNow) {
      const overSumRow = db
        .prepare(
          `SELECT COALESCE(SUM(total_runs), 0) AS total
           FROM balls
           WHERE match_id = ? AND cycle_id = ? AND innings = ? AND over_num = ?`
        )
        .get(matchId, cycleId, innings, overNum) as { total: number };
      const overTotalRuns = Number(overSumRow.total);

      const unscored = db
        .prepare(
          `SELECT id, bucket FROM predictions
           WHERE match_id = ? AND cycle_id = ? AND innings = ? AND over_num = ? AND scored_at IS NULL`
        )
        .all(matchId, cycleId, innings, overNum) as Array<{ id: string; bucket: PredictionBucket }>;

      if (unscored.length > 0) {
        const updatePred = db.prepare(
          'UPDATE predictions SET actual_runs = ?, points = ?, scored_at = ? WHERE id = ?'
        );
        for (const p of unscored) {
          const pts = scorePrediction(p.bucket, overTotalRuns);
          updatePred.run(overTotalRuns, pts, now, p.id);
        }
        predictionsScored = true;
      }
    }

    // 3. Persist updated match state (handling innings break or infinite cycle rollover)
    let nextCycleId = cycleId;
    let nextInnings = innings;
    let nextBattingTeam = battingTeam;
    let nextBowlingTeam = bowlingTeam;
    let nextRuns = newRuns;
    let nextWickets = newWickets;
    let nextLegalBalls = newLegalBalls;
    let nextTarget = currentTarget;
    let inningsEnded: number | null = null;
    let matchReset = false;

    if (inningsEndedNow) {
      inningsEnded = innings;
      if (innings === 1) {
        nextInnings = 2;
        nextTarget = newRuns + 1;
        nextBattingTeam = bowlingTeam;
        nextBowlingTeam = battingTeam;
        nextRuns = 0;
        nextWickets = 0;
        nextLegalBalls = 0;
      } else {
        // Loop to a fresh cycle while preserving monotonic last_seq FOREVER
        matchReset = true;
        nextCycleId = cycleId + 1;
        nextInnings = 1;
        nextBattingTeam = teamA;
        nextBowlingTeam = teamB;
        nextTarget = null;
        nextRuns = 0;
        nextWickets = 0;
        nextLegalBalls = 0;
      }
    }

    db.prepare(
      `UPDATE matches
       SET cycle_id = ?, innings = ?, batting_team = ?, bowling_team = ?,
           runs = ?, wickets = ?, legal_balls = ?, target = ?, last_seq = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextCycleId,
      nextInnings,
      nextBattingTeam,
      nextBowlingTeam,
      nextRuns,
      nextWickets,
      nextLegalBalls,
      nextTarget,
      nextSeq,
      now,
      matchId
    );

    const updatedMatch = toMatchSummary({
      id: matchId,
      title: String(matchRaw.title),
      teamA,
      teamB,
      status: 'live',
      cycleId: nextCycleId,
      innings: nextInnings,
      battingTeam: nextBattingTeam,
      bowlingTeam: nextBowlingTeam,
      maxOvers,
      runs: nextRuns,
      wickets: nextWickets,
      legalBalls: nextLegalBalls,
      target: nextTarget,
      lastSeq: nextSeq,
    });

    const preRolloverSummary = toMatchSummary({
      id: matchId,
      title: String(matchRaw.title),
      teamA,
      teamB,
      status: 'live',
      cycleId,
      innings,
      battingTeam,
      bowlingTeam,
      maxOvers,
      runs: newRuns,
      wickets: newWickets,
      legalBalls: newLegalBalls,
      target: currentTarget,
      lastSeq: nextSeq,
    });

    return {
      ball,
      outboxId,
      match: updatedMatch,
      preRolloverSummary,
      previousCycleId: cycleId,
      predictionsScored,
      inningsEnded,
      matchReset,
    };
  });

  const ingestLatencyMs = Math.round((performance.now() - txStart) * 100) / 100;

  // Post-commit broadcasts (NEVER before commit!)
  const cycleBallsForStats = getCycleBalls(matchId, txResult.match.cycleId);
  const stats = buildMatchStatsSnapshot(txResult.match, cycleBallsForStats);

  const fanout = wsHub.broadcast(
    matchId,
    buildWsBallEvent(txResult.ball, txResult.match, stats)
  );
  markOutboxPublished(txResult.outboxId);

  if (txResult.predictionsScored) {
    const leaderboard = getLeaderboard(matchId, txResult.previousCycleId);
    wsHub.broadcast(matchId, {
      type: 'leaderboard_update',
      matchId,
      cycleId: txResult.previousCycleId,
      leaderboard,
    });
  }

  if (txResult.inningsEnded !== null) {
    const endedInnings = txResult.inningsEnded;
    const endedCycleId = txResult.previousCycleId;
    const prevBalls = getCycleBalls(matchId, endedCycleId);
    const endedSnapshot = buildMatchStatsSnapshot(txResult.preRolloverSummary, prevBalls);
    void generateInningsSummary(endedSnapshot, endedInnings)
      .then((highlights) => {
        try {
          saveInningsSummary(matchId, endedCycleId, endedInnings, highlights);
        } catch (err) {
          resetDbOnCorruption(err);
        }
        wsHub.broadcast(matchId, {
          type: 'innings_summary',
          innings: endedInnings,
          highlights,
        });
      })
      .catch(() => {
        // non-blocking
      });
  }

  if (txResult.matchReset) {
    wsHub.broadcast(matchId, {
      type: 'match_reset',
      cycleId: txResult.match.cycleId,
      lastSeq: txResult.match.lastSeq,
      match: txResult.match,
      stats,
    });
  }

  // Fire-and-forget async AI commentary (NEVER blocks ball broadcast)
  void generateGroundedBallCommentary(txResult.ball)
    .then(({ text, source }) => {
      try {
        updateBallCommentary(matchId, txResult.ball.seq, text, source);
      } catch (err) {
        resetDbOnCorruption(err);
      }
      wsHub.broadcast(matchId, {
        type: 'commentary',
        seq: txResult.ball.seq,
        commentary: text,
        source,
      });
    })
    .catch(() => {
      const fallback = buildDeterministicCommentary(txResult.ball);
      try {
        updateBallCommentary(matchId, txResult.ball.seq, fallback, 'fallback');
      } catch {
        // non-blocking
      }
      wsHub.broadcast(matchId, {
        type: 'commentary',
        seq: txResult.ball.seq,
        commentary: fallback,
        source: 'fallback',
      });
    });

  if (process.env.LOG_INGEST === 'true') {
    console.log(
      JSON.stringify({
        event: 'ball_ingested',
        matchId,
        seq: txResult.ball.seq,
        ingestLatencyMs,
        wsClients: fanout.clients,
        wsBroadcastMs: fanout.durationMs,
      })
    );
  }

  return {
    ball: txResult.ball,
    match: txResult.match,
    predictionsScored: txResult.predictionsScored,
    inningsEnded: txResult.inningsEnded,
    matchReset: txResult.matchReset,
  };
}

let simTimer: NodeJS.Timeout | null = null;
let simRunning = false;

export function startSimulator(): void {
  if (process.env.SIM_ENABLED === 'false') return;
  if (simRunning) return;
  simRunning = true;

  const intervalMs = Math.min(3000, Math.max(1200, Number(process.env.SIM_INTERVAL_MS || 2800)));

  const tick = () => {
    if (!simRunning) return;
    try {
      const exists = getMatchRow('demo');
      if (exists) {
        ingestBall('demo');
      }
    } catch (err) {
      if (resetDbOnCorruption(err)) {
        try {
          if (getMatchRow('demo')) ingestBall('demo');
        } catch (retryErr) {
          console.error('[simulator] tick error after DB reset:', retryErr instanceof Error ? retryErr.message : retryErr);
        }
      } else {
        console.error('[simulator] tick error:', err instanceof Error ? err.message : err);
      }
    }
    if (simRunning) {
      simTimer = setTimeout(tick, intervalMs);
    }
  };

  simTimer = setTimeout(tick, intervalMs);
}

export function stopSimulator(): void {
  simRunning = false;
  if (simTimer) {
    clearTimeout(simTimer);
    simTimer = null;
  }
}
