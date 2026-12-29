// Makes story packs with Sarvam Bulbul v4 Flash; every run makes paid calls.
// --source reads original, uncut {story:{parts:[...]}} texts. Each response is logged before the next call.
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** JSON draft map, or the checked-in original voice JSONL, converted to coarse story texts. */
export async function readSource(file) {
  if (!file.endsWith('.jsonl')) return JSON.parse(await readFile(file, 'utf8'));
  const source = {};
  for (const row of (await readFile(file, 'utf8')).trim().split('\n')) {
    const line = JSON.parse(row);
    if (!line.story || !line.original_part_id || typeof line.text !== 'string') throw new Error('Voice proof needs story, original_part_id and text');
    (source[line.story] ??= { parts: [] }).parts.push({ id: line.original_part_id, text: line.text });
  }
  return source;
}
import { VOICES } from '../public/voices.mjs';

const RATE = 24000;
const PAUSE = 0.65;
const silence = (seconds) => Buffer.alloc(2 * Math.round(RATE * seconds));

function detectLanguage(sentence, fallback) {
  const count = (re) => (sentence.match(re) || []).length;
  const scores = [
    ['gu-IN', count(/\p{Script=Gujarati}/gu)],
    ['ta-IN', count(/\p{Script=Tamil}/gu)],
    ['bn-IN', count(/\p{Script=Bengali}/gu)],
    ['hi-IN', count(/\p{Script=Devanagari}/gu)],
    ['en-IN', count(/[a-z]/gi)],
  ];
  scores.sort((a, b) => b[1] - a[1]);
  if (scores[0][1] === 0) return fallback;
  if (scores[0][0] === 'hi-IN') {
    const marathi = ['आहे', 'आणि', 'नाही', 'रात्रीच्या', 'खिडकीतून', 'चेहऱ्याला', 'पळताना', 'गावांचे', 'येणारा'];
    if (fallback === 'mr-IN' || marathi.some((word) => sentence.includes(word))) return 'mr-IN';
  }
  return scores[0][0];
}

/** Each stretch of a mixed-language recording is voiced in the matching script. */
export function stretches(text, storyLanguage = 'mixed') {
  if (storyLanguage !== 'mixed') return [{ language: storyLanguage, text }];
  const out = [];
  for (const sentence of text.split(/(?<=[।.!?…])\s+/u)) {
    const value = sentence.trim();
    if (!value) continue;
    const language = detectLanguage(value, out.at(-1)?.language ?? 'en-IN');
    if (out.at(-1)?.language === language) out.at(-1).text += ' ' + value;
    else out.push({ language, text: value });
  }
  return out;
}

/** The sound inside a mono, 16-bit, 24 kHz PCM WAV file, without its silent edges. */
export function samples(wav) {
  if (wav.length < 12 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') {
    throw new Error('Not a WAV file');
  }
  let at = 12;
  let format = null;
  let data = null;
  while (at + 8 <= wav.length) {
    const size = wav.readUInt32LE(at + 4);
    const from = at + 8;
    const to = from + size;
    if (to > wav.length) throw new Error('Not a WAV file');
    const tag = wav.toString('latin1', at, at + 4);
    if (tag === 'fmt ') {
      if (size < 16) throw new Error('Not a WAV file');
      format = {
        encoding: wav.readUInt16LE(from),
        channels: wav.readUInt16LE(from + 2),
        rate: wav.readUInt32LE(from + 4),
        align: wav.readUInt16LE(from + 12),
        bits: wav.readUInt16LE(from + 14),
      };
    }
    if (tag === 'data') {
      data = wav.subarray(from, to);
      break;
    }
    at = to + (size % 2);
  }
  if (!format || !data) throw new Error('Not a WAV file');
  if (format.encoding !== 1 || format.channels !== 1 || format.rate !== RATE || format.align !== 2 || format.bits !== 16 || data.length % 2) {
    throw new Error('Expected mono, 16-bit, 24 kHz PCM WAV');
  }
  const loud = (i) => Math.abs(data.readInt16LE(2 * i)) >= 220;
  let from = 0;
  let to = (data.length >> 1) - 1;
  while (from < to && !loud(from)) from++;
  while (to > from && !loud(to)) to--;
  return data.subarray(2 * Math.max(0, from - 1200), 2 * Math.min(data.length >> 1, to + 2400));
}

