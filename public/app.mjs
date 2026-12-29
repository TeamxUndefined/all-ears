import { makeStage } from './stage.mjs';
import { recordingSource } from './recording.mjs';
import { makeLeafTurn, makePresentationClock } from './leaf-turn.mjs';
import { makeThreadBar } from './thread-bar.mjs';
import { pill } from './pill.mjs';
import { clamp } from './maths.mjs';
import { PACE, keepPitch, naturalness, passageAt, rateAt, skipAt } from './pace.mjs';
let SCENES = {};
let storyOrder = [];
import { askForPlan, naturalPlan, withMarks } from './plan.mjs';
import { makeMine } from './mine.mjs';
import { connectBackNavigation } from './navigation.mjs';

const SOURCES = { prepared: 'Sarvam chose the passages for this wish earlier.', live: 'Sarvam chose the passages for your wish just now.' };

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const audio = $('#audio');
const begin = $('#begin');
const wishText = $('#wish-text');
const wishStatus = $('#wish-status');
const page = document.documentElement;
const lessMotion = matchMedia('(prefers-reduced-motion: reduce)');
const stage = makeStage($('#track'));
const leafTurn = makeLeafTurn($('.book'), $('#passage'));
const presentation = makePresentationClock();
const clockText = (t) => Math.floor(Math.max(0, t) / 60) + ':' + String(Math.floor(Math.max(0, t) % 60)).padStart(2, '0');
const say = (selector, text) => {
  const e = typeof selector === 'string' ? $(selector) : selector;
  if (e.textContent !== text) e.textContent = text;
};

// The plans for the two wishes on each card; asked for again if they did not arrive.
/** The generated index holds all story metadata and both plans per story. */
let cataloguePromise = null;
function loadCatalogue() {
  cataloguePromise ??= fetch('./stories/index.json')
    .then(async (response) => {
      if (!response.ok) throw new Error('Story catalogue did not load');
      const index = await response.json();
      SCENES = index.stories;
      storyOrder = index.order;
      populateShelf();
      return index;
    });
  return cataloguePromise;
}
let scene = '';
let recording = null; // {seconds, parts}
let base = []; // the plan as Sarvam judged it
let marks = {}; // what the listener said about passages
let passages = []; // parts and plan together, with the marks applied
let opened = []; // where the threads lie open: [{start, end}]
let source = '';
let faster = PACE.usual;
let mode = 'faster';
let shown = '';
let replay = null;
let samePitch = false;
let loading = false;
let lastFrame = 0;
let lastMarkAt = 0;
let media = audio; // what the player plays: the <audio> itself, or passages voiced one by one
let own = null; // the listener's own material, when that is playing
let noun = 'chapter';
let ticket = 0; // every new choice makes older answers void
let opening = 0; // the same for loading a recording

// ---------- appearance ----------

function theme(name) {
  page.dataset.theme = name;
  $('#theme').setAttribute('aria-checked', String(name === 'dark'));
  seek.refresh();
  speed.refresh();
  paint();
}
const deviceTheme = matchMedia('(prefers-color-scheme: dark)');
deviceTheme.addEventListener('change', (e) => theme(e.matches ? 'dark' : 'light'));
$('#theme').onclick = () => theme(page.dataset.theme === 'dark' ? 'light' : 'dark');

function show(view) {
  document.body.dataset.view = view;
  if (view !== 'player') leafTurn.clear();
  if (view === 'bring') {
    // The book keeps the small place it has beside the wishes.
    document.body.dataset.view = 'ask';
    cover(bringScreen.title());
  }
  $('#ask').hidden = view !== 'ask';
  $('#bring').hidden = view !== 'bring';
  $('#player').hidden = view !== 'player';
  seek.refresh();
  paint();
}

function problem(text) {
  $('#error').hidden = !text;
  say('#error', text);
}

// ---------- the plan ----------

