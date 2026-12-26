import { asc, and, eq, sql } from 'drizzle-orm';
import {
  computeScorecard,
  type BallMessage,
  type PredictionBucket,
  type SimulateActionInput,
  type SimulateForceOutcome,
} from '@krikbuzz/shared';
import type { Database } from '../db/index.js';
import { balls, inningsSummaries, matches } from '../db/schema.js';
import { rowToBallMessage } from '../db/mappers.js';
import { AppError } from '../errors.js';
import type { WsHub } from '../realtime/hub.js';
import type { PredictionService } from '../predictions/service.js';
import type { CommentaryBatcher } from '../ai/commentary.js';
import type { InningsSummaryService } from '../ai/summaries.js';
import type { PushService } from '../push/service.js';
import {
  createInitialSimState,
  nextBall,
  rebuildStateFromBalls,
  type SimState,
} from './engine.js';
import { createRng, type Rng } from './rng.js';
import { HEATWAVE_XI, MONSOON_XI } from './teams.js';

export interface SimRunnerDeps {
  db: Database;
  matchId: string;
  baseSeed: number;
  intervalMs: number;
  hub: WsHub;
  predictions: PredictionService;
  commentary: CommentaryBatcher;
  summaries: InningsSummaryService;
  push: PushService;
  onLog?: (msg: string) => void;
  onError?: (err: Error) => void;
}

const MAX_DEMO_PAUSE_MS = 60_000;

export class SimulatorRunner {
  private state: SimState | null = null;
  private rng: Rng | null = null;
  private timer: NodeJS.Timeout | null = null;
  private autoResumeTimer: NodeJS.Timeout | null = null;
  private running = false;
  private paused = false;
  private intervalMs: number;
  private stepping: Promise<unknown> = Promise.resolve();

  constructor(private readonly deps: SimRunnerDeps) {
    // Enforce <= 3000ms for the always-live demo match.
    this.intervalMs = Math.min(3000, Math.max(200, deps.intervalMs));
  }

  getStateSummary() {
    return {
      running: this.running,
      paused: this.paused,
      intervalMs: this.intervalMs,
      cycle: this.state?.cycle ?? null,
      innings: this.state?.innings ?? null,
      over: this.state?.over ?? null,
      overStarted: this.state?.overStarted ?? null,
      score: this.state?.score ?? null,
    };
  }

