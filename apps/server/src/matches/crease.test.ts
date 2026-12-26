import { describe, expect, it } from 'vitest';
import { createInitialSimState, nextBall } from '../sim/engine.js';
import { createRng } from '../sim/rng.js';
import { creaseAfter } from './service.js';

describe('match centre batting pair', () => {
  it('matches the simulator after extras, a dismissal, strike changes and an over', () => {
    const rng = createRng(19);
    let state = createInitialSimState(1, 10, rng);
    const order = state.teamA.players.map((p) => p.name);
    let seq = 0;
    for (const force of ['1', 'wd', 'nb', 'W', '0', '2', '0', '1', '0', 'W'] as const) {
      const result = nextBall(state, rng, force);
      state = result.newState;
      const pair = creaseAfter(
        {
          ...result.delivery,
          score: result.scoreAfter,
          type: 'ball',
          matchId: 'demo',
          cycle: 1,
          seq: ++seq,
          ts: '',
          commentary: null,
          commentarySource: null,
        },
        order,
      );
      expect(pair).toEqual([state.striker, state.nonStriker]);
    }
  });
});
