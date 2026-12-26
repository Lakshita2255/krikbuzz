// 50-client concurrent WebSocket fan-out load test.
// Usage:
//   WS_URL=ws://localhost:3000/ws?matchId=demo CLIENTS=50 DURATION_MS=15000 node tools/load-test.js
// Optional admin auto-trigger:
//   BASE_URL=http://localhost:3000 ADMIN_EMAIL=... ADMIN_PASSWORD=... BALLS=5 node tools/load-test.js

import WebSocket from 'ws';

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const WS_URL = process.env.WS_URL || `${BASE_URL.replace(/^http/, 'ws')}/ws?matchId=demo`;
const CLIENTS = Number(process.env.CLIENTS || 50);
const DURATION_MS = Number(process.env.DURATION_MS || 12_000);
const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
const TRIGGER_BALLS = Number(process.env.BALLS || 0);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function triggerBallsIfConfigured() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD || TRIGGER_BALLS <= 0) return;
  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD }),
  });
  if (!loginRes.ok) throw new Error(`Admin login failed (${loginRes.status})`);
  const { token } = await loginRes.json();

  for (let i = 0; i < TRIGGER_BALLS; i++) {
    await fetch(`${BASE_URL}/api/matches/demo/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ count: 1 }),
    });
    await new Promise((r) => setTimeout(r, 400));
  }
}

async function run() {
  console.log(`Connecting ${CLIENTS} WebSocket clients to ${WS_URL}...`);
  const clients = [];
  const latencies = [];
  const globalSeqs = new Set();
  let connected = 0;
  let errors = 0;

  for (let i = 0; i < CLIENTS; i++) {
    const ws = new WebSocket(WS_URL);
    const state = { ws, seqs: [], seen: new Set(), duplicates: 0, outOfOrder: 0 };
    clients.push(state);

    ws.on('open', () => {
      connected += 1;
    });
    ws.on('error', () => {
      errors += 1;
    });
    ws.on('message', (raw) => {
      const receivedAt = Date.now();
      const msg = JSON.parse(String(raw));
      if (msg.type === 'ball') {
        if (state.seen.has(msg.seq)) state.duplicates += 1;
        state.seen.add(msg.seq);
        if (state.seqs.length > 0 && msg.seq <= state.seqs[state.seqs.length - 1]) {
          state.outOfOrder += 1;
        }
        state.seqs.push(msg.seq);
        globalSeqs.add(msg.seq);
        if (typeof msg.emittedAt === 'number') {
          latencies.push(Math.max(0, receivedAt - msg.emittedAt));
        }
      }
    });
  }

  await new Promise((r) => setTimeout(r, 1500));
  console.log(`Connected: ${connected}/${CLIENTS} (errors: ${errors})`);

  await triggerBallsIfConfigured();
  await new Promise((r) => setTimeout(r, DURATION_MS));

  for (const c of clients) c.ws.close();

  const expected = [...globalSeqs].sort((a, b) => a - b);
  let clientsWithGaps = 0;
  let totalDupes = 0;
  let totalOutOfOrder = 0;
  for (const c of clients) {
    totalDupes += c.duplicates;
    totalOutOfOrder += c.outOfOrder;
    const missing = expected.filter((s) => !c.seen.has(s));
    if (missing.length > 0) clientsWithGaps += 1;
  }

  latencies.sort((a, b) => a - b);
  console.log('\n=== Load Test Results ===');
  console.log(`Clients connected : ${connected}/${CLIENTS}`);
  console.log(`Unique balls seen : ${expected.length}`);
  console.log(`Clients with gaps : ${clientsWithGaps}`);
  console.log(`Duplicates        : ${totalDupes}`);
  console.log(`Out-of-order      : ${totalOutOfOrder}`);
  console.log(`Latency p50 / p95 / max : ${percentile(latencies, 50)}ms / ${percentile(latencies, 95)}ms / ${latencies[latencies.length - 1] ?? 0}ms`);

  if (connected < CLIENTS || clientsWithGaps > 0 || totalDupes > 0 || totalOutOfOrder > 0) {
    process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
