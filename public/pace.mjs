// How fast each moment of the recording plays. All times are seconds in the recording.
import { clamp } from './maths.mjs';

export const PACE = { usual: 1.4, slowest: 1.2, fastest: 2 };
const EASE_UP = 0.8;
const EASE_DOWN = 0.9; // the voice lands before the first word that matters
const MERGE_GAP = 0.85; // consecutive "rest" passages separated by a normal breath stay fast
const BREATH_TAIL = 0.35; // finish slowing inside the pause gap before the next kept passage
const LAST_HEARD = 2; // skipping still lets the end of a passage be heard
const SHORTEST_SKIP = 0.5;

// Speed and its first and second change are zero at both ends, so nothing jerks.
const ease = (x) => x * x * x * (10 + x * (-15 + 6 * x));

/** passages: [{id, start, end, decision}] in order. */
export const passageAt = (passages, time) => passages.find((p) => p.start <= time && time < p.end) ?? null;

/**
 * Merges consecutive "rest" passages separated only by a normal breath gap into
 * continuous fast runs, so the listener never hears a 1.4× → 1.0× → 1.4× dip
 * between two passages they do not need.
 */
export function fastRuns(passages) {
  const runs = [];
  for (let i = 0; i < passages.length; i++) {
    const p = passages[i];
    if (p.decision !== 'rest') continue;
    const prev = runs.at(-1);
    const prevIdx = prev ? prev.endIndex : -1;
    const gap = prev ? p.start - prev.rawEnd : Infinity;
    if (prev && i === prevIdx + 1 && gap >= 0 && gap <= MERGE_GAP) {
      prev.rawEnd = p.end;
      prev.endIndex = i;
    } else {
      runs.push({ rawStart: p.start, rawEnd: p.end, startIndex: i, endIndex: i });
    }
  }
  return runs.map((run) => {
    const prev = passages[run.startIndex - 1];
    const next = passages[run.endIndex + 1];
    const hasPrevGap = prev ? run.rawStart - prev.end : 0;
    const hasNextGap = next ? next.start - run.rawEnd : 0;
    // Ease down into the quiet breath before the next passage, never cutting its first syllable.
    const start = run.rawStart;
    const end = hasNextGap > 0 ? Math.min(next.start, run.rawEnd + Math.min(BREATH_TAIL, hasNextGap * 0.8)) : run.rawEnd;
    return { start, end, rawStart: run.rawStart, rawEnd: run.rawEnd, hasPrevGap, hasNextGap };
  });
}

/**
 * Natural speed everywhere, except inside contiguous runs of "rest" passages.
 * Eases smoothly up from 1.0× and back to 1.0× before the next kept passage begins.
 */
export function rateAt(passages, time, faster = PACE.usual) {
  const runs = fastRuns(passages);
  const target = clamp(faster, PACE.slowest, PACE.fastest);
  for (const run of runs) {
    if (time < run.start || time >= run.end) continue;
    if (run.end - run.start < EASE_UP + EASE_DOWN) return 1;
    const up = ease(clamp((time - run.start) / EASE_UP));
    const down = ease(clamp((run.end - time) / EASE_DOWN));
    return 1 + (target - 1) * up * down;
  }
  return 1;
}

/** 0 at full speed, 1 at natural speed: how far the threads lie open under the glass. */
export function naturalness(passages, time, faster = PACE.usual) {
  const target = clamp(faster, PACE.slowest, PACE.fastest);
  return 1 - (rateAt(passages, time, target) - 1) / (target - 1);
}

/** Where to jump when the listener chose "Skip". The last two seconds are always heard. */
export function skipAt(passages, time) {
  const p = passageAt(passages, time);
  if (p?.decision !== 'rest') return null;
  const to = p.end - LAST_HEARD;
  return to - time < SHORTEST_SKIP ? null : { id: p.id, from: time, to };
}

/** Faster speech must not sound higher. If the browser cannot do that, everything plays at 1. */
export function keepPitch(media) {
  for (const name of ['preservesPitch', 'webkitPreservesPitch', 'mozPreservesPitch']) {
    if (name in media) {
      media[name] = true;
      if (media[name] === true) return true;
    }
  }
  return false;
}
