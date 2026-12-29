// The hosted version, for Cloudflare Workers. The key is a Worker secret.
import { DurableObject } from 'cloudflare:workers';
import { handleApi, byteRange, SECURITY } from './api.mjs';
import { moneyLimits, network, paiseLeft, refundPaise, spendPaise, takeOne } from './allowance.mjs';

/** One counter for the whole world, so that the daily limit is exact. */
export class Allowance extends DurableObject {
  async take(kind, address) {
    const { store, visitor } = await this.today(address);
    return takeOne(store, kind, visitor);
  }

  async spend(paise, address, money) {
    const { store, visitor } = await this.today(address);
    return spendPaise(store, visitor, paise, money);
  }

  async refund(paise, address) {
    const { store, visitor } = await this.today(address);
    refundPaise(store, visitor, paise);
  }

  async left(address, money) {
    const { store, visitor } = await this.today(address);
    return paiseLeft(store, visitor, money);
  }

  async today(address) {
    const kv = this.ctx.storage.kv;
    const today = new Date().toISOString().slice(0, 10);
    if (kv.get('day') !== today) {
      for (const [name] of [...kv.list()]) kv.delete(name);
      kv.put('day', today);
      kv.put('salt', crypto.randomUUID());
    }
    // The address itself is never stored, only a scrambled form that dies with the day.
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(kv.get('salt') + address));
    const visitor = [...new Uint8Array(digest, 0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { store: { get: (n) => kv.get(n) || 0, set: (n, v) => kv.put(n, v) }, visitor };
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    let answer;
    if (url.pathname.startsWith('/api/')) {
      const address = network(request.headers.get('cf-connecting-ip') || 'unknown');
      const counter = () => env.ALLOWANCE.get(env.ALLOWANCE.idFromName('all'));
      const money = moneyLimits(env);
      answer = await handleApi(request, {
        key: env.SARVAM_API_KEY,
        take: (kind) => counter().take(kind, address),
        spend: (paise) => counter().spend(paise, address, money),
        refund: (paise) => counter().refund(paise, address),
        left: () => counter().left(address, money),
        money,
        recording: async (name) => {
          for (const extension of ['m4a', 'wav']) {
            const result = await env.ASSETS.fetch(new Request(new URL(`/stories/${name}/recording.${extension}`, url), { method: 'HEAD' }));
            if (result.ok) return extension;
          }
          return null;
        },
      });
    } else {
      answer = await env.ASSETS.fetch(new Request(url, { method: request.method }));
      if (/\.(?:m4a|wav)$/.test(url.pathname)) {
        // The browser can request or seek either recording type directly.
        const type = url.pathname.endsWith('.wav') ? 'audio/wav' : answer.ok ? 'audio/mp4' : 'audio/wav';
        if (!answer.ok) answer = await env.ASSETS.fetch(new URL(url.pathname.replace('.m4a', '.wav'), url));
        if (answer.ok) answer = await inRanges(request, answer, type);
      }
    }
    const headers = new Headers(answer.headers);
    for (const [name, value] of Object.entries(SECURITY)) headers.set(name, value);
    return new Response(answer.body, { status: answer.status, headers });
  },
};

async function inRanges(request, answer, type) {
  const body = await answer.arrayBuffer();
  const headers = new Headers(answer.headers);
  headers.set('Content-Type', type);
  headers.set('Accept-Ranges', 'bytes');
  const range = byteRange(request.headers.get('range'), body.byteLength);
  if (!range) return new Response(body, { headers });
  if (range === 'invalid') return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${body.byteLength}` } });
  const [from, to] = range;
  headers.set('Content-Range', `bytes ${from}-${to}/${body.byteLength}`);
  headers.set('Content-Length', String(to - from + 1));
  return new Response(body.slice(from, to + 1), { status: 206, headers });
}
