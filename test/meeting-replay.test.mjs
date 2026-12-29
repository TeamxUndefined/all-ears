import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fromWords, groupsOf, LIMITS_INPUT } from '../public/passages.mjs';
import { makePipeline, audioToPay } from '../public/pipeline.mjs';
import { handleApi } from '../server/api.mjs';

const saved = JSON.parse(await readFile(new URL('./fixtures/meeting-replay.json', import.meta.url), 'utf8'));

test('the saved 54-second call keeps all its wanted passages after sentence splitting', async () => {
  // These are the actual words and normalized answers saved from the real call.
  // The provider is not called again: only its recorded answers are replayed.
  const parts = fromWords(saved.words);
  assert.equal(parts.at(-1).end, 54.050000000000004);
  assert.deepEqual(parts, saved.passages);
  assert.equal(groupsOf(parts).length, 1);
  const requests = [];
  const pipeline = makePipeline({
    fetchImpl: async (path, { body }) => {
      requests.push({ path, input: JSON.parse(body) });
      return { json: async () => saved.answer };
    },
    sleep: async () => {},
  });
  const plan = await pipeline.judge(parts, saved.wish);
  assert.deepEqual(plan, saved.expectedPlan);
  assert.deepEqual(requests, [{
    path: './api/judge',
    input: { wish: saved.wish, parts: parts.map(({ id, text }) => ({ id, text })) },
  }]);
});

test('a twenty-minute recording stays within judge batching, output and price limits', async () => {
  // Dense, short, punctuated speech: forty complete batches, including three-
  // digit passage numbers, all at or under twenty minutes. No audio leaves here.
  const words = Array.from({ length: 2400 }, (_, i) => ({
    text: ['Complete', 'the', i % 3 === 2 ? 'action.' : 'next'][i % 3],
    start: i / 2,
    end: i / 2 + 0.25,
  }));
  const parts = fromWords(words);
  assert.equal(parts.at(-1).end, 1199.75);
  assert.ok(parts.at(-1).end <= LIMITS_INPUT.audioSeconds);
  assert.ok(parts.every((part) => part.text.length <= 900));
  const groups = groupsOf(parts);
  assert.equal(groups.length, 40);
  assert.ok(groups.every((group) => group.length <= LIMITS_INPUT.judgeParts));

  let charged = 0;
  const charges = [];
  const plans = [];
  let presenceCalls = 0;
  let modelCalls = 0;
  const paidRoot = 'http://all-ears.test';
  const providerKey = 'local-test-key-only';
  const api = (request) => handleApi(request, {
    key: providerKey,
    take: async () => false,
    spend: async (paise) => {
      // This mirrors a reserve-before-work budget. The four-hundred-rupee
      // lifetime counter is shared by callers, not increased for this recording.
      assert.ok(Number.isInteger(paise) && paise > 0);
      if (charged + paise > 40000) return false;
      charged += paise;
      charges.push(paise);
      return true;
    },
    fetchImpl: async (url, init) => {
      assert.ok(String(url).startsWith('https://api.sarvam.ai/'));
      assert.equal(init.headers['api-subscription-key'], providerKey);
      if (String(url).endsWith('/systemone')) {
        presenceCalls++;
        return Response.json({ answers: { found: { noul: 0.95 } } });
      }
      assert.ok(String(url).endsWith('/v2/chat/completions'));
      modelCalls++;
      const body = JSON.parse(init.body);
      const input = JSON.parse(body.messages[1].content);
      assert.equal(body.max_tokens, 500 + 20 * input.parts.length);
      const decisions = Object.fromEntries(input.parts.map((part) => [part.id, part.id === input.parts[0].id ? 'keep' : 'rest']));
      // Each model answer is complete for this group's exact IDs and request ID.
      return Response.json({
        choices: [{
          finish_reason: 'stop',
          message: { content: JSON.stringify({ version: input.version, audio_sha256: input.audio_sha256, request_id: input.request_id, decisions }) },
        }],
      });
    },
  });
  const pipeline = makePipeline({
    fetchImpl: (path, { body, headers }) => api(new Request(new URL(path, paidRoot), {
      method: 'POST',
      headers: { ...headers, origin: paidRoot },
      body,
    })),
    sleep: async () => {},
  });
  const plan = await pipeline.judge(parts, 'the actions in this meeting');
  assert.equal(plan.status, 'ready');
  assert.equal(charges.length, groups.length);
  assert.equal(presenceCalls, groups.length);
  assert.equal(modelCalls, groups.length * 2);
  const audioPaise = audioToPay(new Float32Array(16000 * 1200), new Map());
  // Audio is billed from its measured chunks, including rounding at each cut.
  assert.equal(audioPaise, 1017);
  // The entire transcription and all forty short-sentence judge batches must fit
  // the same shared cap; a large input never gets a separate credit allowance.
  assert.equal(charged, 240);
  assert.ok(audioPaise + charged <= 40000, `audio ${audioPaise} + judging ${charged} paise`);
  console.log(`long-input estimate: ${parts.length} passages, ${groups.length} judge batches, ${audioPaise}+${charged}=${audioPaise + charged} paise`);
});
