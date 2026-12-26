import { GoogleGenAI } from '@google/genai';
import {
  buildDeterministicCommentary,
  buildDeterministicInningsHighlights,
  checkDeterministicModeration,
} from './domain';
import type { BallRecord, MatchStatsSnapshot } from '../src/types/krikbuzz';

const LLM_MODEL = process.env.LLM_MODEL || 'gemini-helium';
const LLM_TIMEOUT_MS = 3500;

let sharedClient: GoogleGenAI | null = null;
let fallbackCount = 0;

export function getAiFallbackCount(): number {
  return fallbackCount;
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY || process.env.LLM_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  if (!sharedClient) {
    sharedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return sharedClient;
}

async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('LLM_TIMEOUT')), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function generateGroundedBallCommentary(
  ball: BallRecord
): Promise<{ text: string; source: 'ai' | 'fallback' }> {
  const fallback = buildDeterministicCommentary(ball);
  const ai = getGeminiClient();
  if (!ai) return { text: fallback, source: 'fallback' };

  const singleDelivery = {
    over: ball.over,
    ballInOver: ball.ballInOver,
    batter: ball.batter,
    bowler: ball.bowler,
    runsBatter: ball.runsBatter,
    extras: ball.extras,
    extraType: ball.extraType,
    isWicket: ball.isWicket,
    wicketType: ball.wicketType,
    dismissedBatter: ball.dismissedBatter,
  };

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: LLM_MODEL,
        system_instruction:
          'You are a concise cricket commentator. Write exactly 1 crisp commentary sentence using ONLY the fields in the provided JSON delivery. Never invent prior deliveries, cumulative stats, stadium names, weather, or player history. No emojis.',
        input: JSON.stringify(singleDelivery),
        generation_config: { thinking_level: 'minimal' },
        store: false,
      }),
      LLM_TIMEOUT_MS
    );

    const text = interaction.output_text?.trim();
    if (!text || text.length > 260) {
      fallbackCount += 1;
      return { text: fallback, source: 'fallback' };
    }
    return { text, source: 'ai' };
  } catch {
    fallbackCount += 1;
    return { text: fallback, source: 'fallback' };
  }
}

export async function moderateChatMessage(
  text: string
): Promise<{ allowed: boolean; reason?: string; degraded?: boolean }> {
  // Step 1: fast deterministic pre-filter
  const deterministic = checkDeterministicModeration(text);
  if (!deterministic.allowed) {
    return deterministic;
  }

  // Step 2: optional LLM classifier with strict timeout & graceful degradation
  const ai = getGeminiClient();
  if (!ai) return { allowed: true };

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: LLM_MODEL,
        system_instruction:
          'Moderate a live cricket fan chat message. Return JSON with boolean "allowed" and concise string "reason". Block harassment, hate speech, threats, severe profanity, doxxing, or spam/match-fixing scams. Allow normal sports banter, cheering, and cricket criticism.',
        input: `Message: ${JSON.stringify(text)}`,
        generation_config: { thinking_level: 'minimal' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              allowed: { type: 'boolean' },
              reason: { type: 'string' },
            },
            required: ['allowed', 'reason'],
          },
        },
        store: false,
      }),
      LLM_TIMEOUT_MS
    );

    const raw = interaction.output_text?.trim();
    if (!raw) return { allowed: true, degraded: true };
    const parsed = JSON.parse(raw) as { allowed?: unknown; reason?: unknown };
    if (typeof parsed.allowed === 'boolean') {
      return {
        allowed: parsed.allowed,
        reason: typeof parsed.reason === 'string' ? parsed.reason : undefined,
      };
    }
    return { allowed: true, degraded: true };
  } catch {
    fallbackCount += 1;
    console.warn('[moderation] LLM timeout/error; fell back to deterministic pre-filter');
    return { allowed: true, degraded: true };
  }
}

