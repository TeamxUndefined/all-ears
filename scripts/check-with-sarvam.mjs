// Re-checks the checked-in passages and prepared wishes with your own Sarvam key.
// No call is made before the whole job passes the price cap. Every response is saved as JSONL.
import { execFile as execFileCallback } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { judgeWish } from '../server/judge.mjs';
import { wavFile } from './record-passages.mjs';

const execFile = promisify(execFileCallback);
const API = 'https://api.sarvam.ai';
const DEFAULT_CAP_PAISE = 800;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const letters = (value) => [...value].length;
const audioPrice = (seconds) => Math.ceil((seconds * 49) / 60); // Same conservative rates as server/own.mjs.
const judgePrice = (scene, wish) => 5 + Math.ceil((scene.parts.reduce((n, part) => n + letters(part.text), 0) + letters(wish)) / 500);

function words(value) {
  return String(value ?? '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{M}\p{N}\s]/gu, '').split(/\s+/).filter(Boolean);
}

/** Levenshtein distance over normalized words, as a percentage of the reference length. */
export function wordDifference(expected, heard) {
  const a = words(expected);
  const b = words(heard);
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] !== b[j - 1]));
    previous = current;
  }
  const differences = previous[b.length];
  return { differences, referenceWords: a.length, percent: a.length ? Number(((differences / a.length) * 100).toFixed(2)) : b.length ? 100 : 0 };
}

