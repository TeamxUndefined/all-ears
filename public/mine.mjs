// A person's own text, pages or audio: bring it, say the wish, listen.
// All Ears saves nothing: this page holds what was brought until it is closed or changed,
// and Sarvam is sent what it has to read.
import { makeDeck, timeline } from './deck.mjs';
import { AUDIO_FILE_BYTES, costOf, fitsToday, kindOf, languageOf, messageFor, rupees, textPassages, voiceLanguages } from './intake.mjs';
import { naturalPlan } from './plan.mjs';
import { LIMITS_INPUT, wavBytes } from './passages.mjs';
import { pill } from './pill.mjs';
import { audioToPay, makePipeline } from './pipeline.mjs';

const $ = (s) => document.querySelector(s);
const RATE = 16000;
const clockText = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
const many = (n, word) => `${n.toLocaleString('en-IN')} ${word}${n === 1 ? '' : 's'}`;
const WHY = {
  keep: 'About your wish.',
  doubt: 'This might matter to you.',
  rest: 'Not about your wish.',
  tapped: 'You tapped this one.',
};

/** app: {show, start, refresh, repaint, leave, problem, mic, audio} */
export function makeMine(app) {
  let material = null;
  let language = ''; // '' hears it as it is
  let run = null; // the work in progress, so that it can be cancelled
  let limits = null;
  let recorder = null;
  let asking = false; // while the browser asks for the microphone
  let version = 0; // every new choice makes a slower, older one void
  let ownMic = null;

  const status = (text) => {
    const e = $('#bring-status');
    if (e.textContent !== text) e.textContent = text;
  };
  const fail = (code) => status(messageFor(code));

  function progress(text, done, total) {
    const box = $('#bring-progress');
    box.hidden = !text;
    if (!text) return;
    $('#bring-step').textContent = total > 1 ? `${text}: part ${Math.min(done + 1, total)} of ${total}` : `${text}…`;
    const bar = $('#bring-bar');
    const share = total ? done / total : 0;
    bar.style.setProperty('--done', String(Math.max(0.04, share)));
    bar.setAttribute('aria-valuenow', String(Math.round(share * 100)));
    bar.setAttribute('aria-valuetext', $('#bring-step').textContent);
  }

  function stage(name) {
    $('#bring-pick').hidden = name !== 'pick';
    $('#bring-have').hidden = name !== 'have';
    $('#own-natural').hidden = $('#own-read').hidden = true;
    $('#bring-list').hidden = true;
    $('#bring-list > div').replaceChildren();
    progress('');
    status('');
  }

  async function readLimits() {
    try {
      limits = await (await fetch('./api/limits', { cache: 'no-store', signal: AbortSignal.timeout(5000) })).json();
    } catch {
      limits = null;
    }
    const left = limits?.left;
    $('#left').textContent =
      limits === null
        ? 'I cannot reach the server just now.'
        : !limits.live
          ? messageFor('disabled')
          : typeof left?.remainingPaise === 'number'
            ? `Free tries left on this link: about ${rupees(left.remainingPaise)}.`
            : left
              ? `Left for you today: about ${rupees(Math.min(left.visitorPaise, left.dayPaise))} of Sarvam time.`
              : 'I cannot check the shared credit balance just now. The six stories still work.';
  }

  function stop() {
    run?.abort();
    run = null;
    $('#own-listen').disabled = false;
    $('#bring').removeAttribute('aria-busy');
    progress('');
  }

  /** Shows the bring screen, keeping what was already brought. */
  function open() {
    ownMic.stop(true);
    app.show('bring');
    readLimits();
  }

  /** Drops a recording that is running or still being asked for. */
  function dropRecording() {
    version++;
    if (!recorder) return;
    recorder.discard = true;
    if (recorder.state !== 'inactive') recorder.stop();
  }

  function forget() {
    dropRecording();
    ownMic.stop(true);
    stop();
    app.leave();
    if (material?.url) URL.revokeObjectURL(material.url);
    material = null;
    $('#file').value = '';
    stage('pick');
  }

  function have(next, about) {
    material = next;
    app.show('bring'); // the cover takes its name
    stage('have');
    $('#have-name').textContent = next.title;
    $('#have-about').textContent = about;
    $('#lang-label').textContent = next.kind === 'audio' ? 'Show the words in' : 'Hear it in';
    $('#own-text').focus({ preventScroll: true });
  }

  // ---------- bringing ----------

  function takeText(text, title = 'Your text') {
    const out = textPassages(text);
    if (out.status !== 'ready') return fail(out.status);
    dropRecording(); // the screen that stops it is about to go
    have({ kind: 'text', title, passages: out.passages }, `${many(out.letters, 'letter')}, ${many(out.passages.length, 'passage')}.`);
  }

  /** A large photo is made smaller here, before it is sent. */
  async function smaller(file) {
    const picture = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(picture.width, picture.height));
    if (scale === 1 && file.size <= LIMITS_INPUT.fileBytes) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(picture.width * scale);
    canvas.height = Math.round(picture.height * scale);
    canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
    return new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.86));
  }

  const lengthOf = (url) =>
    new Promise((done) => {
      const probe = new Audio();
      probe.preload = 'metadata';
      probe.onloadedmetadata = () => done(probe.duration);
      probe.onerror = () => done(NaN);
      setTimeout(() => done(NaN), 4000);
      probe.src = url;
    });

  async function decode(file) {
    const context = new OfflineAudioContext(1, 1, RATE);
    const sound = await context.decodeAudioData(await file.arrayBuffer());
    const mono = new Float32Array(sound.length);
    for (let c = 0; c < sound.numberOfChannels; c++) {
      sound.getChannelData(c).forEach((v, i) => (mono[i] += v / sound.numberOfChannels));
    }
    return mono;
  }

  async function takeAudio(file, title, recorded = false) {
    if (file.size > AUDIO_FILE_BYTES) return fail('too-long');
    status('Opening the audio…');
    const mine = version;
    const stale = () => mine !== version && (URL.revokeObjectURL(url), true);
    let url = URL.createObjectURL(file);
    const stated = await lengthOf(url); // a recorder's own file may state none
    if (Number.isFinite(stated) && stated > LIMITS_INPUT.audioSeconds + 1) {
      URL.revokeObjectURL(url);
      return fail('too-long');
    }
    if (stale()) return undefined;
    let samples;
    try {
      samples = await decode(file);
    } catch {
      URL.revokeObjectURL(url);
      return fail('bad-audio');
    }
    if (stale()) return undefined;
    const seconds = samples.length / RATE;
    if (seconds > LIMITS_INPUT.audioSeconds + 1 || seconds < 0.5) {
      URL.revokeObjectURL(url);
      return fail(seconds < 0.5 ? 'nothing-heard' : 'too-long');
    }
    // A recorder's own file often cannot be moved through; a plain WAV can.
    if (recorded) {
      URL.revokeObjectURL(url);
      url = URL.createObjectURL(new Blob([wavBytes(samples, RATE)], { type: 'audio/wav' }));
    }
    have({ kind: 'audio', title, url, samples, seconds }, `${clockText(seconds)} of sound. It keeps its own voice.`);
  }

  async function takeFiles(files) {
    const list = [...files];
    if (!list.length) return undefined;
    forget();
    const mine = version;
    const kinds = await Promise.all(list.map(async (f) => kindOf(f, new Uint8Array(await f.slice(0, 8).arrayBuffer()))));
    if (mine !== version) return undefined;
    const [first] = list;
    if (kinds.every((k) => k === 'image')) {
      if (list.length > LIMITS_INPUT.pages) return fail('too-many-pages');
      try {
        const pictures = [];
        for (const f of list) {
          const blob = await smaller(f);
          if (mine !== version) return undefined;
          if (blob.size > LIMITS_INPUT.fileBytes) return fail('too-big');
          pictures.push({ blob, type: blob.type });
        }
        const title = list.length === 1 ? first.name : `${list.length} photos`;
        return have({ kind: 'pages', title, files: pictures }, `${many(list.length, 'page')} to read.`);
      } catch {
        return fail('unreadable');
      }
    }
    if (kinds[0] === 'pdf') {
      if (first.size > LIMITS_INPUT.fileBytes) return fail('too-big');
      return have({ kind: 'pages', title: first.name, files: [{ blob: first, type: 'application/pdf' }] }, 'A PDF of up to 10 pages.');
    }
    if (kinds[0] === 'audio') return takeAudio(first, first.name);
    if (kinds[0] === 'text') {
      if (first.size > 1_000_000) return fail('too-long-text');
      const text = await first.text();
      return mine === version ? takeText(text, first.name) : undefined;
    }
    return fail('wrong-type');
  }

  /** A file that cannot be read must still say something. */
  const unread = (reading) => reading.catch(() => status('This file could not be read. Choose it again.'));

  // ---------- recording ----------

  async function record() {
    if (recorder) return recorder.state !== 'inactive' && recorder.stop();
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return status('Recording is not possible in this browser. Choose an audio file.');
    if (asking) return undefined;
    asking = true;
    const mine = ++version;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return status('The microphone is not available. Choose an audio file.');
    } finally {
      asking = false;
    }
    if (mine !== version) return stream.getTracks().forEach((t) => t.stop());
    const chunks = [];
    recorder = new MediaRecorder(stream);
    const current = recorder;
    const since = Date.now();
    const button = $('#record');
    const tick = setInterval(() => {
      const seconds = (Date.now() - since) / 1000;
      $('#record span').textContent = `Stop recording · ${clockText(seconds)}`;
      if (seconds >= LIMITS_INPUT.audioSeconds - 1 && current.state !== 'inactive') current.stop();
    }, 500);
    current.ondataavailable = (e) => chunks.push(e.data);
    current.onstop = () => {
      clearInterval(tick);
      stream.getTracks().forEach((t) => t.stop());
      if (recorder === current) recorder = null;
      button.setAttribute('aria-pressed', 'false');
      $('#record span').textContent = 'Record';
      if (current.discard) return;
      forget();
      unread(takeAudio(new Blob(chunks, { type: current.mimeType }), 'Your recording', true));
    };
    current.start(1000);
    button.setAttribute('aria-pressed', 'true');
    $('#record span').textContent = 'Stop recording · 0:00';
    return status('Recording. Press again when you are done.');
  }

  // ---------- reading and choosing ----------

  const place = (p, i) => (p.page ? `page ${p.page}` : p.start !== undefined ? clockText(p.start) : `passage ${i + 1}`);

  /** The language of the whole material: what Saaras heard, or what its letters say. */
  const mainLanguage = () => material.language ?? languageOf(material.passages.map((p) => p.text).join(' '));

  /** Reads the material once; a second wish or a new try does not pay for it again. */
  async function read(pipeline) {
    if (material.passages) return true;
    const audio = material.kind === 'audio';
    material.kept ??= audio ? new Map() : [];
    const paise = audio ? audioToPay(material.samples, material.kept) : costOf.pages(material.files.filter((_, i) => !material.kept[i]).length);
    if (!fitsToday(limits?.left, paise)) return (fail('budget'), false);
    const out =
      material.kind === 'audio'
        ? await pipeline.readAudio(material.samples, { kept: material.kept, progress: (d, t) => progress('Writing down the words', d, t) })
        : await pipeline.readPages(material.files, { kept: material.kept, progress: (d, t) => progress('Reading the pages', d, t) });
    if (out.status !== 'ready') return (out.status !== 'cancelled' && fail(out.status), false);
    material.passages = out.passages;
    material.language = out.language;
    material.partial = out.partial;
    delete material.samples;
    delete material.kept;
    return true;
  }

  async function listen() {
    const wish = $('#own-text').value.trim();
    if (!wish) {
      status('Type or say what you want to hear about.');
      return $('#own-text').focus();
    }
    if (!navigator.onLine) return fail('offline');
    ownMic.stop(true);
    stop();
    app.leave();
    status('');
    $('#own-natural').hidden = $('#own-read').hidden = true;
    const work = (run = new AbortController());
    const pipeline = makePipeline({ signal: work.signal });
    $('#own-listen').disabled = true;
    $('#bring').setAttribute('aria-busy', 'true');
    // iPhones only play later what was touched during the tap itself.
    app.audio.load();
    await readLimits();
    const ready = !work.signal.aborted && (await read(pipeline));
    let plan = null;
    if (ready) plan = await pipeline.judge(material.passages, wish, { progress: (d, t) => progress('Choosing what matters to you', d, t) });
    if (work !== run) return undefined;
    stop();
    readLimits();
    if (!plan || plan.status === 'cancelled') return undefined;
    if (plan.status === 'needs-clarification') {
      fail(plan.status);
      $(material.kind === 'audio' ? '#own-natural' : '#own-read').hidden = false;
      return undefined;
    }
    if (plan.status !== 'ready') return fail(plan.status);
    const badge = `Listening for “${wish}”`;
    if (material.kind === 'audio') return playAudio(plan.parts, badge, 'live');
    const chosen = material.passages.flatMap((p, i) => {
      const { basis } = plan.parts[i];
      return basis === 'keep' || basis === 'doubt' ? [{ order: i, why: WHY[basis] }] : [];
    });
    return playPieces(chosen, badge);
  }

  // ---------- playing ----------

  /** The person's own sound, with its own silk and speed, exactly like the sample. */
  function playAudio(rows, badge, from) {
    const shown = new Map();
    const to = language;
    const source = mainLanguage();
    const pipeline = makePipeline();
    app.start(
      {
        noun: 'recording',
        heading: 'Your recording.',
        url: material.url,
        seconds: material.seconds,
        parts: material.passages.map((p, i) => ({ ...p, topics: [], label: place(p, i) })),
        /** The words in the chosen language, asked for when the passage is reached. */
        words(p) {
          if (!to || to === source) return p.text;
          if (!shown.has(p.id)) {
            shown.set(p.id, p.text);
            pipeline.translate(p.text, source, to).then((out) => {
              if (out.status !== 'ready') return app.problem(messageFor(out.status));
              shown.set(p.id, out.text);
              app.repaint();
            });
          }
          return shown.get(p.id);
        },
      },
      rows,
      badge,
      from,
    );
    $('#rest').hidden = true;
  }

  function playPieces(chosen, badge, from = 'live', heading = 'Only what you asked for.') {
    const to = language;
    const pipeline = makePipeline();
    const passages = material.passages;
    const main = mainLanguage();
    const item = (order, why) => ({ order, why, id: passages[order].id, text: passages[order].text });
    const load = async (x) => {
      const say = voiceLanguages(x.text, to, main);
      const out = await pipeline.voice(x.text, say.from, say.to);
      readLimits();
      if (out.status !== 'ready') return out;
      x.words = out.text;
      if (!to && say.to !== say.from) app.problem(`There is no voice for this language yet, so you hear it in ${say.to === 'hi-IN' ? 'Hindi' : 'English'}.`);
      const bytes = Uint8Array.from(atob(out.audio), (c) => c.charCodeAt(0));
      deckChanged();
      return { status: 'ready', url: URL.createObjectURL(new Blob([bytes], { type: out.type })) };
    };
    const deck = makeDeck(
      app.audio,
      chosen.map((c) => item(c.order, c.why)),
      {
        load,
        change: () => deckChanged(),
        failed: (code) => app.problem(`${messageFor(code)} The words are all here to read.`),
      },
    );
    const parts = () => {
      const spans = timeline(deck.items);
      return deck.items.map((x, i) => ({
        id: x.id,
        ...spans[i],
        text: x.words ?? x.text,
        why: x.why,
        label: place(passages[x.order], x.order),
        topics: [],
      }));
    };
    let listed = 0;
    function deckChanged() {
      app.refresh();
      if (listed !== deck.items.length) rest();
    }
    /** What was not chosen, to skim; a tap voices it and puts it in its place. */
    function rest() {
      listed = deck.items.length;
      const taken = new Set(deck.items.map((x) => x.order));
      const others = passages.map((p, i) => ({ p, i })).filter(({ i }) => !taken.has(i));
      $('#rest').hidden = !others.length;
      $('#rest > div').replaceChildren(
        ...others.map(({ p, i }) =>
          skim(p, i, () => {
            app.problem('');
            const playing = deck.add(item(i, WHY.tapped));
            $('#toggle').focus({ preventScroll: true });
            playing.catch(() => app.problem('Ready. Press play to start.'));
          }, WHY.rest),
        ),
      );
    }
    app.start({ noun: 'passages', heading, deck, parts }, null, badge, from);
    rest();
    if (material.partial) app.problem('Some pages could not be read and are missing.');
  }

  function skim(p, i, onclick, why = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'paper press';
    const where = document.createElement('b');
    where.textContent = why ? `${place(p, i)} · ${why}` : place(p, i);
    const words = document.createElement('span');
    words.dir = 'auto';
    words.textContent = p.text;
    b.append(where, words);
    b.onclick = onclick;
    return b;
  }

  function readAll() {
    $('#bring-list').hidden = false;
    $('#bring-list > div').replaceChildren(
      ...material.passages.map((p, i) => skim(p, i, () => playPieces([{ order: i, why: WHY.tapped }], 'Reading it yourself', '', 'The passage you chose.'))),
    );
    $('#bring-list button')?.focus();
  }

  // On a phone the book with the words comes first, and the rest of the text after it.
  const narrow = matchMedia('(max-width: 900px)');
  const restBox = $('#rest');
  const placeRest = () => (narrow.matches ? $('main').append(restBox) : $('#source').before(restBox));
  narrow.addEventListener('change', placeRest);
  placeRest();

  // ---------- controls ----------

  for (const b of document.querySelectorAll('[data-bring]')) {
    b.onclick = () => {
      open();
      if (b.dataset.bring === 'file') $('#file').click();
      else if (b.dataset.bring === 'record') {
        if (material) forget();
        record();
      } else {
        if (material) forget();
        $('#paste').focus();
      }
    };
  }
  $('#pick').onclick = () => $('#file').click();
  $('#file').onchange = () => unread(takeFiles($('#file').files));
  $('#record').onclick = record;
  $('#use-paste').onclick = () => takeText($('#paste').value);
  $('#change-material').onclick = () => {
    forget();
    $('#paste').focus();
  };
  $('#bring-back').onclick = () => {
    stop();
    dropRecording();
    ownMic.stop(true);
    app.sample();
  };
  $('#cancel').onclick = () => {
    stop();
    status('Stopped. Nothing more is sent.');
    $('#own-listen').focus();
  };
  $('#own-listen').onclick = () => listen().catch(() => (stop(), fail('unavailable')));
  $('#own-text').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) $('#own-listen').click();
  };
  $('#own-natural').onclick = () => playAudio(naturalPlan(material.passages), 'Listening at natural speed', '');
  $('#own-read').onclick = readAll;
  ownMic = app.mic($('#own-say'), $('#own-text'), $('#bring-status'));
  $('#own-text').oninput = () => ownMic.stop(true);
  pill($('#lang'), {
    change(i, button) {
      language = button.dataset.code;
    },
  });

  const holds = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  addEventListener('dragover', (e) => {
    if (!holds(e)) return;
    e.preventDefault();
    document.body.classList.add('dropping');
  });
  addEventListener('dragleave', (e) => !e.relatedTarget && document.body.classList.remove('dropping'));
  addEventListener('drop', (e) => {
    if (!holds(e)) return;
    e.preventDefault();
    document.body.classList.remove('dropping');
    open();
    unread(takeFiles(e.dataTransfer.files));
  });
  addEventListener('offline', () => !$('#bring').hidden && fail('offline'));
  addEventListener('online', () => !$('#bring').hidden && status(''));

  return { open, title: () => material?.title ?? 'Your pages' };
}
