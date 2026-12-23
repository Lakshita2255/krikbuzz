import { createApp } from './app.js';
import { initDb, seedAdmin } from './db.js';

const { MONGODB_URI, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, PORT = 3000 } = process.env;
if (!MONGODB_URI || !JWT_SECRET) throw new Error('Set MONGODB_URI and JWT_SECRET');

const { db } = await initDb(MONGODB_URI);
await seedAdmin(db, ADMIN_EMAIL, ADMIN_PASSWORD);
createApp(db, JWT_SECRET).listen(PORT, () => console.log(`listening on ${PORT}`));
