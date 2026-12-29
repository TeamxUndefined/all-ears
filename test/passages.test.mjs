import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkSamples,
  fromPages,
  fromText,
  fromWords,
  groupsOf,
  mergeJudged,
  parseTimed,
  wavBytes,
  MAX_PASSAGE_CHARS,
  LIMITS_INPUT,
} from '../public/passages.mjs';

const count = (text) => text.split(/\s+/u).length;
const sentence = (word, n, end = '.') => Array(n).fill(word).join(' ') + end;

test('text becomes passages of about 40 to 90 words, split at sentence ends, danda included', () => {
  const text = [sentence('शब्द', 30, '।'), sentence('शब्द', 30, '।'), sentence('શબ્દ', 30), '', sentence('word', 45), sentence('word', 45), sentence('word', 45)].join('\n');
  const parts = fromText(text);
  assert.deepEqual(parts.map((p) => p.id).slice(0, 2), ['P001', 'P002']);
  for (const p of parts) assert.ok(count(p.text) <= 90, p.text);
  for (const p of parts.slice(0, -1)) assert.ok(count(p.text) >= 40);
  assert.ok(parts[0].text.endsWith('।'));
  assert.equal(parts.map((p) => p.text).join(' '), text.replace(/\s+/g, ' '));
});

test('a text without any full stop is still cut, and nothing is longer than one call allows', () => {
  for (const text of [sentence('word', 1000, ''), 'x'.repeat(5000)]) {
    const parts = fromText(text);
    assert.ok(parts.length > 1);
    for (const p of parts) assert.ok(p.text.length <= MAX_PASSAGE_CHARS && count(p.text) <= 90);
  }
  assert.deepEqual(fromText('  \n '), []);
});

test('pasted transcripts, SRT and VTT keep their times as marks, never as spoken words', () => {
  const youtube = '0:00\nhello there\n0:05\nsecond line\n1:02:03\nlast line';
  const inline = '0:00 hello there\n0:05 second line\n1:02:03 last line';
  const srt = '1\n00:00:00,000 --> 00:00:05,000\nhello there\n\n2\n00:00:05,000 --> 00:00:09,000\n<i>second line</i>\n\n3\n01:02:03,000 --> 01:02:05,500\nlast line\n';
  const vtt = 'WEBVTT\nKind: captions\n\n00:00.000 --> 00:05.000 align:start\nhello there\n\n00:05.000 --> 00:09.000\nhello there\nsecond line\n\n01:02:03.000 --> 01:02:05.500\nlast line\n';
  for (const text of [youtube, inline, srt, vtt]) {
    const cues = parseTimed(text);
    assert.deepEqual(cues.map((c) => c.text), ['hello there', 'second line', 'last line'], text);
    assert.deepEqual(cues.map((c) => c.start), [0, 5, 3723]);
    const [part] = fromText(text);
    assert.equal(part.text, 'hello there second line last line');
    assert.equal(part.start, 0);
    assert.ok(part.end >= 3723);
  }
  assert.equal(parseTimed('The meeting is at 10:30.\nBring the papers.'), null);
});

test('page blocks follow reading order, drop headers, footers and page numbers, and keep the page', () => {
  const block = (text, layout_tag, reading_order) => ({ text, tag: layout_tag, order: reading_order });
  const parts = fromPages([
    { page: 2, blocks: [block('over to the next page. ' + sentence('two', 85), 'paragraph', 1)] },
    {
      page: 1,
      blocks: [
        block('A Running Head', 'header', 1),
        block(sentence('one', 50) + ' A sentence that runs', 'paragraph', 3),
        block('Chapter One', 'section-title', 2),
        block('A picture of a dog', 'image', 4),
        block('7', 'page-number', 5),
        block('Printed by someone', 'Page Footer', 6),
      ],
    },
  ]);
  const all = parts.map((p) => p.text).join(' ');
  assert.ok(all.startsWith('Chapter One one one'));
  assert.ok(all.includes('A sentence that runs over to the next page.'));
  assert.ok(!/Running Head|picture of a dog|Printed by| 7 /.test(all));
  assert.equal(parts[0].page, 1);
  assert.equal(parts.at(-1).page, 2);
  assert.equal(fromPages([{ page: 1, blocks: [block('<table><tr><td>Rice</td><td>5 kg</td></tr></table>', 'table', 1)] }])[0].text, 'Rice 5 kg');
});

test('spoken words become passages with the times of their first and last word', () => {
  const words = Array.from({ length: 130 }, (_, i) => ({ text: i % 50 === 49 ? 'end.' : 'word', start: i, end: i + 0.5 }));
  const parts = fromWords(words);
  assert.deepEqual([parts[0].start, parts[0].end], [0, 49.5]);
  assert.equal(parts[1].start, 50);
  assert.equal(parts.at(-1).end, 129.5);
  for (const p of parts) assert.ok(count(p.text) <= 90);
});

test('long audio is cut into chunks under 30 seconds at the quiet point, with offsets', () => {
  const rate = 16000;
  const samples = new Float32Array(rate * 70).fill(0.5);
  samples.fill(0, rate * 25, rate * 26);
  const chunks = chunkSamples(samples, rate);
  assert.equal(chunks[0].from, 0);
  assert.ok(chunks[0].to > 25 * rate && chunks[0].to < 26 * rate);
  for (const [i, c] of chunks.entries()) {
    assert.ok(c.to - c.from <= 29 * rate);
    assert.equal(c.offset, c.from / rate);
    if (i) assert.equal(c.from, chunks[i - 1].to);
  }
  assert.equal(chunks.at(-1).to, samples.length);
  const wav = wavBytes(samples.subarray(0, chunks[0].to), rate);
  assert.ok(wav.length < 1_000_000);
  assert.equal(new TextDecoder().decode(wav.subarray(0, 4)), 'RIFF');
});

test('groups are judged apart and decided once, presence being the highest of any group', () => {
  const parts = Array.from({ length: 45 }, (_, i) => ({ id: 'P' + String(i + 1).padStart(3, '0'), text: 't' }));
  const groups = groupsOf(parts);
  assert.deepEqual(groups.map((g) => g.length), [20, 20, 5]);
  const answer = (group, label, presence) => {
    const map = Object.fromEntries(group.map((p) => [p.id, label]));
    return { status: 'ready', readings: [map, map], presence };
  };
  const plan = mergeJudged([answer(groups[0], 'rest', 0.01), answer(groups[1], 'keep', 0.9), answer(groups[2], 'rest', 0.02)], parts, 'Martha');
  assert.equal(plan.status, 'ready');
  assert.equal(plan.parts.length, 45);
  assert.equal(plan.parts[20].decision, 'keep');
  assert.equal(plan.parts[0].decision, 'rest');
  assert.equal(mergeJudged([answer(groups[0], 'keep', 0.02)], groups[0], 'Martha').status, 'needs-clarification');
  assert.equal(mergeJudged([answer(groups[0], 'keep', 0.9), { status: 'busy' }], parts, 'Martha').status, 'busy');
  assert.equal(LIMITS_INPUT.textChars, 20000);
});
