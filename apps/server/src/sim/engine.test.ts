import { describe, expect, it } from 'vitest';
import { createInitialSimState, nextBall } from './engine.js';
import { createRng } from './rng.js';

describe('simulator engine', () => {
  it('completes a full 10-over match and cycles cleanly', () => {
    const rng = createRng(42);
    let state = createInitialSimState(1, 10, rng);
    let inningsEndedCount = 0;
    let matchEnded = false;
    let safety = 0;

    while (!matchEnded && safety < 400) {
      const res = nextBall(state, rng);
      expect(res.scoreAfter.runs).toBeGreaterThanOrEqual(0);
      expect(res.scoreAfter.wickets).toBeLessThanOrEqual(10);
      expect(res.delivery.over).toBeGreaterThanOrEqual(0);
      expect(res.delivery.over).toBeLessThan(10);
      if (res.inningsEnded) inningsEndedCount += 1;
      if (res.matchEnded) matchEnded = true;
      state = res.newState;
      safety += 1;
    }

    expect(matchEnded).toBe(true);
    expect(inningsEndedCount).toBe(2);

    // Next ball rolls into cycle 2 automatically.
    const nextCycle = nextBall(state, rng);
    expect(nextCycle.newState.cycle).toBe(2);
    expect(nextCycle.delivery.innings).toBe(1);
    expect(nextCycle.delivery.over).toBe(0);
  });

  it('handles wides, no-balls, and free hits properly', () => {
    const rng = createRng(7);
    let state = createInitialSimState(1, 5, rng);

    const wd = nextBall(state, rng, 'wd');
    expect(wd.delivery.legal).toBe(false);
    expect(wd.delivery.runs.extraType).toBe('wide');
    expect(wd.scoreAfter.legalBalls).toBe(0);
    expect(wd.scoreAfter.runs).toBe(1);
    state = wd.newState;

    const nb = nextBall(state, rng, 'nb');
    expect(nb.delivery.legal).toBe(false);
    expect(nb.delivery.runs.extraType).toBe('noball');
    expect(nb.newState.freeHitNext).toBe(true);
    expect(nb.scoreAfter.legalBalls).toBe(0);
    state = nb.newState;

    const fhWicket = nextBall(state, rng, 'W');
    expect(fhWicket.delivery.freeHit).toBe(true);
    expect(fhWicket.delivery.wicket?.kind).toBe('run_out'); // only run-out allowed on free hit
    expect(fhWicket.newState.freeHitNext).toBe(false);
    expect(fhWicket.scoreAfter.legalBalls).toBe(1);
  });

  it('rotates bowlers without consecutive overs and respects over limits', () => {
    const rng = createRng(99);
    let state = createInitialSimState(1, 10, rng);
    const bowlerPerOver: string[] = [];
    let currentOver = -1;

    for (let i = 0; i < 60; i++) {
      const res = nextBall(state, rng, '1');
      if (res.delivery.innings === 1 && res.delivery.over !== currentOver) {
        currentOver = res.delivery.over;
        bowlerPerOver.push(res.delivery.bowler);
      }
      state = res.newState;
      if (res.inningsEnded) break;
    }

    for (let i = 1; i < bowlerPerOver.length; i++) {
      expect(bowlerPerOver[i]).not.toBe(bowlerPerOver[i - 1]);
    }
    const counts = new Map<string, number>();
    for (const b of bowlerPerOver) counts.set(b, (counts.get(b) ?? 0) + 1);
    for (const c of counts.values()) {
      expect(c).toBeLessThanOrEqual(2); // ceil(10 / 5) = 2
    }
  });

  it('completes an over after exactly 6 legal balls and records total runs incl extras', () => {
    const rng = createRng(123);
    let state = createInitialSimState(1, 5, rng);

    let res = nextBall(state, rng, 'wd'); // 1 (not legal)
    expect(res.overCompleted).toBe(false);
    state = res.newState;

    for (let i = 0; i < 5; i++) {
      res = nextBall(state, rng, '1'); // +5 legal
      expect(res.overCompleted).toBe(false);
      state = res.newState;
    }
    res = nextBall(state, rng, '4'); // 6th legal
    expect(res.overCompleted).toBe(true);
    expect(res.completedOver).toEqual({ cycle: 1, innings: 1, over: 0, runs: 10 });
    expect(res.newState.over).toBe(1);
    expect(res.newState.overStarted).toBe(false);
  });
});
