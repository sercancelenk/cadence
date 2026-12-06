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
        'Your latest changes were not saved because saving is blocked. Reload from disk to continue.',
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

/**
 * Hook phases run in a fixed order so producers commit before consumers:
 *   1. `editor` — drain WYSIWYG debounce buffers into AppData (e.g. the
 *      RichTextEditor's pending onChange). Must run FIRST so that…
 *   2. `default` — module-local commit hooks (e.g. encrypting a locked note's
 *      latest body) see the freshest content the editor just flushed.
 * Within a phase, hooks run in registration order.
 */
type FlushHook = () => void | Promise<void>;
const editorFlushHooks = new Set<FlushHook>();
const beforeFlushHooks = new Set<FlushHook>();

export function registerFlushPendingSave(fn: () => Promise<void>): void {
  flushFn = fn;
}

export function unregisterFlushPendingSave(): void {
  flushFn = null;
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
  // Isolate each hook: a single failing producer (e.g. a locked-note encrypt
  // that throws) must NOT abort the remaining hooks or the downstream AppData
  // flush. Otherwise one error on quit/sync would block every pending save.
  for (const fn of editorFlushHooks) {
    try {
      await fn();
    } catch (err) {
      console.error('[cadence] before-flush (editor) hook failed', err);
    }
  }
  for (const fn of beforeFlushHooks) {
    try {
      await fn();
    } catch (err) {
      console.error('[cadence] before-flush hook failed', err);
    }
  }
}

export async function flushPendingSaveGlobal(): Promise<void> {
  await runBeforeFlushHooks();
  if (flushFn) await flushFn();
}
