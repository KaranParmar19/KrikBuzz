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

export class MemorySlidingWindowLimiter implements SlidingWindowLimiter {
  private readonly buckets = new Map<string, number[]>();

  async check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = this.buckets.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= maxRequests) {
      const oldest = active[0] ?? now;
      const retryAfterMs = Math.max(1000, oldest + windowMs - now);
      this.buckets.set(key, active);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    active.push(now);
    this.buckets.set(key, active);
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - active.length),
      retryAfterSec: 0,
    };
  }
}

export class RedisSlidingWindowLimiter implements SlidingWindowLimiter {
  private readonly fallback = new MemorySlidingWindowLimiter();

  constructor(private readonly redis: Redis) {}

  async check(key: string, maxRequests: number, windowMs: number): Promise<RateLimitResult> {
    const now = Date.now();
    const cutoff = now - windowMs;
    const member = `${now}-${randomUUID().slice(0, 8)}`;
    const redisKey = `kb:rl:${key}`;

    try {
      const multi = this.redis.multi();
      multi.zremrangebyscore(redisKey, 0, cutoff);
      multi.zcard(redisKey);
      const preRes = await multi.exec();
      const count = Number(preRes?.[1]?.[1] ?? 0);

      if (count >= maxRequests) {
        const oldestEntries = await this.redis.zrange(redisKey, 0, 0, 'WITHSCORES');
        const oldestTs = Number(oldestEntries[1] ?? now);
        const retryAfterMs = Math.max(1000, oldestTs + windowMs - now);
        return {
          allowed: false,
          remaining: 0,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
        };
      }

      const addMulti = this.redis.multi();
      addMulti.zadd(redisKey, now, member);
      addMulti.pexpire(redisKey, windowMs + 1000);
      await addMulti.exec();

      return {
        allowed: true,
        remaining: Math.max(0, maxRequests - count - 1),
        retryAfterSec: 0,
      };
    } catch {
      return this.fallback.check(key, maxRequests, windowMs);
    }
  }
}
