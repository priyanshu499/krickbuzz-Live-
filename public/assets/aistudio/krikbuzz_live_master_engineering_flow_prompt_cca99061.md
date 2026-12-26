# MASTER BUILD PROMPT: KRIKBBUZZ LIVE (FUNCTIONAL & SYSTEM FLOW ONLY)

Act as a senior full-stack and distributed systems engineer.
Build **Krikbuzz Live**: a real-time cricket match centre backend, database layer, WebSocket hub, continuous ball simulator, prediction/leaderboard engine, moderated real-time chat, grounded AI pipeline, headless client-server sync layer, and automated verification suite.

**CRITICAL SCOPE RULE:** Do NOT propose, design, or prescribe UI layouts, visual styling, colors, component libraries, CSS, animations, or screen designs. Focus 100% on the actual architecture, data flow, state transitions, API/WebSocket contracts, concurrency guarantees, AI guardrails, client-server data synchronization logic, and tests.

---

## 1. System Architecture & Stack

Use a clean, deployable architecture that supports persistent WebSockets and background timers on a single server process (do NOT use serverless-only runtime primitives for WebSockets or the simulator):

- **Runtime & API + WS Server:** Node.js + TypeScript + Express + `ws` (native WebSockets attached to the same HTTP server and port, handling `/api/*` and `/ws`).
- **Database & ORM:** PostgreSQL + Prisma ORM (enforce invariants with DB-level constraints and transactions).
- **LLM Integration:** Provider-agnostic service adapter (`LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` via env vars, supporting Gemini / Groq / OpenRouter-compatible HTTP APIs) with strict timeouts and deterministic fallbacks.
- **Scaling Layer (Good-to-have G1, behind env flag):** Optional Redis (`ioredis`) pub/sub adapter enabled when `REDIS_URL` is configured; falls back cleanly to single-instance in-memory room hub when absent.
- **Validation & Security:** `zod` for all HTTP/WS input validation, `bcrypt` or `argon2` for password hashing, signed JWT Bearer auth (`JWT_SECRET`).

---

## 2. Exact Required Contract (Match Verbatim)

Implement every route and WebSocket path with exact field names and strict status codes:

1. **`GET /api/health`**
   - Public.
   - Returns `200 { "status": "ok" }` (verify server liveness; optionally include DB readiness check field without removing `"status": "ok"`).

2. **`POST /api/auth/signup`**
   - Body: `{ "email": string, "password": string, "name": string }`
   - Always assigns role `"fan"` server-side (ignore any incoming `role` field).
   - Duplicate email -> `409`.
   - Returns `201 { "token": string, "user": { "id", "email", "name", "role" } }`.

3. **`POST /api/auth/login`**
   - Body: `{ "email": string, "password": string }`
   - Invalid credentials -> `401`.
   - Returns `200 { "token": string, "user": { "id", "email", "name", "role" } }`.

4. **`GET /api/matches`**
   - Public.
   - Returns list of matches (must always include match `id: "demo"`), with authoritative current state: `id`, `title`, `teamA`, `teamB`, `status`, `cycleId`, `innings`, `battingTeam`, `bowlingTeam`, `runs`, `wickets`, `legalBalls`, `overs` (string formatted `"X.Y"`), `runRate` (string formatted to 2 decimals), `target`, `currentOver` (1-indexed), `nextPredictableOver`, `lastSeq`.

5. **`GET /api/matches/:id/balls?since=<seq>`**
   - Public. Unknown match -> `404`.
   - Default `since = 0` when omitted; reject negative or non-integer `since` with `400`.
   - Returns `200 { "balls": [...] }` containing every delivery where `seq > since`, strictly ordered by `seq ASC`.

6. **WebSocket `/ws?matchId=<id>&since=<seq>`**
   - Reject missing/unknown `matchId` with close code `1008`.
   - Every ball broadcast MUST be a JSON object containing `"type": "ball"` and a strictly increasing integer `"seq"`.
   - Other event types pushed on the same socket:
     - `"type": "snapshot"` (initial authoritative match summary on connect)
     - `"type": "commentary"` (`seq`, `commentary`)
     - `"type": "chat"` (`id`, `matchId`, `userId`, `userName`, `text`, `createdAt`)
     - `"type": "leaderboard_update"` (`matchId`, `cycleId`, `leaderboard`)
     - `"type": "innings_summary"` (G2 optional: `innings`, `highlights`: 3 strings)
     - `"type": "match_reset"` (`cycleId`, `lastSeq`, `match`)
     - `"type": "error"` (recoverable protocol errors)

