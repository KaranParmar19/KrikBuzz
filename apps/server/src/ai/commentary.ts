import type { BallMessage, CommentarySource } from '@krikbuzz/shared';
import { formatDismissal } from '@krikbuzz/shared';
import { verifyNumbersGrounded } from './grounding.js';
import { LlmRateLimitError, type LlmClient } from './llm.js';

export interface CommentaryLineResult {
  ballSeq: number;
  text: string;
  source: CommentarySource;
}

const DOT_TEMPLATES = [
  (b: BallMessage) => `${b.bowler} hits a hard length outside off, ${b.batter} punches straight to cover. No run.`,
  (b: BallMessage) => `Sharp seam movement from ${b.bowler}. ${b.batter} defends watchfully back down the pitch.`,
  (b: BallMessage) => `Slower cutter dug into the surface by ${b.bowler}; ${b.batter} is early on the pull and misses.`,
  (b: BallMessage) => `Full and straight at the stumps from ${b.bowler}, jammed out by ${b.batter} for a dot.`,
  (b: BallMessage) => `Beaten past the outside edge! Tight channel from ${b.bowler} keeps the pressure on.`,
];

const SINGLE_TEMPLATES = [
  (b: BallMessage) => `${b.batter} opens the face and guides ${b.bowler} down to third man for 1.`,
  (b: BallMessage) => `Tucked off the hips to deep square leg; ${b.batter} rotates strike with a brisk single.`,
  (b: BallMessage) => `Soft hands into the mid-wicket pocket, ${b.batter} calls early and steals 1.`,
  (b: BallMessage) => `Driven firmly down the ground to long-on for a single off ${b.bowler}.`,
];

const DOUBLE_TEMPLATES = [
  (b: BallMessage) => `Crisp punch into the deep cover gap by ${b.batter}, sharp running brings 2 runs.`,
  (b: BallMessage) => `Whipped past mid-wicket off ${b.bowler}; good hustle between the wickets for 2.`,
  (b: BallMessage) => `Guided fine past short third, the sweeper cuts it off to keep ${b.batter} to 2.`,
];

const FOUR_TEMPLATES = [
  (b: BallMessage) => `FOUR! ${b.batter} leans into a textbook cover drive off ${b.bowler} and pierces the infield.`,
  (b: BallMessage) => `FOUR! Short and wide from ${b.bowler}, ${b.batter} cuts fiercely backward of point to the rope.`,
  (b: BallMessage) => `FOUR! ${b.batter} picks the length early and whips ${b.bowler} cleanly through mid-wicket.`,
  (b: BallMessage) => `FOUR! Lofted over extra cover with pure timing from ${b.batter}, one bounce into the boards.`,
];

const SIX_TEMPLATES = [
  (b: BallMessage) => `SIX! ${b.batter} clears the front leg and launches ${b.bowler} deep into the stands over long-on.`,
  (b: BallMessage) => `SIX! Picked up effortlessly off the hip by ${b.batter}, sailing way back over deep square leg.`,
  (b: BallMessage) => `SIX! Clean strike straight down the ground from ${b.batter} as ${b.bowler} misses the yorker.`,
  (b: BallMessage) => `SIX! High and handsome over extra cover! ${b.batter} puts real pressure back on ${b.bowler}.`,
];

const WICKET_TEMPLATES = [
  (b: BallMessage) => {
    const d = b.wicket ? formatDismissal(b.wicket, b.bowler) : 'out';
    return `WICKET! ${b.wicket?.playerOut ?? b.batter} ${d}. Huge breakthrough as ${b.score.battingTeam} slip to ${b.score.runs}/${b.score.wickets}.`;
  },
  (b: BallMessage) => {
    const d = b.wicket ? formatDismissal(b.wicket, b.bowler) : 'out';
    return `OUT! ${b.bowler} strikes! ${b.wicket?.playerOut ?? b.batter} ${d}, leaving ${b.score.battingTeam} at ${b.score.runs}/${b.score.wickets}.`;
  },
];

export function templateCommentary(ball: BallMessage): string {
  const idx = Math.abs(ball.seq);
  if (ball.wicket) {
    return WICKET_TEMPLATES[idx % WICKET_TEMPLATES.length]!(ball);
  }
  if (ball.runs.extraType === 'wide') {
    return `Wide ball from ${ball.bowler}, ${ball.runs.total} extra${ball.runs.total === 1 ? '' : 's'} added.`;
  }
  if (ball.runs.extraType === 'noball') {
    return ball.runs.bat > 0
      ? `No-ball! ${ball.batter} scores ${ball.runs.bat}, total ${ball.runs.total} and free hit next.`
      : `No-ball from ${ball.bowler}, 1 extra and a free hit coming up.`;
  }
  if (ball.runs.extraType === 'bye') {
    return `${ball.runs.extras} bye${ball.runs.extras === 1 ? '' : 's'} sneaked past the keeper.`;
  }
  if (ball.runs.extraType === 'legbye') {
    return `Off the pads, ${ball.runs.extras} leg bye${ball.runs.extras === 1 ? '' : 's'}.`;
  }
  if (ball.runs.bat === 6) return SIX_TEMPLATES[idx % SIX_TEMPLATES.length]!(ball);
  if (ball.runs.bat === 4) return FOUR_TEMPLATES[idx % FOUR_TEMPLATES.length]!(ball);
  if (ball.runs.bat === 3) return `${bName(ball.batter)} runs 3 hard-earned runs off ${ball.bowler}.`;
  if (ball.runs.bat === 2) return DOUBLE_TEMPLATES[idx % DOUBLE_TEMPLATES.length]!(ball);
  if (ball.runs.bat === 1) return SINGLE_TEMPLATES[idx % SINGLE_TEMPLATES.length]!(ball);
  return DOT_TEMPLATES[idx % DOT_TEMPLATES.length]!(ball);
}

