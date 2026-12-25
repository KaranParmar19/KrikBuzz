import { describe, expect, it } from 'vitest';
import {
  applyBallToScore,
  bucketForRuns,
  computeRunRate,
  computeScorecard,
  emptyScore,
  formatOvers,
  pipForBall,
  scorePrediction,
} from './index.js';
import type { BallMessage } from './types.js';

function makeBall(overrides: Partial<BallMessage>): BallMessage {
  return {
    type: 'ball',
    matchId: 'demo',
    seq: 1,
    cycle: 1,
    innings: 1,
    over: 0,
    ball: 1,
    legal: true,
    batter: 'Aarav Mehta',
    nonStriker: 'Rohan Nair',
    bowler: 'Kabir Shah',
    runs: { bat: 0, extras: 0, extraType: null, total: 0 },
    wicket: null,
    event: 'dot',
    freeHit: false,
    score: emptyScore('Monsoon XI'),
    commentary: null,
    commentarySource: null,
    ts: '2026-12-25T18:00:00.000Z',
    ...overrides,
  };
}

describe('buckets and prediction scoring', () => {
  it('maps runs to the right buckets', () => {
    expect(bucketForRuns(0)).toBe('0-5');
    expect(bucketForRuns(5)).toBe('0-5');
    expect(bucketForRuns(6)).toBe('6-10');
    expect(bucketForRuns(10)).toBe('6-10');
    expect(bucketForRuns(11)).toBe('11+');
    expect(bucketForRuns(24)).toBe('11+');
  });

  it('scores 10 for exact, 3 for adjacent, 0 otherwise', () => {
    expect(scorePrediction('0-5', 4)).toBe(10);
    expect(scorePrediction('6-10', 4)).toBe(3);
    expect(scorePrediction('11+', 4)).toBe(0);

    expect(scorePrediction('6-10', 8)).toBe(10);
    expect(scorePrediction('0-5', 8)).toBe(3);
    expect(scorePrediction('11+', 8)).toBe(3);

    expect(scorePrediction('11+', 15)).toBe(10);
    expect(scorePrediction('6-10', 15)).toBe(3);
    expect(scorePrediction('0-5', 15)).toBe(0);
  });
});

describe('overs and run rate', () => {
  it('formats legal balls as overs.balls', () => {
    expect(formatOvers(0)).toBe('0.0');
    expect(formatOvers(1)).toBe('0.1');
    expect(formatOvers(5)).toBe('0.5');
    expect(formatOvers(6)).toBe('1.0');
    expect(formatOvers(27)).toBe('4.3');
  });

  it('computes run rate safely at zero balls', () => {
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(6, 6)).toBe(6);
    expect(computeRunRate(10, 3)).toBe(20);
    expect(computeRunRate(45, 27)).toBe(10);
  });
});

describe('applyBallToScore', () => {
  it('does not count wides or no-balls in legal balls', () => {
    let s = emptyScore('Monsoon XI');
    s = applyBallToScore(
      s,
      {
        legal: false,
        runs: { bat: 0, extras: 1, extraType: 'wide', total: 1 },
        wicket: null,
        battingTeam: 'Monsoon XI',
      },
      10,
    );
    expect(s.runs).toBe(1);
    expect(s.legalBalls).toBe(0);
    expect(s.overs).toBe('0.0');
    expect(s.runRate).toBe(0);

    s = applyBallToScore(
      s,
      {
        legal: false,
        runs: { bat: 4, extras: 1, extraType: 'noball', total: 5 },
        wicket: null,
        battingTeam: 'Monsoon XI',
      },
      10,
    );
    expect(s.runs).toBe(6);
    expect(s.legalBalls).toBe(0);
    expect(s.overs).toBe('0.0');

    s = applyBallToScore(
      s,
      {
        legal: true,
        runs: { bat: 6, extras: 0, extraType: null, total: 6 },
        wicket: null,
        battingTeam: 'Monsoon XI',
      },
      10,
    );
    expect(s.runs).toBe(12);
    expect(s.legalBalls).toBe(1);
    expect(s.overs).toBe('0.1');
    expect(s.runRate).toBe(72);
  });

  it('tracks target and required run rate in chase', () => {
    const s = applyBallToScore(
      emptyScore('Heatwave XI', 61),
      {
        legal: true,
        runs: { bat: 1, extras: 0, extraType: null, total: 1 },
        wicket: null,
        battingTeam: 'Heatwave XI',
        target: 61,
      },
      10,
    );
    expect(s.target).toBe(61);
    expect(s.requiredRunRate).toBe(Math.round((60 / (59 / 6)) * 100) / 100);
  });
});

