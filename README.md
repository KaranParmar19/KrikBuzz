# Krikbuzz Live

**Live deployment:** [https://krikbuzz-rgp7.onrender.com](https://krikbuzz-rgp7.onrender.com)
**Interactive repository diagram:** [https://gitdiagram.com/KaranParmar19/KrikBuzz](https://gitdiagram.com/KaranParmar19/KrikBuzz)

Krikbuzz Live is a real-time cricket score platform and match centre built as a full-stack TypeScript monorepo. It streams live international, franchise league, and domestic state cricket with ball-by-ball commentary, Gemini-backed match Q&A, live fan chat, Google OAuth sign-in, and a dedicated multi-node WebSocket practice sandbox for stress-testing gap-free delivery replay and leader failover.

- Distributed system design: [ARCHITECTURE.md](./ARCHITECTURE.md)
- Production deployment (Render, Neon, Fly.io): [DEPLOY.md](./DEPLOY.md)
- Visual tokens, contrast ratios, and layout rules: [DESIGN.md](./DESIGN.md)
- Local multi-instance walkthrough: [DEMO.md](./DEMO.md)

---

## Live Product Tour

All screenshots below were captured directly from the live production deployment at [krikbuzz-rgp7.onrender.com](https://krikbuzz-rgp7.onrender.com).

### Home Stage and Featured Match Switcher (Daylight and Obsidian Dark)

The home page opens on a full-bleed match stage paired with a six-slot featured switcher. International and franchise league fixtures take priority automatically, followed by a broadsheet score directory grouped by format (International, T20 & Leagues, Domestic & State), host country, tournament, and state division (such as Vijay Hazare Trophy Elite Groups A to D and Plate Final). A right-edge theme tab switches between Daylight (`#faf8f1`) and Obsidian Dark (`#050505`) with a circular View Transitions reveal.

| Daylight Theme | Obsidian Dark Theme |
| :---: | :---: |
| ![Krikbuzz Live home page in daylight mode showing Australia 228/10 vs New Zealand 109/3* in the 3rd Test alongside the six-slot featured live match switcher](docs/screenshots/home-light.png) | ![Krikbuzz Live home page in obsidian dark mode showing Australia 228/10 vs New Zealand 109/3* and the active featured live match list](docs/screenshots/home-dark.png) |

### Live Ball-by-Ball Commentary and Grounded Gemini Q&A

Opening any live fixture displays active crease batters, active bowlers, current run rate, `THIS OVER` ball pips, full scorecards, partnerships, session notes, real-time fan chat, and Ask Krikbuzz. Navigation tracks whichever live match the fan is watching so switching between Ball-by-Ball, Scorecard, Fan Chat, and Ask Krikbuzz stays locked to that match.

| Live Ball-by-Ball Match View | Ask Krikbuzz (Gemini 3.5 Flash Lite) |
| :---: | :---: |
| ![Live match view for Australia vs New Zealand at the Melbourne Cricket Ground showing current bowling and batting splits, This Over pips, and ball-by-ball commentary](docs/screenshots/live-match.png) | ![Ask Krikbuzz tab answering Who is batting right now with R Ravindra 23* (46) and MD Rae 5* (17) grounded in the live scorecard](docs/screenshots/ask-ai.png) |

---

## System Architecture and Repository Workflow

The workflow below reflects the live codebase structure verified via [GitDiagram](https://gitdiagram.com/KaranParmar19/KrikBuzz) across all three workspaces (`packages/shared`, `apps/server`, and `apps/web`).

```mermaid
flowchart TB
    Fan["Cricket Fan (Browser / PWA)"]

    subgraph Web["Frontend PWA (apps/web - React 18 + Vite 6)"]
        Router["App Shell & Router (App.tsx, Header.tsx)"]
        Home["Match Directory (MatchListPage.tsx)"]
        LivePage["Live Match View (LiveMatchPage.tsx)"]
        Centre["Practice Match Centre (MatchCentrePage.tsx)"]
        ApiClient["REST Client (lib/api.ts)"]
        WsClient["Reconnect WS Client (lib/live.ts)"]
        Offline["Offline Snapshot Cache (lib/offline.ts)"]
    end

    subgraph Server["Backend API & Realtime Core (apps/server - Fastify 5 + ws)"]
        Entry["Server Entry & Config (index.ts, config.ts)"]
        HttpApi["HTTP Routes & Error Handling (app.ts)"]
        Auth["Auth & Google OIDC JWKS (auth/service.ts, auth/google.ts)"]
        Sec["Cloudflare & IP Security (security/)"]
        Feed["Live Cricket Aggregator (feeds/liveCricket.ts)"]
        WsHub["WebSocket Hub & Ring Buffer (realtime/hub.ts)"]
        Sim["Leader-Elected Match Engine (sim/runner.ts, engine.ts)"]
        Ai["Gemini 3.5 Client, Q&A & Moderation (ai/)"]
        Features["Predictions, Chat & Push Services"]
    end

    subgraph External["External Feeds, AI & Storage"]
        ESPN["ESPN Public Cricket Feeds (RSS, Header, Summary, Play-by-Play)"]
        Gemini["Google Gemini 3.5 Flash Lite"]
        GoogleJwks["Google OIDC JWKS"]
        PG[("PostgreSQL 16 (Neon / Docker)")]
        Redis[("Redis 7 (Pub/Sub, Leader Lease, Lua Rate Limits)")]
    end

    Fan --> Router
    Router --> Home
    Router --> LivePage
    Router --> Centre
    Home --> ApiClient
    LivePage --> ApiClient
    LivePage --> WsClient
    Centre --> ApiClient
    Centre --> WsClient
    Centre --> Offline

    ApiClient --> HttpApi
    WsClient --> WsHub
    Entry --> HttpApi
    HttpApi --> Auth
    HttpApi --> Sec
    HttpApi --> Feed
    HttpApi --> Features
    HttpApi --> Ai

    Auth --> GoogleJwks
    Feed --> ESPN
    Ai --> Gemini
    Sim --> PG
    Sim --> WsHub
    Features --> PG
    WsHub --> Redis
    HttpApi --> Redis
```

### Live Match Data and WebSocket Replay Flow

```mermaid
sequenceDiagram
    participant Client as Browser (React PWA)
    participant API as Fastify API + WS Hub
    participant ESPN as ESPN Cricket JSON/RSS
    participant Gemini as Gemini 3.5 Flash Lite
    participant DB as PostgreSQL 16

    Client->>API: GET /api/live-scores
    API->>ESPN: Fetch RSS + Header JSON (cached 30s)
    API->>API: Classify format, country, state group & verify crest URLs
    API-->>Client: Structured live fixtures

    Client->>API: GET /api/live-scores/:id
    API->>ESPN: Parallel Summary + Play-by-Play fetch (cached 25s)
    API-->>Client: Scoreboard, crease split, This Over pips, recent balls

    Client->>API: POST /api/live-scores/:id/ask {question}
    API->>Gemini: Strict JSON schema + LIVE_MATCH_JSON context
    Gemini-->>API: Grounded answer (or refusal if outside match data)
    API-->>Client: {answer, grounded}

    Client->>API: WS /ws?matchId=demo&since=142
    API->>DB: Replay balls with seq > 142 (or serve from 2,000-ball ring)
    API-->>Client: Ordered replay + live fan-out with zero gaps
```

---

## Core Capabilities

### Live International, League, and State Cricket
- Aggregates ESPN's public RSS wire, Scoreboard Header JSON, Match Summary JSON, and Play-by-Play JSON with server-side caching (`30 s` feed TTL, `25 s` detail TTL).
- Classifies every match automatically into International, Women's, T20 & Leagues, and Domestic & State tiers, extracting host nation and tournament division labels (`3rd Test`, `14th Match (D/N)`, `Elite, Group A` to `D`, `Plate Final`, `Group A/B`).
- Validates international and league crest URLs server-side with a cached `HEAD` check and omits missing domestic state crest URLs so the browser console stays free of `404` image errors.

### Grounded Match Q&A (Google Gemini 3.5 Flash Lite)
- Answers questions on live international and domestic matches (`POST /api/live-scores/:id/ask`) as well as practice rooms (`POST /api/matches/:id/ask`) using `gemini-3.5-flash-lite` with `thinkingLevel: "MINIMAL"` (~1.3 s structured JSON latency) and Web Speech voice input (`en-IN`).
- Grounds every answer in `LIVE_MATCH_JSON` (active batters, active bowlers, full scorecard, partnerships, session notes, and the 15 most recent deliveries). Out-of-scope questions return a clear refusal instead of guessing.
- Keeps background simulated demo ticks on deterministic cricket templates so the Gemini quota stays reserved for real user questions and chat moderation.

### Authentication, Security, and Abuse Controls
- **Google OAuth (OIDC):** Verifies Google Identity Services `RS256` ID tokens server-side against `https://www.googleapis.com/oauth2/v3/certs` using `jose`, checking signature, issuer, audience (`GOOGLE_CLIENT_ID`), expiry, and `email_verified === true`.
- **Session JWTs and Role Checks:** Uses `HS256` tokens with strict `iss` (`krikbuzz-live`) and `aud` (`krikbuzz-api`) validation. Admin routes (`/api/matches/:id/simulate`, `/api/admin/stats`) re-query PostgreSQL for the user's current role on every request so revoked admins lose access immediately.
- **Credential Hardening:** Login runs constant-latency bcrypt comparison (`verifyPasswordTimingSafe`) to avoid email-enumeration timing leaks, backed by three-tier sliding-window rate limits (per IP, per IP and email, and per email).
- **Atomic Rate Limiting and Proxy Trust:** Uses an atomic Redis Lua script (`EVAL`) with a bounded in-memory fallback. Proxy headers are trusted only from loopback or private hops, with optional `TRUST_CLOUDFLARE_PROXY=true`, Cloudflare Turnstile Siteverify (`TURNSTILE_SECRET` + `TURNSTILE_HOSTNAMES`), and Cloudflare Access `RS256` JWKS verification (`CF_ACCESS_TEAM_DOMAIN` + `CF_ACCESS_AUD`).
- **WebSocket and Web Push Guards:** WebSocket upgrades verify the `Origin` header against `WEB_ORIGIN` and cap per-socket backpressure at 2,000 queued messages / 1 MB. Push endpoints allow public `https://` targets only (blocking loopback, RFC1918, IPv6 ULA/link-local, and cloud metadata IPs).

### Multi-Node Realtime Engine and Demo Sandbox
- Standard visitors see live cricket only. Signing in with a test account (`demo@krikbuzz.local` in dev, or the configured admin account) opens the **Demo Lab** (`/m/demo`, `/m/ind-sa`, `/m/mi-csk`) for live WebSocket testing, over predictions (`0-5`, `6-10`, `11+`), leaderboards, win-probability graphs, and referee simulation controls.
- Single-writer architecture: one API node holds Redis lease `kb:leader:sim` (`SET NX PX 10000`, renewed every `3 s`), commits each ball and over-scoring update inside one PostgreSQL transaction, then publishes to Redis pub/sub for fan-out across all instances.
- Offline PWA recovery: Workbox `injectManifest` caches the app shell, fonts, and artwork while `localStorage` stores the latest match snapshot so reconnecting clients resume cleanly via `since=<lastSeq>`.

---

## Feature Status

Every feature below reflects current live behavior on [krikbuzz-rgp7.onrender.com](https://krikbuzz-rgp7.onrender.com) and local Docker setups:

| Feature | Status | Notes |
| --- | --- | --- |
| Live world cricket scores (RSS + Header + Summary + Play-by-Play) | Live in production | 29 active fixtures grouped by International, Leagues, and State divisions with cached 404 crest filtering |
| Live ball-by-ball commentary, crease split, `This Over` pips, full scorecards | Live in production | Real ESPN play-by-play deliveries, partnerships, and session notes synced across tabs |
| Ask Krikbuzz (Gemini 3.5 Flash Lite + deterministic fallback + voice input) | Live in production | Grounded in `LIVE_MATCH_JSON`; refuses out-of-scope questions; voice input uses browser Web Speech API (`en-IN`) |
| Google OAuth Sign-In (`POST /api/auth/google`) + Email/Password JWT auth | Live in production | RS256 Google OIDC JWKS verification via `jose`; constant-latency bcrypt login |
| Live fan chat with sliding-window rate limiting and moderation | Live in production | 5 messages / 10 s limit, local English/Hinglish lexicon + Gemini classifier |
| Over predictions (`0-5`, `6-10`, `11+`), live leaderboard, and `/m/demo` WebSocket centre | Live in production | Direct **Predictions** tab in the main navbar for every visitor; `FOR SHARE` over-lock and unique-index double-pick prevention |
| Grounded Gemini ball-by-ball commentary and innings summaries on `/m/demo` | Live in production | Viewer-gated (`active viewers > 0`) so judges see live LLM commentary while idle simulator runs cost zero quota |
| Daylight and Obsidian Dark themes (`ThemeTab`) + `GlideNavbar` + PWA offline shell | Live in production | Verified WCAG AA contrast (`17.53:1` light, `19.53:1` dark, `3.82:1` dark border) and `prefers-reduced-motion` support |
| Multi-instance Redis pub/sub fan-out and leader failover | Verified locally (`docker-compose.scale.yml`) | Render free deployment runs 1 instance (`busMode=memory`); add `REDIS_URL` to scale horizontally |
| Cloudflare Turnstile, Cloudflare Access JWKS, Web Push VAPID alerts | Implemented, opt-in via env vars | Activate automatically when `TURNSTILE_SECRET`, `CF_ACCESS_*`, or `VAPID_*` keys are configured |

---

## AI Usage Log

This project uses AI both as a development assistant during engineering and as a grounded runtime feature inside the application.

### How AI was used during development
- **Architecture and backend hardening:** Used AI coding assistance (Antigravity / Gemini) to scaffold initial Drizzle schemas, refactor Fastify routes, audit authorization and Cloudflare security controls (timing-safe login, atomic Redis Lua rate limits, Web Push SSRF guards, WebSocket origin validation), and add Google OIDC JWKS verification.
- **Frontend redesign and accessibility passes:** Used AI assistance with explicit `antislop`, `antislop-human`, and `antislop-copywriting` review loops to replace card-heavy layouts with an asymmetric broadsheet directory, port Framer `GlideNavbar` and `ThemeTab` components natively into React + CSS Modules, and remove robotic copy.
- **Human verification and debugging:** Every generated change was verified against real builds, automated checks, and live traffic. Manual diagnosis and live verification caught and resolved real production issues including ESPN domestic logo `404` responses, deprecated `gemini-2.5-flash` `404` errors on new API keys (migrated to `gemini-3.5-flash-lite` with `thinkingLevel: "MINIMAL"`), background simulator Gemini quota exhaustion (`429`), dark-mode border contrast failure (`2.61:1` caught by `contrast-check.py`, raised to `3.82:1`), and Neon Postgres idle-disconnect error handling in `CommentaryBatcher`.

### How AI runs in the live product
- **Runtime model:** Google Gemini REST API (`gemini-3.5-flash-lite`) with strict JSON schema output (`responseMimeType: "application/json"`).
- **Grounding and guardrails:** Every Ask Krikbuzz call receives only the current match's `LIVE_MATCH_JSON` or computed scorecard facts and must return `{ answerable, answer }`. Background demo simulator ticks stay on deterministic cricket templates so real user queries never compete with idle simulation for API quota.

---

## Repository Layout

| Path | Responsibility |
| --- | --- |
| `packages/shared` | Shared TypeScript contracts, prediction bucket rules, scorecard calculator, and Zod request schemas |
| `apps/server` | Fastify 5 HTTP API, native `ws` hub, Drizzle ORM schema/migrations, ESPN live feed service, Gemini AI client, Google OIDC verifier, and security middleware |
| `apps/web` | React 18 + Vite 6 PWA, Framer-ported `GlideNavbar` and `ThemeTab`, broadsheet match directory, live ball-by-ball view, fan chat, Ask Krikbuzz, and referee console |
| `scripts` | Test DB bootstrap SQL, API/WS contract check (`contract-check.ts`), WebSocket load generator (`loadtest.ts`), and headless Chrome E2E suite (`e2e.mjs`) |
| `.github/workflows` | CI build/lint/test pipeline (`ci.yml`) and 14-minute `/api/health` uptime monitor (`health-ping.yml`) |
| `docs/screenshots` | Production screenshots embedded in this README |

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Runtime & Packaging** | Node 22, TypeScript 5, npm workspaces, multi-stage Alpine Docker image |
| **Backend** | Fastify 5, native `ws`, Drizzle ORM, PostgreSQL 16 (Neon in prod), Redis 7 (`ioredis`), `jose`, `bcryptjs`, `web-push`, Zod 4 |
| **Frontend** | React 18, Vite 6, React Router 7, TanStack Query 5, Zustand 5, Workbox PWA, self-hosted Barlow Condensed and Hind fonts |
| **AI & Identity** | Google Gemini REST API (`gemini-3.5-flash-lite`), Google Identity Services (OIDC), Web Speech API (`en-IN`) |
| **Hosting** | Render (single Docker container serving SPA + API + WS on port `8080`), Neon PostgreSQL 16, optional Fly.io (`fly.toml`) |

---

## Run Locally

Prerequisites: Node 22, npm, and Docker Desktop (PostgreSQL 16 on port `5433`, Redis 7 on port `6380`).

1. Start PostgreSQL and Redis:

```bash
docker compose up -d --wait
```

2. Install dependencies, build `@krikbuzz/shared`, and create the server environment file:

```bash
npm ci
npm run build --workspace=@krikbuzz/shared
cp .env.example apps/server/.env
```

On Windows PowerShell, use `Copy-Item .env.example apps/server/.env`. Add `GEMINI_API_KEY` and `GOOGLE_CLIENT_ID` in `apps/server/.env` to test Gemini Q&A and Google Sign-In locally (or leave both empty for deterministic Q&A and email/password auth).

3. Run the API and frontend dev servers in separate terminals:

```bash
npm run dev:server
npm run dev:web
```

- Frontend (Vite dev server proxying `/api` and `/ws`): `http://localhost:5173`
- Backend API and WebSocket server: `http://localhost:8080`

### Test Accounts

| Role | Email | Password | Environment & Access |
| --- | --- | --- | --- |
| Demo Fan | `demo@krikbuzz.local` | `demo-test-1234` | Live Render & local dev: predictions, leaderboard, fan chat, Demo Lab |
| Local Referee (Admin) | `admin@krikbuzz.local` | `change-me-admin-password-123` | Local dev only: full `/admin` referee controls (production uses your private `ADMIN_EMAIL`) |

Seeding runs only when an account does not yet exist. Production enforces unique admin credentials, a 32+ character `JWT_SECRET`, and an `https://` `WEB_ORIGIN`.

### Two-Instance Scaled Failover Demo

```bash
docker compose --env-file .env.example -p krikbuzz-demo -f docker-compose.scale.yml up -d --build --wait
```

Runs two identical API containers behind Nginx on `http://localhost:8080`. Stopping the leader container lets the surviving node claim `kb:leader:sim`, restore state from PostgreSQL, and continue emitting contiguous delivery sequences. Tear down with:

```bash
docker compose --env-file .env.example -p krikbuzz-demo -f docker-compose.scale.yml down
```

---

## Environment Variables

Full template in [.env.example](./.env.example).

| Variable | Purpose |
| --- | --- |
| `PORT`, `HOST`, `STATIC_DIR` | Listen address (`0.0.0.0:8080`) and built SPA directory (`/app/apps/web/dist` in Docker) |
| `DATABASE_URL` | PostgreSQL 16 connection URL (Neon or local Docker) |
| `REDIS_URL` | Optional for a single instance; required for multi-instance fan-out and Fly replicas |
| `JWT_SECRET` | Secret for `HS256` user tokens (32+ random characters in production) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | Seeded referee admin account (non-default email and 16+ char password required in production) |
| `WEB_ORIGIN` | Allowed `https://` origin(s) for CORS and WebSocket upgrades (auto-detects `RENDER_EXTERNAL_URL` on Render) |
| `GOOGLE_CLIENT_ID` | Optional Google OAuth Web Client ID for Continue with Google |
| `LLM_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_MODEL_FAST` | AI provider (`gemini` or `fake`) and model names (`gemini-3.5-flash-lite`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Optional Web Push VAPID keys (`npx web-push generate-vapid-keys`) |
| `TRUST_CLOUDFLARE_PROXY`, `TURNSTILE_SECRET`, `TURNSTILE_HOSTNAMES`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` | Optional Cloudflare proxy IP trust, Turnstile verification, and Zero Trust Access admin guard |

---

## HTTP and WebSocket API

All errors return `{ "error": "<code>", "message": "<text>" }`.

| Endpoint | Description |
| --- | --- |
| `GET /api/health`, `/api/ready`, `/api/health/details` | Liveness (no DB hit), PostgreSQL/Redis readiness (`503` on failure), and runtime telemetry |
| `GET /api/auth/providers` | Returns `{ googleClientId }` for conditional Google Sign-In rendering |
| `POST /api/auth/google` | Verifies Google OIDC ID token against Google JWKS and returns `{ token, user }` |
| `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me` | Email/password signup, timing-safe login, and authenticated profile lookup |
| `GET /api/live-scores`, `GET /api/live-scores/:id` | Classified live cricket fixtures and enriched detail (scorecard, crease split, `This Over`, ball-by-ball) |
| `POST /api/live-scores/:id/ask` | Grounded live match Q&A via Gemini 3.5 Flash Lite with deterministic fallback |
| `GET /api/matches`, `/api/matches/:id`, `/api/matches/:id/balls?since=` | Simulated match rooms, full scorecards, and ordered sequence history (capped at 2,000 balls) |
| `POST /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard` | Race-free over predictions (`0-5`, `6-10`, `11+`, 10 pts exact / 3 pts adjacent) and live rankings |
| `GET /api/matches/:id/chat`, `POST /api/matches/:id/chat` | Live fan chat with rate limiting (`5 msgs / 10 s`) and local + AI moderation |
| `POST /api/matches/:id/ask`, `GET /api/matches/:id/summaries` | Grounded practice-match Q&A and 3-highlight innings summaries |
| `POST /api/matches/:id/simulate`, `GET /api/admin/stats` | Admin-only referee controls (`step`, `speed`, `pause`, `resume`, `new_cycle`) and instance stats |
| `WS /ws?matchId=<id>&since=<seq>` | Sends `hello`, replays missed deliveries in ascending order, then streams live frames |

---

## Testing and Measured Performance

```bash
npm run build            # Build shared, server, and web PWA
npm run typecheck        # TypeScript checks across all workspaces
npm run lint             # ESLint across the repository
npm test                 # Unit and security tests (shared, server, web)
npm run test:contract    # Integration tests against disposable TEST_DATABASE_URL
npm run test:e2e         # Compiled server + SPA in headless Chrome
npx tsx scripts/loadtest.ts --url ws://localhost:8080 --clients 50 --duration 20
```

### Measured Load-Test and Failover Benchmarks

Recorded on both the live Render production deployment (`wss://krikbuzz-rgp7.onrender.com`) and locally against `docker-compose.scale.yml` (two Node 22 API containers, Nginx 1.27, PostgreSQL 16, and Redis 7 on Windows Docker Desktop):

| Scenario | Full-Fanout Balls | Spread (p50 / p95 / max) | Missed Seqs | Duplicates | Reconnect Replay | Result |
| --- | --- | --- | --- | --- | --- | --- |
| **Live Render (`wss://krikbuzz-rgp7.onrender.com`), 50 clients** | 6 | 22 ms / 28 ms / 28 ms | 0 | 0 | 0/5 failures (5 s offline) | PASS |
| Single instance (`dev:server`), 50 clients | 8 | 4 ms / 10 ms / 10 ms | 0 | 0 | 0/10 failures (10 s offline) | PASS |
| 2 instances + Nginx + Redis, 50 clients | 7 | 6 ms / 7 ms / 7 ms | 0 | 0 | 0/10 failures (10 s offline) | PASS |
| 2 instances + Nginx + Redis, 500 clients | 7 | 40 ms / 43 ms / 43 ms | 0 | 0 | 0/10 failures (10 s offline) | PASS |

**Leader failover check:** Stopping `api1` at `seq = 145` allowed `api2` to claim `kb:leader:sim` within 13 seconds, rebuild state from PostgreSQL, and emit balls `146..162` contiguously with zero gaps or duplicates.

---

## Accessibility and Visual System

- **Verified WCAG AA contrast** (computed via `contrast-check.py`): Daylight text `#0c1224` on `#faf8f1` (`17.53:1`), Daylight muted `#50576a` on `#faf8f1` (`6.79:1`), Obsidian Dark text `#fafafa` on `#050505` (`19.53:1`), Obsidian Dark muted `#a3a3a3` on `#050505` (`8.08:1`), and Dark interactive border `#6b6b6b` on `#050505` (`3.82:1`, passing WCAG 1.4.11 non-text contrast).
- **Keyboard and reduced-motion support:** All controls use native `<button>`/`<a>` elements with visible `:focus-visible` outlines, base-layer `cursor: pointer`, arrow-key tab navigation, mobile focus scroll-into-view, and `@media (prefers-reduced-motion: reduce)` fallbacks.
