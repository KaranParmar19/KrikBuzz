import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import fastifyStatic from '@fastify/static';
import { eq } from 'drizzle-orm';
import {
  askQuestionSchema,
  chatMessageSchema,
  createPredictionSchema,
  loginSchema,
  pushSubscribeSchema,
  pushUnsubscribeSchema,
  signupSchema,
  simulateActionSchema,
  type PublicUser,
} from '@krikbuzz/shared';
import type { AppConfig } from './config.js';
import type { Database } from './db/index.js';
import { matches, users } from './db/schema.js';
import { AppError, isPgUniqueViolation } from './errors.js';
import { AuthService } from './auth/service.js';
import { createAuthGuards } from './auth/guards.js';
import { verifyGoogleIdToken } from './auth/google.js';
import { MatchService } from './matches/service.js';
import { PredictionService } from './predictions/service.js';
import { ChatService } from './chat/service.js';
import { MemorySlidingWindowLimiter, type SlidingWindowLimiter } from './chat/rateLimit.js';
import { ChatModerator } from './chat/moderation.js';
import { buildMatchFacts } from './ai/facts.js';
import { MatchAskService } from './ai/ask.js';
import type { LlmClient } from './ai/llm.js';
import type { WsHub } from './realtime/hub.js';
import type { SimulatorRunner } from './sim/runner.js';
import type { PushService } from './push/service.js';
import { isTrustedProxyAddress, resolveClientIp } from './security/clientIp.js';
import { TurnstileVerifier } from './security/turnstile.js';
import { CloudflareAccessVerifier } from './security/cloudflareAccess.js';
import { askLiveMatchWithLlm, LiveCricketFeedService } from './feeds/liveCricket.js';

export interface AppDependencies {
  config: AppConfig;
  db: Database;
  auth: AuthService;
  matches: MatchService;
  predictions: PredictionService;
  chat: ChatService;
  ask: MatchAskService;
  hub: WsHub;
  simulator: SimulatorRunner;
  push: PushService;
  limiter: SlidingWindowLimiter;
  llm: LlmClient | null;
  liveFeed?: LiveCricketFeedService;
  turnstile?: TurnstileVerifier;
  cloudflareAccess?: CloudflareAccessVerifier;
  isLeader: () => boolean;
  currentLeader?: () => Promise<string | null>;
  redisReady?: () => boolean;
  busMode: 'memory' | 'redis';
  checkDb: () => Promise<boolean>;
  logger?: boolean;
}

function parseZodError(error: { issues: Array<{ path: PropertyKey[]; message: string }> }): string {
  return error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');
}

