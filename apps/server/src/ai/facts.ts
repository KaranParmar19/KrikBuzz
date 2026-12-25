import {
  computeScorecard,
  type BallMessage,
  type BatterStats,
  type BowlerStats,
  type InningsScorecard,
  type LeaderboardEntry,
} from '@krikbuzz/shared';

export interface MatchFactSheet {
  matchId: string;
  title: string;
  cycle: number;
  formatOvers: number;
  asOfSeq: number;
  asOfOvers: string;
  currentInnings: 1 | 2;
  teamA: string;
  teamB: string;
  innings: InningsScorecard[];
  topScorer: (BatterStats & { team: string; innings: 1 | 2 }) | null;
  bestBowler: (BowlerStats & { team: string; innings: 1 | 2 }) | null;
  mostSixes: { name: string; team: string; sixes: number } | null;
  lastWicket: {
    innings: 1 | 2;
    playerOut: string;
    dismissal: string;
    scoreAtWicket: string;
    over: string;
  } | null;
  predictionLeaderboardTop5: LeaderboardEntry[];
}

export function buildMatchFacts(
  match: { id: string; title: string; teamA: string; teamB: string; formatOvers: number; liveCycle: number },
  cycleBalls: readonly BallMessage[],
  leaderboardTop5: readonly LeaderboardEntry[],
): MatchFactSheet {
  const inn1Balls = cycleBalls.filter((b) => b.innings === 1);
  const inn2Balls = cycleBalls.filter((b) => b.innings === 2);

  const inningsCards: InningsScorecard[] = [];
  if (inn1Balls.length > 0) {
    inningsCards.push(
      computeScorecard(cycleBalls, 1, match.teamA, match.teamB, match.formatOvers),
    );
  }
  const target =
    inn1Balls.length > 0
      ? inn1Balls.reduce((sum, b) => sum + b.runs.total, 0) + 1
      : undefined;
  if (inn2Balls.length > 0) {
    inningsCards.push(
      computeScorecard(cycleBalls, 2, match.teamB, match.teamA, match.formatOvers, target),
    );
  }

  let topScorer: MatchFactSheet['topScorer'] = null;
  let bestBowler: MatchFactSheet['bestBowler'] = null;
  let mostSixes: MatchFactSheet['mostSixes'] = null;
  let lastWicket: MatchFactSheet['lastWicket'] = null;

  for (const card of inningsCards) {
    for (const b of card.batters) {
      if (
        !topScorer ||
        b.runs > topScorer.runs ||
        (b.runs === topScorer.runs && b.balls < topScorer.balls)
      ) {
        topScorer = { ...b, team: card.battingTeam, innings: card.innings };
      }
      if (b.sixes > 0 && (!mostSixes || b.sixes > mostSixes.sixes)) {
        mostSixes = { name: b.name, team: card.battingTeam, sixes: b.sixes };
      }
    }

    for (const bowl of card.bowlers) {
      if (
        !bestBowler ||
        bowl.wickets > bestBowler.wickets ||
        (bowl.wickets === bestBowler.wickets && bowl.runs < bestBowler.runs)
      ) {
        bestBowler = { ...bowl, team: card.bowlingTeam, innings: card.innings };
      }
    }

    const fow = card.fallOfWickets[card.fallOfWickets.length - 1];
    if (fow) {
      lastWicket = {
        innings: card.innings,
        playerOut: fow.playerOut,
        dismissal: fow.dismissal,
        scoreAtWicket: `${fow.runs}/${fow.wicketNumber}`,
        over: fow.overs,
      };
    }
  }

  const lastBall = cycleBalls[cycleBalls.length - 1];
  const currentInnings: 1 | 2 = lastBall?.innings === 2 ? 2 : 1;

  return {
    matchId: match.id,
    title: match.title,
    cycle: match.liveCycle,
    formatOvers: match.formatOvers,
    asOfSeq: lastBall?.seq ?? 0,
    asOfOvers: lastBall?.score.overs ?? '0.0',
    currentInnings,
    teamA: match.teamA,
    teamB: match.teamB,
    innings: inningsCards,
    topScorer,
    bestBowler,
    mostSixes,
    lastWicket,
    predictionLeaderboardTop5: [...leaderboardTop5],
  };
}
