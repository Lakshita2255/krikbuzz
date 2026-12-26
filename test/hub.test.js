import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import WebSocket from 'ws';
import { createBus } from '../src/bus.js';
import { createHub } from '../src/hub.js';

test('hub buffer-replay-dedup delivers missed and live balls in strict order without gaps or duplicates', async () => {
  const bus = await createBus();
  const dbBalls = [
    { seq: 1, runs: 1 },
    { seq: 2, runs: 4 },
    { seq: 3, runs: 0 },
  ];

  let hub;
  hub = createHub({
    bus,
    getMissedBalls: async (_matchId, since) => {
      // Simulate DB latency while live balls #4 and #5 (plus dup #3) arrive concurrently
      await hub.publish('demo', { type: 'ball', seq: 3, runs: 0 });
      await hub.publish('demo', { type: 'ball', seq: 4, runs: 6 });
      await new Promise((r) => setTimeout(r, 30));
      await hub.publish('demo', { type: 'ball', seq: 5, runs: 2 });
      return dbBalls.filter((b) => b.seq > since);
    },
  });

  const server = http.createServer();
  hub.attach(server);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=1`);

  try {
    const received = [];
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out. Got: ${JSON.stringify(received)}`)), 4000);
      ws.on('message', async (raw) => {
        const msg = JSON.parse(String(raw));
        received.push(msg);
        if (msg.type === 'sync_complete') {
          await hub.publish('demo', { type: 'ball', seq: 6, runs: 1 });
        }
        if (msg.type === 'ball' && msg.seq === 6) {
          clearTimeout(timer);
          resolve();
        }
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    const ballSeqs = received.filter((m) => m.type === 'ball').map((m) => m.seq);
    assert.deepEqual(ballSeqs, [2, 3, 4, 5, 6]);
  } finally {
    ws.terminate();
    await hub.close();
    await bus.close();
    await new Promise((r) => server.close(r));
  }
});
