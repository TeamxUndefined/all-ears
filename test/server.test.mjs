import test from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { byteRange, handleApi, scenes } from '../server/api.mjs';
import { firstStory, preparedWish } from '../tools/test-stories.mjs';
import { LIMITS, network, takeOne } from '../server/allowance.mjs';
import { createServer } from '../server/node.mjs';
import vercelEntry, { createVercelHandler, SPEND_LUA, VERCEL_MONEY } from '../server/vercel.mjs';

const SITE = 'https://all-ears.example';
const post = (path, body, headers = {}) =>
  new Request(SITE + path, { method: 'POST', body, headers: { origin: SITE, 'content-type': 'application/json', ...headers } });
const wish = (text, scene = firstStory) => post('/api/wish', JSON.stringify({ scene, wish: text }));
const yes = async () => true;

/** Stands in for Sarvam: answers with the given labels and copies the ids back. */
const sarvam = (labels, change = (x) => x, chance = 0.9) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith('/systemone')) return Response.json({ answers: { found: { type: 'noul', noul: chance } } });
    const sent = JSON.parse(JSON.parse(init.body).messages[1].content);
    const answer = {
      version: sent.version,
      audio_sha256: sent.audio_sha256,
      request_id: sent.request_id,
      decisions: Object.fromEntries(sent.parts.map((p, i) => [p.id, labels[i]])),
    };
    return Response.json(change({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(answer) } }] }));
  };
  return { calls, fetchImpl };
};
const LABELS = ['rest', 'rest', 'keep', 'keep', 'rest', 'rest', 'rest', 'rest', 'rest', 'rest'];

test('a wish asks Prism once and 105B twice, in different words, and comes back as a plan', async () => {
  const { calls, fetchImpl } = sarvam(LABELS);
  const answer = await handleApi(wish(preparedWish), { key: 'secret-key', take: yes, fetchImpl });
  const text = await answer.text();
  const plan = JSON.parse(text);
  assert.equal(plan.status, 'ready');
  assert.deepEqual(plan.parts.map((p) => p.decision).slice(0, 5), ['rest', 'unsure', 'keep', 'keep', 'rest']);
  assert.equal(calls.length, 3);
  const [a, b] = calls.filter((c) => c.url.endsWith('/completions')).map((c) => JSON.parse(c.init.body));
  assert.notEqual(a.messages[0].content, b.messages[0].content);
  assert.ok(JSON.parse(a.messages[1].content).request_id.length < 24, 'long ids get miscopied by the model');
  assert.ok(!text.includes('secret-key'));
});
const withoutLastPart = (envelope) => {
  const clone = structuredClone(envelope);
  clone.choices[0].message.content = clone.choices[0].message.content.replace(`,"${scenes[firstStory].parts.at(-1).id}":"rest"`, '');
  return clone;
};

