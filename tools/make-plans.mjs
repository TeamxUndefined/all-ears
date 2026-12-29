// Asks Sarvam for the two prepared wishes on each story. Every wish makes three paid model requests.
// SARVAM_API_KEY=... node tools/make-plans.mjs [story ...]
import { writeFile } from 'node:fs/promises';
import { judgeWish } from '../server/judge.mjs';
import { discover } from '../scripts/stories.mjs';

const key = process.env.SARVAM_API_KEY?.trim();
if (!key) throw new Error('Set SARVAM_API_KEY first.');
const only = process.argv.slice(2);
for (const { id, scene, meta } of await discover({ media: false })) {
  if (only.length && !only.includes(id)) continue;
  const plans = [];
  for (const [, wish] of meta.wishes) {
    let plan = await judgeWish({ scene, wish, key });
    for (let attempt = 0; attempt < 2 && plan.status !== 'ready'; attempt++) {
      await new Promise((r) => setTimeout(r, 1500));
      plan = await judgeWish({ scene, wish, key });
    }
    if (plan.status !== 'ready') throw new Error('No plan for: ' + wish);
    plans.push({ wish, parts: plan.parts });
  }
  await writeFile(new URL(`../public/stories/${id}/plan.json`, import.meta.url), JSON.stringify(plans, null, 1) + '\n');
}
