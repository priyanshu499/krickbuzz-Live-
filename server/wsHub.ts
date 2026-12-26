import type { Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  getBallsRange,
  getBallsSince,
  getCycleBalls,
  getInningsSummaries,
  getLeaderboard,
  getMatchRow,
  getRecentChatMessages,
} from './db';
import { buildMatchStatsSnapshot, toMatchSummary } from './domain';
import type { BallRecord, MatchStatsSnapshot, MatchSummary, WsServerEvent } from '../src/types/krikbuzz';

type ClientState = 'REPLAYING' | 'LIVE';

const MAX_BUFFERED_BYTES = 1_048_576; // 1MB backpressure guard

export function buildWsBallEvent(
  ball: BallRecord,
  match: MatchSummary,
  stats: MatchStatsSnapshot
): Extract<WsServerEvent, { type: 'ball' }> {
  return {
    type: 'ball',
    seq: ball.seq,
    innings: ball.innings,
    over: ball.over,
    ballNumber: ball.ballInOver,
    batter: ball.batter,
    bowler: ball.bowler,
    batterRuns: ball.runsBatter,
    extras: ball.extras,
    totalRuns: ball.totalRuns,
    isLegal: ball.isLegal,
    wicket: ball.isWicket,
    score: {
      runs: match.runs,
      wickets: match.wickets,
      overs: match.overs,
      runRate: match.runRate,
    },
    ball,
    match,
    stats,
    emittedAt: Date.now(),
  };
}

interface ManagedClient {
  ws: WebSocket;
  matchId: string;
  state: ClientState;
  pendingBuffer: WsServerEvent[];
  lastSentSeq: number;
  isAlive: boolean;
}

