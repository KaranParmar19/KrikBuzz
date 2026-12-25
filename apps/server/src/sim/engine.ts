import {
  applyBallToScore,
  emptyScore,
  type BallDeliveryInput,
  type BallEvent,
  type BallMessage,
  type BallWicket,
  type ExtraType,
  type ScoreSnapshot,
  type SimulateForceOutcome,
  type WicketKind,
} from '@krikbuzz/shared';
import { HEATWAVE_XI, MONSOON_XI, type TeamDefinition } from './teams.js';
import { pickOne, type Rng } from './rng.js';

export interface SimState {
  cycle: number;
  formatOvers: number;
  teamA: TeamDefinition;
  teamB: TeamDefinition;
  innings: 1 | 2;
  /** 0-based index of the active over. */
  over: number;
  /** Legal balls already bowled in the active over (0..5). */
  legalInOver: number;
  overStarted: boolean;
  score: ScoreSnapshot;
  target: number | null;
  striker: string;
  nonStriker: string;
  nextBatterIdx: number;
  bowler: string;
  prevBowler: string | null;
  bowlerLegalBalls: Record<string, number>;
  freeHitNext: boolean;
  inningsComplete: boolean;
  matchComplete: boolean;
  overRuns: number;
}

export interface NextBallResult {
  delivery: BallDeliveryInput;
  scoreAfter: ScoreSnapshot;
  newState: SimState;
  overCompleted: boolean;
  completedOver: {
    cycle: number;
    innings: 1 | 2;
    over: number;
    runs: number;
  } | null;
  inningsEnded: boolean;
  endedInnings: 1 | 2 | null;
  matchEnded: boolean;
}

function getTeams(state: Pick<SimState, 'innings' | 'teamA' | 'teamB'>): {
  batting: TeamDefinition;
  bowling: TeamDefinition;
} {
  if (state.innings === 1) {
    return { batting: state.teamA, bowling: state.teamB };
  }
  return { batting: state.teamB, bowling: state.teamA };
}

function maxOversPerBowler(formatOvers: number): number {
  return Math.max(1, Math.ceil(formatOvers / 5));
}

function chooseBowler(
  bowlingTeam: TeamDefinition,
  bowlerLegalBalls: Record<string, number>,
  prevBowler: string | null,
  formatOvers: number,
  rng: Rng,
): string {
  const maxBalls = maxOversPerBowler(formatOvers) * 6;
  const preferred = bowlingTeam.players.filter(
    (p) => p.role === 'bowler' || p.role === 'allrounder',
  );
  const eligiblePreferred = preferred.filter(
    (p) => p.name !== prevBowler && (bowlerLegalBalls[p.name] ?? 0) < maxBalls,
  );
  if (eligiblePreferred.length > 0) {
    return pickOne(eligiblePreferred, rng).name;
  }
  const eligibleAny = bowlingTeam.players.filter(
    (p) => p.name !== prevBowler && (bowlerLegalBalls[p.name] ?? 0) < maxBalls,
  );
  if (eligibleAny.length > 0) {
    return pickOne(eligibleAny, rng).name;
  }
  const fallback = bowlingTeam.players.filter((p) => p.name !== prevBowler);
  return (fallback[0] ?? bowlingTeam.players[0]!).name;
}

export function createInitialSimState(
  cycle: number,
  formatOvers: number,
  rng: Rng,
  teamA: TeamDefinition = MONSOON_XI,
  teamB: TeamDefinition = HEATWAVE_XI,
): SimState {
  const bowler = chooseBowler(teamB, {}, null, formatOvers, rng);
  return {
    cycle,
    formatOvers,
    teamA,
    teamB,
    innings: 1,
    over: 0,
    legalInOver: 0,
    overStarted: false,
    score: emptyScore(teamA.name),
    target: null,
    striker: teamA.players[0]!.name,
    nonStriker: teamA.players[1]!.name,
    nextBatterIdx: 2,
    bowler,
    prevBowler: null,
    bowlerLegalBalls: {},
    freeHitNext: false,
    inningsComplete: false,
    matchComplete: false,
    overRuns: 0,
  };
}

export function startSecondInningsState(prev: SimState, target: number, rng: Rng): SimState {
  const bowler = chooseBowler(prev.teamA, {}, null, prev.formatOvers, rng);
  return {
    cycle: prev.cycle,
    formatOvers: prev.formatOvers,
    teamA: prev.teamA,
    teamB: prev.teamB,
    innings: 2,
    over: 0,
    legalInOver: 0,
    overStarted: false,
    score: emptyScore(prev.teamB.name, target),
    target,
    striker: prev.teamB.players[0]!.name,
    nonStriker: prev.teamB.players[1]!.name,
    nextBatterIdx: 2,
    bowler,
    prevBowler: null,
    bowlerLegalBalls: {},
    freeHitNext: false,
    inningsComplete: false,
    matchComplete: false,
    overRuns: 0,
  };
}

