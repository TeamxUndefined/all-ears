import { existsSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { inspectStory, storyIndex } from '../scripts/stories.mjs';
import { pathToFileURL } from 'node:url';

const ensureSlash = (path) => (path.endsWith('/') ? path : path + '/');
async function freshRoot() {
  const base = process.env.TMPDIR?.startsWith('file:') ? new URL(process.env.TMPDIR) : pathToFileURL(ensureSlash(process.env.TMPDIR || '/tmp/'));
  const folder = await mkdtemp(new URL('all-ears-story-check-', base));
  return pathToFileURL(ensureSlash(folder));
}

async function pack(root, id, extra = true) {
  const folder = new URL(id + '/', root);
  await mkdir(folder, { recursive: true });
  const meta = {
    title: `A title for ${id}`, titleEn: 'A new arbitrary story', chapter: 'A new kind of story',
    heading: 'A place an author chooses.', author: 'An independent pack', meta: 'One prepared pack', noun: 'journey', language: 'ta-IN',
    wishes: [['The remembered place', 'What happened in the remembered place?', 'The place'], ['The remembered gift', 'What happened with the gift?', 'The gift']],
  };
  const parts = ['A beginning.', 'An encounter.', 'A small detour.', 'A gift.', 'A celebration.', 'A return.'].map((text, index) => ({ id: id.slice(0, 1).toUpperCase() + String(index).padStart(2, '0'), text, start: index * .21, end: (index + 1) * .21, topics: [] }));
  const scene = { version: `pack.${id}.v1`, recordingId: 'sha256-of-the-source', seconds: 1.26, parts };
  const plan = meta.wishes.map(([label, wish]) => ({ wish, parts: parts.map(({ id }, i) => ({ id, basis: i % 2 ? 'keep' : 'rest', decision: i % 2 ? 'keep' : 'rest' })) }));
  await writeFile(new URL('meta.json', folder), JSON.stringify(meta));
  await writeFile(new URL('text.json', folder), JSON.stringify(scene));
  await writeFile(new URL('plan.json', folder), JSON.stringify(plan));
  await writeFile(new URL('cover.svg', folder), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40"/></svg>');
  if (extra) await writeFile(new URL('recording.wav', folder), 'fixture used by an injected duration reader');
  return folder;
}

test('an arbitrary folder becomes a valid story with titles, cover, metadata and fallback recording', async (t) => {
  const root = await freshRoot();
  t.after(() => rm(root, { recursive: true, force: true }));
  await pack(root, 'childhood-classic');
  await pack(root, 'after-me');
  const packInfo = await inspectStory(new URL('childhood-classic/', root), { probe: async () => 1.26 });
  assert.equal(packInfo.source, 'wav');
  assert.equal(packInfo.scene.parts.length, 6);
  const index = await storyIndex({ root, probe: async () => 1.26, write: true, indexUrl: new URL('index.json', root), catalogueUrl: new URL('catalogue.mjs', root) });
  assert.deepEqual(index.ids, ['after-me', 'childhood-classic']);
  const parsed = JSON.parse(await (await import('node:fs/promises')).readFile(new URL('index.json', root), 'utf8'));
  assert.equal(parsed.stories['childhood-classic'].cover, './stories/childhood-classic/cover.svg');
  assert.equal(parsed.stories['childhood-classic'].plans.length, 2);
  assert.match(index.moduleText, /after-me/);
});

test('an incomplete story is rejected with its exact defect', async (t) => {
  const root = await freshRoot();
  t.after(() => rm(root, { recursive: true, force: true }));
  await pack(root, 'not-in-a-code-list');
  await rm(new URL('cover.svg', root + 'not-in-a-code-list/'));
  await assert.rejects(inspectStory(new URL('not-in-a-code-list/', root), { probe: async () => 1.26 }), /cover\.svg is missing/);
  await writeFile(new URL('cover.svg', root + 'not-in-a-code-list/'), '<svg viewBox="0 0 260 346"></svg>');
  await assert.rejects(inspectStory(new URL('not-in-a-code-list/', root), { probe: async () => 1.26 }), /standalone SVG/);
  await pack(root, 'not-in-a-code-list');
  await rm(new URL('recording.wav', root + 'not-in-a-code-list/'));
  await assert.rejects(inspectStory(new URL('not-in-a-code-list/', root), { probe: async () => 1.26 }), /recording\.\(m4a\|wav\) is missing/);
  await rm(new URL('plan.json', root + 'not-in-a-code-list/'));
  await assert.rejects(inspectStory(new URL('not-in-a-code-list/', root), { probe: async () => 1.26 }), /plan\.json is missing/);
});

const recorded = existsSync(new URL('../public/stories/khichdi/recording.m4a', import.meta.url)) || existsSync(new URL('../public/stories/khichdi/recording.wav', import.meta.url));
test('a wrong passage time or recording length cannot be published', { skip: recorded ? false : 'needs the recordings: npm run recordings' }, async () => {
  await assert.rejects(storyIndex({ root: new URL('../public/stories/', import.meta.url), probe: async () => 123456 }), /does not match .* within 50 ms/);
});
