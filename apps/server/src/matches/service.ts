import { and, asc, eq, gt } from 'drizzle-orm';
import {
  computeScorecard,
  emptyScore,
  type BallMessage,
  type InningsSummaryDTO,
  type MatchDetail,
  type MatchSummary,
  type PredictionWindow,
} from '@krikbuzz/shared';
import type { Database } from '../db/index.js';
import { balls, inningsSummaries, matches } from '../db/schema.js';
import { rowToBallMessage } from '../db/mappers.js';
import { AppError } from '../errors.js';

// The delivery records who faced the ball. The scoreboard shows who faces the next one.
export function creaseAfter(ball: BallMessage, order: string[]) {
  let { batter, nonStriker } = ball;
  if (ball.wicket) {
    const incoming = order[ball.score.wickets + 1] ?? '';
    if (ball.wicket.playerOut === batter) batter = incoming;
    else nonStriker = incoming;
  }
  const penalty = ball.runs.extraType === 'wide' || ball.runs.extraType === 'noball' ? 1 : 0;
  const changeEnds = (ball.runs.total - penalty) % 2 === 1;
  const endOfOver = ball.legal && ball.ball === 6;
  return changeEnds !== endOfOver ? [nonStriker, batter] : [batter, nonStriker];
}

export class MatchService {
  constructor(private readonly db: Database) {}

  async listMatches(): Promise<MatchSummary[]> {
    const rows = await this.db
      .select()
      .from(matches)
      .where(eq(matches.isSimulated, true))
      .orderBy(asc(matches.createdAt));
    const results: MatchSummary[] = [];
    for (const row of rows) {
      let score = emptyScore(row.liveInnings === 2 ? row.teamB : row.teamA);
      if (Number(row.lastSeq) > 0) {
        const lastRows = await this.db
          .select({ score: balls.score })
          .from(balls)
          .where(and(eq(balls.matchId, row.id), eq(balls.cycle, row.liveCycle), eq(balls.seq, Number(row.lastSeq))))
          .limit(1);
        if (lastRows[0]) score = lastRows[0].score;
      }

      results.push({
        id: row.id,
        title: row.title,
        teamA: row.teamA,
        teamB: row.teamB,
        teamACode: row.config.teamACode,
        teamBCode: row.config.teamBCode,
        series: row.config.series,
        venue: row.config.venue,
        formatOvers: row.formatOvers,
        status: row.status,
        isSimulated: row.isSimulated,
        cycle: row.liveCycle,
        latestSeq: Number(row.lastSeq),
        score,
      });
    }
    return results;
  }

  async getMatchInfoForWs(matchId: string) {
    const rows = await this.db
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    const row = rows[0];
    if (!row) return null;

    let score = emptyScore(row.liveInnings === 2 ? row.teamB : row.teamA);
    if (Number(row.lastSeq) > 0) {
      const lastRows = await this.db
        .select({ score: balls.score })
        .from(balls)
        .where(and(eq(balls.matchId, matchId), eq(balls.cycle, row.liveCycle), eq(balls.seq, Number(row.lastSeq))))
        .limit(1);
      if (lastRows[0]) score = lastRows[0].score;
    }

    return {
      id: row.id,
      latestSeq: Number(row.lastSeq),
      cycle: row.liveCycle,
      score,
    };
  }

