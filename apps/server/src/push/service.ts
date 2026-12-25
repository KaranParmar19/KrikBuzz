import webpush from 'web-push';
import { eq } from 'drizzle-orm';
import { formatDismissal, type BallMessage } from '@krikbuzz/shared';
import type { Database } from '../db/index.js';
import { pushSubscriptions } from '../db/schema.js';

export interface PushConfig {
  publicKey?: string;
  privateKey?: string;
  subject: string;
}

export class PushService {
  readonly enabled: boolean;
  readonly publicKey: string | null;

  constructor(
    private readonly db: Database,
    config: PushConfig,
    private readonly onWarn?: (msg: string) => void,
  ) {
    if (config.publicKey && config.privateKey) {
      webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
      this.enabled = true;
      this.publicKey = config.publicKey;
    } else {
      this.enabled = false;
      this.publicKey = null;
    }
  }

  async subscribe(
    matchId: string,
    userId: string | null,
    sub: { endpoint: string; keys: { p256dh: string; auth: string } },
  ): Promise<void> {
    await this.db
      .insert(pushSubscriptions)
      .values({
        matchId,
        userId,
        endpoint: sub.endpoint,
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
      })
      .onConflictDoUpdate({
        target: pushSubscriptions.endpoint,
        set: {
          matchId,
          userId,
          p256dh: sub.keys.p256dh,
          auth: sub.keys.auth,
        },
      });
  }

  async unsubscribe(endpoint: string): Promise<void> {
    await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  }

  async notifyWicket(ball: BallMessage): Promise<void> {
    if (!this.enabled || !ball.wicket) return;

    const subs = await this.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.matchId, ball.matchId));

    if (subs.length === 0) return;

    const dismissal = formatDismissal(ball.wicket, ball.bowler);
    const payload = JSON.stringify({
      title: `WICKET: ${ball.wicket.playerOut}`,
      body: `${ball.wicket.playerOut} ${dismissal}, ${ball.score.battingTeam} ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs})`,
      url: `/m/${ball.matchId}`,
      tag: `wicket-${ball.matchId}-${ball.seq}`,
    });

    await Promise.allSettled(
      subs.map(async (sub) => {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            payload,
            { TTL: 60 },
          );
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          if (status === 404 || status === 410) {
            await this.db
              .delete(pushSubscriptions)
              .where(eq(pushSubscriptions.id, sub.id));
          } else {
            this.onWarn?.(`Web push send failed: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }),
    );
  }
}
