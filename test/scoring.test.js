import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeScoreboard, formatOvers, overBucket } from '../src/scoring.js';
import { buildMatchScript } from '../src/matchScript.js';
import { scorePredictionBucket } from '../src/predictions.js';

test('formatOvers handles legal ball rollovers accurately', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(13), '2.1');
  assert.equal(formatOvers(120), '20.0');
});

test('overBucket classifies runs into 0-5, 6-10, 11+', () => {
  assert.equal(overBucket(0), '0-5');
  assert.equal(overBucket(5), '0-5');
  assert.equal(overBucket(6), '6-10');
  assert.equal(overBucket(10), '6-10');
  assert.equal(overBucket(11), '11+');
  assert.equal(overBucket(24), '11+');
});

test('wides and no-balls add runs without incrementing legal balls', () => {
  const balls = [
    { seq: 1, innings: 1, over: 0, ball: 1, legal: true, batter: 'A', bowler: 'B', runs: 4, extraRuns: 0, totalRuns: 4, extra: null, wicket: false },
    { seq: 2, innings: 1, over: 0, ball: 2, legal: false, batter: 'A', bowler: 'B', runs: 0, extraRuns: 1, totalRuns: 1, extra: 'wide', wicket: false },
    { seq: 3, innings: 1, over: 0, ball: 2, legal: false, batter: 'A', bowler: 'B', runs: 4, extraRuns: 1, totalRuns: 5, extra: 'no-ball', wicket: false },
    { seq: 4, innings: 1, over: 0, ball: 2, legal: true, batter: 'A', bowler: 'B', runs: 0, extraRuns: 2, totalRuns: 2, extra: 'bye', wicket: false },
    { seq: 5, innings: 1, over: 0, ball: 3, legal: true, batter: 'A', bowler: 'B', runs: 0, extraRuns: 0, totalRuns: 0, extra: null, wicket: true, dismissal: 'bowled', outBatter: 'A' },
  ];

  const sb = computeScoreboard(balls, { maxOvers: 5, cycle: 1 });
  assert.equal(sb.runs, 12);
  assert.equal(sb.wickets, 1);
  assert.equal(sb.legalBalls, 3);
  assert.equal(sb.overs, '0.3');
  assert.equal(sb.runRate, 24);
  assert.equal(sb.inningsSummary[1].extras.wides, 1);
  assert.equal(sb.inningsSummary[1].extras.noBalls, 1);
  assert.equal(sb.inningsSummary[1].extras.byes, 2);
  assert.equal(sb.inningsSummary[1].extras.total, 4);
  // Byes are not charged to bowler B (12 - 2 = 10)
  const bowlerB = sb.inningsSummary[1].bowlingCard.find((x) => x.name === 'B');
  assert.equal(bowlerB.runs, 10);
  assert.equal(bowlerB.wickets, 1);
  assert.equal(bowlerB.overs, '0.3');
  // Wide doesn't count as ball faced; normal ball (4), no-ball (4), bye, and wicket DO count (4 balls faced, 8 runs)
  const batterA = sb.inningsSummary[1].battingCard.find((x) => x.name === 'A');
  assert.equal(batterA.runs, 8);
  assert.equal(batterA.balls, 4);
  assert.equal(batterA.out, true);
});

test('innings transition, target, required run rate, and match result', () => {
  const inn1 = Array.from({ length: 6 }, (_, i) => ({
    seq: i + 1,
    innings: 1,
    over: 0,
    ball: i + 1,
    legal: true,
    batter: 'A1',
    bowler: 'B1',
    runs: 2,
    extraRuns: 0,
    totalRuns: 2,
    extra: null,
    wicket: false,
  }));
  const inn2Start = [
    { seq: 7, innings: 2, over: 0, ball: 1, legal: true, batter: 'B1', bowler: 'A1', runs: 6, extraRuns: 0, totalRuns: 6, extra: null, wicket: false },
  ];
  const liveSb = computeScoreboard([...inn1, ...inn2Start], { maxOvers: 1, cycle: 1 });
  assert.equal(liveSb.activeInnings, 2);
  assert.equal(liveSb.target, 13);
  assert.equal(liveSb.status, 'live');
  assert.equal(liveSb.requiredRunRate, 8.4); // 7 runs in 5 balls

  const inn2Win = [
    ...inn2Start,
    { seq: 8, innings: 2, over: 0, ball: 2, legal: true, batter: 'B1', bowler: 'A1', runs: 6, extraRuns: 0, totalRuns: 6, extra: null, wicket: false },
    { seq: 9, innings: 2, over: 0, ball: 3, legal: true, batter: 'B1', bowler: 'A1', runs: 1, extraRuns: 0, totalRuns: 1, extra: null, wicket: false },
  ];
  const doneSb = computeScoreboard([...inn1, ...inn2Win], { maxOvers: 1, cycle: 1 });
  assert.equal(doneSb.status, 'completed');
  assert.match(doneSb.result, /won by 10 wickets/);
});

test('prediction scoring awards 10 for exact bucket and 3 for adjacent bucket', () => {
  assert.deepEqual(scorePredictionBucket('6-10', '6-10'), { points: 10, correct: true, adjacent: false });
  assert.deepEqual(scorePredictionBucket('0-5', '6-10'), { points: 3, correct: false, adjacent: true });
  assert.deepEqual(scorePredictionBucket('11+', '6-10'), { points: 3, correct: false, adjacent: true });
  assert.deepEqual(scorePredictionBucket('0-5', '11+'), { points: 0, correct: false, adjacent: false });
});

test('deterministic match script produces valid full 2-innings T20 data', () => {
  const s1 = buildMatchScript(2026);
  const s2 = buildMatchScript(2026);
  assert.equal(s1.balls.length, s2.balls.length);
  assert.equal(s1.target, s2.target);
  assert.ok(s1.firstInningsTotal > 80 && s1.firstInningsTotal < 260);
  const hasWide = s1.balls.some((b) => b.extra === 'wide');
  const hasNoBall = s1.balls.some((b) => b.extra === 'no-ball');
  const hasWicket = s1.balls.some((b) => b.wicket);
  assert.ok(hasWide && hasNoBall && hasWicket);
});
