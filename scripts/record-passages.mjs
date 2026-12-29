// Makes every discovered story pack with Sarvam Bulbul v4 Flash; every run makes paid calls.
// Key is read from SARVAM_API_KEY and never printed.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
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

export async function record(name, scene, key, fetchImpl = fetch) {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`Unknown story: ${name}`);
  const meta = JSON.parse(await readFile(new URL(`../public/stories/${name}/meta.json`, import.meta.url), 'utf8'));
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
      const response = await fetchImpl('https://api.sarvam.ai/text-to-speech', {
        method: 'POST',
        headers: { 'api-subscription-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          language_code: spoken,
          speaker: meta.voice ?? VOICES[spoken],
          pace: meta.pace ?? 0.92,
          model: 'bulbul:v4-flash',
          speech_sample_rate: RATE,
          output_audio_codec: 'wav',
        }),
      });
      if (!response.ok) throw new Error(`Sarvam answered ${response.status} for ${part.id}`);
      const answer = await response.json();
      if (!Array.isArray(answer.audios) || typeof answer.audios[0] !== 'string') throw new Error(`No audio returned for ${part.id}`);
      if (i) add(silence(0.18));
      add(samples(Buffer.from(answer.audios[0], 'base64')));
    }
    parts.push({ ...part, start, end: seconds() });
    add(silence(PAUSE));
  }
  return { wav: wavFile(Buffer.concat(sound)), scene: { ...scene, seconds: seconds(), parts } };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const key = process.env.SARVAM_API_KEY?.trim();
  if (!key) throw new Error('Set SARVAM_API_KEY first.');
  for (const folder of (await readdir(new URL('../public/stories/', import.meta.url), { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort()) {
    const base = new URL(`../public/stories/${folder}/`, import.meta.url);
    const made = await record(folder, JSON.parse(await readFile(new URL('text.json', base), 'utf8')), key);
    await writeFile(new URL('recording.wav', base), made.wav);
    await writeFile(new URL('text.json', base), JSON.stringify(made.scene, null, 1) + '\n');
    console.log(`${folder}: ${made.scene.parts.length} passages, ${Math.round(made.scene.seconds)} seconds`);
  }
}
