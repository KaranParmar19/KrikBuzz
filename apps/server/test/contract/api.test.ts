import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { loadConfig } from '../../src/config.js';
import { createDb, runMigrations, type DbHandle } from '../../src/db/index.js';
import { DEMO_MATCH_ID, seedInitialData } from '../../src/db/seed.js';
import { AuthService } from '../../src/auth/service.js';
import { MatchService } from '../../src/matches/service.js';
import { PredictionService } from '../../src/predictions/service.js';
import { ChatService } from '../../src/chat/service.js';
import { MemorySlidingWindowLimiter } from '../../src/chat/rateLimit.js';
import { ChatModerator } from '../../src/chat/moderation.js';
import { FakeLlmClient } from '../../src/ai/fake.js';
import { CommentaryBatcher } from '../../src/ai/commentary.js';
import { MatchAskService } from '../../src/ai/ask.js';
import { InningsSummaryService } from '../../src/ai/summaries.js';
import { PushService } from '../../src/push/service.js';
import { InMemoryBus } from '../../src/realtime/bus.js';
import { WsHub } from '../../src/realtime/hub.js';
import { SimulatorRunner } from '../../src/sim/runner.js';
import { buildApp } from '../../src/app.js';
import type { FastifyInstance } from 'fastify';
import { balls } from '../../src/db/schema.js';
import { and, eq } from 'drizzle-orm';

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://krikbuzz:krikbuzz@localhost:5433/krikbuzz_test';
const ADMIN_EMAIL = 'admin@krikbuzz.test';
const ADMIN_PASSWORD = 'AdminPassword123!';

