import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { record, samples, stretches, wavFile } from '../scripts/record-passages.mjs';
import { firstStory, storyData, storyIds } from '../tools/test-stories.mjs';

const index = JSON.parse(readFileSync(new URL('../public/stories/index.json', import.meta.url), 'utf8'));

test('indexed stories use their declared language and mixed scripts split correctly', () => {
  const pack = index.stories[firstStory];
  const part = storyData(firstStory).parts[0];
  assert.deepEqual(stretches(part.text, pack.language), [{ language: pack.language, text: part.text }]);

  const samples = [
    ['पहली बारिश', 'hi-IN'],
    ['પહેલો પવન', 'gu-IN'],
    ['நன்றாக இருந்தது', 'ta-IN'],
    ['চিঠি এসেছে', 'bn-IN'],
    ['आहे आहे', 'mr-IN'],
    ['A new English telling.', 'en-IN'],
  ];
  assert.deepEqual(samples.map(([text]) => stretches(text).at(-1).language), samples.map(([, language]) => language));
});

test('record() makes every indexed story with Bulbul v4 Flash against a fake server', async (t) => {
  const tone = Buffer.alloc(48000);
  for (let i = 0; i < 24000; i++) tone.writeInt16LE(Math.round(8000 * Math.sin(i / 9)), 2 * i);
  const requests = [];
  const fake = http.createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    requests.push(JSON.parse(body));
    response.end(JSON.stringify({ audios: [wavFile(tone).toString('base64')] }));
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    fake.closeAllConnections();
    return new Promise((resolve) => fake.close(resolve));
  });
  const address = `http://127.0.0.1:${fake.address().port}/text-to-speech`;
  const fetchImpl = (_url, init) => fetch(address, init);

  for (const name of storyIds) {
    const scene = storyData(name);
    const made = await record(name, scene, 'test-key', fetchImpl);
    assert.equal(made.scene.parts.length, scene.parts.length);
    assert.ok(Math.abs(samples(made.wav).length / 48000 - made.scene.seconds) < 1);
    made.scene.parts.forEach((part, i, all) => {
      assert.ok(part.end > part.start && (!i || part.start > all[i - 1].end));
      assert.equal(part.text, scene.parts[i].text);
    });
  }
  assert.ok(requests.length >= storyIds.length * 6);
  for (const request of requests) {
    assert.equal(request.model, 'bulbul:v4-flash');
    assert.equal(request.output_audio_codec, 'wav');
    assert.ok(request.language_code && request.speaker);
  }
  assert.deepEqual([...new Set(requests.map((request) => request.language_code))].sort(), ['bn-IN', 'en-IN', 'gu-IN', 'hi-IN', 'mr-IN', 'ta-IN']);
});

test('WAV parsing accepts metadata chunks and rejects incompatible formats', () => {
  const tone = Buffer.alloc(4800);
  for (let i = 0; i < 2400; i++) tone.writeInt16LE(4000, 2 * i);
  const plain = wavFile(tone);
  const chunk = Buffer.alloc(12);
  chunk.write('LIST', 0);
  chunk.writeUInt32LE(3, 4);
  chunk.write('abc', 8);
  const withMetadata = Buffer.concat([plain.subarray(0, 36), chunk, plain.subarray(36)]);
  withMetadata.writeUInt32LE(withMetadata.length - 8, 4);
  assert.deepEqual(samples(withMetadata), samples(plain));
  const changed = (at, value, bytes = 2) => {
    const wav = Buffer.from(plain);
    wav.writeUIntLE(value, at, bytes);
    return wav;
  };
  assert.throws(() => samples(changed(20, 3)), /Expected mono, 16-bit, 24 kHz PCM WAV/);
  assert.throws(() => samples(changed(22, 2)), /Expected mono, 16-bit, 24 kHz PCM WAV/);
  assert.throws(() => samples(changed(24, 16000, 4)), /Expected mono, 16-bit, 24 kHz PCM WAV/);
  assert.throws(() => samples(changed(34, 8)), /Expected mono, 16-bit, 24 kHz PCM WAV/);
  assert.throws(() => samples(plain.subarray(0, 20)), /Not a WAV file/);
});