export function wavFile(data) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

export async function record(name, scene, key, fetchImpl = fetch, options = {}) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`Unknown story: ${name}`);
  const meta = options.meta ?? JSON.parse(await readFile(new URL(`../public/stories/${name}/meta.json`, import.meta.url), 'utf8'));
  const language = meta.language ?? 'mixed';
  const sound = [];
  let length = 0;
  const add = (bytes) => {
    sound.push(bytes);
    length += bytes.length;
  };
  const seconds = () => Number((length / 2 / RATE).toFixed(3));
  const parts = [];
  for (const part of scene.parts) {
    const start = seconds();
    for (const [i, { language: spoken, text }] of stretches(part.text, language).entries()) {
      const speaker = meta.voice ?? VOICES[spoken];
      const startedAt = new Date().toISOString();
      const response = await fetchImpl('https://api.sarvam.ai/text-to-speech', {
        method: 'POST',
        headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          language_code: spoken,
          speaker,
          pace: meta.pace ?? 0.92,
          model: 'bulbul:v4-flash',
          speech_sample_rate: RATE,
          output_audio_codec: 'wav',
        }),
      });
      const answer = await response.json().catch(() => null);
      const returned = typeof answer?.audios?.[0] === 'string' ? Buffer.from(answer.audios[0], 'base64') : null;
      await options.onProof?.({
        kind: 'speak', story: name, passage_id: part.id, started_at: startedAt, finished_at: new Date().toISOString(),
        request_id: answer?.request_id ?? answer?.id ?? response.headers.get('x-request-id') ?? 'not returned',
        model: answer?.model ?? 'bulbul:v4-flash', language: spoken, speaker, http_status: response.status,
        characters: [...text].length, estimated_price_paise: Number(([...text].length * 0.2).toFixed(2)),
        text_sha256: sha256(text), audio_sha256: returned ? sha256(returned) : 'not returned',
      });
      if (!response.ok) throw new Error(`Sarvam answered ${response.status} for ${part.id}`);
      if (!returned) throw new Error(`No audio returned for ${part.id}`);
      if (i) add(silence(0.18));
      add(samples(returned));
    }
    parts.push({ ...part, start, end: seconds() });
    add(silence(PAUSE));
  }
  return { wav: wavFile(Buffer.concat(sound)), scene: { ...scene, seconds: seconds(), parts } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (flag) => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const storiesRoot = path.resolve(value('--stories-root') || 'public/stories');
  const sourceFile = value('--source');
  const source = sourceFile ? await readSource(path.resolve(sourceFile)) : null;
  const proofPath = path.resolve(value('--proof') || `proof/check-${new Date().toISOString().slice(0, 10)}-record.jsonl`);
  await mkdir(path.dirname(proofPath), { recursive: true });
  const key = process.env.SARVAM_API_KEY?.trim();
  if (!key) throw new Error('Set SARVAM_API_KEY first.');
  const folders = (await readdir(storiesRoot, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  for (const folder of folders) {
    const base = path.join(storiesRoot, folder);
    const meta = JSON.parse(await readFile(path.join(base, 'meta.json'), 'utf8'));
    const input = source ? { version: `ae.${folder}.v1`, parts: source[folder]?.parts } : JSON.parse(await readFile(path.join(base, 'text.json'), 'utf8'));
    if (!Array.isArray(input.parts)) throw new Error(`No source passages for ${folder}`);
    input.recordingId = sha256(input.parts.map((part) => part.text).join('\n'));
    const onProof = async (line) => appendFile(proofPath, JSON.stringify(line) + '\n');
    const made = await record(folder, input, key, fetch, { meta, onProof });
    await writeFile(path.join(base, 'recording.wav'), made.wav);
    await writeFile(path.join(base, 'text.json'), JSON.stringify(made.scene, null, 1) + '\n');
    console.log(`${folder}: ${made.scene.parts.length} passages, ${Math.round(made.scene.seconds)} seconds; proof ${proofPath}`);
  }
}
