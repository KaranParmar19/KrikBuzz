# Krikbuzz Live Architecture

Krikbuzz Live is a TypeScript monorepo (`packages/shared`, `apps/server`, `apps/web`) packaged into a single Node 22 Alpine Docker image. One HTTP/WebSocket origin serves the React PWA, REST endpoints, live ESPN cricket aggregation, Gemini Q&A, Google OIDC verification, and the multi-node WebSocket hub.

---

## 1. System Architecture Diagram

```mermaid
flowchart TB
    Browser["Browser / Installed PWA (React 18 + Vite 6 + Workbox)"]

    subgraph Edge["Ingress (Render HTTPS / Nginx / Fly.io)"]
        Proxy["TLS Termination & Reverse Proxy"]
    end

    subgraph Cluster["Stateless API + WS Instances (apps/server - Fastify 5 + ws)"]
        API1["API Node 1 (Leader via Redis Lease or Single Instance)"]
        API2["API Node 2 (Follower - Horizontal Scale)"]
    end

    subgraph Services["External Services"]
        ESPN["ESPN Public Cricket APIs (RSS, Header, Summary, Play-by-Play)"]
        Gemini["Google Gemini 3.5 Flash Lite (Structured JSON)"]
        GoogleOIDC["Google OIDC JWKS (oauth2/v3/certs)"]
    end

    subgraph Data["State & Coordination"]
        PG[("PostgreSQL 16 (Neon / Docker) - Source of Truth")]
        Redis[("Redis 7 - Pub/Sub, Leader Lease, Lua Rate Limits, Presence")]
    end

    Browser -- "HTTPS /api/* & WSS /ws?matchId=&since=" --> Proxy
    Proxy --> API1
    Proxy --> API2

    API1 --> PG
    API2 --> PG
    API1 <--> Redis
    API2 <--> Redis

    API1 --> ESPN
    API2 --> ESPN
    API1 --> Gemini
    API2 --> Gemini
    API1 --> GoogleOIDC
    API2 --> GoogleOIDC
```

### Runtime Modes
- **Single-instance cloud mode (current Render + Neon deployment):** `REDIS_URL` is optional. When omitted, the server runs with an in-process `MemoryBus`, bounded in-memory sliding-window rate limiter, and single-node leader state while persisting all accounts, matches, deliveries, predictions, chat, and summaries in Neon PostgreSQL 16.
- **Multi-instance HA mode (`docker-compose.scale.yml` / Fly.io):** Every API node is identical. Exactly one node holds the Redis lease `kb:leader:sim` (`SET NX PX 10000`, renewed every `3 s` via Lua compare-and-expire) and drives the match simulator, over scoring, commentary batching, innings summaries, and wicket push notifications.

---

## 2. Data Model

### Entity-Relationship Diagram (PostgreSQL 16)

```mermaid
erDiagram
    users ||--o{ predictions : submits
    users ||--o{ chat_messages : posts
    users ||--o{ push_subscriptions : owns
    matches ||--o{ balls : records
    matches ||--o{ predictions : scopes
    matches ||--o{ chat_messages : scopes
    matches ||--o{ innings_summaries : summarizes
    matches ||--o{ push_subscriptions : targets

    users {
        uuid id PK
        text email UK
        text password_hash
        text name
        user_role role
        timestamptz created_at
    }

    matches {
        text id PK
        text title
        text team_a
        text team_b
        integer format_overs
        text status
        boolean is_simulated
        jsonb config
        integer live_cycle
        smallint live_innings
        smallint live_over
        boolean live_over_started
        bigint last_seq
        timestamptz created_at
    }

    balls {
        text match_id PK,FK
        bigint seq PK
        integer cycle
        smallint innings
        smallint over
        smallint ball
        boolean legal
        text batter
        text non_striker
        text bowler
        smallint bat_runs
        smallint extras
        text extra_type
        text wicket_kind
        text player_out
        text fielder
        boolean free_hit
        jsonb score
        text commentary
        text commentary_source
        timestamptz created_at
    }

    predictions {
        bigserial id PK
        text match_id FK
        integer cycle
        smallint innings
        smallint over
        uuid user_id FK
        text bucket
        integer points
        timestamptz scored_at
        timestamptz created_at
    }

    chat_messages {
        bigserial id PK
        text match_id FK
        uuid user_id FK
        text text
        timestamptz created_at
    }

    innings_summaries {
        text match_id PK,FK
        integer cycle PK
        smallint innings PK
        text headline
        jsonb highlights
        text source
        timestamptz created_at
    }

    push_subscriptions {
        bigserial id PK
        uuid user_id FK
        text match_id FK
        text endpoint UK
        text p256dh
        text auth
        timestamptz created_at
    }
```

