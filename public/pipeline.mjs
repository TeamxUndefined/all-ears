// From what a person brought to passages, a judged plan and speech, through our own server.
// No page here: fetch and waiting are handed in, so that tests can stand in for both.
import { costOf } from './intake.mjs';
import { chunkSamples, fromPages, fromWords, groupsOf, mergeJudged, wavBytes } from './passages.mjs';

const RATE = 16000;
// A look at a page job that fails like this is simply looked at again.
const PASSING = ['busy', 'unavailable', 'timeout', 'offline'];
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** Stops a run at the first answer that is not usable; the answer says why. */
class Stop extends Error {
  constructor(status) {
    super(status);
    this.status = status;
  }
}
const stoppable = (run) =>
  run().catch((error) => {
    if (error instanceof Stop) return { status: error.status };
    throw error;
  });

/** At most two at a time, in order. */
async function inPairs(items, work) {
  const out = [];
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await work(items[i], i);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  };
  await Promise.all([worker(), worker()]);
  return out;
}

/** Paise still to pay for this audio: pieces already written down are not paid again. */
export const audioToPay = (samples, kept) =>
  chunkSamples(samples, RATE)
    .filter((c) => !kept.has(c.from))
    .reduce((sum, c) => sum + costOf.audio((c.to - c.from) / RATE), 0);

export function makePipeline({ fetchImpl = (...a) => fetch(...a), sleep = wait, signal } = {}) {
  const aborted = () => {
    if (signal?.aborted) throw new Stop('cancelled');
  };

  /** One call to our server. "busy" is tried twice more. */
  async function ask(path, body, type = 'application/json') {
    for (let attempt = 0; ; attempt++) {
      aborted();
      let answer;
      try {
        const timeout = AbortSignal.timeout(40_000);
        const response = await fetchImpl(path, {
          method: 'POST',
          headers: { 'Content-Type': type },
          body: type === 'application/json' ? JSON.stringify(body) : body,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        answer = await response.json();
      } catch (error) {
        aborted();
        answer = { status: error?.name === 'TimeoutError' ? 'timeout' : error instanceof TypeError ? 'offline' : 'unavailable' };
      }
      if (answer?.status !== 'busy' || attempt >= 2) return answer;
      await sleep(2000 * (attempt + 1));
    }
  }
  const need = async (answer, ...good) => {
    const got = await answer;
    if (!good.includes(got?.status)) throw new Stop(got?.status ?? 'unavailable');
    return got;
  };

  return {
    ask,

    /**
     * files: [{blob, type}]: one PDF, or photos of pages in order. progress(done, total)
     * kept: what earlier tries already paid for, by place in files.
     */
    readPages(files, { language, progress = () => {}, kept = [] } = {}) {
      return stoppable(async () => {
        const all = [];
        let partial = false;
        const query = language ? `?language=${language}` : '';
        for (const [i, { blob, type }] of files.entries()) {
          progress(i, files.length);
          kept[i] ??= { job: (await need(ask('./api/pages' + query, blob, type), 'reading')).job };
          const page = kept[i];
          for (let tries = 0, missed = 0; !page.result; tries++) {
            if (tries >= 80) throw new Stop('timeout');
            await sleep(3000);
            const state = await ask('./api/pages/result', { job: page.job });
            if (PASSING.includes(state?.status) && ++missed <= 5) continue;
            // A job that is finished for good is forgotten, so that a new try starts over.
            if (['unreadable', 'forbidden', 'too-many-pages'].includes(state?.status)) delete kept[i];
            await need(state, 'reading', 'ready');
            missed = 0;
            if (state.status === 'ready') page.result = state;
            else if (files.length === 1 && state.total) progress(state.done, state.total);
          }
          partial ||= Boolean(page.result.partial);
          all.push(...page.result.pages.map((p, n) => ({ ...p, page: files.length > 1 ? i + 1 : (p.page ?? n + 1) })));
        }
        const passages = fromPages(all);
        return passages.length ? { status: 'ready', passages, partial } : { status: 'unreadable' };
      });
    },

    /**
     * samples: mono at 16 kHz. Sent in pieces under 30 seconds. progress(done, total)
     * kept: pieces an earlier try already paid for.
     */
    readAudio(samples, { progress = () => {}, kept = new Map() } = {}) {
      return stoppable(async () => {
        const chunks = chunkSamples(samples, RATE);
        let done = 0;
        progress(0, chunks.length);
        const answers = await inPairs(chunks, async ({ from, to, offset }) => {
          let piece = kept.get(from);
          if (!piece) {
            const wav = wavBytes(samples.subarray(from, to), RATE);
            const answer = await need(ask('./api/transcribe?language=unknown', wav, 'audio/wav'), 'ready', 'nothing-heard');
            piece = {
              language: answer.status === 'ready' ? answer.language : null,
              words: (answer.words ?? []).map((w) => ({ text: String(w.text), start: w.start + offset, end: w.end + offset })),
            };
            kept.set(from, piece);
          }
          progress(++done, chunks.length);
          return piece;
        });
        const words = answers.flatMap((a) => a.words).filter((w) => w.text.trim() && Number.isFinite(w.start) && Number.isFinite(w.end));
        const language = answers.find((a) => a.language)?.language ?? null;
        return words.length ? { status: 'ready', passages: fromWords(words), language } : { status: 'nothing-heard' };
      });
    },

    judge(passages, wish, { progress = () => {} } = {}) {
      return stoppable(async () => {
        const groups = groupsOf(passages);
        let done = 0;
        progress(0, groups.length);
        const answers = await inPairs(groups, async (group) => {
          const answer = await need(ask('./api/judge', { wish, parts: group.map(({ id, text }) => ({ id, text })) }), 'ready');
          progress(++done, groups.length);
          return answer;
        });
        return mergeJudged(answers, passages, wish);
      });
    },

    /** The words in the chosen language. `to` empty means as they are; same language is not sent. */
    translate(text, from, to) {
      return stoppable(async () => {
        if (!to || to === from) return { status: 'ready', text };
        const answer = await need(ask('./api/translate', { text: text.slice(0, 1000), from, to }), 'ready', 'same');
        return { status: 'ready', text: answer.text };
      });
    },

    /** One passage as sound: translated first only when the language differs. */
    voice(text, from, to) {
      return stoppable(async () => {
        const words = await need(this.translate(text, from, to), 'ready');
        const answer = await need(ask('./api/speak', { text: words.text.slice(0, 2500), language: to || from }), 'ready');
        return { status: 'ready', text: words.text, audio: answer.audio, type: answer.type };
      });
    },
  };
}