function buildDeterministicAskFallback(question: string, snapshot: MatchStatsSnapshot): string {
  const q = question.toLowerCase();
  const outOfScopeKeywords = [
    'weather',
    'rain',
    'pitch',
    'toss',
    'stadium',
    'venue',
    'crowd',
    'umpire',
    'win probability',
    'who will win',
    'predict',
    'history',
    'world cup',
    'biography',
    'age',
    'captain',
    'coach',
    'president',
  ];
  if (outOfScopeKeywords.some((kw) => q.includes(kw))) {
    return 'The stored match data does not contain that information.';
  }
  if (q.includes('top scorer') || q.includes('most runs') || q.includes('highest')) {
    const top = snapshot.topScorer ?? snapshot.overallTopScorer;
    return top
      ? `${top.batter} is the top scorer with ${top.runs} runs off ${top.ballsFaced} balls (SR ${top.strikeRate}, ${top.fours} fours, ${top.sixes} sixes).`
      : 'No batting figures are recorded yet in the active cycle.';
  }
  if (q.includes('best bowler') || q.includes('most wickets') || q.includes('wicket')) {
    if (q.includes('last wicket') && snapshot.lastWicket) {
      const lw = snapshot.lastWicket;
      return `The last wicket was ${lw.batter} (${lw.wicketType ?? 'out'}) off ${lw.bowler} at ${lw.over - 1}.${lw.ballInOver}.`;
    }
    const b = snapshot.bestBowler;
    return b
      ? `${b.bowler} leads the bowling with ${b.wickets}/${b.runsConceded} in ${b.overs} overs (economy ${b.economy}).`
      : 'No bowling figures are recorded yet in the active cycle.';
  }
  if (q.includes('score') || q.includes('run rate') || q.includes('over')) {
    const s = snapshot.scoreboard;
    const chase =
      s.target !== null && s.requiredRuns !== null && s.remainingLegalBalls !== null
        ? ` Target is ${s.target} (${s.requiredRuns} needed from ${s.remainingLegalBalls} balls, RRR ${s.requiredRunRate ?? '0.00'}).`
        : '';
    return `${snapshot.battingTeam} is ${s.runs}/${s.wickets} in ${s.overs} overs (run rate ${s.runRate}).${chase}`;
  }
  if (q.includes('extra')) {
    const e = snapshot.extrasBreakdown;
    return `Extras total ${e.total}: ${e.wides} wides, ${e.noballs} no-balls, ${e.byes} byes, and ${e.legbyes} leg-byes.`;
  }
  return `${snapshot.battingTeam} is currently ${snapshot.scoreboard.runs}/${snapshot.scoreboard.wickets} after ${snapshot.scoreboard.overs} overs (run rate ${snapshot.scoreboard.runRate}). Ask about top scorer, best bowler, last wicket, extras, or current score.`;
}

export async function answerMatchQuestion(
  question: string,
  snapshot: MatchStatsSnapshot
): Promise<string> {
  const ai = getGeminiClient();
  if (!ai) {
    return buildDeterministicAskFallback(question, snapshot);
  }

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: LLM_MODEL,
        system_instruction:
          'You are Krikbuzz Live Match Analyst. Answer concisely (1-3 sentences) using ONLY exact facts and numbers from the provided JSON match stats snapshot. Copy every number verbatim — do NOT recalculate or speculate. If the question asks for anything absent from the JSON (such as toss, weather, pitch report, stadium name, historical records, future outcomes, win probabilities, player biographies, or off-topic trivia), refuse clearly by stating: "The stored match data does not contain that information."',
        input: JSON.stringify({ question, matchStats: snapshot }),
        generation_config: { thinking_level: 'low' },
        store: false,
      }),
      6000
    );

    const text = interaction.output_text?.trim();
    if (!text) {
      fallbackCount += 1;
      return buildDeterministicAskFallback(question, snapshot);
    }
    return text;
  } catch {
    fallbackCount += 1;
    return buildDeterministicAskFallback(question, snapshot);
  }
}

export async function generateInningsSummary(
  snapshot: MatchStatsSnapshot,
  inningsNum: number
): Promise<[string, string, string]> {
  const fallback = buildDeterministicInningsHighlights(snapshot, inningsNum);
  const ai = getGeminiClient();
  if (!ai) return fallback;

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: LLM_MODEL,
        system_instruction:
          'Summarize the completed cricket innings into EXACTLY 3 concise highlight strings using ONLY exact numbers from the provided JSON. Never invent stats or details.',
        input: JSON.stringify({ innings: inningsNum, matchStats: snapshot }),
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        store: false,
      }),
      4500
    );
    const parsed = JSON.parse(interaction.output_text?.trim() || '[]') as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.length === 3 &&
      parsed.every((item) => typeof item === 'string' && item.trim().length > 0)
    ) {
      return [parsed[0], parsed[1], parsed[2]];
    }
    return fallback;
  } catch {
    fallbackCount += 1;
    return fallback;
  }
}

export interface RecommendInputTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface RecommendOutput {
  reply: string;
  recommendations: Array<{
    title: string;
    category: 'prediction' | 'strategy' | 'player' | 'match';
    confidence: 'High' | 'Medium' | 'Low';
    reason: string;
  }>;
  source: 'ai';
}

export class AiServiceError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = 'AI_SERVICE_ERROR') {
    super(message);
    this.name = 'AiServiceError';
    this.status = status;
    this.code = code;
  }
}

