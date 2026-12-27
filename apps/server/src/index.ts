import 'dotenv/config';
import { eq, and } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { loadConfig } from './config.js';
import { createDb, runMigrations } from './db/index.js';
import { balls } from './db/schema.js';
import { DEMO_MATCH_ID, seedInitialData } from './db/seed.js';
import { AuthService } from './auth/service.js';
import { MatchService } from './matches/service.js';
import { PredictionService } from './predictions/service.js';
import { ChatService } from './chat/service.js';
import { ChatModerator } from './chat/moderation.js';
import {
  MemorySlidingWindowLimiter,
  RedisSlidingWindowLimiter,
  type SlidingWindowLimiter,
} from './chat/rateLimit.js';
import { GeminiClient } from './ai/gemini.js';
import { FakeLlmClient } from './ai/fake.js';
import type { LlmClient } from './ai/llm.js';
import { CommentaryBatcher } from './ai/commentary.js';
import { MatchAskService } from './ai/ask.js';
import { InningsSummaryService } from './ai/summaries.js';
import { PushService } from './push/service.js';
import { InMemoryBus, RedisBus, buildRedisOptions, type MatchBus } from './realtime/bus.js';
import { LeaderElector } from './realtime/leader.js';
import { WsHub } from './realtime/hub.js';
import { SimulatorRunner } from './sim/runner.js';
import { buildApp } from './app.js';

async function main() {
  const config = loadConfig();
  const dbHandle = createDb(config.DATABASE_URL);
  await runMigrations(dbHandle.pool);
  await seedInitialData(dbHandle.db, config);

  let bus: MatchBus;
  let stateRedis: Redis | null = null;
  let limiter: SlidingWindowLimiter;

  if (config.REDIS_URL) {
    bus = new RedisBus(config.REDIS_URL, config.INSTANCE_ID, (err) => {
      console.warn(`[redis-bus] ${err.message}`);
    });
    stateRedis = new Redis(config.REDIS_URL, buildRedisOptions(config.REDIS_URL));
    stateRedis.on('error', (err) => console.warn(`[redis] ${err.message}`));
    limiter = new RedisSlidingWindowLimiter(stateRedis);
  } else {
    bus = new InMemoryBus(config.INSTANCE_ID);
    limiter = new MemorySlidingWindowLimiter();
  }

  let llm: LlmClient | null = null;
  if (config.LLM_PROVIDER === 'fake') {
    llm = new FakeLlmClient();
  } else if (config.GEMINI_API_KEY) {
    llm = new GeminiClient(config.GEMINI_API_KEY, config.GEMINI_MODEL);
  } else {
    console.warn('[ai] GEMINI_API_KEY not set; falling back to template commentary and deterministic Ask.');
  }

  const auth = new AuthService(config.JWT_SECRET);
  const matchService = new MatchService(dbHandle.db);
  const predictionService = new PredictionService(dbHandle.db);
  const moderator = new ChatModerator(llm, config.GEMINI_MODEL_FAST, (msg) =>
    console.warn(`[moderation] ${msg}`),
  );
  const chatService = new ChatService(dbHandle.db, limiter, moderator);
  const askService = new MatchAskService(llm, config.GEMINI_MODEL, (msg) =>
    console.warn(`[ask] ${msg}`),
  );
  // Keep background simulated demo summaries on fast templates so Gemini quota stays reserved for user Ask & chat.
  const summaryService = new InningsSummaryService(null, config.GEMINI_MODEL, (msg) =>
    console.warn(`[summary] ${msg}`),
  );
  const pushService = new PushService(
    dbHandle.db,
    {
      publicKey: config.VAPID_PUBLIC_KEY,
      privateKey: config.VAPID_PRIVATE_KEY,
      subject: config.VAPID_SUBJECT,
    },
    (msg) => console.warn(`[push] ${msg}`),
  );

  let leaderRef: LeaderElector | null = null;

  const allowedOrigins = config.WEB_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0 && o !== '*');

  const hub = new WsHub({
    instanceId: config.INSTANCE_ID,
    bus,
    redis: stateRedis,
    getMatchInfo: (id) => matchService.getMatchInfoForWs(id),
    fetchBallsSince: (id, since, limit) => matchService.getBallsSince(id, since, limit),
    isLeader: () => leaderRef?.isLeader ?? false,
    allowedOrigins,
    onError: (err) => console.error('[ws-hub]', err),
  });

  // Keep 2.5s background demo ticks on cricket templates so Gemini free-tier quota is never exhausted by idle simulation.
  const commentaryBatcher = new CommentaryBatcher(
    null,
    config.GEMINI_MODEL_FAST,
    async (matchId, result) => {
      await dbHandle.db
        .update(balls)
        .set({
          commentary: result.text,
          commentarySource: result.source,
        })
        .where(and(eq(balls.matchId, matchId), eq(balls.seq, result.ballSeq)));

      await hub.publish(matchId, {
        type: 'commentary',
        matchId,
        ballSeq: result.ballSeq,
        text: result.text,
        source: result.source,
      });
    },
    (msg) => console.warn(`[commentary] ${msg}`),
  );

  const simulator = new SimulatorRunner({
    db: dbHandle.db,
    matchId: DEMO_MATCH_ID,
    baseSeed: config.SIM_SEED,
    intervalMs: config.SIM_INTERVAL_MS,
    hub,
    predictions: predictionService,
    commentary: commentaryBatcher,
    summaries: summaryService,
    push: pushService,
    onLog: (msg) => console.log(`[sim] ${msg}`),
    onError: (err) => console.error('[sim]', err),
  });

  leaderRef = new LeaderElector(config.INSTANCE_ID, stateRedis, {
    onAcquire: () => {
      console.log(`[leader] ${config.INSTANCE_ID} acquired simulator lease`);
      if (config.SIM_ENABLED) simulator.start();
    },
    onLose: () => {
      console.log(`[leader] ${config.INSTANCE_ID} lost simulator lease`);
      simulator.stop();
      commentaryBatcher.stop();
    },
    onError: (err) => console.warn(`[leader] ${err.message}`),
  });

  const app = await buildApp({
    config,
    db: dbHandle.db,
    auth,
    matches: matchService,
    predictions: predictionService,
    chat: chatService,
    ask: askService,
    hub,
    simulator,
    push: pushService,
    limiter,
    llm,
    isLeader: () => leaderRef?.isLeader ?? false,
    busMode: bus.mode,
    currentLeader: () => leaderRef!.currentLeader(),
    redisReady: () => !stateRedis || stateRedis.status === 'ready',
    checkDb: async () => {
      try {
        await dbHandle.pool.query('SELECT 1');
        return true;
      } catch {
        return false;
      }
    },
  });

  hub.attachUpgradeHandler(app.server);
  await hub.start();
  await leaderRef.start();

  await app.listen({ port: config.PORT, host: config.HOST });
  console.log(
    `[server] Krikbuzz Live (${config.INSTANCE_ID}) listening on http://${config.HOST}:${config.PORT} [bus=${bus.mode}, llm=${llm?.providerName ?? 'none'}]`,
  );

  const shutdown = async (signal: string) => {
    console.log(`[server] ${signal} received, shutting down gracefully...`);
    commentaryBatcher.stop();
    simulator.stop();
    await leaderRef?.stop();
    await hub.close();
    await app.close();
    await bus.close();
    if (stateRedis) await stateRedis.quit().catch(() => {});
    await dbHandle.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[server] Fatal startup error:', err);
  process.exit(1);
});
