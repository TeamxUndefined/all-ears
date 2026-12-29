import test from 'node:test';
import assert from 'node:assert/strict';
import { keepPitch, passageAt, rateAt, skipAt } from '../public/pace.mjs';

const passages = [
  { id: 'a', start: 0.2, end: 12, decision: 'rest' },
  { id: 'b', start: 12, end: 18, decision: 'keep' },
  { id: 'c', start: 18.2, end: 29, decision: 'rest' },
  { id: 'd', start: 30, end: 33, decision: 'rest' },
  { id: 'e', start: 33, end: 35, decision: 'unsure' },
];

test('only the middle of a long passage nobody needs is faster', () => {
  assert.equal(rateAt(passages, 6), 1.4);
  for (const t of [0, 0.2, 12, 13, 17.99, 18.05, 29.9, 31, 33, 34.9, 99]) assert.equal(rateAt(passages, t), 1, `at ${t}`);
});
test('the chosen speed stays between 1.2 and 2', () => {
  assert.equal(rateAt(passages, 6, 9), 2);
  assert.equal(rateAt(passages, 6, 0.2), 1.2);
});
test('speed falls gently and is natural before the next passage begins', () => {
  let last = 2;
  for (let t = 10; t < 12; t += 0.01) {
    const rate = rateAt(passages, t, 2);
    assert.ok(rate <= last && last - rate < 0.02);
    last = rate;
  }
  assert.equal(rateAt(passages, 12, 2), 1);
});
test('a skip stays inside one passage and leaves its last two seconds', () => {
  assert.deepEqual(skipAt(passages, 2), { id: 'a', from: 2, to: 10 });
  assert.equal(skipAt(passages, 9.8), null);
  assert.equal(skipAt(passages, 13), null);
  assert.equal(passageAt(passages, 18.1), null);
});
test('consecutive rest passages separated by a breath gap stay smoothly fast', () => {
  const joined = [
    { id: 'r1', start: 0, end: 10, decision: 'rest' },
    { id: 'r2', start: 10.6, end: 20, decision: 'rest' },
    { id: 'k1', start: 20.6, end: 30, decision: 'keep' },
  ];
  assert.equal(rateAt(joined, 10.3), 1.4);
  assert.equal(rateAt(joined, 10.6), 1.4);
  assert.equal(rateAt(joined, 20.6), 1);
  assert.ok(rateAt(joined, 20.1) > 1 && rateAt(joined, 20.1) < 1.05);
});
test('without pitch protection the browser is not trusted with faster speech', () => {
  assert.equal(keepPitch({}), false);
  assert.equal(keepPitch({ webkitPreservesPitch: false }), true);
});