### PostgreSQL Constraints, Indexes, and Locking

| Table | Primary Key / Unique Indexes | Consistency Guarantee |
| --- | --- | --- |
| `users` | PK `(id)`, Unique `(email)` | Supports both email/password and Google OIDC accounts; Google sign-ups receive a 32-byte random bcrypt hash so password login stays disabled until set |
| `matches` | PK `(id)` | Serialized with `SELECT ... FOR UPDATE` on ball writes and `SELECT ... FOR SHARE` on prediction locks |
| `balls` | PK `(match_id, seq)`, Index `(match_id, cycle, innings, over)` | Strictly contiguous `seq` per match; immutable once committed; `score` JSONB stores the exact server-computed snapshot |
| `predictions` | PK `(id)`, Unique `(match_id, cycle, innings, over, user_id)`, Index `(match_id, points)` | Prevents duplicate picks per fan per over under concurrent retries (`23505` -> HTTP `409`) |
| `chat_messages` | PK `(id)`, Index `(match_id, id DESC)` | Powers both practice rooms (`demo`) and live external match chat rooms (`live-<espnId>`) |
| `innings_summaries` | PK `(match_id, cycle, innings)` | Upserted once per completed innings |
| `push_subscriptions` | PK `(id)`, Unique `(endpoint)` | Public `https://` endpoints only (SSRF-filtered); owner-checked on update and delete |

Startup migrations acquire PostgreSQL session advisory lock `pg_advisory_lock(88421001)` so concurrent multi-instance boots never race on `CREATE TYPE` or `CREATE TABLE`.

### Redis Keyspace (Multi-Instance Mode)

