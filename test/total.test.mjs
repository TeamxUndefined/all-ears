// TOTAL_PAISE: one cap for a shared preview, over typed and spoken wishes and own material, that no midnight resets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../server/node.mjs';
import { firstStory, preparedWish } from '../tools/test-stories.mjs';

/** Starts the local server on the cap, with a Sarvam that always says no words; returns what each call got. */
async function preview(env, use) {
  const fetchImpl = async () => Response.json({ transcript: 'Martha', translated_text: 'नमस्ते' });
  const server = createServer({ key: 'k', fetchImpl, env });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const site = `http://127.0.0.1:${server.address().port}`;
  const send = async (path, body, type = 'application/json') =>
    (await fetch(site + path, { method: 'POST', body, headers: { origin: site, 'content-type': type } })).status;
  try {
    return await use({
      wish: () => send('/api/wish', JSON.stringify({ scene: firstStory, wish: preparedWish })),
      voice: () => send('/api/voice', 'some sound', 'audio/webm'),
      translate: () => send('/api/translate', JSON.stringify({ text: 'hello', from: 'en-IN', to: 'hi-IN' })),
      left: async () => (await (await fetch(site + '/api/limits')).json()).left,
    });
  } finally {
    server.close();
  }
}

test('the total cap counts typed wishes, spoken wishes and own material, and survives a restart', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ae-total-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const env = { TOTAL_PAISE: '40', TOTAL_FILE: join(dir, 'spent') };
  await preview(env, async ({ wish, voice, translate, left }) => {
    assert.equal(await wish(), 200);
    assert.equal(await voice(), 200);
    assert.deepEqual(await left(), { visitorPaise: 5, dayPaise: 5 });
    assert.equal(await wish(), 429);
    assert.equal(await voice(), 429);
    assert.equal(await translate(), 200); // 1 paisa: own material draws on the same total
  });
  await preview(env, async ({ wish, left }) => {
    assert.equal(await wish(), 429);
    assert.ok((await left()).dayPaise < 5);
  });
});

test('a total cap that cannot be read or kept lets nothing through', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ae-total-'));
  t.after(() => rmSync(dir, { recursive: true }));
  writeFileSync(join(dir, 'broken'), 'not a number');
  for (const env of [
    { TOTAL_PAISE: '500', TOTAL_FILE: join(dir, 'broken') },
    { TOTAL_PAISE: '500', TOTAL_FILE: join(dir, 'no-such-folder', 'spent') },
    { TOTAL_PAISE: 'five rupees' },
  ]) {
    await preview(env, async ({ wish, translate }) => {
      assert.equal(await wish(), 429);
      assert.equal(await translate(), 429);
    });
  }
});
