import type { BallEvent, BallMessage } from '@krikbuzz/shared';
import type { balls } from './schema.js';

type BallRow = typeof balls.$inferSelect;

function deriveEvent(row: BallRow): BallEvent {
  if (row.wicketKind) return 'wicket';
  if (row.extraType === 'wide' || row.extraType === 'noball' || row.extraType === 'bye' || row.extraType === 'legbye') {
    if (row.batRuns === 6) return 'six';
    if (row.batRuns === 4) return 'four';
    return 'extra';
  }
  if (row.batRuns === 6) return 'six';
  if (row.batRuns === 4) return 'four';
  if (row.batRuns + row.extras === 0) return 'dot';
  return 'run';
}

export function rowToBallMessage(row: BallRow): BallMessage {
  return {
    type: 'ball',
    matchId: row.matchId,
    seq: Number(row.seq),
    cycle: row.cycle,
    innings: row.innings === 2 ? 2 : 1,
    over: row.over,
    ball: row.ball,
    legal: row.legal,
    batter: row.batter,
    nonStriker: row.nonStriker,
    bowler: row.bowler,
    runs: {
      bat: row.batRuns,
      extras: row.extras,
      extraType: row.extraType ?? null,
      total: row.batRuns + row.extras,
    },
    wicket: row.wicketKind
      ? {
          kind: row.wicketKind,
          playerOut: row.playerOut ?? row.batter,
          fielder: row.fielder ?? null,
        }
      : null,
    event: deriveEvent(row),
    freeHit: row.freeHit,
    score: row.score,
    commentary: row.commentary ?? null,
    commentarySource: row.commentarySource ?? null,
    ts: row.createdAt.toISOString(),
  };
}
