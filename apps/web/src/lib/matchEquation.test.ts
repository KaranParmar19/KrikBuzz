import { describe, expect, it } from 'vitest';
import { matchEquation } from './matchEquation';
import { useMatchStore } from '../stores/match';
import type { BallMessage } from '@krikbuzz/shared';

const score = {
  battingTeam: 'Heatwave XI',
  runs: 88,
  wickets: 3,
  legalBalls: 52,
  overs: '8.4',
  runRate: 10.15,
  target: 105,
};
describe('scoreboard', () => {
  it('shows the chase in balls, accounting for partial overs', () => {
    expect(matchEquation(score, 8)).toBe('Heatwave need 17 from 8 balls');
    expect(matchEquation(score, 1)).toBe('Heatwave need 17 from 1 ball');
  });
  it('distinguishes ties from a one-run win', () => {
    expect(matchEquation({ ...score, runs: 104 }, 0)).toBe('Match tied');
    expect(matchEquation({ ...score, runs: 103 }, 0, 'Monsoon XI')).toBe('Monsoon XI win by 1 run');
  });
  it('ends the chase at the target or the last wicket', () => {
    expect(matchEquation({ ...score, runs: 105 }, 4)).toBe('Heatwave XI win');
    expect(matchEquation({ ...score, wickets: 10 }, 4, 'Monsoon XI')).toBe(
      'Monsoon XI win by 16 runs',
    );
  });
  it('shows innings state before a target exists', () => {
    expect(matchEquation({ ...score, target: undefined }, 8)).toBe('First innings · 8 balls left');
    expect(matchEquation({ ...score, target: undefined }, 0)).toBe('Innings complete');
  });
});
it('keeps live scores and late commentary when REST history arrives', () => {
  const state = useMatchStore.getState();
  state.resetForMatch('demo');
  const ball: BallMessage = {
    type: 'ball',
    seq: 12,
    cycle: 2,
    matchId: 'demo',
    innings: 2,
    over: 8,
    ball: 4,
    legal: true,
    batter: 'A',
    nonStriker: 'B',
    bowler: 'C',
    runs: { bat: 1, extras: 0, extraType: null, total: 1 },
    wicket: null,
    event: 'run',
    freeHit: false,
    score,
    commentary: 'Single.',
    commentarySource: 'template',
    ts: '',
  };
  state.applyWsMessage(ball);
  state.seedBalls([{ ...ball, commentary: null }], 2, { ...score, runs: 87 });
  expect(useMatchStore.getState().score?.runs).toBe(88);
  expect(useMatchStore.getState().balls[0]?.commentary).toBe('Single.');
  state.setConnectionStatus('reconnecting');
  state.applyWsMessage({
    type: 'hello',
    latestSeq: 14,
    cycle: 2,
    score,
    matchId: 'demo',
    serverTime: '',
  });
  state.applyWsMessage({ ...ball, seq: 15 });
  expect(useMatchStore.getState().caughtUpCount).toBe(2);
  expect(useMatchStore.getState().caughtUpThrough).toBe(14);
});
