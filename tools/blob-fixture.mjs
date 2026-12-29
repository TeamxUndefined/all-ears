// Local Blob contract fixture. Every read carries the same ETag as its JSON value.
import { BlobPreconditionFailedError } from '@vercel/blob';
import { BUDGET_FILE } from '../server/vercel.mjs';

export const FIXTURE_KEY = 'fixture-only-provider-key';

export function fakeBudget(spentPaise = 0) {
  let file = spentPaise ? { spentPaise, etag: 'v1' } : null;
  let generation = spentPaise ? 1 : 0;
  const forcedFailures = [], writes = [];
  const store = {
    reads: [], writes, forcedFailures,
    get: async () => {
      if (store.readFailure) throw new Error('budget unavailable');
      if (file) store.reads.push(file.etag);
      if (!file) return null;
      return {
        statusCode: 200,
        stream: new Response(JSON.stringify({ spentPaise: file.spentPaise })).body,
        blob: { pathname: BUDGET_FILE, etag: file.etag, contentType: 'application/json' },
      };
    },
    put: async (body, etag) => {
      if (forcedFailures.length) {
        forcedFailures.shift();
        throw new BlobPreconditionFailedError();
      }
      if (file === null && etag !== null) throw new BlobPreconditionFailedError();
      if (file !== null && etag !== file.etag) throw new BlobPreconditionFailedError();
      if (file !== null && etag === null) throw new Error('duplicate first creation');
      const value = JSON.parse(body);
      writes.push(value.spentPaise);
      file = { spentPaise: value.spentPaise, etag: `v${++generation}` };
      return { pathname: BUDGET_FILE, etag: file.etag };
    },
    get spent() { return file?.spentPaise ?? 0; },
    get etag() { return file?.etag ?? null; },
  };
  return store;
}

export function provider(store, key = FIXTURE_KEY) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith('https://all-ears.example/stories/')) return new Response(null, { status: 200 });
    if (!String(url).startsWith('https://api.sarvam.ai/')) throw new Error('unexpected external call');
    if (init.headers['api-subscription-key'] !== key) throw new Error('provider credential must come from the server only');
    calls.push(url);
    if (String(url).endsWith('/systemone')) return Response.json({ answers: { found: { type: 'noul', noul: store.mode === 'unclear' ? .01 : .9 } } });
    if (String(url).endsWith('/doc-ai/v1/job/parse')) return Response.json({ job_id: '019ff577-91b7-7dde-b128-c5f418d06881', status: 'pending' }, { status: 201 });
    if (String(url).endsWith('/doc-ai/v1/job/019ff577-91b7-7dde-b128-c5f418d06881/status')) return Response.json({ status: 'completed', usage: { pages_total: 1, pages_processed: 1 } });
    if (String(url).endsWith('/doc-ai/v1/job/019ff577-91b7-7dde-b128-c5f418d06881/results')) return Response.json({ documents: [{ pages: [{ page_num: 1, blocks: [{ text: 'A public test page.', layout_tag: 'paragraph', reading_order: 1 }] }] }] });
    if (String(url).endsWith('/speech-to-text')) return Response.json({ transcript: 'Hello friends. This is a short public recording.', language_code: 'en-IN', words: [{ text: 'Hello', start: .02, end: .15 }, { text: 'friends.', start: .16, end: .26 }, { text: 'recording.', start: .5, end: .7 }] });
    if (String(url).endsWith('/text-to-speech')) return Response.json({ audios: ['AUDIT_BASE64_ONLY'] });
    if (String(url).endsWith('/translate')) return Response.json({ translated_text: 'Hello' });
    if (String(url).endsWith('/v2/chat/completions')) {
      const input = JSON.parse(JSON.parse(init.body).messages[1].content);
      if (store.mode === 'busy') return new Response('', { status: 429 });
      if (store.mode === 'wait') await new Promise(resolve => setTimeout(resolve, 12));
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({
        version: input.version, audio_sha256: input.audio_sha256, request_id: input.request_id,
        decisions: Object.fromEntries(input.parts.map((p, i) => [p.id, i % 3 === 1 ? 'keep' : 'rest'])),
      }) } }] });
    }
    throw new Error('unhandled provider fixture endpoint');
  };
  return { calls, fetchImpl };
}