test('cut off, miscopied or incomplete answers never become a plan', async () => {
  const broken = [
    (e) => ({ choices: [{ ...e.choices[0], finish_reason: 'length' }] }),
    (e) => ({ choices: [{ ...e.choices[0], message: { content: e.choices[0].message.content.replace('wish-', 'wisj-') } }] }),
    withoutLastPart,
    () => ({ choices: [] }),
  ];
  for (const change of broken) {
    const { fetchImpl } = sarvam(LABELS, change);
    const answer = await handleApi(wish('Martha'), { key: 'k', take: yes, fetchImpl });
    assert.equal((await answer.json()).status, 'unavailable');
  }
});
test('a wish that the recording says nothing about never speeds anything up', async () => {
  const { fetchImpl } = sarvam(LABELS, undefined, 0.02);
  const answer = await handleApi(wish('Where are the elephants?'), { key: 'k', take: yes, fetchImpl });
  assert.deepEqual(await answer.json(), { status: 'needs-clarification' });
});
test('one failure at Sarvam does not switch wishes off for the next visitor', async () => {
  const down = await handleApi(wish('Martha'), { key: 'k', take: yes, fetchImpl: async () => new Response('', { status: 500 }) });
  assert.equal((await down.json()).status, 'unavailable');
  const busy = await handleApi(wish('Martha'), { key: 'k', take: yes, fetchImpl: async () => new Response('', { status: 429 }) });
  assert.equal((await busy.json()).status, 'busy');
  const next = await handleApi(wish('Martha'), { key: 'k', take: yes, fetchImpl: sarvam(LABELS).fetchImpl });
  assert.equal((await next.json()).status, 'ready');
});
test('wrong input, other sites and used up allowance never reach Sarvam', async () => {
  const fetchImpl = () => assert.fail('Sarvam was called');
  const status = async (request, take = yes, key = 'k') => (await handleApi(request, { key, take, fetchImpl })).status;
  assert.equal(await status(wish('')), 400);
  assert.equal(await status(wish('x'.repeat(241))), 400);
  assert.equal(await status(wish('Martha', '__proto__')), 400);
  assert.equal(await status(post('/api/wish', 'not json')), 400);
  assert.equal(await status(post('/api/wish', 'x'.repeat(5000))), 400);
  assert.equal(await status(post('/api/wish', '{}', { origin: 'https://elsewhere.example' })), 403);
  assert.equal(await status(post('/api/voice', new Uint8Array(800_000), { 'content-type': 'audio/webm' })), 400);
  assert.equal(await status(post('/api/voice', 'hello', { 'content-type': 'text/plain' })), 400);
  assert.equal(await status(wish('Martha'), async () => false), 429);
  assert.equal(await status(wish('Martha'), yes, ''), 503);
  assert.equal(await status(new Request(SITE + '/api/anything')), 404);
});
test('a spoken wish comes back as one clean line', async () => {
  let form;
  const fetchImpl = async (_url, init) => {
    form = init.body;
    return Response.json({ transcript: '  मैरी को चाबी \n कैसे मिली?  ' });
  };
  const answer = await handleApi(post('/api/voice', new Uint8Array(2000), { 'content-type': 'audio/webm;codecs=opus' }), {
    key: 'k',
    take: yes,
    fetchImpl,
  });
  assert.deepEqual(await answer.json(), { status: 'ready', wish: 'मैरी को चाबी कैसे मिली?' });
  assert.equal(form.get('model'), 'saaras:v4');
});
test('the allowance is exact for a visitor and for the whole day', () => {
  const counts = new Map();
  const store = { get: (n) => counts.get(n) || 0, set: (n, v) => counts.set(n, v) };
  let mine = 0;
  while (takeOne(store, 'wish', 'me')) mine++;
  assert.equal(mine, LIMITS.wish.visitor);
  let all = mine;
  for (let v = 0; v < 1000; v++) if (takeOne(store, 'wish', 'visitor' + v)) all++;
  assert.equal(all, LIMITS.wish.day);
});
test('ranges for seeking', () => {
  assert.deepEqual(byteRange('bytes=0-1', 100), [0, 1]);
  assert.deepEqual(byteRange('bytes=90-', 100), [90, 99]);
  assert.deepEqual(byteRange('bytes=-10', 100), [90, 99]);
  assert.equal(byteRange('bytes=100-', 100), 'invalid');
  assert.equal(byteRange(undefined, 100), null);
});
test('the local server gives out the page and nothing outside its folder', async () => {
  const server = createServer({});
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (path) => (await fetch(base + path)).status;
  assert.equal(await get('/'), 200);
  assert.equal(await get(`/stories/${firstStory}/text.json`), 200);
  for (const path of ['/../package.json', '/%2e%2e/package.json', '/server/api.mjs', '/.env', '/assets/'])
    assert.equal(await get(path), 404, path);
  assert.deepEqual(await (await fetch(base + '/api/status')).json(), { live: false });
  server.close();
});
test('every passage is in order and has words', () => {
  for (const { parts, seconds } of Object.values(scenes)) {
    parts.forEach((p, i) => assert.ok(p.text && p.end > p.start && p.end <= seconds && (!i || p.start >= parts[i - 1].end)));
  }
});
test('one home with IPv6 is one visitor, two homes are two', () => {
  assert.equal(network('2001:db8::1'), network('2001:0db8:0:0:9:8:7:6'));
  assert.notEqual(network('2001:db8:1::1'), network('2001:db8:2::1'));
  assert.equal(network('203.0.113.7'), '203.0.113.7');
});
test('a vague wish costs nothing', async () => {
  const answer = await handleApi(wish('anything'), {
    key: 'k',
    take: () => assert.fail('counted'),
    fetchImpl: () => assert.fail('called'),
  });
  assert.equal((await answer.json()).status, 'needs-clarification');
});

