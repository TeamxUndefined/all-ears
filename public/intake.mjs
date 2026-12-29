// What a person brought, and the plain words about it. Plain rules: no network, no page.
import { LIMITS_INPUT, fromText } from './passages.mjs';

export const AUDIO_FILE_BYTES = 200 * 1024 * 1024;

const starts = (bytes, ...head) => head.every((b, i) => bytes[i] === b);
const ending = (name) => /\.([a-z0-9]+)$/i.exec(name || '')?.[1].toLowerCase() ?? '';

/** 'text', 'pdf', 'image', 'audio' or 'wrong'. A PDF or picture is believed by its first bytes, not its name. */
export function kindOf({ name = '', type = '' }, head = new Uint8Array()) {
  const end = ending(name);
  if (starts(head, 0x25, 0x50, 0x44, 0x46, 0x2d)) return 'pdf';
  if (starts(head, 0x89, 0x50, 0x4e, 0x47) || starts(head, 0xff, 0xd8, 0xff)) return 'image';
  if (['pdf', 'png', 'jpg', 'jpeg'].includes(end)) return 'wrong';
  if (type.startsWith('audio/') || ['mp3', 'm4a', 'wav', 'ogg', 'opus', 'webm', 'flac', 'aac', 'mp4'].includes(end)) return 'audio';
  if (['txt', 'md', 'srt', 'vtt', 'text'].includes(end) || type.startsWith('text/')) return 'text';
  return 'wrong';
}

/** {status: 'ready', passages, letters} or the status that stops it. Timestamps are not counted. */
export function textPassages(text) {
  const value = String(text ?? '');
  const broken = value.match(/[\u0000-\u0008\u000e-\u001f\ufffd]/g)?.length ?? 0;
  if (broken > value.length / 100) return { status: 'wrong-type' };
  // Far over the limit: do not spend the phone's time cutting it up.
  if (value.length > 5 * LIMITS_INPUT.textChars) return { status: 'too-long-text' };
  const passages = fromText(value);
  if (!passages.length) return { status: 'empty' };
  const letters = passages.reduce((n, p) => n + [...p.text].length, 0);
  return letters > LIMITS_INPUT.textChars ? { status: 'too-long-text' } : { status: 'ready', passages, letters };
}

const SCRIPTS = [
  ['hi-IN', /\p{Script=Devanagari}/gu],
  ['gu-IN', /\p{Script=Gujarati}/gu],
  ['bn-IN', /\p{Script=Bengali}/gu],
  ['pa-IN', /\p{Script=Gurmukhi}/gu],
  ['od-IN', /\p{Script=Oriya}/gu],
  ['ta-IN', /\p{Script=Tamil}/gu],
  ['te-IN', /\p{Script=Telugu}/gu],
  ['kn-IN', /\p{Script=Kannada}/gu],
  ['ml-IN', /\p{Script=Malayalam}/gu],
  ['ur-IN', /\p{Script=Arabic}/gu],
  ['en-IN', /\p{Script=Latin}/gu],
];

// Hindi, Marathi and Nepali share their letters; small everyday words tell them apart.
const EVERYDAY = Object.fromEntries(
  Object.entries({
    'hi-IN': 'है हैं और नहीं था थी थे में से को की का के यह वह भी ने लिए',
    'mr-IN': 'आहे आहेत आणि नाही नाहीत होत त्या त्यांनी मध्ये झाला झाली झाले पण म्हणून काय आम्ही तुम्ही केले',
    'ne-IN': 'छ छन् थियो थिए लागि गर्न गर्ने पनि भएको',
  }).map(([code, words]) => [code, new Set(words.split(' '))]),
);
function devanagari(text) {
  const counts = { 'hi-IN': 0, 'mr-IN': 0, 'ne-IN': 0 };
  for (const word of text.split(/[^\p{Script=Devanagari}]+/u)) {
    for (const code in counts) if (EVERYDAY[code].has(word) || (code === 'mr-IN' && word.endsWith('च्या'))) counts[code]++;
  }
  const [best] = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  return counts[best] > counts['hi-IN'] ? best : 'hi-IN';
}

/** The language a text is most likely in, by its letters. 'auto' when the letters do not say. */
export function languageOf(text) {
  let best = 'auto';
  let most = 0;
  for (const [code, letter] of SCRIPTS) {
    const n = String(text).match(letter)?.length ?? 0;
    if (n > most) [best, most] = [code, n];
  }
  return best === 'hi-IN' ? devanagari(String(text)) : best;
}

const SPOKEN = ['bn', 'en', 'gu', 'hi', 'kn', 'ml', 'mr', 'od', 'pa', 'ta', 'te'].map((c) => c + '-IN');
const SHARED = ['hi-IN', 'mr-IN', 'ne-IN'];

/**
 * From which language into which voice for one passage. `to` empty means as it is;
 * `main` is the language of the whole material, used when a passage does not say.
 */
export function voiceLanguages(text, to, main) {
  let from = languageOf(text);
  if (from === 'auto' || (SHARED.includes(from) && SHARED.includes(main))) from = main;
  if (from === 'auto') from = to || 'en-IN';
  // A language without a voice is heard in the nearest one that has it.
  const near = SPOKEN.includes(from) ? from : ['ur-IN', 'ne-IN'].includes(from) ? 'hi-IN' : 'en-IN';
  return { from, to: to || near };
}

/** Prices in paise, the same as the server's. */
export const costOf = {
  audio: (seconds) => Math.ceil((seconds * 49) / 60),
  pages: (count) => count * 50,
};

/** false only when we know today's share is too small. */
export const fitsToday = (left, paise) => {
  if (!left) return true;
  if (typeof left.remainingPaise === 'number') return paise <= left.remainingPaise;
  return paise <= left.visitorPaise && paise <= left.dayPaise;
};

export const rupees = (paise) => `₹${(Math.floor(paise / 10) / 10).toFixed(1)}`;

const MESSAGES = {
  empty: 'There is nothing to read yet. Paste some text or choose a file.',
  'wrong-type': 'I cannot open this kind of file. Bring text (.txt, .md, .srt, .vtt), a PDF, a photo (.jpg, .png) or audio.',
  'too-big': 'This file is too big. A PDF can be 4 MB at most.',
  'too-many-pages': 'This has more than 10 pages. Bring 10 pages or fewer.',
  'pages-unknown': 'I cannot count the pages of this PDF. It may be locked. Try photos of the pages.',
  'too-long': 'This recording is longer than 20 minutes. Bring a shorter part.',
  'too-long-text': 'This is more than 20,000 letters. Bring a shorter part.',
  unreadable: 'I could not read any words here. Try a sharper, straighter photo in good light.',
  'nothing-heard': 'I heard no words in this recording.',
  'needs-clarification': 'I couldn’t choose passages for that wish. Try a particular topic.',
  budget: 'The free tries for this link are used up. The six stories still play, and you can run All Ears with your own key.',
  disabled: 'Your own material is switched off here. The prepared sample plans are still available.',
  busy: 'Many people are asking right now. Try again in a minute.',
  timeout: 'Sarvam took too long. Try again.',
  offline: 'You seem to be offline. Try again when you are connected.',
  'invalid-input': 'I could not use this. Check the wish and the file, then try again.',
  forbidden: 'This reading has expired. Choose the file again.',
  'bad-audio': 'This browser cannot open that audio. Try an MP3, M4A or WAV file.',
};

export const messageFor = (status) => MESSAGES[status] ?? 'Sarvam did not answer. Try again.';
