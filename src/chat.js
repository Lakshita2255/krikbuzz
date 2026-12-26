import { ObjectId } from 'mongodb';
import { moderateMessage } from './moderation.js';
import { createRateLimiter } from './rateLimit.js';

export function createChatService({ db, hub }) {
  // Required rate limit: 5 messages per 10 seconds per user
  const limiter = createRateLimiter({ maxRequests: 5, windowMs: 10_000, minIntervalMs: 0 });

  async function listMessages(matchId, limit = 50) {
    const docs = await db
      .collection('chatMessages')
      .find({ matchId, deleted: { $ne: true } })
      .sort({ createdAt: -1 })
      .limit(Math.min(100, Math.max(1, limit)))
      .toArray();

    return docs.reverse().map(serializeMessage);
  }

  function serializeMessage(m) {
    return {
      id: String(m._id),
      matchId: m.matchId,
      userId: m.userId,
      name: m.userName,
      role: m.role || 'fan',
      text: m.text,
      createdAt: m.createdAt instanceof Date ? m.createdAt.toISOString() : m.createdAt,
    };
  }

  async function postMessage({ matchId, user, text }) {
    const rate = limiter.check(`${matchId}:${user.sub}`);
    if (!rate.allowed) {
      return {
        status: 429,
        error:
          rate.reason === 'cooldown'
            ? `Slow down! Wait ${Math.ceil(rate.retryAfterMs / 1000)}s before sending again.`
            : `Rate limit reached. Try again in ${Math.ceil(rate.retryAfterMs / 1000)}s.`,
        retryAfterMs: rate.retryAfterMs,
      };
    }

    const mod = moderateMessage(text);
    if (!mod.allowed) {
      return {
        status: mod.flagged ? 422 : 400,
        error: mod.reason,
        flagged: Boolean(mod.flagged),
      };
    }

    const doc = {
      matchId,
      userId: String(user.sub),
      userName: user.name || 'Fan',
      role: user.role || 'fan',
      text: mod.text,
      deleted: false,
      createdAt: new Date(),
    };
    const res = await db.collection('chatMessages').insertOne(doc);
    doc._id = res.insertedId;
    const message = serializeMessage(doc);

    if (hub) {
      await hub.publish(matchId, { type: 'chat', message });
    }

    return { status: 201, message };
  }

  async function deleteMessage({ matchId, msgId, adminUser }) {
    if (!ObjectId.isValid(msgId)) {
      return { status: 400, error: 'invalid message id' };
    }
    const result = await db.collection('chatMessages').updateOne(
      { _id: new ObjectId(msgId), matchId },
      { $set: { deleted: true, deletedBy: String(adminUser.sub), deletedAt: new Date() } },
    );
    if (result.matchedCount === 0) {
      return { status: 404, error: 'message not found' };
    }
    if (hub) {
      await hub.publish(matchId, { type: 'chat_deleted', id: msgId });
    }
    return { status: 200, deleted: true, id: msgId };
  }

  return { listMessages, postMessage, deleteMessage, limiter };
}
