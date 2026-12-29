// A slider made of silk with a glass bead on it. Passages that matter lie open along the thread.
import { clamp } from './maths.mjs';
import { drawGlass } from './glass.mjs';
import { makeSilk } from './silk.mjs';

const BEAD = 15;
const soft = (x) => { const u = clamp(x); return u * u * (3 - 2 * u); };

/**
 * root: an empty element. options: {label, min, max, step, page, say(value) -> words, change(value)}
 * Works like every slider: drag, tap, arrows, Page Up and Down, Home and End.
 */
export function makeThreadBar(root, options) {
  const o = { min: 0, max: 1, step: 1, page: 10, open: [], ...options };
  root.classList.add('thread');
  Object.assign(root, { role: 'slider', tabIndex: 0, ariaLabel: o.label });
  const layer = (name) => {
    const c = document.createElement('canvas');
    c.ariaHidden = 'true';
    c.className = name;
    root.append(c);
    return c;
  };
  const threads = layer('thread-silk');

  const [back, front] = ['thread-bead-back', 'thread-bead-front'].map(layer);
  root.prepend(back);

  const silk = makeSilk(threads, { amp: 0.44, base: 0, fan: 25, width: 0.72, faint: 0.5, margin: 0, wave: 0.35, lens: 0.85 });
  let value = o.min;
  let known = '';
  let seen = '';
  let from = null; // openness before a change, so that the thread opens softly
  let to = new Float32Array(512);
  let since = 0;
  let dragging = false;
  let frame = 0;

  const share = () => clamp((value - o.min) / (o.max - o.min || 1));
  const profile = (w) => {
    const table = new Float32Array(512);
    const edge = 9;
    for (const [a, b] of o.open) {
      const [x0, x1] = [a, b].map((v) => BEAD + clamp((v - o.min) / (o.max - o.min || 1)) * (w - 2 * BEAD));
      for (let i = 0; i < 512; i++) {
        const x = ((i + 0.5) / 512) * w;
        table[i] = Math.max(table[i], soft((x - x0) / edge + 0.35) * soft((x1 - x) / edge + 0.35));
      }
    }
    return table;
  };

  function draw() {
    frame = 0;
    const w = root.clientWidth;
    const h = root.clientHeight;
    if (!w) return;
    const dark = document.documentElement.dataset.theme === 'dark';
    const scale = Math.min(3, Math.max(2, devicePixelRatio || 1));
    const size = [w, h, scale, dark].join();
    if (size !== known) {
      known = size;
      seen = '';
      silk?.size(w, h, scale);
      const s = 2 * BEAD + 16;
      for (const c of [back, front]) c.style.width = c.style.height = s + 'px';
      drawGlass(back, front, { w: s, h: s, x: s / 2, y: s / 2, r: BEAD, dark, scale });
      from = null;
      to = profile(w);
    }
    const x = BEAD + share() * (w - 2 * BEAD);
    const change = from ? soft((performance.now() - since) / 500) : 1;
    const now = `${x.toFixed(2)},${change}`;
    if (now !== seen) {
      seen = now;
      for (const c of [back, front]) c.style.transform = `translate(${x - BEAD - 8}px, ${h / 2 - BEAD - 8}px)`;
      const table = from ? to.map((v, i) => from[i] + (v - from[i]) * change) : to;
      silk?.draw({ flow: x + 40, dark, centre: [x, h / 2], r: BEAD, played: x, open: (at) => table[Math.min(511, Math.floor((at / w) * 512))] });
    }
    if (change < 1) ask();
    else from = null;
  }
  const ask = () => (frame ||= requestAnimationFrame(draw));

  function show() {
    root.ariaValueMin = o.min;
    root.ariaValueMax = o.max;
    root.ariaValueNow = Math.round(value * 100) / 100;
    const words = o.say(value);
    if (root.ariaValueText !== words) root.ariaValueText = words;
    ask();
  }
  function choose(next) {
    value = clamp(o.step ? Math.round((next - o.min) / o.step) * o.step + o.min : next, o.min, o.max);
    show();
    o.change(value);
  }
  const at = (e) => {
    const box = root.getBoundingClientRect();
    return o.min + clamp((e.clientX - box.left - BEAD) / (box.width - 2 * BEAD)) * (o.max - o.min);
  };
  root.addEventListener('pointerdown', (e) => {
    if (e.button) return;
    root.setPointerCapture(e.pointerId);
    dragging = true;
    root.classList.add('held');
    choose(at(e));
  });
  root.addEventListener('pointermove', (e) => dragging && choose(at(e)));
  for (const name of ['pointerup', 'pointercancel']) {
    root.addEventListener(name, () => {
      dragging = false;
      root.classList.remove('held');
    });
  }
  root.addEventListener('keydown', (e) => {
    const by = o.key ?? o.step;
    const next = { ArrowRight: value + by, ArrowUp: value + by, ArrowLeft: value - by, ArrowDown: value - by, PageUp: value + o.page, PageDown: value - o.page, Home: o.min, End: o.max }[e.key];
    if (next === undefined || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    choose(next);
  });
  new ResizeObserver(ask).observe(root);
  show();
  return {
    get held() { return dragging; },
    set(next) { if (!dragging) { value = clamp(next, o.min, o.max); show(); } },
    /** {max, open: [[from, to], ...]} */
    shape(next) {
      Object.assign(o, next);
      const w = root.clientWidth;
      if (w && known) {
        from = to;
        to = profile(w);
        since = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : performance.now();
        seen = '';
      } else {
        known = ''; // out of sight: drawn afresh when it is seen again
      }
      show();
    },
    refresh: ask,
  };
}
