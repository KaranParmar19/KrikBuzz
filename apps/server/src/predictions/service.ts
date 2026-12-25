import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import {
  bucketForRuns,
  type LeaderboardEntry,
  type PredictionBucket,
} from '@krikbuzz/shared';
import type { Database } from '../db/index.js';
import { matches, predictions } from '../db/schema.js';
import { AppError, isPgUniqueViolation } from '../errors.js';

export interface PredictionRecord {
  id: number;
  matchId: string;
  cycle: number;
  innings: 1 | 2;
  over: number;
  userId: string;
  bucket: PredictionBucket;
  points: number | null;
  scoredAt: string | null;
  createdAt: string;
}

interface LeaderboardCacheEntry {
  expiresAt: number;
  entries: LeaderboardEntry[];
}

export class PredictionService {
  private readonly leaderboardCache = new Map<string, LeaderboardCacheEntry>();

  constructor(private readonly db: Database) {}

  invalidateLeaderboard(matchId: string): void {
    this.leaderboardCache.delete(matchId);
  }

  async createPrediction(
    matchId: string,
    userId: string,
    input: { innings: 1 | 2; over: number; bucket: PredictionBucket },
  ): Promise<PredictionRecord> {
    try {
      const row = await this.db.transaction(async (tx) => {
        // FOR SHARE serializes cleanly against the ball transaction's UPDATE on matches.
        const locked = await tx.execute<{
          id: string;
          format_overs: number;
          live_cycle: number;
          live_innings: number;
          live_over: number;
          live_over_started: boolean;
        }>(sql`
          SELECT id, format_overs, live_cycle, live_innings, live_over, live_over_started
          FROM matches
          WHERE id = ${matchId}
          FOR SHARE
        `);

        const match = locked.rows[0];
        if (!match) {
          throw new AppError(404, 'not_found', 'Match not found');
        }

        if (input.over < 0 || input.over >= match.format_overs) {
          throw new AppError(
            400,
            'invalid_over',
            `Over must be between 0 and ${match.format_overs - 1}`,
          );
        }

        const liveInnings = Number(match.live_innings);
        const liveOver = Number(match.live_over);
        const liveOverStarted = Boolean(match.live_over_started);

        // Prediction is allowed only strictly before the target over begins.
        const isPastInnings = input.innings < liveInnings;
        const isPastOrStartedOver =
          input.innings === liveInnings &&
          (input.over < liveOver || (input.over === liveOver && liveOverStarted));

        if (isPastInnings || isPastOrStartedOver) {
          throw new AppError(
            409,
            'prediction_locked',
            `Over ${input.over + 1} has already started and is locked for predictions`,
          );
        }

        const inserted = await tx
          .insert(predictions)
          .values({
            matchId,
            cycle: match.live_cycle,
            innings: input.innings,
            over: input.over,
            userId,
            bucket: input.bucket,
          })
          .returning();

        return inserted[0]!;
      });

      return {
        id: row.id,
        matchId: row.matchId,
        cycle: row.cycle,
        innings: row.innings === 2 ? 2 : 1,
        over: row.over,
        userId: row.userId,
        bucket: row.bucket as PredictionBucket,
        points: row.points,
        scoredAt: row.scoredAt ? row.scoredAt.toISOString() : null,
        createdAt: row.createdAt.toISOString(),
      };
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (isPgUniqueViolation(err)) {
        throw new AppError(
          409,
          'already_predicted',
          `You already locked in a prediction for over ${input.over + 1}`,
        );
      }
      throw err;
    }
  }

