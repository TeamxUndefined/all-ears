// Vercel adapter for All Ears. Keeps SARVAM_API_KEY strictly on the server
// and enforces a hard global daily limit in Upstash Redis that fails closed.
import { handleApi, SECURITY } from './api.mjs';
import { LIMITS, WISH_PAISE, moneyLimits, network } from './allowance.mjs';

const TTL_SECONDS = 26 * 3600; // slightly over one UTC day so keys expire automatically

// A public link spends a small credit, so its daily money is lower than on your own computer:
// 2 rupees per visitor and 6 in all, unless VISITOR_PAISE and DAY_PAISE say otherwise.
export const VERCEL_MONEY = { visitor: 200, day: 600 };
// Here wishes are paid from that money too (WISH_PAISE), so DAY_PAISE is the one daily total.

// Atomic check-and-increment: neither counter changes when either limit is hit.
export const TAKE_LUA = `
local mine = tonumber(redis.call('GET', KEYS[1]) or '0')
local all = tonumber(redis.call('GET', KEYS[2]) or '0')
if mine >= tonumber(ARGV[1]) or all >= tonumber(ARGV[2]) then
  return 0
end
mine = redis.call('INCR', KEYS[1])
if mine == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3])) end
all = redis.call('INCR', KEYS[2])
if all == 1 then redis.call('EXPIRE', KEYS[2], tonumber(ARGV[3])) end
return 1
`;

// The same, for money: both totals grow by ARGV[1] paise, or neither does.
export const SPEND_LUA = `
local amount = tonumber(ARGV[1])
local mine = tonumber(redis.call('GET', KEYS[1]) or '0')
local all = tonumber(redis.call('GET', KEYS[2]) or '0')
if mine + amount > tonumber(ARGV[2]) or all + amount > tonumber(ARGV[3]) then
  return 0
end
for _, name in ipairs(KEYS) do
  if redis.call('INCRBY', name, amount) == amount then redis.call('EXPIRE', name, tonumber(ARGV[4])) end
end
return 1
`;

// Gives a charge back; a total that has gone, or would pass zero, is left at zero.
export const REFUND_LUA = `
for _, name in ipairs(KEYS) do
  local now = tonumber(redis.call('GET', name) or '0')
  if now > 0 then redis.call('DECRBY', name, math.min(now, tonumber(ARGV[1]))) end
end
return 1
`;

async function hashVisitor(address, day, secret) {
  const bytes = new TextEncoder().encode(`${day}:${secret}:${address}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest, 0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function clientAddress(headers) {
  const forwarded = headers.get('x-forwarded-for') || '';
  const first = forwarded.split(',')[0].trim();
  return network(headers.get('x-real-ip')?.trim() || first || 'unknown');
}

/**
 * Creates a Web-standard fetch handler `(request: Request) => Promise<Response>`.
 * Fails closed: if Redis is unconfigured, unreachable, or returns anything unexpected,
 * Sarvam is never called.
 */
export function createVercelHandler({
  key = '',
  redisUrl = '',
  redisToken = '',
  salt = '',
  fetchImpl = fetch,
  now = () => new Date(),
  env = {},
} = {}) {
  const money = moneyLimits(env, VERCEL_MONEY);
  const cleanKey = String(key || '').trim();
  const cleanUrl = String(redisUrl || '').trim().replace(/\/+$/, '');
  const cleanToken = String(redisToken || '').trim();
  const cleanSalt = String(salt || '').trim() || cleanKey;
  const ready = Boolean(cleanKey && cleanUrl && cleanToken);

  return async function handle(request) {
    const day = now().toISOString().slice(0, 10);
    const keys = async (kind) => {
      const visitor = await hashVisitor(clientAddress(request.headers), day, cleanSalt);
      return [`ae:${day}:${kind}:v:${visitor}`, `ae:${day}:${kind}:all`];
    };
    /** One Redis command; undefined on any failure. */
    const redis = async (command) => {
      if (!ready) return undefined;
      try {
        const response = await fetchImpl(`${cleanUrl}`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cleanToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(command),
          signal: AbortSignal.timeout(3000),
        });
        if (!response.ok) return undefined;
        return (await response.json())?.result;
      } catch {
        // Fail closed on network, timeout, or parse errors.
        return undefined;
      }
    };
    const spend = async (paise) =>
      (await redis(['EVAL', SPEND_LUA, 2, ...(await keys('paise')), paise, money.visitor, money.day, TTL_SECONDS])) === 1;
    const take = async (kind) =>
      Boolean(LIMITS[kind]) &&
      (await redis(['EVAL', TAKE_LUA, 2, ...(await keys(kind)), LIMITS[kind].visitor, LIMITS[kind].day, TTL_SECONDS])) === 1 &&
      spend(WISH_PAISE[kind]);
    const refund = async (paise) => redis(['EVAL', REFUND_LUA, 2, ...(await keys('paise')), paise]);
    const left = async () => {
      const used = await redis(['MGET', ...(await keys('paise'))]);
      if (!Array.isArray(used)) return null;
      return { visitorPaise: Math.max(0, money.visitor - Number(used[0] ?? 0)), dayPaise: Math.max(0, money.day - Number(used[1] ?? 0)) };
    };

    const answer = await handleApi(request, { key: ready ? cleanKey : '', take, spend, refund, left, money, fetchImpl, recording: (name) => recording(name, fetchImpl, url) });
    const headers = new Headers(answer.headers);
    for (const [name, value] of Object.entries(SECURITY)) headers.set(name, value);
    return new Response(answer.body, { status: answer.status, headers });
  };
}

async function recording(name, fetchImpl, requestUrl) {
  for (const extension of ['m4a', 'wav']) {
    try {
      const response = await fetchImpl(new URL(`/stories/${name}/recording.${extension}`, requestUrl.origin), { method: 'HEAD' });
      if (response.ok) return extension;
    } catch {
      // Try the other recording type.
    }
  }
  return null;
}

// The files in api/ share this one. A web handler, so Vercel hands over the body unread.
const env = process.env;
export default {
  fetch: createVercelHandler({
    key: env.SARVAM_API_KEY,
    // Upstash's own names, or the ones its Vercel Marketplace integration sets.
    redisUrl: env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL,
    redisToken: env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN,
    salt: env.RATE_LIMIT_SALT,
    env,
  }),
};
