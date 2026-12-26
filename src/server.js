import http from 'node:http';
import { createApp } from './app.js';
import { initDb, seedAdmin } from './db.js';
import { createBus } from './bus.js';
import { createHub } from './hub.js';
import { createSimulator, serializeBall } from './simulator.js';
import { MATCH_META } from './matchScript.js';

const {
  MONGODB_URI,
  JWT_SECRET,
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  REDIS_URL,
  PORT = 3000,
  SIMULATOR_AUTOSTART = 'true',
} = process.env;

if (!MONGODB_URI || !JWT_SECRET) {
  throw new Error('Set MONGODB_URI and JWT_SECRET environment variables');
}

const { db, client } = await initDb(MONGODB_URI);
await seedAdmin(db, ADMIN_EMAIL, ADMIN_PASSWORD);

const bus = await createBus(REDIS_URL);
let simulator = null;

const hub = createHub({
  bus,
  getMissedBalls: async (matchId, sinceSeq) => {
    const docs = await db
      .collection('balls')
      .find({ matchId, seq: { $gt: sinceSeq } })
      .sort({ seq: 1 })
      .limit(200)
      .toArray();
    return docs.map(serializeBall);
  },
  getSnapshot: async (matchId) => {
    if (simulator && simulator.getState().matchId === matchId) {
      return simulator.getScoreboard();
    }
    return null;
  },
});

simulator = createSimulator({ db, hub, matchId: MATCH_META.id });
await simulator.init();

const app = createApp(db, JWT_SECRET, { simulator, hub });
const server = http.createServer(app);
hub.attach(server);

server.listen(PORT, () => {
  console.log(`Krikbuzz Live listening on :${PORT} (bus: ${bus.mode})`);
  if (SIMULATOR_AUTOSTART !== 'false' && SIMULATOR_AUTOSTART !== '0') {
    simulator.start();
  }
});

async function shutdown(signal) {
  console.log(`\nReceived ${signal}, shutting down...`);
  simulator.stop();
  await hub.close();
  await bus.close();
  server.close();
  await client.close();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
