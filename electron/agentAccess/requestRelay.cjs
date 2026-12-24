'use strict';

/**
 * Hands one agent request to the main window, where the workspace lives, and waits for its answer. Reads only.
 * A request belongs to the account signed in when it was made; another account, a lock or a reload ends it.
 */

const TIMEOUT_MS = 15_000;
/** A window that is still loading gets this long to start listening. */
const READY_TIMEOUT_MS = 20_000;

/**
 * @typedef {{ ok: true; answer: { result: Record<string, unknown>; recordIds: string[]; hidden: number } } | { ok: false; error: string }} RelayOutcome
 */

/** The main window's answer, checked: it decides what leaves the app. @returns {{ requestId: string; outcome: RelayOutcome } | null} */
function parseAnswer(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.requestId !== 'string') return null;
  if (raw.ok !== true) {
    const error = typeof raw.error === 'string' && /^[a-z_]{1,40}$/.test(raw.error) ? raw.error : 'failed';
    return { requestId: raw.requestId, outcome: { ok: false, error } };
  }
  const a = raw.answer;
  const valid =
    a &&
    typeof a === 'object' &&
    a.result &&
    typeof a.result === 'object' &&
    Array.isArray(a.recordIds) &&
    a.recordIds.every((id) => typeof id === 'string') &&
    Number.isInteger(a.hidden);
  if (!valid) return { requestId: raw.requestId, outcome: { ok: false, error: 'failed' } };
  return {
    requestId: raw.requestId,
    outcome: { ok: true, answer: { result: a.result, recordIds: a.recordIds, hidden: a.hidden } },
  };
}

/**
 * @param {{ send: (payload: object) => boolean; newId: () => string; currentAccount: () => string | null; timeoutMs?: number; readyTimeoutMs?: number }} deps
 */
function createRequestRelay(deps) {
  let ready = false;
  /** @type {Map<string, { payload: object; accountId: string | null; sent: boolean; resolve: (o: RelayOutcome) => void; timer: ReturnType<typeof setTimeout> }>} */
  const pending = new Map();

  function settle(requestId, outcome) {
    const entry = pending.get(requestId);
    if (!entry) return;
    pending.delete(requestId);
    clearTimeout(entry.timer);
    entry.resolve(outcome);
  }

  function trySend(requestId) {
    const entry = pending.get(requestId);
    if (!entry || entry.sent || !ready) return;
    entry.sent = true;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => settle(requestId, { ok: false, error: 'not_ready' }), deps.timeoutMs ?? TIMEOUT_MS);
    if (!deps.send(entry.payload)) settle(requestId, { ok: false, error: 'not_ready' });
  }

  /** @returns {Promise<RelayOutcome>} */
  function ask(body) {
    const requestId = deps.newId();
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => settle(requestId, { ok: false, error: 'not_ready' }),
        deps.readyTimeoutMs ?? READY_TIMEOUT_MS,
      );
      pending.set(requestId, { payload: { ...body, requestId }, accountId: deps.currentAccount(), sent: false, resolve, timer });
      trySend(requestId);
    });
  }

  function setReady(flag) {
    ready = flag === true;
    if (ready) for (const id of [...pending.keys()]) trySend(id);
  }

  function handleAnswer(raw) {
    const parsed = parseAnswer(raw);
    const entry = parsed && pending.get(parsed.requestId);
    if (!entry || !entry.sent) return;
    settle(parsed.requestId, deps.currentAccount() === entry.accountId ? parsed.outcome : { ok: false, error: 'not_ready' });
  }

  function failAll(error) {
    for (const id of [...pending.keys()]) settle(id, { ok: false, error });
  }

  return { ask, setReady, handleAnswer, failAll };
}

module.exports = { createRequestRelay, parseAnswer };
