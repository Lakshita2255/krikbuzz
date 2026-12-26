import { WebSocketServer, WebSocket } from 'ws';

const CHANNEL_PREFIX = 'krikbuzz:match:';

export function createHub({ bus, getMissedBalls, getSnapshot }) {
  // matchId -> Set<clientState>
  const rooms = new Map();
  // matchId -> unsubscribe fn from bus
  const subscriptions = new Map();
  let wss = null;
  let heartbeatTimer = null;

  function ensureRoom(matchId) {
    let room = rooms.get(matchId);
    if (!room) {
      room = new Set();
      rooms.set(matchId, room);
    }
    return room;
  }

  async function ensureSubscription(matchId) {
    if (subscriptions.has(matchId)) return;
    const unsub = await bus.subscribe(`${CHANNEL_PREFIX}${matchId}`, (event) => {
      deliverLocal(matchId, event);
    });
    subscriptions.set(matchId, unsub);
  }

  function safeSend(ws, event) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  }

  function deliverLocal(matchId, event) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;
    const serialized = JSON.stringify(event);

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;

      if (event.type === 'ball') {
        if (client.replaying) {
          // Buffer live balls arriving during DB replay so nothing is lost
          client.buffer.push(event);
        } else if (event.seq > client.lastSeq) {
          client.lastSeq = event.seq;
          client.ws.send(serialized);
        }
      } else {
        // Non-ball events (chat, commentary, moderation, scoreboard, cycle_reset)
        if (client.replaying) {
          client.buffer.push(event);
        } else {
          client.ws.send(serialized);
        }
      }
    }
  }

  async function publish(matchId, event) {
    const enriched = { ...event, matchId, emittedAt: Date.now() };
    await ensureSubscription(matchId);
    await bus.publish(`${CHANNEL_PREFIX}${matchId}`, enriched);
  }

  async function handleConnection(ws, req) {
    const url = new URL(req.url ?? '/ws', 'http://localhost');
    const matchId = url.searchParams.get('matchId') || 'demo';
    const sinceParam = url.searchParams.get('since');
    const hasSince = sinceParam !== null && sinceParam !== '';
    const parsedSince = hasSince ? Number(sinceParam) : NaN;
    const wantsReplay = hasSince && Number.isFinite(parsedSince) && parsedSince >= 0;

    await ensureSubscription(matchId);

    const client = {
      ws,
      matchId,
      isAlive: true,
      replaying: wantsReplay,
      buffer: [],
      lastSeq: wantsReplay ? Math.floor(parsedSince) : -1,
    };

    const room = ensureRoom(matchId);
    room.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ping') safeSend(ws, { type: 'pong', ts: Date.now() });
      } catch {
        // Ignore malformed client frames
      }
    });

    const cleanup = () => {
      room.delete(client);
      if (room.size === 0) rooms.delete(matchId);
    };
    ws.on('close', cleanup);
    ws.on('error', cleanup);

    if (wantsReplay && typeof getMissedBalls === 'function') {
      // Buffer-first reconnect protocol:
      // 1. Live balls are ALREADY being pushed to client.buffer (replaying === true)
      // 2. Read missed balls from DB (seq > parsedSince)
      // 3. Send missed balls in order, advancing client.lastSeq
      // 4. Flush buffered events without duplicates (skip seq <= client.lastSeq)
      try {
        const missed = await getMissedBalls(matchId, client.lastSeq);
        if (ws.readyState !== WebSocket.OPEN) return;

        for (const ball of missed) {
          if (ball.seq > client.lastSeq) {
            client.lastSeq = ball.seq;
            safeSend(ws, { type: 'ball', ...ball, replayed: true });
          }
        }

        const flushed = client.buffer;
        client.buffer = [];
        client.replaying = false;

        for (const ev of flushed) {
          if (ev.type === 'ball') {
            if (ev.seq > client.lastSeq) {
              client.lastSeq = ev.seq;
              safeSend(ws, ev);
            }
          } else {
            safeSend(ws, ev);
          }
        }

        safeSend(ws, {
          type: 'sync_complete',
          matchId,
          lastSeq: client.lastSeq,
          replayedCount: missed.length,
        });
      } catch (err) {
        console.error('[hub replay]', err.message);
        client.replaying = false;
        client.buffer = [];
      }
    } else if (typeof getSnapshot === 'function') {
      try {
        const snap = await getSnapshot(matchId);
        if (snap && ws.readyState === WebSocket.OPEN) {
          client.lastSeq = snap.lastSeq ?? 0;
          safeSend(ws, { type: 'welcome', matchId, busMode: bus.mode, scoreboard: snap });
        }
      } catch (err) {
        console.error('[hub snapshot]', err.message);
      }
    }
  }

  function attach(server) {
    wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
    wss.on('connection', (ws, req) => {
      handleConnection(ws, req).catch((err) => {
        console.error('[ws connection]', err.message);
        try { ws.close(1011, 'internal error'); } catch { /* noop */ }
      });
    });

    heartbeatTimer = setInterval(() => {
      if (!wss) return;
      for (const room of rooms.values()) {
        for (const client of room) {
          if (!client.isAlive) {
            try { client.ws.terminate(); } catch { /* noop */ }
            room.delete(client);
            continue;
          }
          client.isAlive = false;
          try { client.ws.ping(); } catch { /* noop */ }
        }
      }
    }, 30_000);
    heartbeatTimer.unref?.();

    return wss;
  }

  function stats() {
    let totalClients = 0;
    const byMatch = {};
    for (const [mId, room] of rooms.entries()) {
      byMatch[mId] = room.size;
      totalClients += room.size;
    }
    return { busMode: bus.mode, totalClients, byMatch };
  }

  async function close() {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    for (const unsub of subscriptions.values()) {
      try { await unsub(); } catch { /* noop */ }
    }
    subscriptions.clear();
    if (wss) {
      await new Promise((resolve) => wss.close(() => resolve()));
    }
  }

  return { attach, publish, stats, close };
}
