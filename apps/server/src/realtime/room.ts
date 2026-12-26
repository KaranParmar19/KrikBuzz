import type { WebSocket } from 'ws';
import type { BallMessage, CommentarySource, WsServerMessage } from '@krikbuzz/shared';

const RING_BUFFER_CAPACITY = 2000;
const MAX_BUFFERED_AMOUNT_BYTES = 1024 * 1024; // 1 MB backpressure guard
const MAX_PENDING_MESSAGES = 2000;
const REPLAY_CHUNK_SIZE = 500;

export interface ClientMeta {
  ws: WebSocket;
  isAlive: boolean;
  buffering: boolean;
  pending: Array<{ seq?: number; raw: string }>;
}

export type FetchBallsSinceFn = (
  matchId: string,
  sinceSeq: number,
  limit: number,
) => Promise<BallMessage[]>;

/**
 * Per-match fan-out room with a bounded in-memory ring buffer and gap-free
 * buffering replay protocol.
 */
export class MatchRoom {
  private readonly clients = new Set<ClientMeta>();
  private readonly ring: BallMessage[] = [];
  private ringBySeq = new Map<number, BallMessage>();
  private lastSeqValue = 0;
  private healingPromise: Promise<void> | null = null;

  constructor(
    public readonly matchId: string,
    private readonly fetchBallsSince: FetchBallsSinceFn,
    private readonly onError?: (err: Error) => void,
  ) {}

  get connectionCount(): number {
    return this.clients.size;
  }

  get lastSeq(): number {
    return this.lastSeqValue;
  }

  get minRingSeq(): number {
    return this.ring[0]?.seq ?? 0;
  }

  seedInitialSeq(seq: number): void {
    if (seq > this.lastSeqValue) {
      this.lastSeqValue = seq;
    }
  }

  addClient(ws: WebSocket): ClientMeta {
    const meta: ClientMeta = {
      ws,
      isAlive: true,
      buffering: true,
      pending: [],
    };
    this.clients.add(meta);
    return meta;
  }

  removeClient(meta: ClientMeta): void {
    this.clients.delete(meta);
  }

  forEachClient(fn: (meta: ClientMeta) => void): void {
    for (const client of this.clients) {
      fn(client);
    }
  }

  private pushToRing(ball: BallMessage): void {
    if (this.ringBySeq.has(ball.seq)) {
      const existing = this.ringBySeq.get(ball.seq)!;
      if (ball.commentary && !existing.commentary) {
        existing.commentary = ball.commentary;
        existing.commentarySource = ball.commentarySource;
      }
      return;
    }
    this.ring.push(ball);
    this.ringBySeq.set(ball.seq, ball);
    // Keep ascending order if out-of-order arrived after backfill.
    if (this.ring.length > 1 && this.ring[this.ring.length - 2]!.seq > ball.seq) {
      this.ring.sort((a, b) => a.seq - b.seq);
    }
    while (this.ring.length > RING_BUFFER_CAPACITY) {
      const removed = this.ring.shift();
      if (removed) this.ringBySeq.delete(removed.seq);
    }
    if (ball.seq > this.lastSeqValue) {
      this.lastSeqValue = ball.seq;
    }
  }

  applyCommentary(ballSeq: number, text: string, source: CommentarySource): void {
    const ball = this.ringBySeq.get(ballSeq);
    if (ball) {
      ball.commentary = text;
      ball.commentarySource = source;
    }
  }

  private sendRaw(meta: ClientMeta, raw: string): void {
    if (meta.ws.readyState !== 1 /* OPEN */) return;
    if (meta.ws.bufferedAmount > MAX_BUFFERED_AMOUNT_BYTES) {
      // Terminate slow consumer; it will reconnect with since=lastSeq and replay cleanly.
      meta.ws.terminate();
      this.clients.delete(meta);
      return;
    }
    try {
      meta.ws.send(raw);
    } catch {
      this.clients.delete(meta);
    }
  }