function advanceIfNeeded(state: SimState, rng: Rng): SimState {
  if (state.matchComplete) {
    return createInitialSimState(state.cycle + 1, state.formatOvers, rng, state.teamA, state.teamB);
  }
  if (state.inningsComplete && state.innings === 1) {
    return startSecondInningsState(state, state.score.runs + 1, rng);
  }
  return state;
}

function buildWicket(
  battingTeam: TeamDefinition,
  bowlingTeam: TeamDefinition,
  striker: string,
  nonStriker: string,
  freeHit: boolean,
  rng: Rng,
): BallWicket {
  const fielder = pickOne(bowlingTeam.players, rng).name;
  const keeper = bowlingTeam.players.find((p) => p.role === 'keeper')?.name ?? fielder;

  if (freeHit) {
    const outBatter = rng() < 0.7 ? striker : nonStriker;
    return { kind: 'run_out', playerOut: outBatter, fielder };
  }

  const roll = rng();
  let kind: WicketKind;
  if (roll < 0.24) kind = 'bowled';
  else if (roll < 0.68) kind = 'caught';
  else if (roll < 0.82) kind = 'lbw';
  else if (roll < 0.92) kind = 'run_out';
  else kind = 'stumped';

  if (kind === 'run_out') {
    const outBatter = rng() < 0.6 ? striker : nonStriker;
    return { kind, playerOut: outBatter, fielder };
  }
  if (kind === 'stumped') {
    return { kind, playerOut: striker, fielder: keeper };
  }
  if (kind === 'caught') {
    return { kind, playerOut: striker, fielder };
  }
  return { kind, playerOut: striker, fielder: null };
}

interface RawOutcome {
  bat: number;
  extras: number;
  extraType: ExtraType | null;
  legal: boolean;
  wicket: BallWicket | null;
  event: BallEvent;
  /** Runs for strike rotation (excludes the 1-run penalty for wide/noball). */
  runningRuns: number;
}

function forcedOutcome(
  force: SimulateForceOutcome,
  state: SimState,
  rng: Rng,
): RawOutcome {
  const { batting, bowling } = getTeams(state);
  switch (force) {
    case '0':
      return { bat: 0, extras: 0, extraType: null, legal: true, wicket: null, event: 'dot', runningRuns: 0 };
    case '1':
      return { bat: 1, extras: 0, extraType: null, legal: true, wicket: null, event: 'run', runningRuns: 1 };
    case '2':
      return { bat: 2, extras: 0, extraType: null, legal: true, wicket: null, event: 'run', runningRuns: 2 };
    case '3':
      return { bat: 3, extras: 0, extraType: null, legal: true, wicket: null, event: 'run', runningRuns: 3 };
    case '4':
      return { bat: 4, extras: 0, extraType: null, legal: true, wicket: null, event: 'four', runningRuns: 4 };
    case '6':
      return { bat: 6, extras: 0, extraType: null, legal: true, wicket: null, event: 'six', runningRuns: 6 };
    case 'W': {
      const wicket = buildWicket(batting, bowling, state.striker, state.nonStriker, state.freeHitNext, rng);
      return { bat: 0, extras: 0, extraType: null, legal: true, wicket, event: 'wicket', runningRuns: 0 };
    }
    case 'wd':
      return { bat: 0, extras: 1, extraType: 'wide', legal: false, wicket: null, event: 'extra', runningRuns: 0 };
    case 'nb':
      return { bat: 0, extras: 1, extraType: 'noball', legal: false, wicket: null, event: 'extra', runningRuns: 0 };
  }
}

