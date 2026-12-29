// A spoken wish becomes text with Saaras v4. The listener reads it before it is used.
const ENDPOINT = 'https://api.sarvam.ai/speech-to-text';
const TYPES = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/wav': 'wav' };
export const MAX_VOICE_BYTES = 700_000;

export const voiceType = (header) => {
  const type = String(header || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  return TYPES[type] ? type : null;
};

export async function hearWish({ bytes, type, key, fetchImpl = fetch }) {
  const form = new FormData();
  form.set('file', new Blob([bytes], { type }), 'wish.' + TYPES[type]);
  form.set('model', 'saaras:v4');
  form.set('mode', 'verbatim');
  try {
    const response = await fetchImpl(ENDPOINT, {
      method: 'POST',
      headers: { 'api-subscription-key': key },
      body: form,
      signal: AbortSignal.timeout(9000),
      redirect: 'error',
    });
    if (!response.ok) return { status: 'unavailable' };
    const { transcript } = await response.json();
    const wish = cleanWish(transcript);
    return wish ? { status: 'ready', wish } : { status: 'not-understood' };
  } catch {
    return { status: 'unavailable' };
  }
}

/** One line, 240 characters at most. Joiners that Indian scripts need are kept. */
export function cleanWish(text) {
  if (typeof text !== 'string') return null;
  const wish = text.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (!wish || [...wish].length > 240) return null;
  return /[\p{Cc}\p{Cf}\p{Cs}]/u.test(wish.replace(/[\u200c\u200d]/gu, '')) ? null : wish;
}
