import bcrypt from 'bcryptjs';
import { MongoClient } from 'mongodb';
import { MATCH_META } from './matchScript.js';

export async function initDb(url) {
  const client = await new MongoClient(url).connect();
  const db = client.db(); // database name comes from the connection string

  await db.collection('users').createIndex({ email: 1 }, { unique: true });
  await db.collection('balls').createIndex({ matchId: 1, seq: 1 }, { unique: true });
  await db.collection('balls').createIndex({ matchId: 1, cycle: 1, seq: 1 });
  await db.collection('predictions').createIndex(
    { userId: 1, matchId: 1, cycle: 1, innings: 1, over: 1 },
    { unique: true },
  );
  await db.collection('predictions').createIndex({ matchId: 1, cycle: 1, innings: 1, over: 1, scored: 1 });
  await db.collection('chatMessages').createIndex({ matchId: 1, createdAt: -1 });
  await db.collection('commentaryCache').createIndex({ key: 1 }, { unique: true });

  await db.collection('matches').updateOne(
    { _id: MATCH_META.id },
    {
      $setOnInsert: {
        title: MATCH_META.title,
        shortTitle: MATCH_META.shortTitle,
        venue: MATCH_META.venue,
        format: MATCH_META.format,
        status: 'live',
        cycle: 1,
        scriptIndex: 0,
        lastSeq: 0,
        createdAt: new Date(),
      },
    },
    { upsert: true },
  );

  return { db, client };
}

export async function seedAdmin(db, email, password) {
  if (!email || !password) return;
  await db.collection('users').updateOne(
    { email: email.trim().toLowerCase() },
    {
      $setOnInsert: {
        name: 'Admin',
        passwordHash: await bcrypt.hash(password, 10),
        role: 'admin',
        createdAt: new Date(),
      },
    },
    { upsert: true },
  );
}
