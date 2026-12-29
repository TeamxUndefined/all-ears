// The addresses for a listener's own material. The server keeps nothing: no file, no text,
// no log. Every call is checked, then charged from its own measured size, then sent on.
import { isVague } from '../public/decide.mjs';
import { LIMITS_INPUT, MAX_PASSAGE_CHARS } from '../public/passages.mjs';
import { presenceBody, readAnswer, requestBody } from './judge.mjs';
import { cleanWish } from './voice.mjs';

const API = 'https://api.sarvam.ai';
const SPOKEN = ['bn', 'en', 'gu', 'hi', 'kn', 'ml', 'mr', 'od', 'pa', 'ta', 'te'].map((c) => c + '-IN');
const MORE = ['as', 'ur', 'ne', 'kok', 'ks', 'sd', 'sa', 'sat', 'mni', 'brx', 'mai', 'doi'].map((c) => c + '-IN');
const ALL = [...SPOKEN, ...MORE];
const VOICES = {
  'bn-IN': 'roopa_bn_conversational',
  'en-IN': 'simran_en_narration',
  'gu-IN': 'pooja_gu_conversational',
  'hi-IN': 'simran_hi_narration',
  'kn-IN': 'chaitra_kn_narration',
  'ml-IN': 'anagha_ml_companion',
  'mr-IN': 'neha_mr_narration',
  'od-IN': 'debasish_or_narration',
  'pa-IN': 'harpreet_pa_narration',
  'ta-IN': 'meenakshi_ta_narration',
  'te-IN': 'kavitha_te_narration',
};
// Prices in paise, from Sarvam's price list.
const PRICE = {
  page: 50,
  audio: (seconds) => Math.ceil((seconds * 49) / 60),
  letters: (n) => Math.ceil(n / 5), // 2 rupees for 1000 letters, speech and translation alike
  judge: (n) => 5 + Math.ceil(n / 500), // Indian scripts take about a token a letter // two 105B readings and one Prism question
};
const RATE = 16000;
const JOB_SECONDS = 3600;

class Refusal extends Error {
  constructor(code, status, unbilled = false) {
    super(status);
    this.code = code;
    this.status = status;
    this.unbilled = unbilled; // Sarvam turned the call away, so it costs nothing
  }
}
const refuse = (code, status, unbilled) => {
  throw new Refusal(code, status, unbilled);
};
const MOST_PAGES_READ = 20; // what one Sarvam job takes
const BUSY_WAITS = [700, 1500];
const invalid = () => refuse(400, 'invalid-input');
const letters = (text) => [...text].length;
const isText = (text, most) => typeof text === 'string' && text.trim() !== '' && letters(text) <= most;

async function read(request, most) {
  const reader = request.body?.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = reader ? await reader.read() : { done: true };
    if (done) break;
    size += value.byteLength;
    if (size > most) {
      await reader.cancel().catch(() => {});
      refuse(413, 'too-big');
    }
    chunks.push(value);
  }
  if (!size) invalid();
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

async function readJson(request, most) {
  const bytes = await read(request, most);
  try {
    const input = JSON.parse(new TextDecoder().decode(bytes));
    if (input && typeof input === 'object') return input;
  } catch {
    // falls through
  }
  return invalid();
}

const latin = (bytes) => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return out;
};
const names = (text) => text.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

async function inflate(bytes, most) {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > most) throw new Error('too large');
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

