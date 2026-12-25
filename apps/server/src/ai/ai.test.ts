import { describe, expect, it } from 'vitest';
import { verifyNumbersGrounded } from './grounding.js';
import { matchDeterministicIntent } from './intents.js';
import { buildMatchFacts } from './facts.js';
import { emptyScore, type BallMessage } from '@krikbuzz/shared';

function sampleBalls(): BallMessage[] {
  return [
    {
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
      runs: { bat: 4, extras: 0, extraType: null, total: 4 },
      wicket: null,
      event: 'four',
      freeHit: false,
      score: { ...emptyScore('Monsoon XI'), runs: 4, legalBalls: 1, overs: '0.1', runRate: 24 },
      commentary: null,
      commentarySource: null,
      ts: '2026-12-25T18:00:00.000Z',
    },
    {
      type: 'ball',
      matchId: 'demo',
      seq: 2,
      cycle: 1,
      innings: 1,
      over: 0,
      ball: 2,
      legal: true,
      batter: 'Aarav Mehta',
      nonStriker: 'Rohan Nair',
      bowler: 'Kabir Shah',
      runs: { bat: 6, extras: 0, extraType: null, total: 6 },
      wicket: null,
      event: 'six',
      freeHit: false,
      score: { ...emptyScore('Monsoon XI'), runs: 10, legalBalls: 2, overs: '0.2', runRate: 30 },
      commentary: null,
      commentarySource: null,
      ts: '2026-12-25T18:00:03.000Z',
    },
  ];
}

describe('grounding number verification', () => {
  it('accepts numbers present in facts and rejects invented numbers', () => {
    const facts = { score: 10, runs: 4, overs: '0.2', rate: 30.0 };
    expect(verifyNumbersGrounded('Score is 10 at 30 per over.', facts).ok).toBe(true);
    const bad = verifyNumbersGrounded('Aarav scored 87 off 42 balls.', facts);
    expect(bad.ok).toBe(false);
    expect(bad.ungrounded).toContain('87');
    expect(bad.ungrounded).toContain('42');
  });
});

describe('deterministic match intents', () => {
  const facts = buildMatchFacts(
    {
      id: 'demo',
      title: 'Monsoon XI vs Heatwave XI',
      teamA: 'Monsoon XI',
      teamB: 'Heatwave XI',
      formatOvers: 10,
      liveCycle: 1,
    },
    sampleBalls(),
    [],
  );

  it('answers top scorer from stored ball data', () => {
    const res = matchDeterministicIntent('who is the top scorer?', facts);
    expect(res?.grounded).toBe(true);
    expect(res?.answer).toContain('Aarav Mehta');
    expect(res?.answer).toContain('10');
  });

  it('refuses future predictions and off-topic questions', () => {
    const future = matchDeterministicIntent('who will win this match?', facts);
    expect(future?.grounded).toBe(false);
    const bio = matchDeterministicIntent('when was Virat Kohli born?', facts);
    expect(bio?.grounded).toBe(false);
  });
});
