// Run after npm run build. Only the temporary Docker databases receive test data.
import assert from 'node:assert/strict';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';
/* global fetch, navigator */
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';

const containers = [];
const docker = (...args) =>
  execFileSync('docker', args, { encoding: 'utf8', windowsHide: true }).trim();
function service(image, port, ...options) {
  const id = docker('run', '-d', '--rm', '-p', '127.0.0.1::' + port, ...options, image);
  containers.push(id);
  return docker('port', id, String(port)).split(':').at(-1);
}
async function until(check, description, timeout = 20000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(200);
  }
  throw new Error('Timed out waiting for ' + description);
}
const port = Number(process.env.E2E_PORT ?? 18945);
const host = 'http://127.0.0.1:' + port;
const runId = randomUUID();
let server, browser;
const get = async (path) => {
  const res = await fetch(host + path);
  assert.equal(res.status, 200, path);
  return res.json();
};
const match = () => get('/api/matches/demo');
const errors = [];
async function page(width) {
  const tab = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  tab.setDefaultTimeout(12000);
  tab.on('pageerror', (e) => errors.push(e.message));
  tab.on('response', (r) => {
    if (r.status() >= 500) errors.push(r.status() + ' ' + new URL(r.url()).pathname);
  });
  return tab;
}
const button = (p, name) => p.getByRole('button', { name, exact: true }).click();
const link = (p, name) => p.getByRole('link', { name, exact: true }).click();
const textVisible = (p, text) => p.getByText(text).first().waitFor({ state: 'visible' });
async function credentials(p, email, password) {
  await p.fill('#auth-email', email);
  await p.fill('#auth-password', password);
}
async function adminAction(p, name) {
  const response = p.waitForResponse(
    (r) => r.url().endsWith('/simulate') && r.request().method() === 'POST',
  );
  await button(p, name);
  const result = await response;
  assert.equal(result.status(), 200, name);
  return result.json();
}
async function run() {
  const pg = service(
    'postgres:16-alpine',
    5432,
    '-e',
    'POSTGRES_USER=krikbuzz',
    '-e',
    'POSTGRES_PASSWORD=krikbuzz',
    '-e',
    'POSTGRES_DB=krikbuzz_e2e',
  );
  const redis = service('redis:7-alpine', 6379);
  await until(
    () => {
      try {
        return docker(
          'exec',
          containers[0],
          'pg_isready',
          '-h',
          '127.0.0.1',
          '-U',
          'krikbuzz',
          '-d',
          'krikbuzz_e2e',
        ).includes('accepting connections');
      } catch {
        return false;
      }
    },
    'Postgres',
    60000,
  );
  const email = 'admin@krikbuzz.test';
  const password = randomUUID();
  // A separate process serves both the compiled SPA and the real WebSocket/API routes.
  server = spawn(process.execPath, ['apps/server/dist/index.js'], {
    windowsHide: true,
    env: {
      ...process.env,
      DOTENV_CONFIG_PATH: resolve('node_modules/.no-e2e-env'),
      PORT: String(port),
      HOST: '127.0.0.1',
      NODE_ENV: 'production',
      STATIC_DIR: resolve('apps/web/dist'),
      WEB_ORIGIN: host,
      INSTANCE_ID: runId,
      ADMIN_EMAIL: email,
      ADMIN_PASSWORD: password,
      JWT_SECRET: randomUUID(),
      DATABASE_URL: 'postgres://krikbuzz:krikbuzz@127.0.0.1:' + pg + '/krikbuzz_e2e',
      REDIS_URL: 'redis://127.0.0.1:' + redis,
      SIM_ENABLED: 'true',
      SIM_INTERVAL_MS: '2500',
      DEMO_OVERS: '2',
      LLM_PROVIDER: 'gemini',
      GEMINI_API_KEY: '',
      VAPID_PUBLIC_KEY: '',
      VAPID_PRIVATE_KEY: '',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  await until(
    async () => {
      if (server.exitCode !== null) throw new Error('API exited during startup');
      const health = await get('/api/health/details').catch(() => null);
      return (
        health?.instanceId === runId && health.dbOk && health.isLeader && health.busMode === 'redis'
      );
    },
    'isolated API',
    60000,
  );
  browser = await chromium.launch({ channel: process.env.E2E_CHROME_CHANNEL || 'chrome' });
  const admin = await page(1440),
    fan = await page(390),
    spectator = await page(1280);
  await admin.goto(host + '/login');
  await credentials(admin, email, password);
  await button(admin, 'Log in');
  await link(admin, 'Admin');
  await textVisible(admin, 'Simulator controls');
  await Promise.all([fan.goto(host + '/?view=predict'), spectator.goto(host + '/matches')]);
  await spectator.getByText(/Follow live/).click();
  await spectator.locator('[data-live=true]').waitFor();
  await spectator.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await button(spectator, 'Turn on wicket push alerts');
  await textVisible(spectator, 'Push alerts are not configured');
  await link(fan, 'Log in to predict');
  await link(fan, 'Create my account');
  await fan.fill('#auth-name', 'Match Fan');
  const fanEmail = 'fan@krikbuzz.test';
  await credentials(fan, fanEmail, password);
  await button(fan, 'Create my account');
  await fan.waitForURL('**/?view=predict');
  await fan.locator('[data-live=true]').waitFor();
  console.log(
    'PASS production SPA, Redis leader, live match, signup, return to predictions and admin login',
  );
  const paused = await adminAction(admin, 'Pause (60s max)');
  assert.equal(paused.state.paused, true);
  await adminAction(admin, 'Start new cycle');
  await fan.reload();
  await textVisible(fan, /Over 1: how many runs/);
  await button(fan, 'Lock in my pick');
  await textVisible(fan, 'Pick locked');
  await adminAction(admin, '1');
  assert.equal((await match()).striker.name, 'Yashasvi Jaiswal');
  for (const n of ['4', '0', '0', '1', '1']) await adminAction(admin, n);
  const detail = await match();
  assert.equal(detail.score.runs, 7);
  assert.equal(detail.striker.name, 'Rohit Sharma');
  await textVisible(fan, '+10 points');
  await textVisible(fan, 'Match Fan (you)');
  await textVisible(spectator, '7/0');
  console.log(
    'PASS forced deliveries, exact prediction, points, live leaderboard and second screen',
  );
  await link(fan, 'Fan chat');
  await link(spectator, 'Fan chat');
  await fan.fill('#chat-message-input', 'What a finish!');
  await button(fan, 'Send message');
  await textVisible(spectator, 'What a finish!');
  await spectator.reload();
  await textVisible(spectator, 'What a finish!');
  await fan.fill('#chat-message-input', 'you fucking idiot');
  await button(fan, 'Send message');
  await textVisible(fan, 'Blocked by moderation');
  await link(fan, 'Ask');
  await button(fan, 'Who is the top scorer?');
  await textVisible(fan, 'is the top scorer');
  await fan.fill('#ask-question-input', 'What is the weather tomorrow?');
  await button(fan, 'Ask');
  await textVisible(fan, "can't answer");
  console.log('PASS two-client chat, persisted history, moderation, grounded Q&A and refusal');
  await link(fan, 'Match');
  await fan.getByRole('tab', { name: 'Highlights' }).click();
  await textVisible(fan, 'FOUR!');
  await fan.getByRole('tab', { name: 'Scorecard' }).click();
  await fan
    .getByRole('button', { name: /Over 1, 7 runs/ })
    .first()
    .click();
  await fan.locator('article li').first().waitFor();
  await fan.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await fan.context().setOffline(true);
  await fan.reload({ waitUntil: 'domcontentloaded' });
  await textVisible(fan, 'You are offline');
  await textVisible(fan, '7/0');
  await adminAction(admin, 'W');
  const afterWicket = await match();
  assert.equal(afterWicket.striker.out, false);
  assert.equal(afterWicket.nonStriker.out, false);
  assert.ok([afterWicket.striker.name, afterWicket.nonStriker.name].includes('Virat Kohli'));
  await adminAction(admin, '6');
  await fan.context().setOffline(false);
  await fan.locator('[data-live=true]').waitFor();
  await textVisible(fan, '13/1');
  await textVisible(fan, 'SIX!');
  await textVisible(fan, 'OUT (');
  assert.equal(await fan.locator('article li').count(), 8);
  console.log(
    'PASS offline reload, wicket and six replay, scorecard, highlights and over navigation',
  );
  for (let i = 0; i < 4; i++) await adminAction(admin, '0');
  await textVisible(fan, 'Australia need 14 from 12 balls');
  await adminAction(admin, '1');
  const chase = await match();
  assert.equal(chase.score.target, 14);
  await textVisible(fan, 'Australia need 13 from 11 balls');
  await fan.getByRole('tab', { name: 'Scorecard' }).click();
  await textVisible(fan, 'Innings 1 recap');
  for (const n of ['6', '6', '1']) await adminAction(admin, n);
  await textVisible(fan, 'Australia win');
  const next = await match();
  assert.equal(next.cycle, detail.cycle + 1);
  assert.equal(next.score.runs, 0);
  assert.equal((await get('/api/matches')).matches[0].score.runs, 0);
  await button(fan, 'Menu');
  await button(fan, 'Switch to dark theme');
  await fan.reload();
  await fan.waitForSelector('html[data-theme=dark]');
  await button(fan, 'Menu');
  await button(fan, 'Log out Match Fan');
  await fan.goto(host + '/login');
  await credentials(fan, fanEmail, password);
  await button(fan, 'Log in');
  await fan.waitForURL(host + '/');
  await fan.goto(host + '/admin');
  await textVisible(fan, 'Admin access required');
  await adminAction(admin, 'Apply speed');
  await adminAction(admin, 'Resume');
  await until(async () => (await match()).latestSeq > next.latestSeq, 'automatic deliveries');
  assert.deepEqual(errors, []);
  console.log(
    'PASS innings break, chase, summary, saved theme, re-login, role-specific UI and resuming play',
  );
}
try {
  await run();
} finally {
  await browser?.close();
  if (server && server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  for (const id of containers.reverse()) docker('stop', '--time', '2', id);
}
