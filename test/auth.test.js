import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { initDb, seedAdmin } from '../src/db.js';

const url = process.env.TEST_MONGODB_URI;
const skip = !url && 'set TEST_MONGODB_URI to run';
let db, client, server, base;
const email = `fan${Date.now()}@test.com`;
const admin = `admin${Date.now()}@test.com`;

before(async () => {
  if (skip) return;
  ({ db, client } = await initDb(url));
  await seedAdmin(db, admin, 'adminpass123');
  server = createApp(db, 'test-secret').listen(0);
  base = `http://localhost:${server.address().port}`;
});
after(async () => { server?.close(); await client?.close(); });

const post = (path, body, token) => fetch(base + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
  body: JSON.stringify(body),
});

test('health', { skip }, async () => {
  const data = await (await fetch(`${base}/api/health`)).json();
  assert.equal(data.status, 'ok');
});

test('signup always creates a fan and login works', { skip }, async () => {
  const res = await post('/api/auth/signup', { email, password: 'password123', name: 'Ravi', role: 'admin' });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).user.role, 'fan');
  assert.equal((await post('/api/auth/signup', { email, password: 'password123', name: 'Ravi' })).status, 409);
  assert.equal((await post('/api/auth/login', { email, password: 'password123' })).status, 200);
  assert.equal((await post('/api/auth/login', { email, password: 'wrongpass1' })).status, 401);
});

test('simulate is admin only', { skip }, async () => {
  const login = async (e, p) => (await (await post('/api/auth/login', { email: e, password: p })).json()).token;
  const path = '/api/matches/demo/simulate';
  assert.equal((await post(path, {})).status, 401);
  assert.equal((await post(path, {}, await login(email, 'password123'))).status, 403);
  assert.equal((await post(path, {}, await login(admin, 'adminpass123'))).status, 501);
});
