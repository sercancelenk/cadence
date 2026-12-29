import { t } from './i18n';
/**
 * Global hook so AccountContext (outside AppDataProvider tree edge) can flush
 * debounced saves before tearing the session down.
 */

/**
 * Thrown by an in-session flush when persistence is blocked (a write conflict or
 * a refused empty overwrite): the edits it was asked to land are not on disk and
 * will not be. Callers that go on to do something destructive on the strength of
 * "my edits are saved" must stop. Callers whose job is to REPLACE the workspace
 * (restore, import, reload from disk) are how a block is cleared, so they
 * tolerate this one error and nothing else.
 */
export class PersistBlockedError extends Error {
  constructor(message?: string) {
    super(
      message ??
        t('Your latest changes were not saved because saving is blocked. Reload from disk to continue.'),
    );
    this.name = 'PersistBlockedError';
  }
}

export function isPersistBlockedError(err: unknown): err is PersistBlockedError {
  return err instanceof PersistBlockedError;
}

/**
 * Thrown by an in-session flush when its own write reached the store and failed (storage full, I/O error).
 * The workspace in memory is intact and current, so a browser export may still carry it out; a cancelled job
 * (the workspace is being replaced) is a plain `Error`, not this, because memory may then be mid-replace.
 */
export class PersistWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PersistWriteError';
  }
}

export function isPersistWriteError(err: unknown): err is PersistWriteError {
  return err instanceof PersistWriteError;
}

let flushFn: (() => Promise<void>) | null = null;
let hasUnsavedEditsFn: (() => boolean) | null = null;

/**
 * Hook phases run in a fixed order so producers commit before consumers:
 *   1. `editor` — drain WYSIWYG debounce buffers into AppData (e.g. the
 *      RichTextEditor's pending onChange). Must run FIRST so that…
 *   2. `default` — module-local commit hooks (e.g. encrypting a locked note's
 *      latest body) see the freshest content the editor just flushed.
 * Within a phase, hooks run in registration order.
 */
/**
 * What a hook returns: nothing when it handed its draft to the workspace (or had none), or
 * `DRAFT_UNSAVED` when it still holds a draft it could not hand over (for example a locked note body
 * that could not be encrypted). A hook that throws counts as unsaved too.
 */
export const DRAFT_UNSAVED = 'draft-unsaved' as const;
type FlushHookResult = void | typeof DRAFT_UNSAVED;
type FlushHook = () => FlushHookResult | Promise<FlushHookResult>;
const editorFlushHooks = new Set<FlushHook>();
const beforeFlushHooks = new Set<FlushHook>();

/**
 * `hasUnsavedEdits`: the workspace in memory is not what the store last confirmed. A flush can resolve although
 * that is so (saving had stopped already, or a newer save hid a failed one); whoever goes on to drop the page
 * must ask this first.
 */
export function registerFlushPendingSave(fn: () => Promise<void>, hasUnsavedEdits?: () => boolean): void {
  flushFn = fn;
  hasUnsavedEditsFn = hasUnsavedEdits ?? null;
}

export function unregisterFlushPendingSave(): void {
  flushFn = null;
  hasUnsavedEditsFn = null;
}

/** True when a reload could lose edits that exist only in memory. */
export function hasUnsavedEdits(): boolean {
  return hasUnsavedEditsFn?.() ?? false;
}

/** Whether a workspace is mounted. On the sign-in, sign-up and reset screens there is none. */
export function hasWorkspaceToFlush(): boolean {
  return flushFn !== null;
}

/** Module-local editors (e.g. locked notes) register async commit hooks here. */
export function registerBeforeFlushHook(
  fn: FlushHook,
  phase: 'editor' | 'default' = 'default',
): () => void {
  const set = phase === 'editor' ? editorFlushHooks : beforeFlushHooks;
  set.add(fn);
  return () => {
    set.delete(fn);
  };
}

export async function runBeforeFlushHooks(): Promise<void> {
  await runBeforeFlushHooksReporting();
}

