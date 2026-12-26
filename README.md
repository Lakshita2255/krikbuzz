# Krikbuzz Live

A real-time, mobile-first cricket match centre with AI Match Overview, live ball-by-ball commentary, over-run predictions, moderated fan chat, grounded "Ask the Match" Q&A, offline PWA scorecard support, and optional Redis multi-instance WebSocket scaling.

---

## Live Deployment & Test Logins
- **Live URL:** `https://your-service.onrender.com` *(update after deploying on Render)*
- **Health Check:** `/api/health`
- **Public Fan Account:** Sign up directly in the app (`role` is strictly forced to `fan` on the server).
- **Admin Account:** Configured via `ADMIN_EMAIL` and `ADMIN_PASSWORD` environment variables (never hardcoded).

---

## Architecture

One Render Web Service serves the React (Vite) frontend, REST API (`/api/*`), and WebSocket server (`/ws`) from a single URL.

```mermaid
flowchart LR
  Mobile["React PWA Client (Mobile & Desktop)"] -->|HTTPS REST| API["Express 5 API (/api/*)"]
  Mobile <-->|WSS /ws?matchId=demo&since=seq| WS["WebSocket Hub"]
  SIM["Match Simulator (20-over T20 loop)"] -->|Persist ball + seq + cycle| DB[("MongoDB Atlas")]
  SIM -->|Publish event| BUS["Pub/Sub Bus (Memory or Redis)"]
  BUS --> WS
  API <--> DB
  AI["Grounded AI Layer (Groq/Gemini optional + Cache/Templates)"] --> API
  AI --> SIM
  Mobile -.->|Offline snapshot| SW["Service Worker + localStorage"]
```

### Key Reliability Designs
1. **Loop-safe Sequence Numbers:** Every delivery gets a strictly increasing `seq` across restarts and demo loops, paired with a `cycle` number so predictions from a previous loop never collide with the new one.
2. **Zero-gap WebSocket Reconnect:** On reconnect (`/ws?matchId=demo&since=<lastSeq>`), the server **buffers incoming live balls first**, replays missed deliveries from MongoDB (`seq > since`), sends them in order, and then flushes the buffer while deduplicating by `seq`.
3. **Quota-safe AI Commentary:** Key deliveries (wickets, fours, sixes) optionally call Groq/Gemini once and cache results forever in `commentaryCache` keyed by script slot. When no API key is set (or quota is hit), deterministic templates deliver instant commentary.
4. **Grounded "Ask the Match":** The LLM (when configured) only classifies the question's intent. Actual statistics are always computed from fixed database queries (`scoreboard`, `battingCard`, `bowlingCard`, `extras`, `fallOfWickets`, `predictions`). Off-topic or future questions are refused instead of hallucinated.
5. **Double-Prediction Protection:** Server-side locking blocks current/past overs, and a unique MongoDB index on `{ userId, matchId, cycle, innings, over }` guarantees a user cannot predict the same over twice.
6. **Horizontal Scaling Ready (Optional Redis):** Setting `REDIS_URL` switches the hub bus from in-memory `EventEmitter` to Redis Pub/Sub so multiple WebSocket nodes fan out to every connected fan.

---

## Core Features
- **Live Scoreboard & Scorecard:** Runs, wickets, legal overs, CRR, target, RRR, chase equation, current over ball pills (`W`, `6`, `4`, `wd`, `nb`), batting & bowling tables, extras breakdown.
- **Original Fictional Match Script:** Deterministic 20-over-per-innings T20 clash (*Coastal Strikers vs Deccan Knights* at *Harbour Oval*).
- **Predictions & Leaderboard:** Predict next over runs (`0-5`, `6-10`, `11+`), server-enforced locking, automatic scoring on over completion (`+10 pts` exact, `+3 pts` adjacent bucket), live leaderboard with accuracy %.
- **Live Fan Chat & Moderation:** Real-time WebSocket chat, `5 messages / 10s` rate limiter, profanity/obfuscation filter returning HTTP `422` (`f u c k`, leetspeak, spam links, excessive caps), and admin delete controls.
- **Ask the Match & Voice Readout:** Grounded Q&A showing the exact DB query source tag, refusal badge for out-of-scope prompts, voice input (`SpeechRecognition`) + voice output (`speechSynthesis`), and wicket browser push notifications.
- **AI Innings Summary (G2):** 3 grounded innings highlights emitted automatically when an innings concludes and served via `/api/matches/:id/summary`.
- **Offline PWA Scorecard:** Installable web manifest, service worker app-shell/scorecard caching, and `localStorage` fallback snapshot with an offline banner.
- **Admin Controls:** `+1 Ball`, `+1 Over`, `Pause/Resume`, `New Cycle`, connected WebSocket client count, and bus mode.

---

