// Passages voiced one by one, played through one <audio> element as if they were one recording.
// To the player it looks like an audio element: currentTime, paused, play, pause.

/** About 13 letters are spoken in a second; used until the real length is known. */
export const guessSeconds = (text) => Math.max(2, [...text].length / 13);

/** items: [{seconds}] -> [{start, end}] on one line of time. */
export function timeline(items) {
  let at = 0;
  return items.map(({ seconds }) => ({ start: at, end: (at += seconds) }));
}

/** Which item plays at this time, and how far in. */
export function locate(items, time) {
  const spans = timeline(items);
  const found = spans.findIndex((s) => time < s.end);
  const index = found < 0 ? items.length - 1 : found;
  return { index, offset: Math.max(0, Math.min(items[index].seconds, time - spans[index].start)) };
}

/**
 * element: the <audio>. items: [{order, text, ...}].
 * load(item) -> {status: 'ready', url} or {status}. change(): lengths or items changed.
 * failed(status): the next passage cannot be voiced.
 */
export function makeDeck(element, items, { load, change = () => {}, failed = () => {} }) {
  const list = items.map((item) => ({ seconds: guessSeconds(item.text), ...item })).sort((a, b) => a.order - b.order);
  const loads = new Map();
  let current = list[0];
  let offset = 0;
  let wanted = false;
  let waiting = false; // for speech from the server
  let ended = false;
  let turn = 0;
  let closed = false;
  let transportRevision = 0; // explicit seeks and edits that relocate the playhead

  const fetchSound = (item) => {
    if (!loads.has(item)) {
      loads.set(
        item,
        Promise.resolve(load(item)).then((answer) => {
          if (answer.status !== 'ready') loads.delete(item);
          return answer;
        }),
      );
    }
    return loads.get(item);
  };
  const loaded = () => current.url && element.src === current.url;

  async function start() {
    const mine = ++turn;
    const item = current;
    if (!loaded()) {
      waiting = true;
      element.pause();
      change();
      const answer = await fetchSound(item);
      if (mine !== turn || closed) return;
      waiting = false;
      if (answer.status !== 'ready') {
        wanted = false;
        change();
        return failed(answer.status);
      }
      item.url = answer.url;
      element.src = answer.url;
      if (offset) element.currentTime = offset;
      change();
    }
    if (!wanted) return;
    // Fetch the next one while this one is heard.
    const next = list[list.indexOf(item) + 1];
    if (next) fetchSound(next).then((a) => a.status === 'ready' && (next.url = a.url));
    await element.play();
  }

  const onLength = () => {
    if (!loaded() || !Number.isFinite(element.duration) || !element.duration) return;
    if (Math.abs(current.seconds - element.duration) < 0.05) return;
    current.seconds = element.duration;
    change();
  };
  const onEnd = () => {
    if (!loaded()) return;
    const next = list[list.indexOf(current) + 1];
    if (!next || !wanted) {
      ended = !next;
      wanted = false;
      return change();
    }
    [current, offset] = [next, 0];
    return start().catch(() => {
      wanted = false;
      change();
    });
  };
  // Stopped from outside, for example by the headphones.
  const onPause = () => {
    if (wanted && !waiting && loaded() && element.paused && !element.ended) {
      wanted = false;
      change();
    }
  };
  element.addEventListener('durationchange', onLength);
  element.addEventListener('ended', onEnd);
  element.addEventListener('pause', onPause);
  element.pause();
  element.removeAttribute?.('src');

  const deck = {
    error: null,
    seeking: false,
    preservesPitch: true,
    get items() { return list; },
    get current() { return current; },
    get transportRevision() { return transportRevision; },
    get waiting() { return waiting; },
    get ended() { return ended; },
    get paused() { return !wanted; },
    get readyState() { return waiting ? 0 : element.readyState; },
    get playbackRate() { return element.playbackRate; },
    set playbackRate(rate) { element.playbackRate = rate; },
    get duration() { return timeline(list).at(-1).end; },
    get currentTime() {
      const start = timeline(list)[list.indexOf(current)].start;
      return start + Math.min(current.seconds, loaded() ? element.currentTime : offset);
    },
    set currentTime(time) {
      transportRevision++;
      const to = locate(list, time);
      ended = false;
      offset = to.offset;
      if (list[to.index] === current && loaded()) element.currentTime = offset;
      else {
        current = list[to.index];
        turn++;
        waiting = false;
        element.pause();
        if (wanted) start().catch(() => (wanted = false));
      }
    },
    load() {},
    play() {
      if (ended) {
        ended = false;
        deck.currentTime = 0;
      }
      wanted = true;
      return start().catch((error) => {
        if (error.name !== 'AbortError') wanted = false;
        change();
        throw error;
      });
    },
    pause() {
      wanted = false;
      element.pause();
      change();
    },
    /** A passage the person tapped: put it in its place and hear it now. */
    add(item) {
      let found = list.find((x) => x.order === item.order);
      if (!found) {
        found = { seconds: guessSeconds(item.text), ...item };
        list.push(found);
        list.sort((a, b) => a.order - b.order);
      }
      transportRevision++;
      [current, offset, ended] = [found, 0, false];
      turn++;
      waiting = false;
      element.pause();
      change();
      return deck.play();
    },
    /** Removes a passage the person overruled, keeping at least one in the player. */
    drop(id) {
      if (list.length <= 1) return false;
      const at = list.findIndex((x) => x.id === id);
      if (at < 0) return false;
      const wasCurrent = list[at] === current;
      if (at <= list.indexOf(current)) transportRevision++;
      const [removed] = list.splice(at, 1);
      if (wasCurrent) {
        current = list[Math.min(at, list.length - 1)];
        offset = 0;
        ended = false;
        turn++;
        waiting = false;
        element.pause();
      }
      change();
      if (wasCurrent && wanted) start().catch(() => (wanted = false));
      return Boolean(removed);
    },
    close() {
      closed = true;
      wanted = false;
      turn++;
      element.removeEventListener('durationchange', onLength);
      element.removeEventListener('ended', onEnd);
      element.removeEventListener('pause', onPause);
      element.pause();
      element.removeAttribute?.('src');
      for (const pending of loads.values()) pending.then((a) => a.status === 'ready' && URL.revokeObjectURL(a.url));
      loads.clear();
    },
  };
  return deck;
}