/** Cuts a mono, 16-bit PCM WAV at passage times without changing its samples. */
export function sliceWav(wav, part) {
  if (wav.length < 12 || wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') throw new Error('Not a WAV file');
  let at = 12;
  let format;
  let data;
  while (at + 8 <= wav.length) {
    const size = wav.readUInt32LE(at + 4);
    const from = at + 8;
    const to = from + size;
    if (to > wav.length) throw new Error('Not a WAV file');
    const tag = wav.toString('latin1', at, at + 4);
    if (tag === 'fmt ') {
      if (size < 16) throw new Error('Not a WAV file');
      format = { encoding: wav.readUInt16LE(from), channels: wav.readUInt16LE(from + 2), rate: wav.readUInt32LE(from + 4), align: wav.readUInt16LE(from + 12), bits: wav.readUInt16LE(from + 14) };
    }
    if (tag === 'data') { data = { from, to }; break; }
    at = to + (size % 2);
  }
  if (!format || !data || format.encoding !== 1 || format.channels !== 1 || format.bits !== 16 || format.align !== 2 || data.from % 2 || (data.to - data.from) % 2) throw new Error('Expected mono, 16-bit PCM WAV');
  const from = data.from + Math.round(part.start * format.rate) * 2;
  const to = data.from + Math.round(part.end * format.rate) * 2;
  if (from < data.from || to > data.to || to <= from) throw new Error(`Invalid passage times ${part.start}–${part.end}`);
  return wavFile(wav.subarray(from, to));
}

async function audioPiece(file, part) {
  if (path.extname(file) === '.wav') return sliceWav(await readFile(file), part);
  // ffmpeg is needed only for compressed recordings; source WAVs need no external program.
  const { stdout } = await execFile(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-i', file, '-ss', String(part.start), '-to', String(part.end), '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'], { encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 });
  return stdout;
}

async function jobsFrom(storiesRoot, audioRoot) {
  const jobs = [];
  const entries = await readdir(storiesRoot, { withFileTypes: true });
  for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const root = path.join(storiesRoot, entry.name);
    const [meta, scene, plans] = await Promise.all(['meta.json', 'text.json', 'plan.json'].map(async (name) => JSON.parse(await readFile(path.join(root, name), 'utf8'))));
    const choices = audioRoot ? [path.join(audioRoot, `${entry.name}.wav`), path.join(audioRoot, `${entry.name}.m4a`)] : [path.join(root, 'recording.wav'), path.join(root, 'recording.m4a')];
    const audio = choices.find(existsSync);
    if (!audio) throw new Error(`No recording for ${entry.name}; run scripts/record-passages.mjs first`);
    for (const wish of meta.wishes.map((row) => row[1])) {
      if (!plans.some((plan) => plan.wish === wish)) throw new Error(`No prepared plan for ${entry.name}: ${wish}`);
    }
    jobs.push({ id: entry.name, language: meta.language ?? 'mixed', wishes: meta.wishes.map((row) => row[1]), scene, plans, audio });
  }
  if (!jobs.length) throw new Error('No stories found');
  return jobs;
}

function quote(jobs) {
  const transcriptions = jobs.reduce((n, job) => n + job.scene.parts.length, 0);
  const wishes = jobs.reduce((n, job) => n + job.wishes.length, 0);
  const transcriptionPaise = jobs.reduce((total, job) => total + job.scene.parts.reduce((n, part) => n + audioPrice(part.end - part.start), 0), 0);
  const judgePaise = jobs.reduce((total, job) => total + job.wishes.reduce((n, wish) => n + judgePrice(job.scene, wish), 0), 0);
  return { counts: { stories: jobs.length, transcriptions, wishes, judgeCalls: wishes * 3, apiCalls: transcriptions + wishes * 3 }, transcriptionPaise, judgePaise, estimatedPaise: transcriptionPaise + judgePaise };
}

function responseFacts(response, answer, requestedModel, startedAt) {
  const number = answer?.request_id ?? answer?.requestId ?? answer?.id ?? response.headers.get('x-request-id') ?? 'not returned';
  const model = answer?.model ?? requestedModel ?? 'not returned';
  return { request_id: number, model, started_at: startedAt, finished_at: new Date().toISOString(), sarvam_time: typeof answer?.created === 'number' ? new Date(answer.created * 1000).toISOString() : 'not returned', http_status: response.status };
}

function signature(parts) {
  return Array.isArray(parts) ? parts.map((part) => `${part.id}:${part.basis}:${part.decision}`) : [];
}

function tableFor(jobs, lines, estimatedPaise) {
  const rows = ['story       passages  mean diff %  plans equal', '----------  --------  -----------  -----------'];
  for (const job of jobs) {
    const heard = lines.filter((line) => line.kind === 'transcription' && line.story === job.id);
    const plans = lines.filter((line) => line.kind === 'plan' && line.story === job.id);
    const mean = heard.length ? (heard.reduce((n, line) => n + line.word_difference_percent, 0) / heard.length).toFixed(2) : 'not run';
    rows.push(`${job.id.padEnd(10)}  ${String(heard.length).padStart(8)}  ${String(mean).padStart(11)}  ${String(plans.filter((line) => line.plan_equal).length + '/' + plans.length).padStart(11)}`);
  }
  rows.push(`Estimated spend: ₹${(estimatedPaise / 100).toFixed(2)} (Sarvam invoice not queried)`);
  return rows.join('\n');
}

export async function verify({ storiesRoot, audioRoot, outputPath, key, baseUrl = API, maxPaise = DEFAULT_CAP_PAISE, dryRun = false }) {
  if (!Number.isSafeInteger(maxPaise) || maxPaise < 0) throw new Error('Budget must be a non-negative integer number of paise');
  const jobs = await jobsFrom(storiesRoot, audioRoot);
  const estimate = quote(jobs);
  const table = tableFor(jobs, [], estimate.estimatedPaise);
  if (dryRun) return { ...estimate, dryRun: true, table: `DRY RUN — no calls\n${estimate.counts.apiCalls} API calls; estimated ₹${(estimate.estimatedPaise / 100).toFixed(2)}\n${table}` };
  if (estimate.estimatedPaise > maxPaise) throw new Error(`Budget stopped before any call: estimate ₹${(estimate.estimatedPaise / 100).toFixed(2)} exceeds cap ₹${(maxPaise / 100).toFixed(2)}`);
  if (!key?.trim()) throw new Error('Set SARVAM_API_KEY first, or use --dry-run');
  await mkdir(path.dirname(outputPath), { recursive: true });
  const lines = [];
  let writing = Promise.resolve();
  const save = () => {
    writing = writing.then(() => writeFile(outputPath, lines.map((line) => JSON.stringify(line)).join('\n') + '\n'));
    return writing;
  };
  const endpoint = (url) => new URL(new URL(url).pathname + new URL(url).search, baseUrl).href;
  let spentPaise = 0;

  for (const job of jobs) {
    for (const part of job.scene.parts) {
      const cost = audioPrice(part.end - part.start);
      if (spentPaise + cost > maxPaise) throw new Error('Budget stopped before the next passage');
      spentPaise += cost;
      const startedAt = new Date().toISOString();
      const audio = await audioPiece(job.audio, part);
      const form = new FormData();
      form.append('file', new Blob([audio], { type: 'audio/wav' }), `${job.id}-${part.id}.wav`);
      form.append('language_code', job.language);
      form.append('model', 'saaras:v3');
      const response = await fetch(endpoint(`${API}/speech-to-text`), { method: 'POST', headers: { 'api-subscription-key': key }, body: form, redirect: 'error' });
      const answer = await response.json().catch(() => null);
      const difference = wordDifference(part.text, answer?.transcript ?? '');
      lines.push({
        kind: 'transcription', story: job.id, passage_id: part.id, ...responseFacts(response, answer, 'saaras:v3', startedAt),
        expected_text: part.text, transcript: answer?.transcript ?? 'not returned', text_sha256: sha256(part.text), audio_sha256: sha256(audio),
        word_differences: difference.differences, reference_words: difference.referenceWords, word_difference_percent: difference.percent,
        estimated_price_paise: cost, error: response.ok ? undefined : `Sarvam answered ${response.status}`,
      });
      await save();
    }

    for (const wish of job.wishes) {
      const cost = judgePrice(job.scene, wish);
      if (spentPaise + cost > maxPaise) throw new Error('Budget stopped before the next wish');
      spentPaise += cost;
      const startedAt = new Date().toISOString();
      const expected = job.plans.find((plan) => plan.wish === wish);
      const line = { kind: 'plan', story: job.id, wish, text_sha256: sha256(wish), recording_id: job.scene.recordingId, started_at: startedAt, calls: [], estimated_price_paise: cost };
      lines.push(line);
      const loggedFetch = async (url, init) => {
        const callStarted = new Date().toISOString();
        const requestedModel = JSON.parse(init.body).model;
        const response = await fetch(endpoint(url), { ...init, headers: { ...init.headers, 'api-subscription-key': key } });
        const answer = await response.clone().json().catch(() => null);
        line.calls.push({ endpoint: new URL(url).pathname, ...responseFacts(response, answer, requestedModel, callStarted) });
        await save();
        return response;
      };
      const actual = await judgeWish({ scene: job.scene, wish, key, fetchImpl: loggedFetch });
      line.finished_at = new Date().toISOString();
      line.status = actual.status;
      line.expected_decisions = signature(expected.parts);
      line.actual_decisions = signature(actual.parts);
      line.plan_equal = actual.status === 'ready' && JSON.stringify(line.expected_decisions) === JSON.stringify(line.actual_decisions);
      line.different_passages = line.expected_decisions.filter((value, i) => value !== line.actual_decisions[i]).length;
      await save();
    }
  }
  const plansEqual = lines.filter((line) => line.kind === 'plan' && line.plan_equal).length;
  return { ...estimate, estimatedPaise: spentPaise, plansEqual, lines, table: tableFor(jobs, lines, spentPaise) };
}

function cli(argv) {
  const options = { dryRun: argv.includes('--dry-run'), maxPaise: DEFAULT_CAP_PAISE, storiesRoot: path.resolve('public/stories'), outputPath: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--max-rupees') options.maxPaise = Math.round(Number(argv[++i]) * 100);
    if (argv[i] === '--audio-root') options.audioRoot = path.resolve(argv[++i]);
    if (argv[i] === '--stories-root') options.storiesRoot = path.resolve(argv[++i]);
    if (argv[i] === '--output') options.outputPath = path.resolve(argv[++i]);
  }
  options.outputPath ||= path.resolve(`proof/check-${new Date().toISOString().slice(0, 10)}.jsonl`);
  return options;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const options = cli(process.argv.slice(2));
  const result = await verify({ ...options, key: process.env.SARVAM_API_KEY?.trim(), baseUrl: process.env.SARVAM_API_BASE_URL || API });
  if (!options.dryRun) console.log(`Proof: ${options.outputPath}`);
  console.log(result.table);
}
