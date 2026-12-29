// Asks Sarvam for every prepared wish: two 105B readings and one Prism question per wish.
// Every paid response is sent to onCall; the CLI appends it to dated JSONL before continuing.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeWish } from '../server/judge.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

export async function makePlans({ ids = [], storiesRoot = path.resolve('public/stories'), key, fetchImpl = fetch, onCall }) {
  if (!key?.trim()) throw new Error('Set SARVAM_API_KEY first.');
  const result = {};
  const entries = await readdir(storiesRoot, { withFileTypes: true });
  for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const id = entry.name;
    if (ids.length && !ids.includes(id)) continue;
    const root = path.join(storiesRoot, id);
    const [scene, meta] = await Promise.all(['text.json', 'meta.json'].map(async (name) => JSON.parse(await readFile(path.join(root, name), 'utf8'))));
    const audio = ['recording.wav', 'recording.m4a'].map((name) => path.join(root, name)).find(existsSync);
    const audioSha = audio ? sha256(await readFile(audio)) : 'not available';
    const plans = [];
    for (const [, wish] of meta.wishes) {
      const loggedFetch = async (url, init) => {
        const startedAt = new Date().toISOString();
        const body = JSON.parse(init.body);
        const response = await fetchImpl(url, init);
        const answer = await response.clone().json().catch(() => null);
        await onCall?.({
          kind: 'judge', story: id, wish, language: meta.language ?? 'mixed', speaker: 'not applicable',
          reading: new URL(url).pathname === '/v2/systemone' ? 'presence' : body.messages?.[1]?.content?.includes('wish-dependency') ? 'dependency' : 'links',
          endpoint: new URL(url).pathname, http_status: response.status,
          request_id: answer?.request_id ?? answer?.id ?? response.headers.get('x-request-id') ?? 'not returned',
          model: answer?.model ?? body.model ?? 'not returned', started_at: startedAt, finished_at: new Date().toISOString(),
          sarvam_time: typeof answer?.created === 'number' ? new Date(answer.created * 1000).toISOString() : 'not returned',
          characters: [...init.body].length, text_sha256: sha256(init.body), audio_sha256: audioSha, audio_sent: false,
          recording_id: scene.recordingId, price_paise: 'not returned by API',
        });
        return response;
      };
      let plan = await judgeWish({ scene, wish, key, fetchImpl: loggedFetch });
      for (let attempt = 0; attempt < 2 && plan.status !== 'ready'; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        plan = await judgeWish({ scene, wish, key, fetchImpl: loggedFetch });
      }
      if (plan.status !== 'ready') throw new Error('No plan for: ' + wish);
      plans.push({ wish, parts: plan.parts });
    }
    await writeFile(path.join(root, 'plan.json'), JSON.stringify(plans, null, 1) + '\n');
    result[id] = plans;
  }
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const value = (flag) => args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined;
  const proofPath = path.resolve(value('--proof') || `proof/check-${new Date().toISOString().slice(0, 10)}-plans.jsonl`);
  await mkdir(path.dirname(proofPath), { recursive: true });
  const ids = args.filter((arg, i) => !arg.startsWith('--') && args[i - 1] !== '--stories-root' && args[i - 1] !== '--proof');
  const plans = await makePlans({ ids, storiesRoot: path.resolve(value('--stories-root') || 'public/stories'), key: process.env.SARVAM_API_KEY?.trim(), onCall: async (line) => appendFile(proofPath, JSON.stringify(line) + '\n') });
  for (const [id, wishes] of Object.entries(plans)) console.log(`${id}: ${wishes.length} wishes; proof ${proofPath}`);
}