class MatchWsHub {
  private wss: WebSocketServer | null = null;
  private rooms = new Map<string, Set<ManagedClient>>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  attach(server: HttpServer): void {
    this.wss = new WebSocketServer({ noServer: true });

    server.on('upgrade', (request, socket, head) => {
      const host = request.headers.host || 'localhost:3000';
      const url = new URL(request.url || '/', `http://${host}`);
      if (url.pathname !== '/ws') {
        return; // Let other upgrade handlers (if any) handle non-/ws paths
      }

      this.wss!.handleUpgrade(request, socket, head, (ws) => {
        this.handleConnection(ws, url);
      });
    });

    this.heartbeatTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        for (const client of room) {
          if (!client.isAlive) {
            room.delete(client);
            try {
              client.ws.terminate();
            } catch {
              // ignore
            }
            continue;
          }
          client.isAlive = false;
          try {
            client.ws.ping();
          } catch {
            // ignore
          }
        }
      }
    }, 25_000);
    this.heartbeatTimer.unref?.();
  }

  private handleConnection(ws: WebSocket, url: URL): void {
    const matchId = url.searchParams.get('matchId')?.trim() || '';
    if (!matchId) {
      ws.close(1008, 'Missing matchId query parameter');
      return;
    }

    const matchRow = getMatchRow(matchId);
    if (!matchRow) {
      ws.close(1008, `Unknown matchId: ${matchId}`);
      return;
    }

    const sinceParam = url.searchParams.get('since');
    let sinceSeq: number | null = null;
    if (sinceParam !== null && sinceParam !== '') {
      if (!/^\d+$/.test(sinceParam)) {
        ws.close(1008, 'Invalid since query parameter');
        return;
      }
      sinceSeq = Number(sinceParam);
    }

    const client: ManagedClient = {
      ws,
      matchId,
      state: sinceSeq !== null ? 'REPLAYING' : 'LIVE',
      pendingBuffer: [],
      lastSentSeq: sinceSeq ?? -1,
      isAlive: true,
    };

    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    room.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('close', () => {
      room?.delete(client);
      if (room && room.size === 0) {
        this.rooms.delete(matchId);
      }
    });

    ws.on('error', () => {
      room?.delete(client);
    });

    try {
      const summary = toMatchSummary(matchRow);
      const cycleBalls = getCycleBalls(matchId, matchRow.cycleId);
      const recentChat = getRecentChatMessages(matchId, 40);
      const leaderboard = getLeaderboard(matchId, matchRow.cycleId);
      const stats = buildMatchStatsSnapshot(summary, cycleBalls);
      const inningsSummaries = getInningsSummaries(matchId, matchRow.cycleId);

      const snapshotEvent: WsServerEvent = {
        type: 'snapshot',
        match: summary,
        recentBalls: cycleBalls.slice(-30),
        recentChat,
        leaderboard,
        stats,
        inningsSummaries,
      };

      if (sinceSeq === null) {
        // Fresh connection: send snapshot and remain LIVE
        client.lastSentSeq = summary.lastSeq;
        this.safeSend(client, JSON.stringify(snapshotEvent), room);
        client.state = 'LIVE';
      } else {
        // Reconnect replay: socket is in REPLAYING state so any live events commit into pendingBuffer
        const replayBalls = getBallsSince(matchId, sinceSeq);
        this.safeSend(client, JSON.stringify(snapshotEvent), room);

        let lastSent = sinceSeq;
        for (const ball of replayBalls) {
          if (ball.seq > lastSent) {
            this.safeSend(client, JSON.stringify(buildWsBallEvent(ball, summary, stats)), room);
            lastSent = ball.seq;
          }
        }

        // Synchronously drain pendingBuffer with strict gap-filling & deduplication
        for (const buffered of client.pendingBuffer) {
          if (buffered.type === 'ball') {
            if (buffered.seq > lastSent + 1) {
              const missing = getBallsRange(matchId, lastSent, buffered.seq);
              for (const m of missing) {
                this.safeSend(client, JSON.stringify(buildWsBallEvent(m, summary, stats)), room);
                lastSent = m.seq;
              }
            }
            if (buffered.seq > lastSent) {
              this.safeSend(client, JSON.stringify(buffered), room);
              lastSent = buffered.seq;
            }
          } else {
            this.safeSend(client, JSON.stringify(buffered), room);
          }
        }

        client.lastSentSeq = lastSent;
        client.pendingBuffer = [];
        client.state = 'LIVE';
      }
    } catch {
      room.delete(client);
      try {
        ws.close(1011, 'Failed to initialize match stream');
      } catch {
        // ignore
      }
    }
  }

  broadcast(matchId: string, event: WsServerEvent): { clients: number; durationMs: number } {
    const start = performance.now();
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) {
      return { clients: 0, durationMs: 0 };
    }

    // Serialize JSON ONCE per event for 50+ client fan-out performance
    const payload = JSON.stringify(event);
    let sent = 0;

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) {
        room.delete(client);
        continue;
      }

      if (client.state === 'REPLAYING') {
        client.pendingBuffer.push(event);
        continue;
      }

      if (event.type === 'ball' && event.seq <= client.lastSentSeq) {
        continue;
      }

      if (this.safeSend(client, payload, room)) {
        if (event.type === 'ball') {
          client.lastSentSeq = event.seq;
        }
        sent += 1;
      }
    }

    return { clients: sent, durationMs: Math.round((performance.now() - start) * 100) / 100 };
  }

  getClientCount(matchId?: string): number {
    if (matchId) return this.rooms.get(matchId)?.size ?? 0;
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  close(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.wss?.close();
    this.wss = null;
  }

  private safeSend(client: ManagedClient, payload: string, room: Set<ManagedClient>): boolean {
    if (client.ws.readyState !== WebSocket.OPEN) return false;
    // Backpressure guard: disconnect slow consumers so they can recover via ?since=<lastSeq>
    if (client.ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      room.delete(client);
      try {
        client.ws.close(1008, 'Slow consumer disconnected; reconnect with since=<lastSeq>');
      } catch {
        client.ws.terminate();
      }
      return false;
    }
    try {
      client.ws.send(payload);
      return true;
    } catch {
      return false;
    }
  }
}

export const wsHub = new MatchWsHub();
