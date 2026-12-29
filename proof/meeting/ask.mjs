// The meeting as the app hears it: Saaras writes it down, two 105B readings and Prism choose. Your own key, in the app's own server.
// 1. SARVAM_API_KEY=your-key node server/node.mjs   2. node proof/meeting/ask.mjs http://127.0.0.1:PORT "What are my tasks from this call? I am Kabir."
import fs from 'node:fs';
import { makePipeline } from '../../public/pipeline.mjs';

const [base, wish] = process.argv.slice(2);
if (!base || !wish) throw new Error('Give the address of the running app and the wish.');
const here = import.meta.dirname;
const wav = fs.readFileSync(`${here}/monday-call.wav`).subarray(44);
const count = wav.length / 2;
const samples = new Float32Array(Math.floor((count * 2) / 3)); // 24 kHz to the 16 kHz the app works with
for (let i = 0; i < samples.length; i++) {
  const place = i * 1.5, left = Math.floor(place), part = place - left;
  samples[i] = (wav.readInt16LE(2 * left) * (1 - part) + wav.readInt16LE(2 * Math.min(count - 1, left + 1)) * part) / 32768;
}
const calls = [];
const pipeline = makePipeline({
  fetchImpl: async (path, options) => {
    const answer = await fetch(new URL(path, `${base}/`), { ...options, headers: { ...options.headers, origin: new URL(base).origin } });
    calls.push({ path, answer: await answer.clone().json().catch(() => null) });
    return answer;
  },
});
const heard = await pipeline.readAudio(samples);
if (heard.status !== 'ready') throw new Error(`Not heard: ${heard.status}`);
const plan = await pipeline.judge(heard.passages, wish);
for (const [i, p] of heard.passages.entries()) console.log(plan.parts?.[i]?.decision ?? '?', p.start.toFixed(2), p.text);
fs.writeFileSync(`${here}/my-answer.json`, JSON.stringify({ wish, passages: heard.passages, plan, calls }, null, 1));