function sampleOutcome(state: SimState, rng: Rng): RawOutcome {
  const { batting, bowling } = getTeams(state);
  const progress = state.over / Math.max(1, state.formatOvers);
  const isPowerplay = progress < 0.3;
  const isDeath = progress >= 0.7;

  const wicketsInHand = 10 - state.score.wickets;
  let aggression = 1.0;
  if (isPowerplay) aggression += 0.1;
  if (isDeath) aggression += 0.35;
  if (wicketsInHand <= 3) aggression -= 0.25;

  if (state.innings === 2 && state.target !== null) {
    const ballsLeft = Math.max(1, state.formatOvers * 6 - state.score.legalBalls);
    const needed = Math.max(0, state.target - state.score.runs);
    const rrr = needed / (ballsLeft / 6);
    if (rrr > 12) aggression += 0.35;
    else if (rrr > 9) aggression += 0.18;
    else if (rrr < 5) aggression -= 0.15;
  }

  const batterProfile = batting.players.find((p) => p.name === state.striker);
  const bowlerProfile = bowling.players.find((p) => p.name === state.bowler);
  const skillFactor = (batterProfile?.batting ?? 1) / (bowlerProfile?.bowling ?? 1);

  const wWide = 0.032;
  const wNoBall = 0.012;
  const wBye = 0.012;
  const wLegBye = 0.016;
  const wWicket = Math.min(0.11, Math.max(0.025, (state.freeHitNext ? 0.01 : 0.052) * (0.9 + (aggression - 1) * 0.5) / Math.max(0.7, skillFactor)));
  const wSix = Math.min(0.15, Math.max(0.02, 0.055 * aggression * skillFactor));
  const wFour = Math.min(0.22, Math.max(0.05, 0.11 * aggression * skillFactor));
  const wTriple = 0.008;
  const wDouble = 0.065;
  const wSingle = 0.31;
  const wDot = Math.max(0.14, 1 - (wWide + wNoBall + wBye + wLegBye + wWicket + wSix + wFour + wTriple + wDouble + wSingle));

  const weights: Array<[string, number]> = [
    ['wide', wWide],
    ['noball', wNoBall],
    ['bye', wBye],
    ['legbye', wLegBye],
    ['wicket', wWicket],
    ['6', wSix],
    ['4', wFour],
    ['3', wTriple],
    ['2', wDouble],
    ['1', wSingle],
    ['0', wDot],
  ];

  const total = weights.reduce((sum, [, w]) => sum + w, 0);
  let r = rng() * total;
  let chosen = '0';
  for (const [label, w] of weights) {
    r -= w;
    if (r <= 0) {
      chosen = label;
      break;
    }
  }

  switch (chosen) {
    case 'wide': {
      const extraRun = rng() < 0.12 ? 1 : rng() < 0.04 ? 4 : 0;
      return {
        bat: 0,
        extras: 1 + extraRun,
        extraType: 'wide',
        legal: false,
        wicket: null,
        event: 'extra',
        runningRuns: extraRun,
      };
    }
    case 'noball': {
      const nbBatRoll = rng();
      const bat = nbBatRoll < 0.45 ? 0 : nbBatRoll < 0.72 ? 1 : nbBatRoll < 0.85 ? 2 : nbBatRoll < 0.94 ? 4 : 6;
      const event: BallEvent = bat === 6 ? 'six' : bat === 4 ? 'four' : 'extra';
      return {
        bat,
        extras: 1,
        extraType: 'noball',
        legal: false,
        wicket: null,
        event,
        runningRuns: bat,
      };
    }
    case 'bye': {
      const bRuns = rng() < 0.7 ? 1 : rng() < 0.92 ? 2 : 4;
      return {
        bat: 0,
        extras: bRuns,
        extraType: 'bye',
        legal: true,
        wicket: null,
        event: 'extra',
        runningRuns: bRuns,
      };
    }
    case 'legbye': {
      const lbRuns = rng() < 0.72 ? 1 : rng() < 0.94 ? 2 : 4;
      return {
        bat: 0,
        extras: lbRuns,
        extraType: 'legbye',
        legal: true,
        wicket: null,
        event: 'extra',
        runningRuns: lbRuns,
      };
    }
    case 'wicket': {
      const wicket = buildWicket(batting, bowling, state.striker, state.nonStriker, state.freeHitNext, rng);
      return { bat: 0, extras: 0, extraType: null, legal: true, wicket, event: 'wicket', runningRuns: 0 };
    }
    case '6':
      return { bat: 6, extras: 0, extraType: null, legal: true, wicket: null, event: 'six', runningRuns: 6 };
    case '4':
      return { bat: 4, extras: 0, extraType: null, legal: true, wicket: null, event: 'four', runningRuns: 4 };
    case '3':
      return { bat: 3, extras: 0, extraType: null, legal: true, wicket: null, event: 'run', runningRuns: 3 };
    case '2':
      return { bat: 2, extras: 0, extraType: null, legal: true, wicket: null, event: 'run', runningRuns: 2 };
    case '1':
      return { bat: 1, extras: 0, extraType: null, legal: true, wicket: null, event: 'run', runningRuns: 1 };
    default:
      return { bat: 0, extras: 0, extraType: null, legal: true, wicket: null, event: 'dot', runningRuns: 0 };
  }
}

