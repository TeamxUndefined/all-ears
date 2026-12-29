import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decide, isVague } from '../public/decide.mjs';
import { withMarks, askForPlan } from '../public/plan.mjs';
import { firstStory } from '../tools/test-stories.mjs';

const parts = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, text: id, topics: i % 2 ? ['door'] : ['tea'] }));
const say = (...labels) => Object.fromEntries(labels.map((l, i) => [parts[i].id, l]));
const decisions = (plan) => plan.parts.map((p) => p.decision);

test('faster only where both readings agree that a passage does not matter', () => {
  const plan = decide(say('rest', 'rest', 'keep', 'rest'), say('rest', 'rest', 'keep', 'keep'), parts, 'the door');
  assert.deepEqual(decisions(plan), ['rest', 'rest', 'keep', 'unsure']);
  assert.equal(plan.parts[1].basis, 'rest');
  assert.ok(plan.parts.every((part) => part.basis !== 'lead-in'));
});
test('one missing reading means no plan at all', () => {
  assert.equal(decide(null, say('rest', 'rest', 'keep', 'rest'), parts, 'the door').status, 'unavailable');
});
test('nothing found, or nothing asked, never speeds anything up', () => {
  const none = say('rest', 'rest', 'rest', 'rest');
  assert.equal(decide(none, none, parts, 'Where are the elephants?').status, 'needs-clarification');
  for (const wish of ['', '  ', 'whatever', 'कुछ भी', 'કંઈ પણ']) assert.ok(isVague(wish), wish);
});
test('when one reading misses the subject the other one counts, and faster still needs both', () => {
  const plan = decide(say('rest', 'rest', 'rest', 'rest'), say('rest', 'rest', 'keep', 'unsure'), parts, 'the door');
  assert.deepEqual(decisions(plan), ['rest', 'rest', 'keep', 'unsure']);
});
test('marks: this mattered protects, not for me speeds up, but never what both readings chose', () => {
  const plan = [
    { id: 'a', decision: 'unsure', basis: 'doubt' },
    { id: 'b', decision: 'rest', basis: 'rest' },
    { id: 'c', decision: 'unsure', basis: 'doubt' },
    { id: 'd', decision: 'keep', basis: 'keep' },
  ];
  assert.deepEqual(
    withMarks(plan, parts, { a: 'not-for-me' }).map((p) => p.decision),
    ['rest', 'rest', 'rest', 'keep'],
  );
  assert.deepEqual(
    withMarks(plan, parts, { b: 'not-for-me' }).map((p) => p.decision),
    ['unsure', 'rest', 'unsure', 'keep'],
  );
  assert.deepEqual(
    withMarks(plan, parts, { b: 'mattered' }).map((p) => p.decision),
    ['unsure', 'keep', 'unsure', 'keep'],
  );
});

test('every prepared wish has at least two distinct kept or natural passages', () => {
  const index = JSON.parse(readFileSync(new URL('../public/stories/index.json', import.meta.url), 'utf8'));
  for (const id of ['khichdi', 'kachbo', 'ball']) {
    const scene = JSON.parse(readFileSync(new URL(`../public/stories/${id}/text.json`, import.meta.url), 'utf8'));
    const positions = new Map(scene.parts.map((part) => [part.id, part.start]));
    for (const plan of index.stories[id].plans) {
      const naturalPassages = plan.parts.filter((part) => part.decision !== 'rest');
      assert.ok(naturalPassages.every((part) => positions.has(part.id)), `${id}: every prepared decision exists in the recording`);
      const distinctPositions = new Set(naturalPassages.map((part) => positions.get(part.id)));
      assert.ok(distinctPositions.size >= 2, `${id}: ${plan.wish}`);
    }
  }
});

test('wish failures explain the next action without promising audio or denying a match', async () => {
  const ask = (status) => askForPlan(firstStory, 'a wish', async () => Response.json({ status }));
  assert.deepEqual(await ask('needs-clarification'), {
    status: 'needs-clarification',
    message: "I couldn't choose passages for that wish. Try a particular topic, or listen at natural speed.",
  });
  assert.deepEqual(await ask('budget'), {
    status: 'budget',
    message: 'The free tries for this link are used up. The six stories still play, and you can run All Ears with your own key.',
  });
  assert.equal((await ask('disabled')).message, 'Live wishes are off here. The two prepared plans are still available.');
});
