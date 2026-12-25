import type {
  BallDeliveryInput,
  BallMessage,
  BallWicket,
  BatterStats,
  BowlerStats,
  FallOfWicket,
  InningsScorecard,
  ScoreSnapshot,
} from './types.js';

export function formatOvers(legalBalls: number): string {
  const safe = Math.max(0, Math.floor(legalBalls));
  const completedOvers = Math.floor(safe / 6);
  const ballsInOver = safe % 6;
  return `${completedOvers}.${ballsInOver}`;
}

export function computeRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Math.round((runs / (legalBalls / 6)) * 100) / 100;
}

export function computeRequiredRunRate(
  target: number | undefined,
  runs: number,
  legalBalls: number,
  formatOversCount: number,
): number | undefined {
  if (target === undefined) return undefined;
  const remainingRuns = Math.max(0, target - runs);
  const remainingBalls = formatOversCount * 6 - legalBalls;
  if (remainingRuns === 0) return 0;
  if (remainingBalls <= 0) return undefined;
  return Math.round((remainingRuns / (remainingBalls / 6)) * 100) / 100;
}

export function emptyScore(battingTeam: string, target?: number): ScoreSnapshot {
  const score: ScoreSnapshot = {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    battingTeam,
  };
  if (target !== undefined) {
    score.target = target;
  }
  return score;
}

export function applyBallToScore(
  prev: ScoreSnapshot | null,
  delivery: Pick<BallDeliveryInput, 'legal' | 'runs' | 'wicket' | 'battingTeam' | 'target'>,
  formatOversCount: number,
): ScoreSnapshot {
  const baseRuns = prev ? prev.runs : 0;
  const baseWickets = prev ? prev.wickets : 0;
  const baseLegalBalls = prev ? prev.legalBalls : 0;
  const target = delivery.target ?? prev?.target;

  const runs = baseRuns + delivery.runs.total;
  const wickets = baseWickets + (delivery.wicket ? 1 : 0);
  const legalBalls = baseLegalBalls + (delivery.legal ? 1 : 0);
  const runRate = computeRunRate(runs, legalBalls);
  const requiredRunRate = computeRequiredRunRate(target, runs, legalBalls, formatOversCount);

  const snap: ScoreSnapshot = {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate,
    battingTeam: delivery.battingTeam,
  };
  if (target !== undefined) snap.target = target;
  if (requiredRunRate !== undefined) snap.requiredRunRate = requiredRunRate;
  return snap;
}

export function formatDismissal(wicket: BallWicket, bowler: string): string {
  switch (wicket.kind) {
    case 'bowled':
      return `b ${bowler}`;
    case 'lbw':
      return `lbw b ${bowler}`;
    case 'caught':
      return wicket.fielder ? `c ${wicket.fielder} b ${bowler}` : `c & b ${bowler}`;
    case 'stumped':
      return wicket.fielder ? `st ${wicket.fielder} b ${bowler}` : `st b ${bowler}`;
    case 'run_out':
      return wicket.fielder ? `run out (${wicket.fielder})` : 'run out';
  }
}

export function pipForBall(
  ball: Pick<BallMessage, 'runs' | 'wicket' | 'legal'>,
): string {
  if (ball.wicket) return 'W';
  if (ball.runs.extraType === 'wide') {
    return ball.runs.total > 1 ? `wd+${ball.runs.total - 1}` : 'wd';
  }
  if (ball.runs.extraType === 'noball') {
    return ball.runs.bat > 0 ? `nb+${ball.runs.bat}` : 'nb';
  }
  if (ball.runs.extraType === 'bye') return `${ball.runs.extras}b`;
  if (ball.runs.extraType === 'legbye') return `${ball.runs.extras}lb`;
  if (ball.runs.total === 0) return '·';
  return String(ball.runs.total);
}

