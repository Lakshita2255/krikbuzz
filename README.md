# Krikbuzz Live

## Run locally
1. `npm install`
2. Copy `.env.example` to `.env` and fill it in
3. `npm run dev`
4. Open http://localhost:3000/api/health

## Test
`TEST_MONGODB_URI=mongodb://localhost:27017/krikbuzz_test npm test` (use a separate database, not the live one)

## Deploy (Render + MongoDB Atlas)
1. Create a free MongoDB Atlas cluster, add a database user, allow Render to connect under Network Access, and copy the connection string (put `/krikbuzz` before the `?`)
2. Push this folder to GitHub
3. Create a Render Web Service: build `npm install`, start `npm start`
4. Add `MONGODB_URI`, `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