describe('computeScorecard', () => {
  it('computes batter, bowler, extras, and fall of wickets accurately', () => {
    const balls: BallMessage[] = [
      makeBall({ seq: 1, ball: 1, runs: { bat: 4, extras: 0, extraType: null, total: 4 }, event: 'four' }),
      makeBall({
        seq: 2,
        ball: 1,
        legal: false,
        runs: { bat: 0, extras: 1, extraType: 'wide', total: 1 },
        event: 'extra',
      }),
      makeBall({
        seq: 3,
        ball: 2,
        runs: { bat: 6, extras: 0, extraType: null, total: 6 },
        event: 'six',
      }),
      makeBall({
        seq: 4,
        ball: 3,
        runs: { bat: 0, extras: 1, extraType: 'bye', total: 1 },
        event: 'extra',
      }),
      makeBall({
        seq: 5,
        ball: 4,
        runs: { bat: 0, extras: 0, extraType: null, total: 0 },
        wicket: { kind: 'caught', playerOut: 'Aarav Mehta', fielder: 'Vikram Gill' },
        event: 'wicket',
      }),
      makeBall({
        seq: 6,
        ball: 5,
        batter: 'Dev Kulkarni',
        runs: { bat: 0, extras: 0, extraType: null, total: 0 },
        wicket: { kind: 'run_out', playerOut: 'Rohan Nair', fielder: 'Kabir Shah' },
        event: 'wicket',
      }),
    ];

    const card = computeScorecard(balls, 1, 'Monsoon XI', 'Heatwave XI', 10);
    expect(card.score.runs).toBe(12);
    expect(card.score.wickets).toBe(2);
    expect(card.score.legalBalls).toBe(5);
    expect(card.score.overs).toBe('0.5');

    expect(card.extras).toEqual({ total: 2, wides: 1, noBalls: 0, byes: 1, legByes: 0 });

    const aarav = card.batters.find((b) => b.name === 'Aarav Mehta')!;
    expect(aarav.runs).toBe(10);
    expect(aarav.balls).toBe(4); // wide does not count as ball faced (4, 6, bye, caught = 4)
    expect(aarav.fours).toBe(1);
    expect(aarav.sixes).toBe(1);
    expect(aarav.out).toBe(true);
    expect(aarav.dismissal).toBe('c Vikram Gill b Kabir Shah');

    const shah = card.bowlers.find((b) => b.name === 'Kabir Shah')!;
    expect(shah.runs).toBe(11); // excludes bye
    expect(shah.wickets).toBe(1); // excludes run_out
    expect(shah.wides).toBe(1);
    expect(shah.overs).toBe('0.5');

    expect(card.fallOfWickets).toHaveLength(2);
    expect(card.fallOfWickets[0]?.overs).toBe('0.4');
    expect(card.runsByOver[0]?.runs).toBe(12);
    expect(card.runsByOver[0]?.pips).toEqual(['4', 'wd', '6', '1b', 'W', 'W']);
  });

  it('formats pips cleanly', () => {
    expect(pipForBall(makeBall({}))).toBe('·');
    expect(
      pipForBall(
        makeBall({
          legal: false,
          runs: { bat: 4, extras: 1, extraType: 'noball', total: 5 },
        }),
      ),
    ).toBe('nb+4');
  });
});
