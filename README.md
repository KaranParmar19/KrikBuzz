# Krikbuzz Live

For a local walkthrough, start with [the hackathon demo guide](./DEMO.md). For a public release, use [the Fly.io deployment guide](./DEPLOY.md) with a separate production database and credentials.

A real-time, mobile-first cricket match centre built for concurrent fan traffic: sub-second WebSocket fan-out across horizontally scaled API instances, gap-free reconnect replay, over-by-over predictions with live leaderboard, moderated fan chat with sliding-window rate limiting, grounded match Q&A, offline PWA support, voice Q&A, and wicket push notifications.

See [ARCHITECTURE.md](./ARCHITECTURE.md) for the distributed system design and [DESIGN.md](./DESIGN.md) for the visual system, navigation and contrast calculations.

## Stack

- **Monorepo:** TypeScript + npm workspaces (`packages/shared`, `apps/server`, `apps/web`)
- **Backend:** Fastify 5, native `ws`, Drizzle ORM on Postgres 16, `ioredis` pub/sub + leader lease on Redis 7, `jose` (HS256 JWT), `bcryptjs`, `web-push`, Zod
- **Frontend:** React 18, Vite 6, React Router 6, TanStack Query, Zustand, `vite-plugin-pwa` (custom Workbox `injectManifest` service worker), self-hosted Barlow Condensed and Hind fonts
- **AI:** Google Gemini REST API (`gemini-2.5-flash` and `gemini-2.5-flash-lite`) with strict JSON schema responses, numeric grounding verification, micro-batched non-blocking commentary, and deterministic fallbacks

## Quick Start (Local Development)

1. Start Postgres 16 (port `5433`) and Redis 7 (port `6380`):

```bash
docker compose up -d
```

2. Install dependencies and create `.env` in the server workspace:

```bash
npm ci
npm run build --workspace=@krikbuzz/shared
cp .env.example apps/server/.env
```

Set `GEMINI_API_KEY` in `apps/server/.env` for Gemini. With no key, the server uses template commentary and deterministic answers. Docker Compose reads the root `.env` instead.

3. Run the backend and frontend dev servers:

```bash
npm run dev:server
npm run dev:web
```

- API + WebSocket server: `http://localhost:8080`
- Vite dev client (proxies `/api` and `/ws`): `http://localhost:5173`

## Scaled 2-Instance Demo (G1: Redis Pub/Sub + Nginx LB)

Run two identical API/WebSocket instances behind Nginx on `http://localhost:8080` with Postgres and Redis. Use a separate Compose project from the development databases:

```bash
docker compose -p krikbuzz-demo -f docker-compose.scale.yml up -d --build --wait
```

Exactly one instance holds the Redis leader lease (`kb:leader:sim`, 10 s TTL, renewed every 3 s) and drives the `demo` ball simulator, prediction scoring, AI commentary batcher, innings summaries, and wicket push dispatch. Killing the leader container causes the surviving instance to take over automatically within ~10 s with contiguous monotonic `seq` values.

## Environment Variables

See [.env.example](./.env.example) for the complete list:

