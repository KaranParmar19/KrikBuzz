import { desc, eq } from 'drizzle-orm';
import type { ChatMessageDTO } from '@krikbuzz/shared';
import type { Database } from '../db/index.js';
import { chatMessages, matches, users } from '../db/schema.js';
import { AppError } from '../errors.js';
import type { SlidingWindowLimiter } from './rateLimit.js';
import type { ChatModerator } from './moderation.js';

const CHAT_MAX_MESSAGES = 5;
const CHAT_WINDOW_MS = 10_000;

export class ChatService {
  constructor(
    private readonly db: Database,
    private readonly limiter: SlidingWindowLimiter,
    private readonly moderator: ChatModerator,
  ) {}

  async getRecentMessages(matchId: string, limit = 50): Promise<ChatMessageDTO[]> {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const matchRows = await this.db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    if (matchRows.length === 0) {
      throw new AppError(404, 'not_found', 'Match not found');
    }

    const rows = await this.db
      .select({
        id: chatMessages.id,
        matchId: chatMessages.matchId,
        text: chatMessages.text,
        createdAt: chatMessages.createdAt,
        userId: users.id,
        userName: users.name,
      })
      .from(chatMessages)
      .innerJoin(users, eq(chatMessages.userId, users.id))
      .where(eq(chatMessages.matchId, matchId))
      .orderBy(desc(chatMessages.id))
      .limit(safeLimit);

    return rows.reverse().map((r) => ({
      id: r.id,
      matchId: r.matchId,
      user: { id: r.userId, name: r.userName },
      text: r.text,
      ts: r.createdAt.toISOString(),
    }));
  }

  async postMessage(
    matchId: string,
    user: { id: string; name: string },
    text: string,
  ): Promise<ChatMessageDTO> {
    const matchRows = await this.db
      .select({ id: matches.id })
      .from(matches)
      .where(eq(matches.id, matchId))
      .limit(1);
    if (matchRows.length === 0) {
      throw new AppError(404, 'not_found', 'Match not found');
    }

    // Sliding window rate limit: 5 messages per 10 seconds per user+match.
    const rl = await this.limiter.check(
      `chat:${matchId}:${user.id}`,
      CHAT_MAX_MESSAGES,
      CHAT_WINDOW_MS,
    );
    if (!rl.allowed) {
      throw new AppError(
        429,
        'rate_limited',
        `Slow down. You can send another message in ${rl.retryAfterSec} s`,
        { retryAfter: rl.retryAfterSec },
      );
    }

    const mod = await this.moderator.moderate(text);
    if (!mod.allowed) {
      throw new AppError(
        422,
        'message_blocked',
        mod.reason ?? 'Message blocked by moderation',
        { reason: mod.reason ?? 'Abusive language is not allowed' },
      );
    }

    const [inserted] = await this.db
      .insert(chatMessages)
      .values({
        matchId,
        userId: user.id,
        text,
      })
      .returning();

    return {
      id: inserted!.id,
      matchId: inserted!.matchId,
      user: { id: user.id, name: user.name },
      text: inserted!.text,
      ts: inserted!.createdAt.toISOString(),
    };
  }
}
