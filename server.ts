import 'dotenv/config';
import bcrypt from 'bcryptjs';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import jwt from 'jsonwebtoken';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import {
  AiServiceError,
  answerMatchQuestion,
  generateMatchRecommendations,
  moderateChatMessage,
} from './server/ai';
import {
  closeDb,
  createUser,
  findUserByEmail,
  findUserById,
  getBallsSince,
  getCycleBalls,
  getDb,
  getLeaderboard,
  getMatchRow,
  getRecentChatMessages,
  getUserPredictions,
  insertChatMessage,
  insertPrediction,
  listMatches,
  resetDbOnCorruption,
} from './server/db';
import {
  buildMatchStatsSnapshot,
  isPredictionOverUnlocked,
  SlidingWindowRateLimiter,
  toMatchSummary,
} from './server/domain';
import { ingestBall, startSimulator, stopSimulator } from './server/ingest';
import { wsHub } from './server/wsHub';
import type { AuthUser, UserRole } from './src/types/krikbuzz';

const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-in-production';
const CORS_ORIGIN = process.env.CORS_ORIGIN;

interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

const chatRateLimiter = new SlidingWindowRateLimiter(5, 10_000);

function signToken(user: AuthUser): string {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    return;
  }
  const token = header.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    return;
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as {
      sub?: string;
      email?: string;
      name?: string;
      role?: UserRole;
    };
    if (!decoded.sub) {
      res.status(401).json({ error: 'Invalid authentication token', code: 'UNAUTHORIZED' });
      return;
    }
    const dbUser = findUserById(decoded.sub);
    if (!dbUser) {
      res.status(401).json({ error: 'User no longer exists', code: 'UNAUTHORIZED' });
      return;
    }
    req.user = {
      id: dbUser.id,
      email: dbUser.email,
      name: dbUser.name,
      role: dbUser.role,
    };
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired token', code: 'UNAUTHORIZED' });
  }
}

function requireAdmin(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    return;
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin role required', code: 'FORBIDDEN' });
    return;
  }
  next();
}

const signupSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(6).max(128),
  name: z.string().trim().min(1).max(80),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(200),
  password: z.string().min(1).max(128),
});

const predictionSchema = z.object({
  innings: z.number().int().min(1).max(2),
  over: z.number().int().min(1).max(20),
  bucket: z.enum(['0-5', '6-10', '11+']),
});

const chatSchema = z.object({
  text: z.string().trim().min(1).max(500),
});

const askSchema = z.object({
  question: z.string().trim().min(1).max(400),
});

const recommendSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().trim().min(1).max(600),
      })
    )
    .min(1)
    .max(12),
});

const simulateSchema = z
  .object({
    runsBatter: z.number().int().min(0).max(6).optional(),
    extraType: z.enum(['none', 'wide', 'noball', 'bye', 'legbye']).optional(),
    extras: z.number().int().min(0).max(5).optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.string().trim().min(1).max(40).optional(),
    batter: z.string().trim().min(1).max(60).optional(),
    bowler: z.string().trim().min(1).max(60).optional(),
  })
  .optional();

function isUniqueConstraintError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const msg = String((err as { message?: unknown }).message || '');
  return msg.includes('UNIQUE constraint failed') || msg.includes('P2002');
}