test('vercel adapter fails closed without Redis or when Redis errors', async () => {
  const neverCalled = () => assert.fail('Sarvam must not be called');
  const noRedis = createVercelHandler({ key: 'secret-sarvam', redisUrl: '', redisToken: '', fetchImpl: neverCalled });
  const st = await (await noRedis(new Request(SITE + '/api/status'))).json();
  assert.deepEqual(st, { live: false });
  assert.equal((await noRedis(wish('Martha'))).status, 503);

  const brokenRedis = createVercelHandler({
    key: 'secret-sarvam',
    redisUrl: 'https://redis.example',
    redisToken: 'secret-redis',
    fetchImpl: async (url) => {
      if (url.startsWith('https://redis.example')) return new Response('boom', { status: 500 });
      return assert.fail('Sarvam called after Redis error');
    },
  });
  const blocked = await brokenRedis(wish('Martha'));
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), { status: 'budget' });

  const thrownRedis = createVercelHandler({
    key: 'secret-sarvam',
    redisUrl: 'https://redis.example',
    redisToken: 'secret-redis',
    fetchImpl: async (url) => {
      if (url.startsWith('https://redis.example')) throw new Error('network down');
      return assert.fail('Sarvam called after Redis timeout');
    },
  });
  assert.equal((await thrownRedis(wish('Martha'))).status, 429);
});

test('vercel adapter enforces Redis limit, hashes IP, and never leaks keys', async () => {
  const redisBodies = [];
  let allow = 1;
  const fakeSarvam = sarvam(LABELS).fetchImpl;
  const fetchImpl = async (url, init) => {
    if (url.startsWith('https://redis.example')) {
      assert.equal(init.headers.Authorization, 'Bearer secret-redis');
      redisBodies.push(init.body);
      return Response.json({ result: allow });
    }
    return fakeSarvam(url, init);
  };
  const handler = createVercelHandler({
    key: 'secret-sarvam',
    redisUrl: 'https://redis.example',
    redisToken: 'secret-redis',
    salt: 'daily-salt',
    fetchImpl,
  });
  assert.deepEqual(await (await handler(new Request(SITE + '/api/status'))).json(), { live: true });

  const ok = await handler(post('/api/wish', JSON.stringify({ scene: firstStory, wish: `${preparedWish} — is there a warm drink?` }), { 'x-forwarded-for': '203.0.113.42, 10.0.0.1' }));
  const okText = await ok.text();
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(okText).status, 'ready');
  assert.ok(!okText.includes('secret-sarvam') && !okText.includes('secret-redis'));
  assert.ok(ok.headers.get('X-Content-Type-Options') === 'nosniff');
  assert.ok(!redisBodies[0].includes('203.0.113.42'), 'raw IP must never reach Redis');
  assert.ok(redisBodies[0].includes('ae:'));

  // When Redis reports limit hit (0), Sarvam is never called.
  allow = 0;
  const over = await handler(wish('Martha?'));
  assert.equal(over.status, 429);
  assert.deepEqual(await over.json(), { status: 'budget' });

  // Cross-origin blocked before Redis.
  const before = redisBodies.length;
  const xorigin = await handler(post('/api/wish', JSON.stringify({ scene: firstStory, wish: `${preparedWish} — from another origin` }), { origin: 'https://evil.example' }));
  assert.equal(xorigin.status, 403);
  assert.equal(redisBodies.length, before);
});

/** A counter that answers `odd` to every command, and a Sarvam that must stay silent. */
const oddRedis = (odd) =>
  createVercelHandler({
    key: 'secret-sarvam',
    redisUrl: 'https://redis.example',
    redisToken: 'secret-redis',
    fetchImpl: async (url) => (url.startsWith('https://redis.example') ? odd() : assert.fail('Sarvam must not be called: ' + url)),
  });

