import type { GenerateJsonOptions, LlmClient } from './llm.js';

/**
 * Deterministic fake LLM used in tests and when GEMINI_API_KEY is not configured.
 */
export class FakeLlmClient implements LlmClient {
  readonly providerName = 'fake';

  async generateJson<T>(
    prompt: string,
    _responseSchema: Record<string, unknown>,
    _options: GenerateJsonOptions,
  ): Promise<T | null> {
    // Moderation classifier
    if (prompt.includes('<msg>')) {
      const match = /<msg>([\s\S]*?)<\/msg>/.exec(prompt);
      const text = (match?.[1] ?? '').toLowerCase();
      const abusive = /trash\s+human|you\s+suck\s+die|hate\s+you\s+all/.test(text);
      return { allowed: !abusive, category: abusive ? 'abuse' : 'safe' } as T;
    }

    // Commentary batcher
    if (prompt.includes('BALLS_JSON:')) {
      const jsonPart = prompt.split('BALLS_JSON:')[1]?.trim().split('\n')[0];
      if (!jsonPart) return { lines: [] } as T;
      try {
        const items = JSON.parse(jsonPart) as Array<{
          seq: number;
          bowler: string;
          batter: string;
          event: string;
          totalRuns: number;
        }>;
        const lines = items.map((b) => {
          let text = `${b.bowler} to ${b.batter}, dot ball.`;
          if (b.event === 'six') text = `${b.batter} launches ${b.bowler} for six.`;
          else if (b.event === 'four') text = `${b.batter} drives ${b.bowler} for four.`;
          else if (b.event === 'wicket') text = `Wicket! ${b.bowler} strikes against ${b.batter}.`;
          else if (b.totalRuns > 0) text = `${b.batter} takes ${b.totalRuns} off ${b.bowler}.`;
          return { seq: b.seq, text };
        });
        return { lines } as T;
      } catch {
        return { lines: [] } as T;
      }
    }

    // Innings summary
    if (prompt.includes('INNINGS_FACTS:')) {
      const raw = prompt.split('INNINGS_FACTS:')[1]?.trim().split('\n')[0];
      if (raw) {
        try {
          const facts = JSON.parse(raw) as {
            battingTeam: string;
            score: { runs: number; wickets: number; overs: string };
            topScorer?: { name: string; runs: number; balls: number } | null;
            bestBowler?: { name: string; wickets: number; runs: number } | null;
          };
          const h1 = `${facts.battingTeam} posted ${facts.score.runs}/${facts.score.wickets} in ${facts.score.overs} overs.`;
          const h2 = facts.topScorer
            ? `${facts.topScorer.name} led with ${facts.topScorer.runs} off ${facts.topScorer.balls} balls.`
            : 'Balanced batting across the innings.';
          const h3 = facts.bestBowler
            ? `${facts.bestBowler.name} returned ${facts.bestBowler.wickets}/${facts.bestBowler.runs}.`
            : 'Tight bowling effort throughout.';
          return {
            headline: `${facts.battingTeam} finish on ${facts.score.runs}/${facts.score.wickets}`,
            highlights: [h1, h2, h3],
          } as T;
        } catch {
          return null;
        }
      }
    }

    // Ask the match fallback
    if (prompt.includes('FACTS_JSON:')) {
      return {
        answerable: false,
        answer: "I can't answer that from this match's data.",
      } as T;
    }

    return null;
  }
}