| Key / Channel | Mechanism | Purpose |
| --- | --- | --- |
| `kb:leader:sim` | `SET NX PX 10000` + Lua renew every `3 s` | Elects a single simulator and scoring writer across nodes |
| `kb:match:{id}` | Pub/Sub channel | Fans out committed balls, commentary updates, chat messages, and over results |
| `kb:rl:{scope}` | Atomic Lua sliding window (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD` + `PEXPIRE`) | Race-free rate limits for auth, chat, and Ask Krikbuzz |
| `kb:presence:{id}` | Hash / TTL heartbeats | Aggregates concurrent viewer counts across API instances |

---

## 3. Core Engineering Mechanics

### Single-Writer Commit Before Publish
1. Leader opens a PostgreSQL transaction and locks the match row (`SELECT ... FROM matches WHERE id = $1 FOR UPDATE`).
2. Increments `last_seq`, updates `(live_cycle, live_innings, live_over, live_over_started)`, and inserts the delivery into `balls`.
3. If the delivery completes an over (6th legal ball or innings end), scores all pending `predictions` for that over inside the same transaction.
4. Publishes the serialized ball payload to Redis (`kb:match:{id}`) only after PostgreSQL commits.

### Gap-Free WebSocket Reconnect and Replay
1. When a client connects to `/ws?matchId=<id>&since=<seq>`, the hub joins the socket to the room in **buffering mode before** reading replay data.
2. The server sends `{"type":"hello", ...}` (omitting `seq` so only `type: "ball"` frames carry a top-level `seq`).
3. Replays balls with `seq > since` in ascending order from the 2,000-ball in-memory ring buffer when possible, or streams bounded 500-row chunks from PostgreSQL.
4. Flushes buffered live frames skipping `seq <= lastSent`, then switches to live delivery.
5. `perMessageDeflate: false` cuts CPU overhead; slow sockets exceeding `1 MB` outbound buffer or `2,000` queued frames are closed cleanly and recover via `since` on reconnect.

### Grounded AI and Live Feed Enrichment
- **Live ESPN Pipeline (`apps/server/src/feeds/liveCricket.ts`):** Combines ESPN RSS (`30 s` cache), Scoreboard Header JSON, Match Summary JSON, and Play-by-Play JSON (`25 s` cache). Classifies every match by format, host country, and division label (`Elite, Group A` to `D`, `Plate Final`, `3rd Test`). Domestic state crests are omitted and international/league crests are validated once via cached server-side `HEAD` checks so browsers log zero `404` errors.
- **Gemini 3.5 Flash Lite Q&A (`apps/server/src/ai/gemini.ts`):** Uses `responseMimeType: "application/json"`, strict `responseSchema`, and `thinkingConfig: { thinkingLevel: "MINIMAL" }` (~1.3 s latency). Every answer is grounded strictly in `LIVE_MATCH_JSON` or computed scorecard facts, with deterministic fallbacks if the API key is absent or rate-limited.

---

## 4. Architecture Trade-Offs

| Decision | Why We Chose It | Trade-Off Accepted | Next Step at Scale |
| --- | --- | --- | --- |
| **Single Docker image serving SPA + Fastify + WS** | One HTTPS origin eliminates cross-origin cookie/CORS issues, simplifies Render/Fly deploys, and matches `vite-plugin-pwa` scope | Frontend deploys rebuild the container image (~20 s) instead of CDN-only static deploys | Split `apps/web/dist` onto Cloudflare Pages / CDN while keeping Fastify + WS on regional compute |
| **ESPN public JSON/RSS with server-side TTL cache** | Real live international, league, and domestic state scorecards + play-by-play with zero paid API dependency | Polling refresh cadence (`20-30 s`) rather than sub-second push from an official licensed data feed | Swap `LiveCricketFeedService` adapter for a licensed Sportradar / Opta push stream keeping the same `LiveExternalMatchDetail` contract |
| **PostgreSQL write-first + Redis Pub/Sub** | Simple, ACID-safe ordering (`(match_id, seq)` PK) and atomic prediction scoring without operating Kafka | Single Postgres writer and Redis Pub/Sub fan-out cap out around tens of thousands of sockets per cluster | Move fan-out to NATS JetStream or sharded WS gateway pods + Redis Cluster relay tree; cache immutable completed overs at CDN edge |
| **Optional Redis (`MemoryBus` fallback)** | Lets single-node deployments (Render free tier + Neon) run cleanly at \$0 without a managed Redis subscription | Rate limits and pub/sub are in-process when `REDIS_URL` is unset (no horizontal multi-node sync) | Attach managed Redis (Upstash / Fly Redis) via `REDIS_URL` with zero code changes |
| **Google OIDC ID Token JWKS verification (`jose`)** | Zero OAuth client secret to store, zero server-side redirect/session store, works cleanly with stateless JWT Bearer auth | Requires browser third-party Google Identity script on `/login` and `/signup` | Add Authorization Code + PKCE flow with HttpOnly refresh cookies if strict cookie-only auth is required |
| **Background demo ticks on templates (not Gemini)** | Reserves 100% of Gemini API quota for real user Ask Krikbuzz questions and chat moderation | Demo sandbox ball lines use a deterministic cricket phrase bank instead of live LLM generation | Enable per-viewer-gated LLM commentary only when active WebSocket viewers > 0 on a paid Gemini tier |

---

## 5. Failure Modes

| Failure | Observed / Designed Behavior |
| --- | --- |
| **Leader API instance crashes** | Redis lease expires within 10 s; surviving node claims `kb:leader:sim`, rebuilds simulator state from PostgreSQL, and continues emitting contiguous `seq` numbers (verified locally: 13 s failover, zero gaps). |
| **Neon Postgres idle disconnect / restart** | `pool.on('error')` prevents unhandled pool crashes; `CommentaryBatcher.flush()` catches transient DB write errors and logs warnings without terminating the process. |
| **Gemini HTTP 429 or timeout** | Ask Krikbuzz falls back cleanly to deterministic scorecard answers; chat moderation fails open after the synchronous English/Hinglish local lexicon check passes. |
| **ESPN endpoint timeout or missing team crest** | Feed service serves the last cached snapshot marked `stale: true`; cached `HEAD` checks strip missing crest URLs before responding to clients. |
| **Fan loses mobile network** | PWA serves app shell + cached last scorecard and balls from `localStorage`. On reconnect, WebSocket replays missed balls in ascending `seq` order before resuming live frames. |