// One token of a PDF. No alternative can backtrack over another, so a walk takes one pass.
const TOKEN = /[\s\0]+|%[^\r\n]*|<<|>>|<[^<>]*>?|\[|\]|\(|\/[^\s\0()<>[\]{}/%]*|[^\s\0()<>[\]{}/%]+|[^]/y;
const DEEPEST = 200; // real files nest a handful of dictionaries

/**
 * What object `id` says about pages. A file that was saved again (annotated, signed) repeats
 * objects after an %%EOF, so only the fullest save of each counts, never their sum. Never the
 * last one alone: a later save must not be able to make real pages look fewer.
 */
function note(found, id, top) {
  let seen = found.objects.get(id);
  if (!seen) found.objects.set(id, (seen = { save: -1, pages: 0, kids: 0, count: 0, tree: 0, now: null }));
  if (seen.save !== found.saves) {
    seen.save = found.saves;
    seen.now = { pages: 0, kids: 0 };
  }
  if (top.type === '/Page') seen.pages = Math.max(seen.pages, ++seen.now.pages);
  else {
    seen.tree = 1;
    seen.kids = Math.max(seen.kids, (seen.now.kids += top.kids));
    seen.count = Math.max(seen.count, top.count);
  }
}

/**
 * Reads the dictionaries of one stretch of PDF once and adds what they say about pages to
 * `found`. False when the file is locked or nests absurdly deep. /Kids counts only in a
 * dictionary of /Type /Pages: bookmarks and name lists have /Kids too.
 * ids: in an object stream, the object number that starts at each position.
 */
function walk(text, found, ids) {
  const open = [];
  let at = 0;
  let id = null;
  let before = ['', ''];
  while (at < text.length) {
    TOKEN.lastIndex = at;
    let token = TOKEN.exec(text)[0];
    at = TOKEN.lastIndex;
    const first = token[0];
    if (first === '%' && token.startsWith('%%EOF')) found.saves++;
    if (first === '%' || /^[\s\0]/.test(first)) continue;
    if (!open.length) {
      if (ids) id = ids.get(at - token.length) ?? null;
      else if (token === 'obj' && /^\d+$/.test(before[0]) && /^\d+$/.test(before[1])) id = Number(before[0]);
      else if (token === 'endobj') id = null;
      before = [before[1], token];
    }
    if (first === '(') {
      for (let depth = 1; depth && at < text.length; at++) {
        if (text[at] === '\\') at++;
        else if (text[at] === '(') depth++;
        else if (text[at] === ')') depth--;
      }
      token = '()';
    } else if (first === '/') token = names(token);
    if (token === '/Encrypt') return false;
    const top = open.at(-1);
    if (token === '<<' || token === '[') {
      if (open.length >= DEEPEST) return false;
      open.push({ dict: token === '<<', listsKids: token === '[' && top?.prev === '/Kids', refs: 0, kids: 0, count: 0, type: '', prev: '' });
    } else if (token === ']' && top && !top.dict) {
      open.pop();
      const parent = open.at(-1);
      if (parent && top.listsKids) parent.kids += top.refs;
      if (parent) parent.prev = token;
    } else if (token === '>>' && top?.dict) {
      open.pop();
      // A dictionary inside no numbered object counts each time it is met.
      if (top.type === '/Page' || top.type === '/Pages') note(found, id ?? {}, top);
      if (open.length) open.at(-1).prev = token;
    } else if (top) {
      if (token === 'R') top.refs++;
      if (top.prev === '/Type') top.type = token;
      if (top.prev === '/Count' && /^\d{1,6}$/.test(token)) top.count = Number(token);
      top.prev = token;
    }
  }
  return true;
}

/** How many pages a PDF has, or null when that cannot be told for sure. */
export async function countPages(bytes) {
  const raw = latin(bytes);
  let room = 8_000_000; // unpacked bytes, so that a tiny file cannot cost much time or memory
  let packedStreams = 0;
  const found = { saves: 0, objects: new Map() };
  let at = 0;
  for (const match of raw.matchAll(/>>\s*stream\r?\n/g)) {
    const from = match.index + match[0].length;
    if (match.index < at) continue;
    const end = raw.indexOf('endstream', from);
    if (end < 0) return null;
    const head = raw.slice(at, match.index + 2);
    if (!walk(head, found)) return null;
    const near = head.slice(-4000);
    const dict = names(near.slice(Math.max(0, near.lastIndexOf(' obj'))));
    if (/\/ObjStm\b/.test(dict)) {
      const flate = /\/Filter\s*(?:\/FlateDecode|\[\s*\/FlateDecode\s*\])/.test(dict) && !/\/Predictor/.test(dict);
      if (!flate || ++packedStreams > 1000) return null;
      const length = Number(/\/Length\s+(\d+)(?!\s+\d+\s+R)\b/.exec(dict)?.[1]);
      let to = length && from + length <= end ? from + length : end;
      if (to === end) while (to > from && (raw[to - 1] === '\n' || raw[to - 1] === '\r')) to--;
      try {
        const out = await inflate(bytes.subarray(from, to), room);
        room -= out.length;
        const text = latin(out);
        const first = Number(/\/First\s+(\d+)/.exec(dict)?.[1]) || 0;
        const header = text.slice(0, first).split(/\s+/).filter(Boolean);
        const ids = new Map();
        for (let i = 0; i + 1 < header.length; i += 2) {
          let start = first + Number(header[i + 1]);
          for (let skip = 0; skip < 8 && /\s/.test(text[start] ?? ''); skip++) start++;
          ids.set(start, Number(header[i]));
        }
        if (!walk(text, found, ids)) return null;
      } catch {
        return null;
      }
    }
    at = end + 'endstream'.length;
  }
  if (!walk(raw.slice(at), found)) return null;
  // kids: page references, so that one page listed a hundred times is a hundred pages.
  let [pages, kids, trees, count] = [0, 0, 0, 0];
  for (const seen of found.objects.values()) {
    pages += seen.pages;
    kids += seen.kids;
    trees += seen.tree;
    count = Math.max(count, seen.count);
  }
  return Math.max(pages, count, kids - Math.max(0, trees - 1)) || null;
}

const starts = (bytes, ...head) => head.every((b, i) => bytes[i] === b);
const FILES = {
  'application/pdf': ['pdf', (b) => starts(b, 0x25, 0x50, 0x44, 0x46, 0x2d)],
  'image/png': ['png', (b) => starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)],
  'image/jpeg': ['jpg', (b) => starts(b, 0xff, 0xd8, 0xff)],
};
const mime = (request) => String(request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();

/** Seconds of a plain 16 kHz mono 16-bit WAV file, or null. The header may not understate the sound. */
function wavSeconds(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at) => latin(bytes.subarray(at, at + 4));
  if (bytes.length < 46 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return null;
  if (tag(12) !== 'fmt ' || view.getUint32(16, true) !== 16 || tag(36) !== 'data') return null;
  if (view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 1) return null;
  if (view.getUint32(24, true) !== RATE || view.getUint16(34, true) !== 16) return null;
  if (view.getUint32(40, true) !== bytes.length - 44) return null;
  return (bytes.length - 44) / (RATE * 2);
}

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sign(text, key) {
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  return { secret, data: new TextEncoder().encode('pages:' + text) };
}
async function seal(job, pages, key) {
  const body = `${job}.${pages}.${Math.floor(Date.now() / 1000) + JOB_SECONDS}`;
  const { secret, data } = await sign(body, key);
  return `${body}.${hex(await crypto.subtle.sign('HMAC', secret, data))}`;
}
/** {job, pages already charged} from a token this server made, or null. */
async function open(token, key) {
  const [, job, pages, until, mac] = /^([\w-]{8,80})\.(\d{1,3})\.(\d{1,12})\.([0-9a-f]{64})$/.exec(String(token)) ?? [];
  if (!job || Number(until) < Date.now() / 1000) return null;
  const { secret, data } = await sign(`${job}.${pages}.${until}`, key);
  const given = Uint8Array.from(mac.match(/../g), (h) => parseInt(h, 16));
  return (await crypto.subtle.verify('HMAC', secret, given, data)) ? { job, pages: Number(pages) } : null;
}

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * spend(paise): charges today's money for this visitor; only `true` lets a call through.
 * refund(paise): gives it back when Sarvam turned away every call of this request.
 * Returns a Response body and code.
 */
export async function handleOwn(request, path, { key, spend, refund = async () => {}, sleep = wait, fetchImpl = fetch }) {
  let booked = 0;
  let answered = 0;
  const sarvam = async (url, body, waits = [], timeout = 25_000) => {
    const json = body && !(body instanceof FormData);
    let response;
    try {
      response = await fetchImpl(API + url, {
        method: body ? 'POST' : 'GET',
        headers: { 'api-subscription-key': key, ...(json ? { 'Content-Type': 'application/json' } : {}) },
        body: json ? JSON.stringify(body) : body,
        signal: AbortSignal.timeout(timeout),
        redirect: 'error',
      });
      if (response.ok) {
        const answer = await response.json();
        answered++;
        return answer;
      }
    } catch (error) {
      refuse(200, error?.name === 'TimeoutError' ? 'timeout' : 'unavailable');
    }
    if (response.status === 402) refuse(429, 'budget', true); // no credit left
    if (response.status !== 429) return refuse(200, 'unavailable');
    if (!waits.length) return refuse(200, 'busy', true);
    await sleep(waits[0]);
    return sarvam(url, body, waits.slice(1), timeout);
  };
  const charge = async (paise) => {
    if (!key) refuse(503, 'disabled');
    let paid = false;
    try {
      paid = (await spend(paise)) === true;
    } catch {
      // A store that cannot be asked means no.
    }
    if (!paid) refuse(429, 'budget');
    booked += paise;
  };
  const language = () => {
    const code = new URL(request.url).searchParams.get('language');
    if (code && !ALL.includes(code)) invalid();
    return code;
  };

  const routes = {
    async '/api/pages'() {
      const type = mime(request);
      if (!Object.hasOwn(FILES, type)) refuse(415, 'wrong-type');
      const code = language();
      const bytes = await read(request, LIMITS_INPUT.fileBytes);
      const [extension, matches] = FILES[type];
      if (!matches(bytes)) refuse(415, 'wrong-type');
      const pages = extension === 'pdf' ? await countPages(bytes) : 1;
      if (!pages) refuse(400, 'pages-unknown');
      if (pages > LIMITS_INPUT.pages) refuse(413, 'too-many-pages');
      await charge(pages * PRICE.page);
      const form = new FormData();
      form.set('file', new Blob([bytes], { type }), 'page.' + extension);
      form.set('output_format', 'md');
      if (code) form.set('language', code);
      const { job_id: job } = await sarvam('/doc-ai/v1/job/parse', form);
      if (!/^[\w-]{8,80}$/.test(job)) refuse(200, 'unavailable');
      return { status: 'reading', job: await seal(job, pages, key), pages };
    },

    async '/api/pages/result'() {
      const { job: token } = await readJson(request, 512);
      if (!key) refuse(503, 'disabled');
      const opened = await open(token, key);
      if (!opened) refuse(403, 'forbidden');
      const { job, pages: paid } = opened;
      // Both looks together take less than the app waits, so that its answer is not lost on the way.
      const state = await sarvam(`/doc-ai/v1/job/${job}/status`, undefined, [], 15_000);
      // Sarvam's own count is the true one: pages we did not see are charged when the job
      // ends, and never before its text is in hand, so that asking again charges nothing.
      const total = Number(state.usage?.pages_total) || 0;
      const more = Math.min(total, MOST_PAGES_READ) - paid;
      const settle = () => (more > 0 ? charge(more * PRICE.page) : null);
      if (total > LIMITS_INPUT.pages) {
        await settle();
        refuse(413, 'too-many-pages');
      }
      if (state.status === 'failed' || state.status === 'rejected' || state.status === 'cancelled') {
        await settle();
        return { status: 'unreadable' };
      }
      if (state.status !== 'completed' && state.status !== 'partially_completed') {
        return { status: 'reading', done: state.usage?.pages_processed ?? 0, total };
      }
      const result = await sarvam(`/doc-ai/v1/job/${job}/results`, undefined, [], 15_000);
      const pages = (result.documents ?? [])
        .flatMap((d) => d.pages ?? [])
        .map((p) => ({
          page: p.page_num,
          blocks: (p.blocks ?? []).map((b) => ({ text: String(b.text ?? ''), tag: String(b.layout_tag ?? ''), order: b.reading_order })),
        }));
      await settle();
      if (!pages.some((p) => p.blocks.some((b) => b.text.trim()))) return { status: 'unreadable' };
      return { status: 'ready', partial: state.status === 'partially_completed', pages };
    },

    async '/api/transcribe'() {
      if (!['audio/wav', 'audio/x-wav'].includes(mime(request))) refuse(415, 'wrong-type');
      const code = new URL(request.url).searchParams.get('language') === 'unknown' ? null : language();
      const bytes = await read(request, 1_000_000);
      const seconds = wavSeconds(bytes);
      if (seconds === null) refuse(415, 'wrong-type');
      if (seconds > LIMITS_INPUT.chunkSeconds) refuse(413, 'too-long');
      await charge(PRICE.audio(seconds));
      const form = new FormData();
      form.set('file', new Blob([bytes], { type: 'audio/wav' }), 'chunk.wav');
      form.set('model', 'saaras:v4');
      form.set('mode', 'transcribe');
      form.set('timestamp_granularity', 'word');
      form.set('language_code', code || 'unknown');
      const answer = await sarvam('/speech-to-text', form);
      const transcript = String(answer.transcript ?? '').trim();
      const words = (answer.words ?? []).map(({ text, start, end }) => ({ text, start, end }));
      return { status: transcript && words.length ? 'ready' : 'nothing-heard', transcript, words, language: answer.language_code ?? null, seconds };
    },

    async '/api/judge'() {
      const input = await readJson(request, 100_000);
      const wish = cleanWish(input.wish);
      const list = input.parts;
      if (!wish || !Array.isArray(list) || !list.length || list.length > LIMITS_INPUT.judgeParts) invalid();
      const parts = list.map((p) => {
        if (!/^P\d{3,4}$/.test(p?.id) || !isText(p.text, MAX_PASSAGE_CHARS)) invalid();
        return { id: p.id, text: p.text };
      });
      if (new Set(parts.map((p) => p.id)).size !== parts.length) invalid();
      if (isVague(wish)) return { status: 'needs-clarification' };
      await charge(PRICE.judge(parts.reduce((n, p) => n + letters(p.text), wish.length)));
      // Short constants: the model copies them back and miscopies long ones.
      const scene = { version: 'own.v1', recordingId: 'own-material', parts };
      const ask = async (reading) => {
        const requestId = `wish-${reading}`;
        const body = { ...requestBody(scene, wish, 'own_' + reading, requestId), max_tokens: 500 + 20 * parts.length };
        return readAnswer(await sarvam('/v2/chat/completions', body, BUSY_WAITS), scene, requestId);
      };
      // A busy call is asked again by itself, and every call is let finish, so that what
      // Sarvam has billed is known.
      const calls = await Promise.allSettled([sarvam('/v2/systemone', presenceBody(scene, wish), BUSY_WAITS), ask('first'), ask('second')]);
      // A call that may have been billed is reported first, so that nothing is given back.
      const failed = calls.find((c) => c.status === 'rejected' && !c.reason.unbilled) ?? calls.find((c) => c.status === 'rejected');
      if (failed) throw failed.reason;
      const [found, ...readings] = calls.map((c) => c.value);
      const presence = found?.answers?.found?.noul;
      if (typeof presence !== 'number' || readings.includes(null)) return { status: 'unavailable' };
      return { status: 'ready', readings, presence };
    },

    async '/api/translate'() {
      const { text, from, to } = await readJson(request, 8192);
      if (!isText(text, 1000) || !SPOKEN.includes(to) || !(from === 'auto' || ALL.includes(from))) invalid();
      if (from === to) return { status: 'same', text };
      await charge(PRICE.letters(letters(text)));
      const answer = await sarvam('/translate', {
        input: text,
        source_language_code: from,
        target_language_code: to,
        model: MORE.includes(from) ? 'sarvam-translate:v1' : 'mayura:v1',
      });
      return answer.translated_text ? { status: 'ready', text: String(answer.translated_text) } : { status: 'unavailable' };
    },

    async '/api/speak'() {
      const { text, language: code } = await readJson(request, 16_384);
      if (!isText(text, LIMITS_INPUT.speakChars) || !SPOKEN.includes(code)) invalid();
      await charge(PRICE.letters(letters(text)));
      const answer = await sarvam('/text-to-speech', {
        text,
        language_code: code,
        speaker: VOICES[code],
        model: 'bulbul:v4-flash',
        speech_sample_rate: 24000,
        output_audio_codec: 'mp3',
      });
      return answer.audios?.[0] ? { status: 'ready', audio: answer.audios[0], type: 'audio/mpeg' } : { status: 'unavailable' };
    },
  };

  if (!Object.hasOwn(routes, path)) return null;
  try {
    return [200, await routes[path]()];
  } catch (error) {
    if (error instanceof Refusal) {
      // A store that cannot be reached keeps the charge: the limit errs on the safe side.
      if (error.unbilled && booked && !answered) await Promise.resolve(refund(booked)).catch(() => {});
      return [error.code, { status: error.status }];
    }
    return [200, { status: 'unavailable' }];
  }
}
