import { krikbuzzApi } from './api';
import type {
  BallRecord,
  ChatMessageRecord,
  ConnectionState,
  LeaderboardEntry,
  MatchStatsSnapshot,
  MatchSummary,
  WsServerEvent,
} from '../types/krikbuzz';

export interface SyncState {
  connectionState: ConnectionState;
  lastSeq: number;
  match: MatchSummary | null;
  stats: MatchStatsSnapshot | null;
  balls: BallRecord[];
  chat: ChatMessageRecord[];
  leaderboard: LeaderboardEntry[];
  inningsSummaries: Array<{ innings: number; highlights: [string, string, string] }>;
  lastBallEvent: BallRecord | null;
  cycleResetNotice: number | null;
}

type Listener = (state: SyncState) => void;

/**
 * Headless realtime sync state machine guaranteeing monotonic seq deduplication,
 * exponential backoff + jitter reconnect with ?since=<lastSeq>, and REST polling fallback.
 */
export class MatchSyncController {
  private readonly matchId: string;
  private ws: WebSocket | null = null;
  private destroyed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private pollTimer: number | null = null;
  private ballsBySeq = new Map<number, BallRecord>();
  private chatById = new Map<string, ChatMessageRecord>();
  private listeners = new Set<Listener>();

  private state: SyncState = {
    connectionState: 'connecting',
    lastSeq: 0,
    match: null,
    stats: null,
    balls: [],
    chat: [],
    leaderboard: [],
    inningsSummaries: [],
    lastBallEvent: null,
    cycleResetNotice: null,
  };