  private async ensureState(): Promise<{ state: SimState; rng: Rng }> {
    const matchRows = await this.deps.db
      .select()
      .from(matches)
      .where(eq(matches.id, this.deps.matchId))
      .limit(1);
    const match = matchRows[0];
    if (!match) {
      throw new AppError(404, 'not_found', `Match ${this.deps.matchId} not found`);
    }

    if (this.state && this.rng && this.state.cycle === match.liveCycle) {
      return { state: this.state, rng: this.rng };
    }

    const cycleBallRows = await this.deps.db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, this.deps.matchId), eq(balls.cycle, match.liveCycle)))
      .orderBy(asc(balls.seq));

    const cycleBalls = cycleBallRows.map(rowToBallMessage);
    const seed = (this.deps.baseSeed + match.liveCycle * 7919) >>> 0;
    // Advance RNG past already-bowled balls for approximate continuity on failover.
    const rng = createRng(seed);
    for (let i = 0; i < cycleBalls.length; i++) rng();

    const state = rebuildStateFromBalls(
      match.liveCycle,
      match.formatOvers,
      cycleBalls,
      rng,
      MONSOON_XI,
      HEATWAVE_XI,
    );

    this.state = state;
    this.rng = rng;
    return { state, rng };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.paused = false;
    this.deps.onLog?.(`Simulator leader started for match '${this.deps.matchId}' (${this.intervalMs}ms)`);
    this.scheduleNext(400);
  }

  stop(): void {
    this.running = false;
    this.state = null;
    this.rng = null;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.autoResumeTimer) {
      clearTimeout(this.autoResumeTimer);
      this.autoResumeTimer = null;
    }
  }

  private scheduleNext(delayMs: number): void {
    if (!this.running || this.paused) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.tickOnce();
    }, delayMs);
    this.timer.unref();
  }

  private async tickOnce(): Promise<void> {
    if (!this.running || this.paused) return;
    const startedAt = Date.now();
    try {
      await this.stepOne();
    } catch (err) {
      this.deps.onError?.(err instanceof Error ? err : new Error(String(err)));
    } finally {
      const elapsed = Date.now() - startedAt;
      const nextDelay = Math.max(100, this.intervalMs - elapsed);
      this.scheduleNext(nextDelay);
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.stepping.then(fn, fn);
    this.stepping = next.catch(() => {});
    return next;
  }

  async stepOne(force?: SimulateForceOutcome): Promise<BallMessage> {
    return this.enqueue(async () => {
      const { state, rng } = await this.ensureState();
      const res = nextBall(state, rng, force);
      const now = new Date();

      const { ballMessage, actualBucket, scoredCount } = await this.deps.db.transaction(
        async (tx) => {
          // Lock the match row to serialize against concurrent prediction submissions.
          const locked = await tx.execute<{ last_seq: string; live_cycle: number }>(sql`
            SELECT last_seq, live_cycle FROM matches WHERE id = ${this.deps.matchId} FOR UPDATE
          `);
          const matchRow = locked.rows[0];
          if (!matchRow) {
            throw new AppError(404, 'not_found', 'Match not found');
          }
          if (matchRow.live_cycle !== state.cycle) {
            this.state = null;
            this.rng = null;
            throw new AppError(409, 'cycle_changed', 'A new match has started. Try again.');
          }

          const nextSeq = Number(matchRow.last_seq) + 1;

          // Update match live pointer first so any prediction arriving right after sees the locked state.
          let nextLiveCycle = res.newState.cycle;
          let nextLiveInnings = res.newState.innings;
          let nextLiveOver = res.newState.over;
          let nextLiveOverStarted = res.newState.overStarted;
          if (res.matchEnded) {
            // Advance live pointer to an empty next cycle so past-over predictions stay locked.
            nextLiveCycle = res.newState.cycle + 1;
            nextLiveInnings = 1;
            nextLiveOver = 0;
            nextLiveOverStarted = false;
          } else if (res.inningsEnded && res.endedInnings === 1) {
            // Prepare pointer for innings 2 over 0 so fans can predict during the brief break.
            nextLiveInnings = 2;
            nextLiveOver = 0;
            nextLiveOverStarted = false;
          }

          await tx
            .update(matches)
            .set({
              lastSeq: nextSeq,
              liveCycle: nextLiveCycle,
              liveInnings: nextLiveInnings,
              liveOver: nextLiveOver,
              liveOverStarted: nextLiveOverStarted,
              status: 'live',
            })
            .where(eq(matches.id, this.deps.matchId));

          await tx.insert(balls).values({
            matchId: this.deps.matchId,
            seq: nextSeq,
            cycle: res.newState.cycle,
            innings: res.delivery.innings,
            over: res.delivery.over,
            ball: res.delivery.ball,
            legal: res.delivery.legal,
            batter: res.delivery.batter,
            nonStriker: res.delivery.nonStriker,
            bowler: res.delivery.bowler,
            batRuns: res.delivery.runs.bat,
            extras: res.delivery.runs.extras,
            extraType: res.delivery.runs.extraType,
            wicketKind: res.delivery.wicket?.kind ?? null,
            playerOut: res.delivery.wicket?.playerOut ?? null,
            fielder: res.delivery.wicket?.fielder ?? null,
            freeHit: res.delivery.freeHit,
            score: res.scoreAfter,
            commentary: null,
            commentarySource: null,
            createdAt: now,
          });

          let scoredBucket: PredictionBucket | null = null;
          let totalScored = 0;

          if (res.completedOver) {
            const scored = await this.deps.predictions.scoreCompletedOverInTx(
              tx,
              this.deps.matchId,
              res.completedOver.cycle,
              res.completedOver.innings,
              res.completedOver.over,
              res.completedOver.runs,
            );
            scoredBucket = scored.actualBucket;
            totalScored = scored.scoredCount;
          }

          const message: BallMessage = {
            type: 'ball',
            matchId: this.deps.matchId,
            seq: nextSeq,
            cycle: res.newState.cycle,
            innings: res.delivery.innings,
            over: res.delivery.over,
            ball: res.delivery.ball,
            legal: res.delivery.legal,
            batter: res.delivery.batter,
            nonStriker: res.delivery.nonStriker,
            bowler: res.delivery.bowler,
            runs: res.delivery.runs,
            wicket: res.delivery.wicket,
            event: res.delivery.event,
            freeHit: res.delivery.freeHit,
            score: res.scoreAfter,
            commentary: null,
            commentarySource: null,
            ts: now.toISOString(),
          };

          return { ballMessage: message, actualBucket: scoredBucket, scoredCount: totalScored };
        },
      );

      // Update in-memory state only after commit succeeded.
      this.state = res.newState;
      this.rng = rng;

      // Publish live ball AFTER DB commit so replay and live always agree.
      await this.deps.hub.publishBall(ballMessage);

      // Non-blocking commentary generation.
      this.deps.commentary.enqueue(ballMessage);

      // If an over completed, broadcast over_result and refreshed leaderboard.
      if (res.completedOver && actualBucket) {
        await this.deps.hub.publish(this.deps.matchId, {
          type: 'over_result',
          matchId: this.deps.matchId,
          cycle: res.completedOver.cycle,
          innings: res.completedOver.innings,
          over: res.completedOver.over,
          runs: res.completedOver.runs,
          bucket: actualBucket,
        });

        this.deps.predictions.invalidateLeaderboard(this.deps.matchId);
        if (scoredCount > 0) {
          const lb = await this.deps.predictions.getLeaderboard(this.deps.matchId, null, 20);
          await this.deps.hub.publish(this.deps.matchId, {
            type: 'leaderboard',
            matchId: this.deps.matchId,
            top: lb.leaderboard,
          });
        }
      }

      // Non-blocking wicket push notification.
      if (ballMessage.wicket) {
        void this.deps.push.notifyWicket(ballMessage).catch((err) => {
          this.deps.onError?.(err instanceof Error ? err : new Error(String(err)));
        });
      }

      // Non-blocking innings summary generation (G2).
      if (res.inningsEnded && res.endedInnings) {
        const cycle = res.newState.cycle;
        const inn = res.endedInnings;
        const fmt = res.newState.formatOvers;
        void this.generateAndPublishSummary(cycle, inn, fmt).catch((err) => {
          this.deps.onError?.(err instanceof Error ? err : new Error(String(err)));
        });
      }

      return ballMessage;
    });
  }

  private async generateAndPublishSummary(
    cycle: number,
    innings: 1 | 2,
    formatOvers: number,
  ): Promise<void> {
    const cycleRows = await this.deps.db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, this.deps.matchId), eq(balls.cycle, cycle)))
      .orderBy(asc(balls.seq));

    const cycleBalls = cycleRows.map(rowToBallMessage);
    const battingTeam = innings === 1 ? MONSOON_XI.name : HEATWAVE_XI.name;
    const bowlingTeam = innings === 1 ? HEATWAVE_XI.name : MONSOON_XI.name;
    const target =
      innings === 2
        ? cycleBalls.filter((b) => b.innings === 1).reduce((s, b) => s + b.runs.total, 0) + 1
        : undefined;

    const card = computeScorecard(cycleBalls, innings, battingTeam, bowlingTeam, formatOvers, target);
    const generated = await this.deps.summaries.generate(card);
    const now = new Date();

    await this.deps.db
      .insert(inningsSummaries)
      .values({
        matchId: this.deps.matchId,
        cycle,
        innings,
        headline: generated.headline,
        highlights: generated.highlights,
        source: generated.source,
        createdAt: now,
      })
      .onConflictDoNothing();

    await this.deps.hub.publish(this.deps.matchId, {
      type: 'innings_summary',
      matchId: this.deps.matchId,
      cycle,
      innings,
      headline: generated.headline,
      highlights: generated.highlights,
      source: generated.source,
      ts: now.toISOString(),
    });
  }

  async handleAdminAction(input: SimulateActionInput) {
    switch (input.action) {
      case 'step': {
        const count = input.count ?? 1;
        const emitted: BallMessage[] = [];
        for (let i = 0; i < count; i++) {
          const b = await this.stepOne(i === 0 ? input.force : undefined);
          emitted.push(b);
        }
        return {
          ok: true,
          emitted: emitted.length,
          lastSeq: emitted[emitted.length - 1]?.seq ?? null,
          state: this.getStateSummary(),
        };
      }
      case 'speed': {
        if (input.intervalMs !== undefined) {
          this.intervalMs = Math.min(3000, Math.max(200, input.intervalMs));
          if (this.running && !this.paused) {
            this.scheduleNext(this.intervalMs);
          }
        }
        return { ok: true, state: this.getStateSummary() };
      }
      case 'pause': {
        this.paused = true;
        if (this.timer) {
          clearTimeout(this.timer);
          this.timer = null;
        }
        // Always-live safeguard: demo match auto-resumes after at most 60s.
        if (this.deps.matchId === 'demo') {
          if (this.autoResumeTimer) clearTimeout(this.autoResumeTimer);
          this.autoResumeTimer = setTimeout(() => {
            this.autoResumeTimer = null;
            if (this.running && this.paused) {
              this.paused = false;
              this.scheduleNext(200);
            }
          }, MAX_DEMO_PAUSE_MS);
          this.autoResumeTimer.unref();
        }
        return { ok: true, state: this.getStateSummary() };
      }
      case 'resume': {
        if (this.autoResumeTimer) {
          clearTimeout(this.autoResumeTimer);
          this.autoResumeTimer = null;
        }
        this.paused = false;
        if (this.running) this.scheduleNext(200);
        return { ok: true, state: this.getStateSummary() };
      }
      case 'new_cycle': {
        await this.enqueue(async () => {
          const matchRows = await this.deps.db
            .select()
            .from(matches)
            .where(eq(matches.id, this.deps.matchId))
            .limit(1);
          const match = matchRows[0];
          if (!match) throw new AppError(404, 'not_found', 'Match not found');
          const nextCycle = match.liveCycle + 1;
          const seed = (this.deps.baseSeed + nextCycle * 7919) >>> 0;
          const rng = createRng(seed);
          const fresh = createInitialSimState(
            nextCycle,
            match.formatOvers,
            rng,
            MONSOON_XI,
            HEATWAVE_XI,
          );
          await this.deps.db
            .update(matches)
            .set({
              liveCycle: nextCycle,
              liveInnings: 1,
              liveOver: 0,
              liveOverStarted: false,
            })
            .where(eq(matches.id, this.deps.matchId));
          this.state = fresh;
          this.rng = rng;
        });
        return { ok: true, state: this.getStateSummary() };
      }
    }
  }
}
