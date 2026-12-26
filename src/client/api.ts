import type {
  AiRecommendResponse,
  AiRecommendTurn,
  AuthUser,
  BallRecord,
  ChatMessageRecord,
  LeaderboardEntry,
  MatchStatsSnapshot,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
  SimulateDeliveryPayload,
} from '../types/krikbuzz';

const TOKEN_STORAGE_KEY = 'krikbuzz_auth_token';
const USER_STORAGE_KEY = 'krikbuzz_auth_user';

export class ApiError extends Error {
  status: number;
  code?: string;
  retryAfter?: number;

  constructor(message: string, status: number, code?: string, retryAfter?: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export function persistAuth(token: string, user: AuthUser): void {
  try {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
    localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
  } catch {
    // ignore storage errors
  }
}

export function clearAuth(): void {
  try {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(USER_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init?.headers || {});
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...init, headers });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    retryAfter?: number;
  };

  if (!res.ok) {
    const retryHeader = res.headers.get('Retry-After');
    const retryAfter = retryHeader ? Number(retryHeader) : data.retryAfter;
    throw new ApiError(
      data.error || `Request failed (${res.status})`,
      res.status,
      data.code,
      Number.isFinite(retryAfter) ? retryAfter : undefined
    );
  }

  return data as T;
}

export const krikbuzzApi = {
  signup(email: string, password: string, name: string) {
    return request<{ token: string; user: AuthUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email, password, name }),
    });
  },
  login(email: string, password: string) {
    return request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },
  getMatches() {
    return request<{ matches: MatchSummary[] }>('/api/matches');
  },
  getMatchStats(matchId: string) {
    return request<{ match: MatchSummary; stats: MatchStatsSnapshot }>(`/api/matches/${matchId}/stats`);
  },
  getBallsSince(matchId: string, since = 0) {
    return request<{ balls: BallRecord[] }>(`/api/matches/${matchId}/balls?since=${since}`);
  },
  submitPrediction(matchId: string, innings: number, over: number, bucket: PredictionBucket) {
    return request<PredictionRecord>(`/api/matches/${matchId}/predictions`, {
      method: 'POST',
      body: JSON.stringify({ innings, over, bucket }),
    });
  },
  getMyPredictions(matchId: string) {
    return request<{ cycleId: number; predictions: PredictionRecord[] }>(
      `/api/matches/${matchId}/predictions/me`
    );
  },
  getLeaderboard(matchId: string) {
    return request<{ matchId: string; cycleId: number; leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${matchId}/leaderboard`
    );
  },
  getChat(matchId: string) {
    return request<{ messages: ChatMessageRecord[] }>(`/api/matches/${matchId}/chat`);
  },
  sendChat(matchId: string, text: string) {
    return request<ChatMessageRecord>(`/api/matches/${matchId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },
  askMatch(matchId: string, question: string) {
    return request<{ answer: string }>(`/api/matches/${matchId}/ask`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    });
  },
  recommend(matchId: string, messages: AiRecommendTurn[]) {
    return request<AiRecommendResponse>(`/api/matches/${matchId}/recommend`, {
      method: 'POST',
      body: JSON.stringify({ messages }),
    });
  },
  simulateBall(matchId: string, payload?: SimulateDeliveryPayload) {
    return request<{ ball: BallRecord; match: MatchSummary }>(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },
};