function applyPlan() {
  const rows = withMarks(base, recording.parts, marks);
  passages = recording.parts.map((p, i) => ({ ...p, ...rows[i] }));
  const now = media.currentTime;
  // A passage that a mark has just opened opens from now on, not from its beginning.
  opened = passages
    .filter((p) => p.decision === 'keep')
    .map((p) => {
      const fresh = !media.paused && !opened.some((o) => o.start < now && now < o.end) && p.start < now && now < p.end;
      return { start: fresh ? now + 0.25 : p.start, end: p.end };
    });
  seek.shape({ max: recording.seconds, open: passages.filter((p) => p.decision !== 'rest').map((p) => [p.start, p.end]) });
  paint();
}

function mark(kind) {
  const p = passageAt(passages, media.currentTime) ?? passages.findLast((x) => x.start <= media.currentTime);
  if (!p) return;
  if (own?.deck) {
    if (kind === 'not-for-me') {
      const dropped = own.deck.drop(p.id);
      say('#change', dropped ? 'Moved back to the text list.' : 'At least one passage stays here.');
    } else {
      say('#change', 'Kept in your listening queue.');
    }
    return;
  }
  const before = passages;
  if (marks[p.id] === kind) delete marks[p.id];
  else marks[p.id] = kind;
  lastMarkAt = performance.now();
  applyPlan();
  showMarks(p.id);
  const later = passages.filter((x, i) => x.start > media.currentTime && x.decision !== before[i].decision).length;
  const said = marks[p.id] === 'mattered' ? 'Slowed down for you.' : marks[p.id] ? 'Moving along.' : 'Mark removed.';
  say('#change', later ? `${said} ${later} later ${later === 1 ? 'passage changes' : 'passages change'} too.` : said);
}

function showMarks(id) {
  $('#yes').setAttribute('aria-pressed', String(marks[id] === 'mattered'));
  $('#no').setAttribute('aria-pressed', String(marks[id] === 'not-for-me'));
}
$('#yes').onclick = () => mark('mattered');
$('#no').onclick = () => mark('not-for-me');

// ---------- playing ----------

function paint() {
  if (!passages.length || document.body.dataset.view !== 'player') return;
  const t = media.currentTime;
  if (replay && t >= replay.to - 0.03) {
    moveTo(replay.back);
    replay = null;
    return;
  }
  const p = passages.findLast((x) => x.start <= t + 0.005) ?? passages[0];
  const jump = mode === 'skip' && !replay && !media.paused && !media.seeking && skipAt(passages, t);
  if (jump) {
    offerReplay(jump);
    moveTo(jump.to);
    return;
  }
  const wanted = samePitch && !replay && mode === 'faster' ? rateAt(passages, t, faster) : 1;
  // A mark can change the speed in the middle of a word; glide there in a moment.
  const now = performance.now();
  const afterMark = now - lastMarkAt < 800;
  const step = media.paused || !afterMark ? 1 : 0.003 * Math.min(100, now - lastFrame);
  lastFrame = now;
  const rate = clamp(wanted, media.playbackRate - step, media.playbackRate + step);
  if (Math.abs(media.playbackRate - rate) > 0.002 || (rate === 1 && media.playbackRate !== 1)) media.playbackRate = rate;

  seek.set(t);
  say('#clock', `${clockText(t)} / ${clockText(recording.seconds)}`);
  say('#pace', rate >= 1.05 ? `${(Math.round(rate * 10) / 10).toFixed(1)}× faster` : 'Natural speed');
  say('#why', reason(p));
  drawBookAt(smoothTime(t, rate, now));
}

