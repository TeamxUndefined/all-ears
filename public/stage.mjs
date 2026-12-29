// The reading glass over the silk. Threads lie open whenever the voice is at its natural speed.
import { clamp } from './maths.mjs';
import { drawGlass } from './glass.mjs';
import { makeSilk, openUnderGlass } from './silk.mjs';

const RADIUS = 79.1; // the drawing is worked out for this glass and scaled from there
const SPEED = 62; // how far the silk travels in a second of the recording
const LEAD = 0.23;

// Opens like a soft spring: five percent too far, then still after a third of a second.
const settle = (t) => (t <= 0 ? 0 : 1 - Math.exp(-13.46 * t) * (Math.cos(14.11 * t) + 0.954 * Math.sin(14.11 * t)));
const ease = (t) => { const u = clamp(t); return u * u * (3 - 2 * u); };

/** 0 closed, 1 open, at this moment of the recording. */
export function openness(passages, t, still) {
  let open = 0;
  for (const { start, end } of passages) {
    if (t < start - LEAD || t > end + LEAD) continue;
    if (still) open = Math.max(open, t >= start && t < end ? 1 : 0);
    else open = Math.max(open, settle(t - start + LEAD) * (1 - ease((t - end + LEAD) / (2 * LEAD))));
  }
  return open;
}

export function makeStage(track) {
  const [back, threads, front] = [0, 1, 2].map(() => {
    const c = document.createElement('canvas');
    c.ariaHidden = 'true';
    track.append(c);
    return c;
  });
  const silk = makeSilk(threads, { base: RADIUS * 0.108, fan: 64.8 });
  let known = '';
  let w = 0;
  let h = 0;
  let place = [0, 0];
  let seen = '';
  return {
    /** t in seconds of the recording; natural: 0 fast to 1 natural speed, or nothing when nothing plays faster */
    draw(t, passages, still, natural = null) {
      const box = track.getBoundingClientRect();
      if (!box.width) return;
      const dark = document.documentElement.dataset.theme === 'dark';
      const scale = Math.min(3, Math.max(2, devicePixelRatio || 1));
      const size = [box.width, box.height, scale, dark].join();
      if (size !== known) {
        known = size;
        seen = '';
        const radius = clamp(box.height / 2 - 9, 60, 132);
        const unit = radius / RADIUS;
        [w, h] = [box.width / unit, box.height / unit];
        place = [w / 2, h * 0.48];
        drawGlass(back, front, { w, h, x: place[0], y: place[1], r: RADIUS, dark, scale: scale * unit, reading: true });
        silk?.size(w, h, scale * unit);
      }
      const open = natural === null ? openness(passages, t, still) : ease(natural);
      const flow = still ? 0 : t * SPEED;
      const now = `${flow.toFixed(2)},${open.toFixed(4)}`;
      if (now === seen) return;
      seen = now;
      silk?.draw({ flow, dark, centre: place, r: RADIUS, open: (x) => open * openUnderGlass(x - place[0], RADIUS) });
    },
  };
}