  private broadcastRaw(raw: string, seq?: number): void {
    for (const meta of this.clients) {
      if (meta.buffering) {
        if (meta.pending.length >= MAX_PENDING_MESSAGES) {
          meta.ws.terminate();
          this.clients.delete(meta);
          continue;
        }
        meta.pending.push({ ...(seq !== undefined ? { seq } : {}), raw });
      } else {
        this.sendRaw(meta, raw);
      }
    }
  }

  async handleMessage(msg: WsServerMessage): Promise<void> {
    if (msg.type === 'ball') {
      // Deduplicate balls already forwarded.
      if (msg.seq <= this.lastSeqValue && this.ringBySeq.has(msg.seq)) {
        return;
      }

      // Server-side gap healing if a pub/sub message skipped a sequence number.
      if (this.lastSeqValue > 0 && msg.seq > this.lastSeqValue + 1) {
        await this.healGap(this.lastSeqValue, msg.seq - 1);
      }

      this.pushToRing(msg);
      const raw = JSON.stringify(msg);
      this.broadcastRaw(raw, msg.seq);
      return;
    }

    if (msg.type === 'commentary') {
      this.applyCommentary(msg.ballSeq, msg.text, msg.source);
    }

    const raw = JSON.stringify(msg);
    this.broadcastRaw(raw);
  }

  private async healGap(fromExclusive: number, toInclusive: number): Promise<void> {
    if (this.healingPromise) {
      await this.healingPromise;
      return;
    }
    this.healingPromise = (async () => {
      try {
        let cursor = fromExclusive;
        while (cursor < toInclusive) {
          const rows = await this.fetchBallsSince(this.matchId, cursor, REPLAY_CHUNK_SIZE);
          if (rows.length === 0) break;
          for (const ball of rows) {
            if (ball.seq <= cursor || ball.seq > toInclusive) continue;
            this.pushToRing(ball);
            this.broadcastRaw(JSON.stringify(ball), ball.seq);
            cursor = ball.seq;
          }
          if (rows.length < REPLAY_CHUNK_SIZE) break;
        }
      } catch (err) {
        this.onError?.(err instanceof Error ? err : new Error(String(err)));
      } finally {
        this.healingPromise = null;
      }
    })();
    await this.healingPromise;
  }

  /**
   * Replay all balls with seq > sinceSeq in ascending order, then flush any live
   * messages buffered during the replay (skipping seq <= lastSent), then switch
   * the socket into live mode.
   */
  async replayAndActivate(meta: ClientMeta, sinceSeq: number): Promise<number> {
    let lastSent = sinceSeq;

    const ringMin = this.minRingSeq;
    const canServeFromRing =
      this.ring.length > 0 && sinceSeq >= ringMin - 1 && (this.lastSeqValue === 0 || this.ring[this.ring.length - 1]!.seq >= this.lastSeqValue);

    if (canServeFromRing) {
      for (const ball of this.ring) {
        if (ball.seq <= lastSent) continue;
        this.sendRaw(meta, JSON.stringify(ball));
        lastSent = ball.seq;
      }
    } else if (sinceSeq < this.lastSeqValue || this.ring.length === 0) {
      // Stream from Postgres in bounded chunks so reconnect storms stay memory-safe.
      let cursor = sinceSeq;
      while (meta.ws.readyState === 1) {
        const chunk = await this.fetchBallsSince(this.matchId, cursor, REPLAY_CHUNK_SIZE);
        if (chunk.length === 0) break;
        for (const ball of chunk) {
          if (ball.seq <= lastSent) continue;
          this.sendRaw(meta, JSON.stringify(ball));
          lastSent = ball.seq;
          cursor = ball.seq;
        }
        if (chunk.length < REPLAY_CHUNK_SIZE) break;
      }
    }

    // Flush buffered live events, dropping any ball already sent during replay.
    for (const item of meta.pending) {
      if (item.seq !== undefined) {
        if (item.seq <= lastSent) continue;
        lastSent = item.seq;
      }
      this.sendRaw(meta, item.raw);
    }
    meta.pending.length = 0;
    meta.buffering = false;
    return lastSent;
  }
}
