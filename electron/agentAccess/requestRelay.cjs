'use strict';

/**
 * Hands one agent request to the main window, where the workspace lives, and waits for its answer.
 * A request belongs to the account signed in when it was made; another account, a lock or a reload ends it.
 *
 * A change that was sent may have been made even when no answer comes in time. Its caller then hears `unconfirmed`,
 * and `onLate` gets the answer if it still arrives, so the activity record ends up right.
 */

const TIMEOUT_MS = 15_000;
/** A window that is still loading gets this long to start listening. */
const READY_TIMEOUT_MS = 20_000;
/** How long an answer that came too late is still taken for the record. */
const LATE_MS = 2 * 60_000;
/** An undo holds ids, dates and places, never words. The window makes no change whose undo is longer (writeCommon.ts). */
const MAX_UNDO_CHARS = 16_000;

/**
 * @typedef {{ ok: true; answer: { result: Record<string, unknown>; recordIds: string[]; hidden: number }; undo?: object } | { ok: false; error: string }} RelayOutcome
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
    outcome: {
      ok: true,
      answer: { result: a.result, recordIds: a.recordIds, hidden: a.hidden },
      ...(raw.undo && typeof raw.undo === 'object' && JSON.stringify(raw.undo).length <= MAX_UNDO_CHARS ? { undo: raw.undo } : {}),
    },
  };
}

/**
 * @param {{ send: (payload: object) => boolean; newId: () => string; currentAccount: () => string | null; timeoutMs?: number; readyTimeoutMs?: number }} deps
 */
function createRequestRelay(deps) {
  let ready = false;
  /** @type {Map<string, { payload: object; accountId: string | null; sent: boolean; resolve: (o: RelayOutcome) => void; timer: ReturnType<typeof setTimeout>; onLate?: (o: RelayOutcome) => void }>} */
  const pending = new Map();
  /** @type {Map<string, { onLate: (o: RelayOutcome) => void; until: number }>} */
  const late = new Map();

  function settle(requestId, outcome) {
    const entry = pending.get(requestId);
    if (!entry) return;
    pending.delete(requestId);
    clearTimeout(entry.timer);
    entry.resolve(outcome);
  }

  /** Ends a request without the window's answer. */
  function giveUp(requestId, error) {
    const entry = pending.get(requestId);
    if (!entry) return;
    const maybeDone = entry.sent && entry.onLate;
    if (maybeDone) {
      for (const [id, l] of late) if (l.until <= Date.now()) late.delete(id);
      late.set(requestId, { onLate: entry.onLate, until: Date.now() + LATE_MS });
    }
    settle(requestId, { ok: false, error: maybeDone ? 'unconfirmed' : error });
  }

  function trySend(requestId) {
    const entry = pending.get(requestId);
    if (!entry || entry.sent || !ready) return;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => giveUp(requestId, 'not_ready'), deps.timeoutMs ?? TIMEOUT_MS);
    entry.sent = true;
    if (!deps.send(entry.payload)) settle(requestId, { ok: false, error: 'not_ready' });
  }

  /**
   * @param {{ onLate?: (o: RelayOutcome) => void }} [options] `onLate`: given for changes only
   * @returns {Promise<RelayOutcome>}
   */
  function ask(body, { onLate } = {}) {
    const requestId = deps.newId();
    return new Promise((resolve) => {
      const timer = setTimeout(
        () => settle(requestId, { ok: false, error: 'not_ready' }),
        deps.readyTimeoutMs ?? READY_TIMEOUT_MS,
      );
      pending.set(requestId, { payload: { ...body, requestId }, accountId: deps.currentAccount(), sent: false, resolve, timer, onLate });
      trySend(requestId);
    });
  }

  function setReady(flag) {
    ready = flag === true;
    if (ready) for (const id of [...pending.keys()]) trySend(id);
  }

  function handleAnswer(raw) {
    const parsed = parseAnswer(raw);
    const missed = parsed && late.get(parsed.requestId);
    if (missed) {
      late.delete(parsed.requestId);
      missed.onLate(parsed.outcome);
      return;
    }
    const entry = parsed && pending.get(parsed.requestId);
    if (!entry || !entry.sent) return;
    if (deps.currentAccount() === entry.accountId) {
      settle(parsed.requestId, parsed.outcome);
      return;
    }
    entry.onLate?.(parsed.outcome);
    settle(parsed.requestId, { ok: false, error: entry.onLate ? 'unconfirmed' : 'not_ready' });
  }

  function failAll(error) {
    for (const id of [...pending.keys()]) giveUp(id, error);
  }

  return { ask, setReady, handleAnswer, failAll };
}

module.exports = { createRequestRelay, parseAnswer, MAX_UNDO_CHARS };
