import test from 'node:test';
import assert from 'node:assert/strict';
import { recordingSource } from '../public/recording.mjs';
import { firstStory } from '../tools/test-stories.mjs';

test('the player takes M4A when available and WAV otherwise', async () => {
  const log = [];
  const respond = (url, type) => {
    log.push(url);
    return Promise.resolve(Response.json({ source: type }));
  };
  assert.equal(await recordingSource(firstStory, (url) => respond(url, 'm4a')), `./stories/${firstStory}/recording.m4a`);
  assert.equal(await recordingSource(firstStory, (url, init) => {
    assert.equal(init.cache, 'no-store');
    return respond(url, 'm4a');
  }), `./stories/${firstStory}/recording.m4a`);
  assert.equal(await recordingSource(firstStory, (url) => respond(url, 'wav')), `./stories/${firstStory}/recording.wav`);
  assert.equal(await recordingSource(firstStory, (url) => respond(url, null)), null);
  assert.equal(await recordingSource(firstStory, (url) => respond(url, '../../secret')), null);
  assert.equal(await recordingSource(firstStory, async () => { throw new TypeError('offline'); }), null);
  assert.deepEqual(log.slice(0, 3), [`./api/recording?name=${firstStory}`, `./api/recording?name=${firstStory}`, `./api/recording?name=${firstStory}`]);
  assert.ok(log.every((url) => url === `./api/recording?name=${firstStory}`));
});

test('the clean source endpoint reports type without a key or paid call', async () => {
  const { handleApi } = await import('../server/api.mjs');
  const calls = [];
  const answer = await handleApi(new Request(`https://all-ears.example/api/recording?name=${firstStory}`), {
    recording: async (name) => {
      calls.push(name);
      return 'wav';
    },
  });
  assert.equal(answer.status, 200);
  assert.deepEqual(await answer.json(), { source: 'wav' });
  const absent = await handleApi(new Request('https://all-ears.example/api/recording?name=unknown'), {
    recording: async () => {
      throw new Error('Invalid name must not be used as a file path');
    },
  });
  assert.deepEqual(await absent.json(), { source: null });
  assert.deepEqual(calls, [firstStory]);
});

test('a ranged server serves both audio types and WAV fallback without hiding a missing file', async () => {
  const { createServer } = await import('../server/node.mjs');
  const { writeFile, mkdir, rm } = await import('node:fs/promises');
  const folder = new URL('../public/made-for-test/', import.meta.url);
  await mkdir(folder, { recursive: true });
  const wav = Buffer.from('not audio but bytes are enough for byte ranges');
  const mp4 = Buffer.from('m4a preferred bytes');
  await writeFile(new URL('range-fixture.wav', folder), wav);
  await writeFile(new URL('range-choice.m4a', folder), mp4);
  await writeFile(new URL('range-choice.wav', folder), wav);
  const server = createServer({});
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const wave = await fetch(`${base}/made-for-test/range-fixture.wav`, { headers: { Range: 'bytes=1-3' } });
    assert.equal(wave.status, 206);
    assert.equal(wave.headers.get('accept-ranges'), 'bytes');
    assert.equal(wave.headers.get('content-type'), 'audio/wav');
    assert.equal(await wave.text(), 'ot ');
    const mp4Range = await fetch(`${base}/made-for-test/range-choice.m4a`, { headers: { Range: 'bytes=0-2' } });
    assert.equal(mp4Range.status, 206);
    assert.equal(mp4Range.headers.get('content-type'), 'audio/mp4');
    assert.equal(await mp4Range.text(), 'm4a');
    assert.equal((await fetch(`${base}/made-for-test/missing.m4a`, { method: 'HEAD' })).status, 404);
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(folder, { recursive: true, force: true });
  }
});
