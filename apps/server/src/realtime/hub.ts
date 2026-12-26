import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Redis } from 'ioredis';
import type { BallMessage, ScoreSnapshot, WsHelloMessage, WsServerMessage } from '@krikbuzz/shared';
import type { MatchBus } from './bus.js';
import { MatchRoom, type FetchBallsSinceFn } from './room.js';

export interface MatchInfoForWs {
  id: string;
  latestSeq: number;
  cycle: number;
  score: ScoreSnapshot | null;
}

export interface WsHubDeps {
  instanceId: string;
  bus: MatchBus;
  redis: Redis | null;
  getMatchInfo: (matchId: string) => Promise<MatchInfoForWs | null>;
  fetchBallsSince: FetchBallsSinceFn;
  isLeader: () => boolean;
  allowedOrigins?: string[];
  onError?: (err: Error) => void;
}

const HEARTBEAT_INTERVAL_MS = 25_000;
const PRESENCE_INTERVAL_MS = 5_000;
const PRESENCE_TTL_SEC = 15;

export class WsHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, MatchRoom>();
  private unsubscribeBus: (() => void) | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private presenceTimer: NodeJS.Timeout | null = null;
  private readonly remotePresence = new Map<string, number>();

  constructor(private readonly deps: WsHubDeps) {
    this.wss = new WebSocketServer({
      noServer: true,
      perMessageDeflate: false,
      maxPayload: 4 * 1024,
    });
  }

  async start(): Promise<void> {
    this.unsubscribeBus = await this.deps.bus.subscribe((envelope) => {
      const room = this.rooms.get(envelope.matchId);
      if (!room) return;
      if (envelope.payload.type === 'presence') {
        this.remotePresence.set(envelope.matchId, envelope.payload.watching);
      }
      void room.handleMessage(envelope.payload);
    });

    this.heartbeatTimer = setInterval(() => {
      for (const room of this.rooms.values()) {
        room.forEachClient((meta) => {
          if (!meta.isAlive) {
            meta.ws.terminate();
            room.removeClient(meta);
            return;
          }
          meta.isAlive = false;
          try {
            meta.ws.ping();
          } catch {
            room.removeClient(meta);
          }
        });
      }
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref();

    this.presenceTimer = setInterval(() => {
      void this.publishPresence();
    }, PRESENCE_INTERVAL_MS);
    this.presenceTimer.unref();
  }

  getOrCreateRoom(matchId: string): MatchRoom {
    let room = this.rooms.get(matchId);
    if (!room) {
      room = new MatchRoom(matchId, this.deps.fetchBallsSince, this.deps.onError);
      this.rooms.set(matchId, room);
    }
    return room;
  }

  getTotalConnections(): number {
    let total = 0;
    for (const room of this.rooms.values()) total += room.connectionCount;
    return total;
  }

  getConnectionsByMatch(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [id, room] of this.rooms.entries()) {
      out[id] = room.connectionCount;
    }
    return out;
  }

  async getAggregateConnections(matchId: string): Promise<number> {
    if (!this.deps.redis) {
      return this.rooms.get(matchId)?.connectionCount ?? 0;
    }
    try {
      const key = `kb:presence:${matchId}`;
      const entries = await this.deps.redis.hgetall(key);
      let total = 0;
      for (const [instId, countStr] of Object.entries(entries)) {
        const alive = await this.deps.redis.exists(`kb:presence:alive:${instId}`);
        if (alive) {
          total += Number.parseInt(countStr, 10) || 0;
        } else {
          await this.deps.redis.hdel(key, instId);
        }
      }
      return total;
    } catch {
      return this.rooms.get(matchId)?.connectionCount ?? 0;
    }
  }

  private async publishPresence(): Promise<void> {
    const localMatchIds = Array.from(this.rooms.keys());

    if (this.deps.redis) {
      try {
        const aliveKey = `kb:presence:alive:${this.deps.instanceId}`;
        await this.deps.redis.set(aliveKey, '1', 'EX', PRESENCE_TTL_SEC);
        for (const matchId of localMatchIds) {
          const count = this.rooms.get(matchId)?.connectionCount ?? 0;
          await this.deps.redis.hset(`kb:presence:${matchId}`, this.deps.instanceId, String(count));
        }
      } catch (err) {
        this.deps.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    }

    if (this.deps.isLeader()) {
      const targetMatchIds = new Set<string>(['demo', ...localMatchIds]);
      for (const matchId of targetMatchIds) {
        const watching = await this.getAggregateConnections(matchId);
        await this.publish(matchId, {
          type: 'presence',
          matchId,
          watching,
        });
      }
    }
  }

  async publish(matchId: string, payload: WsServerMessage): Promise<void> {
    await this.deps.bus.publish(matchId, payload);
  }

  async publishBall(ball: BallMessage): Promise<void> {
    await this.deps.bus.publish(ball.matchId, ball);
  }

  attachUpgradeHandler(server: {
    on(event: 'upgrade', listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void): unknown;
  }): void {
    const allowedOrigins = this.deps.allowedOrigins
      ?.map((o) => o.trim())
      .filter((o) => o.length > 0 && o !== '*');

    server.on('upgrade', (req, socket, head) => {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://localhost');
      } catch {
        socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }

      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      const originHeader = req.headers.origin;
      if (originHeader && allowedOrigins && allowedOrigins.length > 0) {
        if (!allowedOrigins.includes(originHeader)) {
          socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        void this.handleConnection(ws, url);
      });
    });
  }

  private async handleConnection(ws: WebSocket, url: URL): Promise<void> {
    const matchId = url.searchParams.get('matchId')?.trim() ?? '';
    if (!matchId) {
      ws.close(4400, 'matchId query parameter is required');
      return;
    }

    const sinceRaw = url.searchParams.get('since');
    const sinceParsed = sinceRaw !== null ? Number.parseInt(sinceRaw, 10) : NaN;
    const sinceSeq = Number.isFinite(sinceParsed) && sinceParsed >= 0 ? sinceParsed : null;

    let info: MatchInfoForWs | null;
    try {
      info = await this.deps.getMatchInfo(matchId);
    } catch (err) {
      this.deps.onError?.(err instanceof Error ? err : new Error(String(err)));
      ws.close(1011, 'Internal error');
      return;
    }

    if (!info) {
      ws.close(4404, 'Match not found');
      return;
    }

    const room = this.getOrCreateRoom(matchId);
    room.seedInitialSeq(info.latestSeq);

    // Join room in BUFFERING mode BEFORE reading replay so zero balls can slip between replay and live.
    const meta = room.addClient(ws);

    ws.on('pong', () => {
      meta.isAlive = true;
    });

    ws.on('close', () => {
      room.removeClient(meta);
    });

    ws.on('error', () => {
      room.removeClient(meta);
    });

    // Send hello first (no `seq` key).
    const hello: WsHelloMessage = {
      type: 'hello',
      matchId,
      latestSeq: info.latestSeq,
      cycle: info.cycle,
      score: info.score,
      serverTime: new Date().toISOString(),
    };
    try {
      ws.send(JSON.stringify(hello));
    } catch {
      room.removeClient(meta);
      return;
    }

    try {
      if (sinceSeq !== null) {
        await room.replayAndActivate(meta, sinceSeq);
      } else {
        // No `since` provided: start directly with live deliveries after hello.
        meta.pending.length = 0;
        meta.buffering = false;
      }
    } catch (err) {
      this.deps.onError?.(err instanceof Error ? err : new Error(String(err)));
      room.removeClient(meta);
      ws.close(1011, 'Replay failed');
    }
  }

  async close(): Promise<void> {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.presenceTimer) {
      clearInterval(this.presenceTimer);
      this.presenceTimer = null;
    }
    this.unsubscribeBus?.();
    for (const room of this.rooms.values()) {
      room.forEachClient((meta) => {
        try {
          meta.ws.close(1001, 'Server shutting down');
        } catch {
          // Ignore close errors.
        }
      });
    }
    this.rooms.clear();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