/**
 * `runBeforeFlushHooks`, and how many hooks still hold a draft afterwards (reported `DRAFT_UNSAVED` or
 * threw). The sign-out seal uses it: a draft that was not handed over must stop the sign-out.
 */
export async function runBeforeFlushHooksReporting(): Promise<{ unsaved: number }> {
  // Isolate each hook: a single failing producer (e.g. a locked-note encrypt
  // that throws) must NOT abort the remaining hooks or the downstream AppData
  // flush. Otherwise one error on quit/sync would block every pending save.
  let unsaved = 0;
  for (const fn of editorFlushHooks) {
    try {
      if ((await fn()) === DRAFT_UNSAVED) unsaved += 1;
    } catch (err) {
      unsaved += 1;
      console.error('[cadence] before-flush (editor) hook failed', err);
    }
  }
  for (const fn of beforeFlushHooks) {
    try {
      if ((await fn()) === DRAFT_UNSAVED) unsaved += 1;
    } catch (err) {
      unsaved += 1;
      console.error('[cadence] before-flush hook failed', err);
    }
  }
  return { unsaved };
}

/**
 * User operations in flight that will change the workspace only after an `await` (an image being
 * stored, a note being encrypted). The sign-out seal waits for them so their result is written, not
 * refused. Call `beginUserOperation()` before the first `await` and the returned `end` in `finally`.
 */
let userOperations = 0;
const userOperationsIdleWaiters = new Set<() => void>();

export function beginUserOperation(): () => void {
  userOperations += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    userOperations -= 1;
    if (userOperations === 0) {
      for (const wake of [...userOperationsIdleWaiters]) wake();
      userOperationsIdleWaiters.clear();
    }
  };
}

/** Run `op` as a user operation (see `beginUserOperation`). */
export async function trackUserOperation<T>(op: () => Promise<T>): Promise<T> {
  const end = beginUserOperation();
  try {
    return await op();
  } finally {
    end();
  }
}

export function userOperationsInFlight(): number {
  return userOperations;
}

/** Resolves once no user operation is in flight (at once when none is). */
export function whenUserOperationsIdle(): Promise<void> {
  if (userOperations === 0) return Promise.resolve();
  return new Promise((resolve) => {
    userOperationsIdleWaiters.add(resolve);
  });
}

export async function flushPendingSaveGlobal(): Promise<void> {
  await runBeforeFlushHooks();
  if (flushFn) await flushFn();
}

/**
 * Why a sign-out seal failed, in words for the user (the edits stay in memory, the session stays open).
 * Other errors from the seal (a failed write) keep their own type.
 */
export class SignOutSealError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SignOutSealError';
  }
}

export function isSignOutSealError(err: unknown): err is SignOutSealError {
  return err instanceof SignOutSealError;
}

/**
 * Sign-out seal. Before the account session ends, the mounted workspace writes until nothing is left
 * unsaved and then refuses every further change (`seal`), so no edit can land after the last write the
 * session accepts. A sign-out that does not happen lifts it again (`unseal`).
 */
export type WorkspaceSeal = {
  seal: () => Promise<void>;
  unseal: () => void;
};

let workspaceSeal: WorkspaceSeal | null = null;

export function registerWorkspaceSeal(seal: WorkspaceSeal): () => void {
  workspaceSeal = seal;
  return () => {
    if (workspaceSeal === seal) workspaceSeal = null;
  };
}

/**
 * Write the workspace until it is stable, then seal it. Rejects (and leaves it unsealed) when a write
 * fails or the workspace keeps changing. With no workspace mounted there is nothing to seal: the editors
 * are still drained and any registered flush runs, as `flushPendingSaveGlobal` does.
 */
export async function sealWorkspaceForSignOut(): Promise<void> {
  const current = workspaceSeal;
  if (!current) {
    await flushPendingSaveGlobal();
    return;
  }
  await current.seal();
}

/** The sign-out did not happen: the workspace accepts edits again. */
export function unsealWorkspace(): void {
  workspaceSeal?.unseal();
}
