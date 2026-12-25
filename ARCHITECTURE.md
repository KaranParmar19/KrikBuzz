# Krikbuzz Live Architecture

## Overview

```
Browser (React PWA) ──HTTP /api/*──┐            ┌── Postgres 16 (source of truth: users, balls,
                    ──WS /ws ──────┤  LB / Fly  │    predictions, chat, summaries, push subs)
                                   ├─ api-1 ────┤
                                   └─ api-2 ────┘── Redis 7 (pub/sub per match, leader lease,
                                                             rate limits, presence)
```

Every API instance is identical and runs Fastify (HTTP + static SPA in production), a native `ws` WebSocket hub, and a per-match replay ring buffer of the last 2,000 balls. Exactly **one** instance holds the Redis lease `kb:leader:sim` (`SET NX PX 10000`, renewed every 3 s via Lua compare-and-expire) and runs the ball simulator, prediction scoring triggers, AI commentary micro-batcher, innings summaries, and Web Push dispatch.

## Key Design Decisions

### 1. Single-writer, multi-node fan-out
- Ball creation runs inside a single Postgres transaction on the leader:
  1. `SELECT ... FROM matches WHERE id = $1 FOR UPDATE` (serializes with predictions).
  2. Increment `last_seq` and update `live_cycle`, `live_innings`, `live_over`, `live_over_started`.
  3. Insert the delivery row into `balls` with primary key `(match_id, seq)`.
  4. If the delivery completed an over (6th legal ball or innings end), score all pending `predictions` for that over inside the same transaction.
- **Publish only after commit**: after the transaction succeeds, the leader publishes the pre-serialized ball payload (including the full server-computed score snapshot) to Redis channel `kb:match:{id}`. Every instance, including the leader, receives it and fans it out to its local sockets.

### 2. Gap-free WebSocket reconnect & replay
When a client connects to `/ws?matchId=demo&since=<seq>`:
1. The server joins the socket to the match room in **buffering mode before** reading any replay data. Live pub/sub messages arriving during replay are appended to the socket's pending queue.
2. The server sends `{"type":"hello", ...}` (with no `seq` field so contract filters never confuse it with ball messages).
3. The server replays all balls with `seq > since` in ascending order:
   - From the in-memory ring buffer if `since` falls inside the buffered window (avoiding DB pressure during mass reconnect storms).
   - Otherwise streamed from Postgres in bounded chunks of 500 rows.
4. The server flushes the buffered live queue while skipping any `seq <= lastSent`, then switches the socket into live mode.
5. **Server-side gap healing**: if a room receives a pub/sub ball with `seq > lastSeq + 1`, it backfills the missing range from Postgres before broadcasting.
6. **Client-side safety**: the client deduplicates `seq <= lastSeq`, reconnects with `since=lastSeq` on any gap, backs off exponentially with jitter (0.5 s to 15 s), and resumes on `online` and `visibilitychange`.

### 3. Backpressure & message hygiene
- `perMessageDeflate: false` minimizes serialization CPU and tail latency.
- Heartbeat pings every 25 s terminate unresponsive sockets.
- Slow consumers with `ws.bufferedAmount > 1 MB` are terminated and catch up cleanly via `since` on reconnect.
- **Only `type: "ball"` messages carry a top-level `seq` field.** Commentary updates use `ballSeq`, chat uses `id`, and presence/leaderboard/over results omit `seq`.

### 4. Race-free predictions
- `POST /api/matches/:id/predictions` runs `SELECT live_* FROM matches WHERE id = $1 FOR SHARE` inside a transaction.
- The lock rule requires `(innings, over)` to be strictly ahead of the live match pointer (a later over, the same over with `live_over_started = false`, or innings 2 while innings 1 is active).
- When a match finishes its second innings, the live pointer advances to an empty `liveCycle + 1` so past overs stay permanently locked.
- A unique index `(match_id, cycle, innings, over, user_id)` guarantees one pick per fan per over even under concurrent retries (`23505` maps to HTTP 409 `already_predicted`).

### 5. Non-blocking, grounded AI
- **Commentary**: the ball is published immediately with `commentary: null`. A leader-only micro-batcher collects up to 4 balls (or 4 s) and calls Gemini once with a JSON schema. Every generated line is length-checked (<= 140 chars) and number-verified against that ball's data; failures or HTTP 429 trigger a 30 s backoff and fall back cleanly to a deterministic phrase bank.
- **Ask the match**: a deterministic Facts Engine computes the full scorecard, partnerships, fall of wickets, top scorer, best bowler, and prediction leaderboard from stored balls. Common intents are answered directly with zero LLM latency; open-ended questions call Gemini with strict JSON instructions and a post-check that rejects any answer containing a number not present in the fact sheet.
- **Chat moderation**: sliding-window rate limit (5 messages per 10 s per user and match, Redis ZSET with in-memory fallback) runs first, then an instant English/Hinglish local lexicon with leetspeak/repeat normalization, then a cached Gemini JSON classifier with a 2 s timeout (fails open after local check passes).

## Failure Modes

| Failure | Behavior |
| --- | --- |
| Leader API instance crashes | Redis lease expires within 10 s; the surviving instance acquires `kb:leader:sim`, rebuilds simulator state from Postgres for the current cycle, and resumes without duplicate `seq` values. |
| Redis pub/sub blip drops a ball | Room detects `seq > lastSeq + 1` and backfills missing deliveries from Postgres before broadcasting. |
| Gemini API 429 or timeout | Commentary backs off 30 s and uses deterministic templates; Ask falls back to deterministic intents or safe refusal; moderation fails open after local lexicon check. |
| Fan loses mobile network | PWA serves app shell + last cached scorecard and 120 balls from `localStorage`. On reconnect, WS replays every missed ball in order before resuming live updates. |

## Scaling to Millions of Concurrent Fans

To scale beyond two API nodes for peak Indian match traffic:
1. **Dedicated sharded WebSocket gateways**: partition fan sockets across gateway pods by `(matchId, shardId)` behind an edge load balancer (each pod holds 50k to 100k idle sockets with tuned `ulimit -n` and kernel buffers).
2. **Fan-out backbone**: replace single Redis pub/sub with NATS JetStream or a Redis Cluster relay tree (`leader -> regional relay -> gateway pods`) so the writer never pushes directly to hundreds of gateways.
3. **CDN-cached immutable history**: completed overs are immutable; cache `/api/matches/:id/balls?over=N` at the CDN edge (`Cache-Control: public, max-age=31536000, immutable`) so mass cold-starts and deep replays never touch Postgres.
4. **Write path isolation**: keep Postgres writes dedicated to the match writer pool with PgBouncer, move chat to a partitioned table or append-only stream, and shard leader leases per `matchId` when running many concurrent matches.
