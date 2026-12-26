# Krikbuzz Live | Hackathon demo

Krikbuzz follows a simulated cricket match between Monsoon XI and Heatwave XI. The teams and deliveries are fictional. The server stores each ball in PostgreSQL, sends updates through Redis and broadcasts them to fans over WebSockets.

## Start a local demo

Use Docker Desktop with Linux containers. Run this from the project root. The first build downloads packages and images. Start it before presenting.

```sh
docker compose --env-file .env.example -p krikbuzz-demo -f docker-compose.scale.yml up -d --build --wait
```

Open [the match centre](http://localhost:8080/) in Chrome. Keep an ordinary window for the fan and an incognito window for the referee. If port 8080 is busy, set `KB_HTTP_PORT` to an unused port in your shell and open localhost on that port. The example file uses local demo settings. Use a separate Compose project name for a fresh database.

## A two-minute walkthrough

1. **Follow a delivery.** Point out the score, the six legal balls in an over and the latest commentary. Pick a bar in **Runs per over** to jump to that over. The chart is under **Scorecard** on a phone. Use the compact score to return to live play.
2. **Join the crowd.** Open **Predictions** and create a fan account. Select a run range before the next over begins. A correct prediction earns 10 points and an adjacent range earns 3. The leaderboard updates after the over.
3. **Make the next ball count.** In the separate window, sign in with the example referee account `admin@krikbuzz.local` and `change-me-admin-password-123`. Open **Admin**, pause, then choose **6**. Watch the fan's score and commentary. Choose **Resume**. A pause also expires after 60 seconds.
4. **Ask a cricket question.** Choose “Who is the top scorer?” in **Ask Krikbuzz**. Follow with a question about tomorrow's weather to show the match-data limit. The local demo supports score-based answers and template commentary without external AI credentials.
5. **Show recovery.** Once the service worker has installed, take only the fan tab offline with Chrome DevTools. Reload it, read the saved score and restore the network. Missed deliveries fill in automatically.

## Checks and limits

- [Health details](http://localhost:8080/api/health/details) reports the instance, database and active language provider. A follower can report `isLeader: false` while the match continues.
- The example setup has no Gemini or Web Push keys. Use a separate private environment file for optional integrations. Browser speech recognition also depends on the device, browser and microphone permission.
- Run `npm ci`, `npm run build`, `npm test` and `npm run test:e2e` with Node 22, Docker and Chrome to reproduce the checks. See [README](README.md) for the separate PostgreSQL contract suite.
- The example account and credentials are for local use. Keep the demo on localhost. Do not publish personal environment files or use these defaults on a public host.

Stop the demo without erasing the database.

```sh
docker compose --env-file .env.example -p krikbuzz-demo -f docker-compose.scale.yml down
```
