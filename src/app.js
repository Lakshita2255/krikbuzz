import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { authRoutes, requireAuth, requireRole } from './auth.js';
import { computeScoreboard, PREDICTION_BUCKETS } from './scoring.js';
import { serializeBall } from './simulator.js';
import { placePrediction, getUserPredictions, getLeaderboard } from './predictions.js';
import { createChatService } from './chat.js';
import { answerMatchQuestion, buildInningsSummary, buildInningsHighlights, llmProviderName } from './ai.js';
import { createRateLimiter } from './rateLimit.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(__dirname, '../client/dist');

export function createApp(db, secret, { simulator = null, hub = null } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  // Basic security headers + dev CORS support
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const origin = req.headers.origin;
    if (origin && (origin.includes('localhost') || origin.includes('127.0.0.1'))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    next();
  });

  const chatService = createChatService({ db, hub });
  const askLimiter = createRateLimiter({ maxRequests: 12, windowMs: 30_000, minIntervalMs: 800 });

  async function resolveMatchCycle(matchId) {
    if (simulator && simulator.getState().matchId === matchId) {
      return simulator.getState().cycle;
    }
    const m = await db.collection('matches').findOne({ _id: matchId });
    return m?.cycle ?? 1;
  }

  async function loadMatchBallsAndBoard(matchId) {
    if (simulator && simulator.getState().matchId === matchId) {
      return {
        cycle: simulator.getState().cycle,
        balls: simulator.getCycleBalls(),
        scoreboard: simulator.getScoreboard(),
      };
    }
    const cycle = await resolveMatchCycle(matchId);
    const balls = await db.collection('balls').find({ matchId, cycle }).sort({ seq: 1 }).toArray();
    return { cycle, balls, scoreboard: computeScoreboard(balls, { matchId, cycle }) };
  }

  // Health & diagnostics
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      aiProvider: llmProviderName(),
      hub: hub ? hub.stats() : null,
    });
  });

  app.use('/api/auth', authRoutes(db, secret));

  app.get('/api/matches', async (req, res) => {
    const docs = await db.collection('matches').find().toArray();
    res.json({
      matches: docs.map((m) => ({
        id: m._id,
        title: m.title,
        shortTitle: m.shortTitle,
        venue: m.venue,
        format: m.format,
        status: m.status,
        cycle: m.cycle ?? 1,
        lastSeq: m.lastSeq ?? 0,
      })),
    });
  });

  // Live scoreboard
  app.get('/api/matches/:id/scoreboard', async (req, res) => {
    const { scoreboard } = await loadMatchBallsAndBoard(req.params.id);
    res.json(scoreboard);
  });

  // Match summary (grounded AI overview + 3 highlights, bonus G2)
  app.get('/api/matches/:id/summary', async (req, res) => {
    const { scoreboard } = await loadMatchBallsAndBoard(req.params.id);
    const activeInn = scoreboard.inningsSummary?.[scoreboard.activeInnings];
    res.json({
      matchId: req.params.id,
      cycle: scoreboard.cycle,
      summary: buildInningsSummary(scoreboard),
      highlights: buildInningsHighlights(activeInn),
      score: `${scoreboard.runs}/${scoreboard.wickets}`,
      overs: scoreboard.overs,
      equation: scoreboard.equation,
      updatedAt: scoreboard.updatedAt,
    });
  });

  // Balls catch-up endpoint: GET /api/matches/:id/balls?since=<seq>&limit=100
  app.get('/api/matches/:id/balls', async (req, res) => {
    const matchId = req.params.id;
    const sinceParam = req.query.since;
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));

    if (sinceParam !== undefined && sinceParam !== '') {
      const since = Number(sinceParam);
      if (!Number.isFinite(since) || since < 0) {
        return res.status(400).json({ error: 'since must be a non-negative number' });
      }
      const docs = await db
        .collection('balls')
        .find({ matchId, seq: { $gt: Math.floor(since) } })
        .sort({ seq: 1 })
        .limit(limit)
        .toArray();
      return res.json({
        matchId,
        since: Math.floor(since),
        count: docs.length,
        balls: docs.map(serializeBall),
      });
    }

    // Without ?since=, return the most recent balls in ascending order
    const docs = await db
      .collection('balls')
      .find({ matchId })
      .sort({ seq: -1 })
      .limit(limit)
      .toArray();
    docs.reverse();
    res.json({
      matchId,
      count: docs.length,
      balls: docs.map(serializeBall),
    });
  });

  // Predictions
  app.get('/api/matches/:id/predictions/meta', async (req, res) => {
    const { scoreboard } = await loadMatchBallsAndBoard(req.params.id);
    res.json({
      buckets: PREDICTION_BUCKETS,
      pointsExact: 10,
      pointsAdjacent: 3,
      pointsPerCorrect: 10,
      cycle: scoreboard.cycle,
      currentOver: scoreboard.currentOver,
      nextPredictOver: scoreboard.nextPredictOver,
      status: scoreboard.status,
    });
  });

  app.get('/api/matches/:id/predictions/me', requireAuth(secret), async (req, res) => {
    const cycle = await resolveMatchCycle(req.params.id);
    const predictions = await getUserPredictions(db, req.params.id, cycle, req.user.sub);
    res.json({ matchId: req.params.id, cycle, predictions });
  });

  app.post('/api/matches/:id/predictions', requireAuth(secret), async (req, res) => {
    const matchId = req.params.id;
    const { innings, over, bucket, choice } = req.body ?? {};
    const { cycle, scoreboard } = await loadMatchBallsAndBoard(matchId);

    const parsedInnings = innings !== undefined ? Number(innings) : scoreboard.activeInnings;
    const parsedOver = over !== undefined ? Number(over) : scoreboard.currentOver + 1;
    const rawBucket = bucket !== undefined ? bucket : choice;

    const result = await placePrediction({
      db,
      user: req.user,
      matchId,
      cycle,
      scoreboard,
      innings: parsedInnings,
      over: parsedOver,
      bucket: typeof rawBucket === 'string' ? rawBucket.trim() : rawBucket,
    });

    if (result.error) return res.status(result.status).json({ error: result.error });
    res.status(result.status).json({ prediction: result.prediction });
  });

  app.get('/api/matches/:id/leaderboard', async (req, res) => {
    const leaderboard = await getLeaderboard(db, req.params.id);
    res.json({ matchId: req.params.id, leaderboard });
  });

  // Live Chat & Moderation
  app.get('/api/matches/:id/chat', async (req, res) => {
    const limit = Number(req.query.limit) || 50;
    const messages = await chatService.listMessages(req.params.id, limit);
    res.json({ matchId: req.params.id, messages });
  });

  app.post('/api/matches/:id/chat', requireAuth(secret), async (req, res) => {
    const result = await chatService.postMessage({
      matchId: req.params.id,
      user: req.user,
      text: req.body?.text,
    });
    if (result.error) {
      return res.status(result.status).json({ error: result.error, retryAfterMs: result.retryAfterMs, flagged: result.flagged });
    }
    res.status(201).json({ message: result.message });
  });

  app.delete('/api/matches/:id/chat/:msgId', requireAuth(secret), requireRole('admin'), async (req, res) => {
    const result = await chatService.deleteMessage({
      matchId: req.params.id,
      msgId: req.params.msgId,
      adminUser: req.user,
    });
    if (result.error) return res.status(result.status).json({ error: result.error });
    res.json(result);
  });

  // Grounded "Ask the match" AI endpoint
  app.post('/api/matches/:id/ask', async (req, res) => {
    const key = req.headers.authorization || req.ip || 'anon';
    const rate = askLimiter.check(key);
    if (!rate.allowed) {
      return res.status(429).json({ error: 'Too many questions — please wait a second and try again.' });
    }

    const question = req.body?.question;
    if (typeof question !== 'string' || question.trim().length < 2) {
      return res.status(400).json({ error: 'question is required' });
    }

    const matchId = req.params.id;
    const { cycle, balls } = await loadMatchBallsAndBoard(matchId);
    const leaderboard = await getLeaderboard(db, matchId, 5);
    const answer = await answerMatchQuestion({
      db,
      matchId,
      cycle,
      balls,
      question,
      leaderboard,
    });
    res.json({ ...answer, aiProvider: llmProviderName() });
  });

  // Admin simulator controls
  app.get('/api/matches/:id/admin/status', requireAuth(secret), requireRole('admin'), (req, res) => {
    if (!simulator) return res.status(501).json({ error: 'simulator not attached' });
    res.json({
      ...simulator.getState(),
      hub: hub ? hub.stats() : null,
      aiProvider: llmProviderName(),
    });
  });

  app.post('/api/matches/:id/simulate', requireAuth(secret), requireRole('admin'), async (req, res) => {
    if (!simulator) return res.status(501).json({ error: 'simulator not built yet' });
    const action = req.body?.action;
    if (action === 'pause') {
      simulator.pause();
      return res.json({ status: 'paused', state: simulator.getState() });
    }
    if (action === 'resume') {
      simulator.resume();
      return res.json({ status: 'live', state: simulator.getState() });
    }
    if (action === 'restart') {
      const sb = await simulator.startNewCycle();
      return res.json({ status: 'restarted', scoreboard: sb });
    }
    const count = req.body?.count ?? 1;
    const bowled = await simulator.bowlCount(count);
    res.json({ bowledCount: bowled.length, balls: bowled, scoreboard: simulator.getScoreboard() });
  });

  // Serve built React Vite app when present (single Render deployment)
  if (fs.existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api/') && !req.path.startsWith('/ws')) {
        return res.sendFile(path.join(CLIENT_DIST, 'index.html'));
      }
      next();
    });
  } else {
    app.get('/', (req, res) => {
      res.json({
        name: 'Krikbuzz Live API',
        status: 'ok',
        hint: 'Run `npm run build` to build the frontend into client/dist.',
      });
    });
  }

  app.use((err, req, res, next) => {
    const status = err.status ?? 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'server error' : 'bad request' });
  });

  return app;
}
