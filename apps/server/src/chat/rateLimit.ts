import type { Redis } from 'ioredis';
import { randomUUID } from 'node:crypto';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

export interface SlidingWindowLimiter {
  check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult>;
}

const MAX_MEMORY_KEYS = 50_000;

export class MemorySlidingWindowLimiter implements SlidingWindowLimiter {
  private readonly buckets = new Map<string, { timestamps: number[]; expiresAt: number }>();

  private evictExpired(now: number): void {
    for (const [key, entry] of this.buckets) {
      if (entry.expiresAt <= now) {
        this.buckets.delete(key);
      }
    }
    while (this.buckets.size >= MAX_MEMORY_KEYS) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey === undefined) break;
      this.buckets.delete(oldestKey);
    }
  }

  async check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const cutoff = now - windowMs;
    if (this.buckets.size >= MAX_MEMORY_KEYS && !this.buckets.has(key)) {
      this.evictExpired(now);
    }
    const prev = this.buckets.get(key)?.timestamps ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= maxRequests) {
      const oldest = active[0] ?? now;
      const retryAfterMs = Math.max(1000, oldest + windowMs - now);
      this.buckets.set(key, { timestamps: active, expiresAt: now + windowMs });
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(now);
    this.buckets.set(key, { timestamps: active, expiresAt: now + windowMs });
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - active.length),
      retryAfterSec: 0,
    };
  }
}

// Atomic sliding-window check-and-add Lua script (eliminates concurrent TOCTOU bypass).
const REDIS_SLIDING_WINDOW_LUA = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local max_req = tonumber(ARGV[3])
local member = ARGV[4]
local cutoff = now - window

redis.call('ZREMRANGEBYSCORE', key, 0, cutoff)
local count = redis.call('ZCARD', key)

if count >= max_req then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local oldest_ts = tonumber(oldest[2]) or now
  return {0, 0, oldest_ts}
end

redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window + 1000)
return {1, max_req - count - 1, now}
`;

export class RedisSlidingWindowLimiter implements SlidingWindowLimiter {
  private readonly fallback = new MemorySlidingWindowLimiter();

  constructor(private readonly redis: Redis) {}

  async check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const member = `${now}-${randomUUID().slice(0, 8)}`;
    const redisKey = `kb:rl:${key}`;

    try {
      const res = (await this.redis.eval(
        REDIS_SLIDING_WINDOW_LUA,
        1,
        redisKey,
        String(now),
        String(windowMs),
        String(maxRequests),
        member,
      )) as [number, number, number];

      const allowed = Number(res?.[0] ?? 0) === 1;
      const remaining = Math.max(0, Number(res?.[1] ?? 0));
      const oldestTs = Number(res?.[2] ?? now);

      if (!allowed) {
        const retryAfterMs = Math.max(1000, oldestTs + windowMs - now);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
        };
      }

      return {
        allowed: true,
        remaining,
        retryAfterSec: 0,
      };
    } catch {
      return this.fallback.check(key, maxRequests, windowMs);
    }
  }
}