## API Overview

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Server status, uptime, AI provider, WS hub stats |
| `POST` | `/api/auth/signup` | Public | Register a new `fan` user |
| `POST` | `/api/auth/login` | Public | Login and obtain JWT |
| `GET` | `/api/auth/me` | User | Validate current session |
| `GET` | `/api/matches` | Public | List matches |
| `GET` | `/api/matches/:id/scoreboard` | Public | Current full scoreboard & cards |
| `GET` | `/api/matches/:id/summary` | Public | Grounded match & innings overview |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Public | Catch-up ball feed after `seq` |
| `GET` | `/api/matches/:id/predictions/me` | User | Current user's predictions |
| `POST` | `/api/matches/:id/predictions` | User | Lock prediction for upcoming over |
| `GET` | `/api/matches/:id/leaderboard` | Public | Prediction points leaderboard |
| `GET` | `/api/matches/:id/chat` | Public | Recent non-deleted chat messages |
| `POST` | `/api/matches/:id/chat` | User | Send moderated, rate-limited message |
| `DELETE` | `/api/matches/:id/chat/:msgId` | Admin | Hide/delete a chat message |
| `POST` | `/api/matches/:id/ask` | Public | Grounded "Ask the Match" Q&A |
| `POST` | `/api/matches/:id/simulate` | Admin | Bowl balls, pause, resume, or start new cycle |
| `WS` | `/ws?matchId=demo&since=<seq>` | Public | Live events + zero-gap catch-up replay |

---

## Run Locally

```bash
# 1. Install backend & frontend dependencies
npm install
npm --prefix client install

# 2. Configure environment
cp .env.example .env
# Edit .env and fill in MONGODB_URI, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD

# 3. Build frontend and run server (serves /, /api, and /ws on :3000)
npm run build
npm start
```

For development with hot reload:
- Terminal 1: `npm run dev`
- Terminal 2: `npm --prefix client run dev` (proxies `/api` and `/ws` to `:3000`)

---

## Testing & Load Test

```bash
# Run unit tests (scoring, moderation, grounded AI, WS buffer-replay-dedup)
npm test

# Run full integration contract tests against a dedicated MongoDB test database
TEST_MONGODB_URI="mongodb://localhost:27017/krikbuzz_test" npm test

# Run 50-client concurrent WebSocket load test
BASE_URL=http://localhost:3000 ADMIN_EMAIL=... ADMIN_PASSWORD=... BALLS=5 npm run load-test
```

### Verified Local Results (Node 22 + MongoDB 8.2)
- **Automated suite (`npm test`):** **20/20 passed**, 0 failed, 0 skipped (`2.39s`)
- **50-client WebSocket load test (`npm run load-test`):**
  - Clients connected: `50/50` (`0` errors)
  - Clients with gaps: `0`
  - Duplicates: `0`
  - Out-of-order: `0`
  - Latency `p50 / p95 / max`: **`5ms / 11ms / 17ms`** (target: `< 1000ms`)

---

## Deploy on Render (Single Service)

1. Push this repository to GitHub (`package.json` is at the repository root — leave **Root Directory** blank).
2. Create a **Web Service** on Render connected to the repo (or use `render.yaml`).
   - **Build Command:** `npm install && npm run build`
   - **Start Command:** `npm start`
3. Add environment variables in Render Dashboard → **Environment**:
   - `MONGODB_URI` — MongoDB Atlas connection string with `/krikbuzz` before `?`
   - `JWT_SECRET` — random string (32+ characters)
   - `ADMIN_EMAIL` & `ADMIN_PASSWORD` — admin login credentials
   - *(Optional)* `GROQ_API_KEY` or `GEMINI_API_KEY` for LLM commentary/intent classification
   - *(Optional)* `REDIS_URL` for multi-instance WebSocket scaling

---

## Walkthrough Talking Points
- **Scaling to 100,000 fans:** A single Node process hits connection/fan-out limits first, followed by reconnect bursts hitting MongoDB. Fix: horizontally scale stateless WebSocket instances behind a load balancer, fan out via **Redis Pub/Sub** (already wired in `src/bus.js`), cache recent balls in Redis, and use jittered exponential backoff on reconnects.
- **Preventing reconnect gaps:** Buffer incoming live events *before* reading MongoDB, replay missed rows in order, flush buffer while dropping `seq <= lastSeq`.
- **Preventing invented AI stats:** Decouple intent parsing from data retrieval; DB queries supply every numeric value in the response.

## Known Limits
- Render's free web tier sleeps after ~15 minutes without inbound traffic (~1 min cold start); an external uptime ping to `/api/health` every 10 minutes keeps it warm for demos.
- Single-match demo (`demo`) uses an in-process simulator loop; multi-node production deployments should run a single dedicated simulator worker publishing via Redis.
- Rate limiter is in-memory per instance (swap for Redis counters in multi-instance production).
