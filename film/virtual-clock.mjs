// Installed before the frozen app. One virtual clock owns rAF, timers, media,
// performance/Date, and every CSS/WAAPI effect sampled by the recorder.
(() => {
  if (window.__vc?.id === 'all-ears-launch-clock') return;
  let now = 0, raf = 0, timer = 0;
  const rafQueue = new Map(), timerQueue = new Map();
  const basePerformance = performance;
  const mediaValues = new WeakMap(), paused = new WeakMap();
  const animationStarts = new WeakMap();
  const native = {
    raf: window.requestAnimationFrame.bind(window),
    caf: window.cancelAnimationFrame.bind(window),
    timeout: window.setTimeout.bind(window),
    interval: window.setInterval.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    clearInterval: window.clearInterval.bind(window),
    performanceNow: performance.now.bind(performance),
    dateNow: Date.now,
  };
  Object.defineProperty(performance, 'now', { configurable: true, get: () => () => now });
  Date.now = () => now;
  window.requestAnimationFrame = (callback) => { const id = ++raf; rafQueue.set(id, { callback, due: now + 1000 / 60 }); return id; };
  window.cancelAnimationFrame = (id) => rafQueue.delete(id);
  window.setTimeout = (callback, ms = 0, ...args) => { const id = ++timer; timerQueue.set(id, { callback, due: now + Number(ms), args }); return id; };
  window.clearTimeout = (id) => timerQueue.delete(id);
  window.setInterval = (callback, ms = 0, ...args) => { const id = ++timer; timerQueue.set(id, { callback, due: now + Number(ms), args, every: Math.max(1, Number(ms)) }); return id; };
  window.clearInterval = (id) => timerQueue.delete(id);
  const values = (media) => mediaValues.get(media) ?? { time: 0, rate: 1 };
  for (const name of ['currentTime', 'playbackRate']) {
    const key = name === 'currentTime' ? 'time' : 'rate';
    Object.defineProperty(HTMLMediaElement.prototype, name, { configurable: true,
      get() { return values(this)[key]; },
      set(value) { const state = values(this); state[key] = Number(value); if (key === 'time') state.revision = (state.revision ?? 0) + 1; mediaValues.set(this, state); },
    });
  }
  Object.defineProperty(HTMLMediaElement.prototype, 'transportRevision', { configurable: true, get() { return values(this).revision ?? 0; } });
  Object.defineProperty(HTMLMediaElement.prototype, 'duration', { configurable: true,
    get() { return this.__filmDuration ?? 45; },
  });
  HTMLMediaElement.prototype.play = function () {
    paused.set(this, false);
    this.dispatchEvent(new Event('play'));
    this.dispatchEvent(new Event('playing'));
    return Promise.resolve();
  };
  HTMLMediaElement.prototype.pause = function () {
    const was = paused.get(this);
    paused.set(this, true);
    if (was === false) this.dispatchEvent(new Event('pause'));
  };
  HTMLMediaElement.prototype.load = function () {
    this.dispatchEvent(new Event('durationchange'));
    this.dispatchEvent(new Event('canplay'));
  };
  Object.defineProperty(HTMLMediaElement.prototype, 'paused', { configurable: true, get() { return paused.get(this) !== false; } });
  Object.defineProperty(HTMLMediaElement.prototype, 'ended', { configurable: true, get() { return false; } });
  Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get() { return 4; } });
  Object.defineProperty(HTMLMediaElement.prototype, 'networkState', { configurable: true, get() { return 1; } });
  Object.defineProperty(HTMLMediaElement.prototype, 'seeking', { configurable: true, get() { return false; } });
  Object.defineProperty(HTMLMediaElement.prototype, 'error', { configurable: true, get() { return null; } });
  function syncAnimations(rebaseAge = null) {
    for (const animation of document.getAnimations()) {
      if (rebaseAge !== null) animationStarts.set(animation, now - rebaseAge);
      if (!animationStarts.has(animation)) animationStarts.set(animation, now);
      const rate = animation.playbackRate || 1;
      let local = (now - animationStarts.get(animation)) / rate;
      try {
        const timing = animation.effect?.getComputedTiming();
        if (timing) local = Math.max(animation.effect.getTiming().delay ? -animation.effect.getTiming().delay : 0, local);
        animation.pause();
        if (timing && timing.endTime !== null && Number.isFinite(Number(timing.endTime))) local = Math.min(local, Number(timing.endTime));
        animation.currentTime = Math.max(0, local);
      } catch { animation.pause(); animation.currentTime = Math.max(0, local); }
    }
  }
  function flush() {
    syncAnimations();
    for (let guard = 0; guard < 10000; guard++) {
      let ran = false;
      for (const [id, entry] of [...timerQueue]) {
        if (entry.due <= now + 1e-7) {
          timerQueue.delete(id);
          if (entry.every) { entry.due = now + entry.every; timerQueue.set(id, entry); }
          if (typeof entry.callback === 'function') entry.callback(...entry.args); else Function(entry.callback)();
          ran = true;
        }
      }
      for (const [id, entry] of [...rafQueue]) {
        if (entry.due <= now + 1e-7) { rafQueue.delete(id); entry.callback(now); ran = true; }
      }
      syncAnimations();
      if (!ran) break;
    }
  }
  window.__vc = {
    id: 'all-ears-launch-clock',
    reseed() { let state = 0x6ae115; Math.random = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; }; },
    get now() { return now; },
    get rafCount() { return raf; },
    get timerCount() { return timer; },
    step(ms = 1000 / 60) { now += ms; flush(); return now; },
    set(ms) { now = Math.max(0, Number(ms)); flush(); return now; },
    rebaseAnimations(ageMs) { syncAnimations(Math.max(0, ageMs)); },
    setMediaTime(t, rate = 1) {
      const audio = document.querySelector('#audio');
      if (!audio) return;
      if (![t, rate].every(Number.isFinite) || t < 0 || rate <= 0) throw new Error('Invalid source-time request');
      audio.preservesPitch = true;
      audio.playbackRate = rate;
      audio.currentTime = t;
      // timeupdate alone repaints only if the page is hidden. A source-time
      // seek must repaint the actual player without waiting for a later frame.
      audio.dispatchEvent(new Event('seeking'));
      audio.dispatchEvent(new Event('timeupdate'));
      audio.dispatchEvent(new Event('seeked'));
    },
    mediaState() {
      const audio = document.querySelector('#audio');
      if (!audio) return null;
      return {
        currentTime: audio.currentTime, playbackRate: audio.playbackRate,
        duration: audio.duration, paused: audio.paused, ended: audio.ended,
        seeking: audio.seeking, readyState: audio.readyState, preservesPitch: audio.preservesPitch,
        transportRevision: audio.transportRevision, source: audio.getAttribute('src'),
        clock: document.querySelector('#clock')?.textContent, pace: document.querySelector('#pace')?.textContent,
        // This is the virtualized property the app reads, not audible proof.
        timingModel: 'virtualized HTMLMediaElement source clock',
      };
    },
    setMediaDuration(seconds) { const audio = document.querySelector('#audio'); if (audio) audio.__filmDuration = seconds; },
    native,
  };
  window.__vc.reseed();
})();
