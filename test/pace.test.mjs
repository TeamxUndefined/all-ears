import test from 'node:test';
import assert from 'node:assert/strict';
import { keepPitch, naturalness, passageAt, rateAt, skipAt } from '../public/pace.mjs';

const passages = [
  { id: 'a', start: 0.2, end: 12, decision: 'rest' },
  { id: 'b', start: 12, end: 18, decision: 'keep' },
  { id: 'c', start: 18.2, end: 29, decision: 'rest' },
  { id: 'd', start: 30, end: 33, decision: 'rest' },
  { id: 'e', start: 33, end: 35, decision: 'unsure' },
];

test('only the middle of a long passage nobody needs is faster', () => {
  assert.equal(rateAt(passages, 6), 1.4);
  for (const t of [0, 0.2, 12, 13, 17.99, 18.05, 29.9, 33, 34.9, 99]) assert.equal(rateAt(passages, t), 1, `at ${t}`);
  assert.ok(rateAt(passages, 31) > 1 && rateAt(passages, 33) === 1, 'unwanted speech stays fast until close to the wanted one');
});
test('the chosen speed stays between 1.2 and 2', () => {
  assert.equal(rateAt(passages, 6, 9), 2);
  assert.equal(rateAt(passages, 6, 0.2), 1.2);
});
test('speed eases up over 0.8 seconds, then settles over 0.9 before wanted speech', () => {
  assert.equal(rateAt(passages, 0.2), 1);
  assert.equal(rateAt(passages, 0.6), 1.2);
  assert.equal(rateAt(passages, 1), 1.4);
  let last = 2;
  for (let t = 10; t < 12; t = Math.min(12, t + 0.001)) {
    const rate = rateAt(passages, t, 2);
    assert.ok(rate <= last && last - rate < 0.0022, `at ${t}`);
    last = rate;
  }
  assert.equal(rateAt(passages, 12, 2), 1);
});
test('threads are completely open at natural speed', () => {
  for (const time of [13, 17.99, 34.9]) assert.equal(naturalness(passages, time), 1);
});

test('threads are completely closed at the top speed', () => {
  assert.equal(naturalness(passages, 6), 0);
  assert.equal(naturalness(passages, 6, 2), 0);
});

test('thread opening is monotone between natural and top speed', () => {
  const opening = Array.from({ length: 17 }, (_, i) => naturalness(passages, 0.2 + i * 0.8 / 16));
  const closing = Array.from({ length: 17 }, (_, i) => naturalness(passages, 11.1 + i * 0.9 / 16));
  assert.ok(opening.every((value, i) => !i || value <= opening[i - 1] + 1e-9));
  assert.ok(closing.every((value, i) => !i || value >= closing[i - 1] - 1e-9));
  assert.deepEqual([opening[0], opening.at(-1), closing[0], closing.at(-1)], [1, 0, 0, 1]);
});

test('voice has settled to natural speed at the start of every passage that matters', () => {
  const wanted = passages.filter((part) => part.decision !== 'rest');
  assert.ok(wanted.length > 0);
  for (const part of wanted) {
    assert.equal(rateAt(passages, part.start), 1, part.id);
    assert.ok(rateAt(passages, part.start - 1e-6) - 1 < 1e-10, part.id);
  }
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
  const u = (20.35 - 20.1) / 0.9;
  const expected = 1 + 0.4 * u ** 3 * (10 + u * (-15 + 6 * u));
  assert.ok(Math.abs(rateAt(joined, 20.1) - expected) < 1e-10);
  assert.equal(rateAt(joined, 20.55), 1);
});
test('without pitch protection the browser is not trusted with faster speech', () => {
  assert.equal(keepPitch({}), false);
  assert.equal(keepPitch({ webkitPreservesPitch: false }), true);
});
