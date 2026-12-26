import { describe, expect, it } from 'vitest';
import { computeWinProbability, deriveTeamCode } from './winProbability';

const detail = {
  teamA: 'India',
  teamB: 'Australia',
  teamACode: 'IND',
  teamBCode: 'AUS',
  formatOvers: 10,
};

describe('computeWinProbability', () => {
  it('starts balanced at 50/50 before the first delivery', () => {
    const res = computeWinProbability(detail, {
      runs: 0,
      wickets: 0,
      legalBalls: 0,
      overs: '0.0',
      runRate: 0,
      battingTeam: 'India',
    });
    expect(res).toEqual({
      teamAName: 'India',
      teamACode: 'IND',
      teamAPct: 50,
      teamBName: 'Australia',
      teamBCode: 'AUS',
      teamBPct: 50,
    });
  });

  it('favors chasing team strongly when target is reached and bowling team when all out', () => {
    const won = computeWinProbability(detail, {
      runs: 112,
      wickets: 4,
      legalBalls: 56,
      overs: '9.2',
      runRate: 12,
      battingTeam: 'Australia',
      target: 112,
    });
    expect(won?.teamBPct).toBe(100);
    expect(won?.teamAPct).toBe(0);

    const defended = computeWinProbability(detail, {
      runs: 98,
      wickets: 10,
      legalBalls: 54,
      overs: '9.0',
      runRate: 10.89,
      battingTeam: 'Australia',
      target: 112,
    });
    expect(defended?.teamAPct).toBe(100);
    expect(defended?.teamBPct).toBe(0);
  });

  it('derives short team codes when explicit codes are omitted', () => {
    expect(deriveTeamCode('Mumbai Indians')).toBe('MI');
    expect(deriveTeamCode('Chennai Super Kings')).toBe('CSK');
    expect(deriveTeamCode('Australia')).toBe('AUS');
  });
});