export function nextBall(
  rawState: SimState,
  rng: Rng,
  force?: SimulateForceOutcome,
): NextBallResult {
  const state = advanceIfNeeded(rawState, rng);
  const { batting, bowling } = getTeams(state);

  const outcome = force ? forcedOutcome(force, state, rng) : sampleOutcome(state, rng);
  const ballNumber = outcome.legal ? state.legalInOver + 1 : state.legalInOver + 1;
  const totalRuns = outcome.bat + outcome.extras;

  const delivery: BallDeliveryInput = {
    innings: state.innings,
    over: state.over,
    ball: ballNumber,
    legal: outcome.legal,
    batter: state.striker,
    nonStriker: state.nonStriker,
    bowler: state.bowler,
    runs: {
      bat: outcome.bat,
      extras: outcome.extras,
      extraType: outcome.extraType,
      total: totalRuns,
    },
    wicket: outcome.wicket,
    event: outcome.event,
    freeHit: state.freeHitNext,
    battingTeam: batting.name,
    ...(state.target !== null ? { target: state.target } : {}),
  };

  const scoreAfter = applyBallToScore(
    state.score,
    {
      legal: delivery.legal,
      runs: delivery.runs,
      wicket: delivery.wicket,
      battingTeam: batting.name,
      target: state.target ?? undefined,
    },
    state.formatOvers,
  );

  // Rotate strike and bring in next batter if wicket fell.
  let striker = state.striker;
  let nonStriker = state.nonStriker;
  let nextBatterIdx = state.nextBatterIdx;

  if (outcome.wicket) {
    const incoming = batting.players[nextBatterIdx]?.name ?? batting.players[batting.players.length - 1]!.name;
    if (outcome.wicket.playerOut === striker) {
      striker = incoming;
    } else {
      nonStriker = incoming;
    }
    nextBatterIdx += 1;
  }

  if (outcome.runningRuns % 2 === 1) {
    const tmp = striker;
    striker = nonStriker;
    nonStriker = tmp;
  }

  // Free hit carries forward on a no-ball, stays active across wides on a free hit, clears on legal ball.
  let freeHitNext = state.freeHitNext;
  if (outcome.extraType === 'noball') {
    freeHitNext = true;
  } else if (outcome.legal) {
    freeHitNext = false;
  }

  const bowlerLegalBalls = { ...state.bowlerLegalBalls };
  if (outcome.legal) {
    bowlerLegalBalls[state.bowler] = (bowlerLegalBalls[state.bowler] ?? 0) + 1;
  }

  const legalInOver = outcome.legal ? state.legalInOver + 1 : state.legalInOver;
  const overRuns = state.overRuns + totalRuns;

  const targetReached = state.innings === 2 && state.target !== null && scoreAfter.runs >= state.target;
  const allOut = scoreAfter.wickets >= 10;
  const oversDone = scoreAfter.legalBalls >= state.formatOvers * 6;
  const inningsEnded = targetReached || allOut || oversDone;
  const overCompleted = legalInOver === 6 || inningsEnded;

  const completedOver = overCompleted
    ? {
        cycle: state.cycle,
        innings: state.innings,
        over: state.over,
        runs: overRuns,
      }
    : null;

  let over = state.over;
  let nextLegalInOver = legalInOver;
  let overStarted = true;
  let bowler = state.bowler;
  let prevBowler = state.prevBowler;
  let nextOverRuns = overRuns;
  let inningsComplete = false;
  let matchComplete = false;

  if (inningsEnded) {
    inningsComplete = true;
    matchComplete = state.innings === 2;
    overStarted = false;
    nextLegalInOver = 0;
    nextOverRuns = 0;
  } else if (overCompleted) {
    over = state.over + 1;
    nextLegalInOver = 0;
    overStarted = false;
    nextOverRuns = 0;
    // End of over strike swap.
    const tmp = striker;
    striker = nonStriker;
    nonStriker = tmp;
    prevBowler = state.bowler;
    bowler = chooseBowler(bowling, bowlerLegalBalls, prevBowler, state.formatOvers, rng);
  }

  const newState: SimState = {
    cycle: state.cycle,
    formatOvers: state.formatOvers,
    teamA: state.teamA,
    teamB: state.teamB,
    innings: state.innings,
    over,
    legalInOver: nextLegalInOver,
    overStarted,
    score: scoreAfter,
    target: state.target,
    striker,
    nonStriker,
    nextBatterIdx,
    bowler,
    prevBowler,
    bowlerLegalBalls,
    freeHitNext,
    inningsComplete,
    matchComplete,
    overRuns: nextOverRuns,
  };

  return {
    delivery,
    scoreAfter,
    newState,
    overCompleted,
    completedOver,
    inningsEnded,
    endedInnings: inningsEnded ? state.innings : null,
    matchEnded: matchComplete,
  };
}