| Variable | Description |
| --- | --- |
| `PORT`, `HOST`, `INSTANCE_ID` | HTTP listen address and unique node identifier |
| `DATABASE_URL` | Postgres 16 connection string |
| `TEST_DATABASE_URL` | Separate Postgres database for contract tests (`krikbuzz_test`) |
| `REDIS_URL` | Optional in single-instance dev; required for multi-instance G1 scaling |
| `JWT_SECRET` | Secret for HS256 Bearer tokens (minimum 32 characters in production) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Admin account seeded idempotently on boot |
| `WEB_ORIGIN` | Comma-separated CORS allowlist |
| `SIM_ENABLED`, `SIM_INTERVAL_MS`, `SIM_SEED`, `DEMO_OVERS` | Demo simulator controls (interval clamped to 200..3000 ms) |
| `LLM_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_MODEL_FAST` | AI provider configuration (`gemini` or `fake`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional Web Push VAPID keys (`npx web-push generate-vapid-keys`) |

### Admin credentials for a fresh local database

- Email: `admin@krikbuzz.local`
- Password with the example environment file: `change-me-admin-password-123`
- Password with no environment file or overrides: `admin-change-me-123`

The seed runs on first boot. Changing environment variables later does not reset an existing account. Configure unique admin credentials and a private JWT secret before any external deployment.

## API & WebSocket Contract

- `GET /api/health` -> `{"status":"ok"}`
- `GET /api/ready` checks database availability and the configured Redis connection. Returns 503 when unavailable.
- `POST /api/auth/signup` `{email, password, name}` -> `201 {token, user}`
- `POST /api/auth/login` `{email, password}` -> `200 {token, user}` (Bearer token auth)
- `GET /api/matches` -> `{"matches":[...]}`
- `GET /api/matches/:id` -> match detail, scorecard, and active `predictionWindow`
- `GET /api/matches/:id/balls?since=<seq>` -> `{"balls":[...]}` (every ball with `seq > since`, ascending)
- `WS /ws?matchId=<id>&since=<seq>` -> sends `{"type":"hello", ...}`, replays missed balls in ascending order, then streams live balls. **Only `type: "ball"` messages contain a top-level `seq` field.**
- `POST /api/matches/:id/predictions` `{innings, over, bucket}` (auth) -> `bucket` in `"0-5" | "6-10" | "11+"`.
  - **Indexing note:** `over` is **0-based** everywhere in the API and WebSocket payload (ball `4.3` has `over: 4, ball: 3`, and predictions for the 5th over use `over: 4`).
  - Locked at the first delivery of that over (including wides/no-balls). Scoring: `10` points exact, `3` points adjacent bucket, `0` otherwise.
- `GET /api/matches/:id/leaderboard` -> `{"leaderboard":[...], "me": ... | null}`
- `POST /api/matches/:id/chat` `{text}` (auth) -> `201 {message}`, `429` over 5 messages per 10 s (with `Retry-After`), `422` when blocked by moderation
- `POST /api/matches/:id/ask` `{question}` -> `{"answer":"...", "grounded": true|false, "asOfSeq": n}`
- `POST /api/matches/:id/simulate` (admin only) -> `{action: "step"|"speed"|"pause"|"resume"|"new_cycle", count?, intervalMs?, force?}`
- `GET /api/matches/:id/summaries` -> AI / deterministic 3-highlight innings summaries
- `GET /api/push/vapid-key`, `POST /api/push/subscribe`, `DELETE /api/push/subscribe` -> wicket Web Push subscriptions

## Testing & Verification

```bash
npm run build
npm run typecheck
npm run lint
npm test                 # Unit tests across shared, server and web workspaces
npm run test:contract    # Integration and routing tests against disposable Postgres
npm run test:e2e         # Compiled server and SPA, headless Chrome, disposable Postgres and Redis
npx tsx scripts/contract-check.ts                          # Live smoke check against BASE_URL
npx tsx scripts/loadtest.ts --url ws://localhost:8080 --clients 50 --duration 20
```

The contract suite clears its test tables. Point `TEST_DATABASE_URL` only at a disposable database. The browser suite needs a completed build, Docker and a local Chrome installation. It creates its own databases and accounts and binds a temporary server to loopback. Set `E2E_CHROME_CHANNEL=msedge` to use installed Edge or `E2E_PORT` to override port 18945.

## Historical load-test and failover results

All measurements below were collected locally against `docker-compose.scale.yml` (2 Node 22 API containers + Nginx 1.27 load balancer + Postgres 16 + Redis 7 on Windows Docker Desktop):

| Scenario | Full-Fanout Balls | Spread (p50 / p95 / max) | Missed Seqs | Duplicates | Reconnect Replay (10 clients, 10 s offline) | Result |
| --- | --- | --- | --- | --- | --- | --- |
| Single instance (`dev:server`), 50 clients | 8 | 4 ms / 10 ms / 10 ms | 0 | 0 | 0/10 failures | PASS |
| 2 instances + Nginx + Redis, 50 clients | 7 | 6 ms / 7 ms / 7 ms | 0 | 0 | 0/10 failures | PASS |
| 2 instances + Nginx + Redis, 500 clients | 7 | 40 ms / 43 ms / 43 ms | 0 | 0 | 0/10 failures | PASS |

**Leader failover test (`docker-compose.scale.yml`):**
- Killed `api1` (active leader) at `seq = 145`.
- Within 13 s, `api2` acquired `kb:leader:sim`, rebuilt simulator state from Postgres, and emitted balls `146..162` contiguously with zero gaps or duplicates (`Contiguous monotonic seqs: True`).

## Design & Accessibility

Open `/` for the simulated match centre or `/matches` for all matches. The daylight and night themes, responsive scoreboard, keyboard navigation, reduced motion and text contrast are described in [DESIGN.md](./DESIGN.md).
