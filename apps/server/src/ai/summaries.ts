import type { CommentarySource, InningsScorecard } from '@krikbuzz/shared';
import { verifyNumbersGrounded } from './grounding.js';
import type { LlmClient } from './llm.js';

export interface GeneratedSummary {
  headline: string;
  highlights: [string, string, string];
  source: CommentarySource;
}

const SUMMARY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    headline: { type: 'STRING' },
    highlights: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: ['headline', 'highlights'],
};

export function deterministicInningsSummary(card: InningsScorecard): GeneratedSummary {
  const topBatter = [...card.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const bestBowler = [...card.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const biggestOver = [...card.runsByOver].sort((a, b) => b.runs - a.runs)[0];

  const h1 = topBatter
    ? `${topBatter.name} top scored with ${topBatter.runs} off ${topBatter.balls} balls (${topBatter.fours} fours, ${topBatter.sixes} sixes).`
    : `${card.battingTeam} finished at ${card.score.runs}/${card.score.wickets} in ${card.score.overs} overs.`;
  const h2 = bestBowler
    ? `${bestBowler.name} led ${card.bowlingTeam} bowling with ${bestBowler.wickets}/${bestBowler.runs} in ${bestBowler.overs} overs.`
    : `${card.bowlingTeam} conceded ${card.extras.total} extras.`;
  const h3 = biggestOver
    ? `Most expensive over was over ${biggestOver.over + 1}, going for ${biggestOver.runs} runs.`
    : `Run rate finished at ${card.score.runRate} runs per over.`;

  return {
    headline: `${card.battingTeam} posted ${card.score.runs}/${card.score.wickets} in ${card.score.overs} overs`,
    highlights: [h1, h2, h3],
    source: 'template',
  };
}

export class InningsSummaryService {
  constructor(
    private readonly llm: LlmClient | null,
    private readonly model: string,
    private readonly onWarn?: (msg: string) => void,
  ) {}

  async generate(card: InningsScorecard): Promise<GeneratedSummary> {
    const fallback = deterministicInningsSummary(card);
    if (!this.llm) return fallback;

    const topBatter = [...card.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] ?? null;
    const bestBowler = [...card.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ?? null;
    const biggestOver = [...card.runsByOver].sort((a, b) => b.runs - a.runs)[0] ?? null;

    const summaryFacts = {
      innings: card.innings,
      battingTeam: card.battingTeam,
      bowlingTeam: card.bowlingTeam,
      score: card.score,
      extras: card.extras,
      topScorer: topBatter,
      bestBowler,
      biggestOver: biggestOver
        ? { overNumber: biggestOver.over + 1, runs: biggestOver.runs, wickets: biggestOver.wickets }
        : null,
    };

    const prompt = [
      'Write an innings summary headline (max 80 chars) and exactly 3 concise bullet highlights (each max 130 chars, no em dashes, no emojis).',
      'Use ONLY the numbers and names present in INNINGS_FACTS.',
      `INNINGS_FACTS:${JSON.stringify(summaryFacts)}`,
    ].join('\n');

    try {
      const res = await this.llm.generateJson<{ headline: string; highlights: string[] }>(
        prompt,
        SUMMARY_SCHEMA,
        { timeoutMs: 8000, model: this.model },
      );

      if (
        !res ||
        typeof res.headline !== 'string' ||
        !Array.isArray(res.highlights) ||
        res.highlights.length !== 3
      ) {
        return fallback;
      }

      const headline = res.headline.replace(/—/g, ',').trim();
      const highlights = res.highlights.map((h) => String(h).replace(/—/g, ',').trim()) as [
        string,
        string,
        string,
      ];

      const check = verifyNumbersGrounded([headline, ...highlights].join(' '), summaryFacts);
      if (!check.ok) {
        this.onWarn?.(`Rejected ungrounded summary numbers: ${check.ungrounded.join(', ')}`);
        return fallback;
      }

      return { headline, highlights, source: this.llm.providerName === 'fake' ? 'template' : 'ai' };
    } catch (err) {
      this.onWarn?.(`Summary LLM failed; using fallback: ${err instanceof Error ? err.message : String(err)}`);
      return fallback;
    }
  }
}