  async getMyPredictions(matchId: string, userId: string): Promise<PredictionRecord[]> {
    const matchRows = await this.db
      .select({ id: matches.id, liveCycle: matches.liveCycle })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    const match = matchRows[0];
    if (!match) {
      throw new AppError(404, 'not_found', 'Match not found');
    }

    const rows = await this.db
      .select()
      .from(predictions)
      .where(
        and(
          eq(predictions.matchId, matchId),
          eq(predictions.userId, userId),
          eq(predictions.cycle, match.liveCycle),
        ),
      )
      .orderBy(desc(predictions.innings), desc(predictions.over));

    return rows.map((row) => ({
      id: row.id,
      matchId: row.matchId,
      cycle: row.cycle,
      innings: row.innings === 2 ? 2 : 1,
      over: row.over,
      userId: row.userId,
      bucket: row.bucket as PredictionBucket,
      points: row.points,
      scoredAt: row.scoredAt ? row.scoredAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /**
   * Score all unscored predictions for a completed over inside the caller's DB transaction.
   */
  async scoreCompletedOverInTx(
    tx: Pick<Database, 'execute'>,
    matchId: string,
    cycle: number,
    innings: 1 | 2,
    over: number,
    actualRuns: number,
  ): Promise<{ actualBucket: PredictionBucket; scoredCount: number }> {
    const actualBucket = bucketForRuns(actualRuns);
    const actualIdx = actualBucket === '0-5' ? 0 : actualBucket === '6-10' ? 1 : 2;

    const result = await tx.execute(sql`
      UPDATE predictions
      SET
        points = CASE
          WHEN bucket = ${actualBucket} THEN 10
          WHEN ABS(
            (CASE bucket WHEN '0-5' THEN 0 WHEN '6-10' THEN 1 ELSE 2 END) - ${actualIdx}
          ) = 1 THEN 3
          ELSE 0
        END,
        scored_at = now()
      WHERE
        match_id = ${matchId}
        AND cycle = ${cycle}
        AND innings = ${innings}
        AND over = ${over}
        AND points IS NULL
    `);

    return { actualBucket, scoredCount: result.rowCount ?? 0 };
  }

  async getLeaderboard(
    matchId: string,
    viewerUserId?: string | null,
    limit = 20,
  ): Promise<{ leaderboard: LeaderboardEntry[]; me: LeaderboardEntry | null }> {
    const matchRows = await this.db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    if (matchRows.length === 0) {
      throw new AppError(404, 'not_found', 'Match not found');
    }

    const now = Date.now();
    const cached = this.leaderboardCache.get(matchId);
    let allEntries: LeaderboardEntry[];

    if (cached && cached.expiresAt > now) {
      allEntries = cached.entries;
    } else {
      const res = await this.db.execute<{
        user_id: string;
        name: string;
        points: string;
        exact: string;
        predictions: string;
      }>(sql`
        SELECT
          p.user_id,
          u.name,
          COALESCE(SUM(p.points), 0)::text AS points,
          COUNT(*) FILTER (WHERE p.points = 10)::text AS exact,
          COUNT(*)::text AS predictions
        FROM predictions p
        INNER JOIN users u ON u.id = p.user_id
        WHERE p.match_id = ${matchId} AND p.points IS NOT NULL
        GROUP BY p.user_id, u.name
        ORDER BY
          COALESCE(SUM(p.points), 0) DESC,
          COUNT(*) FILTER (WHERE p.points = 10) DESC,
          MIN(p.created_at) ASC
      `);

      allEntries = res.rows.map((r, idx) => ({
        rank: idx + 1,
        userId: r.user_id,
        name: r.name,
        points: Number(r.points),
        exact: Number(r.exact),
        predictions: Number(r.predictions),
      }));

      this.leaderboardCache.set(matchId, {
        entries: allEntries,
        expiresAt: now + 1000,
      });
    }

    const leaderboard = allEntries.slice(0, limit);
    let me: LeaderboardEntry | null = null;
    if (viewerUserId) {
      me = allEntries.find((e) => e.userId === viewerUserId) ?? null;
      if (!me) {
        const userStats = await this.db
          .select({ count: sql<number>`count(*)::int` })
          .from(predictions)
          .where(
            and(
              eq(predictions.matchId, matchId),
              eq(predictions.userId, viewerUserId),
              isNotNull(predictions.points),
            ),
          );
        if ((userStats[0]?.count ?? 0) === 0) {
          me = null;
        }
      }
    }

    return { leaderboard, me };
  }
}
