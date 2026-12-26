import type { MatchDetail, ScoreSnapshot } from '@krikbuzz/shared';

export interface WinProbabilityResult {
  teamAName: string;
  teamACode: string;
  teamAPct: number;
  teamBName: string;
  teamBCode: string;
  teamBPct: number;
}

export function deriveTeamCode(name: string, explicit?: string): string {
  if (explicit && explicit.trim()) return explicit.trim().toUpperCase();
  const words = name
    .replace(/ XI$/i, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return words
      .map((w) => w[0])
      .join('')
      .slice(0, 3)
      .toUpperCase();
  }
  return (words[0] ?? 'TM').slice(0, 3).toUpperCase();
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function logistic(x: number): number {
  return 1 / (1 + Math.exp(-x));
}

/**
 * Computes a deterministic analytical win probability from current match state
 * (runs, wickets in hand, overs remaining, CRR vs par/RRR, and target).
 */
export function computeWinProbability(
  detail: Pick<MatchDetail, 'teamA' | 'teamB' | 'teamACode' | 'teamBCode' | 'formatOvers'> | undefined,
  score: ScoreSnapshot | null,
): WinProbabilityResult | null {
  if (!detail || !score) return null;

  const teamACode = deriveTeamCode(detail.teamA, detail.teamACode);
  const teamBCode = deriveTeamCode(detail.teamB, detail.teamBCode);
  const totalBalls = Math.max(6, detail.formatOvers * 6);
  const ballsBowled = clamp(score.legalBalls, 0, totalBalls);
  const ballsLeft = Math.max(0, totalBalls - ballsBowled);
  const wicketsInHand = clamp(10 - score.wickets, 0, 10);
  const battingIsA = score.battingTeam === detail.teamA;

  let battingWinPct = 50;

  if (score.target !== undefined) {
    const runsNeeded = score.target - score.runs;
    if (runsNeeded <= 0) {
      battingWinPct = 100;
    } else if (ballsLeft === 0 || wicketsInHand === 0) {
      battingWinPct = runsNeeded === 1 ? 50 : 0;
    } else {
      const rrr = runsNeeded / (ballsLeft / 6);
      // Higher wicket count lets a chasing team absorb higher RRR.
      const comfortableRrr = 7.2 + wicketsInHand * 0.45;
      const pressure = (comfortableRrr - rrr) * 0.48;
      const depthBonus = (wicketsInHand - 5) * 0.14;
      const raw = logistic(pressure + depthBonus) * 100;
      battingWinPct = Math.round(clamp(raw, 2, 98));
    }
  } else {
    if (ballsBowled === 0) {
      battingWinPct = 50;
    } else {
      const parRate = detail.formatOvers <= 10 ? 9.4 : 8.5;
      const progress = ballsBowled / totalBalls;
      const rateDiff = score.runRate - parRate;
      const expectedWicketsLost = progress * 5.2;
      const wicketDelta = expectedWicketsLost - score.wickets;
      const signal = (rateDiff * 0.28 + wicketDelta * 0.22) * (0.35 + 0.65 * progress);
      battingWinPct = Math.round(clamp(logistic(signal) * 100, 14, 86));
    }
  }

  const teamAPct = battingIsA ? battingWinPct : 100 - battingWinPct;
  const teamBPct = 100 - teamAPct;

  return {
    teamAName: detail.teamA,
    teamACode,
    teamAPct,
    teamBName: detail.teamB,
    teamBCode,
    teamBPct,
  };
}
