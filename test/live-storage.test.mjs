import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeBudget, provider, FIXTURE_KEY as KEY } from '../tools/blob-fixture.mjs';
import { createVercelHandler } from '../server/vercel.mjs';
import { readFile } from 'node:fs/promises';
import { createServer, recordingExtension } from '../server/node.mjs';
import { firstStory } from '../tools/test-stories.mjs';

const SITE = 'https://all-ears.example';
const request = (wish = 'Something memorable', origin = SITE) => new Request(`${SITE}/api/wish`, {
  method: 'POST', headers: { origin, 'content-type': 'application/json' },
  body: JSON.stringify({ scene: firstStory, wish }),
});

const configure = (store, env = {}) => createVercelHandler({
  key: KEY, budget: store, fetchImpl: provider(store).fetchImpl, env,
});
const limits = handler => handler(new Request(`${SITE}/api/limits`)).then(r => r.json());

test('local startup and real recordings use the same story-folder lookup', { skip: recordingExtension('khichdi') ? false : 'needs the recordings: npm run recordings' }, async (t) => {
  const index = JSON.parse(await readFile(new URL('../public/stories/index.json', import.meta.url), 'utf8'));
  for (const id of index.order) assert.equal(recordingExtension(id), 'm4a');
  assert.equal(recordingExtension('not-a-story'), null);
  const server = createServer({});
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const response = await fetch(`${serverUrl(server)}/api/recording?name=${index.order[0]}`);
  assert.deepEqual(await response.json(), { source: 'm4a' });
});

const serverUrl = server => `http://127.0.0.1:${server.address().port}`;

test('40 parallel callers through two handlers: exact ETag ledger, maximum never exceeded', async () => {
  const store = fakeBudget(39_600);
  const handlers = [configure(store, { TOTAL_PAISE: '40000' }), configure(store, { TOTAL_PAISE: '40000' })];
  const results = await Promise.all(Array.from({ length: 40 }, (_, i) => handlers[i % 2](request()).then(async response => ({
    code: response.status, body: await response.json(),
  }))));
  assert.ok(results.every(result => result.code === 200 || result.code === 429));
  const ready = results.filter(result => result.body.status === 'ready');
  assert.ok(ready.length > 0, 'normal paid work succeeds when credit is available');
  assert.ok(results.every(result => result.body.status === 'ready' || result.body.status === 'budget'));
  assert.ok(store.spent <= 40_000);
  assert.equal(store.spent, 39_600 + ready.length * 10);
  const next = await handlers[0](request());
  assert.equal(next.status, 429);
  assert.equal((await next.json()).status, 'budget');
  assert.equal((await limits(handlers[0])).left.remainingPaise, 40_000 - store.spent);
  assert.equal((await limits(handlers[0])).left.totalPaise, 40_000);
});

test('a lost first creation and conditional writes are read again, not blindly overwritten', async () => {
  const store = fakeBudget(0);
  // Two independent clients see no file. One duplicate first create must read the other's ETag.
  // Two separately created handlers race to create the first file.
  const first = configure(store), second = configure(store);
  const answers = await Promise.all([first(request()), second(request())]);
  assert.ok((await Promise.all(answers.map(answer => answer.json()))).every(answer => answer.status === 'ready'));
  assert.equal(store.spent, 20);
  store.forcedFailures.push('force-a-conflict');
  const before = store.etag;
  const pattern = provider(store);
  const good = createVercelHandler({ key: KEY, budget: store, fetchImpl: pattern.fetchImpl, random: () => .5, sleep: async () => {} });
  const result = await good(request());
  assert.equal(result.status, 200);
  assert.notEqual(store.etag, before, 'the failed conditional write was refreshed and retried');
  assert.ok(store.spent > 20);
});

test('reservation holds another caller until completion, and an explicit refusal settles it', async () => {
  const store = fakeBudget(0);
  store.mode = 'wait';
  const first = configure(store, { TOTAL_PAISE: '10' });
  const second = configure(store, { TOTAL_PAISE: '10' });
  const pending = first(request());
  const deadline = Date.now() + 2500;
  while (store.spent !== 10) {
    if (Date.now() > deadline) throw new Error('first reservation did not commit');
    await new Promise(resolve => setTimeout(resolve, 2));
  }
  const later = await second(request());
  assert.equal((await later.json()).status, 'budget');
  const answer = await pending;
  assert.equal(answer.status, 200);
  assert.equal(store.spent, 10);

  const fresh = fakeBudget(0);
  fresh.mode = 'busy';
  const admit = configure(fresh, { TOTAL_PAISE: '10' });
  const response = await admit(request());
  assert.equal((await response.json()).status, 'busy');
  assert.equal(fresh.spent, 0, 'explicit refusal releases the reservation after the response');
  const next = await admit(request());
  assert.equal((await next.json()).status, 'busy');
});

test('unreadable storage refuses paid work, exposes no secret, and leaves all six stories reachable', async () => {
  let providerCalls = 0;
  const badStore = {
    get: async () => { throw new Error('budget storage is unavailable'); },
    put: async () => { throw new Error('budget storage is unavailable'); },
  };
  const handler = createVercelHandler({
    key: KEY, budget: badStore, fetchImpl: async (url) => {
      if (String(url).startsWith(`${SITE}/stories/`)) return new Response(null, { status: 200 });
      providerCalls++;
      throw new Error('provider must not be reached');
    },
  });
  const budget = await (await handler(request())).json();
  assert.equal(budget.status, 'budget');
  assert.equal(providerCalls, 0);
  assert.ok(!('key' in budget));
  assert.ok(!JSON.stringify(budget).includes(KEY));
  {
    const limitsResponse = await handler(new Request(`${SITE}/api/limits`));
    assert.equal((await limitsResponse.json()).left, null);
  }
  const index = JSON.parse(await readFile(new URL('../public/stories/index.json', import.meta.url), 'utf8'));
  for (const id of index.order) {
    const reply = await handler(new Request(`${SITE}/api/recording?name=${encodeURIComponent(id)}`));
    assert.deepEqual(await reply.json(), { source: 'm4a' });
  }

  const missing = createVercelHandler({ key: KEY, fetchImpl: () => { providerCalls++; throw new Error('must not be reached'); } });
  assert.equal((await (await missing(new Request(`${SITE}/api/status`))).json()).live, false);
  assert.equal((await (await missing(request())).json()).status, 'disabled');
  assert.equal(providerCalls, 0);
});
