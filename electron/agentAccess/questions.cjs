'use strict';

/**
 * Questions to the user before an agent reads something. One is on screen at a time; the rest wait their turn.
 * A question asked again while it is open is the same question. Locking, signing out or quitting takes all down.
 */

const ANSWER_TIMEOUT_MS = 3 * 60_000;

/**
 * @typedef {'yes' | 'no' | 'none'} Answer none: closed without the user choosing
 * @param {{ show: (question: object, signal: AbortSignal) => Promise<boolean | null>; timeoutMs?: number }} deps
 *   show: true for yes, false for no, null when it could not be shown.
 */
function createQuestions(deps) {
  /** @type {Map<string, { promise: Promise<Answer>; abort: AbortController }>} */
  const open = new Map();
  let turn = Promise.resolve();

  /** @param {(answer: Answer) => void} [onAnswer] runs once per question, however many requests wait on it. @returns {Promise<Answer>} */
  function ask(key, question, onAnswer) {
    const known = open.get(key);
    if (known) return known.promise;
    const abort = new AbortController();
    const run = async () => {
      if (abort.signal.aborted) return 'none';
      const timer = setTimeout(() => abort.abort(), deps.timeoutMs ?? ANSWER_TIMEOUT_MS);
      try {
        const answer = await deps.show(question, abort.signal);
        // A dialog taken down reports its cancel button; that was not the user.
        if (abort.signal.aborted || answer === null) return 'none';
        return answer ? 'yes' : 'no';
      } catch {
        return 'none';
      } finally {
        clearTimeout(timer);
      }
    };
    const promise = turn.then(run).then((answer) => {
      open.delete(key);
      onAnswer?.(answer);
      return answer;
    });
    turn = promise.then(() => undefined);
    open.set(key, { promise, abort });
    return promise;
  }

  /** Takes down the questions whose key matches, or all of them. */
  function cancel(matches = () => true) {
    for (const [key, entry] of [...open]) if (matches(key)) entry.abort.abort();
  }

  return { ask, cancel, pendingCount: () => open.size };
}

module.exports = { createQuestions };
