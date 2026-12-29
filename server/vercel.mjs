// Live adapter: the provider key stays in the function; one private Blob holds lifetime spending.
// No visitor IDs, day-keyed limits, alternate stores, or in-memory fallback.
import { get as download, put as upload, BlobPreconditionFailedError } from '@vercel/blob';
import { handleApi, SECURITY } from './api.mjs';
import { WISH_PAISE } from './allowance.mjs';

export const BUDGET_FILE = 'budget.json';
export const TOTAL_PAISE = 40_000;
const ATTEMPTS = 8;

/** Works with @vercel/blob's real get/put signatures, or an injected test double. */
export function blobBudget(token) {
  const common = { access: 'private', token };
  return {
    get: () => download(BUDGET_FILE, { ...common, useCache: false, abortSignal: AbortSignal.timeout(4000) }),
    put: (body, etag) => upload(BUDGET_FILE, body, {
      ...common,
      contentType: 'application/json',
      ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
      abortSignal: AbortSignal.timeout(4000),
    }),
  };
}

function capFrom(env) {
  const raw = String(env.TOTAL_PAISE ?? String(TOTAL_PAISE)).trim();
  // An invalid cap is a closed wallet, not an unlimited fall-back.
  return /^\d{1,9}$/.test(raw) ? Number(raw) : 0;
}

export function createVercelHandler({ key = '', budget = null, blobToken = '', fetchImpl = fetch, env = {}, random = Math.random, sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const cleanKey = String(key || '').trim();
  const cap = capFrom(env);
  // A supplied fake belongs to tests. Production requires a take-put-style private budget adapter/token.
  const store = budget || (blobToken ? blobBudget(String(blobToken).trim()) : null);
  const configured = Boolean(cleanKey && store);

  async function read() {
    try {
      const result = await store.get();
      if (result === null) return { spentPaise: 0, etag: null }; // first creation, not an unreadable store
      if (result?.statusCode !== 200 || !result.stream || typeof result.blob?.etag !== 'string' || !result.blob.etag) return undefined;
      const body = await new Response(result.stream).json();
      if (!Number.isInteger(body?.spentPaise) || body.spentPaise < 0) return undefined;
      return { spentPaise: body.spentPaise, etag: result.blob.etag };
    } catch {
      return undefined;
    }
  }

  // change() always re-reads. A conditional write is the only way through to a paid call.
  async function change(change) {
    if (!configured) return false;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const before = await read();
      if (!before) return false;
      const next = change(before.spentPaise);
      if (next === null) return false; // not enough shared lifetime credit
      try {
        await store.put(JSON.stringify({ spentPaise: next }), before.etag);
        return true;
      } catch (error) {
        if (error instanceof BlobPreconditionFailedError) {
          // Read again; another function changed this file first. Never reuse the old total.
          if (attempt < ATTEMPTS - 1) await sleep(40 + Math.floor(random() * 220));
          continue;
        }
        if (!before.etag) {
          // First-create races may use a backend-specific exists exception. Accept only a
          // currently readable, later budget as proof, then use its ETag; all other errors close.
          const latest = await read();
          if (latest?.etag) continue;
        }
        return false;
      }
    }
    return false;
  }

  const reserve = (paise) => change(spent => {
    if (!Number.isInteger(paise) || paise <= 0 || spent + paise > cap) return null;
    return spent + paise;
  });
  // Refund only calls known to be explicitly refused by Sarvam. Unknowable outcomes stay charged.
  const settle = (paise) => change(spent => spent <= 0 ? 0 : Math.max(0, spent - paise));
  const left = async () => {
    const record = await read();
    return record ? { remainingPaise: Math.max(0, cap - record.spentPaise), totalPaise: cap } : null;
  };

  return async function handle(request) {
    let url;
    try { url = new URL(request.url); } catch { return Response.json({ status: 'not-found' }, { status: 404 }); }
    const response = await handleApi(request, {
      key: configured ? cleanKey : '',
      spend: reserve,
      refund: settle,
      take: async kind => Boolean(WISH_PAISE[kind]) && reserve(WISH_PAISE[kind]),
      left,
      fetchImpl,
      recording: name => recording(name, fetchImpl, url),
    });
    const headers = new Headers(response.headers);
    for (const [name, value] of Object.entries(SECURITY)) headers.set(name, value);
    return new Response(response.body, { status: response.status, headers });
  };
}

async function recording(name, fetchImpl, requestUrl) {
  for (const extension of ['m4a', 'wav']) {
    try {
      const response = await fetchImpl(new URL(`/stories/${name}/recording.${extension}`, requestUrl.origin), { method: 'HEAD' });
      if (response.ok) return extension;
    } catch {
      // Try the other recording format. Missing prepared audio never calls Sarvam.
    }
  }
  return null;
}

// Function files import this once. No visitor hash or date-based limit is used here.
const env = process.env;
export default {
  fetch: createVercelHandler({
    key: env.SARVAM_API_KEY,
    blobToken: env.BLOB_READ_WRITE_TOKEN,
    env,
  }),
};
