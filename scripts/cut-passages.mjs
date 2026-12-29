// Cuts coarse recorded passages at the voice's pauses. No model call and no audio change.
// Pass --cuts cuts.json for another story: {story:[[first passage's first words, next passage's first words], ...]}.
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RATE = 24000;
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
export const DEFAULT_CUTS = {
  khichdi: [['जाड़े'], ['एक गरीब', 'सुबह अकबर', 'वह बोला'], ['“अच्छा', 'बेचारा'], ['अगले दिन', 'दोपहर'], ['अकबर खुद', '“अरे बीरबल'], ['बीरबल मुस्कुराए', 'अकबर हँस']],
  kachbo: [['એક તળાવમાં'], ['બે હંસ', 'હંસ કહે'], ['“પણ મને', 'હંસ એક'], ['ને ઊડ્યા'], ['કાચબાથી'], ['સીધો', 'કાચબો કહે']],
  ball: [['It was the last'], ['“Relax', 'Golu sat'], ['Next morning'], ['Nobody', 'And the whole'], ['“Silence', 'Golu looked'], ['Even Miss', 'And after school', 'Golu picked']],
  kasav: [['एका'], ['दोन हंस', 'हंस म्हणाले'], ['“पण मला', 'हंसांनी'], ['आणि उडाले'], ['कासवाला'], ['पडलं', 'कासव म्हणालं']],
  aamai: [['ஒரு'], ['இரண்டு', '“வா'], ['“ஆனால்', 'அன்னங்கள்'], ['பறந்தன'], ['ஆமையால்'], ['நேராக', 'ஆமை சொன்னது']],
  kochchhop: [['এক'], ['দুই', 'হাঁসেরা'], ['“কিন্তু', 'হাঁসেরা'], ['উড়ল'], ['কচ্ছপ'], ['পড়ল', 'কচ্ছপ বলল']],
};

function pcm(wav) {
  if (wav.toString('latin1', 0, 4) !== 'RIFF' || wav.toString('latin1', 8, 12) !== 'WAVE') throw new Error('Not a WAV file');
  let at = 12;
  let format;
  while (at + 8 <= wav.length) {
    const size = wav.readUInt32LE(at + 4);
    const from = at + 8;
    if (from + size > wav.length) throw new Error('Not a WAV file');
    const tag = wav.toString('latin1', at, at + 4);
    if (tag === 'fmt ') format = { encoding: wav.readUInt16LE(from), channels: wav.readUInt16LE(from + 2), rate: wav.readUInt32LE(from + 4), align: wav.readUInt16LE(from + 12), bits: wav.readUInt16LE(from + 14) };
    if (tag === 'data') {
      if (!format || format.encoding !== 1 || format.channels !== 1 || format.rate !== RATE || format.align !== 2 || format.bits !== 16 || size % 2) throw new Error('Expected mono, 16-bit, 24 kHz PCM WAV');
      return wav.subarray(from, from + size);
    }
    at = from + size + (size % 2);
  }
  throw new Error('Not a WAV file');
}

/** Pure segmentation: cuts maps each original part to the first words of its replacement parts. */
export function cutScene(id, scene, wav, cuts) {
  const data = pcm(wav);
  const sample = (i) => data.readInt16LE(2 * i);
  const out = [];
  if (cuts.length !== scene.parts.length) throw new Error(`${id}: expected cuts for ${scene.parts.length} original parts`);
  scene.parts.forEach((part, partIndex) => {
    const markers = cuts[partIndex];
    const offsets = markers.map((marker, j) => {
      const found = part.text.indexOf(marker, j ? 1 : 0);
      if (found < 0) throw new Error(`${id} ${part.id}: missing text marker ${marker}`);
      return found;
    });
    if (offsets[0] !== 0) throw new Error(`${id} ${part.id}: the first marker must start the passage`);
    const texts = markers.map((_, j) => part.text.slice(offsets[j], offsets[j + 1] ?? undefined).trim());
    const a = Math.round(part.start * RATE);
    const b = Math.round(part.end * RATE);
    const H = 240;
    const pauses = [];
    let run = null;
    for (let i = a; i < b; i += H) {
      let energy = 0;
      for (let k = 0; k < H && i + k < b; k++) energy += sample(i + k) ** 2;
      const loud = Math.sqrt(energy / H) > 260;
      if (!loud) run ??= i;
      else if (run !== null) {
        if (i - run > RATE * 0.12 && run > a) pauses.push([run, i]);
        run = null;
      }
    }
    let from = a;
    const selected = [];
    for (let j = 1; j < markers.length; j++) {
      const wanted = a + (b - a) * offsets[j] / part.text.length;
      let best = null;
      let score = -Infinity;
      for (const pause of pauses) {
        const middle = (pause[0] + pause[1]) / 2;
        if (middle <= from) continue;
        // Prefer a substantial pause near the character-proportional text boundary.
        const value = Math.min(0.6, (pause[1] - pause[0]) / RATE) * 3 - Math.abs(middle - wanted) / RATE * 1.1;
        if (value > score) { score = value; best = pause; }
      }
      if (!best) throw new Error(`${id} ${part.id}: no suitable pause`);
      selected.push(best);
      from = best[1];
    }
    let start = part.start;
    selected.forEach((pause, j) => {
      out.push({ id: '', start: +start.toFixed(3), end: +((pause[0] + RATE * 0.06) / RATE).toFixed(3), text: texts[j], topics: part.topics });
      start = (pause[1] - RATE * 0.06) / RATE;
    });
    out.push({ id: '', start: +start.toFixed(3), end: part.end, text: texts.at(-1), topics: part.topics });
  });
  const prefix = scene.parts[0]?.id?.[0] ?? 'P';
  const parts = out.map((part, i) => ({ ...part, id: `${prefix}${String(i + 1).padStart(2, '0')}` }));
  return { ...scene, version: `ae.${id}.v2`, recordingId: sha256(parts.map((part) => part.text).join('\n')), parts };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (flag) => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const storiesRoot = path.resolve(value('--stories-root') || 'public/stories');
  const cutsFile = value('--cuts');
  const cuts = cutsFile ? JSON.parse(await readFile(path.resolve(cutsFile), 'utf8')) : DEFAULT_CUTS;
  const proofPath = path.resolve(value('--proof') || `proof/check-${new Date().toISOString().slice(0, 10)}-cut.jsonl`);
  await mkdir(path.dirname(proofPath), { recursive: true });
  for (const entry of (await readdir(storiesRoot, { withFileTypes: true })).filter((item) => item.isDirectory())) {
    const root = path.join(storiesRoot, entry.name);
    const wav = await readFile(path.join(root, 'recording.wav'));
    const scene = JSON.parse(await readFile(path.join(root, 'text.json'), 'utf8'));
    if (!cuts[entry.name]) throw new Error(`No cut markers for ${entry.name}; supply --cuts`);
    const made = cutScene(entry.name, scene, wav, cuts[entry.name]);
    const serialized = JSON.stringify(made, null, 1) + '\n';
    await writeFile(path.join(root, 'text.json'), serialized);
    await appendFile(proofPath, JSON.stringify({ kind: 'cut', time: new Date().toISOString(), story: entry.name, request_id: 'not applicable', model: 'not applicable', input_text_sha256: sha256(JSON.stringify(scene)), output_text_sha256: sha256(serialized), audio_sha256: sha256(wav), passages: made.parts.length }) + '\n');
    console.log(`${entry.name}: ${made.parts.length} passages; proof ${proofPath}`);
  }
}
