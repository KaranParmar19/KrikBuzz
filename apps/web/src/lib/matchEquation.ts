import type { ScoreSnapshot } from '@krikbuzz/shared';

export function matchEquation(score: ScoreSnapshot | null, left: number | null, opponent?: string) {
  if (left === null) return 'Loading match…';
  const balls = left + ' ball' + (left === 1 ? '' : 's');
  const finished = left === 0 || score?.wickets === 10;
  if (score?.target === undefined)
    return finished ? 'Innings complete' : 'First innings · ' + balls + ' left';
  const need = score.target - score.runs;
  if (need <= 0) return score.battingTeam + ' win';
  if (!finished) return score.battingTeam.replace(/ XI$/, '') + ' need ' + need + ' from ' + balls;
  if (need === 1) return 'Match tied';
  return (opponent ?? 'Bowling side') + ' win by ' + (need - 1) + ' run' + (need === 2 ? '' : 's');
}