function showPassageWords(p) {
  const words = own?.words ? own.words(p) : p.text;
  say('#folio', `${passages.indexOf(p) + 1} of ${passages.length}`);
  if (p.id !== shown) {
    shown = p.id;
    say('#change', '');
    showMarks(p.id);
    const el = $('#words');
    el.scrollTop = 0;
    el.style.fontSize = '';
  }
  say('#partNo', p.label ?? p.speaker ?? 'You hear');
  say('#words', words);
  if (matchMedia('(min-width: 901px)').matches) {
    const el = $('#words');
    let px = parseFloat(getComputedStyle(el).fontSize);
    while (el.scrollHeight > el.clientHeight + 1 && px > 12.5) {
      px -= 0.5;
      el.style.fontSize = `${px}px`;
    }
  }
}

// Recorder and live player share one source-time clock; no seek, playback or network side effects.
export function drawBookAt(sourceSeconds) {
  if (!passages.length || document.body.dataset.view !== 'player' || !Number.isFinite(sourceSeconds)) return;
  const p = passages.findLast(x => x.start <= sourceSeconds) ?? passages[0];
  showPassageWords(p);
  const paced = samePitch && !replay && mode === 'faster';
  stage.draw(sourceSeconds, opened, lessMotion.matches, paced ? naturalness(passages, sourceSeconds, faster) : null);
  leafTurn.draw(sourceSeconds, passages, {
    fast: samePitch && !replay && mode === 'faster',
    reduced: lessMotion.matches,
    words: p => own?.words ? own.words(p) : p.text,
  });
}

function reason(p) {
  if (own?.deck) return media.waiting ? 'Making the voice for this passage…' : p.why;
  if (loading) return 'Waiting for the sound…';
  if (replay) return 'Replaying the skipped passage.';
  if (!samePitch) return 'This browser cannot speed up speech cleanly.';
  if (mode === 'skip' && p.decision === 'rest') return 'Not about your wish. Skipping ahead.';
  return p.reason;
}

function smoothTime(t, rate, now) {
  return presentation.read(t, rate, now, !media.paused && !loading && media.readyState >= 2, media.transportRevision);
}

// Only intentional seeks can move the presentation clock backwards.
function moveTo(t) {
  presentation.reset(t);
  media.currentTime = t;
}

let frame = 0; // one animation loop, however often the sound starts
function run() {
  cancelAnimationFrame(frame);
  paint();
  if (!media.paused && !media.ended) frame = requestAnimationFrame(run);
}

async function play() {
  problem('');
  if (media === audio && !own && !audio.getAttribute('src'))
    return problem('There is no sound file for this recording here. Make it with your Sarvam key: npm run recordings');
  if (media.error) media.load();
  try {
    await media.play();
  } catch (error) {
    if (error.name !== 'AbortError')
      problem(
        error.name === 'NotAllowedError'
          ? 'Ready. Press play to start.'
          : media === audio && ['127.0.0.1', 'localhost'].includes(location.hostname)
            ? 'There is no sound file for this recording here. Make it with your Sarvam key: npm run recordings'
            : 'The recording did not load. Check your connection and press play again.',
      );
  }
}

function syncToggle() {
  const toggle = $('#toggle');
  const busy = loading || Boolean(media.waiting);
  toggle.dataset.playing = String(!media.paused && !busy);
  toggle.dataset.loading = String(!media.paused && busy);
  toggle.setAttribute('aria-label', `${media.paused ? 'Play' : 'Pause'} ${noun}`);
}

