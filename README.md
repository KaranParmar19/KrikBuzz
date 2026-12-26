# Krikbuzz Live

Krikbuzz Live is a real-time cricket match centre built for live ball-by-ball play, fan predictions, moderated chat, grounded match Q&A, and offline recovery. By default, it runs a fictional match between Monsoon XI and Heatwave XI so anyone can test live updates, reconnect replay, and multi-instance failover locally without external feeds.

- Local walkthrough: [DEMO.md](./DEMO.md)
- Production release on Fly.io: [DEPLOY.md](./DEPLOY.md)
- Distributed system design: [ARCHITECTURE.md](./ARCHITECTURE.md)
- Visual system, contrast ratios, and layout notes: [DESIGN.md](./DESIGN.md)

## What the app does

The leader server writes every delivery to PostgreSQL first, then fans it out over Redis pub/sub to every API instance. Clients connect over WebSockets with a sequence cursor (`since`), so brief network drops or server restarts replay missed balls in order with no duplicates.

Fans can sign up, pick run ranges for upcoming overs (`0-5`, `6-10`, `11+`), compete on the live leaderboard, chat with sliding-window rate limits and moderation, and ask match questions backed by computed scorecard facts. An installed PWA service worker keeps the app shell, team artwork, fonts, and last saved match snapshot available offline.

## Repository layout

| Path | Responsibility |
| --- | --- |
| `packages/shared` | Shared TypeScript types, prediction bucket rules, scorecard calculator, and Zod request schemas |
| `apps/server` | Fastify 5 HTTP API, native `ws` WebSocket hub, Drizzle ORM schema/migrations, simulator, AI services, and security middleware |
| `apps/web` | React 18 + Vite 6 single-page PWA with live scoreboard, commentary feed, runs-per-over chart, predictions, chat, Ask Krikbuzz, and referee admin panel |
| `scripts` | Database init SQL, live API/WS contract smoke script (`contract-check.ts`), WebSocket load test (`loadtest.ts`), and headless Chrome E2E suite (`e2e.mjs`) |

## Tech stack

The project is a TypeScript npm-workspaces monorepo targeting Node 22.

- Backend: Fastify 5, native `ws`, Drizzle ORM with PostgreSQL 16, `ioredis` with Redis 7 (pub/sub, leader lease, atomic Lua rate limiting, presence), `jose` (`HS256` user JWTs and `RS256` Cloudflare Access verification), `bcryptjs`, `web-push`, and Zod 4.
- Frontend: React 18, Vite 6, React Router 7, TanStack Query 5, Zustand 5, `vite-plugin-pwa` (Workbox `injectManifest` service worker), and self-hosted Barlow Condensed and Hind fonts.
- AI: Google Gemini REST API (`gemini-2.5-flash` and `gemini-2.5-flash-lite`) using structured JSON responses, numeric grounding checks against stored match facts, and deterministic local fallbacks when no API key is configured.

## Run locally

Prerequisites: Node 22, npm, and Docker Desktop (for PostgreSQL 16 on port `5433` and Redis 7 on port `6380`).

1. Start PostgreSQL and Redis:

```bash
docker compose up -d --wait
```

2. Install dependencies, build the shared workspace, and create the server environment file:

```bash
npm ci
npm run build --workspace=@krikbuzz/shared
cp .env.example apps/server/.env
```

On Windows PowerShell, use `Copy-Item .env.example apps/server/.env` if `cp` is not available. Leave `GEMINI_API_KEY` empty to run with template commentary and deterministic Q&A. Docker Compose reads the root `.env` file when running containerized stacks.

3. Start the backend and frontend dev servers in separate terminals:

```bash
npm run dev:server
npm run dev:web
```

- Web client (Vite, proxies `/api` and `/ws`): `http://localhost:5173`
- API and WebSocket server: `http://localhost:8080`

### Default local referee account

On first boot against an empty database, the server seeds one admin user:

- Email: `admin@krikbuzz.local`
- Password when using `.env.example`: `change-me-admin-password-123`
- Password with no env file or overrides: `admin-change-me-123`

Seeding runs only when that account does not exist yet. Editing `ADMIN_PASSWORD` later does not reset an existing user. Always use unique credentials and a strong `JWT_SECRET` outside local development.

## Run the 2-instance scaled demo

To test horizontal fan-out and automatic leader failover locally, run two API containers behind Nginx on `http://localhost:8080`. Use a separate Compose project name so the demo database stays isolated from development:

```bash
docker compose --env-file .env.example -p krikbuzz-demo -f docker-compose.scale.yml up -d --build --wait
```

One API instance holds the Redis lease `kb:leader:sim` (10 s TTL, renewed every 3 s) and drives the simulator, over scoring, commentary batching, innings summaries, and wicket push notifications. Stopping the leader lets the surviving instance claim the lease within roughly 10 s, rebuild state from PostgreSQL, and continue emitting contiguous `seq` numbers.

