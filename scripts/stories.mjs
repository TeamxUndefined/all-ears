// Discover, check and index one self-contained pack per story. Nothing is named in code.
import { execFile } from 'node:child_process';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const child = (directory, name) => new URL(name, directory.endsWith('/') ? directory : directory + '/');

export const STORY_ROOT = new URL('../public/stories/', import.meta.url);
const INDEX_FILE = new URL('../public/stories/index.json', import.meta.url);
const CATALOGUE_FILE = new URL('../server/catalogue.mjs', import.meta.url);
const run = promisify(execFile);
const last = new Set(['keep', 'rest', 'unsure']);
const words = (o, name) => {
  if (typeof o !== 'string' || !o.trim()) throw new Error(`${name} must be a non-empty string`);
};
const json = async (url) => JSON.parse(await readFile(url, 'utf8'));
const exists = async (path) => Boolean(await stat(path).catch(() => null));
const probe = async (file) => {
  const { stdout } = await run(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', file instanceof URL ? fileURLToPath(file) : file]);
  return Number(JSON.parse(stdout).format.duration);
};

/** Throws with the precise missing/invalid pack or passage; returns a validated pack. */
export async function inspectStory(folder, { media = true, probe: measure = probe } = {}) {
  if (typeof folder !== 'string') folder = folder.href;
  const id = folder.split('/').filter(Boolean).at(-1);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`${id}: invalid slug; use lowercase letters, digits and dashes`);
  for (const name of ['meta.json', 'text.json', 'plan.json', 'cover.svg']) {
    const present = await exists(child(folder, name));
    if (!present) throw new Error(`${id}/${name} is missing`);
  }
  const [meta, scene, plans, cover] = await Promise.all([json(child(folder, 'meta.json')), json(child(folder, 'text.json')), json(child(folder, 'plan.json')), readFile(child(folder, 'cover.svg'), 'utf8')]);
  if (!/^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*>.+<\/svg>$/s.test(cover) || !/viewBox="[^"]+"/.test(cover)) throw new Error(`${id}/cover.svg must be a standalone SVG with xmlns and a viewBox`);
  for (const key of ['title', 'heading', 'noun']) words(meta[key], `${id} meta.${key}`);
  if (!Array.isArray(meta.wishes) || meta.wishes.length !== 2) throw new Error(`${id}: two wishes are required`);
  for (const [shown, wished, label] of meta.wishes) {
    words(shown, `${id} wish display`); words(wished, `${id} wish question`); words(label, `${id} wish label`);
  }
  if (typeof meta.language !== 'string' || !meta.language) throw new Error(`${id} language is required`);
  words(scene.version, `${id} version`);
  words(scene.recordingId, `${id} recordingId`);
  if (!Number.isFinite(scene.seconds) || scene.seconds <= 0) throw new Error(`${id}: positive seconds required`);
  if (!Array.isArray(scene.parts) || !scene.parts.length) throw new Error(`${id} has no passages`);
  const ids = new Set();
  let until = 0;
  for (const part of scene.parts) {
    words(part.id, `${id} passage id`); words(part.text, `${id}/${part.id} text`);
    if (ids.has(part.id)) throw new Error(`${id}/${part.id} is duplicated`);
    ids.add(part.id);
    if (!Number.isFinite(part.start) || !Number.isFinite(part.end) || part.start < until || part.end <= part.start || part.end > scene.seconds) {
      throw new Error(`${id}/${part.id} has inconsistent timing`);
    }
    until = part.end;
  }
  if (!Array.isArray(plans) || plans.length !== meta.wishes.length) throw new Error(`${id}: one plan per wish is required`);
  for (const [index, plan] of plans.entries()) {
    if (plan.wish !== meta.wishes[index][1]) throw new Error(`${id}: plan ${index + 1} does not match its wish`);
    if (!Array.isArray(plan.parts) || plan.parts.length !== scene.parts.length) throw new Error(`${id}: plan ${index + 1} is incomplete`);
    for (const row of plan.parts) {
      if (!ids.has(row.id) || !last.has(row.decision)) throw new Error(`${id}: invalid plan passage ${row.id}`);
    }
  }
  if (!/^\s*<svg[\s>]/.test(cover) || !/<\/svg>\s*$/.test(cover)) throw new Error(`${id}/cover.svg is not a complete SVG`);
  let source = null;
  let duration = null;
  if (media) {
    const ext = (await exists(child(folder, 'recording.m4a'))) ? 'm4a' : (await exists(child(folder, 'recording.wav'))) ? 'wav' : null;
    if (!ext) throw new Error(`${id}/recording.(m4a|wav) is missing`);
    source = ext;
    duration = typeof measure === 'function' ? await measure(child(folder, `recording.${ext}`)) : Number(meta.seconds);
    if (!Number.isFinite(duration) || Math.abs(duration - scene.seconds) > 0.05) throw new Error(`${id}: sound ${duration}s does not match ${scene.seconds}s within 50 ms`);
  }
  return { id, meta, scene, plans, source, duration };
}

export async function discover({ root = STORY_ROOT, media = true, probe: measure } = {}) {
  const entries = await readdir(root, { withFileTypes: true });
  const names = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  if (!names.length) throw new Error('No story packs found');
  return Promise.all(names.map((name) => inspectStory(`${root}${name}`, { media, probe: measure })));
}

export async function storyIndex({ root = STORY_ROOT, media = true, probe, write = false, indexUrl = INDEX_FILE, catalogueUrl = CATALOGUE_FILE } = {}) {
  const packs = await discover({ root, media, probe });
  const ordered = [...packs].sort((a, b) => (a.meta.order ?? 10000) - (b.meta.order ?? 10000) || a.id.localeCompare(b.id));
  const data = {
    version: 1,
    order: ordered.map(({ id }) => id),
    stories: Object.fromEntries(ordered.map(({ id, meta, scene, plans, source }) => [id, { ...meta, cover: `./stories/${id}/cover.svg`, source, recording: scene, plans }])),
  };
  const jsonText = JSON.stringify(data, null, 1) + '\n';
  const moduleText = `// Generated from public/stories/* by scripts/stories.mjs\nexport const scenes = ${JSON.stringify(Object.fromEntries(packs.map(({ id, scene }) => [id, scene])), null, 1)};\n`;
  if (write) await Promise.all([writeFile(indexUrl, jsonText), writeFile(catalogueUrl, moduleText)]);
  return { count: packs.length, ids: data.order, jsonText, moduleText, data };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.env.STORY_ROOT ? new URL(process.env.STORY_ROOT) : STORY_ROOT;
  const result = await storyIndex({ root, write: process.argv.includes('--write'), media: !process.argv.includes('--without-recordings') });
  console.log(`${result.count} complete story packs: ${result.ids.join(', ')}${process.argv.includes('--write') ? '; shared index updated' : ''}`);
}
