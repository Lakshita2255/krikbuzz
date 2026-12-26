import { PREDICTION_BUCKETS, overBucket, ballRuns } from './scoring.js';

export const POINTS_EXACT = 10;
export const POINTS_ADJACENT = 3;

export function scorePredictionBucket(predicted, actual) {
  const pIdx = PREDICTION_BUCKETS.indexOf(predicted);
  const aIdx = PREDICTION_BUCKETS.indexOf(actual);
  if (pIdx === -1 || aIdx === -1) return { points: 0, correct: false, adjacent: false };
  const dist = Math.abs(pIdx - aIdx);
  if (dist === 0) return { points: POINTS_EXACT, correct: true, adjacent: false };
  if (dist === 1) return { points: POINTS_ADJACENT, correct: false, adjacent: true };
  return { points: 0, correct: false, adjacent: false };
}

// Validate whether a prediction for (innings, over) is currently open.
// Only upcoming overs (strictly greater than current over in active innings) are open.
export function checkPredictionWindow(scoreboard, innings, over) {
  if (!Number.isInteger(innings) || (innings !== 1 && innings !== 2)) {
    return { open: false, reason: 'innings must be 1 or 2' };
  }
  if (!Number.isInteger(over) || over < 0 || over >= scoreboard.maxOvers) {
    return { open: false, reason: `over must be between 0 and ${scoreboard.maxOvers - 1}` };
  }
  if (scoreboard.status === 'completed') {
    return { open: false, reason: 'match is completed — predictions are closed until the next cycle' };
  }
  if (innings < scoreboard.activeInnings) {
    return { open: false, reason: 'that innings is already completed' };
  }
  if (innings === scoreboard.activeInnings && over <= scoreboard.currentOver) {
    return { open: false, reason: `Over ${over + 1} is already locked (in progress or finished)` };
  }
  return { open: true };
}

export async function placePrediction({ db, user, matchId, cycle, scoreboard, innings, over, bucket }) {
  if (!PREDICTION_BUCKETS.includes(bucket)) {
    return { status: 400, error: `bucket must be one of: ${PREDICTION_BUCKETS.join(', ')}` };
  }

  const check = checkPredictionWindow(scoreboard, innings, over);
  if (!check.open) {
    return { status: 409, error: check.reason };
  }

  const doc = {
    userId: String(user.sub),
    userName: user.name || 'Fan',
    matchId,
    cycle,
    innings,
    over,
    bucket,
    choice: bucket,
    scored: false,
    actualRuns: null,
    actualBucket: null,
    points: 0,
    createdAt: new Date(),
  };

  try {
    const res = await db.collection('predictions').insertOne(doc);
    return {
      status: 201,
      prediction: {
        id: String(res.insertedId),
        innings,
        over,
        overLabel: `Over ${over + 1}`,
        bucket,
        choice: bucket,
        cycle,
        scored: false,
        points: 0,
      },
    };
  } catch (err) {
    if (err.code === 11000) {
      return { status: 409, error: `you already predicted Over ${over + 1}` };
    }
    throw err;
  }
}

// Score all unscored predictions for a completed over
export async function scoreOverPredictions({ db, matchId, cycle, innings, over, overBalls, hub }) {
  const actualRuns = overBalls.reduce((sum, b) => sum + ballRuns(b), 0);
  const actualBucket = overBucket(actualRuns);

  const pending = await db
    .collection('predictions')
    .find({ matchId, cycle, innings, over, scored: false })
    .toArray();

  if (pending.length === 0) return { scoredCount: 0, actualRuns, actualBucket };

  const ops = pending.map((p) => {
    const predicted = p.bucket ?? p.choice;
    const outcome = scorePredictionBucket(predicted, actualBucket);
    return {
      updateOne: {
        filter: { _id: p._id },
        update: {
          $set: {
            scored: true,
            actualRuns,
            actualBucket,
            points: outcome.points,
            correct: outcome.correct,
            adjacent: outcome.adjacent,
            scoredAt: new Date(),
          },
        },
      },
    };
  });

  await db.collection('predictions').bulkWrite(ops);

  if (hub) {
    const leaderboard = await getLeaderboard(db, matchId);
    await hub.publish(matchId, {
      type: 'predictions_scored',
      cycle,
      innings,
      over,
      overLabel: `Over ${over + 1}`,
      actualRuns,
      actualBucket,
      scoredCount: pending.length,
      leaderboard: leaderboard.slice(0, 10),
    });
  }

  return { scoredCount: pending.length, actualRuns, actualBucket };
}

export async function getUserPredictions(db, matchId, cycle, userId) {
  const docs = await db
    .collection('predictions')
    .find({ matchId, userId: String(userId) })
    .sort({ cycle: -1, innings: -1, over: -1 })
    .limit(30)
    .toArray();

  return docs.map((p) => ({
    id: String(p._id),
    cycle: p.cycle,
    innings: p.innings,
    over: p.over,
    overLabel: `Over ${p.over + 1}`,
    bucket: p.bucket ?? p.choice,
    choice: p.bucket ?? p.choice,
    scored: p.scored,
    actualRuns: p.actualRuns,
    actualBucket: p.actualBucket,
    correct: p.correct ?? null,
    adjacent: p.adjacent ?? false,
    points: p.points,
    isCurrentCycle: p.cycle === cycle,
    createdAt: p.createdAt,
  }));
}

export async function getLeaderboard(db, matchId, limit = 20) {
  const rows = await db
    .collection('predictions')
    .aggregate([
      { $match: { matchId } },
      {
        $group: {
          _id: '$userId',
          name: { $last: '$userName' },
          points: { $sum: '$points' },
          total: { $sum: 1 },
          scored: { $sum: { $cond: ['$scored', 1, 0] } },
          correct: { $sum: { $cond: [{ $eq: ['$correct', true] }, 1, 0] } },
        },
      },
      { $sort: { points: -1, correct: -1, scored: 1 } },
      { $limit: limit },
    ])
    .toArray();

  return rows.map((r, idx) => ({
    rank: idx + 1,
    userId: r._id,
    name: r.name || 'Fan',
    points: r.points,
    correct: r.correct,
    scored: r.scored,
    total: r.total,
    accuracy: r.scored > 0 ? Math.round((r.correct / r.scored) * 100) : 0,
  }));
}