describe('Krikbuzz Live contract suite', () => {
  let dbHandle: DbHandle;
  let app: FastifyInstance;
  let hub: WsHub;
  let bus: InMemoryBus;
  let baseUrl = '';
  let wsBase = '';
  let fanToken = '';
  let fan2Token = '';
  let adminToken = '';
  let leader = true;
  let redisReady = true;

  beforeAll(async () => {
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: TEST_DB_URL,
      JWT_SECRET: 'test-jwt-secret-key-at-least-32-chars',
      ADMIN_EMAIL,
      ADMIN_PASSWORD,
      SIM_ENABLED: 'false',
      LLM_PROVIDER: 'fake',
      DEMO_OVERS: '10',
      SIM_SEED: '101',
      SIM_INTERVAL_MS: '2500',
    });

    dbHandle = createDb(TEST_DB_URL);
    await runMigrations(dbHandle.pool);

    // Clean tables for deterministic test run.
    await dbHandle.pool.query(
      'TRUNCATE TABLE push_subscriptions, innings_summaries, chat_messages, predictions, balls, matches, users RESTART IDENTITY CASCADE',
    );
    await seedInitialData(dbHandle.db, config);

    bus = new InMemoryBus(config.INSTANCE_ID);
    const limiter = new MemorySlidingWindowLimiter();
    const llm = new FakeLlmClient();
    const auth = new AuthService(config.JWT_SECRET);
    const matchService = new MatchService(dbHandle.db);
    const predictionService = new PredictionService(dbHandle.db);
    const moderator = new ChatModerator(llm, 'fake-fast');
    const chatService = new ChatService(dbHandle.db, limiter, moderator);
    const askService = new MatchAskService(llm, 'fake');
    const summaryService = new InningsSummaryService(llm, 'fake');
    const pushService = new PushService(dbHandle.db, { subject: 'mailto:test@krikbuzz.local' });

    hub = new WsHub({
      instanceId: config.INSTANCE_ID,
      bus,
      redis: null,
      getMatchInfo: (id) => matchService.getMatchInfoForWs(id),
      fetchBallsSince: (id, since, limit) => matchService.getBallsSince(id, since, limit),
      isLeader: () => true,
    });

    const commentary = new CommentaryBatcher(llm, 'fake-fast', async (matchId, res) => {
      await dbHandle.db
        .update(balls)
        .set({ commentary: res.text, commentarySource: res.source })
        .where(and(eq(balls.matchId, matchId), eq(balls.seq, res.ballSeq)));
      await hub.publish(matchId, {
        type: 'commentary',
        matchId,
        ballSeq: res.ballSeq,
        text: res.text,
        source: res.source,
      });
    });

    const simulator = new SimulatorRunner({
      db: dbHandle.db,
      matchId: DEMO_MATCH_ID,
      baseSeed: config.SIM_SEED,
      intervalMs: config.SIM_INTERVAL_MS,
      hub,
      predictions: predictionService,
      commentary,
      summaries: summaryService,
      push: pushService,
    });

    app = await buildApp({
      config: { ...config, FLY_MACHINE_ID: 'aa1100' },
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
      isLeader: () => leader,
      currentLeader: async () => 'bb2200',
      redisReady: () => redisReady,
      busMode: 'memory',
      checkDb: async () => true,
      logger: false,
    });

    hub.attachUpgradeHandler(app.server);
    await hub.start();
    const addr = await app.listen({ port: 0, host: '127.0.0.1' });
    baseUrl = addr;
    wsBase = addr.replace(/^http/, 'ws');
  }, 90_000); // Includes first-boot schema creation on a cold PostgreSQL instance.

  afterAll(async () => {
    await hub?.close();
    await app?.close();
    await bus?.close();
    await dbHandle?.close();
  });

  async function api(path: string, init?: RequestInit) {
    const res = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const body = (await res.json().catch(() => ({}))) as Record<string, any>;
    return { status: res.status, headers: res.headers, body };
  }

  it('GET /api/health returns exact { status: "ok" }', async () => {
    const res = await api('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  it('marks a disconnected replica unready while keeping liveness independent', async () => {
    expect((await api('/api/ready')).status).toBe(200);
    redisReady = false;
    try {
      expect((await api('/api/ready')).status).toBe(503);
      expect((await api('/api/health')).status).toBe(200);
    } finally {
      redisReady = true;
    }
  });

  it('handles signup, duplicate email, login, and bad password', async () => {
    const s1 = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: 'fan1@test.com', password: 'Password123!', name: 'Fan One' }),
    });
    expect(s1.status).toBe(201);
    expect(typeof s1.body.token).toBe('string');
    expect(s1.body.user.role).toBe('fan');
    fanToken = s1.body.token;

    const dup = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: 'FAN1@test.com', password: 'Password123!', name: 'Dup' }),
    });
    expect(dup.status).toBe(409);

    const s2 = await api('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ email: 'fan2@test.com', password: 'Password123!', name: 'Fan Two' }),
    });
    expect(s2.status).toBe(201);
    fan2Token = s2.body.token;

    const bad = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: 'fan1@test.com', password: 'WrongPassword' }),
    });
    expect(bad.status).toBe(401);

    const adminLogin = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.body.user.role).toBe('admin');
    adminToken = adminLogin.body.token;
  });

  it('enforces admin role on POST /api/matches/:id/simulate', async () => {
    const unauth = await api('/api/matches/demo/simulate', {
      method: 'POST',
      body: JSON.stringify({ action: 'step', count: 1 }),
    });
    expect(unauth.status).toBe(401);

    const fanRes = await api('/api/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ action: 'step', count: 1 }),
    });
    expect(fanRes.status).toBe(403);
  });

  it('routes an admin command to the Fly leader once before any delivery is made', async () => {
    const path = '/api/matches/demo/simulate';
    const headers = { Authorization: `Bearer ${adminToken}` };
    const options = { method: 'POST', headers, body: JSON.stringify({ action: 'step' }) };
    leader = false;
    try {
      const res = await api(path, options);
      expect(res.headers.get('fly-replay')).toBe('instance=bb2200');
      const retry = await api(path, { ...options, headers: { ...headers, 'fly-replay-src': 'instance=aa1100' } });
      expect(retry.status).toBe(503);
      expect(retry.headers.has('fly-replay')).toBe(false);
      expect((await api('/api/matches/demo')).body.latestSeq).toBe(0);
    } finally {
      leader = true;
    }
  });

  it('predicts before over starts, rejects invalid/double/locked, and scores 10/3/0 accurately', async () => {
    // Invalid bucket -> 400
    const badBucket = await api('/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '1-5' }),
    });
    expect(badBucket.status).toBe(400);

    // Before over 0 starts: Fan 1 predicts 6-10 (will be exact when we force 6 runs = 1x6).
    const p1 = await api('/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '6-10' }),
    });
    expect(p1.status).toBe(201);

    // Double prediction -> 409 already_predicted
    const dup = await api('/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error).toBe('already_predicted');

    // Fan 2 predicts 0-5 (adjacent to 6-10 -> 3 pts).
    const p2 = await api('/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fan2Token}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
    });
    expect(p2.status).toBe(201);

    // Admin steps 1 ball with forced '1' run (starts over 0).
    const step1 = await api('/api/matches/demo/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'step', count: 1, force: '1' }),
    });
    expect(step1.status).toBe(200);

    // Now over 0 is locked!
    const locked = await api('/api/matches/demo/predictions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ innings: 1, over: 0, bucket: '0-5' }),
    });
    expect(locked.status).toBe(409);
    expect(locked.body.error).toBe('prediction_locked');

    // Step 5 more balls forcing '1' each -> total over 0 runs = 6 (bucket 6-10).
    for (let i = 0; i < 5; i++) {
      await api('/api/matches/demo/simulate', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'step', count: 1, force: '1' }),
      });
    }

    const lb = await api('/api/matches/demo/leaderboard', {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    expect(lb.status).toBe(200);
    expect(lb.body.leaderboard[0].name).toBe('Fan One');
    expect(lb.body.leaderboard[0].points).toBe(10);
    expect(lb.body.leaderboard[1].name).toBe('Fan Two');
    expect(lb.body.leaderboard[1].points).toBe(3);
    expect(lb.body.me.points).toBe(10);
  });

  it('GET /api/matches/:id/balls?since=<seq> returns strictly newer balls in order', async () => {
    const res = await api('/api/matches/demo/balls?since=3');
    expect(res.status).toBe(200);
    const seqs = res.body.balls.map((b: { seq: number }) => b.seq);
    expect(seqs).toEqual([4, 5, 6]);
  });

  it('replays missed balls on WebSocket reconnect in order before live balls with no dupes', async () => {
    const received: number[] = [];
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=2`);

    await new Promise<void>((resolve, reject) => {
      let sawHello = false;
      const timeout = setTimeout(() => reject(new Error('WS test timeout')), 5000);
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (msg.type === 'hello') {
          expect('seq' in msg).toBe(false);
          sawHello = true;
          return;
        }
        if (msg.type === 'ball') {
          received.push(msg.seq as number);
          if (received.length === 4) {
            // Replayed 3, 4, 5, 6. Now trigger live ball 7.
            void api('/api/matches/demo/simulate', {
              method: 'POST',
              headers: { Authorization: `Bearer ${adminToken}` },
              body: JSON.stringify({ action: 'step', count: 1, force: '4' }),
            });
          }
          if (received.length === 5) {
            clearTimeout(timeout);
            expect(sawHello).toBe(true);
            ws.close();
            resolve();
          }
        } else {
          expect('seq' in msg).toBe(false);
        }
      });
      ws.on('error', reject);
    });

    expect(received).toEqual([3, 4, 5, 6, 7]);
  });

  it('enforces chat AI moderation (422) and rate limit (5 per 10s -> 429)', async () => {
    const abuse = await api('/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'you are a fucking idiot' }),
    });
    expect(abuse.status).toBe(422);
    expect(abuse.body.error).toBe('message_blocked');

    // Rate limit counts validated attempts, so 4 more allowed then 6th gets 429.
    for (let i = 0; i < 4; i++) {
      const ok = await api('/api/matches/demo/chat', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fanToken}` },
        body: JSON.stringify({ text: `Great shot ${i + 1}` }),
      });
      expect(ok.status).toBe(201);
    }

    const sixth = await api('/api/matches/demo/chat', {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ text: 'One too many messages' }),
    });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error).toBe('rate_limited');
    expect(sixth.headers.get('retry-after')).toBeTruthy();
  });

  it('answers grounded match questions and refuses unanswerable ones', async () => {
    const scoreQ = await api('/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'what is the score?' }),
    });
    expect(scoreQ.status).toBe(200);
    expect(scoreQ.body.grounded).toBe(true);
    expect(scoreQ.body.answer).toContain('10/0');

    const topQ = await api('/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'who is the top scorer?' }),
    });
    expect(topQ.status).toBe(200);
    expect(topQ.body.grounded).toBe(true);

    const refuse = await api('/api/matches/demo/ask', {
      method: 'POST',
      body: JSON.stringify({ question: 'who will win this match?' }),
    });
    expect(refuse.status).toBe(200);
    expect(refuse.body.grounded).toBe(false);
    expect(refuse.body.answer.toLowerCase()).toContain("can't answer");
  });
});
