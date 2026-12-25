import path from 'node:path';
import fs from 'node:fs';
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
import { users } from './db/schema.js';
import { AppError, isPgUniqueViolation } from './errors.js';
import { AuthService } from './auth/service.js';
import { createAuthGuards } from './auth/guards.js';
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
  isLeader: () => boolean;
  busMode: 'memory' | 'redis';
  checkDb: () => Promise<boolean>;
  logger?: boolean;
}

function parseZodError(error: { issues: Array<{ path: (string | number)[]; message: string }> }): string {
  return error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ');
}

export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const { config } = deps;
  const allowedOrigins = config.WEB_ORIGIN.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const app = Fastify({
    logger: deps.logger ?? config.NODE_ENV !== 'test',
    trustProxy: true,
    bodyLimit: 16 * 1024,
  });

  app.decorateRequest('authUser', null);

  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (allowedOrigins.includes('*') || allowedOrigins.includes(origin)) {
        return cb(null, true);
      }
      return cb(null, false);
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  const { optionalAuth, requireAuth, requireRole } = createAuthGuards(deps.auth);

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
  app.post('/api/auth/signup', async (req, reply) => {
    const rl = await deps.limiter.check(`signup:${req.ip}`, 30, 60_000);
    if (!rl.allowed) {
      throw new AppError(429, 'rate_limited', 'Too many signup attempts. Try again shortly.', {
        retryAfter: rl.retryAfterSec,
      });
    }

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
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'validation_error', parseZodError(parsed.error));
    }

    const { email, password } = parsed.data;
    const rl = await deps.limiter.check(`login:${req.ip}:${email}`, 10, 60_000);
    if (!rl.allowed) {
      throw new AppError(429, 'rate_limited', 'Too many login attempts. Try again shortly.', {
        retryAfter: rl.retryAfterSec,
      });
    }

    const [user] = await deps.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) {
      throw new AppError(401, 'invalid_credentials', 'Invalid email or password');
    }

    const valid = await deps.auth.verifyPassword(password, user.passwordHash);
    if (!valid) {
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
      let limit: number | undefined;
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
      const rlKey = req.authUser ? `ask:u:${req.authUser.sub}` : `ask:ip:${req.ip}`;
      const rl = await deps.limiter.check(rlKey, 20, 60_000);
      if (!rl.allowed) {
        throw new AppError(429, 'rate_limited', 'Too many questions. Wait a moment and ask again.', {
          retryAfter: rl.retryAfterSec,
        });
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
  app.post<{ Params: { id: string } }>(
    '/api/matches/:id/simulate',
    { preHandler: [requireRole('admin')] },
    async (req) => {
      const parsed = simulateActionSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new AppError(400, 'validation_error', parseZodError(parsed.error));
      }

      if (req.params.id !== 'demo') {
        throw new AppError(404, 'not_found', 'Simulated match not found');
      }

      return deps.simulator.handleAdminAction(parsed.data);
    },
  );

  app.get('/api/admin/stats', { preHandler: [requireRole('admin')] }, async () => {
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

  app.delete('/api/push/subscribe', async (req) => {
    const parsed = pushUnsubscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new AppError(400, 'validation_error', parseZodError(parsed.error));
    }
    await deps.push.unsubscribe(parsed.data.endpoint);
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
