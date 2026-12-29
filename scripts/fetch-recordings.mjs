// Build step on Vercel. The six recordings are not in this repo (Sarvam's terms), so the build takes them from the project's private Blob store.
// Local use needs nothing of this: npm run recordings makes your own.
import { access, writeFile } from 'node:fs/promises';
import { get } from '@vercel/blob';
import { scenes } from '../server/api.mjs';

const token = process.env.BLOB_READ_WRITE_TOKEN;
const live = process.env.VERCEL_ENV === 'production';
const missing = [];
await Promise.all(Object.keys(scenes).map(async (name) => {
  const target = new URL(`../public/stories/${name}/recording.m4a`, import.meta.url);
  if (await access(target).then(() => true, () => false)) return;
  try {
    const found = token && (await get(`recordings/${name}.m4a`, { access: 'private', token }));
    if (!found?.stream) throw new Error('not in the store');
    const bytes = Buffer.from(await new Response(found.stream).arrayBuffer());
    if (bytes.toString('latin1', 4, 8) !== 'ftyp') throw new Error('not an M4A file');
    await writeFile(target, bytes);
    console.log(`${name}: ${bytes.length} bytes`);
  } catch (error) {
    missing.push(`${name} (${error.message})`);
  }
}));
if (missing.length) console.log(`No recording for: ${missing.join(', ')}`);
if (missing.length && live) process.exit(1); // a live page without voices is worse than the version before it
