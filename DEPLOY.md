# Deploy Krikbuzz Live

Krikbuzz Live ships as a single production Docker image ([Dockerfile](Dockerfile)) that builds the React frontend (`apps/web/dist`) and serves the frontend, Fastify REST API, and WebSockets together on port `8080` (`STATIC_DIR=/app/apps/web/dist`).

You need three pieces in production:
1. One Docker web service running `Dockerfile` on port `8080`
2. One PostgreSQL 16 database (`DATABASE_URL`)
3. One Redis 7 instance (`REDIS_URL`, optional for a single instance, required for multi-instance fan-out and rate limiting)

## Required Environment Variables

Set these in your hosting dashboard (never commit `.env` files):

```dotenv
NODE_ENV=production
HOST=0.0.0.0
PORT=8080
STATIC_DIR=/app/apps/web/dist

DATABASE_URL=<managed Postgres connection URL>
REDIS_URL=<managed Redis connection URL>

JWT_SECRET=<generate 32+ random bytes as hex>
ADMIN_EMAIL=<your referee admin email>
ADMIN_PASSWORD=<strong 20+ character password>
ADMIN_NAME=Match Referee

WEB_ORIGIN=https://<your-deployed-domain>

# Google OAuth Sign-In (optional)
GOOGLE_CLIENT_ID=<your-id>.apps.googleusercontent.com

# Gemini AI Live Match Q&A (optional)
LLM_PROVIDER=gemini
GEMINI_API_KEY=<your-gemini-api-key>
GEMINI_MODEL=gemini-3.5-flash-lite
GEMINI_MODEL_FAST=gemini-3.5-flash-lite

# Cloudflare Proxy / Turnstile (optional when behind Cloudflare)
TRUST_CLOUDFLARE_PROXY=false
```

Generate a production `JWT_SECRET` locally with:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Option 1: Deploy on Railway or Render (Fastest, GitHub Auto-Deploy)

1. Connect your GitHub repo (`KaranParmar19/KrikBuzz`) to Railway (https://railway.com) or Render (https://render.com).
2. Add a **PostgreSQL** database and a **Redis** service in the same project.
3. Add a **Web Service** from the GitHub repo using **Docker** (`Dockerfile` at the repo root, port `8080`, health check path `/api/ready`).
4. Paste the environment variables above into the Web Service settings (link `DATABASE_URL` and `REDIS_URL` from your managed services, and set `WEB_ORIGIN` to the generated `https://...` URL with no trailing slash).
5. Deploy. On first boot the server runs Drizzle SQL migrations and seeds the admin account automatically.

## Option 2: Deploy on Fly.io (`fly.toml` Included)

The repository includes [fly.toml](fly.toml) configured for Mumbai (`bom`) with `/api/ready` health checks.

```powershell
$app = 'your-unique-krikbuzz-app'
fly apps create $app
```

Create a private local `.env.production` file (never commit it) containing the variables above with `WEB_ORIGIN=https://your-unique-krikbuzz-app.fly.dev`, then import secrets and deploy:

```powershell
Get-Content -LiteralPath .env.production | fly secrets import --stage -a $app
fly deploy -a $app
fly status -a $app
```

## Post-Deploy Verification Checklist

1. **API readiness & AI status:**
   ```powershell
   Invoke-RestMethod "https://<your-domain>/api/ready"
   Invoke-RestMethod "https://<your-domain>/api/health/details"
   ```
   Confirm `status=ok`, `dbOk=true`, `llmProvider=gemini`, and `busMode=redis` (or `memory` if Redis is omitted on a single instance).
2. **Enable Google OAuth on your live domain:**
   - Open Google Cloud Console -> **APIs & Services -> Credentials -> your Web OAuth Client ID**.
   - Add `https://<your-domain>` under **Authorized JavaScript origins** and click **Save**.
   - Confirm `https://<your-domain>/api/auth/providers` returns your `googleClientId`.
3. **Smoke test in the browser:**
   - Open `https://<your-domain>` and verify live international and domestic matches load.
   - Open a live match and test **Ball-by-Ball**, **Scorecard**, and **Ask Krikbuzz**.
   - Open `/login` and sign in with **Continue with Google** (or your `ADMIN_EMAIL` account to verify the Demo Sandbox and Referee panel).
