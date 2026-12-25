import { EventEmitter } from 'node:events';
import { Redis, type RedisOptions } from 'ioredis';
import type { WsServerMessage } from '@krikbuzz/shared';

export interface BusEnvelope {
  origin: string;
  matchId: string;
  payload: WsServerMessage;
}

export type BusHandler = (envelope: BusEnvelope) => void;

export interface MatchBus {
  readonly mode: 'memory' | 'redis';
  publish(matchId: string, payload: WsServerMessage): Promise<void>;
  subscribe(handler: BusHandler): Promise<() => void>;
  close(): Promise<void>;
}

const CHANNEL_PREFIX = 'kb:match:';
const CHANNEL_PATTERN = 'kb:match:*';

export function buildRedisOptions(url: string): RedisOptions {
  const isTls = url.startsWith('rediss://');
  return {
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    retryStrategy: (times: number) => Math.min(times * 250, 5000),
    ...(isTls ? { tls: {} } : {}),
  };
}

export class InMemoryBus implements MatchBus {
  readonly mode = 'memory' as const;
  private readonly emitter = new EventEmitter();

  constructor(private readonly origin: string) {
    this.emitter.setMaxListeners(100);
  }

  async publish(matchId: string, payload: WsServerMessage): Promise<void> {
    const envelope: BusEnvelope = { origin: this.origin, matchId, payload };
    this.emitter.emit('message', envelope);
  }

  async subscribe(handler: BusHandler): Promise<() => void> {
    this.emitter.on('message', handler);
    return () => {
      this.emitter.off('message', handler);
    };
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

export class RedisBus implements MatchBus {
  readonly mode = 'redis' as const;
  readonly pub: Redis;
  readonly sub: Redis;
  private readonly handlers = new Set<BusHandler>();
  private subscribed = false;

  constructor(
    redisUrl: string,
    private readonly origin: string,
    private readonly onError?: (err: Error) => void,
  ) {
    const pubOpts = buildRedisOptions(redisUrl);
    // Subscriber connections must disable ready-check INFO command so psubscribe never races with INFO.
    const subOpts: RedisOptions = {
      ...pubOpts,
      enableReadyCheck: false,
      maxRetriesPerRequest: null,
    };
    this.pub = new Redis(redisUrl, pubOpts);
    this.sub = new Redis(redisUrl, subOpts);

    this.pub.on('error', (err) => this.onError?.(err));
    this.sub.on('error', (err) => this.onError?.(err));

    this.sub.on('pmessage', (_pattern: string, _channel: string, message: string) => {
      try {
        const parsed = JSON.parse(message) as BusEnvelope;
        if (!parsed || !parsed.matchId || !parsed.payload) return;
        for (const handler of this.handlers) {
          handler(parsed);
        }
      } catch (err) {
        this.onError?.(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async publish(matchId: string, payload: WsServerMessage): Promise<void> {
    const envelope: BusEnvelope = { origin: this.origin, matchId, payload };
    await this.pub.publish(`${CHANNEL_PREFIX}${matchId}`, JSON.stringify(envelope));
  }

  async subscribe(handler: BusHandler): Promise<() => void> {
    this.handlers.add(handler);
    if (!this.subscribed) {
      await this.sub.psubscribe(CHANNEL_PATTERN);
      this.subscribed = true;
    }
    return () => {
      this.handlers.delete(handler);
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await Promise.allSettled([this.pub.quit(), this.sub.quit()]);
  }
}