function bName(name: string): string {
  return name;
}

const COMMENTARY_SCHEMA = {
  type: 'OBJECT',
  properties: {
    lines: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          seq: { type: 'INTEGER' },
          text: { type: 'STRING' },
        },
        required: ['seq', 'text'],
      },
    },
  },
  required: ['lines'],
};

const MAX_BATCH_SIZE = 8;
const FLUSH_SIZE = 4;
const FLUSH_INTERVAL_MS = 4000;
const RATE_LIMIT_BACKOFF_MS = 30_000;

export class CommentaryBatcher {
  private readonly queue: BallMessage[] = [];
  private timer: NodeJS.Timeout | null = null;
  private flushing = false;
  private backoffUntil = 0;

  constructor(
    private readonly llm: LlmClient | null,
    private readonly fastModel: string,
    private readonly onResult: (matchId: string, result: CommentaryLineResult) => Promise<void>,
    private readonly onWarn?: (msg: string) => void,
    private readonly shouldUseLlm?: (matchId: string) => boolean,
  ) {}

  enqueue(ball: BallMessage): void {
    this.queue.push(ball);
    if (this.queue.length >= FLUSH_SIZE) {
      void this.flush();
      return;
    }
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.flush();
      }, FLUSH_INTERVAL_MS);
      this.timer.unref();
    }
  }

  async flush(): Promise<void> {
    if (this.flushing || this.queue.length === 0) return;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.flushing = true;

    const batch = this.queue.splice(0, MAX_BATCH_SIZE);
    try {
      const generated = await this.generateForBatch(batch);
      for (const ball of batch) {
        const line = generated.get(ball.seq);
        const payload: CommentaryLineResult = line ?? {
          ballSeq: ball.seq,
          text: templateCommentary(ball),
          source: 'template',
        };
        try {
          await this.onResult(ball.matchId, payload);
        } catch (err) {
          this.onWarn?.(
            `Commentary persist failed for ${ball.matchId}#${ball.seq}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }
    } finally {
      this.flushing = false;
      if (this.queue.length > 0) {
        this.timer = setTimeout(() => {
          this.timer = null;
          void this.flush();
        }, FLUSH_INTERVAL_MS);
        this.timer.unref();
      }
    }
  }

  private async generateForBatch(
    batch: readonly BallMessage[],
  ): Promise<Map<number, CommentaryLineResult>> {
    const out = new Map<number, CommentaryLineResult>();
    if (!this.llm || Date.now() < this.backoffUntil) {
      return out;
    }
    if (this.shouldUseLlm && !batch.some((b) => this.shouldUseLlm!(b.matchId))) {
      return out;
    }

    const ballPayloads = batch.map((b) => ({
      seq: b.seq,
      overBall: `${b.over}.${b.ball}`,
      batter: b.batter,
      bowler: b.bowler,
      batRuns: b.runs.bat,
      extras: b.runs.extras,
      extraType: b.runs.extraType,
      totalRuns: b.runs.total,
      wicket: b.wicket,
      event: b.event,
      freeHit: b.freeHit,
      scoreAfter: `${b.score.runs}/${b.score.wickets}`,
      battingTeam: b.score.battingTeam,
    }));

    const prompt = [
      'Write one crisp, lively cricket commentary line (max 120 characters, no em dashes, no emojis) for each delivery below.',
      'Use ONLY the facts provided for each delivery. Never invent pitch details, weather, crowd sizes, speeds, distances, or extra stats.',
      'Any number you mention MUST match that ball entry exactly.',
      `BALLS_JSON:${JSON.stringify(ballPayloads)}`,
    ].join('\n');

    try {
      const response = await this.llm.generateJson<{
        lines?: Array<{ seq: number; text: string }>;
      }>(prompt, COMMENTARY_SCHEMA, {
        timeoutMs: 6000,
        model: this.fastModel,
      });

      const bySeq = new Map(ballPayloads.map((p) => [p.seq, p]));
      for (const item of response?.lines ?? []) {
        const ballData = bySeq.get(item.seq);
        if (!ballData || typeof item.text !== 'string') continue;
        const clean = item.text.replace(/—/g, ',').trim();
        if (clean.length === 0 || clean.length > 140) continue;

        const check = verifyNumbersGrounded(clean, ballData, ['1', '0']);
        if (!check.ok) continue;

        out.set(item.seq, {
          ballSeq: item.seq,
          text: clean,
          source: this.llm.providerName === 'fake' ? 'template' : 'ai',
        });
      }
    } catch (err) {
      if (err instanceof LlmRateLimitError) {
        this.backoffUntil = Date.now() + RATE_LIMIT_BACKOFF_MS;
        this.onWarn?.(`Commentary LLM rate-limited; backing off for ${RATE_LIMIT_BACKOFF_MS / 1000}s`);
      } else {
        this.onWarn?.(`Commentary LLM failed; using templates: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return out;
  }

  stop(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
