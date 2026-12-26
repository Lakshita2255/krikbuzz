import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { ObjectId } from 'mongodb';

const publicUser = ({ _id, email, name, role }) => ({ id: String(_id), email, name, role });
// Compared against when the email is unknown, so both failures take similar time
const DUMMY_HASH = bcrypt.hashSync('no-such-user', 10);

export function verifyToken(token, secret) {
  return jwt.verify(token, secret, { algorithms: ['HS256'] });
}

export function authRoutes(db, secret) {
  const router = express.Router();
  const sign = (user) =>
    jwt.sign({ sub: String(user._id), name: user.name, role: user.role }, secret, { expiresIn: '7d' });

  router.post('/signup', async (req, res) => {
    const { email, password, name } = req.body ?? {};
    if (![email, password, name].every((v) => typeof v === 'string'))
      return res.status(400).json({ error: 'email, password and name are required' });
    if (!/^\S+@\S+\.\S+$/.test(email.trim()) || !name.trim() || name.trim().length > 50)
      return res.status(400).json({ error: 'invalid email or name' });
    if (password.length < 8 || Buffer.byteLength(password) > 72)
      return res.status(400).json({ error: 'password must be 8 to 72 characters' });

    const hash = await bcrypt.hash(password, 10);
    // role is never read from the request, so everyone who signs up is a fan
    const user = {
      email: email.trim().toLowerCase(),
      name: name.trim(),
      passwordHash: hash,
      role: 'fan',
      createdAt: new Date(),
    };
    try {
      await db.collection('users').insertOne(user); // adds user._id
    } catch (err) {
      if (err.code === 11000) return res.status(409).json({ error: 'email already registered' });
      throw err;
    }
    res.status(201).json({ token: sign(user), user: publicUser(user) });
  });

  router.post('/login', async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== 'string' || typeof password !== 'string')
      return res.status(400).json({ error: 'email and password are required' });
    const user = await db.collection('users').findOne({ email: email.trim().toLowerCase() });
    const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !ok) return res.status(401).json({ error: 'wrong email or password' });
    res.json({ token: sign(user), user: publicUser(user) });
  });

  router.get('/me', requireAuth(secret), async (req, res) => {
    try {
      const id = ObjectId.isValid(req.user.sub) ? new ObjectId(req.user.sub) : req.user.sub;
      const user = await db.collection('users').findOne({ _id: id });
      if (!user) return res.status(401).json({ error: 'account not found' });
      res.json({ user: publicUser(user) });
    } catch {
      res.status(401).json({ error: 'login required' });
    }
  });

  return router;
}

export const requireAuth = (secret) => (req, res, next) => {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  try {
    if (scheme !== 'Bearer' || !token) throw new Error('no token');
    req.user = verifyToken(token, secret);
  } catch {
    return res.status(401).json({ error: 'login required' });
  }
  next();
};

export const requireRole = (role) => (req, res, next) =>
  req.user?.role === role ? next() : res.status(403).json({ error: 'forbidden' });
