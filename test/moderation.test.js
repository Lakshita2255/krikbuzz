import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moderateMessage } from '../src/moderation.js';
import { createRateLimiter } from '../src/rateLimit.js';

test('moderation allows clean cricket chat including tricky substrings', () => {
  const clean = [
    'What a classic cover drive!',
    'Great pass of the ball to the keeper',
    'Brilliant class from the captain',
    'Honest assessment of the pitch right there',
    'That shot was unbelievable, pure 6!',
  ];
  for (const msg of clean) {
    const res = moderateMessage(msg);
    assert.equal(res.allowed, true, `should allow: "${msg}"`);
  }
});

test('moderation blocks profanity, spaced obfuscations, leetspeak, and spam links', () => {
  const blocked = [
    'you are fucking terrible',
    'f u c k this umpire',
    's.h.i.t bowling',
    'sh1t call bro',
    'check out https://spam.example.com',
    'THIS IS WAY TOO LOUD AND SHOUTY IN ALL CAPS',
    '   ',
  ];
  for (const msg of blocked) {
    const res = moderateMessage(msg);
    assert.equal(res.allowed, false, `should block: "${msg}"`);
  }
});

test('rate limiter enforces cooldown and window limits per user', () => {
  const limiter = createRateLimiter({ maxRequests: 2, windowMs: 1000, minIntervalMs: 0 });
  assert.equal(limiter.check('user1').allowed, true);
  assert.equal(limiter.check('user1').allowed, true);
  assert.equal(limiter.check('user1').allowed, false);
  // Independent user is unaffected
  assert.equal(limiter.check('user2').allowed, true);
});
