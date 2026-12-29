// Asks Sarvam for the two prepared wishes on each of the six stories.
// Every wish makes three paid model requests. The key is read from SARVAM_API_KEY.
import { writeFile } from 'node:fs/promises';
import { SCENES } from '../public/scenes.mjs';
import { judgeWish } from '../server/judge.mjs';
import { scenes } from '../server/api.mjs';

const key = process.env.SARVAM_API_KEY?.trim();
if (!key) throw new Error('Set SARVAM_API_KEY first.');
const plans = {};
for (const [name, { wishes }] of Object.entries(SCENES)) {
  plans[name] = [];
  for (const [, wish] of wishes) {
    let plan = await judgeWish({ scene: scenes[name], wish, key });
    for (let attempt = 0; attempt < 2 && plan.status !== 'ready'; attempt++) {
      await new Promise((r) => setTimeout(r, 1500));
      plan = await judgeWish({ scene: scenes[name], wish, key });
    }
    console.log(name, '|', wish, '|', plan.status, plan.parts?.map((p) => p.basis[0]).join('') ?? '');
    if (plan.status !== 'ready') throw new Error('No plan for: ' + wish);
    plans[name].push({ wish, parts: plan.parts });
  }
}
await writeFile(new URL('../public/assets/plans.json', import.meta.url), JSON.stringify(plans, null, 1) + '\n');
