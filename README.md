# Krikbuzz Live

Real-time cricket match centre featuring an authoritative Express + WebSocket backend, continuous ball simulator, transactional persistence, over predictions & live leaderboard, rate-limited moderated fan chat, grounded AI commentary & Q&A, headless client sync layer, and an animated broadcast match centre interface.

## Architecture & Data Flow

- **Server & Realtime Hub (`server.ts`, `server/wsHub.ts`)**: Single persistent Node.js process serving REST (`/api/*`), native WebSockets (`/ws`), and the React frontend on port `3000`.
- **Relational Store (`server/db.ts`, `prisma/schema.prisma`)**: Enforces all uniqueness and foreign-key invariants (`UNIQUE(match_id, seq)`, `UNIQUE(match_id, cycle_id, user_id, innings, over)`) using `node:sqlite` transactions locally, with an identical PostgreSQL `prisma/schema.prisma` ready for production deployment.
- **Pure Domain Engine (`server/domain.ts`)**: Shared single source of truth for cricket legality, overs formatting, run-rate math, prediction bucket mapping/scoring, over lock boundary checks, sliding-window rate limiting, deterministic moderation pre-filtering, and `buildMatchStatsSnapshot()`.
- **Ingestion & Simulator (`server/ingest.ts`)**: One atomic `ingestBall()` transaction handles sequential `last_seq` increments, ball insertion, over-end prediction scoring, innings transitions, and cycle rollover while preserving monotonic `lastSeq`.
- **Grounded AI Adapter (`server/ai.ts`)**: Server-side `@google/genai` Interactions API (`gemini-helium`, `store: false`) with strict timeouts and deterministic fallbacks for async ball commentary, chat moderation, "Ask the Match", and innings summaries.
- **Headless Client Sync Layer (`src/client/api.ts`, `src/client/sync.ts`)**: Typed API client + WebSocket state machine (`connecting | replaying | live | reconnecting | offline`) with `Map<seq, Ball>` deduplication, exponential backoff + jitter reconnect, and REST polling fallback.

## Key Engineering Guarantees

- **Zero-Gap / Zero-Duplicate Reconnect Replay**: Sockets connecting with `?since=<seq>` enter `REPLAYING` mode and buffer live broadcasts in memory while querying `seq > since` from the database, then drain buffered events strictly where `seq > lastSentSeq` before flipping atomically to `LIVE`.
- **Zero Invented AI Stats**: `/api/matches/:id/ask` never sends raw ball logs to the LLM; it passes only the deterministically aggregated `buildMatchStatsSnapshot()` JSON and refuses out-of-scope questions.
- **Concurrency Integrity**: All `ingestBall()` calls run inside an immediate SQL transaction incrementing `last_seq` atomically and scoring unscored predictions exactly once.
- **Non-Blocking Live Commentary**: AI commentary runs fire-and-forget strictly after the committed `"type": "ball"` WebSocket broadcast completes.

## Local Run & Verification Commands

- Start full-stack server: `npm run dev`
- Run unit tests: `npm run test:unit`
- Run 50-client WS load & reconnect replay check (with server running): `npm run verify:ws`
- Type-check & build: `npm run lint && npm run build`

## Deployment

Configure environment variables from `.env.example` (`GEMINI_API_KEY`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and optional `DATABASE_URL` / `REDIS_URL`), then deploy on a persistent Node.js host (`npm run build && npm start`) so WebSockets and the simulator remain active.
