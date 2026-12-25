// Black-box tests of the required contract. BASE_URL=https://your-app npm run test:contract
const test = require('node:test');
const assert = require('node:assert');
const WebSocket = require('ws');
const BASE = process.env.BASE_URL || 'http://localhost:3000';
const email = `t${Date.now()}@example.com`;
let token;

async function call(path, body, auth) {
  const res = await fetch(BASE + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(auth && { authorization: `Bearer ${auth}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

function balls(since, count) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${BASE.replace(/^http/, 'ws')}/ws?matchId=demo&since=${since}`);
    const got = [];
    const timer = setTimeout(() => { ws.close(); reject(new Error('timeout')); }, 20000);
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.type === 'ball') got.push(m);
      if (got.length >= count) { clearTimeout(timer); ws.close(); resolve(got); }
    });
    ws.on('error', reject);
  });
}

test('health', async () => assert.deepStrictEqual((await call('/api/health')).body, { status: 'ok' }));

test('signup, login, and role cannot be self-assigned', async () => {
  const a = await call('/api/auth/signup', { email, password: 'secret123', name: 'T', role: 'admin' });
  assert.strictEqual(a.body.user.role, 'fan');
  token = (await call('/api/auth/login', { email, password: 'secret123' })).body.token;
  assert.ok(token);
  assert.strictEqual((await call('/api/matches/demo/simulate', {}, token)).status, 403);
  assert.strictEqual((await call('/api/matches/demo/simulate', {})).status, 401);
});

test('reconnect replays missed balls in order with no gaps', async () => {
  const [first] = await balls(0, 1);
  const got = await balls(first.seq, 6);
  assert.deepStrictEqual(got.map((b) => b.seq), got.map((_, i) => first.seq + 1 + i));
  const rest = (await call(`/api/matches/demo/balls?since=${first.seq}`)).body.balls;
  assert.strictEqual(rest[0].seq, first.seq + 1);
});

test('predictions: accepted once, duplicate and locked rejected', async () => {
  const { score } = (await call('/api/matches/demo')).body;
  const over = Math.min(Number(score.overs.split('.')[0]) + 3, 20);
  const p = { innings: score.innings, over, bucket: '6-10' };
  if (over < 20) {
    assert.strictEqual((await call('/api/matches/demo/predictions', p, token)).status, 201);
    assert.strictEqual((await call('/api/matches/demo/predictions', p, token)).status, 409);
  }
  if (Number(score.overs) >= 1) {
    assert.strictEqual((await call('/api/matches/demo/predictions', { ...p, over: 1 }, token)).status, 409);
  }
  assert.ok(Array.isArray((await call('/api/matches/demo/leaderboard')).body.leaderboard));
});

test('chat: abuse 422, then rate limit 429', async () => {
  assert.strictEqual((await call('/api/matches/demo/chat', { text: 'you bastard' }, token)).status, 422);
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await call('/api/matches/demo/chat', { text: `go team ${i}` }, token)).status);
  assert.deepStrictEqual(codes, [201, 201, 201, 201, 429]);
});

test('ask returns an answer', async () => {
  assert.ok((await call('/api/matches/demo/ask', { question: 'What is the score?' })).body.answer);
});
