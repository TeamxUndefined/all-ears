// What the listener marks while listening changes the plan at once, on this device only.
import { reasonFor } from './decide.mjs';

const REASON_MARKED = {
  mattered: 'You said this matters to you.',
  'not-for-me': 'You said this is not for you.',
};

/**
 * marks: {passageId: 'mattered' | 'not-for-me'}. A mark counts for its own passage and
 * for later ones on the same subject. "Not for me" never speeds up a passage that both
 * readings chose, unless the listener marked that very passage.
 */
export function withMarks(plan, parts, marks) {
  const subject = Object.fromEntries(parts.map((p) => [p.id, p.topics ?? []]));
  return plan.map((row, i) => {
    const own = marks[row.id];
    const related = (kind) => parts.some((p, j) => j < i && marks[p.id] === kind && subject[p.id].some((t) => subject[row.id].includes(t)));
    const mark = own ?? (related('mattered') ? 'mattered' : related('not-for-me') && row.decision === 'unsure' ? 'not-for-me' : null);
    if (!mark) return { ...row, reason: reasonFor(row.basis) };
    return { ...row, decision: mark === 'mattered' ? 'keep' : 'rest', reason: REASON_MARKED[mark] };
  });
}

export const naturalPlan = (parts) => parts.map(({ id }) => ({ id, decision: 'unsure', basis: 'none' }));

const MESSAGES = {
  budget: 'The free tries for this link are used up. The six stories still play, and you can run All Ears with your own key.',
  busy: 'Many people are asking right now. Try again in a minute, or listen at natural speed.',
  disabled: 'Live wishes are off here. The two prepared plans are still available.',
  timeout: 'Sarvam took too long. Try again, or listen at natural speed.',
  'invalid-input': 'Please write one short sentence.',
  'needs-clarification': "I couldn't choose passages for that wish. Try a particular topic, or listen at natural speed.",
};

/** Asks our server for a plan. Always answers with a status and, if it failed, a sentence to show. */
export async function askForPlan(scene, wish, fetchImpl = fetch) {
  try {
    const response = await fetchImpl('./api/wish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene, wish }),
      signal: AbortSignal.timeout(16000),
    });
    const answer = await response.json();
    if (answer.status === 'ready' && Array.isArray(answer.parts)) return answer;
    return { status: answer.status, message: MESSAGES[answer.status] ?? 'Sarvam did not answer. Try again, or listen at natural speed.' };
  } catch {
    return { status: 'offline', message: 'No connection. Try again, or listen at natural speed.' };
  }
}