  async getBallsSince(matchId: string, sinceSeq: number, limit?: number): Promise<BallMessage[]> {
    const exists = await this.db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    if (exists.length === 0) {
      throw new AppError(404, 'not_found', 'Match not found');
    }

    const baseQuery = this.db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, matchId), gt(balls.seq, sinceSeq)))
      .orderBy(asc(balls.seq));

    const rows = limit !== undefined ? await baseQuery.limit(limit) : await baseQuery;
    return rows.map(rowToBallMessage);
  }

  async getBallsForCycle(matchId: string, cycle: number): Promise<BallMessage[]> {
    const rows = await this.db
      .select()
      .from(balls)
      .where(and(eq(balls.matchId, matchId), eq(balls.cycle, cycle)))
      .orderBy(asc(balls.seq));
    return rows.map(rowToBallMessage);
  }

  async getMatchDetail(matchId: string): Promise<MatchDetail> {
    const rows = await this.db
      .select()
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      throw new AppError(404, 'not_found', 'Match not found');
    }

    const cycleBalls = await this.getBallsForCycle(matchId, row.liveCycle);
    const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
    const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

    const inn1Card = computeScorecard(
      cycleBalls,
      1,
      row.teamA,
      row.teamB,
      row.formatOvers,
    );
    const target =
      inn1Balls.length > 0 && (row.liveInnings === 2 || inn2Balls.length > 0)
        ? inn1Card.score.runs + 1
        : null;

    const scorecard = [inn1Card];
    if (inn2Balls.length > 0 || row.liveInnings === 2) {
      scorecard.push(
        computeScorecard(
          cycleBalls,
          2,
          row.teamB,
          row.teamA,
          row.formatOvers,
          target ?? undefined,
        ),
      );
    }

    const activeInnings: 1 | 2 = row.liveInnings === 2 ? 2 : 1;
    const activeCard = scorecard.find((c) => c.innings === activeInnings) ?? inn1Card;
    const activeBalls = activeInnings === 1 ? inn1Balls : inn2Balls;
    const lastBall = activeBalls[activeBalls.length - 1];

    const currentOverBalls = activeBalls.filter((b) => b.over === row.liveOver);
    const legalInCurrentOver = currentOverBalls.filter((b) => b.legal).length;
    const overEntry = activeCard.runsByOver.find((o) => o.over === row.liveOver);

    let predictionWindow: PredictionWindow | null = null;
    if (!row.liveOverStarted && row.liveOver < row.formatOvers) {
      predictionWindow = {
        innings: activeInnings,
        over: row.liveOver,
        locksWhen: `first delivery of over ${row.liveOver + 1}`,
        ballsLeftInCurrentOver: 0,
      };
    } else if (row.liveOver + 1 < row.formatOvers) {
      predictionWindow = {
        innings: activeInnings,
        over: row.liveOver + 1,
        locksWhen: `first delivery of over ${row.liveOver + 2}`,
        ballsLeftInCurrentOver: Math.max(0, 6 - legalInCurrentOver),
      };
    } else if (activeInnings === 1) {
      predictionWindow = {
        innings: 2,
        over: 0,
        locksWhen: 'first delivery of innings 2, over 1',
        ballsLeftInCurrentOver: Math.max(0, 6 - legalInCurrentOver),
      };
    }

    const order = activeInnings === 1 ? row.config.teamAPlayers : row.config.teamBPlayers;
    const [strikerName, nonStrikerName] = lastBall ? creaseAfter(lastBall, order) : order;
    const atCrease = (name?: string) => {
      if (!name) return null;
      return activeCard.batters.find((b) => b.name === name) ?? {
        name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: false, dismissal: null,
      };
    };
    const bowlerName = lastBall?.bowler ?? null;

    return {
      id: row.id,
      title: row.title,
      teamA: row.teamA,
      teamB: row.teamB,
      teamACode: row.config.teamACode,
      teamBCode: row.config.teamBCode,
      series: row.config.series,
      venue: row.config.venue,
      formatOvers: row.formatOvers,
      status: row.status,
      isSimulated: row.isSimulated,
      cycle: row.liveCycle,
      latestSeq: Number(row.lastSeq),
      score: activeCard.score,
      liveInnings: activeInnings,
      liveOver: row.liveOver,
      liveOverStarted: row.liveOverStarted,
      predictionWindow,
      scorecard,
      thisOver: overEntry?.pips ?? [],
      striker: atCrease(strikerName),
      nonStriker: atCrease(nonStrikerName),
      currentBowler: bowlerName
        ? (activeCard.bowlers.find((b) => b.name === bowlerName) ?? null)
        : null,
      target,
    };
  }

  async getSummaries(matchId: string): Promise<InningsSummaryDTO[]> {
    const exists = await this.db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    if (exists.length === 0) {
      throw new AppError(404, 'not_found', 'Match not found');
    }

    const rows = await this.db
      .select()
      .from(inningsSummaries)
      .where(eq(inningsSummaries.matchId, matchId))
      .orderBy(asc(inningsSummaries.cycle), asc(inningsSummaries.innings));

    return rows.map((r) => ({
      matchId: r.matchId,
      cycle: r.cycle,
      innings: r.innings === 2 ? 2 : 1,
      headline: r.headline,
      highlights: r.highlights,
      source: r.source,
      ts: r.createdAt.toISOString(),
    }));
  }
}
