// From any material to numbered passages. Plain rules: no network, no model, no page.
import { decide } from './decide.mjs';

export const LIMITS_INPUT = {
  textChars: 20_000,
  audioSeconds: 1200,
  chunkSeconds: 30,
  pages: 10,
  fileBytes: 4 * 1024 * 1024,
  speakChars: 2500,
  judgeParts: 20,
};
export const MAX_PASSAGE_CHARS = 900; // under the 1000 letters one translation call takes
const MIN_WORDS = 40;
const MIN_SPOKEN = 3; // speech changes subject quickly, and its pace can follow each sentence
const MAX_WORDS = 90;
// Prism's presence chance below this means the material does not speak about the wish.
const FOUND = 0.3;

const tidy = (text) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();
const wordsIn = (text) => text.split(' ').length;
const ENDS = /[.!?…।॥]["'”’)\]]*$/u;
const sentences = (text) => text.split(/(?<=[.!?…।॥]["'”’)\]]*)\s+/u).filter(Boolean);
const id = (i) => 'P' + String(i + 1).padStart(3, '0');

/** A sentence longer than one passage is cut between words, and a giant word anywhere. */
function fit(text) {
  const out = [];
  let line = [];
  for (const word of text.split(' ').flatMap((w) => w.match(new RegExp(`.{1,${MAX_PASSAGE_CHARS}}`, 'gsu')) ?? [])) {
    if (line.length && (line.length >= MAX_WORDS || line.join(' ').length + 1 + word.length > MAX_PASSAGE_CHARS)) {
      out.push(line.join(' '));
      line = [];
    }
    line.push(word);
  }
  if (line.length) out.push(line.join(' '));
  return out;
}

/** units: [{text, page?, start?, end?, stop?}]; `stop` says a passage may end after it. */
function pack(units, fewest = MIN_WORDS) {
  const out = [];
  let now = null;
  for (const unit of units) {
    const joined = now && `${now.text} ${unit.text}`;
    if (now && (wordsIn(joined) > MAX_WORDS || joined.length > MAX_PASSAGE_CHARS)) {
      out.push(now);
      now = null;
    }
    now = now ? { ...now, text: joined, end: unit.end, stop: unit.stop } : { ...unit };
    if (now.stop && wordsIn(now.text) >= fewest) {
      out.push(now);
      now = null;
    }
  }
  if (now) out.push(now);
  return out.map(({ stop, ...part }, i) => {
    if (part.end === undefined) delete part.end;
    return { id: id(i), ...part };
  });
}

/** Text from a text box or a text file, including pasted transcripts and subtitle files. */
export function fromText(text) {
  const cues = parseTimed(text);
  if (cues) return fromCues(cues);
  const units = [];
  for (const paragraph of String(text).split(/\n[ \t\r]*\n/)) {
    for (const sentence of sentences(tidy(paragraph))) for (const piece of fit(sentence)) units.push({ text: piece, stop: true });
  }
  return pack(units);
}

const CLOCK = String.raw`(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?`;
const RANGE = new RegExp(`^${CLOCK}\\s*-->\\s*${CLOCK}`);
const STAMP = new RegExp(`^[\\[(]?${CLOCK}[\\])]?(?:\\s+|$)`);
const secondsOf = ([h, m, s, ms]) => Number(h || 0) * 3600 + Number(m) * 60 + Number(s) + Number('0.' + (ms || 0));

/** [{start, end?, text}] from SRT, VTT or a pasted video transcript; null for ordinary text. */
export function parseTimed(input) {
  const lines = String(input).split(/\r?\n/).map((l) => l.trim());
  const ranged = lines.some((l) => RANGE.test(l));
  const cues = [];
  let cue = null;
  let stamps = 0;
  let loose = 0;
  for (const [i, line] of lines.entries()) {
    const range = RANGE.exec(line);
    const stamp = !ranged && STAMP.exec(line);
    if (range) {
      cue = { start: secondsOf(range.slice(1, 5)), end: secondsOf(range.slice(5, 9)), text: '' };
    } else if (stamp) {
      cue = { start: secondsOf(stamp.slice(1, 5)), text: '' };
    } else if (!line) {
      if (ranged) cue = null;
      continue;
    } else if (ranged && /^\d+$/.test(line) && RANGE.test(lines[i + 1] ?? '')) {
      continue;
    }
    if (range || stamp) {
      stamps++;
      cues.push(cue);
    }
    const words = tidy((stamp ? line.slice(stamp[0].length) : range ? '' : line).replace(/<[^>]*>/g, ''));
    if (!words) continue;
    if (!cue) {
      loose++;
      continue;
    }
    // Rolling captions repeat the line before; say it once.
    const before = cues.at(-2)?.text;
    if (!cue.text && before && (words === before || before.endsWith(' ' + words))) continue;
    cue.text = cue.text ? `${cue.text} ${words}` : words;
  }
  const ordered = cues.every((c, i) => !i || c.start >= cues[i - 1].start);
  if (!ranged && (stamps < 3 || !ordered || loose > stamps / 2)) return null;
  const spoken = cues.filter((c) => c.text);
  return spoken.length ? spoken : null;
}

function fromCues(cues) {
  const units = cues.flatMap((c, i) => {
    const end = c.end ?? cues[i + 1]?.start ?? c.start + 5;
    const pieces = fit(c.text);
    // Automatic captions have no full stops, so there a passage may end after any line.
    return pieces.map((text) => ({ text, start: c.start, end, stop: true }));
  });
  const punctuated = cues.filter((c) => ENDS.test(c.text)).length > cues.length / 10;
  if (punctuated) for (const unit of units) unit.stop = ENDS.test(unit.text);
  return pack(units);
}

const FURNITURE = /^(?:(?:page-)?(?:header|footer|number)|footnote|folio|image|photograph|chart|diagram|advertisement|signature)$/;

/** pages: [{page, blocks: [{text, tag, order}]}] as our server returns them. */
export function fromPages(pages) {
  const units = [];
  let last = null; // the block before: its page and kind
  for (const { page, blocks } of [...pages].sort((a, b) => a.page - b.page)) {
    for (const block of [...blocks].sort((a, b) => a.order - b.order)) {
      const tag = String(block.tag ?? '').toLowerCase().replace(/[\s_]+/g, '-');
      if (FURNITURE.test(tag)) continue;
      const text = tidy(String(block.text ?? '').replace(/<[^>]*>/g, ' ').replace(/^#+\s*/, ''));
      if (!text) continue;
      const found = sentences(text);
      // A sentence that runs over the page is one sentence.
      if (last && last.page !== page && last.tag === 'paragraph' && tag === 'paragraph' && !ENDS.test(units.at(-1).text)) {
        const whole = fit(units.at(-1).text + ' ' + found.shift());
        const from = units.pop().page;
        units.push(...whole.map((piece) => ({ text: piece, page: from, stop: true })));
      }
      units.push(...found.flatMap(fit).map((piece) => ({ text: piece, page, stop: true })));
      last = { page, tag };
    }
  }
  return pack(units);
}

/** words: [{text, start, end}] in seconds of the whole recording. */
export function fromWords(words) {
  return pack(
    words.map((w, i) => ({
      text: tidy(w.text),
      start: w.start,
      end: w.end,
      stop: ENDS.test(w.text) || (words[i + 1]?.start ?? Infinity) - w.end > 0.8,
    })),
    MIN_SPOKEN,
  );
}

/**
 * Cuts mono audio into chunks of at most 29 seconds, each cut at the quietest tenth of a
 * second in the last nine. Returns [{from, to, offset}]: sample numbers and start seconds.
 */
export function chunkSamples(samples, rate, longest = 29, search = 9) {
  const chunks = [];
  const window = Math.round(rate / 10);
  let from = 0;
  while (samples.length - from > longest * rate) {
    let best = from + longest * rate;
    let quietest = Infinity;
    for (let at = from + (longest - search) * rate; at + window <= from + longest * rate; at += window) {
      let energy = 0;
      for (let i = at; i < at + window; i++) energy += samples[i] * samples[i];
      if (energy < quietest) [quietest, best] = [energy, at + (window >> 1)];
    }
    chunks.push({ from, to: best, offset: from / rate });
    from = best;
  }
  if (samples.length > from) chunks.push({ from, to: samples.length, offset: from / rate });
  return chunks;
}

/** A 16-bit mono WAV file from samples between -1 and 1. */
export function wavBytes(samples, rate) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const tag = (at, text) => [...text].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  tag(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, s)) * 32767), true));
  return bytes;
}

export function groupsOf(parts, size = LIMITS_INPUT.judgeParts) {
  return Array.from({ length: Math.ceil(parts.length / size) }, (_, i) => parts.slice(i * size, (i + 1) * size));
}

/** answers: what /api/judge said for each group. One plan for all, or the status that stopped it. */
export function mergeJudged(answers, parts, wish) {
  const failed = answers.find((a) => a.status !== 'ready');
  if (failed || !answers.length) return { status: failed?.status ?? 'unavailable' };
  if (Math.max(...answers.map((a) => a.presence)) < FOUND) return { status: 'needs-clarification' };
  const [first, second] = [0, 1].map((r) => Object.assign({}, ...answers.map((a) => a.readings[r])));
  return decide(first, second, parts, wish);
}
