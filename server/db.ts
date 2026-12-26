import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  buildDeterministicCommentary,
  formatOvers,
  isLegalDelivery,
  toMatchSummary,
  TEAM_LINEUPS,
} from './domain';
import type {
  BallRecord,
  ChatMessageRecord,
  ExtraType,
  LeaderboardEntry,
  MatchStatus,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  UserRole,
} from '../src/types/krikbuzz';

export interface UserRow {
  id: string;
  email: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  createdAt: string;
}

export interface MatchRow {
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
  target: number | null;
  lastSeq: number;
  updatedAt: string;
}

const SQLITE_PATH = process.env.SQLITE_PATH || path.join(process.cwd(), 'data', 'krikbuzz.sqlite');

let dbInstance: DatabaseSync | null = null;

export function isSqliteCorruptionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const message = String((err as { message?: unknown }).message || '');
  return /database disk image is malformed|SQLITE_CORRUPT|file is not a database/i.test(message);
}

function closeHandleSafely(db: DatabaseSync | null, checkpoint: boolean): void {
  if (!db) return;
  if (checkpoint) {
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // Best-effort checkpoint during close
    }
  }
  try {
    db.close();
  } catch {
    // Handle may already be closed or corrupted
  }
}

export function closeDb(): void {
  const current = dbInstance;
  dbInstance = null;
  closeHandleSafely(current, true);
}

function quarantineCorruptFiles(): void {
  const current = dbInstance;
  dbInstance = null;
  closeHandleSafely(current, false);

  // Move main DB to a single backup file and remove stale WAL/SHM sidecars
  for (const suffix of ['', '-wal', '-shm']) {
    const filePath = `${SQLITE_PATH}${suffix}`;
    if (!fs.existsSync(filePath)) continue;
    try {
      if (suffix === '') {
        fs.renameSync(filePath, `${SQLITE_PATH}.corrupt`);
      } else {
        fs.unlinkSync(filePath);
      }
    } catch {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // Ignore if already removed or inaccessible
      }
    }
  }
}

function initSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA wal_autocheckpoint = 100;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('fan', 'admin')) DEFAULT 'fan',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      team_a TEXT NOT NULL,
      team_b TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('live', 'innings_break', 'completed')) DEFAULT 'live',
      cycle_id INTEGER NOT NULL DEFAULT 1,
      innings INTEGER NOT NULL DEFAULT 1,
      batting_team TEXT NOT NULL,
      bowling_team TEXT NOT NULL,
      max_overs INTEGER NOT NULL DEFAULT 20,
      runs INTEGER NOT NULL DEFAULT 0,
      wickets INTEGER NOT NULL DEFAULT 0,
      legal_balls INTEGER NOT NULL DEFAULT 0,
      target INTEGER,
      last_seq INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle_id INTEGER NOT NULL,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      is_legal INTEGER NOT NULL,
      batter TEXT NOT NULL,
      bowler TEXT NOT NULL,
      runs_batter INTEGER NOT NULL,
      extras INTEGER NOT NULL DEFAULT 0,
      total_runs INTEGER NOT NULL,
      extra_type TEXT NOT NULL CHECK(extra_type IN ('none', 'wide', 'noball', 'bye', 'legbye')) DEFAULT 'none',
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      dismissed_batter TEXT,
      commentary TEXT,
      commentary_source TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      UNIQUE (match_id, seq)
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls (match_id, seq ASC);
    CREATE INDEX IF NOT EXISTS idx_balls_cycle_over ON balls (match_id, cycle_id, innings, over_num);

    CREATE TABLE IF NOT EXISTS outbox_events (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      seq INTEGER,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      published_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_outbox_published ON outbox_events (published_at);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
      actual_runs INTEGER,
      points INTEGER,
      scored_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      UNIQUE (match_id, cycle_id, user_id, innings, over_num)
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_scope ON predictions (match_id, cycle_id, user_id);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages (match_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      cycle_id INTEGER NOT NULL,
      innings INTEGER NOT NULL,
      highlights_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (match_id, cycle_id, innings)
    );
  `);

  // Safe migration for pre-existing local SQLite databases without commentary_source
  const ballCols = db.prepare('PRAGMA table_info(balls)').all() as Array<{ name: string }>;
  if (!ballCols.some((c) => c.name === 'commentary_source')) {
    db.exec('ALTER TABLE balls ADD COLUMN commentary_source TEXT');
  }
}

function openAndValidateDb(): DatabaseSync {
  const dir = path.dirname(SQLITE_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(SQLITE_PATH);
  try {
    db.exec('PRAGMA busy_timeout = 5000;');
    const check = db.prepare('PRAGMA quick_check(1)').get() as
      | { quick_check?: string }
      | undefined;
    if (check?.quick_check !== 'ok') {
      throw new Error(`database disk image is malformed (quick_check: ${check?.quick_check ?? 'unknown'})`);
    }

    initSchema(db);
    dbInstance = db;
    seedDatabase(db);
    return db;
  } catch (err) {
    closeHandleSafely(db, false);
    throw err;
  }
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;

  try {
    return openAndValidateDb();
  } catch (err) {
    if (!isSqliteCorruptionError(err)) {
      throw err;
    }
    console.warn(
      '[db] Detected corrupted SQLite database; quarantining and recreating fresh store:',
      err instanceof Error ? err.message : err
    );
    quarantineCorruptFiles();
    return openAndValidateDb();
  }
}

export function resetDbOnCorruption(err: unknown): boolean {
  if (!isSqliteCorruptionError(err)) return false;
  console.warn(
    '[db] Recovering from runtime SQLite corruption:',
    err instanceof Error ? err.message : err
  );
  quarantineCorruptFiles();
  getDb();
  return true;
}

export function runInTransaction<T>(fn: (db: DatabaseSync) => T): T {
  for (let attempt = 0; attempt < 2; attempt++) {
    const db = getDb();
    try {
      db.exec('BEGIN IMMEDIATE');
      const result = fn(db);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback error if transaction already closed
      }
      if (attempt === 0 && resetDbOnCorruption(err)) {
        continue;
      }
      throw err;
    }
  }
  throw new Error('Transaction failed after corruption recovery');
}

function mapMatchRow(r: Record<string, unknown>): MatchRow {
  return {
    id: String(r.id),
    title: String(r.title),
    teamA: String(r.team_a),
    teamB: String(r.team_b),
    status: r.status as MatchStatus,
    cycleId: Number(r.cycle_id),
    innings: Number(r.innings),
    battingTeam: String(r.batting_team),
    bowlingTeam: String(r.bowling_team),
    maxOvers: Number(r.max_overs),
    runs: Number(r.runs),
    wickets: Number(r.wickets),
    legalBalls: Number(r.legal_balls),
    target: r.target === null || r.target === undefined ? null : Number(r.target),
    lastSeq: Number(r.last_seq),
    updatedAt: String(r.updated_at),
  };
}

export function mapBallRow(r: Record<string, unknown>): BallRecord {
  return {
    id: String(r.id),
    matchId: String(r.match_id),
    cycleId: Number(r.cycle_id),
    seq: Number(r.seq),
    innings: Number(r.innings),
    over: Number(r.over_num),
    ballInOver: Number(r.ball_in_over),
    isLegal: Boolean(r.is_legal),
    batter: String(r.batter),
    bowler: String(r.bowler),
    runsBatter: Number(r.runs_batter),
    extras: Number(r.extras),
    totalRuns: Number(r.total_runs),
    extraType: r.extra_type as ExtraType,
    isWicket: Boolean(r.is_wicket),
    wicketType: r.wicket_type === null || r.wicket_type === undefined ? null : String(r.wicket_type),
    dismissedBatter:
      r.dismissed_batter === null || r.dismissed_batter === undefined
        ? null
        : String(r.dismissed_batter),
    commentary: r.commentary === null || r.commentary === undefined ? null : String(r.commentary),
    commentarySource:
      r.commentary_source === 'ai' || r.commentary_source === 'fallback'
        ? r.commentary_source
        : null,
    createdAt: String(r.created_at),
  };
}

function mapPredictionRow(r: Record<string, unknown>): PredictionRecord {
  return {
    id: String(r.id),
    matchId: String(r.match_id),
    cycleId: Number(r.cycle_id),
    userId: String(r.user_id),
    innings: Number(r.innings),
    over: Number(r.over_num),
    bucket: r.bucket as PredictionBucket,
    actualRuns: r.actual_runs === null || r.actual_runs === undefined ? null : Number(r.actual_runs),
    points: r.points === null || r.points === undefined ? null : Number(r.points),
    scoredAt: r.scored_at === null || r.scored_at === undefined ? null : String(r.scored_at),
    createdAt: String(r.created_at),
  };
}

function seedDatabase(db: DatabaseSync): void {
  const now = new Date().toISOString();

  // Seed admin user (reads from env vars, safe local dev default if unset)
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@krikbuzz.live').toLowerCase().trim();
  const adminPassword = process.env.ADMIN_PASSWORD || 'krikbuzz-admin-2026';
  const adminName = process.env.ADMIN_NAME || 'Match Referee';

  const existingAdmin = db.prepare('SELECT id FROM users WHERE email = ?').get(adminEmail) as
    | { id: string }
    | undefined;
  if (!existingAdmin) {
    const hash = bcrypt.hashSync(adminPassword, 10);
    db.prepare(
      'INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run('user_admin_seed', adminEmail, hash, adminName, 'admin', now);
  }

  // Seed demo match if missing
  const existingDemo = db.prepare('SELECT id FROM matches WHERE id = ?').get('demo') as
    | { id: string }
    | undefined;

  if (!existingDemo) {
    db.prepare(
      `INSERT INTO matches (
        id, title, team_a, team_b, status, cycle_id, innings, batting_team, bowling_team,
        max_overs, runs, wickets, legal_balls, target, last_seq, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'demo',
      'India vs Australia · T20 International',
      'India',
      'Australia',
      'live',
      1,
      1,
      'India',
      'Australia',
      20,
      0,
      0,
      0,
      null,
      0,
      now
    );

    // Seed 14 initial deliveries (2.2 overs) so scoreboard, charts, and Q&A are immediately rich
    const seedDeliveries: Array<{
      batter: string;
      bowler: string;
      runsBatter: number;
      extras: number;
      extraType: ExtraType;
      isWicket: boolean;
      wicketType: string | null;
      dismissedBatter: string | null;
    }> = [
      { batter: 'R. Sharma', bowler: 'M. Starc', runsBatter: 0, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'R. Sharma', bowler: 'M. Starc', runsBatter: 4, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'R. Sharma', bowler: 'M. Starc', runsBatter: 1, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'Y. Jaiswal', bowler: 'M. Starc', runsBatter: 0, extras: 1, extraType: 'wide', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'Y. Jaiswal', bowler: 'M. Starc', runsBatter: 6, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'Y. Jaiswal', bowler: 'M. Starc', runsBatter: 1, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'R. Sharma', bowler: 'M. Starc', runsBatter: 0, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'Y. Jaiswal', bowler: 'P. Cummins', runsBatter: 2, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'Y. Jaiswal', bowler: 'P. Cummins', runsBatter: 4, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'Y. Jaiswal', bowler: 'P. Cummins', runsBatter: 0, extras: 0, extraType: 'none', isWicket: true, wicketType: 'caught behind', dismissedBatter: 'Y. Jaiswal' },
      { batter: 'V. Kohli', bowler: 'P. Cummins', runsBatter: 1, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'R. Sharma', bowler: 'P. Cummins', runsBatter: 4, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'R. Sharma', bowler: 'P. Cummins', runsBatter: 1, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
      { batter: 'R. Sharma', bowler: 'J. Hazlewood', runsBatter: 2, extras: 0, extraType: 'none', isWicket: false, wicketType: null, dismissedBatter: null },
    ];

    let runs = 0;
    let wickets = 0;
    let legalBalls = 0;
    let seq = 0;
    const insertBall = db.prepare(
      `INSERT INTO balls (
        id, match_id, cycle_id, seq, innings, over_num, ball_in_over, is_legal,
        batter, bowler, runs_batter, extras, total_runs, extra_type,
        is_wicket, wicket_type, dismissed_batter, commentary, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const d of seedDeliveries) {
      seq += 1;
      const isLegal = isLegalDelivery(d.extraType);
      const overNum = Math.floor(legalBalls / 6) + 1;
      const ballInOver = isLegal ? (legalBalls % 6) + 1 : Math.min((legalBalls % 6) + 1, 6);
      const totalRuns = d.runsBatter + d.extras;
      runs += totalRuns;
      if (d.isWicket) wickets += 1;
      if (isLegal) legalBalls += 1;

      const comm = buildDeterministicCommentary({
        over: overNum,
        ballInOver,
        batter: d.batter,
        bowler: d.bowler,
        runsBatter: d.runsBatter,
        extras: d.extras,
        extraType: d.extraType,
        isWicket: d.isWicket,
        wicketType: d.wicketType,
        dismissedBatter: d.dismissedBatter,
      });
      const ts = new Date(Date.now() - (seedDeliveries.length - seq) * 2800).toISOString();
      insertBall.run(
        `ball_seed_${seq}`,
        'demo',
        1,
        seq,
        1,
        overNum,
        ballInOver,
        isLegal ? 1 : 0,
        d.batter,
        d.bowler,
        d.runsBatter,
        d.extras,
        totalRuns,
        d.extraType,
        d.isWicket ? 1 : 0,
        d.wicketType,
        d.dismissedBatter,
        comm,
        ts
      );
    }

    db.prepare(
      'UPDATE matches SET runs = ?, wickets = ?, legal_balls = ?, last_seq = ?, updated_at = ? WHERE id = ?'
    ).run(runs, wickets, legalBalls, seq, now, 'demo');

    // Seed two friendly sample fan accounts with historical predictions so the leaderboard isn't blank
    const fanHash = bcrypt.hashSync('fan-demo-2026', 10);
    db.prepare(
      'INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run('user_fan_aarav', 'aarav@demo.krikbuzz.live', fanHash, 'Aarav Patel', 'fan', now);
    db.prepare(
      'INSERT OR IGNORE INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run('user_fan_maya', 'maya@demo.krikbuzz.live', fanHash, 'Maya Singh', 'fan', now);

    // Over 1 scored 13 runs (11+), Over 2 scored 12 runs (11+)
    db.prepare(
      `INSERT OR IGNORE INTO predictions (
        id, match_id, cycle_id, user_id, innings, over_num, bucket, actual_runs, points, scored_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('pred_seed_1', 'demo', 1, 'user_fan_aarav', 1, 1, '11+', 13, 10, now, now);
    db.prepare(
      `INSERT OR IGNORE INTO predictions (
        id, match_id, cycle_id, user_id, innings, over_num, bucket, actual_runs, points, scored_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('pred_seed_2', 'demo', 1, 'user_fan_aarav', 1, 2, '6-10', 12, 3, now, now);
    db.prepare(
      `INSERT OR IGNORE INTO predictions (
        id, match_id, cycle_id, user_id, innings, over_num, bucket, actual_runs, points, scored_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('pred_seed_3', 'demo', 1, 'user_fan_maya', 1, 1, '6-10', 13, 3, now, now);
    db.prepare(
      `INSERT OR IGNORE INTO predictions (
        id, match_id, cycle_id, user_id, innings, over_num, bucket, actual_runs, points, scored_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('pred_seed_4', 'demo', 1, 'user_fan_maya', 1, 2, '11+', 12, 10, now, now);

    // Seed two starter fan chat messages
    db.prepare(
      'INSERT OR IGNORE INTO chat_messages (id, match_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run('chat_seed_1', 'demo', 'user_fan_aarav', 'Sharp start from Rohit and Jaiswal in the powerplay!', new Date(Date.now() - 25000).toISOString());
    db.prepare(
      'INSERT OR IGNORE INTO chat_messages (id, match_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run('chat_seed_2', 'demo', 'user_fan_maya', 'Cummins struck right back with that wicket. Over 4 should be interesting.', new Date(Date.now() - 12000).toISOString());

    void TEAM_LINEUPS;
    void formatOvers;
  }
}

export function createId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function findUserByEmail(email: string): UserRow | null {
  const row = getDb()
    .prepare('SELECT id, email, password_hash, name, role, created_at FROM users WHERE email = ?')
    .get(email.toLowerCase().trim()) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    passwordHash: String(row.password_hash),
    name: String(row.name),
    role: row.role as UserRole,
    createdAt: String(row.created_at),
  };
}

export function findUserById(id: string): UserRow | null {
  const row = getDb()
    .prepare('SELECT id, email, password_hash, name, role, created_at FROM users WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: String(row.id),
    email: String(row.email),
    passwordHash: String(row.password_hash),
    name: String(row.name),
    role: row.role as UserRole,
    createdAt: String(row.created_at),
  };
}

export function createUser(email: string, passwordHash: string, name: string): UserRow {
  const id = createId('usr');
  const normalizedEmail = email.toLowerCase().trim();
  const createdAt = new Date().toISOString();
  getDb()
    .prepare(
      'INSERT INTO users (id, email, password_hash, name, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, normalizedEmail, passwordHash, name.trim(), 'fan', createdAt);
  return {
    id,
    email: normalizedEmail,
    passwordHash,
    name: name.trim(),
    role: 'fan',
    createdAt,
  };
}

export function getMatchRow(matchId: string): MatchRow | null {
  const row = getDb().prepare('SELECT * FROM matches WHERE id = ?').get(matchId) as
    | Record<string, unknown>
    | undefined;
  return row ? mapMatchRow(row) : null;
}

export function listMatches(): MatchSummary[] {
  const rows = getDb().prepare('SELECT * FROM matches ORDER BY id ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => toMatchSummary(mapMatchRow(r)));
}

export function getBallsSince(matchId: string, since: number): BallRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
    .all(matchId, since) as Array<Record<string, unknown>>;
  return rows.map(mapBallRow);
}

export function getCycleBalls(matchId: string, cycleId: number): BallRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM balls WHERE match_id = ? AND cycle_id = ? ORDER BY seq ASC')
    .all(matchId, cycleId) as Array<Record<string, unknown>>;
  return rows.map(mapBallRow);
}

export function updateBallCommentary(
  matchId: string,
  seq: number,
  commentary: string,
  source: 'ai' | 'fallback' = 'fallback'
): void {
  getDb()
    .prepare('UPDATE balls SET commentary = ?, commentary_source = ? WHERE match_id = ? AND seq = ?')
    .run(commentary, source, matchId, seq);
}

export function markOutboxPublished(id: string): void {
  getDb()
    .prepare('UPDATE outbox_events SET published_at = ? WHERE id = ?')
    .run(new Date().toISOString(), id);
}

export function getBallsRange(matchId: string, afterSeq: number, upToSeqExclusive: number): BallRecord[] {
  const rows = getDb()
    .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? AND seq < ? ORDER BY seq ASC')
    .all(matchId, afterSeq, upToSeqExclusive) as Array<Record<string, unknown>>;
  return rows.map(mapBallRow);
}

export function getLeaderboard(matchId: string, cycleId: number): LeaderboardEntry[] {
  const rows = getDb()
    .prepare(
      `SELECT
         p.user_id AS userId,
         u.name AS name,
         COALESCE(SUM(CASE WHEN p.points IS NOT NULL THEN p.points ELSE 0 END), 0) AS totalPoints,
         COALESCE(SUM(CASE WHEN p.points = 10 THEN 1 ELSE 0 END), 0) AS exactHits,
         COALESCE(SUM(CASE WHEN p.points = 3 THEN 1 ELSE 0 END), 0) AS adjacentHits,
         COUNT(p.id) AS predictionsCount
       FROM predictions p
       INNER JOIN users u ON u.id = p.user_id
       WHERE p.match_id = ? AND p.cycle_id = ?
       GROUP BY p.user_id, u.name
       ORDER BY totalPoints DESC, exactHits DESC, p.user_id ASC`
    )
    .all(matchId, cycleId) as Array<Record<string, unknown>>;

  return rows.map((r) => ({
    userId: String(r.userId),
    name: String(r.name),
    totalPoints: Number(r.totalPoints),
    exactHits: Number(r.exactHits),
    adjacentHits: Number(r.adjacentHits),
    predictionsCount: Number(r.predictionsCount),
  }));
}

export function getUserPredictions(
  matchId: string,
  cycleId: number,
  userId: string
): PredictionRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM predictions
       WHERE match_id = ? AND cycle_id = ? AND user_id = ?
       ORDER BY innings DESC, over_num DESC`
    )
    .all(matchId, cycleId, userId) as Array<Record<string, unknown>>;
  return rows.map(mapPredictionRow);
}

export function insertPrediction(params: {
  matchId: string;
  cycleId: number;
  userId: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
}): PredictionRecord {
  const id = createId('pred');
  const createdAt = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO predictions (
        id, match_id, cycle_id, user_id, innings, over_num, bucket, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      params.matchId,
      params.cycleId,
      params.userId,
      params.innings,
      params.over,
      params.bucket,
      createdAt
    );

  return {
    id,
    matchId: params.matchId,
    cycleId: params.cycleId,
    userId: params.userId,
    innings: params.innings,
    over: params.over,
    bucket: params.bucket,
    actualRuns: null,
    points: null,
    scoredAt: null,
    createdAt,
  };
}

export function getRecentChatMessages(matchId: string, limit = 40): ChatMessageRecord[] {
  const rows = getDb()
    .prepare(
      `SELECT c.id, c.match_id, c.user_id, u.name AS user_name, c.text, c.created_at
       FROM chat_messages c
       INNER JOIN users u ON u.id = c.user_id
       WHERE c.match_id = ?
       ORDER BY c.created_at DESC
       LIMIT ?`
    )
    .all(matchId, limit) as Array<Record<string, unknown>>;

  return rows
    .reverse()
    .map((r) => ({
      id: String(r.id),
      matchId: String(r.match_id),
      userId: String(r.user_id),
      userName: String(r.user_name),
      text: String(r.text),
      createdAt: String(r.created_at),
    }));
}

export function insertChatMessage(matchId: string, userId: string, userName: string, text: string): ChatMessageRecord {
  const id = createId('chat');
  const createdAt = new Date().toISOString();
  getDb()
    .prepare('INSERT INTO chat_messages (id, match_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, matchId, userId, text, createdAt);
  return { id, matchId, userId, userName, text, createdAt };
}

export function saveInningsSummary(
  matchId: string,
  cycleId: number,
  innings: number,
  highlights: [string, string, string]
): void {
  const id = createId('isum');
  const createdAt = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO innings_summaries (id, match_id, cycle_id, innings, highlights_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(id, matchId, cycleId, innings, JSON.stringify(highlights), createdAt);
}

export function getInningsSummaries(
  matchId: string,
  cycleId: number
): Array<{ innings: number; highlights: [string, string, string] }> {
  const rows = getDb()
    .prepare(
      'SELECT innings, highlights_json FROM innings_summaries WHERE match_id = ? AND cycle_id = ? ORDER BY innings ASC'
    )
    .all(matchId, cycleId) as Array<{ innings: number; highlights_json: string }>;

  return rows.map((r) => {
    const parsed = JSON.parse(r.highlights_json) as [string, string, string];
    return { innings: Number(r.innings), highlights: parsed };
  });
}