Stop the demo without deleting its database volume:

```bash
docker compose --env-file .env.example -p krikbuzz-demo -f docker-compose.scale.yml down
```

## Security and authorization

The backend enforces authentication, authorization, input validation, and abuse controls directly in `apps/server/src`:

- JWT authentication uses `HS256` tokens with strict issuer (`krikbuzz-live`) and audience (`krikbuzz-api`) checks. Privileged admin routes (`/api/matches/:id/simulate`, `/api/admin/stats`) re-check the user's live role in PostgreSQL so demoted or deleted admins lose access immediately.
- Login uses constant-latency password comparison (`verifyPasswordTimingSafe`) to avoid email-existence timing leaks, combined with three-layer rate limits (per IP, per IP and email, and per email).
- Sliding-window rate limits run via an atomic Redis Lua script (`EVAL`) to avoid concurrent check-then-write races, with bounded key eviction in the in-memory fallback.
- Web Push subscriptions accept public `https://` endpoints only (blocking loopback, RFC1918 private ranges, IPv6 ULA/link-local addresses, cloud metadata IPs, and embedded credentials) and enforce user ownership on update and delete.
- WebSocket upgrades validate the `Origin` header against `WEB_ORIGIN`, reject malformed upgrade URLs, and cap per-socket buffering at 2,000 pending messages and 1 MB of outbound backpressure.
- Proxy trust (`trustProxy`) accepts forwarded headers only from loopback or private proxy hops. Setting `TRUST_CLOUDFLARE_PROXY=true` reads a validated `CF-Connecting-IP` header only when the direct socket peer is a trusted proxy.
- Optional Cloudflare Turnstile verification (`TURNSTILE_SECRET` + `TURNSTILE_HOSTNAMES`) gates signup (`action="signup"`), login (`action="login"`), and unauthenticated match questions (`action="ask"`) fail-closed via Cloudflare Siteverify. Production config rejects `localhost` or `127.0.0.1` in `TURNSTILE_HOSTNAMES`.
- Optional Cloudflare Access verification (`CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`) validates `Cf-Access-Jwt-Assertion` (`RS256` via team JWKS) on admin endpoints.

## Environment variables

See [.env.example](./.env.example) for defaults and formatting.

| Variable | Purpose |
| --- | --- |
| `PORT`, `HOST`, `INSTANCE_ID` | Listen address and node identifier (`FLY_MACHINE_ID` overrides `INSTANCE_ID` on Fly.io) |
| `DATABASE_URL` | PostgreSQL 16 connection string |
| `TEST_DATABASE_URL` | Separate disposable PostgreSQL database for contract tests (`krikbuzz_test`) |
| `REDIS_URL` | Optional in single-instance dev; required for multi-instance fan-out and Fly replicas |
| `JWT_SECRET` | Secret for `HS256` Bearer tokens (at least 32 characters in production, non-placeholder) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Seeded referee account (production forbids `admin@krikbuzz.local` and weak defaults) |
| `WEB_ORIGIN` | Comma-separated origin allowlist for HTTP CORS and WebSocket upgrades |
| `SIM_ENABLED`, `SIM_INTERVAL_MS`, `SIM_SEED`, `DEMO_OVERS` | Demo simulator settings (delivery interval clamped to 200 to 3000 ms) |
| `LLM_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_MODEL_FAST` | AI provider mode (`gemini` or `fake`) and model names |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional Web Push VAPID keys (`npx web-push generate-vapid-keys`) |
| `TRUST_CLOUDFLARE_PROXY` | Set `true` behind Cloudflare to read `CF-Connecting-IP` from trusted proxy hops |
| `TURNSTILE_SECRET`, `TURNSTILE_HOSTNAMES` | Optional Cloudflare Turnstile secret and comma-separated allowed frontend hostnames |
| `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` | Optional Cloudflare Access team hostname (`*.cloudflareaccess.com`) and audience tag for admin routes |

## HTTP and WebSocket API

All API errors return JSON with `{ "error": "<code>", "message": "<text>" }`.