export function createApp(): express.Express {
  getDb(); // Initialize schema and seed match/admin

  const app = express();
  app.use(
    cors({
      origin: CORS_ORIGIN ? CORS_ORIGIN.split(',').map((s) => s.trim()) : true,
      credentials: true,
    })
  );
  app.use(express.json({ limit: '100kb' }));

  // 1. Health
  app.get('/api/health', (_req, res) => {
    try {
      getDb().prepare('SELECT 1').get();
      res.status(200).json({ status: 'ok', db: 'ready' });
    } catch (err) {
      if (resetDbOnCorruption(err)) {
        res.status(200).json({ status: 'ok', db: 'recovered' });
        return;
      }
      res.status(503).json({ status: 'error', db: 'unavailable' });
    }
  });

  // 2. Signup (always assigns role "fan")
  app.post('/api/auth/signup', async (req, res) => {
    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid signup payload', code: 'VALIDATION_ERROR' });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const existing = findUserByEmail(email);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists', code: 'EMAIL_EXISTS' });
      return;
    }

    try {
      const passwordHash = await bcrypt.hash(parsed.data.password, 10);
      const user = createUser(email, passwordHash, parsed.data.name);
      const authUser: AuthUser = {
        id: user.id,
        email: user.email,
        name: user.name,
        role: 'fan',
      };
      const token = signToken(authUser);
      res.status(201).json({ token, user: authUser });
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        res.status(409).json({ error: 'An account with this email already exists', code: 'EMAIL_EXISTS' });
        return;
      }
      res.status(500).json({ error: 'Could not create account', code: 'INTERNAL_ERROR' });
    }
  });

  // 3. Login
  app.post('/api/auth/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid login payload', code: 'VALIDATION_ERROR' });
      return;
    }

    const user = findUserByEmail(parsed.data.email);
    if (!user) {
      res.status(401).json({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
      return;
    }

    const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
      return;
    }

    const authUser: AuthUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
    const token = signToken(authUser);
    res.status(200).json({ token, user: authUser });
  });

  // 4. List matches
  app.get('/api/matches', (_req, res) => {
    const matches = listMatches();
    res.status(200).json({ matches });
  });

  // 5. Balls replay since seq
  app.get('/api/matches/:id/balls', (req, res) => {
    const matchId = req.params.id;
    const match = getMatchRow(matchId);
    if (!match) {
      res.status(404).json({ error: 'Match not found', code: 'NOT_FOUND' });
      return;
    }

    const sinceRaw = req.query.since;
    let since = 0;
    if (sinceRaw !== undefined) {
      const str = String(sinceRaw);
      if (!/^\d+$/.test(str)) {
        res.status(400).json({ error: 'Query parameter "since" must be a non-negative integer', code: 'INVALID_SINCE' });
        return;
      }
      since = Number(str);
    }

    const balls = getBallsSince(matchId, since);
    res.status(200).json({ balls });
  });

  // Helper: deterministic stats snapshot for UI initial hydration
  app.get('/api/matches/:id/stats', (req, res) => {
    const match = getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found', code: 'NOT_FOUND' });
      return;
    }
    const summary = toMatchSummary(match);
    const cycleBalls = getCycleBalls(match.id, match.cycleId);
    const stats = buildMatchStatsSnapshot(summary, cycleBalls);
    res.status(200).json({ match: summary, stats });
  });

  // 6. Create prediction (auth required, lock & duplicate enforcement)
  app.post('/api/matches/:id/predictions', requireAuth, (req: AuthenticatedRequest, res) => {
    const match = getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found', code: 'NOT_FOUND' });
      return;
    }

    const parsed = predictionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid prediction payload', code: 'VALIDATION_ERROR' });
      return;
    }

    const { innings, over, bucket } = parsed.data;
    if (!isPredictionOverUnlocked(match.innings, match.legalBalls, innings, over, match.maxOvers)) {
      res.status(409).json({
        error: `Over ${over} (innings ${innings}) is already locked.`,
        code: 'OVER_LOCKED',
      });
      return;
    }

    try {
      const prediction = insertPrediction({
        matchId: match.id,
        cycleId: match.cycleId,
        userId: req.user!.id,
        innings,
        over,
        bucket,
      });
      res.status(201).json(prediction);
    } catch (err) {
      if (isUniqueConstraintError(err)) {
        res.status(409).json({
          error: `You already submitted a prediction for innings ${innings}, over ${over}.`,
          code: 'DUPLICATE_PREDICTION',
        });
        return;
      }
      res.status(500).json({ error: 'Could not save prediction', code: 'INTERNAL_ERROR' });
    }
  });

  // Helper: current user's predictions for active cycle
  app.get('/api/matches/:id/predictions/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const match = getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found', code: 'NOT_FOUND' });
      return;
    }
    const predictions = getUserPredictions(match.id, match.cycleId, req.user!.id);
    res.status(200).json({ cycleId: match.cycleId, predictions });
  });

  // 7. Leaderboard
  app.get('/api/matches/:id/leaderboard', (req, res) => {
    const match = getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found', code: 'NOT_FOUND' });
      return;
    }
    const leaderboard = getLeaderboard(match.id, match.cycleId);
    res.status(200).json({ matchId: match.id, cycleId: match.cycleId, leaderboard });
  });

  // Helper: list recent chat messages
  app.get('/api/matches/:id/chat', (req, res) => {
    const match = getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found', code: 'NOT_FOUND' });
      return;
    }
    const messages = getRecentChatMessages(match.id, 40);
    res.status(200).json({ messages });
  });

  // 8. Moderated rate-limited chat
  app.post('/api/matches/:id/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
    const match = getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found', code: 'NOT_FOUND' });
      return;
    }

    const parsed = chatSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Chat message must be 1 to 500 non-empty characters', code: 'VALIDATION_ERROR' });
      return;
    }

    // Strict order: Auth -> Validate -> Rate Limit -> Moderation -> Persist -> Broadcast
    const limit = chatRateLimiter.check(req.user!.id);
    if (!limit.allowed) {
      res.setHeader('Retry-After', String(limit.retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded. Try again in ${limit.retryAfterSec}s.`,
        code: 'RATE_LIMITED',
        retryAfter: limit.retryAfterSec,
      });
      return;
    }

    const moderation = await moderateChatMessage(parsed.data.text);
    if (!moderation.allowed) {
      res.status(422).json({
        error: moderation.reason || 'Message blocked by moderation',
        code: 'MODERATION_BLOCKED',
      });
      return;
    }

    const saved = insertChatMessage(match.id, req.user!.id, req.user!.name, parsed.data.text);
    wsHub.broadcast(match.id, {
      type: 'chat',
      id: saved.id,
      matchId: saved.matchId,
      userId: saved.userId,
      userName: saved.userName,
      text: saved.text,
      createdAt: saved.createdAt,
    });

    res.status(201).json(saved);
  });

  // 9. Grounded "Ask the Match"
  app.post('/api/matches/:id/ask', async (req, res) => {
    const match = getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found', code: 'NOT_FOUND' });
      return;
    }

    const parsed = askSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Question must be 1 to 400 non-empty characters', code: 'VALIDATION_ERROR' });
      return;
    }

    const summary = toMatchSummary(match);
    const cycleBalls = getCycleBalls(match.id, match.cycleId);
    const snapshot = buildMatchStatsSnapshot(summary, cycleBalls);
    const answer = await answerMatchQuestion(parsed.data.question, snapshot);
    res.status(200).json({ answer });
  });

  // 9b. AI Recommendation Chatbot (live-data-backed tactical & prediction picks)
  app.post('/api/matches/:id/recommend', async (req, res) => {
    const match = getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found', code: 'NOT_FOUND' });
      return;
    }

    const parsed = recommendSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid recommendation chat payload', code: 'VALIDATION_ERROR' });
      return;
    }

    const lastMsg = parsed.data.messages[parsed.data.messages.length - 1];
    if (!lastMsg || lastMsg.role !== 'user') {
      res.status(400).json({ error: 'Last message must be from user', code: 'VALIDATION_ERROR' });
      return;
    }

    try {
      const summary = toMatchSummary(match);
      const cycleBalls = getCycleBalls(match.id, match.cycleId);
      const snapshot = buildMatchStatsSnapshot(summary, cycleBalls);
      const result = await generateMatchRecommendations(parsed.data.messages, snapshot);
      res.status(200).json(result);
    } catch (err) {
      if (err instanceof AiServiceError) {
        res.status(err.status).json({ error: err.message, code: err.code });
        return;
      }
      res.status(502).json({ error: 'AI Coach failed to respond', code: 'AI_ERROR' });
    }
  });

  // 10. Admin simulate delivery
  app.post('/api/matches/:id/simulate', requireAuth, requireAdmin, (req, res) => {
    const match = getMatchRow(req.params.id);
    if (!match) {
      res.status(404).json({ error: 'Match not found', code: 'NOT_FOUND' });
      return;
    }

    const hasBody = req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0;
    const parsed = hasBody ? simulateSchema.safeParse(req.body) : { success: true as const, data: undefined };
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid simulation payload', code: 'VALIDATION_ERROR' });
      return;
    }

    try {
      const result = ingestBall(match.id, parsed.data);
      res.status(201).json(result);
    } catch {
      res.status(500).json({ error: 'Failed to ingest delivery', code: 'INTERNAL_ERROR' });
    }
  });

  // Fallback JSON error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err) {
      res.status(400).json({ error: 'Malformed JSON body', code: 'INVALID_JSON' });
      return;
    }
    res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
  });

  return app;
}

async function startServer(): Promise<void> {
  const app = createApp();
  const server = http.createServer(app);
  wsHub.attach(server);

  const isProd = process.env.NODE_ENV === 'production';
  const distPath = path.resolve(process.cwd(), 'dist');

  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[krikbuzz] HTTP + WS listening on http://localhost:${PORT}`);
    startSimulator();
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    stopSimulator();
    wsHub.close();
    const forceTimer = setTimeout(() => {
      closeDb();
      process.exit(0);
    }, 2000);
    forceTimer.unref();
    server.close(() => {
      clearTimeout(forceTimer);
      closeDb();
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

// Only auto-start when executed directly (allows integration tests to import createApp)
if (process.argv[1] && path.resolve(process.argv[1]).endsWith('server.ts')) {
  void startServer();
}
