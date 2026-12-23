import express from 'express';
import { authRoutes, requireAuth, requireRole } from './auth.js';

export function createApp(db, secret) {
  const app = express();
  app.use(express.json({ limit: '10kb' }));

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRoutes(db, secret));

  app.get('/api/matches', async (req, res) => {
    const docs = await db.collection('matches').find().toArray();
    res.json({ matches: docs.map(({ _id, title, status }) => ({ id: _id, title, status })) });
  });

  // Placeholder until the simulator is built; the admin check is already real
  app.post('/api/matches/:id/simulate', requireAuth(secret), requireRole('admin'),
    (req, res) => res.status(501).json({ error: 'simulator not built yet' }));

  app.use((err, req, res, next) => {
    const status = err.status ?? 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'server error' : 'bad request' });
  });
  return app;
}
