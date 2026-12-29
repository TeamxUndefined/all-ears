import test from 'node:test';
import assert from 'node:assert/strict';
import { locate, makeDeck, timeline } from '../public/deck.mjs';

class Sound extends EventTarget {
  #src = '';
  get src() { return this.#src; }
  set src(v) { this.#src = v; this.currentTime = 0; }
  currentTime = 0;
  duration = NaN;
  paused = true;
  readyState = 4;
  playbackRate = 1;
  async play() { this.paused = false; }
  pause() { this.paused = true; }
  removeAttribute() { this.src = ''; }
}
const tick = () => new Promise((r) => setImmediate(r));
const items = [{ order: 0, text: 'a'.repeat(130) }, { order: 3, text: 'b'.repeat(260) }];

test('passages lie one after another on one line of time', () => {
  const list = [{ seconds: 10 }, { seconds: 20 }];
  assert.deepEqual(timeline(list), [{ start: 0, end: 10 }, { start: 10, end: 30 }]);
  assert.deepEqual(locate(list, 12), { index: 1, offset: 2 });
  assert.deepEqual(locate(list, 99), { index: 1, offset: 20 });
});

test('plays one, fetches one ahead, moves on, and ends', async () => {
  const sound = new Sound();
  const asked = [];
  const deck = makeDeck(sound, items, { load: async (i) => (asked.push(i.order), { status: 'ready', url: 'u' + i.order }) });
  assert.equal(deck.duration, 30);
  await deck.play();
  await tick();
  assert.deepEqual(asked, [0, 3]);
  sound.duration = 8;
  sound.dispatchEvent(new Event('durationchange'));
  assert.equal(deck.duration, 28);
  sound.currentTime = 8;
  sound.dispatchEvent(new Event('ended'));
  await tick();
  assert.equal(sound.src, 'u3');
  assert.equal(deck.currentTime, 8);
  assert.equal(deck.paused, false);
  sound.dispatchEvent(new Event('ended'));
  assert.equal(deck.ended, true);
  assert.equal(deck.paused, true);
});

test('seeking lands inside the right passage, and a tapped one goes into its place', async () => {
  const sound = new Sound();
  const deck = makeDeck(sound, items, { load: async (i) => ({ status: 'ready', url: 'u' + i.order }) });
  deck.currentTime = 15;
  await deck.play();
  assert.equal(sound.src, 'u3');
  assert.equal(sound.currentTime, 5);
  await deck.add({ order: 1, text: 'c' });
  assert.deepEqual(deck.items.map((i) => i.order), [0, 1, 3]);
  assert.equal(sound.src, 'u1');
});

test('when speech cannot be made it stops and says why', async () => {
  const why = [];
  const deck = makeDeck(new Sound(), items, { load: async () => ({ status: 'budget' }), failed: (s) => why.push(s) });
  await deck.play();
  assert.deepEqual(why, ['budget']);
  assert.equal(deck.paused, true);
});

test('dropping a passage removes it and keeps at least one in the queue', async () => {
  const sound = new Sound();
  const deck = makeDeck(sound, items.map((x, i) => ({ ...x, id: 'P' + i })), {
    load: async (i) => ({ status: 'ready', url: 'u' + i.order }),
  });
  await deck.play();
  assert.equal(deck.drop('P0'), true);
  assert.deepEqual(deck.items.map((x) => x.id), ['P1']);
  assert.equal(deck.drop('P1'), false);
  assert.equal(deck.items.length, 1);
});