- `GET /api/health` returns `{"status":"ok"}`.
- `GET /api/ready` checks PostgreSQL and Redis readiness, returning `503` when either is unavailable.
- `GET /api/health/details` reports instance ID, bus mode, leader state, local WebSocket count, LLM provider, and DB status.
- `POST /api/auth/signup` with `{email, password, name}` returns `201 {token, user}`.
- `POST /api/auth/login` with `{email, password}` returns `200 {token, user}`.
- `GET /api/auth/me` (auth) returns the current user from PostgreSQL.
- `GET /api/matches` returns `{"matches":[...]}`.
- `GET /api/matches/:id` returns match detail, full scorecard, crease state, and active `predictionWindow`.
- `GET /api/matches/:id/balls?since=<seq>&limit=<n>` returns balls with `seq > since` in ascending order (capped at 2,000 per request).
- `GET /api/matches/:id/summaries` returns 3-highlight innings summaries.
- `POST /api/matches/:id/predictions` (auth) with `{innings, over, bucket}` accepts `"0-5"`, `"6-10"`, or `"11+"`. Overs are 0-based everywhere (ball `4.3` is `over: 4, ball: 3`, and predicting the 5th over uses `over: 4`). Picks lock on the first delivery of that over, including wides and no-balls. Exact picks earn 10 points; adjacent buckets earn 3 points.
- `GET /api/matches/:id/predictions/me` (auth) returns the signed-in user's predictions for the active cycle.
- `GET /api/matches/:id/leaderboard` returns `{"leaderboard":[...], "me": ... | null}`.
- `GET /api/matches/:id/chat?limit=<n>` returns recent chat messages (up to 100).
- `POST /api/matches/:id/chat` (auth) with `{text}` returns `201 {message}`, `429` with `Retry-After` above 5 messages per 10 s, or `422` when blocked by moderation.
- `POST /api/matches/:id/ask` with `{question}` returns `{"answer":"...", "grounded": true|false, "asOfSeq": n}`.
- `POST /api/matches/:id/simulate` (admin) accepts `{action: "step"|"speed"|"pause"|"resume"|"new_cycle", count?, intervalMs?, force?}`.
- `GET /api/admin/stats` (admin) returns instance, aggregate connection, and simulator status.
- `GET /api/push/vapid-key`, `POST /api/push/subscribe`, `DELETE /api/push/subscribe` manage wicket push subscriptions.
- `WS /ws?matchId=<id>&since=<seq>` sends `{"type":"hello", ...}`, replays missed balls in ascending order, and then streams live messages. Only `type: "ball"` frames carry a top-level `seq` field.

## Testing and verification

```bash
npm run build            # Build shared, server, and web (including PWA service worker)
npm run typecheck        # Type-check all three workspaces
npm run lint             # ESLint across the repository
npm test                 # Unit tests (shared, server, security, web)
npm run test:contract    # Integration tests against disposable TEST_DATABASE_URL
npm run test:e2e         # Compiled server + SPA in headless Chrome against disposable Docker Postgres/Redis
npx tsx scripts/contract-check.ts
npx tsx scripts/loadtest.ts --url ws://localhost:8080 --clients 50 --duration 20
```

Warning: `npm run test:contract` truncates its tables before running. Point `TEST_DATABASE_URL` only at a disposable database. `npm run test:e2e` requires a completed build, Docker, and local Chrome (set `E2E_CHROME_CHANNEL=msedge` to use Edge or `E2E_PORT` to override port `18945`).

## Measured load-test and failover results

These measurements were recorded locally against `docker-compose.scale.yml` (two Node 22 API containers, Nginx 1.27, PostgreSQL 16, and Redis 7 on Windows Docker Desktop):

| Scenario | Full-Fanout Balls | Spread (p50 / p95 / max) | Missed Seqs | Duplicates | Reconnect Replay (10 clients, 10 s offline) | Result |
| --- | --- | --- | --- | --- | --- | --- |
| Single instance (`dev:server`), 50 clients | 8 | 4 ms / 10 ms / 10 ms | 0 | 0 | 0/10 failures | PASS |
| 2 instances + Nginx + Redis, 50 clients | 7 | 6 ms / 7 ms / 7 ms | 0 | 0 | 0/10 failures | PASS |
| 2 instances + Nginx + Redis, 500 clients | 7 | 40 ms / 43 ms / 43 ms | 0 | 0 | 0/10 failures | PASS |

Leader failover check (`docker-compose.scale.yml`): stopping `api1` while active at `seq = 145` let `api2` acquire `kb:leader:sim` within 13 s, rebuild simulator state from PostgreSQL, and emit balls `146..162` contiguously with zero gaps or duplicates.

## Design and accessibility

Open `/` for the live simulated match centre, `/matches` for the match list, or `/m/:id` for a specific match. Predictions, fan chat, and Ask Krikbuzz share the match URL (`?view=predict`, `?view=chat`, `?view=ask`) so switching views keeps the WebSocket connection open.

The interface ships both daylight and night themes using verified WCAG AA contrast pairs from [DESIGN.md](./DESIGN.md), including `#0c1224` on `#faf8f1` (17.53:1) in daylight and `#fff9ec` on `#0b1225` (17.75:1) at night. Tabs support arrow keys, `Home`, and `End`; ball outcomes pair text with color so status never depends on hue alone; live announcements stay separate from decorative artwork.

Animations honor `prefers-reduced-motion: reduce`. On narrow screens, view navigation moves to a bottom bar paired with a compact scoreboard so typing areas stay reachable.