for (const name of ['play', 'pause', 'ended', 'seeking', 'seeked', 'canplay', 'canplaythrough', 'loadedmetadata', 'waiting', 'playing', 'error']) {
  audio.addEventListener(name, () => {
    if (name === 'seeking' && media === audio) presentation.reset(media.currentTime);
    if (name === 'waiting') loading = !audio.paused && audio.readyState < 3;
    if (name === 'play') loading = audio.readyState < 3;
    if (['playing', 'canplay', 'canplaythrough', 'pause', 'ended', 'error'].includes(name)) loading = false;
    if (name === 'seeked' && audio.readyState >= 2) loading = false;
    syncToggle();
    if (name === 'play' || name === 'playing') run();
    else paint();
  });
}
// With the phone locked or the tab hidden there are no animation frames, but the sound goes on.
audio.addEventListener('timeupdate', () => {
  if (loading && audio.readyState >= 3) {
    loading = false;
    syncToggle();
  }
  if (document.hidden) paint();
});
$('#toggle').onclick = () => (media.paused ? play() : media.pause());
const position = (t) => `${clockText(t)} of ${clockText(recording?.seconds ?? 0)}`;
const seek = makeThreadBar($('#seek'), {
  label: 'Position',
  step: 0,
  key: 5,
  page: 15,
  say: (t) => position(t) + (passageAt(passages, t)?.decision === 'keep' ? ', about your wish' : ''),
  change(t) {
    replay = null;
    moveTo(t);
    paint();
  },
});
const times = (x) => `${x.toFixed(1)}×`;
const speed = makeThreadBar($('#speed'), {
  label: 'How fast the other parts play',
  min: PACE.slowest,
  max: PACE.fastest,
  step: 0.1,
  page: 0.2,
  say: times,
  change(value) {
    faster = value;
    say('#speedOut', times(value));
    paint();
  },
});
speed.set(faster);
say('#speedOut', times(faster));
pill($('#mode'), {
  change(i) {
    mode = i ? 'skip' : 'faster';
    $('.speed').classList.toggle('off', i === 1);
    paint();
  },
});
$('#more').onclick = () => {
  const now = $('#more').getAttribute('aria-expanded') !== 'true';
  $('#more').setAttribute('aria-expanded', String(now));
  $('#choices').inert = !now;
  if (now) setTimeout(speed.refresh, 60);
};

function offerReplay({ id, from, to }) {
  if ($(`#skips [data-id="${id}"]`)) return;
  const b = document.createElement('button');
  b.textContent = `Replay ${Math.round(to - from)} s of passage ${passages.findIndex((p) => p.id === id) + 1}`;
  b.dataset.id = id;
  b.type = 'button';
  b.className = 'paper press';
  b.onclick = () => {
    replay = { to, back: replay?.back ?? media.currentTime };
    moveTo(from);
    play();
  };
  $('#skips').hidden = false;
  $('#skips > div').append(b);
}

// ---------- choosing a wish ----------

const chosen = () => $('[name=wish]:checked').value;

function listen(plan, from, badge) {
  base = plan;
  source = from;
  say('#source', SOURCES[from] ?? '');
  marks = {};
  lastMarkAt = performance.now();
  opened = [];
  replay = null;
  shown = '';
  $('#skips').hidden = true;
  $('#skips > div').replaceChildren();
  say('#wishbadge', badge);
  moveTo(0);
  media.playbackRate = 1;
  applyPlan();
  show('player');
  navigation.enteredPlayer();
  $('#toggle').focus({ preventScroll: true });
  scrollTo({ top: 0 });
  return play();
}

function resetOwnWish() {
  ticket++;
  wishMic?.stop(true);
  $('#own-wish').removeAttribute('aria-busy');
  $('#plain-own').hidden = true;
  wishText.disabled = false;
  begin.disabled = !recording;
  say(wishStatus, '');
}

function buttonText() {
  say('#begin span', chosen() === 'custom' ? 'Prepare and listen' : `Listen to the ${SCENES[scene].noun}`);
}

$$('[name=wish]').forEach((radio) => {
  radio.onchange = async () => {
    resetOwnWish();
    $('#own-wish').hidden = radio.value !== 'custom';
    buttonText();
    if (radio.value !== 'custom') return;
    wishText.focus();
    const mine = ticket;
    const { live } = await status();
    if (mine === ticket && !live) say(wishStatus, 'Live wishes are off here. The two prepared wishes still work.');
  };
});
wishText.oninput = resetOwnWish;
wishText.onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing) begin.click();
};

async function status() {
  try {
    return await (await fetch('./api/status', { cache: 'no-store', signal: AbortSignal.timeout(4000) })).json();
  } catch {
    return { live: false };
  }
}

