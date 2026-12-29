// One test for each fault a second reader found in the first version of own material.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { handleApi } from '../server/api.mjs';
import { MONEY, refundPaise, spendPaise } from '../server/allowance.mjs';
import { countPages } from '../server/own.mjs';
import { createServer } from '../server/node.mjs';
import { languageOf, messageFor, voiceLanguages } from '../public/intake.mjs';
import { audioToPay, makePipeline } from '../public/pipeline.mjs';
import { wavBytes } from '../public/passages.mjs';

const SITE = 'https://all-ears.example';
const post = (path, body, type = 'application/json') =>
  new Request(SITE + path, { method: 'POST', body, headers: { origin: SITE, 'content-type': type } });
const latin = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const refs = (n) => Array.from({ length: n }, (_, i) => `${i + 10} 0 R`).join(' ');

/** Calls our API and records what was booked: charges as positive, refunds as negative. */
async function call(request, fetchImpl) {
  const booked = [];
  const answer = await handleApi(request, {
    key: 'k',
    take: async () => true,
    spend: async (paise) => (booked.push(paise), true),
    refund: async (paise) => booked.push(-paise),
    sleep: async () => {},
    fetchImpl,
  });
  return { code: answer.status, body: await answer.json(), booked, sum: booked.reduce((a, b) => a + b, 0) };
}

// ---------- 1: normal PDFs ----------

test('a bookmark-style name tree is not counted as pages', async () => {
  const two =
    '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R/Names<</Dests 7 0 R>>>>endobj\n' +
    '2 0 obj<</Type/Pages/Count 2/Kids[3 0 R 4 0 R]>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R>>endobj\n4 0 obj<</Type/Page/Parent 2 0 R>>endobj\n' +
    `7 0 obj<</Kids[${refs(11)}]>>endobj\n%%EOF`;
  assert.equal(await countPages(latin(two)), 2);
});

// ---------- 2: the counter cannot be hung ----------

const objStm = (body) => {
  const data = deflateSync(Buffer.from(body));
  return new Uint8Array(
    Buffer.concat([
      Buffer.from(`%PDF-1.7\n5 0 obj<</Type/ObjStm/N 1/Filter/FlateDecode/Length ${data.length}>>stream\n`),
      data,
      Buffer.from('\nendstream\nendobj\n%%EOF'),
    ]),
  );
};

test('hostile files are counted or refused quickly', async () => {
  const hostile = [
    objStm('<</Kids [' + '1'.repeat(400_000) + ']>>'),
    objStm('<<'.repeat(200_000)),
    objStm('<</Type/Pages '.repeat(20_000)),
    objStm(' '.repeat(29_000_000)),
    latin('%PDF-1.4\n<</Kids [' + '1'.repeat(1_000_000) + ']>>'),
    latin('%PDF-1.4\n' + '('.repeat(1_000_000)),
    latin('%PDF-1.4\n' + '1 0 obj<</Filter/FlateDecode>>stream\nx\nendstream\n'.repeat(60_000)),
  ];
  // Wide enough for a busy machine; a walk that went quadratic would take minutes.
  for (const [i, bytes] of hostile.entries()) {
    const since = performance.now();
    await countPages(bytes);
    const took = performance.now() - since;
    assert.ok(took < 8000, `file ${i} took ${Math.round(took)} ms`);
  }
});

// ---------- 3: under-charged pages ----------

test('a page tree with a nested dictionary still states its twenty pages', async () => {
  const file = '%PDF-1.4\n2 0 obj<</Type/Pages/Resources<</Font<<>>>>/Count 20/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page>>endobj\n%%EOF';
  assert.equal(await countPages(latin(file)), 20);
});

test('pages Sarvam finds beyond our count are charged once, when the job ends', async () => {
  let total = 4;
  let status = 'running';
  const fetchImpl = async (url) => {
    if (url.endsWith('/parse')) return Response.json({ job_id: '019ff577-91b7-7dde-b128-c5f418d06881' });
    if (url.endsWith('/results')) return Response.json({ documents: [{ pages: [{ page_num: 1, blocks: [{ text: 'Words.' }] }] }] });
    return Response.json({ status, usage: { pages_total: total, pages_processed: 1 } });
  };
  const started = await call(post('/api/pages', png, 'image/png'), fetchImpl);
  const look = () => call(post('/api/pages/result', JSON.stringify({ job: started.body.job })), fetchImpl);
  for (let i = 0; i < 3; i++) assert.deepEqual((await look()).booked, []);
  status = 'completed';
  const done = await look();
  assert.deepEqual([done.body.status, done.booked], ['ready', [150]]);
  total = 20;
  const long = await look();
  assert.deepEqual([long.code, long.body.status, long.sum], [413, 'too-many-pages', 950]);
});

