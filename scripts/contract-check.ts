import { WebSocket } from 'ws';

const baseUrl = (process.env.BASE_URL ?? 'http://localhost:8080').replace(/\/$/, '');
const wsBase = baseUrl.replace(/^http/, 'ws');

function assert(condition: unknown, msg: string): void {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${msg}`);
  }
}

async function req(path: string, init?: RequestInit) {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, body: body as Record<string, unknown> };
}

async function main() {
  console.log(`Running contract check against ${baseUrl}`);

  const health = await req('/api/health');
  assert(health.status === 200 && health.body.status === 'ok', 'GET /api/health must return {status:"ok"}');
  console.log('OK health');

  const email = `contract-${Date.now()}@example.com`;
  const signup = await req('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'Password123!', name: 'Contract Fan' }),
  });
  assert(signup.status === 201 && typeof signup.body.token === 'string', 'signup should return 201 + token');
  const token = signup.body.token as string;
  console.log('OK signup');

  const login = await req('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password: 'Password123!' }),
  });
  assert(login.status === 200 && typeof login.body.token === 'string', 'login should return 200 + token');
  console.log('OK login');

  const simForbidden = await req('/api/matches/demo/simulate', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ action: 'step', count: 1 }),
  });
  assert(simForbidden.status === 403, `fan calling simulate must get 403, got ${simForbidden.status}`);
  console.log('OK simulate forbidden for fan');

  const matchesRes = await req('/api/matches');
  assert(matchesRes.status === 200 && Array.isArray(matchesRes.body.matches), 'GET /api/matches');
  console.log('OK matches');

  const ballsRes = await req('/api/matches/demo/balls?since=0');
  assert(ballsRes.status === 200 && Array.isArray(ballsRes.body.balls), 'GET /api/matches/demo/balls');
  console.log('OK balls');

  const lbRes = await req('/api/matches/demo/leaderboard');
  assert(lbRes.status === 200 && Array.isArray(lbRes.body.leaderboard), 'GET leaderboard');
  console.log('OK leaderboard');

  const abuse = await req('/api/matches/demo/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: JSON.stringify({ text: 'you fucking idiot' }),
  });
  assert(abuse.status === 422, `abuse chat must return 422, got ${abuse.status}`);
  console.log('OK chat moderation 422');

  const ask = await req('/api/matches/demo/ask', {
    method: 'POST',
    body: JSON.stringify({ question: 'who is the top scorer?' }),
  });
  assert(ask.status === 200 && typeof ask.body.answer === 'string', 'ask must return answer');
  console.log('OK ask');

  // Verify WS hello + live/replay ball.
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=0`);
    let gotHello = false;
    let gotBall = false;
    const timer = setTimeout(() => {
      ws.close();
      if (!gotHello) reject(new Error('WS never sent hello'));
      else if (!gotBall) reject(new Error('WS never sent a ball within 6s'));
      else resolve();
    }, 6000);
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString()) as { type: string; seq?: number };
      if (m.type === 'hello') {
        assert(!('seq' in m), 'hello must not contain seq');
        gotHello = true;
      } else if (m.type === 'ball') {
        assert(typeof m.seq === 'number', 'ball must contain numeric seq');
        gotBall = true;
        clearTimeout(timer);
        ws.close();
        resolve();
      } else {
        assert(!('seq' in m), `non-ball message ${m.type} must not contain seq`);
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
  console.log('OK websocket hello + ball');

  console.log('ALL CONTRACT CHECKS PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
