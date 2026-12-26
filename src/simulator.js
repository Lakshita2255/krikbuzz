import { DEFAULT_SCRIPT, MATCH_META } from './matchScript.js';
import { computeScoreboard, compactScore, isLegalBall, ballLabel } from './scoring.js';
import { generateCommentary, getInstantCommentary, buildInningsHighlights, buildInningsSummary } from './ai.js';
import { scoreOverPredictions } from './predictions.js';

export function createSimulator({
  db,
  hub,
  matchId = MATCH_META.id,
  script = DEFAULT_SCRIPT,
  intervalMs = Number(process.env.BALL_INTERVAL_MS || 3000),
  cyclePauseMs = Number(process.env.CYCLE_PAUSE_MS || 15_000),
}) {
  let cycle = 1;
  let scriptIndex = 0;
  let lastSeq = 0;
  let timer = null;
  let paused = false;
  let busy = false;
  let cycleBalls = [];
  let currentScoreboard = null;

  async function init() {
    const matchDoc = await db.collection('matches').findOne({ _id: matchId });
    const latestBall = await db
      .collection('balls')
      .find({ matchId })
      .sort({ seq: -1 })
      .limit(1)
      .next();

    cycle = matchDoc?.cycle ?? latestBall?.cycle ?? 1;
    lastSeq = Math.max(matchDoc?.lastSeq ?? 0, latestBall?.seq ?? 0);
    scriptIndex = matchDoc?.scriptIndex ?? 0;

    cycleBalls = await db
      .collection('balls')
      .find({ matchId, cycle })
      .sort({ seq: 1 })
      .toArray();

    // Align scriptIndex cleanly with number of balls bowled in this cycle
    if (cycleBalls.length > 0 && scriptIndex < cycleBalls.length) {
      scriptIndex = cycleBalls.length;
    }
    if (scriptIndex >= script.balls.length) {
      cycle += 1;
      scriptIndex = 0;
      cycleBalls = [];
    }

    currentScoreboard = computeScoreboard(cycleBalls, { matchId, cycle });

    // Seed a handful of opening balls on a brand-new database so first-time visitors immediately see live action
    if (lastSeq === 0 && script.balls.length >= 6) {
      await bowlCount(6, { silentDelay: true });
    }
  }

  async function persistMatchState() {
    await db.collection('matches').updateOne(
      { _id: matchId },
      {
        $set: {
          title: MATCH_META.title,
          shortTitle: MATCH_META.shortTitle,
          venue: MATCH_META.venue,
          format: MATCH_META.format,
          status: paused ? 'paused' : currentScoreboard?.status ?? 'live',
          cycle,
          scriptIndex,
          lastSeq,
          updatedAt: new Date(),
        },
      },
      { upsert: true },
    );
  }

  async function startNewCycle() {
    cycle += 1;
    scriptIndex = 0;
    cycleBalls = [];
    currentScoreboard = computeScoreboard([], { matchId, cycle });
    await persistMatchState();
    await hub.publish(matchId, {
      type: 'cycle_reset',
      cycle,
      lastSeq,
      scoreboard: currentScoreboard,
    });
    return currentScoreboard;
  }

  async function bowlOne() {
    if (scriptIndex >= script.balls.length) {
      await startNewCycle();
    }

    const template = script.balls[scriptIndex];
    const seq = lastSeq + 1;
    const now = new Date();

    const doc = {
      ...template,
      matchId,
      cycle,
      seq,
      scriptIndex,
      label: ballLabel(template),
      createdAt: now,
    };

    cycleBalls.push(doc);
    currentScoreboard = computeScoreboard(cycleBalls, { matchId, cycle });
    doc.score = compactScore(currentScoreboard);

    // M6(a): Attach instant template commentary immediately so the live feed NEVER blocks on LLM latency
    const instantText = getInstantCommentary(doc, currentScoreboard);
    doc.commentary = instantText;
    doc.commentarySource = 'template';

    await db.collection('balls').insertOne(doc);
    lastSeq = seq;
    const thisScriptIndex = scriptIndex;
    scriptIndex += 1;
    await persistMatchState();

    const payload = serializeBall(doc);
    await hub.publish(matchId, { type: 'ball', ...payload, scoreboard: currentScoreboard });

    // Background async LLM enrichment (only updates key moments when an API key is configured)
    if (process.env.GROQ_API_KEY || process.env.GEMINI_API_KEY) {
      const snapBoard = currentScoreboard;
      generateCommentary(db, doc, snapBoard, thisScriptIndex)
        .then(async (comm) => {
          if (comm.source !== 'template' && comm.text && comm.text !== instantText) {
            doc.commentary = comm.text;
            doc.commentarySource = comm.source;
            await db.collection('balls').updateOne(
              { matchId, seq },
              { $set: { commentary: comm.text, commentarySource: comm.source } },
            );
            await hub.publish(matchId, {
              type: 'commentary',
              seq,
              commentary: comm.text,
              commentarySource: comm.source,
            });
          }
        })
        .catch(() => {});
    }

    // If this legal delivery completed an over, score predictions for that over immediately
    if (isLegalBall(doc)) {
      const overBalls = cycleBalls.filter((b) => b.innings === doc.innings && b.over === doc.over);
      const legalCount = overBalls.filter(isLegalBall).length;
      if (legalCount === 6) {
        await scoreOverPredictions({
          db,
          matchId,
          cycle,
          innings: doc.innings,
          over: doc.over,
          overBalls,
          hub,
        });
      }
    }

    // G2: When an innings ends, publish AI innings summary with 3 highlights
    const nextTemplate = script.balls[scriptIndex];
    const inningsJustEnded =
      !nextTemplate || nextTemplate.innings !== doc.innings;
    if (inningsJustEnded) {
      const innStats = currentScoreboard.inningsSummary?.[doc.innings];
      const highlights = buildInningsHighlights(innStats);
      await hub.publish(matchId, {
        type: 'innings_summary',
        cycle,
        innings: doc.innings,
        summary: buildInningsSummary(currentScoreboard),
        highlights,
      });
    }

    return payload;
  }

  async function bowlCount(count = 1) {
    const safeCount = Math.max(1, Math.min(24, Math.floor(Number(count) || 1)));
    while (busy) {
      await new Promise((r) => setTimeout(r, 25));
    }
    busy = true;
    const bowled = [];
    try {
      for (let i = 0; i < safeCount; i++) {
        bowled.push(await bowlOne());
      }
    } finally {
      busy = false;
    }
    return bowled;
  }

  function scheduleNext(delay) {
    if (timer) clearTimeout(timer);
    if (paused) return;
    timer = setTimeout(async () => {
      if (paused) return;
      try {
        if (busy) {
          scheduleNext(200);
          return;
        }
        busy = true;
        try {
          if (scriptIndex >= script.balls.length) {
            await startNewCycle();
          } else {
            await bowlOne();
          }
        } finally {
          busy = false;
        }
      } catch (err) {
        console.error('[simulator tick]', err.message);
      }
      const nextDelay = scriptIndex >= script.balls.length ? cyclePauseMs : intervalMs;
      scheduleNext(nextDelay);
    }, delay);
    timer.unref?.();
  }

  function start() {
    paused = false;
    scheduleNext(intervalMs);
  }

  function pause() {
    paused = true;
    if (timer) clearTimeout(timer);
    timer = null;
    persistMatchState().catch(() => {});
  }

  function resume() {
    paused = false;
    scheduleNext(intervalMs);
    persistMatchState().catch(() => {});
  }

  function stop() {
    paused = true;
    if (timer) clearTimeout(timer);
    timer = null;
  }

  function getState() {
    return {
      matchId,
      cycle,
      scriptIndex,
      scriptLength: script.balls.length,
      lastSeq,
      paused,
      intervalMs,
      scoreboard: currentScoreboard ?? computeScoreboard(cycleBalls, { matchId, cycle }),
    };
  }

  function getCycleBalls() {
    return cycleBalls;
  }

  function getScoreboard() {
    return currentScoreboard ?? computeScoreboard(cycleBalls, { matchId, cycle });
  }

  return { init, start, pause, resume, stop, bowlCount, startNewCycle, getState, getCycleBalls, getScoreboard };
}

export function serializeBall(doc) {
  return {
    seq: doc.seq,
    cycle: doc.cycle,
    matchId: doc.matchId,
    innings: doc.innings,
    over: doc.over,
    ball: doc.ball,
    legal: isLegalBall(doc),
    battingTeam: doc.battingTeam,
    bowlingTeam: doc.bowlingTeam,
    batter: doc.batter,
    bowler: doc.bowler,
    runs: doc.runs,
    extraRuns: doc.extraRuns ?? 0,
    totalRuns: doc.totalRuns ?? (doc.runs ?? 0) + (doc.extraRuns ?? 0),
    extra: doc.extra ?? null,
    wicket: Boolean(doc.wicket),
    dismissal: doc.dismissal ?? null,
    outBatter: doc.outBatter ?? null,
    label: doc.label ?? ballLabel(doc),
    score: doc.score ?? null,
    commentary: doc.commentary ?? '',
    commentarySource: doc.commentarySource ?? 'template',
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : doc.createdAt,
  };
}