7. **`POST /api/matches/:id/predictions`**
   - Requires Bearer auth (`401` if missing/invalid).
   - Body: `{ "innings": integer (1|2), "over": integer (1..20), "bucket": "0-5" | "6-10" | "11+" }`
   - Invalid bucket/over/innings -> `400`.
   - Over already started or finished (including past innings) -> `409` (`OVER_LOCKED`).
   - Duplicate prediction by same user for same `(matchId, cycleId, innings, over)` -> `409` (`DUPLICATE_PREDICTION`).
   - Returns `201` with created prediction record.

8. **`GET /api/matches/:id/leaderboard`**
   - Public. Unknown match -> `404`.
   - Aggregates scored prediction points per user for the match's active `cycleId`, ordered by `totalPoints DESC`, `exactHits DESC`, `userId ASC`.

9. **`POST /api/matches/:id/chat`**
   - Requires Bearer auth (`401` if missing/invalid).
   - Body: `{ "text": string }` (trimmed, non-empty, max length e.g. 500 -> else `400`).
   - Rate limit exceeded (> 5 messages in 10 seconds per user) -> `429` with `Retry-After` header.
   - Blocked by moderation -> `422` (`MODERATION_BLOCKED`); must NOT be persisted or broadcast.
   - Allowed -> persist in DB, broadcast `"type": "chat"` over WS, return `201` with saved message.

10. **`POST /api/matches/:id/ask`**
    - Public or authenticated (accept Bearer if present; do not block anonymous queries unless explicitly configured — verify requirement compatibility).
    - Body: `{ "question": string }` (trimmed, non-empty, max length e.g. 400 -> else `400`).
    - Returns `200 { "answer": string }`.

11. **`POST /api/matches/:id/simulate`**
    - Requires Bearer auth (`401` if missing/invalid) AND role `"admin"` (`403` if role is `"fan"`).
    - Optional deterministic payload (e.g., force `runsBatter`, `extraType`, `isWicket`, `wicketType`, `batter`, `bowler`) validated via `zod`, or random weighted delivery if body is empty.
    - Passes through the exact same transactional `ingestBall()` pipeline as the automatic simulator.
    - Returns `201` with the created ball and updated match snapshot.

---

## 3. Database Schema & Invariants (PostgreSQL + Prisma)

Enforce consistency in PostgreSQL, not solely in application memory:

- **`users`**
  - `id` (UUID/CUID PK)
  - `email` (UNIQUE, lowercase normalized)
  - `passwordHash`
  - `name`
  - `role` (enum: `fan` | `admin`, default `fan`)
  - `createdAt`

- **`matches`**
  - `id` (string PK, e.g., `"demo"`)
  - `title`, `teamA`, `teamB`
  - `status` (`live` | `innings_break` | `completed`)
  - `cycleId` (INT, default 1 — increments whenever `"demo"` loops to a fresh match)
  - `innings` (INT, 1 or 2)
  - `battingTeam`, `bowlingTeam`
  - `maxOvers` (INT, default 20)
  - `runs` (INT, default 0)
  - `wickets` (INT, default 0)
  - `legalBalls` (INT, default 0)
  - `target` (INT NULL)
  - `lastSeq` (INT, default 0 — **MONOTONICALLY INCREASING FOREVER; NEVER resets on match loop**)
  - `updatedAt`

