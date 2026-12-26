import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { initDb, seedAdmin } from '../src/db.js';
import { createBus } from '../src/bus.js';
import { createHub } from '../src/hub.js';
import { createSimulator, serializeBall } from '../src/simulator.js';

const url = process.env.TEST_MONGODB_URI;
const skip = !url && 'set TEST_MONGODB_URI to run full MongoDB contract tests';

let db, client, bus, hub, simulator, server, base, wsBase;
const stamp = Date.now();
const fanEmail = `fan${stamp}@test.com`;
const adminEmail = `admin${stamp}@test.com`;
let fanToken = '';
let adminToken = '';

before(async () => {
  if (skip) return;
  ({ db, client } = await initDb(url));
  await seedAdmin(db, adminEmail, 'adminpass123');
  bus = await createBus();
  hub = createHub({
    bus,
    getMissedBalls: async (matchId, since) => {
      const docs = await db.collection('balls').find({ matchId, seq: { $gt: since } }).sort({ seq: 1 }).toArray();
      return docs.map(serializeBall);
    },
    getSnapshot: () => simulator.getScoreboard(),
  });
  simulator = createSimulator({ db, hub, matchId: 'demo', intervalMs: 60_000 });
  await simulator.init();
  const app = createApp(db, 'test-secret', { simulator, hub });
  server = http.createServer(app);
  hub.attach(server);
  await new Promise((r) => server.listen(0, r));
  const port = server.address().port;
  base = `http://localhost:${port}`;
  wsBase = `ws://localhost:${port}/ws`;
});

after(async () => {
  simulator?.stop();
  await hub?.close();
  await bus?.close();
  server?.close();
  await client?.close();
});

const reqJson = async (method, path, body, token) => {
  const res = await fetch(base + path, {
    method,
    headers: {
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

test('health and auth role enforcement', { skip }, async () => {
  const health = await reqJson('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.status, 'ok');

  const signup = await reqJson('POST', '/api/auth/signup', {
    email: fanEmail,
    password: 'password123',
    name: 'Test Fan',
    role: 'admin',
  });
  assert.equal(signup.status, 201);
  assert.equal(signup.data.user.role, 'fan');
  fanToken = signup.data.token;

  const dup = await reqJson('POST', '/api/auth/signup', {
    email: fanEmail,
    password: 'password123',
    name: 'Dup Fan',
  });
  assert.equal(dup.status, 409);

  const adminLogin = await reqJson('POST', '/api/auth/login', {
    email: adminEmail,
    password: 'adminpass123',
  });
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.data.token;

  assert.equal((await reqJson('POST', '/api/matches/demo/simulate', { count: 1 })).status, 401);
  assert.equal((await reqJson('POST', '/api/matches/demo/simulate', { count: 1 }, fanToken)).status, 403);
});

test('scoreboard, balls since=, and WebSocket replay', { skip }, async () => {
  const beforeSb = await reqJson('GET', '/api/matches/demo/scoreboard');
  assert.equal(beforeSb.status, 200);
  const startSeq = beforeSb.data.lastSeq;

  const sim = await reqJson('POST', '/api/matches/demo/simulate', { count: 3 }, adminToken);
  assert.equal(sim.status, 200);
  assert.equal(sim.data.bowledCount, 3);

  const catchup = await reqJson('GET', `/api/matches/demo/balls?since=${startSeq}`);
  assert.equal(catchup.status, 200);
  assert.deepEqual(catchup.data.balls.map((b) => b.seq), [startSeq + 1, startSeq + 2, startSeq + 3]);

  const replayed = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}?matchId=demo&since=${startSeq}`);
    const seen = [];
    const timer = setTimeout(() => reject(new Error('WS replay timeout')), 3000);
    ws.on('message', (raw) => {
      const m = JSON.parse(String(raw));
      if (m.type === 'ball') seen.push(m.seq);
      if (m.type === 'sync_complete') {
        clearTimeout(timer);
        ws.close();
        resolve(seen);
      }
    });
  });
  assert.deepEqual(replayed, [startSeq + 1, startSeq + 2, startSeq + 3]);
});

test('predictions prevent double submits and score locked overs', { skip }, async () => {
  const sb = (await reqJson('GET', '/api/matches/demo/scoreboard')).data;
  const targetOver = sb.currentOver + 1;
  const innings = sb.activeInnings;

  // Reject locked current over
  const locked = await reqJson('POST', '/api/matches/demo/predictions', {
    innings,
    over: sb.currentOver,
    bucket: '6-10',
  }, fanToken);
  assert.equal(locked.status, 409);

  // Accept open next over with required contract field `bucket`
  const first = await reqJson('POST', '/api/matches/demo/predictions', {
    innings,
    over: targetOver,
    bucket: '6-10',
  }, fanToken);
  assert.equal(first.status, 201);

  // Reject duplicate prediction for same user/match/cycle/innings/over
  const second = await reqJson('POST', '/api/matches/demo/predictions', {
    innings,
    over: targetOver,
    bucket: '11+',
  }, fanToken);
  assert.equal(second.status, 409);

  const lb = await reqJson('GET', '/api/matches/demo/leaderboard');
  assert.equal(lb.status, 200);
  assert.ok(Array.isArray(lb.data.leaderboard));
});

test('chat moderation returns 422, rate limit is 5 per 10s, and admin can delete', { skip }, async () => {
  const blocked = await reqJson('POST', '/api/matches/demo/chat', { text: 'f u c k this call' }, fanToken);
  assert.equal(blocked.status, 422);

  let lastMsgId = '';
  for (let i = 1; i <= 5; i++) {
    const okMsg = await reqJson('POST', '/api/matches/demo/chat', { text: `Great shot number ${i}!` }, fanToken);
    assert.equal(okMsg.status, 201);
    lastMsgId = okMsg.data.message.id;
  }

  // 6th message within 10s hits rate limit (429)
  const tooFast = await reqJson('POST', '/api/matches/demo/chat', { text: 'Sixth message!' }, fanToken);
  assert.equal(tooFast.status, 429);

  // Admin can delete moderated message
  const del = await reqJson('DELETE', `/api/matches/demo/chat/${lastMsgId}`, undefined, adminToken);
  assert.equal(del.status, 200);
});

test('ask the match grounds stats and refuses off-topic questions', { skip }, async () => {
  const grounded = await reqJson('POST', '/api/matches/demo/ask', { question: "What's the current score?" });
  assert.equal(grounded.status, 200);
  assert.equal(grounded.data.grounded, true);
  assert.equal(grounded.data.refused, false);

  const refused = await reqJson('POST', '/api/matches/demo/ask', { question: 'Who will win the 2030 World Cup?' });
  assert.equal(refused.status, 200);
  assert.equal(refused.data.refused, true);
});