export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const { config } = deps;
  const allowedOrigins = config.WEB_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter((o) => o.length > 0 && o !== '*');

  const turnstile =
    deps.turnstile ??
    new TurnstileVerifier({
      secret: config.TURNSTILE_SECRET,
      hostnames: config.TURNSTILE_HOSTNAMES,
    });

  const cloudflareAccess =
    deps.cloudflareAccess ??
    new CloudflareAccessVerifier({
      teamDomain: config.CF_ACCESS_TEAM_DOMAIN,
      audience: config.CF_ACCESS_AUD,
    });

  const liveFeed =
    deps.liveFeed ??
    new LiveCricketFeedService({
      onWarn: (msg) => app.log.warn(msg),
    });

  const app = Fastify({
    logger: deps.logger ?? config.NODE_ENV !== 'test',
    trustProxy: (address, hop) => hop === 0 && isTrustedProxyAddress(address),
    bodyLimit: 16 * 1024,
  });

  app.decorateRequest('authUser', null);

  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginOpenerPolicy: { policy: 'unsafe-none' },
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    originAgentCluster: false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes(origin)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Turnstile-Token'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  const { optionalAuth, requireAuth, requireRole } = createAuthGuards(deps.auth, {
    lookupUserRole: async (userId) => {
      const [row] = await deps.db
        .select({ role: users.role })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      return row?.role ?? null;
    },
    verifyCloudflareAccess: cloudflareAccess.enabled
      ? (req) => cloudflareAccess.verifyRequest(req)
      : undefined,
  });

  // Centralized error formatter: always { error, message }.
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof AppError) {
      if (err.statusCode === 429 && typeof err.extra?.retryAfter === 'number') {
        void reply.header('Retry-After', String(err.extra.retryAfter));
      }
      return reply.status(err.statusCode).send({
        error: err.code,
        message: err.message,
        ...(err.extra ?? {}),
      });
    }

    const fastifyErr = err as { statusCode?: number; code?: string; message?: string };
    if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      return reply.status(fastifyErr.statusCode).send({
        error: fastifyErr.code ?? 'bad_request',
        message: fastifyErr.message ?? 'Invalid request',
      });
    }

    app.log.error(err);
    return reply.status(500).send({
      error: 'internal_error',
      message: 'Something went wrong on the server',
    });
  });

  // ---- Health ----
  app.get('/api/health', async () => {
    return { status: 'ok' };
  });

  app.get('/api/ready', async (_req, reply) => {
    if ((deps.redisReady && !deps.redisReady()) || !(await deps.checkDb())) {
      return reply.status(503).send({ status: 'unavailable' });
    }
    return { status: 'ok' };
  });

  app.get('/api/health/details', async () => {
    const dbOk = await deps.checkDb();
    return {
      status: dbOk ? 'ok' : 'degraded',
      instanceId: config.INSTANCE_ID,
      busMode: deps.busMode,
      isLeader: deps.isLeader(),
      wsConnections: deps.hub.getTotalConnections(),
      llmProvider: deps.llm?.providerName ?? 'none',
      dbOk,
    };
  });

  // ---- Auth ----
  app.get('/api/auth/providers', async () => {
    return {
      googleClientId: config.GOOGLE_CLIENT_ID ?? null,
    };
  });

  app.post('/api/auth/google', async (req, reply) => {
    if (!config.GOOGLE_CLIENT_ID) {
      throw new AppError(503, 'google_auth_disabled', 'Google Sign-In is not configured on this server');
    }

    const clientIp = resolveClientIp(req, config);
    const rl = await deps.limiter.check(`google:ip:${clientIp}`, 30, 60_000);
    if (!rl.allowed) {
      throw new AppError(429, 'rate_limited', 'Too many sign-in attempts. Try again shortly.', {
        retryAfter: rl.retryAfterSec,
      });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const credential = typeof body.credential === 'string' ? body.credential.trim() : '';
    if (credential.length < 20 || credential.length > 4096) {
      throw new AppError(400, 'validation_error', 'Invalid Google sign-in token');
    }

    const identity = await verifyGoogleIdToken(credential, config.GOOGLE_CLIENT_ID);
    if (!identity) {
      throw new AppError(401, 'invalid_google_token', 'Could not verify Google account. Try signing in again.');
    }

    let [user] = await deps.db
      .select()
      .from(users)
      .where(eq(users.email, identity.email))
      .limit(1);

    if (!user) {
      const unguessableHash = await deps.auth.hashPassword(randomBytes(32).toString('hex'));
      try {
        const [created] = await deps.db
          .insert(users)
          .values({
            email: identity.email,
            passwordHash: unguessableHash,
            name: identity.name,
            role: 'fan',
          })
          .returning();
        user = created;
      } catch (err) {
        if (isPgUniqueViolation(err)) {
          const [existing] = await deps.db
            .select()
            .from(users)
            .where(eq(users.email, identity.email))
            .limit(1);
          user = existing;
        } else {
          throw err;
        }
      }
    }

    if (!user) {
      throw new AppError(500, 'auth_failed', 'Could not complete Google sign-in');
    }

    const publicUser: PublicUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
    const token = await deps.auth.signToken(publicUser);
    return reply.status(200).send({ token, user: publicUser });
  });

  app.post('/api/auth/signup', async (req, reply) => {
    const clientIp = resolveClientIp(req, config);
    const rl = await deps.limiter.check(`signup:${clientIp}`, 30, 60_000);
    if (!rl.allowed) {
      throw new AppError(429, 'rate_limited', 'Too many signup attempts. Try again shortly.', {
        retryAfter: rl.retryAfterSec,
      });
    }

    await turnstile.verify(turnstile.extractToken(req), 'signup', clientIp);

    const parsed = signupSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'validation_error', parseZodError(parsed.error));
    }

    const { email, password, name } = parsed.data;
    const passwordHash = await deps.auth.hashPassword(password);

    try {
      const [created] = await deps.db
        .insert(users)
        .values({ email, passwordHash, name, role: 'fan' })
        .returning();

      const publicUser: PublicUser = {
        id: created!.id,
        email: created!.email,
        name: created!.name,
        role: created!.role,
      };
      const token = await deps.auth.signToken(publicUser);
      return reply.status(201).send({ token, user: publicUser });
    } catch (err) {
      if (isPgUniqueViolation(err)) {
        throw new AppError(409, 'email_exists', 'An account with that email already exists');
      }
      throw err;
    }
  });

  app.post('/api/auth/login', async (req, reply) => {
    const clientIp = resolveClientIp(req, config);
    const ipRl = await deps.limiter.check(`login:ip:${clientIp}`, 30, 60_000);
    if (!ipRl.allowed) {
      throw new AppError(429, 'rate_limited', 'Too many login attempts. Try again shortly.', {
        retryAfter: ipRl.retryAfterSec,
      });
    }

    await turnstile.verify(turnstile.extractToken(req), 'login', clientIp);

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'validation_error', parseZodError(parsed.error));
    }

    const { email, password } = parsed.data;
    const rl = await deps.limiter.check(`login:${clientIp}:${email}`, 10, 60_000);
    if (!rl.allowed) {
      throw new AppError(429, 'rate_limited', 'Too many login attempts. Try again shortly.', {
        retryAfter: rl.retryAfterSec,
      });
    }

    const emailRl = await deps.limiter.check(`login:email:${email}`, 20, 60_000);
    if (!emailRl.allowed) {
      throw new AppError(429, 'rate_limited', 'Too many login attempts. Try again shortly.', {
        retryAfter: emailRl.retryAfterSec,
      });
    }

    const [user] = await deps.db.select().from(users).where(eq(users.email, email)).limit(1);
    const valid = await deps.auth.verifyPasswordTimingSafe(password, user?.passwordHash);
    if (!user || !valid) {
      throw new AppError(401, 'invalid_credentials', 'Invalid email or password');
    }

    const publicUser: PublicUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
    };
    const token = await deps.auth.signToken(publicUser);
    return reply.status(200).send({ token, user: publicUser });
  });

  app.get('/api/auth/me', { preHandler: [requireAuth] }, async (req) => {
    const [user] = await deps.db
      .select({ id: users.id, email: users.email, name: users.name, role: users.role })
      .from(users)
      .where(eq(users.id, req.authUser!.sub))
      .limit(1);
    if (!user) {
      throw new AppError(401, 'unauthorized', 'User not found');
    }
    return { user };
  });

  // ---- Real Live Cricket Scores (ESPNcricinfo RSS) ----
  app.get<{ Querystring: { refresh?: string } }>('/api/live-scores', async (req) => {
    const clientIp = resolveClientIp(req, config);
    const force = req.query.refresh === '1';
    if (force) {
      const rl = await deps.limiter.check(`live-scores:refresh:${clientIp}`, 6, 60_000);
      if (!rl.allowed) {
        return liveFeed.getLiveScores(false);
      }
    }
    return liveFeed.getLiveScores(force);
  });

  app.get<{ Params: { id: string }; Querystring: { refresh?: string } }>(
    '/api/live-scores/:id',
    async (req) => {
      const clientIp = resolveClientIp(req, config);
      const force = req.query.refresh === '1';
      let allowForce = force;
      if (force) {
        const rl = await deps.limiter.check(`live-scores:refresh:${clientIp}`, 6, 60_000);
        if (!rl.allowed) allowForce = false;
      }

      const detail = await liveFeed.getLiveMatchDetail(req.params.id, allowForce);
      if (!detail) {
        throw new AppError(404, 'not_found', 'Live match not found');
      }

      // Ensure a backing row exists so real persisted Fan Chat & WebSocket rooms work for this live match.
      await deps.db
        .insert(matches)
        .values({
          id: detail.chatMatchId,
          title: `${detail.match.teamA} vs ${detail.match.teamB}`,
          teamA: detail.match.teamA,
          teamB: detail.match.teamB,
          formatOvers: 20,
          status: detail.match.status,
          isSimulated: false,
          config: {
            teamAPlayers: [],
            teamBPlayers: [],
            series: detail.match.source,
          },
          liveCycle: 1,
          liveInnings: 1,
          liveOver: 0,
          liveOverStarted: false,
          lastSeq: 0,
        })
        .onConflictDoNothing();

      return detail;
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/live-scores/:id/ask',
    { preHandler: [optionalAuth] },
    async (req) => {
      const clientIp = resolveClientIp(req, config);
      const rlKey = req.authUser ? `live-ask:u:${req.authUser.sub}` : `live-ask:ip:${clientIp}`;
      const rl = await deps.limiter.check(rlKey, 20, 60_000);
      if (!rl.allowed) {
        throw new AppError(429, 'rate_limited', 'Too many questions. Wait a moment and ask again.', {
          retryAfter: rl.retryAfterSec,
        });
      }

      if (!req.authUser) {
        await turnstile.verify(turnstile.extractToken(req), 'ask', clientIp);
      }

      const parsed = askQuestionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'validation_error', parseZodError(parsed.error));
      }

      const detail = await liveFeed.getLiveMatchDetail(req.params.id, false);
      if (!detail) {
        throw new AppError(404, 'not_found', 'Live match not found');
      }

      return askLiveMatchWithLlm(parsed.data.question, detail, deps.llm, config.GEMINI_MODEL);
    },
  );

  // ---- Matches & Balls ----
  app.get('/api/matches', async () => {
    const list = await deps.matches.listMatches();
    return { matches: list };
  });

  app.get<{ Params: { id: string } }>('/api/matches/:id', async (req) => {
    return deps.matches.getMatchDetail(req.params.id);
  });

  app.get<{ Params: { id: string }; Querystring: { since?: string; limit?: string } }>(
    '/api/matches/:id/balls',
    async (req) => {
      const sinceRaw = req.query.since;
      const sinceParsed = sinceRaw !== undefined ? Number.parseInt(sinceRaw, 10) : 0;
      const since = Number.isFinite(sinceParsed) && sinceParsed >= 0 ? sinceParsed : 0;

      const limitRaw = req.query.limit;
      let limit = 2000;
      if (limitRaw !== undefined) {
        const parsedLimit = Number.parseInt(limitRaw, 10);
        if (Number.isFinite(parsedLimit) && parsedLimit > 0) {
          limit = Math.min(parsedLimit, 2000);
        }
      }

      const list = await deps.matches.getBallsSince(req.params.id, since, limit);
      return { balls: list };
    },
  );

  app.get<{ Params: { id: string } }>('/api/matches/:id/summaries', async (req) => {
    const list = await deps.matches.getSummaries(req.params.id);
    return { summaries: list };
  });

  // ---- Predictions & Leaderboard ----
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/predictions',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const rl = await deps.limiter.check(`pred:${req.params.id}:${req.authUser!.sub}`, 30, 60_000);
      if (!rl.allowed) {
        throw new AppError(429, 'rate_limited', 'Too many prediction requests. Try again shortly.', {
          retryAfter: rl.retryAfterSec,
        });
      }

      const parsed = createPredictionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'validation_error', parseZodError(parsed.error));
      }

      const prediction = await deps.predictions.createPrediction(
        req.params.id,
        req.authUser!.sub,
        parsed.data,
      );
      return reply.status(201).send({ prediction });
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/predictions/me',
    { preHandler: [requireAuth] },
    async (req) => {
      const list = await deps.predictions.getMyPredictions(req.params.id, req.authUser!.sub);
      return { predictions: list };
    },
  );

  app.get<{ Params: { id: string } }>(
    '/api/matches/:id/leaderboard',
    { preHandler: [optionalAuth] },
    async (req) => {
      return deps.predictions.getLeaderboard(req.params.id, req.authUser?.sub ?? null);
    },
  );

  // ---- Chat ----
  app.get<{ Params: { id: string }; Querystring: { limit?: string } }>(
    '/api/matches/:id/chat',
    async (req) => {
      const limitParsed = req.query.limit ? Number.parseInt(req.query.limit, 10) : 50;
      const limit = Number.isFinite(limitParsed) ? limitParsed : 50;
      const messages = await deps.chat.getRecentMessages(req.params.id, limit);
      return { messages };
    },
  );

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/chat',
    { preHandler: [requireAuth] },
    async (req, reply) => {
      const parsed = chatMessageSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'validation_error', parseZodError(parsed.error));
      }

      const message = await deps.chat.postMessage(
        req.params.id,
        { id: req.authUser!.sub, name: req.authUser!.name },
        parsed.data.text,
      );

      await deps.hub.publish(req.params.id, {
        type: 'chat',
        matchId: req.params.id,
        id: message.id,
        user: message.user,
        text: message.text,
        ts: message.ts,
      });

      return reply.status(201).send({ message });
    },
  );

  // ---- Ask the match ----
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/ask',
    { preHandler: [optionalAuth] },
    async (req) => {
      const clientIp = resolveClientIp(req, config);
      const rlKey = req.authUser ? `ask:u:${req.authUser.sub}` : `ask:ip:${clientIp}`;
      const rl = await deps.limiter.check(rlKey, 20, 60_000);
      if (!rl.allowed) {
        throw new AppError(429, 'rate_limited', 'Too many questions. Wait a moment and ask again.', {
          retryAfter: rl.retryAfterSec,
        });
      }

      if (!req.authUser) {
        await turnstile.verify(turnstile.extractToken(req), 'ask', clientIp);
      }

      const parsed = askQuestionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'validation_error', parseZodError(parsed.error));
      }

      const detail = await deps.matches.getMatchDetail(req.params.id);
      const cycleBalls = await deps.matches.getBallsForCycle(req.params.id, detail.cycle);
      const lb = await deps.predictions.getLeaderboard(req.params.id, null, 5);
      const facts = buildMatchFacts(
        {
          id: detail.id,
          title: detail.title,
          teamA: detail.teamA,
          teamB: detail.teamB,
          formatOvers: detail.formatOvers,
          liveCycle: detail.cycle,
        },
        cycleBalls,
        lb.leaderboard,
      );

      return deps.ask.answerQuestion(parsed.data.question, facts);
    },
  );

  // ---- Admin ----
  // Fly routes commands and simulator status to the Machine holding the Redis lease.
  // Never replay a mutation after it has reached the simulator.
  async function flyTarget(replayed: boolean) {
    if (!config.FLY_MACHINE_ID || replayed || deps.isLeader()) return null;
    const leader = await deps.currentLeader?.();
    return leader && leader !== config.FLY_MACHINE_ID && /^[a-z0-9]+$/i.test(leader)
      ? leader : null;
  }

  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/simulate',
    { preHandler: [requireRole('admin')] },
    async (req, reply) => {
      const parsed = simulateActionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'validation_error', parseZodError(parsed.error));
      }

      if (req.params.id !== 'demo') {
        throw new AppError(404, 'not_found', 'Simulated match not found');
      }

      // A replica has no authoritative simulator state. Let the load balancer
      // retry this specific pre-execution failure on the other instance.
      if (!deps.isLeader()) {
        const target = await flyTarget(Boolean(req.headers['fly-replay-src']));
        if (target) return reply.header('fly-replay', `instance=${target}`).send();
        throw new AppError(503, 'not_simulator_leader', 'Simulator is changing hosts. Try again.');
      }
      return deps.simulator.handleAdminAction(parsed.data);
    },
  );

  app.get('/api/admin/stats', { preHandler: [requireRole('admin')] }, async (req, reply) => {
    const target = await flyTarget(Boolean(req.headers['fly-replay-src']));
    if (target) return reply.header('fly-replay', `instance=${target}`).send();
    const demoWatching = await deps.hub.getAggregateConnections('demo');
    return {
      instanceId: config.INSTANCE_ID,
      busMode: deps.busMode,
      isLeader: deps.isLeader(),
      llmProvider: deps.llm?.providerName ?? 'none',
      connections: {
        localTotal: deps.hub.getTotalConnections(),
        byMatchLocal: deps.hub.getConnectionsByMatch(),
        demoAggregate: demoWatching,
      },
      simulator: deps.simulator.getStateSummary(),
      serverTime: new Date().toISOString(),
    };
  });

  // ---- Web Push ----
  app.get('/api/push/vapid-key', async () => {
    return {
      enabled: deps.push.enabled,
      publicKey: deps.push.publicKey,
    };
  });

  app.post('/api/push/subscribe', { preHandler: [optionalAuth] }, async (req, reply) => {
    const clientIp = resolveClientIp(req, config);
    const rl = await deps.limiter.check(`push:sub:${clientIp}`, 20, 60_000);
    if (!rl.allowed) {
      throw new AppError(429, 'rate_limited', 'Too many push subscription requests. Try again shortly.', {
        retryAfter: rl.retryAfterSec,
      });
    }

    const parsed = pushSubscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'validation_error', parseZodError(parsed.error));
    }
    await deps.push.subscribe(
      parsed.data.matchId,
      req.authUser?.sub ?? null,
      parsed.data.subscription,
    );
    return reply.status(201).send({ ok: true });
  });

  app.delete('/api/push/subscribe', { preHandler: [optionalAuth] }, async (req) => {
    const clientIp = resolveClientIp(req, config);
    const rl = await deps.limiter.check(`push:unsub:${clientIp}`, 20, 60_000);
    if (!rl.allowed) {
      throw new AppError(429, 'rate_limited', 'Too many push requests. Try again shortly.', {
        retryAfter: rl.retryAfterSec,
      });
    }

    const parsed = pushUnsubscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'validation_error', parseZodError(parsed.error));
    }
    await deps.push.unsubscribe(
      parsed.data.endpoint,
      req.authUser ? { userId: req.authUser.sub, role: req.authUser.role } : null,
    );
    return { ok: true };
  });

  // ---- Optional static SPA hosting (Fly single-origin deployment) ----
  if (config.STATIC_DIR && fs.existsSync(config.STATIC_DIR)) {
    const rootDir = path.resolve(config.STATIC_DIR);
    await app.register(fastifyStatic, {
      root: rootDir,
      prefix: '/',
      wildcard: false,
    });

    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || req.url.startsWith('/ws')) {
        return reply.status(404).send({ error: 'not_found', message: 'Route not found' });
      }
      if (req.method === 'GET' && !path.extname(req.url.split('?')[0] ?? '')) {
        return reply.sendFile('index.html');
      }
      return reply.status(404).send({ error: 'not_found', message: 'Asset not found' });
    });
  } else {
    app.setNotFoundHandler((_req, reply) => {
      return reply.status(404).send({ error: 'not_found', message: 'Route not found' });
    });
  }

  return app;
}

export { MemorySlidingWindowLimiter, ChatModerator };
