import type { Redis } from 'ioredis';

const LEASE_KEY = 'kb:leader:sim';
const LEASE_TTL_MS = 10_000;
const RENEW_INTERVAL_MS = 3_000;

const RENEW_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("pexpire", KEYS[1], ARGV[2])
  else
    return 0
  end
`;

const RELEASE_SCRIPT = `
  if redis.call("get", KEYS[1]) == ARGV[1] then
    return redis.call("del", KEYS[1])
  else
    return 0
  end
`;

export interface LeaderCallbacks {
  onAcquire: () => void;
  onLose: () => void;
  onError?: (err: Error) => void;
}

/**
 * Single-writer lease using Redis SET NX PX with periodic renewal.
 * When Redis is absent (single-instance mode), immediately acquires leadership.
 */
export class LeaderElector {
  private timer: NodeJS.Timeout | null = null;
  private isLeaderFlag = false;
  private stopped = false;

  constructor(
    private readonly instanceId: string,
    private readonly redis: Redis | null,
    private readonly callbacks: LeaderCallbacks,
  ) {}

  get isLeader(): boolean {
    return this.isLeaderFlag;
  }

  async currentLeader(): Promise<string | null> {
    return this.redis ? this.redis.get(LEASE_KEY) : this.instanceId;
  }

  async start(): Promise<void> {
    this.stopped = false;
    if (!this.redis) {
      this.isLeaderFlag = true;
      this.callbacks.onAcquire();
      return;
    }

    await this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, RENEW_INTERVAL_MS);
    this.timer.unref();
  }

  private async tick(): Promise<void> {
    if (this.stopped || !this.redis) return;
    try {
      if (this.isLeaderFlag) {
        const res = await this.redis.eval(
          RENEW_SCRIPT,
          1,
          LEASE_KEY,
          this.instanceId,
          String(LEASE_TTL_MS),
        );
        if (Number(res) !== 1) {
          this.isLeaderFlag = false;
          this.callbacks.onLose();
        }
      } else {
        const res = await this.redis.set(
          LEASE_KEY,
          this.instanceId,
          'PX',
          LEASE_TTL_MS,
          'NX',
        );
        if (res === 'OK') {
          this.isLeaderFlag = true;
          this.callbacks.onAcquire();
        }
      }
    } catch (err) {
      this.callbacks.onError?.(err instanceof Error ? err : new Error(String(err)));
      if (this.isLeaderFlag) {
        this.isLeaderFlag = false;
        this.callbacks.onLose();
      }
    }
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.isLeaderFlag && this.redis) {
      try {
        await this.redis.eval(RELEASE_SCRIPT, 1, LEASE_KEY, this.instanceId);
      } catch {
        // Ignore release errors during shutdown.
      }
    }
    if (this.isLeaderFlag) {
      this.isLeaderFlag = false;
      this.callbacks.onLose();
    }
  }
}