  constructor(matchId: string) {
    this.matchId = matchId;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  start(): void {
    this.destroyed = false;
    this.connect(false);
  }

  destroy(): void {
    this.destroyed = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close(1000, 'Client closed');
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }

  private emit(): void {
    const balls = Array.from(this.ballsBySeq.values()).sort((a, b) => a.seq - b.seq);
    const chat = Array.from(this.chatById.values()).sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt)
    );
    const snapshot: SyncState = {
      ...this.state,
      balls,
      chat,
    };
    this.state = snapshot;
    for (const l of this.listeners) l(snapshot);
  }

  private setConnection(connectionState: ConnectionState): void {
    if (this.state.connectionState === connectionState) return;
    this.state = { ...this.state, connectionState };
    this.emit();
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pollTimer !== null) {
      window.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private buildWsUrl(isReconnect: boolean): string {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const base = `${protocol}//${window.location.host}/ws?matchId=${encodeURIComponent(this.matchId)}`;
    if (isReconnect && this.state.lastSeq > 0) {
      return `${base}&since=${this.state.lastSeq}`;
    }
    return base;
  }

  private connect(isReconnect: boolean): void {
    if (this.destroyed) return;
    this.clearTimers();
    this.setConnection(isReconnect ? 'replaying' : 'connecting');

    try {
      const ws = new WebSocket(this.buildWsUrl(isReconnect));
      this.ws = ws;

      ws.onopen = () => {
        if (this.destroyed) return;
        this.reconnectAttempts = 0;
        this.setConnection('live');
      };

      ws.onmessage = (evt) => {
        if (this.destroyed) return;
        try {
          const event = JSON.parse(String(evt.data)) as WsServerEvent;
          this.handleEvent(event);
        } catch {
          // ignore malformed payload
        }
      };

      ws.onclose = () => {
        if (this.destroyed) return;
        this.ws = null;
        this.scheduleReconnect();
      };

      ws.onerror = () => {
        if (this.destroyed) return;
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.destroyed) return;
    this.reconnectAttempts += 1;
    const baseDelay = Math.min(12_000, 700 * Math.pow(1.6, this.reconnectAttempts - 1));
    const jitter = Math.floor(Math.random() * 400);
    const delay = baseDelay + jitter;

    this.setConnection(this.reconnectAttempts >= 4 ? 'offline' : 'reconnecting');

    if (this.reconnectAttempts >= 3 && this.pollTimer === null) {
      this.startPollingFallback();
    }

    this.reconnectTimer = window.setTimeout(() => {
      this.connect(true);
    }, delay);
  }

  private startPollingFallback(): void {
    const poll = async () => {
      if (this.destroyed || this.state.connectionState === 'live') {
        this.pollTimer = null;
        return;
      }
      try {
        const [{ balls }, { match, stats }] = await Promise.all([
          krikbuzzApi.getBallsSince(this.matchId, this.state.lastSeq),
          krikbuzzApi.getMatchStats(this.matchId),
        ]);
        for (const ball of balls) {
          this.ballsBySeq.set(ball.seq, ball);
          if (ball.seq > this.state.lastSeq) {
            this.state.lastSeq = ball.seq;
          }
        }
        this.state.match = match;
        this.state.stats = stats;
        this.emit();
      } catch {
        // continue retry
      }
      if (!this.destroyed && this.isPollingNeeded()) {
        this.pollTimer = window.setTimeout(poll, 3000);
      }
    };
    this.pollTimer = window.setTimeout(poll, 1500);
  }

  private isPollingNeeded(): boolean {
    return this.state.connectionState !== 'live';
  }

  private handleEvent(event: WsServerEvent): void {
    switch (event.type) {
      case 'snapshot': {
        this.state.match = event.match;
        this.state.stats = event.stats;
        this.state.leaderboard = event.leaderboard;
        this.state.inningsSummaries = event.inningsSummaries;
        if (event.match.lastSeq > this.state.lastSeq) {
          this.state.lastSeq = event.match.lastSeq;
        }
        for (const b of event.recentBalls) {
          this.ballsBySeq.set(b.seq, b);
        }
        for (const c of event.recentChat) {
          this.chatById.set(c.id, c);
        }
        this.emit();
        break;
      }
      case 'ball': {
        const existing = this.ballsBySeq.get(event.seq);
        this.ballsBySeq.set(event.seq, existing ? { ...event.ball, commentary: existing.commentary ?? event.ball.commentary } : event.ball);
        if (event.seq > this.state.lastSeq) {
          this.state.lastSeq = event.seq;
        }
        this.state.match = event.match;
        this.state.stats = event.stats;
        this.state.lastBallEvent = event.ball;
        this.emit();
        break;
      }
      case 'commentary': {
        const existing = this.ballsBySeq.get(event.seq);
        if (existing) {
          this.ballsBySeq.set(event.seq, {
            ...existing,
            commentary: event.commentary,
            commentarySource: event.source,
          });
          if (this.state.lastBallEvent?.seq === event.seq) {
            this.state.lastBallEvent = {
              ...this.state.lastBallEvent,
              commentary: event.commentary,
              commentarySource: event.source,
            };
          }
          this.emit();
        }
        break;
      }
      case 'chat': {
        this.chatById.set(event.id, {
          id: event.id,
          matchId: event.matchId,
          userId: event.userId,
          userName: event.userName,
          text: event.text,
          createdAt: event.createdAt,
        });
        this.emit();
        break;
      }
      case 'leaderboard_update': {
        this.state.leaderboard = event.leaderboard;
        this.emit();
        break;
      }
      case 'innings_summary': {
        const others = this.state.inningsSummaries.filter((s) => s.innings !== event.innings);
        this.state.inningsSummaries = [...others, { innings: event.innings, highlights: event.highlights }].sort(
          (a, b) => a.innings - b.innings
        );
        this.emit();
        break;
      }
      case 'match_reset': {
        this.ballsBySeq.clear();
        this.state.match = event.match;
        this.state.stats = event.stats;
        this.state.inningsSummaries = [];
        this.state.leaderboard = [];
        this.state.cycleResetNotice = event.cycleId;
        if (event.lastSeq > this.state.lastSeq) {
          this.state.lastSeq = event.lastSeq;
        }
        this.emit();
        break;
      }
      case 'error':
        break;
    }
  }
}
