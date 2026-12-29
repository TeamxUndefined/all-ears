// The addresses the app may call. Works the same on Node and on Cloudflare Workers.
import { isVague } from '../public/decide.mjs';
import { LIMITS_INPUT } from '../public/passages.mjs';
import { MONEY } from './allowance.mjs';
import { handleOwn } from './own.mjs';
import { judgeWish } from './judge.mjs';
import { cleanWish, hearWish, voiceType, MAX_VOICE_BYTES } from './voice.mjs';
import monsoon from '../public/assets/monsoon.json' with { type: 'json' };
import kites from '../public/assets/kites.json' with { type: 'json' };
import sunday from '../public/assets/sunday.json' with { type: 'json' };
import letter from '../public/assets/letter.json' with { type: 'json' };
import terrace from '../public/assets/terrace.json' with { type: 'json' };
import train from '../public/assets/train.json' with { type: 'json' };

export const scenes = { monsoon, kites, sunday, letter, terrace, train };

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });

/** Reads at most `max` bytes, whatever the sender claims. */
async function readLimited(request, max) {
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return size ? new Uint8Array(await new Blob(chunks).arrayBuffer()) : null;
}

/**
 * key: Sarvam key, only ever on the server.
 * take(kind): counts one use; false when this visitor or the whole day is used up.
 * spend(paise): charges money for own material; anything but true means no.
 * refund(paise): gives back a charge for calls Sarvam turned away.
 * left(): {visitorPaise, dayPaise} still unspent today, or null when that cannot be told.
 */
export async function handleApi(request, { key, take, spend = async () => false, refund, sleep, left = async () => null, money = MONEY, fetchImpl, recording = async () => null }) {
  const url = new URL(request.url);
  if (url.pathname === '/api/status' && request.method === 'GET') return json(200, { live: Boolean(key) });
  if (url.pathname === '/api/recording' && request.method === 'GET') {
    const name = url.searchParams.get('name');
    const source = Object.hasOwn(scenes, name) ? await recording(name) : null;
    return json(200, { source });
  }

  if (url.pathname === '/api/limits' && request.method === 'GET') {
    const limits = { ...LIMITS_INPUT, visitorPaise: money.visitor, dayPaise: money.day };
    return json(200, { live: Boolean(key), limits, left: await left().catch(() => null) });
  }

  if (request.method !== 'POST') return json(404, { status: 'not-found' });
  // Only our own page may spend the allowance.
  if (request.headers.get('origin') !== url.origin) return json(403, { status: 'forbidden' });

  const own = await handleOwn(request, url.pathname, { key, spend, refund, sleep, fetchImpl });
  if (own) return json(...own);

  const kind = { '/api/wish': 'wish', '/api/voice': 'voice' }[url.pathname];
  if (!kind) return json(404, { status: 'not-found' });

  if (kind === 'wish') {
    let input;
    try {
      input = JSON.parse(new TextDecoder().decode(await readLimited(request, 2048)));
    } catch {
      return json(400, { status: 'invalid-input' });
    }
    const scene = Object.hasOwn(scenes, String(input?.scene)) ? scenes[input.scene] : null;
    const wish = cleanWish(input?.wish);
    if (!scene || !wish) return json(400, { status: 'invalid-input' });
    if (isVague(wish)) return json(200, { status: 'needs-clarification' });
    if (!key) return json(503, { status: 'disabled' });
    if (!(await take('wish'))) return json(429, { status: 'budget' });
    return json(200, await judgeWish({ scene, wish, key, fetchImpl }));
  }

  const type = voiceType(request.headers.get('content-type'));
  const bytes = type && (await readLimited(request, MAX_VOICE_BYTES));
  if (!bytes) return json(400, { status: 'invalid-input' });
  if (!key) return json(503, { status: 'disabled' });
  if (!(await take('voice'))) return json(429, { status: 'budget' });
  return json(200, await hearWish({ bytes, type, key, fetchImpl }));
}

export const SECURITY = {
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
};

/** Browsers, Safari above all, only seek in audio that is served in ranges. */
export function byteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header || '');
  if (!m || (!m[1] && !m[2])) return null;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return from <= to && from < size ? [from, to] : 'invalid';
}
