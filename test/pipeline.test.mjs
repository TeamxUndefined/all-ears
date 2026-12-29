import test from 'node:test';
import assert from 'node:assert/strict';
import { makePipeline } from '../public/pipeline.mjs';

/** A stand-in for our server. routes[path](body, calls) returns the answer. */
function server(routes) {
  const calls = [];
  const fetchImpl = async (path, { body, headers }) => {
    const name = path.replace(/^\.|\?.*$/g, '');
    const sent = headers['Content-Type'] === 'application/json' ? JSON.parse(body) : body;
    calls.push({ name, sent });
    return { json: async () => routes[name](sent, calls) };
  };
  return { calls, pipeline: makePipeline({ fetchImpl, sleep: async () => {} }) };
}
const passage = (i) => ({ id: 'P' + String(i).padStart(3, '0'), text: `passage ${i}` });

test('pages: polls until ready and keeps the page numbers of photos', async () => {
  let polls = 0;
  const { pipeline, calls } = server({
    '/api/pages': () => ({ status: 'reading', job: 'token', pages: 1 }),
    '/api/pages/result': () => (++polls % 2 ? { status: 'reading', done: 0, total: 1 } : { status: 'ready', pages: [{ page: 1, blocks: [{ text: 'Some words here.', tag: 'paragraph', order: 0 }] }] }),
  });
  const seen = [];
  const out = await pipeline.readPages([{ blob: 'a', type: 'image/jpeg' }, { blob: 'b', type: 'image/jpeg' }], { progress: (d, t) => seen.push(`${d}/${t}`) });
  assert.equal(out.status, 'ready');
  assert.match(out.passages.map((p) => p.text).join(' '), /Some words here\. Some words here\./);
  assert.equal(calls.filter((c) => c.name === '/api/pages').length, 2);
  assert.deepEqual(seen, ['0/2', '1/2']);
});

test('pages: an unreadable scan and a refusal stop the run', async () => {
  const one = server({ '/api/pages': () => ({ status: 'reading', job: 'j' }), '/api/pages/result': () => ({ status: 'unreadable' }) });
  assert.equal((await one.pipeline.readPages([{ blob: 'a', type: 'image/png' }])).status, 'unreadable');
  const two = server({ '/api/pages': () => ({ status: 'budget' }) });
  assert.equal((await two.pipeline.readPages([{ blob: 'a', type: 'image/png' }])).status, 'budget');
  assert.equal(two.calls.length, 1);
});

test('audio: cut in pieces under 30 s and the times are moved to their place', async () => {
  const { pipeline, calls } = server({
    '/api/transcribe': () => ({ status: 'ready', language: 'hi-IN', words: [{ text: 'word.', start: 1, end: 2 }] }),
  });
  const out = await pipeline.readAudio(new Float32Array(16000 * 70));
  assert.ok(calls.length >= 3 && calls.length <= 4);
  assert.ok(calls.every((c) => c.sent.length <= 44 + 30 * 32000));
  assert.equal(out.language, 'hi-IN');
  assert.equal(out.passages[0].start, 1);
  assert.ok(out.passages.at(-1).end > 40);
});

test('audio: silence is "nothing heard"', async () => {
  const { pipeline } = server({ '/api/transcribe': () => ({ status: 'nothing-heard', words: [] }) });
  assert.equal((await pipeline.readAudio(new Float32Array(16000))).status, 'nothing-heard');
});

test('judging goes in groups of 20, two at a time, and stops at the first failure', async () => {
  const parts = Array.from({ length: 45 }, (_, i) => passage(i + 1));
  const ready = (sent) => {
    const reading = Object.fromEntries(sent.parts.map((p) => [p.id, p.id === 'P001' ? 'keep' : 'rest']));
    return { status: 'ready', readings: [reading, reading], presence: 0.9 };
  };
  const seen = [];
  const good = server({ '/api/judge': ready });
  const plan = await good.pipeline.judge(parts, 'the first one', { progress: (d, t) => seen.push(`${d}/${t}`) });
  assert.equal(plan.status, 'ready');
  assert.equal(plan.parts[0].basis, 'keep');
  assert.deepEqual(seen, ['0/3', '1/3', '2/3', '3/3']);
  const bad = server({ '/api/judge': () => ({ status: 'budget' }) });
  assert.equal((await bad.pipeline.judge(parts, 'x y')).status, 'budget');
  assert.ok(bad.calls.length <= 2);
});

test('a voice is translated only when the language differs', async () => {
  const { pipeline, calls } = server({
    '/api/translate': () => ({ status: 'ready', text: 'translated' }),
    '/api/speak': (sent) => ({ status: 'ready', audio: 'AAAA', type: 'audio/mpeg', sent }),
  });
  await pipeline.voice('hello', 'en-IN', 'en-IN');
  await pipeline.voice('hello', 'en-IN', '');
  assert.deepEqual(calls.map((c) => c.name), ['/api/speak', '/api/speak']);
  const out = await pipeline.voice('hello', 'en-IN', 'hi-IN');
  assert.equal(out.text, 'translated');
  assert.deepEqual(calls.at(-1).sent, { text: 'translated', language: 'hi-IN' });
});

test('busy is tried again; no connection is "offline"; cancel stops', async () => {
  let n = 0;
  const busy = server({ '/api/speak': () => (++n < 3 ? { status: 'busy' } : { status: 'ready', audio: '', type: 'audio/mpeg' }) });
  assert.equal((await busy.pipeline.voice('a', 'en-IN', '')).status, 'ready');
  const off = makePipeline({ fetchImpl: async () => { throw new TypeError('network'); }, sleep: async () => {} });
  assert.equal((await off.voice('a', 'en-IN', '')).status, 'offline');
  const stop = new AbortController();
  stop.abort();
  const gone = makePipeline({ fetchImpl: () => assert.fail('called'), signal: stop.signal });
  assert.equal((await gone.judge([passage(1)], 'x')).status, 'cancelled');
});