/** One good request for every address that costs money. */
const paid = () => {
  const wav = Buffer.alloc(44 + 3200);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  [[16, 16, 4], [20, 1, 2], [22, 1, 2], [24, 16000, 4], [28, 32000, 4], [32, 2, 2], [34, 16, 2]].forEach(([at, v, n]) => wav.writeUIntLE(v, at, n));
  wav.write('data', 36);
  wav.writeUInt32LE(3200, 40);
  const file = (path, type, body) => post(path, body, { 'content-type': type });
  return [
    wish('Martha?'),
    file('/api/voice', 'audio/webm', 'some sound'),
    file('/api/pages', 'image/png', Buffer.from('89504e470d0a1a0a00', 'hex')),
    file('/api/transcribe', 'audio/wav', wav),
    post('/api/judge', JSON.stringify({ wish: 'Martha?', parts: [{ id: 'P001', text: 'Martha brought a rope.' }] })),
    post('/api/translate', JSON.stringify({ text: 'hello', from: 'en-IN', to: 'hi-IN' })),
    post('/api/speak', JSON.stringify({ text: 'hello', language: 'en-IN' })),
  ];
};

test('vercel: a counter that is missing, down or answers oddly lets no paid call through on any address', async () => {
  const answers = [
    () => assert.fail('down'),
    () => new Response('boom', { status: 500 }),
    () => new Response('not json'),
    () => Response.json({ error: 'WRONGPASS' }),
    () => Response.json({ result: null }),
    () => Response.json({ result: '1' }),
    () => Response.json({ result: 'OK' }),
  ];
  for (const odd of answers) {
    for (const request of paid()) {
      const answer = await oddRedis(odd)(request);
      assert.equal(answer.status, 429, request.url);
      assert.deepEqual(await answer.json(), { status: 'budget' });
    }
  }
  const bare = createVercelHandler({ key: 'secret-sarvam', fetchImpl: () => assert.fail('nothing to call') });
  for (const request of paid()) assert.equal((await bare(request)).status, 503, request.url);
});

test('vercel: wishes and spoken wishes are paid from the same daily money as everything else', async () => {
  assert.ok(VERCEL_MONEY.visitor < VERCEL_MONEY.day);
  const charged = [];
  const handler = createVercelHandler({
    key: 'secret-sarvam',
    redisUrl: 'https://redis.example',
    redisToken: 'secret-redis',
    env: { DAY_PAISE: '0' },
    fetchImpl: async (url, init) => {
      if (!url.startsWith('https://redis.example')) return assert.fail('Sarvam must not be called');
      const [, script, , , , ...args] = JSON.parse(init.body);
      if (script !== SPEND_LUA) return Response.json({ result: 1 }); // the count of uses still has room
      charged.push(args.slice(0, 3));
      return Response.json({ result: 0 });
    },
  });
  for (const request of paid().slice(0, 2)) assert.equal((await handler(request)).status, 429);
  assert.deepEqual(charged, [[10, VERCEL_MONEY.visitor, 0], [25, VERCEL_MONEY.visitor, 0]]);
});

test('vercel entry is a web handler, and every address the app calls has a function file', async () => {
  assert.equal(typeof vercelEntry.fetch, 'function');
  assert.equal((await vercelEntry.fetch(new Request(SITE + '/api/status'))).status, 200);
  const called = new Set();
  for (const name of readdirSync(new URL('../public/', import.meta.url)).filter((n) => n.endsWith('.mjs'))) {
    const code = readFileSync(new URL('../public/' + name, import.meta.url), 'utf8');
    for (const [, path] of code.matchAll(/['"`]\.?\/?api\/([a-z]+(?:\/[a-z]+)?)/g)) called.add(path);
  }
  assert.ok(called.has('pages/result') && called.has('wish'), [...called].join());
  for (const path of called) assert.equal((await import(`../api/${path}.mjs`)).default, vercelEntry, path);
});