begin.onclick = async () => {
  // The source was chosen while opening the story, so this tap can authorise playback directly.
  audio.load();
  if (chosen() !== 'custom') {
    const [name, wish] = SCENES[scene].wishes[Number(chosen())];
    const mine = ticket;
      const plan = (await loadCatalogue()).stories[scene].plans.find((p) => p.wish === wish)?.parts;
    if (mine !== ticket) return undefined;
    if (!plan) return problem('The plan for this wish did not load. Check your connection and try again.');
    return listen(plan, 'prepared', `Listening for ${name.replace(/^The /, 'the ').replace(/^(What|How) /, (w) => w.toLowerCase())}`);
  }
  resetOwnWish();
  const wish = wishText.value.trim();
  if (!wish) {
    say(wishStatus, 'Type or say what you want to hear about.');
    return wishText.focus();
  }
  const mine = ticket;
  $('#own-wish').setAttribute('aria-busy', 'true');
  begin.disabled = wishText.disabled = true;
  say(wishStatus, 'Sarvam is reading the transcript for your wish…');
  const answer = await askForPlan(scene, wish);
  if (mine !== ticket) return undefined;
  resetOwnWish();
  if (answer.status === 'ready') return listen(answer.parts, 'live', `Listening for “${wish}”`);
  say(wishStatus, answer.message);
  $('#plain-own').hidden = false;
  return undefined;
};
$('#plain-own').onclick = () => listen(naturalPlan(recording.parts), '', 'Listening at natural speed');
$('#back').onclick = () => navigation.back();

// ---------- saying a wish ----------

/** A button that writes a spoken wish into its box. */
function makeMic(recordButton, wishText, wishStatus, reset = () => {}) {
let recorder = null;
let asking = false; // while the browser asks for the microphone
let ticket = 0;

function stopRecording(discard) {
  if (discard) ticket++;
  if (!recorder) return;
  recorder.discard ||= discard;
  if (recorder.state !== 'inactive') recorder.stop();
}

function micShows(on) {
  recordButton.setAttribute('aria-pressed', String(on));
  recordButton.setAttribute('aria-label', on ? 'Done speaking' : 'Say your wish');
}

/** The button breathes with the voice, so that people see they are heard. */
function showLevel(stream, current) {
  const Context = window.AudioContext ?? window.webkitAudioContext;
  if (!Context) return;
  const context = new Context();
  const meter = context.createAnalyser();
  meter.fftSize = 512;
  context.createMediaStreamSource(stream).connect(meter);
  const wave = new Float32Array(meter.fftSize);
  let level = 0;
  const tick = () => {
    if (current.state === 'inactive') return context.close();
    meter.getFloatTimeDomainData(wave);
    const loud = Math.min(1, Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length) * 7);
    level += (loud - level) * (loud > level ? 0.4 : 0.12);
    recordButton.style.setProperty('--level', level.toFixed(3));
    return requestAnimationFrame(tick);
  };
  tick();
}

recordButton.onclick = async () => {
  if (recorder) return stopRecording(false);
  if (asking) return undefined;
  reset();
  asking = true;
  const mine = ticket;
  if (!(await status()).live || !navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    asking = false;
    return say(wishStatus, 'Speaking is not possible here. Please type your wish.');
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return say(wishStatus, 'The microphone is not available. Please type your wish.');
  } finally {
    asking = false;
  }
  const release = () => stream.getTracks().forEach((t) => t.stop());
  if (mine !== ticket) return release();
  const mimeType = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find((t) => MediaRecorder.isTypeSupported(t));
  const chunks = [];
  recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 64000 });
  const current = recorder;
  const limit = setTimeout(() => stopRecording(false), 14000);
  current.ondataavailable = (e) => chunks.push(e.data);
  current.onstop = async () => {
    clearTimeout(limit);
    release();
    recorder = null;
    micShows(false);
    if (current.discard || mine !== ticket) return;
    recordButton.disabled = true;
    say(wishStatus, 'Sarvam is writing down your words…');
    const answer = await hear(new Blob(chunks, { type: current.mimeType || mimeType }));
    recordButton.disabled = false;
    if (mine !== ticket) return;
    if (answer.status === 'ready') {
      wishText.value = answer.wish;
      say(wishStatus, 'Is this right? Change it if not, then prepare.');
      wishText.focus();
    } else
      say(
        wishStatus,
        answer.status === 'budget'
          ? 'Spoken wishes are used up here. Please type your wish.'
          : 'I could not make out the words. Try again, or type your wish.',
      );
  };
  current.start();
  micShows(true);
  showLevel(stream, current);
  return say(wishStatus, 'Listening to you. Press again when you are done.');
};

