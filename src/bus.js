import { EventEmitter } from 'node:events';

// Pub/Sub bus abstraction for single-instance (in-memory) and multi-instance (Redis) fan-out.
// Set REDIS_URL to horizontally scale WebSocket servers across multiple nodes (bonus G1).
export async function createBus(redisUrl) {
  const local = new EventEmitter();
  local.setMaxListeners(0);

  if (!redisUrl) {
    return {
      mode: 'memory',
      async publish(channel, payload) {
        local.emit(channel, payload);
      },
      async subscribe(channel, handler) {
        local.on(channel, handler);
        return () => local.off(channel, handler);
      },
      async close() {
        local.removeAllListeners();
      },
    };
  }

  const { createClient } = await import('redis');
  const pub = createClient({ url: redisUrl });
  const sub = pub.duplicate();
  pub.on('error', (err) => console.error('[redis pub]', err.message));
  sub.on('error', (err) => console.error('[redis sub]', err.message));
  await pub.connect();
  await sub.connect();

  return {
    mode: 'redis',
    async publish(channel, payload) {
      await pub.publish(channel, JSON.stringify(payload));
    },
    async subscribe(channel, handler) {
      const listener = (message) => {
        try {
          handler(JSON.parse(message));
        } catch (err) {
          console.error('[redis parse]', err.message);
        }
      };
      await sub.subscribe(channel, listener);
      return () => sub.unsubscribe(channel, listener);
    },
    async close() {
      await sub.quit();
      await pub.quit();
    },
  };
}
