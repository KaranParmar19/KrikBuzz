# Publish Krikbuzz Live

Use the existing Fly.io configuration for a single HTTPS origin serving React, Fastify, the service worker and WebSockets. The app runs a simulated match. The [local demo](DEMO.md) is for rehearsals only.

## Prepare the environment

1. Choose a unique Fly app name and an organization you control. Review hosting costs for two always-on Machines, PostgreSQL and Redis. The default region in `fly.toml` is Mumbai.
2. Provision a dedicated PostgreSQL database and a dedicated Redis service near the app. Use private networking or provider-verified TLS connections. The database user needs permission to run the startup migrations. Redis must support persistent connections, pub/sub and Lua. Leave room for 20 PostgreSQL connections per Machine and rolling updates.
3. Install the Fly CLI and sign in. In PowerShell at the project root, choose your actual app name. Skip creation for an existing app you own.

```powershell
$app = 'your-unique-app-name'
fly apps create $app
```

4. Prepare a private file named `.env.production` with one assignment per line. Replace every placeholder. Keep it out of the submission, logs and source control. Generate independent random values in a password manager.

```dotenv
DATABASE_URL=<dedicated PostgreSQL connection URL>
REDIS_URL=<dedicated Redis connection URL>
JWT_SECRET=<at least 32 random bytes encoded as hex>
ADMIN_EMAIL=<your private referee email>
ADMIN_PASSWORD=<unique 24 to 48 character random password>
WEB_ORIGIN=https://your-unique-app-name.fly.dev
```

Use the exact HTTPS origin without a path or trailing slash. Leave `KB_LOCAL_DEMO` and `INSTANCE_ID` unset. Use a fresh database for first launch. The admin is seeded once. Changing the environment password later does not rotate an existing account.

Optional integrations use `GEMINI_API_KEY` and the three `VAPID_*` values in `.env.example`. Without keys, commentary and questions use match-based fallbacks and push is unavailable. Speech recognition needs a supported browser and microphone permission.

## Release and verify

With Node 22, Docker and Chrome installed, run `npm ci`, `npm audit`, `npm run build`, `npm test` and `npm run test:e2e` before release. Use a disposable test database for `npm run test:contract`. It clears test tables.

Use [Fly secrets import](https://docs.fly.io/flyctl/cmd/fly_secrets_import) and [Fly deploy](https://docs.fly.io/flyctl/cmd/fly_deploy) with the same app name throughout. Stop if any command fails.

```powershell
Get-Content -LiteralPath .env.production | fly secrets import --stage -a $app
fly deploy -a $app
fly status -a $app
fly checks list -a $app
Invoke-RestMethod "https://$app.fly.dev/api/ready"
Invoke-RestMethod "https://$app.fly.dev/api/health/details"
```

Confirm two running Machines, passing checks, `status=ok`, `dbOk=true` and `busMode=redis`. If only one Machine exists, use `fly scale count 2 -a $app` after checking the cost. The Redis lease elects one simulator. A follower uses [Fly request replay](https://docs.fly.io/networking/dynamic-request-routing) to route referee commands to the leader before execution.

Open the HTTPS site in two separate browser profiles. Verify the score advances, fan sign-in works, admin pause and resume affect both screens, and an offline fan reconnects without duplicate deliveries. Check the browser is using a secure WebSocket. Test optional integrations with your configured keys before promising them to judges.

For updates, back up the database, keep the previous working image reference and check schema compatibility before release. If a rollout fails, restore the previous compatible image with `fly deploy -a $app --image <previous-image>` and repeat the checks. A code rollback does not undo migrations.