return { stop: stopRecording };
}
const wishMic = makeMic($('#say-wish'), wishText, wishStatus, () => resetOwnWish());

async function hear(blob) {
  try {
    const response = await fetch('./api/voice', {
      method: 'POST',
      headers: { 'Content-Type': blob.type },
      body: blob,
      signal: AbortSignal.timeout(12000),
    });
    return await response.json();
  } catch {
    return { status: 'offline' };
  }
}

// ---------- the listener's own material ----------

/** The book for your own material wears a plain cloth cover. */
function cover(title) {
  document.body.dataset.scene = 'own';
  $('#cover-art').src = './cover-own.svg';
  for (const [selector, text] of [['#tagChapter', 'Your own'], ['#booktitle', title], ['#titleEn', ''], ['#author', 'No file or text saved by All Ears'], ['#tagChapterIn', 'Your own'], ['#titleIn', title], ['#authorIn', '']]) say(selector, text);
  say('#duration', '');
  $('.about .meta').hidden = true;
  say('footer', 'Voices made by All Ears are synthetic, from Sarvam Bulbul. Your own recording keeps its own voice.');
  $$('.others button').forEach((b) => (b.disabled = false));
}

/** Puts the player back to the plain <audio> element. */
function leaveOwn() {
  if (!own) return;
  media.pause();
  own.deck?.close();
  own = null;
  media = audio;
  passages = [];
  recording = null;
  $('.feed').hidden = $('#controls').hidden = $('#rest').hidden = false;
  $('#rest').hidden = true;
  problem('');
}

function deckRows() {
  const parts = own.parts();
  recording = { seconds: media.duration, parts };
  base = parts.map(({ id }) => ({ id, decision: 'keep', basis: 'keep' }));
}

/** next: {noun, heading, deck, parts()} or {noun, heading, url, seconds, parts, words}. */
function startOwn(next, rows, badge, from) {
  leaveOwn();
  resetOwnWish();
  opening++;
  audio.pause();
  own = next;
  noun = next.noun;
  cover(bringScreen.title());
  say('.scene', next.heading);
  $('#panel').setAttribute('aria-label', `Listening to your ${noun}`);
  $('#seek').setAttribute('aria-label', `Position in your ${noun}`);
  $('#controls').hidden = Boolean(next.deck);
  $('.feed').hidden = false;
  if (next.deck) {
    media = next.deck;
    deckRows();
    rows = base;
  } else {
    audio.src = next.url;
    samePitch = keepPitch(audio);
    recording = { seconds: next.seconds, parts: next.parts };
  }
  return listen(rows, from, badge);
}

const bringScreen = makeMine({
  audio,
  show,
  problem,
  start: startOwn,
  leave: leaveOwn,
  repaint: () => paint(),
  refresh() {
    if (!own?.deck) return;
    deckRows();
    applyPlan();
    syncToggle();
    if (!media.paused) run();
  },
  sample: () => open(scene).then(() => $('[name=wish]:checked').focus({ preventScroll: true })),
  mic: (button, input, status) => makeMic(button, input, status),
});

