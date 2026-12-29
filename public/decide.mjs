// From two independent readings to a playback plan. Plain rules, no further model.
// Doubt always means natural speed.
const REASONS = {
  keep: 'About your wish.',
  rest: 'Not about your wish.',
  doubt: 'This might matter to you.',
  'lead-in': 'Leads into a part you want.',
};
export const reasonFor = (basis) => REASONS[basis] ?? 'Played as it was recorded.';

const VAGUE =
  /^(?:whatever(?: you want| is useful)?|anything(?: interesting| useful)?|something(?: interesting| useful)?|everything(?: useful)?|make it better|tell me something|do what you want|you (?:choose|decide)|i (?:do not|don t) know|not sure|कुछ भी|जो भी|કંઈ પણ|કંઇ પણ)$/u;

export function isVague(wish) {
  const words = String(wish ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return !words || VAGUE.test(words);
}

/** `first` and `second` are {passageId: 'keep' | 'rest' | 'unsure'}, or null when an answer was unusable. */
export function decide(first, second, parts, wish) {
  if (isVague(wish)) return { status: 'needs-clarification' };
  if (!first || !second) return { status: 'unavailable' };
  const wants = (reading) => Object.values(reading).includes('keep');
  // Nothing wanted by either reading: better to ask than to rush through the recording.
  if (!wants(first) && !wants(second)) return { status: 'needs-clarification' };
  // This is only asked when the subject is in the recording. A reading that finds nothing
  // has missed it, so the choice of the other one counts.
  const oneMissedIt = !wants(first) || !wants(second);
  const votes = parts.map(({ id }) => {
    const pair = [first[id], second[id]];
    if (pair[0] === pair[1] && pair[0] !== 'unsure') return pair[0];
    return oneMissedIt && pair.includes('keep') ? 'keep' : 'doubt';
  });
  return {
    status: 'ready',
    parts: parts.map(({ id }, i) => {
      const next = votes[i + 1];
      const basis = votes[i] === 'rest' && next && next !== 'rest' ? 'lead-in' : votes[i];
      return { id, basis, decision: basis === 'keep' || basis === 'rest' ? basis : 'unsure' };
    }),
  };
}
