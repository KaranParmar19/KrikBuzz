import type { MatchFactSheet } from './facts.js';

export interface IntentAnswer {
  answer: string;
  grounded: boolean;
}

const OUT_OF_SCOPE_PATTERNS: RegExp[] = [
  /\b(who will win|predict who|who is going to win|winner prediction|odds|betting)\b/i,
  /\b(weather|temperature|rain tomorrow|forecast|stadium capacity|ticket price)\b/i,
  /\b(career|biography|bio|born|age|wife|salary|net worth|ipl|world cup|virat|rohit|dhoni|kohli|sachin)\b/i,
  /\b(prime minister|president|capital of|recipe|code|write a poem|tell me a joke)\b/i,
];

export function matchDeterministicIntent(
  question: string,
  facts: MatchFactSheet,
): IntentAnswer | null {
  const q = question.trim().toLowerCase();

  // Immediately refuse clearly unanswerable / out-of-scope questions.
  for (const re of OUT_OF_SCOPE_PATTERNS) {
    if (re.test(q)) {
      return {
        answer: "I can't answer that from this match's data.",
        grounded: false,
      };
    }
  }

  const activeCard = facts.innings[facts.innings.length - 1];
  if (!activeCard) {
    return {
      answer: 'No deliveries have been bowled in this innings yet.',
      grounded: true,
    };
  }

  if (/\b(top scorer|highest scorer|most runs|leading scorer|who scored the most)\b/.test(q)) {
    if (!facts.topScorer) {
      return { answer: 'No batter has scored yet in this match.', grounded: true };
    }
    const ts = facts.topScorer;
    return {
      answer: `${ts.name} (${ts.team}) is the top scorer with ${ts.runs} runs off ${ts.balls} balls (${ts.fours} fours, ${ts.sixes} sixes).`,
      grounded: true,
    };
  }

  if (/\b(top wicket|best bowler|most wickets|leading wicket|highest wicket)\b/.test(q)) {
    if (!facts.bestBowler || facts.bestBowler.wickets === 0) {
      return { answer: 'No wickets have fallen yet in this match.', grounded: true };
    }
    const bb = facts.bestBowler;
    return {
      answer: `${bb.name} (${bb.team}) leads the bowling with ${bb.wickets} wicket${bb.wickets === 1 ? '' : 's'} for ${bb.runs} runs in ${bb.overs} overs.`,
      grounded: true,
    };
  }

  if (/\b(most sixes|who hit.*six|biggest hitter|maximum sixes)\b/.test(q)) {
    if (!facts.mostSixes) {
      return { answer: 'No sixes have been hit yet in this match.', grounded: true };
    }
    return {
      answer: `${facts.mostSixes.name} (${facts.mostSixes.team}) has hit the most sixes with ${facts.mostSixes.sixes}.`,
      grounded: true,
    };
  }

  if (/\b(required run rate|required rate|rrr)\b/.test(q)) {
    if (activeCard.score.target === undefined) {
      return {
        answer: `This is the first innings, so there is no required run rate yet. ${activeCard.battingTeam}'s current run rate is ${activeCard.score.runRate}.`,
        grounded: true,
      };
    }
    const remaining = Math.max(0, activeCard.score.target - activeCard.score.runs);
    const rrr = activeCard.score.requiredRunRate;
    return {
      answer: `${activeCard.battingTeam} need ${remaining} more runs for a target of ${activeCard.score.target}. Required run rate: ${rrr ?? 0}.`,
      grounded: true,
    };
  }

  if (/\b(current run rate|run rate|crr)\b/.test(q)) {
    return {
      answer: `${activeCard.battingTeam}'s current run rate is ${activeCard.score.runRate} at ${activeCard.score.runs}/${activeCard.score.wickets} in ${activeCard.score.overs} overs.`,
      grounded: true,
    };
  }

  if (/\b(last wicket|who got out last|recent wicket)\b/.test(q)) {
    if (!facts.lastWicket) {
      return { answer: 'No wickets have fallen yet in this match.', grounded: true };
    }
    const lw = facts.lastWicket;
    return {
      answer: `The last wicket was ${lw.playerOut} (${lw.dismissal}) at ${lw.scoreAtWicket} in over ${lw.over}.`,
      grounded: true,
    };
  }

  if (/\b(what is the score|current score|score right now|score now|^score\??$)\b/.test(q)) {
    const base = `${activeCard.battingTeam} are ${activeCard.score.runs}/${activeCard.score.wickets} in ${activeCard.score.overs} overs (CRR ${activeCard.score.runRate}).`;
    if (activeCard.score.target !== undefined) {
      const need = Math.max(0, activeCard.score.target - activeCard.score.runs);
      return {
        answer: `${base} Target ${activeCard.score.target}, needing ${need} more runs.`,
        grounded: true,
      };
    }
    return { answer: base, grounded: true };
  }

  if (/\b(how many wickets|total wickets)\b/.test(q)) {
    return {
      answer: `${activeCard.battingTeam} have lost ${activeCard.score.wickets} wicket${activeCard.score.wickets === 1 ? '' : 's'} in ${activeCard.score.overs} overs.`,
      grounded: true,
    };
  }

  if (/\b(total sixes|how many sixes)\b/.test(q)) {
    const total = facts.innings.reduce(
      (sum, card) => sum + card.batters.reduce((s, b) => s + b.sixes, 0),
      0,
    );
    return {
      answer: `There have been ${total} six${total === 1 ? '' : 'es'} hit in this match so far.`,
      grounded: true,
    };
  }

  if (/\b(total fours|how many fours)\b/.test(q)) {
    const total = facts.innings.reduce(
      (sum, card) => sum + card.batters.reduce((s, b) => s + b.fours, 0),
      0,
    );
    return {
      answer: `There have been ${total} four${total === 1 ? '' : 's'} hit in this match so far.`,
      grounded: true,
    };
  }

  return null;
}