- **`balls`**
  - `id` (PK)
  - `matchId` (FK -> `matches.id`)
  - `cycleId` (INT — scopes scoreboard, overs, predictions, and Q&A to the active match cycle)
  - `seq` (INT — unique monotonically increasing integer per match)
  - `innings` (INT, 1 or 2)
  - `over` (INT, 1-indexed: `Math.floor(legalBallsBefore / 6) + 1`)
  - `ballInOver` (INT, 1..6 for legal deliveries; repeats/labels extra delivery correctly without advancing legal count)
  - `isLegal` (BOOL — `extraType !== "wide" && extraType !== "noball"`)
  - `batter` (string), `bowler` (string)
  - `runsBatter` (INT), `extras` (INT), `totalRuns` (INT = `runsBatter + extras`)
  - `extraType` (enum: `none` | `wide` | `noball` | `bye` | `legbye`)
  - `isWicket` (BOOL), `wicketType` (string NULL), `dismissedBatter` (string NULL)
  - `commentary` (TEXT NULL)
  - `createdAt`
  - **Constraint:** `UNIQUE(matchId, seq)`
  - **Indexes:** `(matchId, seq ASC)`, `(matchId, cycleId, innings, over)`

- **`predictions`**
  - `id` (PK)
  - `matchId` (FK -> `matches.id`)
  - `cycleId` (INT)
  - `userId` (FK -> `users.id`)
  - `innings` (INT)
  - `over` (INT, 1-indexed)
  - `bucket` (enum/string: `"0-5"` | `"6-10"` | `"11+"`)
  - `actualRuns` (INT NULL)
  - `points` (INT NULL — `10`, `3`, or `0`)
  - `scoredAt` (TIMESTAMP NULL)
  - `createdAt`
  - **Constraint:** `UNIQUE(matchId, cycleId, userId, innings, over)`
  - **Index:** `(matchId, cycleId, userId)`

- **`chat_messages`**
  - `id` (PK)
  - `matchId` (FK -> `matches.id`)
  - `userId` (FK -> `users.id`)
  - `text` (TEXT)
  - `createdAt`
  - **Index:** `(matchId, createdAt DESC)`