// ---------- 4: one person cannot eat the day ----------

test('the day holds at least three visitors', () => {
  assert.ok(MONEY.day >= 3 * MONEY.visitor);
  assert.ok(MONEY.visitor >= 1025, 'the stated 20 minutes of audio must still fit one visitor');
});

// ---------- 5: failures do not cost money ----------

const speak = () => post('/api/speak', JSON.stringify({ text: 'a'.repeat(100), language: 'en-IN' }));

test('what Sarvam turns away is given back; a fault of unknown cost stays booked', async () => {
  for (const [status, sum] of [[429, 0], [402, 0], [500, 20]]) {
    assert.equal((await call(speak(), async () => new Response('', { status }))).sum, sum, String(status));
  }
});

test('a busy reading is asked again by itself, and the wish is charged once', async () => {
  const seen = new Map();
  const fetchImpl = async (url, init) => {
    const name = url.endsWith('/systemone') ? 'prism' : JSON.parse(JSON.parse(init.body).messages[1].content).request_id;
    seen.set(name, (seen.get(name) ?? 0) + 1);
    if (name === 'wish-second' && seen.get(name) === 1) return new Response('', { status: 429 });
    if (name === 'prism') return Response.json({ answers: { found: { noul: 0.9 } } });
    const sent = JSON.parse(JSON.parse(init.body).messages[1].content);
    const content = JSON.stringify({ version: sent.version, audio_sha256: sent.audio_sha256, request_id: sent.request_id, decisions: { P001: 'keep' } });
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content } }] });
  };
  const out = await call(post('/api/judge', JSON.stringify({ wish: 'the well', parts: [{ id: 'P001', text: 'The well.' }] })), fetchImpl);
  assert.equal(out.body.status, 'ready');
  assert.equal(out.booked.length, 1);
  assert.deepEqual([...seen.values()].sort(), [1, 1, 2]);
});

test('a refund never takes a total below nothing', () => {
  const counts = new Map();
  const store = { get: (n) => counts.get(n) || 0, set: (n, v) => counts.set(n, v) };
  spendPaise(store, 'a', 100);
  refundPaise(store, 'a', 40);
  assert.deepEqual([store.get('paise:a'), store.get('paise:all')], [60, 60]);
  refundPaise(store, 'a', 900);
  assert.deepEqual([store.get('paise:a'), store.get('paise:all')], [0, 0]);
});