/**
 * Rebuild simulator state from persisted balls for the current cycle.
 * Used on server boot or leader failover so the simulator resumes seamlessly.
 */
export function rebuildStateFromBalls(
  cycle: number,
  formatOvers: number,
  cycleBalls: readonly BallMessage[],
  rng: Rng,
  teamA: TeamDefinition = MONSOON_XI,
  teamB: TeamDefinition = HEATWAVE_XI,
): SimState {
  if (cycleBalls.length === 0) {
    return createInitialSimState(cycle, formatOvers, rng, teamA, teamB);
  }

  const lastInnings: 1 | 2 = cycleBalls.some((b) => b.innings === 2) ? 2 : 1;
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn1Runs = inn1Balls.reduce((sum, b) => sum + b.runs.total, 0);
  const target = lastInnings === 2 ? inn1Runs + 1 : null;

  const batting = lastInnings === 1 ? teamA : teamB;
  const bowling = lastInnings === 1 ? teamB : teamA;
  const activeBalls = lastInnings === 1 ? inn1Balls : cycleBalls.filter((b) => b.innings === 2);

  let score = emptyScore(batting.name, target ?? undefined);
  let striker = batting.players[0]!.name;
  let nonStriker = batting.players[1]!.name;
  const seenBatters = new Set<string>([striker, nonStriker]);
  let bowler = activeBalls[0]?.bowler ?? chooseBowler(bowling, {}, null, formatOvers, rng);
  let prevBowler: string | null = null;
  const bowlerLegalBalls: Record<string, number> = {};
  let freeHitNext = false;
  let over = 0;
  let legalInOver = 0;
  let overStarted = false;
  let overRuns = 0;
  let inningsComplete = false;
  let matchComplete = false;

  for (const b of activeBalls) {
    if (b.over !== over) {
      over = b.over;
      legalInOver = 0;
      overRuns = 0;
    }
    overStarted = true;
    bowler = b.bowler;
    striker = b.batter;
    nonStriker = b.nonStriker;
    seenBatters.add(b.batter);
    seenBatters.add(b.nonStriker);

    score = applyBallToScore(
      score,
      {
        legal: b.legal,
        runs: b.runs,
        wicket: b.wicket,
        battingTeam: batting.name,
        target: target ?? undefined,
      },
      formatOvers,
    );

    overRuns += b.runs.total;
    if (b.legal) {
      legalInOver += 1;
      bowlerLegalBalls[b.bowler] = (bowlerLegalBalls[b.bowler] ?? 0) + 1;
    }

    if (b.wicket) {
      const nextIdx = Math.min(seenBatters.size, batting.players.length - 1);
      const incoming = batting.players[nextIdx]!.name;
      seenBatters.add(incoming);
      if (b.wicket.playerOut === striker) striker = incoming;
      else nonStriker = incoming;
    }

    const runningRuns =
      b.runs.extraType === 'wide' ? Math.max(0, b.runs.extras - 1) : b.runs.extraType === 'noball' ? b.runs.bat : b.runs.total;
    if (runningRuns % 2 === 1) {
      const tmp = striker;
      striker = nonStriker;
      nonStriker = tmp;
    }

    if (b.runs.extraType === 'noball') freeHitNext = true;
    else if (b.legal) freeHitNext = false;

    const targetReached = lastInnings === 2 && target !== null && score.runs >= target;
    const allOut = score.wickets >= 10;
    const oversDone = score.legalBalls >= formatOvers * 6;
    if (targetReached || allOut || oversDone) {
      inningsComplete = true;
      matchComplete = lastInnings === 2;
      overStarted = false;
      legalInOver = 0;
      overRuns = 0;
    } else if (legalInOver === 6) {
      over += 1;
      legalInOver = 0;
      overStarted = false;
      overRuns = 0;
      const tmp = striker;
      striker = nonStriker;
      nonStriker = tmp;
      prevBowler = b.bowler;
      bowler = chooseBowler(bowling, bowlerLegalBalls, prevBowler, formatOvers, rng);
    }
  }

  return {
    cycle,
    formatOvers,
    teamA,
    teamB,
    innings: lastInnings,
    over,
    legalInOver,
    overStarted,
    score,
    target,
    striker,
    nonStriker,
    nextBatterIdx: seenBatters.size,
    bowler,
    prevBowler,
    bowlerLegalBalls,
    freeHitNext,
    inningsComplete,
    matchComplete,
    overRuns,
  };
}