export function computeScorecard(
  balls: readonly BallMessage[],
  innings: 1 | 2,
  battingTeam: string,
  bowlingTeam: string,
  formatOversCount: number,
  target?: number,
): InningsScorecard {
  const inningsBalls = balls.filter((b) => b.innings === innings);
  let score = emptyScore(battingTeam, target);

  const batterMap = new Map<string, BatterStats>();
  const batterOrder: string[] = [];
  const ensureBatter = (name: string): BatterStats => {
    let b = batterMap.get(name);
    if (!b) {
      b = {
        name,
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        strikeRate: 0,
        out: false,
        dismissal: null,
      };
      batterMap.set(name, b);
      batterOrder.push(name);
    }
    return b;
  };

  const bowlerMap = new Map<string, BowlerStats>();
  const bowlerOrder: string[] = [];
  const ensureBowler = (name: string): BowlerStats => {
    let b = bowlerMap.get(name);
    if (!b) {
      b = {
        name,
        legalBalls: 0,
        overs: '0.0',
        runs: 0,
        wickets: 0,
        economy: 0,
        wides: 0,
        noBalls: 0,
      };
      bowlerMap.set(name, b);
      bowlerOrder.push(name);
    }
    return b;
  };

  const extras = { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };
  const fallOfWickets: FallOfWicket[] = [];
  const overMap = new Map<number, { over: number; runs: number; wickets: number; pips: string[] }>();

  for (const ball of inningsBalls) {
    score = applyBallToScore(
      score,
      {
        legal: ball.legal,
        runs: ball.runs,
        wicket: ball.wicket,
        battingTeam,
        target,
      },
      formatOversCount,
    );

    const batter = ensureBatter(ball.batter);
    ensureBatter(ball.nonStriker);
    const bowler = ensureBowler(ball.bowler);

    // Balls faced: count every delivery except wides.
    if (ball.runs.extraType !== 'wide') {
      batter.balls += 1;
    }
    batter.runs += ball.runs.bat;
    if (ball.runs.bat === 4 && ball.runs.extraType !== 'wide') batter.fours += 1;
    if (ball.runs.bat === 6 && ball.runs.extraType !== 'wide') batter.sixes += 1;

    // Extras tally.
    if (ball.runs.extras > 0) {
      extras.total += ball.runs.extras;
      if (ball.runs.extraType === 'wide') {
        extras.wides += ball.runs.extras;
        bowler.wides += 1;
      } else if (ball.runs.extraType === 'noball') {
        extras.noBalls += ball.runs.extras;
        bowler.noBalls += 1;
      } else if (ball.runs.extraType === 'bye') {
        extras.byes += ball.runs.extras;
      } else if (ball.runs.extraType === 'legbye') {
        extras.legByes += ball.runs.extras;
      }
    }

    // Bowler runs exclude byes and leg-byes.
    const isByeType = ball.runs.extraType === 'bye' || ball.runs.extraType === 'legbye';
    if (!isByeType) {
      bowler.runs += ball.runs.total;
    }
    if (ball.legal) {
      bowler.legalBalls += 1;
    }

    if (ball.wicket) {
      const dismissal = formatDismissal(ball.wicket, ball.bowler);
      const outBatter = ensureBatter(ball.wicket.playerOut);
      outBatter.out = true;
      outBatter.dismissal = dismissal;
      // Run-outs are not credited to the bowler.
      if (ball.wicket.kind !== 'run_out') {
        bowler.wickets += 1;
      }
      fallOfWickets.push({
        wicketNumber: score.wickets,
        runs: score.runs,
        overs: score.overs,
        playerOut: ball.wicket.playerOut,
        dismissal,
      });
    }

    let overEntry = overMap.get(ball.over);
    if (!overEntry) {
      overEntry = { over: ball.over, runs: 0, wickets: 0, pips: [] };
      overMap.set(ball.over, overEntry);
    }
    overEntry.runs += ball.runs.total;
    if (ball.wicket) overEntry.wickets += 1;
    overEntry.pips.push(pipForBall(ball));
  }

  const batters = batterOrder.map((name) => {
    const b = batterMap.get(name)!;
    b.strikeRate = b.balls > 0 ? Math.round((b.runs / b.balls) * 10000) / 100 : 0;
    return b;
  });

  const bowlers = bowlerOrder.map((name) => {
    const b = bowlerMap.get(name)!;
    b.overs = formatOvers(b.legalBalls);
    b.economy = computeRunRate(b.runs, b.legalBalls);
    return b;
  });

  const runsByOver = Array.from(overMap.values()).sort((a, b) => a.over - b.over);

  return {
    innings,
    battingTeam,
    bowlingTeam,
    score,
    batters,
    bowlers,
    extras,
    fallOfWickets,
    runsByOver,
  };
}

export function computeScoreFromBalls(
  balls: readonly BallMessage[],
  innings: 1 | 2,
  battingTeam: string,
  formatOversCount: number,
  target?: number,
): ScoreSnapshot {
  let score = emptyScore(battingTeam, target);
  for (const ball of balls) {
    if (ball.innings !== innings) continue;
    score = applyBallToScore(
      score,
      {
        legal: ball.legal,
        runs: ball.runs,
        wicket: ball.wicket,
        battingTeam,
        target,
      },
      formatOversCount,
    );
  }
  return score;
}
