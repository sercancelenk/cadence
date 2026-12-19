'use strict';

/**
 * Main-process view of the PIN lock, so surfaces outside the main window (the menu bar menu, the quick
 * capture window) can refuse to show or accept content while the app is locked or signed out.
 *
 * The PIN lock itself lives in the renderer (src/providers/AuthContext.tsx). This gate mirrors it and fails
 * closed: it only opens on events the main process verified itself (a correct PIN, a removed PIN, no PIN on
 * disk). The renderer may only lower it (`reportLocked`).
 *
 * Memory only. Nothing here is persisted, and nothing here reads or writes notes or todos.
 */

/**
 * @typedef {{ signedIn: boolean; pinEnabled: boolean; unlocked: boolean; contentAllowed: boolean }} LockGateState
 */

/**
 * @param {{ readSessionUserId: () => string | null; readPinEnabled: () => boolean }} deps
 *   readSessionUserId: the signed-in account id or null. readPinEnabled: whether a PIN is set; may throw.
 */
function createLockGate(deps) {
  // Until boot() has run, nothing is allowed.
  let pinEnabled = true;
  let unlocked = false;
  /** @type {Set<(state: LockGateState) => void>} */
  const listeners = new Set();

  function currentUserId() {
    try {
      const uid = deps.readSessionUserId();
      return typeof uid === 'string' && uid ? uid : null;
    } catch {
      return null;
    }
  }

  function signedIn() {
    return currentUserId() !== null;
  }

  function contentAllowed() {
    return unlocked && signedIn();
  }

  /** @returns {LockGateState} */
  function getState() {
    const isSignedIn = signedIn();
    return { signedIn: isSignedIn, pinEnabled, unlocked, contentAllowed: unlocked && isSignedIn };
  }

  function notify() {
    const state = getState();
    for (const listener of listeners) {
      try {
        listener(state);
      } catch (err) {
        console.warn('[cadence] lock gate listener threw', err);
      }
    }
  }

  /** Same source `auth:status` uses. A read error keeps the gate closed. */
  function boot() {
    try {
      pinEnabled = deps.readPinEnabled() === true;
      unlocked = !pinEnabled;
    } catch {
      pinEnabled = true;
      unlocked = false;
    }
    notify();
  }

  /** `auth:status` answered. No PIN on disk means there is nothing to unlock. A PIN that just appeared keeps the state: the user set it from inside the open app. */
  function onAuthStatus(enabled) {
    pinEnabled = enabled === true;
    if (!pinEnabled) unlocked = true;
    notify();
  }

  /** `auth:verify` succeeded. */
  function onPinVerified() {
    unlocked = true;
    notify();
  }

  /** `auth:clear` or `auth:resetWithAccountPassword` succeeded: the PIN file is gone. */
  function onPinRemoved() {
    pinEnabled = false;
    unlocked = true;
    notify();
  }

  /** `auth:setPin` succeeded. The user is already inside the app, so the state stays as it is. */
  function onPinSet() {
    pinEnabled = true;
    notify();
  }

  /** Renderer says its lock screen is up. Trusted to lower only. */
  function reportLocked() {
    unlocked = false;
    notify();
  }

  /** `account:logout`. */
  function onSignedOut() {
    unlocked = false;
    notify();
  }

  /**
   * A session started (login, register, recovery) or the main window's document was replaced (reload, new
   * window). A fresh renderer starts on its lock screen when a PIN is set, so the gate closes with it.
   */
  function onSessionOrRendererReset() {
    if (pinEnabled) unlocked = false;
    notify();
  }

  /** @param {(state: LockGateState) => void} listener @returns {() => void} */
  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    boot,
    onAuthStatus,
    onPinVerified,
    onPinRemoved,
    onPinSet,
    reportLocked,
    onSignedOut,
    onSessionOrRendererReset,
    contentAllowed,
    currentUserId,
    getState,
    subscribe,
  };
}

module.exports = { createLockGate };
