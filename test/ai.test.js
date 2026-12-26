import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuestionIntent, answerMatchQuestion } from '../src/ai.js';

const sampleBalls = [
  { seq: 1, innings: 1, over: 0, ball: 1, legal: true, batter: 'Aarav Mehta', bowler: 'Harshvardhan Gill', runs: 4, extraRuns: 0, totalRuns: 4, extra: null, wicket: false },
  { seq: 2, innings: 1, over: 0, ball: 2, legal: true, batter: 'Aarav Mehta', bowler: 'Harshvardhan Gill', runs: 6, extraRuns: 0, totalRuns: 6, extra: null, wicket: false },
  { seq: 3, innings: 1, over: 0, ball: 3, legal: false, batter: 'Aarav Mehta', bowler: 'Harshvardhan Gill', runs: 0, extraRuns: 1, totalRuns: 1, extra: 'wide', wicket: false },
  { seq: 4, innings: 1, over: 0, ball: 3, legal: true, batter: 'Aarav Mehta', bowler: 'Harshvardhan Gill', runs: 0, extraRuns: 0, totalRuns: 0, extra: null, wicket: true, dismissal: 'caught', outBatter: 'Aarav Mehta' },
];

test('parseQuestionIntent matches supported intents and rejects off-topic prompts', () => {
  assert.equal(parseQuestionIntent("what's the current score?")?.intent, 'score');
  assert.equal(parseQuestionIntent('Who is the top batter?')?.intent, 'top_batter');
  assert.equal(parseQuestionIntent('Who is the top scorer?')?.intent, 'top_batter');
  assert.equal(parseQuestionIntent('Runs in over 3')?.intent, 'specific_over');
  assert.equal(parseQuestionIntent('Runs in over 3')?.over, 2);
  assert.equal(parseQuestionIntent('Who will win the 2030 World Cup?'), null);
  assert.equal(parseQuestionIntent('Tell me a joke about cats'), null);
  assert.equal(parseQuestionIntent('What is the weather tomorrow?'), null);
});

test('answerMatchQuestion returns DB-grounded numbers and never hallucinates', async () => {
  const scoreAns = await answerMatchQuestion({
    db: null,
    matchId: 'demo',
    cycle: 1,
    balls: sampleBalls,
    question: "What's the current score?",
  });
  assert.equal(scoreAns.grounded, true);
  assert.equal(scoreAns.refused, false);
  assert.match(scoreAns.answer, /11\/1/);
  assert.match(scoreAns.answer, /0\.3/);

  const boundaryAns = await answerMatchQuestion({
    db: null,
    matchId: 'demo',
    cycle: 1,
    balls: sampleBalls,
    question: 'How many sixes and fours?',
  });
  assert.match(boundaryAns.answer, /1 fours and 1 sixes/);

  const refusedAns = await answerMatchQuestion({
    db: null,
    matchId: 'demo',
    cycle: 1,
    balls: sampleBalls,
    question: 'Who will win the 2030 World Cup?',
  });
  assert.equal(refusedAns.grounded, false);
  assert.equal(refusedAns.refused, true);
});
