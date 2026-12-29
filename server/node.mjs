// Runs All Ears on your own computer: npm start
import http from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi, byteRange, scenes, SECURITY } from './api.mjs';
import { WISH_PAISE, moneyLimits, paiseLeft, refundPaise, spendPaise, takeOne } from './allowance.mjs';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
};
const root = new URL('../public/', import.meta.url);

/** Both local playback and the CLI report use each story's real folder. */
export function recordingExtension(name) {
  return Object.hasOwn(scenes, name)
    ? ['m4a', 'wav'].find((extension) => existsSync(new URL(`stories/${name}/recording.${extension}`, root))) ?? null
    : null;
}

/**
 * TOTAL_PAISE, for a shared preview: one cap on all paid calls, typed and spoken wishes included,
 * that no midnight resets. TOTAL_FILE keeps the sum over restarts; without it a restart starts at zero.
 * A cap or a file that cannot be read or written means nothing is spent.
 */
function totalCap({ TOTAL_PAISE, TOTAL_FILE } = {}) {
  if (TOTAL_PAISE === undefined) return { spend: () => true, refund: () => {}, left: () => Infinity };
  const whole = (text) => /^\d{1,9}$/.test(String(text).trim());
  const cap = whole(TOTAL_PAISE) ? Number(TOTAL_PAISE) : 0;
  let spent = 0;
  if (TOTAL_FILE && existsSync(TOTAL_FILE)) {
    const kept = readFileSync(TOTAL_FILE, 'utf8');
    spent = whole(kept) ? Number(kept) : Infinity;
  }
  const keep = (sum) => {
    try {
      if (TOTAL_FILE) writeFileSync(TOTAL_FILE, String(sum));
    } catch {
      return false;
    }
    spent = sum;
    return true;
  };
  return {
    spend: (paise) => spent + paise <= cap && keep(spent + paise),
    refund: (paise) => keep(Math.max(0, spent - paise)),
    left: () => Math.max(0, cap - spent),
  };
}

export function createServer({ key, fetchImpl, env = process.env } = {}) {
  const money = moneyLimits(env);
  let day = '';
  let counts = new Map();
  const store = () => {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== day) [day, counts] = [today, new Map()];
    return { get: (n) => counts.get(n) || 0, set: (n, v) => counts.set(n, v) };
  };
  const total = totalCap(env);
  const take = (kind) => takeOne(store(), kind, 'me') && total.spend(WISH_PAISE[kind]);
  const spend = async (paise) => {
    if (!total.spend(paise)) return false;
    if (spendPaise(store(), 'me', paise, money)) return true;
    total.refund(paise);
    return false;
  };
  const refund = async (paise) => {
    total.refund(paise);
    refundPaise(store(), 'me', paise);
  };
  const left = async () => {
    const { visitorPaise, dayPaise } = paiseLeft(store(), 'me', money);
    return { visitorPaise: Math.min(visitorPaise, total.left()), dayPaise: Math.min(dayPaise, total.left()) };
  };
  return http.createServer(async (req, res) => {
    for (const [name, value] of Object.entries(SECURITY)) res.setHeader(name, value);
    const origin = `http://${req.headers.host}`;
    // Refuse other host names, so that no web page can reach this server through a trick address.
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host || '')) return res.writeHead(403).end();
    try {
      const url = new URL(req.url, origin);
      if (url.pathname.startsWith('/api/')) {
        const post = req.method === 'POST';
        const request = new Request(url, { method: req.method, headers: req.headers, ...(post ? { body: req, duplex: 'half' } : {}) });
        const answer = await handleApi(request, {
          key,
          take,
          spend,
          refund,
          left,
          money,
          fetchImpl,
          recording: async (name) => recordingExtension(name),
        });
        res.writeHead(answer.status, Object.fromEntries(answer.headers));
        return res.end(await answer.text());
      }
      let path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      // Paths already name a real M4A or WAV. Range responses work for both.
      if (!/^(?:[a-z0-9-]+\/)*[A-Za-z0-9_-]+(?:\.[a-z0-9]+)+$/.test(path) || !TYPES[extname(path)]) return res.writeHead(404).end();
      const body = await readFile(new URL(path, root));
      const head = { 'Content-Type': TYPES[extname(path)], 'Cache-Control': 'no-cache', 'Accept-Ranges': 'bytes' };
      const range = byteRange(req.headers.range, body.length);
      if (range === 'invalid') return res.writeHead(416, { 'Content-Range': `bytes */${body.length}` }).end();
      if (!range) return res.writeHead(200, { ...head, 'Content-Length': body.length }).end(req.method === 'HEAD' ? undefined : body);
      const [from, to] = range;
      res.writeHead(206, { ...head, 'Content-Length': to - from + 1, 'Content-Range': `bytes ${from}-${to}/${body.length}` });
      return res.end(body.subarray(from, to + 1));
    } catch {
      return res.headersSent ? res.end() : res.writeHead(404).end();
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8424;
  const missing = Object.keys(scenes).filter((name) => !recordingExtension(name));
  createServer({ key: process.env.SARVAM_API_KEY?.trim() }).listen(port, '127.0.0.1', () => {
    console.log(`All Ears: http://127.0.0.1:${port}`);
    console.log(
      process.env.SARVAM_API_KEY ? 'Your own wishes are on.' : 'No SARVAM_API_KEY: the prepared wishes work, your own wishes are off.',
    );
    if (missing.length) console.log(`Recordings missing (${missing.join(', ')}). Make them with your key: npm run recordings`);
  });
}