const navigation = connectBackNavigation({
  history,
  listen: (event, callback) => window.addEventListener(event, callback),
  onBack() {
    media.pause();
    if (own) {
      bringScreen.open();
      return $('#own-text').focus();
    }
    show('ask');
    return $('[name=wish]:checked').focus();
  },
  onForward() {
    show('player');
    return $('#toggle').focus({ preventScroll: true });
  },
});

// ---------- the story packs ----------

async function open(key) {
  resetOwnWish();
  leaveOwn();
  const mine = ++opening;
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  noun = SCENES[key].noun;
  $('.about .meta').hidden = false;
  scene = key;
  recording = null;
  passages = [];
  const info = SCENES[key];
  document.body.dataset.scene = key;
  $('#cover-art').src = SCENES[key].cover;
  document.title = `${info.title} · All Ears`;
  const other = info.titleEn && info.titleEn !== info.title ? info.titleEn : ''; // an English title is not said twice
  say('#tagChapter', info.chapter);
  say('#booktitle', info.title);
  say('#titleEn', other);
  say('#author', info.author);
  say('#langMeta', info.meta ?? '');
  say('.scene', info.heading);
  say('#duration', '…');
  $('#panel').setAttribute('aria-label', `Listening to the ${info.noun}`);
  $('#seek').setAttribute('aria-label', `Position in the ${info.noun}`);
  say('#tagChapterIn', info.chapter);
  say('#titleIn', info.title);
  say('#authorIn', other || info.author);
  say('footer', 'The voices are synthetic, made with Sarvam Bulbul. Tales India grew up with, retold in our own words.');
  $$('.others button').forEach((b) => (b.disabled = b.dataset.scene === key));
  $$('#ask fieldset label')
    .slice(0, 2)
    .forEach((label, i) => {
      say(label.querySelector('strong'), info.wishes[i][0]);
      const [shown, asked, english] = info.wishes[i];
      say(label.querySelector('small'), english && english !== shown ? english : asked);
    });
  $('[name=wish][value="0"]').checked = true;
  $('#own-wish').hidden = true;
  wishText.value = '';
  buttonText();
  begin.disabled = true;
  problem('');
  show('ask');
  const source = recordingSource(key);
  try {
    const [response, url] = await Promise.all([fetch(`./stories/${key}/text.json`), source]);
    if (!response.ok) throw new Error('missing');
    const loaded = await response.json();
    if (mine !== opening) return;
    recording = loaded;
    if (url) audio.src = url;
    samePitch = keepPitch(audio);
    $('#seek').max = recording.seconds;
    say('#duration', clockText(recording.seconds));
    begin.disabled = false;
  } catch {
    if (mine === opening) problem('This recording did not load. Check your connection and reload the page.');
  }
}

function populateShelf() {
  const holder = $('.others');
  if (holder.children.length === storyOrder.length) return;
  holder.replaceChildren();
  for (const key of storyOrder) {
    const info = SCENES[key];
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.scene = key;
    const mini = document.createElement('i');
    mini.className = 'mini';
    mini.ariaHidden = 'true';
    const image = $('#cover-art').cloneNode();
    image.id = '';
    image.src = info.cover;
    mini.append(image);
    const label = document.createElement('span');
    label.textContent = info.title;
    if (info.titleEn && info.titleEn !== info.title) {
      const en = document.createElement('em');
      en.textContent = info.titleEn;
      label.append(en);
    }
    button.append(mini, label);
    button.onclick = async () => {
      await open(key);
      scrollTo({ top: 0 });
      $('[name=wish]:checked').focus({ preventScroll: true });
    };
    holder.append(button);
  }
}

new ResizeObserver(() => {
  paint();
}).observe($('#track'));
lessMotion.addEventListener('change', paint);

  populateShelf();
  theme(deviceTheme.matches ? 'dark' : 'light');
  await loadCatalogue();
  await open(storyOrder[0]);
