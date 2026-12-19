'use strict';

/**
 * Hands a sticky note's task tick to the main window's renderer, the only writer of workspace data, and waits
 * for its answer. Same shape as the quick capture relay (electron/quickCapture/relay.cjs): requests wait in
 * memory until the renderer says it listens, each is sent at most once, and each is bound to the account
 * signed in when it was made.
 *
 * A tick sets a task to a given state and carries the note revision it was made on, so the renderer applies it
 * only to that revision. Errors the sticky window shows:
 * - 'unavailable': never sent (renderer not listening in time, could not be handed over);
 * - 'unconfirmed': sent but no answer (timeout, reload, lock); the renderer may have applied it, and the fresh
 *   content it pushes shows the truth;
 * - 'account-changed': another account is signed in now.
 *
 * No Electron import: the caller supplies `send`.
 */

/**
 * @typedef {{ requestId: string; noteId: string; taskIndex: number; checked: boolean; baseRevision: string | number }} TogglePayload
 * @typedef {{ ok: true } | { ok: false; error: string }} ToggleOutcome
 */

/**
 * @param {{
 *   send: (payload: TogglePayload) => boolean;
 *   newId: () => string;
 *   currentAccount?: () => string | null;
 *   timeoutMs?: number;
 *   readyTimeoutMs?: number;
 * }} deps
 */
function createToggleRelay(deps) {
  const timeoutMs = deps.timeoutMs ?? 10_000;
  const readyTimeoutMs = deps.readyTimeoutMs ?? 15_000;
  const currentAccount = deps.currentAccount ?? (() => null);
  let ready = false;
  /** @type {Map<string, { payload: TogglePayload; accountId: string | null; sent: boolean; resolve: (o: ToggleOutcome) => void; timer: ReturnType<typeof setTimeout> }>} */
  const pending = new Map();

  function settle(requestId, outcome) {
    const entry = pending.get(requestId);
    if (!entry) return false;
    pending.delete(requestId);
    clearTimeout(entry.timer);
    entry.resolve(outcome);
    return true;
  }

  function trySend(entry) {
    if (!ready || entry.sent) return;
    if (currentAccount() !== entry.accountId) {
      settle(entry.payload.requestId, { ok: false, error: 'account-changed' });
      return;
    }
    entry.sent = true;
    clearTimeout(entry.timer);
    entry.timer = setTimeout(() => settle(entry.payload.requestId, { ok: false, error: 'unconfirmed' }), timeoutMs);
    let delivered = false;
    try {
      delivered = deps.send(entry.payload) === true;
    } catch {
      delivered = false;
    }
    if (!delivered) settle(entry.payload.requestId, { ok: false, error: 'unavailable' });
  }

  /**
   * @param {{ noteId: string; taskIndex: number; checked: boolean; baseRevision: string | number }} request
   * @returns {Promise<ToggleOutcome>}
   */
  function submit(request) {
    const requestId = deps.newId();
    const accountId = currentAccount();
    return new Promise((resolve) => {
      const timer = setTimeout(() => settle(requestId, { ok: false, error: 'unavailable' }), readyTimeoutMs);
      const payload = {
        requestId,
        noteId: request.noteId,
        taskIndex: request.taskIndex,
        checked: request.checked,
        baseRevision: request.baseRevision,
      };
      const entry = { payload, accountId, sent: false, resolve, timer };
      pending.set(requestId, entry);
      trySend(entry);
    });
  }

  /** The renderer started or stopped listening for `stickies:toggle-task`. */
  function setReady(flag) {
    ready = flag === true;
    if (!ready) return;
    for (const entry of [...pending.values()]) trySend(entry);
  }

  /** @param {{ requestId: string; ok: boolean; error?: string }} result @returns {boolean} */
  function handleResult(result) {
    const entry = pending.get(result.requestId);
    if (!entry || !entry.sent) return false;
    if (currentAccount() !== entry.accountId) return settle(result.requestId, { ok: false, error: 'unconfirmed' });
    return settle(result.requestId, result.ok ? { ok: true } : { ok: false, error: result.error || 'failed' });
  }

  /** The main renderer reloaded: what it received will not be answered. Unsent requests keep waiting. */
  function failSent() {
    for (const entry of [...pending.values()]) {
      if (entry.sent) settle(entry.payload.requestId, { ok: false, error: 'unconfirmed' });
    }
  }

  /** @param {string} error used for requests not sent yet */
  function failAll(error) {
    for (const entry of [...pending.values()]) {
      settle(entry.payload.requestId, { ok: false, error: entry.sent ? 'unconfirmed' : error });
    }
  }

  return { submit, setReady, handleResult, failSent, failAll, isReady: () => ready, pendingCount: () => pending.size };
}

module.exports = { createToggleRelay };