test('the local server gives the money back', async () => {
  const server = createServer({ key: 'k', fetchImpl: async () => new Response('', { status: 429 }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  await fetch(base + '/api/speak', { method: 'POST', headers: { origin: base }, body: JSON.stringify({ text: 'a'.repeat(100), language: 'en-IN' }) });
  assert.equal((await (await fetch(base + '/api/limits')).json()).left.visitorPaise, MONEY.visitor);
  server.close();
});

function standIn(routes) {
  const calls = [];
  const fetchImpl = async (path) => {
    const name = path.replace(/^\.|\?.*$/g, '');
    calls.push(name);
    const nth = calls.filter((c) => c === name).length;
    return { json: async () => routes(name, nth) };
  };
  return { calls, pipeline: makePipeline({ fetchImpl, sleep: async () => {} }) };
}

test('after a failed piece of audio, only the missing pieces are sent again', async () => {
  const samples = new Float32Array(16000 * 70);
  const kept = new Map();
  const word = { status: 'ready', language: 'hi-IN', words: [{ text: 'word.', start: 1, end: 2 }] };
  const first = standIn((_, n) => (n === 3 ? { status: 'unavailable' } : word));
  assert.equal((await first.pipeline.readAudio(samples, { kept })).status, 'unavailable');
  assert.ok(kept.size >= 2);
  const missing = first.calls.length - kept.size;
  assert.ok(audioToPay(samples, kept) < audioToPay(samples, new Map()) / 2);
  const again = standIn(() => word);
  const out = await again.pipeline.readAudio(samples, { kept });
  assert.equal(out.status, 'ready');
  assert.ok(again.calls.length <= missing + 1 && again.calls.length < first.calls.length);
  assert.equal(out.language, 'hi-IN');
});

const ready = { status: 'ready', pages: [{ page: 1, blocks: [{ text: 'Words.', tag: 'paragraph', order: 0 }] }] };

test('one failed look at a page job does not throw the job away', async () => {
  const flaky = standIn((name, n) => (name === '/api/pages' ? { status: 'reading', job: 'j' } : n < 3 ? { status: 'unavailable' } : ready));
  assert.equal((await flaky.pipeline.readPages([{ blob: 'a', type: 'image/png' }])).status, 'ready');
});

test('a page already paid for is not uploaded again', async () => {
  const kept = [];
  const files = [{ blob: 'a', type: 'image/png' }, { blob: 'b', type: 'image/png' }];
  const first = standIn((name, n) => (name === '/api/pages' ? (n === 2 ? { status: 'unavailable' } : { status: 'reading', job: 'j' }) : ready));
  assert.equal((await first.pipeline.readPages(files, { kept })).status, 'unavailable');
  const again = standIn((name) => (name === '/api/pages' ? { status: 'reading', job: 'k' } : ready));
  assert.equal((await again.pipeline.readPages(files, { kept })).passages.length, 1);
  assert.equal(again.calls.filter((c) => c === '/api/pages').length, 1);
});

// ---------- 6: languages ----------

test('Marathi, Nepali and Urdu are not taken for another language', () => {
  assert.equal(languageOf('ही एक जुनी गोष्ट आहे आणि ती सर्वांना माहीत आहे.'), 'mr-IN');
  assert.equal(languageOf('यह एक पुरानी कहानी है और सब इसे जानते हैं।'), 'hi-IN');
  assert.equal(languageOf('यो एउटा पुरानो कथा हो र सबैलाई थाहा छ।'), 'ne-IN');
  assert.equal(languageOf('یہ ایک پرانی کہانی ہے'), 'ur-IN');
});

test('every passage gets a voice Bulbul has, also with "As it is"', () => {
  assert.deepEqual(voiceLanguages('यह है।', '', 'hi-IN'), { from: 'hi-IN', to: 'hi-IN' });
  assert.deepEqual(voiceLanguages('शाळा मोठी.', 'hi-IN', 'mr-IN'), { from: 'mr-IN', to: 'hi-IN' });
  assert.deepEqual(voiceLanguages('1914 - 1918', '', 'gu-IN'), { from: 'gu-IN', to: 'gu-IN' });
  assert.deepEqual(voiceLanguages('1914 - 1918', '', 'auto'), { from: 'en-IN', to: 'en-IN' });
  assert.deepEqual(voiceLanguages('یہ ایک کہانی ہے', '', 'hi-IN'), { from: 'ur-IN', to: 'hi-IN' });
  assert.deepEqual(voiceLanguages('1914', '', 'ur-IN'), { from: 'ur-IN', to: 'hi-IN' });
  assert.deepEqual(voiceLanguages('A story.', 'ta-IN', 'en-IN'), { from: 'en-IN', to: 'ta-IN' });
});

// ---------- 7, 8, 9 ----------

const source = (path) => readFileSync(new URL('../public/' + path, import.meta.url), 'utf8');

test('the cover does not claim that material stays on the page', () => {
  assert.doesNotMatch(source('app.mjs'), /only on this page/);
});

test('the fade for long passages touches only own material', () => {
  const rules = source('style.css').split('\n').filter((l) => /#words\b/.test(l) && /mask-image: linear-gradient/.test(l));
  assert.equal(rules.length, 1);
  assert.match(rules[0], /^\[data-scene='own'\] #words/);
});

test('every failure has words of its own', () => {
  const statuses = ['empty', 'wrong-type', 'too-big', 'too-many-pages', 'pages-unknown', 'too-long', 'too-long-text', 'unreadable', 'nothing-heard', 'needs-clarification', 'budget', 'disabled', 'busy', 'timeout', 'offline', 'invalid-input', 'forbidden', 'bad-audio'];
  const said = statuses.map(messageFor);
  assert.equal(new Set([...said, messageFor('something-else')]).size, statuses.length + 1);
});

// ---------- second review: saved again, asked again ----------

const leaves = (n, body) => Array.from({ length: n }, (_, i) => `${i + 3} 0 obj${body}endobj\n`).join('');
const tree = (n) => `2 0 obj<</Type/Pages/Count ${n}/Kids[${Array.from({ length: n }, (_, i) => `${i + 3} 0 R`).join(' ')}]>>endobj\n`;
const saved = (n) => `${tree(n)}${leaves(n, '<</Type/Page/Parent 2 0 R>>')}%%EOF\n`;

test('a PDF saved again after it was marked or signed keeps its number of pages', async () => {
  const noted = leaves(6, '<</Type/Page/Parent 2 0 R/Annots[99 0 R]>>');
  assert.equal(await countPages(latin(`%PDF-1.4\n${saved(6)}${tree(6)}${noted}%%EOF`)), 6);
  const again = `3 0 obj<</Type/Page/Parent 2 0 R/Annots[99 0 R]>>endobj\n%%EOF\n`;
  assert.equal(await countPages(latin(`%PDF-1.4\n${saved(1)}${again.repeat(5)}`)), 1);

  // The same, with the rewritten objects packed in an object stream.
  const bodies = Array.from({ length: 6 }, () => '<</Type/Page>>');
  const head = bodies.map((b, i) => `${i + 3} ${i * b.length}`).join(' ') + ' ';
  const data = deflateSync(Buffer.from(head + bodies.join('')));
  const packed = Buffer.concat([
    Buffer.from(`%PDF-1.7\n${saved(6)}20 0 obj<</Type/ObjStm/N 6/First ${head.length}/Filter/FlateDecode/Length ${data.length}>>stream\n`),
    data,
    Buffer.from('\nendstream\nendobj\n%%EOF'),
  ]);
  assert.equal(await countPages(new Uint8Array(packed)), 6);
});

test('a later save cannot make real pages look fewer', async () => {
  const hidden = `%PDF-1.4\n${saved(11)}${tree(1)}${leaves(11, '<</Type/Font>>')}%%EOF`;
  assert.equal(await countPages(latin(hidden)), 11);
  const twice = `%PDF-1.4\n${'3 0 obj<</Type/Page>>endobj\n'.repeat(4)}%%EOF`;
  assert.equal(await countPages(latin(twice)), 4);
});

test('a result that could not be fetched is not charged again when the app asks again', async () => {
  let fetches = 0;
  let allow = 0;
  const booked = [];
  const sarvam = async (url) => {
    if (url.endsWith('/parse')) return Response.json({ job_id: '019ff577-91b7-7dde-b128-c5f418d06881' });
    if (url.endsWith('/status')) return Response.json({ status: 'completed', usage: { pages_total: 3 } });
    if (++fetches <= allow) return new Response('', { status: 500 });
    return Response.json({ documents: [{ pages: [{ page_num: 1, blocks: [{ text: 'Words.' }] }] }] });
  };
  const fetchImpl = (path, init) =>
    handleApi(new Request(SITE + path.slice(1), { ...init, headers: { ...init.headers, origin: SITE } }), {
      key: 'k',
      take: async () => true,
      spend: async (paise) => (booked.push(paise), true),
      sleep: async () => {},
      fetchImpl: sarvam,
    });
  allow = 3;
  const app = makePipeline({ fetchImpl, sleep: async () => {} });
  const out = await app.readPages([{ blob: png, type: 'image/png' }]);
  assert.equal(out.status, 'ready');
  assert.deepEqual(booked, [50, 100]);
});

test('judging gives nothing back when one of its calls may have been billed', async () => {
  const fetchImpl = async (url) => {
    if (url.endsWith('/systemone')) return new Response('', { status: 429 });
    throw Object.assign(new Error('slow'), { name: 'TimeoutError' });
  };
  const body = JSON.stringify({ wish: 'the well', parts: [{ id: 'P001', text: 'The well is deep.' }] });
  const out = await call(post('/api/judge', body, 'application/json'), fetchImpl);
  assert.deepEqual(out.booked, [out.sum]);
  assert.ok(out.sum > 0);
});