export async function generateMatchRecommendations(
  messages: RecommendInputTurn[],
  snapshot: MatchStatsSnapshot
): Promise<RecommendOutput> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new AiServiceError(
      'AI recommendations are not configured right now.',
      503,
      'AI_UNAVAILABLE'
    );
  }

  const trimmedHistory = messages.slice(-10);
  const latestUser = trimmedHistory[trimmedHistory.length - 1]?.content ?? '';
  const historyTranscript = trimmedHistory
    .slice(0, -1)
    .map((m) => `${m.role === 'user' ? 'Fan' : 'AI Coach'}: ${m.content}`)
    .join('\n');

  const systemInstruction = [
    'You are Krikbuzz AI Coach, a smart cricket recommendation chatbot embedded in a live T20 match centre.',
    'Give practical, data-backed recommendations grounded in the provided live matchStats JSON: over-bucket picks (0-5, 6-10, 11+ runs), bowling/batting tactical suggestions, standout players to watch, or chase/defending plans.',
    'Never invent stadium names, weather, pitch reports, or past tournament stats not in the JSON.',
    'Respond with JSON matching the schema: a concise conversational "reply" (2-4 plain sentences, no markdown asterisks) and 1-3 crisp "recommendations" cards.',
    'Each recommendation card has: "title" (short, max 48 chars), "category" ("prediction" | "strategy" | "player" | "match"), "confidence" ("High" | "Medium" | "Low"), and "reason" (1 crisp sentence referencing exact live match figures).',
  ].join(' ');

  const inputPayload = JSON.stringify({
    conversationHistory: historyTranscript || undefined,
    userRequest: latestUser,
    matchStats: snapshot,
  });

  try {
    const interaction = await withTimeout(
      ai.interactions.create({
        model: LLM_MODEL,
        system_instruction: systemInstruction,
        input: inputPayload,
        generation_config: { thinking_level: 'low' },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              reply: { type: 'string' },
              recommendations: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    category: {
                      type: 'string',
                      enum: ['prediction', 'strategy', 'player', 'match'],
                    },
                    confidence: {
                      type: 'string',
                      enum: ['High', 'Medium', 'Low'],
                    },
                    reason: { type: 'string' },
                  },
                  required: ['title', 'category', 'confidence', 'reason'],
                },
              },
            },
            required: ['reply', 'recommendations'],
          },
        },
        store: false,
      }),
      12000
    );

    const raw = interaction.output_text?.trim();
    if (!raw) {
      throw new AiServiceError('Empty response from AI Coach. Please try again.', 502, 'AI_EMPTY');
    }

    let parsed: {
      reply?: unknown;
      recommendations?: unknown;
    };
    try {
      parsed = JSON.parse(raw) as { reply?: unknown; recommendations?: unknown };
    } catch {
      return {
        reply: raw,
        recommendations: [],
        source: 'ai',
      };
    }

    const reply =
      typeof parsed.reply === 'string' && parsed.reply.trim().length > 0
        ? parsed.reply.trim()
        : 'Here are my latest match recommendations based on live data.';

    const allowedCategories = new Set(['prediction', 'strategy', 'player', 'match']);
    const allowedConfidence = new Set(['High', 'Medium', 'Low']);

    const recs: RecommendOutput['recommendations'] = Array.isArray(parsed.recommendations)
      ? parsed.recommendations
          .filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === 'object'
          )
          .slice(0, 3)
          .map((item) => ({
            title: String(item.title ?? 'Match Insight').slice(0, 64),
            category: allowedCategories.has(String(item.category))
              ? (String(item.category) as RecommendOutput['recommendations'][number]['category'])
              : 'match',
            confidence: allowedConfidence.has(String(item.confidence))
              ? (String(item.confidence) as RecommendOutput['recommendations'][number]['confidence'])
              : 'Medium',
            reason: String(item.reason ?? '').slice(0, 220),
          }))
          .filter((item) => item.reason.length > 0)
      : [];

    return {
      reply,
      recommendations: recs,
      source: 'ai',
    };
  } catch (err) {
    if (err instanceof AiServiceError) throw err;
    const msg = err instanceof Error ? err.message : 'AI recommendation request failed';
    if (msg === 'LLM_TIMEOUT') {
      throw new AiServiceError('AI Coach timed out. Please try again.', 504, 'AI_TIMEOUT');
    }
    throw new AiServiceError(
      'Unable to reach AI Coach right now. Please try again shortly.',
      502,
      'AI_UPSTREAM_ERROR'
    );
  }
}