### Cricket Arithmetic Rules (Single Shared Pure Module)
- Legal ball check: `isLegal = extraType !== "wide" && extraType !== "noball"`.
- Overs display: `overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}``.
- Run rate: `legalBalls > 0 ? (runs / (legalBalls / 6)).toFixed(2) : "0.00"`.
- Wickets on wide/noball rules: handle consistently (e.g., disallow bowler wickets on wides/noballs in simulator except run-out).
- Prediction bucket mapping:
  - `runs <= 5` -> `"0-5"`
  - `6 <= runs <= 10` -> `"6-10"`
  - `runs >= 11` -> `"11+"`
- Prediction scoring:
  - Exact bucket match -> `10` points.
  - Adjacent bucket (`"0-5" <-> "6-10"` or `"6-10" <-> "11+"`) -> `3` points.
  - Otherwise (`"0-5" <-> "11+"`) -> `0` points.

---

## 4. End-to-End Runtime Flows

### Flow A: Auth & Role Enforcement (M1)
1. Seed script creates match `"demo"` and 1 admin account using `ADMIN_EMAIL` / `ADMIN_PASSWORD` / `ADMIN_NAME` env vars (fail safely or warn if missing in production; never hardcode live secrets).
2. Signup forces `role: "fan"`, hashes password, inserts user, signs JWT containing `{ sub: user.id, role: user.role, email, name }`.
3. `requireAuth` middleware validates `Authorization: Bearer <token>`, checks user still exists (or trusts verified claim + role check), attaches `req.user`.
4. `requireAdmin` verifies `req.user.role === "admin"`; otherwise returns `403`.

### Flow B: Atomic Ball Ingestion & Infinite Demo Simulator (M2)
Build one authoritative transactional function `ingestBall(matchId, deliveryInput)`:
1. Inside a single Prisma `$transaction`:
   - Atomically lock/increment match sequence: `UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1 RETURNING ...` (prevents duplicate `seq` under concurrent simulator + admin `/simulate` calls).
   - Determine `isLegal`, `over`, `ballInOver`, `newRuns`, `newWickets`, `newLegalBalls`.
   - Insert row into `balls` with `seq = updatedMatch.lastSeq` and `cycleId = updatedMatch.cycleId`.
   - Update `matches` row with `runs`, `wickets`, `legalBalls`.
   - **Over completion check:** If `(isLegal && newLegalBalls % 6 === 0)` OR innings just ended mid-over:
     - Sum `totalRuns` (batter + ALL extras) for all balls in `(matchId, cycleId, innings, completedOver)`.
     - Score all unscored `predictions` for that `(matchId, cycleId, innings, completedOver)` atomically inside the same transaction.
   - **Innings / Match end check:** End innings when `newLegalBalls >= maxOvers * 6` OR `newWickets >= 10` OR (`innings === 2 && target !== null && newRuns >= target`).
     - If Innings 1 ends: transition match to Innings 2 (`target = newRuns + 1`, swap `battingTeam` / `bowlingTeam`, reset `runs=0, wickets=0, legalBalls=0`).
     - If Innings 2 ends: mark cycle complete, then immediately start next loop (`cycleId = cycleId + 1`, `innings = 1`, swap teams back or rotate squads, reset `runs=0, wickets=0, legalBalls=0, target=null`) while **preserving `lastSeq` monotonically** so `since=<seq>` replay never breaks.
2. **After transaction commits** (never before commit!):
   - Immediately publish `{ type: "ball", seq, ball, match: matchSnapshot }` to the WebSocket hub (and Redis pub/sub if enabled).
   - If predictions were scored, publish `{ type: "leaderboard_update", ... }`.
   - If innings ended, enqueue non-blocking G2 AI innings summary generation (when enabled).
   - If match looped to a new cycle, publish `{ type: "match_reset", cycleId, lastSeq, match }`.
   - **Fire-and-forget async task:** trigger Flow E(a) commentary generation without awaiting it in the ingestion/broadcast path.

**Simulator loop:**
- Starts on server boot when `SIM_ENABLED !== "false"`.
- Drives `matchId = "demo"` at `SIM_INTERVAL_MS` (default `2800ms`, always `<= 3000ms`), using realistic weighted delivery outcomes and rotating synthetic batting/bowling lineups so stats, partnerships, top scorers, and bowling figures are rich and varied.
- Prevents overlapping ticks (use sequential `setTimeout` after previous `ingestBall()` resolves, never blind `setInterval`).
- Cleans up timer cleanly on `SIGTERM` / `SIGINT`.

### Flow C: WebSocket Hub & Lossless Reconnect Replay (M3)
Guarantee **strictly ordered, zero-gap, zero-duplicate delivery** even when live balls commit while a client is reconnecting:

1. Client connects to `/ws?matchId=<id>` with optional `&since=<seq>`.
2. Validate `matchId` exists and `since` (if provided) is a non-negative integer.
3. Attach socket to match room with state:
   - If `since` is omitted: send `"type": "snapshot"` with current match state and enter state `LIVE`.
   - If `since` is provided:
     1. Register socket in room with state **`REPLAYING`** and an empty in-memory array `pendingBuffer = []`.
     2. Any live event emitted for `matchId` while state is `REPLAYING` is **pushed into `pendingBuffer`** instead of written to the socket.
     3. Query DB: `SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`.
     4. Send `"type": "snapshot"` followed by every queried replay ball in ascending `seq` order, tracking `lastSentSeq`.
     5. Drain `pendingBuffer` synchronously:
        - For buffered `"ball"` messages: send ONLY if `msg.seq > lastSentSeq`, updating `lastSentSeq`.
        - For non-ball messages (`commentary`, `chat`, `leaderboard_update`, `match_reset`): forward in arrival order.
     6. Atomically flip socket state to **`LIVE`**.
4. **Broadcast performance (50+ clients within < 1s):**
   - Serialize JSON **once per event** (`const payload = JSON.stringify(event)`), not once per socket.
   - Iterate `Set<Client>` in the room, skip closed/non-OPEN sockets, handle send errors cleanly without crashing the fan-out loop.
5. **Liveness:** Run periodic ping/pong heartbeats (e.g., every 25s) to terminate zombie connections and prevent memory leaks.
6. **G1 (Optional Redis Scaling):** When `REDIS_URL` is present, publish committed events to Redis channel `krikbuzz:match:<id>`; every server instance subscribes and fans out to its locally connected sockets. Keep the simulator running on only one leader process (or guarded by a Redis lock / `RUN_SIMULATOR=true`).

### Flow D: Predictions Locking & Live Leaderboard (M4)
1. Validate auth, `matchId`, `innings`, `over`, `bucket`.
2. Inside DB read/write check:
   - Confirm `innings >= match.innings`.
   - If `innings === match.innings`, confirm `match.legalBalls < (over - 1) * 6` (i.e., the first ball of `over` has NOT been bowled yet). If `match.legalBalls >= (over - 1) * 6`, return `409 OVER_LOCKED`.
   - Insert into `predictions` scoped to `match.cycleId`.
   - Catch DB unique violation (`P2002`) -> return `409 DUPLICATE_PREDICTION`.
3. Scoring runs exclusively inside `ingestBall()` when the over closes (6th legal ball or early innings end). Never trust client requests to score predictions.
4. `GET /api/matches/:id/leaderboard` runs SQL aggregation scoped to `(matchId, cycleId)` returning `userId`, `name`, `totalPoints`, `exactHits`, `adjacentHits`, `predictionsCount`.

### Flow E: Fan Chat, Rate Limiting & AI Moderation (M5)
Enforce this **strict order of operations** (do NOT burn LLM tokens on unauthenticated, invalid, or spammed requests):
1. Authenticate Bearer token (`401`).
2. Validate body `{ text }` (`400`).
3. **Sliding-window rate limiter** (in-memory `Map<userId, number[]>` with periodic pruning; Redis sorted set when `REDIS_URL` is set): allow max `5` requests in any rolling `10,000ms` window per `userId`. Exceeded -> return **`429`** immediately with `Retry-After` header.
4. **Moderation check:**
   - Step 1: Fast deterministic pre-filter (normalized profanity/slur/threat regex list) -> block immediately if matched.
   - Step 2: LLM moderation classifier with short timeout (~3s) returning strict JSON `{ "allowed": boolean, "reason": string }`.
   - If blocked by either step -> return **`422`** `{ "error": "Message blocked by moderation", "reason": "..." }`. Do NOT insert into DB or broadcast.
   - Define explicit fallback on LLM timeout/error: rely on deterministic regex pre-filter and log moderation degradation metric (never silently crash the endpoint).
5. Insert approved message into `chat_messages` and broadcast `{ "type": "chat", ... }` to the match room. Return `201`.

### Flow F: Strictly Grounded AI Pipelines (M6)
1. **(a) Async Ball Commentary (Never Blocks Live Feed):**
   - Triggered strictly asynchronously after WS `"type": "ball"` broadcast.
   - Input JSON to LLM contains **ONLY that single delivery** (`over`, `ballInOver`, `batter`, `bowler`, `runsBatter`, `extras`, `extraType`, `isWicket`, `wicketType`, `dismissedBatter`).
   - System prompt: produce exactly 1 crisp commentary sentence using ONLY fields in the JSON. Forbid inventing prior deliveries, cumulative stats, stadium details, or player history.
   - Enforce short timeout (~3s). On error/timeout/empty response/suspicious hallucinated refusal, use deterministic template generator based solely on delivery fields (e.g., wicket/four/six/wide/noball/dot/runs).
   - Update `balls.commentary` where `(matchId, seq)` and broadcast `{ "type": "commentary", "seq", "commentary" }`.

2. **(b) "Ask the Match" (Zero Invented Stats):**
   - **NEVER** pass raw unaggregated ball logs and ask the LLM to count.
   - Step 1: Query all `balls` rows for `(matchId, match.cycleId)` and run a pure, unit-tested deterministic aggregation function `buildMatchStatsSnapshot(match, balls)` computing:
     - Scoreboard: `runs`, `wickets`, `overs`, `runRate`, `innings`, `target`, `requiredRuns`, `remainingLegalBalls`, `requiredRunRate` (if innings 2).
     - Batting scorecard per `(innings, batter)`: `runs`, `ballsFaced` (exclude wides), `fours`, `sixes`, `strikeRate`, `isOut`, `dismissal`.
     - Bowling figures per `(innings, bowler)`: `legalBalls`, `overs`, `runsConceded` (exclude byes/legbyes), `wickets` (exclude run-outs), `economy`, `wides`, `noBalls`.
     - `topScorer` (current innings & overall cycle), `bestBowler`, `lastWicket`, `currentBatters`, `recentBalls` (last 12 deliveries), `extrasBreakdown`, `overByOverRuns`.
   - Step 2: Pass ONLY this JSON snapshot + user question to the LLM with system prompt:
     - Answer concisely using ONLY exact numbers and facts from the provided JSON.
     - Copy every number verbatim — do NOT recalculate or speculate.
     - If the question asks for anything absent from the JSON (e.g., toss, weather, pitch report, stadium name, historical records, future outcomes, win probabilities, player biographies, off-topic trivia), refuse clearly by stating the stored match data does not contain that information.
   - Handle LLM failure/timeout gracefully with a deterministic fallback message (never leak stack traces or API keys).

3. **(c) Optional G2 Innings Summary:**
   - When an innings ends, pass the deterministic innings stats snapshot to the LLM requesting exactly 3 grounded highlight strings (JSON array of length 3). Validate schema, fallback deterministically on failure, broadcast `{ "type": "innings_summary", "innings", "highlights" }`.

---

## 5. Headless Client-Side Data & Sync Flow (NO UI)

Provide clean, framework-agnostic client modules/hooks (or API/WS controller service) demonstrating the complete consumer contract without prescribing visual layout:

- **Auth & API Client:** Stores JWT token, attaches `Authorization: Bearer <token>`, surfaces typed errors for `400`, `401`, `403`, `409` (`OVER_LOCKED` / `DUPLICATE_PREDICTION`), `422` (`MODERATION_BLOCKED`), and `429` (`RATE_LIMITED` + `retryAfter`).
- **Realtime Sync State Machine:**
  - Tracks `connectionState` (`connecting` | `replaying` | `live` | `reconnecting` | `offline`) and `lastSeq` (updated strictly monotonically).
  - Deduplicates balls by `seq` using a `Map<number, Ball>` or sorted array insertion keyed on `seq`.
  - On disconnect, reconnects using exponential backoff + jitter to `/ws?matchId=<id>&since=${lastSeq}`.
  - If WS fails repeatedly, falls back to polling `GET /api/matches/:id/balls?since=${lastSeq}` until WS recovers.
  - Merges `"type": "commentary"` into existing ball record by `seq`.
  - Resets active cycle scoreboard state cleanly on `"type": "match_reset"` while retaining the monotonic `lastSeq`.
  - Handles `"type": "chat"` and `"type": "leaderboard_update"` streams independently of ball replay.

---

## 6. Security, Concurrency & Reliability Checklist

- Validate required env vars on startup (`DATABASE_URL`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, LLM keys) with clear error messages.
- Parameterized queries via Prisma everywhere; zero SQL string interpolation.
- Strict CORS allowlist via `CORS_ORIGIN`.
- Consistent JSON error shape `{ "error": string, "code"?: string }`; never return stack traces to clients.
- Guard against race conditions on:
  - Concurrent `ingestBall()` calls (DB atomic `last_seq` increment inside transaction + `UNIQUE(matchId, seq)`).
  - Concurrent duplicate predictions (`UNIQUE(matchId, cycleId, userId, innings, over)`).
  - Live balls arriving mid-replay (`REPLAYING` per-socket `pendingBuffer` + `seq > lastSentSeq` dedup).
- Emit lightweight structured logs: ball `seq` ingestion latency, WS broadcast duration, active client count, moderation blocks, LLM timeout/fallback count.

---

## 7. Staged Execution Plan

Execute in this exact sequence; verify each phase compiles and passes before moving forward:

1. **Stage 1 — Project Setup & DB:** TypeScript config, Prisma schema, migrations, seed script (`demo` match + admin user), env loader, `.env.example`.
2. **Stage 2 — Pure Domain Engine:** Cricket arithmetic helpers (`isLegal`, `overs`, `runRate`), prediction bucket/scoring helpers, deterministic `buildMatchStatsSnapshot()`, weighted ball generator, deterministic commentary fallback.
3. **Stage 3 — Auth & Health:** `/api/health`, `/api/auth/signup`, `/api/auth/login`, `requireAuth`, `requireAdmin`.
4. **Stage 4 — Ingestion & Simulator:** Transactional `ingestBall()`, over-end scoring, innings/cycle rollover with monotonic `lastSeq`, sequential simulator loop for `demo`, `POST /api/matches/:id/simulate` (admin only), `GET /api/matches`, `GET /api/matches/:id/balls?since=<seq>`.
5. **Stage 5 — WebSocket Hub & Replay:** `/ws?matchId=<id>&since=<seq>`, `REPLAYING -> LIVE` buffer handoff, single-serialization broadcast, heartbeat cleanup, optional Redis pub/sub adapter (G1).
6. **Stage 6 — Predictions & Leaderboard:** `POST /api/matches/:id/predictions`, lock enforcement, duplicate mapping (`409`), `GET /api/matches/:id/leaderboard`, WS leaderboard updates.
7. **Stage 7 — Fan Chat:** Rate limiter (`429`), deterministic pre-filter + LLM moderation (`422`), persistence, WS broadcast.
8. **Stage 8 — Grounded AI:** Async commentary worker (never blocking live feed), `POST /api/matches/:id/ask` grounded solely on `buildMatchStatsSnapshot()`, optional G2 innings summary.
9. **Stage 9 — Headless Client Sync Layer:** Typed API client + WS reconnect/replay controller.
10. **Stage 10 — Tests, Load Script & Docs:** Automated tests + 50-client WS benchmark + `README.md`.

---

## 8. Mandatory Automated Verification Suite

Write and run tests proving every requirement works end-to-end:

1. **Unit Tests:**
   - Overs & run rate calculation across wides, noballs, byes, legbyes, legal deliveries.
   - Prediction bucket mapping and scoring (`10` exact, `3` adjacent, `0` far).
   - Prediction locking boundary (`legalBalls === (over - 1) * 6 - 1` allowed vs `=== (over - 1) * 6` locked).
   - Sliding-window rate limiter (5 allowed in 10s, 6th rejected with `429`, allowed again after window slides).
   - `buildMatchStatsSnapshot()` accuracy (batter runs excluding wides from balls faced, bowler runs excluding byes/legbyes, wickets excluding run-outs, top scorer, economy).
   - Commentary & Ask fallback behavior when LLM fails/times out.

2. **Contract / Integration Tests:**
   - `GET /api/health` -> `200 { status: "ok" }`.
   - Signup creates `fan` (ignores injected `role: "admin"`).
   - `POST /api/matches/demo/simulate` -> `401` unauthenticated, `403` for `fan`, `201` for `admin`.
   - `GET /api/matches/demo/balls?since=<seq>` returns strictly ascending `seq > since`.
   - Duplicate prediction -> `409`; locked over prediction -> `409`.
   - Chat -> `422` on mocked/abusive text (not persisted, not broadcast); `429` on 6th msg in 10s.
   - Ask endpoint returns grounded numbers from seeded balls and refuses out-of-scope questions.
   - Match rollover increments `cycleId`, resets scoreboard to `0/0 (0.0)`, and keeps `seq` strictly increasing.

3. **Realtime Load & Reconnect Replay Verification Script (`scripts/verify-ws.ts`):**
   - Connects **50 concurrent WebSocket clients** to `/ws?matchId=demo`.
   - Triggers balls via admin `/simulate` and measures receive latency from broadcast timestamp to last client receipt (assert `< 1000ms` for all 50 clients).
   - Disconnects a subset of clients, fires multiple deliveries (including during the reconnect window), reconnects with `?matchId=demo&since=<lastSeq>`, and asserts:
     - Zero missing `seq` values.
     - Zero duplicate `seq` values.
     - Strictly increasing `seq` order from first replay ball through subsequent live balls.

---

## 9. Deliverables

1. Clean, typed source code for backend, simulator, WS hub, AI adapter, optional Redis adapter, and headless client sync layer.
2. Prisma schema, migrations, and seed script (`demo` match + admin account).
3. `.env.example` listing every variable without real secrets.
4. Full unit test suite, integration/contract test suite, and `scripts/verify-ws.ts`.
5. `README.md` containing: architecture data-flow summary, exact API/WS contract reference, environment setup, local run & test commands, deployment steps (persistent host for API/WS/simulator + Postgres), and concise notes explaining:
   - How reconnect replay avoids gaps and duplicates.
   - How the system prevents the LLM from inventing stats.
   - How concurrency preserves `seq`, overs, and prediction integrity.
   - Why AI commentary never slows down the live feed.