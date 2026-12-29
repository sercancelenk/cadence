/**
 * Provider-agnostic background sync. Drives whichever `SyncBackend` is
 * currently active (Google Drive today).
 *
 * The dirty check reads from a **content fingerprint** (a stable hash of the
 * local snapshot) rather than the remote etag, because for cloud backends the
 * two are unrelated.
 *
 * Why content fingerprint, not remote etag
 * ----------------------------------------
 *
 * Drive's `version` field is a Drive-managed counter (e.g. `"5"`); comparing
 * it against a 16-char hex hash would always mismatch and pin the device into
 * a push-every-30-seconds loop.
 *
 * The fix is to track BOTH:
 *   - `record.etag`              — the backend's remote concurrency token
 *   - `record.localFingerprint`  — the content hash at the moment of the
 *                                  last successful round-trip
 *
 * Dirty check: `currentFingerprint !== record.localFingerprint`.
 * Conditional request: still uses `record.etag` (If-None-Match / If-Match).
 *
 * Why "push if dirty, pull otherwise" and never the other way around:
 *
 *   - Auto-sync runs every minute or so. The local snapshot is the
 *     freshest thing we know about. Pulling first would risk
 *     overwriting recent edits with a stale remote that's about to
 *     be replaced anyway.
 *   - On a true conflict (412 / version-mismatch) we bail silently.
 *     The user resolves explicitly via Settings → "Pull/Push" —
 *     auto-sync never decides for them.
 */

import { useCallback, useEffect, useRef } from 'react';
import { useAccount } from '../AccountContext';
import { useAppData } from '../AppDataContext';
import type { AppData } from '../model';
import { shapeOfData, withoutDeviceFields, withoutLockedBodySignatures } from '../model';
import { collectReferencedAttachmentIds } from './richTextAttachmentIndex';
import { parseRemoteSnapshot, snapshotParseErrorMessage } from './syncSnapshotGuard';
import { prepareForRemoteApply } from './syncApplyGuard';
import { computeLocalEtag } from './syncFingerprint';
import { getActiveBackend, subscribeActiveBackend } from './syncBackends';
import {
  describePullOutcomeForLog,
  describePushOutcomeForLog,
  publishSyncEvent,
} from './syncEvents';
import type { SyncBackend, SyncBackendId, SyncPullOutcome, SyncPushOutcome } from './syncBackends/types';
import { t } from './i18n';

const MIN_GAP_MS = 30_000;
const STARTUP_DELAY_MS = 500;
const SYNC_LOCK_NAME = 'cadence-sync';

/**
 * Serialize a sync cycle across ALL tabs/windows of this origin using the Web
 * Locks API. The in-process `inFlight` ref only guards one instance, so two PWA
 * tabs of the same workspace could otherwise run `runSyncCycle` concurrently and
 * race (double push, conflicting record writes). `ifAvailable: true` means if
 * another tab already holds the lock we simply skip this cycle rather than
 * queueing (the holder is already doing the work). Falls back to running
 * directly where the API is unavailable.
 */
async function withSyncLock(fn: () => Promise<void>): Promise<void> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks?.request) {
    await fn();
    return;
  }
  await locks.request(SYNC_LOCK_NAME, { ifAvailable: true }, async (lock) => {
    if (!lock) return; // another tab holds the lock — let it run this cycle
    await fn();
  });
}

/**
 * `computeLocalEtag` requires Web Crypto; in obscure runtimes (SSR
 * tests, very old Safari) it can throw. We catch that and return
 * empty-string, which the dirty check treats as "can't decide → just
 * pull conditionally next time". Never crash the auto-sync hook.
 */
async function safeFingerprint(data: AppData): Promise<string> {
  try {
    return await computeLocalEtag(withoutDeviceFields(data));
  } catch {
    return '';
  }
}

function publishOutcome(
  backendId: SyncBackendId | null,
  direction: 'push' | 'pull',
  outcome: SyncPullOutcome | SyncPushOutcome,
): void {
  const summary =
    direction === 'pull'
      ? describePullOutcomeForLog(outcome as SyncPullOutcome)
      : describePushOutcomeForLog(outcome as SyncPushOutcome);
  publishSyncEvent({
    kind: summary.kind,
    backendId,
    text: summary.text,
    code: summary.code,
  });
}

/**
 * Core auto-sync algorithm extracted as a pure-ish function so it can
 * be tested without rendering a React tree. The hook below is a thin
 * wrapper that wires it to refs + timers + event listeners.
 *
 * Returns the next action taken — useful as a return value for tests
 * (assertions read this rather than scanning published events).
 */
export type SyncCycleAction =
  | 'no-op'
  | 'baseline-pulled'
  | 'baseline-seeded'
  | 'pulled'
  | 'pushed'
  | 'not-modified'
  | 'pull-error'
  | 'push-error'
  | 'corrupt-remote'
  | 'unsupported-remote'
  | 'local-changed-during-pull'
  | 'empty-remote-skipped'
  | 'remote-without-notes-skipped'
  /** The workspace refused the remote copy (sealed for a sign-out, or the hook is gone); the record stays. */
  | 'apply-skipped';

/**
 * One-shot-per-session guard so the cloud "images aren't synced" notice
 * doesn't repeat every 30s cycle. Exposed reset is test-only.
 */
let cloudAttachmentNoticeShown = false;
export function __resetCloudAttachmentNotice(): void {
  cloudAttachmentNoticeShown = false;
}

async function maybeSyncAttachments(
  backend: SyncBackend,
  data: AppData,
  userId: string | undefined,
  action: SyncCycleAction,
): Promise<void> {
  if (!userId) return;
  const successful =
    action === 'pushed' ||
    action === 'pulled' ||
    action === 'baseline-pulled' ||
    action === 'baseline-seeded';
  if (!successful) return;

  // Cloud backends (Google Drive) sync the encrypted JSON snapshot but NOT
  // the image sidecars. Rather than silently leaving a second device with
  // broken images — or a Drive-only user thinking their backup is complete —
  // we surface this once per session when the workspace actually references
  // images, and point at the portable ZIP backup (which DOES include images).
  // Data is never lost on the source device; this is a transparency guard.
  if (backend.id === 'gdrive' && !cloudAttachmentNoticeShown) {
    if (collectReferencedAttachmentIds(data).length > 0) {
      cloudAttachmentNoticeShown = true;
      publishSyncEvent({
        kind: 'info',
        backendId: backend.id,
        code: 'attachments-not-synced',
        text: t(
          'Google Drive sync covers your text and structure, but note images and files are not uploaded. Use Settings → portable backup (ZIP) to keep a complete copy that includes them.',
        ),
      });
    }
  }
}

/**
 * Counts "real" user content to decide whether a remote snapshot is materially
 * empty before letting it overwrite a populated local workspace — never to gate
 * normal syncs.
 *
 * Built on `shapeOfData` so the "default scaffold doesn't count" conventions
 * live in ONE place: `shapeOfData.total` already subtracts the auto-seeded
 * "My first team" and excludes the `__self__` / `__leader__` / `__skiplevel__`
 * people. We then
 * subtract `todoGroups` because `normalizeData` always seeds a default group,
 * so its presence is not a signal of actual user data. Deriving from
 * `shapeOfData` (rather than re-summing here) means the empty-remote guard
 * can't silently drift from the integrity-banner heuristic if the seeding
 * rules ever change.
 */
function materialContentCount(d: AppData): number {
  const s = shapeOfData(d);
  return Math.max(0, s.total - s.todoGroups);
}

/**
 * Carry forward locally-delivered reminder ids when adopting a remote snapshot.
 *
 * `notifiedReminderIds` is an id-less de-dupe set: a reminder whose id is in it
 * has already fired and must not fire again. A pull does a whole-snapshot
 * REPLACE, so without this union the local set is discarded and every reminder
 * this device already delivered (but the remote hadn't yet) would re-fire after
 * the pull. Unioning is safe and idempotent.
 */
function unionNotifiedReminderIds(remote: AppData, local: AppData): AppData {
  const localIds = local.notifiedReminderIds ?? [];
  if (localIds.length === 0) return remote;
  const remoteIds = remote.notifiedReminderIds ?? [];
  const merged = new Set<string>([...remoteIds, ...localIds]);
  if (merged.size === remoteIds.length) return remote;
  return { ...remote, notifiedReminderIds: [...merged] };
}

export async function runSyncCycle(args: {
  backend: SyncBackend;
  localData: AppData;
  getLocalData?: () => AppData;
  /**
   * Replace the local workspace with the remote copy. Returns false when it was not applied: the sync
   * record must then stay as it is, or the next cycle would treat the unchanged local copy as a newer
   * edit and push it over the remote.
   */
  applyRemote: (data: AppData) => boolean;
  flushLocal?: () => Promise<void>;
  /**
   * True while local writes are refused. Checked immediately before every push and before the
   * remote copy is applied: a block that appears after `flushLocal` returned (for example while the
   * editor buffers are committed) must stop the cycle, because the apply clears the block and
   * writes, and a push would copy a workspace that is not what is on disk.
   */
  isBlocked?: () => boolean;
  userId?: string;
}): Promise<SyncCycleAction> {
  const { backend, localData, applyRemote, userId } = args;
  const assertWritable = () => {
    if (args.isBlocked?.()) throw new Error('Sync paused: this workspace is not being saved.');
  };
  const getLocal = args.getLocalData ?? (() => localData);
  const flushLocal = args.flushLocal ?? (async () => {});
  const record = backend.getRecord();
  const backendId = backend.id;

  async function applyRemoteIfLocalStable(
    remote: AppData,
    baselineFp: string,
    remoteHasNotes: boolean,
  ): Promise<SyncCycleAction | null> {
    const fpBefore = await safeFingerprint(getLocal());
    await flushLocal();
    await prepareForRemoteApply();
    const fpAfter = await safeFingerprint(getLocal());
    // Two windows can dirty local state between "decide to pull" and "apply":
    //   1. the network pull itself (caught by comparing against `baselineFp`,
    //      the fingerprint captured BEFORE backend.pull()), and
    //   2. the flush / editor-commit step (caught by fpBefore vs fpAfter).
    // Either one means the user has edits the remote would clobber, so we bail
    // and let the next cycle push instead. Without the `baselineFp` check,
    // edits made during a slow (multi-second) pull were silently overwritten.
    const changedDuringFlush = !!fpBefore && fpAfter !== fpBefore;
    const changedDuringPull = !!baselineFp && fpAfter !== baselineFp;
    if (changedDuringFlush || changedDuringPull) {
      publishSyncEvent({
        kind: 'info',
        backendId,
        code: 'local-edits',
        text: t('Skipped remote pull — you have unsaved local changes.'),
      });
      return 'local-changed-during-pull';
    }
    // Data-loss guard: a snapshot with no `notes` list was written by a build
    // that does not know notes (its saves drop them). Replacing this device's
    // notes with that would delete documents, so keep them and ask for an update.
    if (!remoteHasNotes && getLocal().notes.length > 0) {
      publishSyncEvent({
        kind: 'error',
        backendId,
        code: 'remote-without-notes',
        text:
          t('Skipped sync — the remote copy comes from an older Cadence version that has no notes. Update Cadence on that device so your notes are not lost.'),
      });
      return 'remote-without-notes-skipped';
    }
    // Data-loss guard: never let a structurally-valid but materially-empty
    // remote snapshot wipe a local workspace that still has real content.
    // `parseRemoteSnapshot` only checks shape, so `{ teams: [] }` (or any
    // all-empty payload) passes it. If a buggy/old peer pushed such a snapshot,
    // applying it here would erase the user's notes/todos/people. We refuse and
    // surface an error; the user resolves explicitly via Settings → Pull/Push.
    if (materialContentCount(remote) === 0 && materialContentCount(getLocal()) > 0) {
      publishSyncEvent({
        kind: 'error',
        backendId,
        code: 'empty-remote',
        text:
          t('Skipped sync — the remote snapshot is empty but this device still has data. Resolve in Settings before syncing.'),
      });
      return 'empty-remote-skipped';
    }
    assertWritable();
    const next = unionNotifiedReminderIds(withoutDeviceFields(remote), getLocal());
    const { agentAccessStamp } = getLocal();
    if (!applyRemote(agentAccessStamp === undefined ? next : { ...next, agentAccessStamp })) return 'apply-skipped';
    // The callers record the remote copy as this device's baseline next. Confirm it is on disk first
    // (the apply only queues its write): otherwise a failed write or a quit would leave the old local
    // copy on disk under a record that says it matches the remote, and the next session would push it
    // over the remote. A failed write rejects here and the record stays as it was.
    await flushLocal();
    return null;
  }

  if (!record?.localFingerprint) {
    // Kick off the network pull synchronously so callers (and tests) observe
    // backend.pull() immediately, then capture the pre-pull fingerprint while
    // the request is in flight. This lets us detect edits made during the pull
    // without delaying the request itself.
    const pullPromise = backend.pull();
    const prePullFp = await safeFingerprint(getLocal());
    const pullOutcome = await pullPromise;
    if (pullOutcome.kind === 'ok') {
      const parsed = parseRemoteSnapshot(pullOutcome.data);
      if (parsed.kind !== 'ok') {
        publishSyncEvent({
          kind: 'error',
          backendId,
          code: parsed.kind === 'unsupported-version' ? 'unsupported-version' : 'corrupt',
          text: snapshotParseErrorMessage(parsed),
        });
        return parsed.kind === 'unsupported-version' ? 'unsupported-remote' : 'corrupt-remote';
      }
      const blocked = await applyRemoteIfLocalStable(parsed.data, prePullFp, parsed.hasNotesCollection);
      if (blocked) return blocked;
      const fp = await safeFingerprint(parsed.data);
      backend.setRecord({
        etag: pullOutcome.etag,
        localFingerprint: fp,
        lastSyncedAt: new Date().toISOString(),
      });
      publishSyncEvent({ kind: 'success', backendId, text: t('Synced baseline from remote.') });
      await maybeSyncAttachments(backend, parsed.data, userId, 'baseline-pulled');
      return 'baseline-pulled';
    }
    if (pullOutcome.kind === 'corrupt') {
      // Remote is a Cadence snapshot that failed auth/decrypt. Never seed over
      // it — that would destroy a (possibly recoverable) backup.
      publishSyncEvent({
        kind: 'error',
        backendId,
        code: 'corrupt',
        text: t('Remote snapshot is damaged. Resolve in Settings before syncing.'),
      });
      return 'corrupt-remote';
    }
    if (pullOutcome.kind === 'no-snapshot') {
      // Flush so the very first seeded snapshot includes any unsaved editing.
      await flushLocal();
      const freshLocal = getLocal();
      assertWritable();
      const pushOutcome = await backend.push(withoutDeviceFields(withoutLockedBodySignatures(freshLocal)));
      if (pushOutcome.kind === 'ok') {
        const fp = await safeFingerprint(freshLocal);
        backend.setRecord({
          etag: pushOutcome.etag,
          localFingerprint: fp,
          lastSyncedAt: new Date().toISOString(),
        });
        publishSyncEvent({ kind: 'success', backendId, text: t('Seeded remote with current workspace.') });
        await maybeSyncAttachments(backend, freshLocal, userId, 'baseline-seeded');
        return 'baseline-seeded';
      }
      publishOutcome(backendId, 'push', pushOutcome);
      return 'push-error';
    }
    publishOutcome(backendId, 'pull', pullOutcome);
    return 'pull-error';
  }

  // Flush editor/debounce buffers BEFORE measuring dirtiness or pushing, so a
  // half-typed note is included in the pushed snapshot and is not mistakenly
  // recorded as the "clean" baseline afterwards (which would strand it locally).
  await flushLocal();
  const freshLocal = getLocal();
  const currentFingerprint = await safeFingerprint(freshLocal);

  if (currentFingerprint && currentFingerprint !== record.localFingerprint) {
    assertWritable();
    const pushOutcome = await backend.push(withoutDeviceFields(withoutLockedBodySignatures(freshLocal)), record.etag);
    if (pushOutcome.kind === 'ok') {
      backend.setRecord({
        etag: pushOutcome.etag,
        localFingerprint: currentFingerprint,
        lastSyncedAt: new Date().toISOString(),
      });
      await maybeSyncAttachments(backend, freshLocal, userId, 'pushed');
      return 'pushed';
    }
    publishOutcome(backendId, 'push', pushOutcome);
    return 'push-error';
  }

  const pullOutcome = await backend.pull(record.etag);
  if (pullOutcome.kind === 'ok') {
    const parsed = parseRemoteSnapshot(pullOutcome.data);
    if (parsed.kind !== 'ok') {
      publishSyncEvent({
        kind: 'error',
        backendId,
        code: parsed.kind === 'unsupported-version' ? 'unsupported-version' : 'corrupt',
        text: snapshotParseErrorMessage(parsed),
      });
      return parsed.kind === 'unsupported-version' ? 'unsupported-remote' : 'corrupt-remote';
    }
    const blocked = await applyRemoteIfLocalStable(parsed.data, currentFingerprint, parsed.hasNotesCollection);
    if (blocked) return blocked;
    const fp = await safeFingerprint(parsed.data);
    backend.setRecord({
      etag: pullOutcome.etag,
      localFingerprint: fp,
      lastSyncedAt: new Date().toISOString(),
    });
    await maybeSyncAttachments(backend, parsed.data, userId, 'pulled');
    return 'pulled';
  }
  if (pullOutcome.kind === 'not-modified') {
    backend.setRecord({
      etag: record.etag,
      localFingerprint: record.localFingerprint,
      lastSyncedAt: new Date().toISOString(),
    });
    return 'not-modified';
  }
  if (pullOutcome.kind === 'corrupt') {
    publishOutcome(backendId, 'pull', pullOutcome);
    return 'corrupt-remote';
  }
  publishOutcome(backendId, 'pull', pullOutcome);
  return 'pull-error';
}

export type UseSyncAutoSyncOptions = {
  /**
   * Hook is rendered unconditionally for hook-order stability, but the
   * background polling timer + listeners are skipped entirely when this
   * flag is false. Enterprise policy uses this to keep sync code paths
   * dormant on locked-down devices.
   */
  enabled?: boolean;
};

export function useSyncAutoSync(opts: UseSyncAutoSyncOptions = {}) {
  const enabled = opts.enabled !== false;
  const { user } = useAccount();
  const { replaceAll, data, flushPendingSave, isPersistBlocked } = useAppData();

  // Mirror the latest `data` and `backend` into refs so the effect
  // doesn't tear down its listeners every time either changes. The
  // effect runs ONCE on mount and listens for backend swaps via
  // `subscribeActiveBackend`.
  const dataRef = useRef<AppData>(data);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const backendRef = useRef<SyncBackend | null>(null);
  if (backendRef.current === null) backendRef.current = getActiveBackend();

  const userIdRef = useRef(user?.id);
  useEffect(() => {
    userIdRef.current = user?.id;
  }, [user?.id]);

  const lastAttemptAt = useRef(0);
  const inFlight = useRef(false);

  // While writes are refused the workspace in memory may not match disk (the load
  // failed, or another writer got there first). Sync must neither push it nor
  // replace what is on disk with a remote copy, so every step that precedes a
  // push or an apply checks this explicitly instead of relying on the flush.
  const isPersistBlockedRef = useRef(isPersistBlocked);
  isPersistBlockedRef.current = isPersistBlocked;
  const flushLocal = useCallback(async () => {
    const stopIfBlocked = () => {
      if (isPersistBlockedRef.current()) {
        throw new Error('Sync paused: this workspace is not being saved.');
      }
    };
    stopIfBlocked();
    await flushPendingSave();
    stopIfBlocked();
  }, [flushPendingSave]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const runSync = async (force: boolean) => {
      if (cancelled || inFlight.current) return;
      const backend = backendRef.current;
      if (!backend) return;
      const now = Date.now();
      if (!force && now - lastAttemptAt.current < MIN_GAP_MS) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (isPersistBlockedRef.current()) return;

      inFlight.current = true;
      lastAttemptAt.current = now;
      try {
        await withSyncLock(async () => {
          await runSyncCycle({
            backend,
            localData: dataRef.current,
            getLocalData: () => dataRef.current,
            flushLocal,
            isBlocked: () => isPersistBlockedRef.current(),
            applyRemote: (next) => !cancelled && replaceAll(next),
            userId: userIdRef.current,
          });
        });
      } catch (err) {
        // A failed local flush stops the cycle before anything is pulled or pushed.
        console.warn('[cadence] sync cycle stopped', err);
      } finally {
        if (!cancelled) inFlight.current = false;
      }
    };

    const startupTimer = window.setTimeout(() => {
      void runSync(true);
    }, STARTUP_DELAY_MS);

    const onFocus = () => void runSync(false);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void runSync(false);
    };
    const onOnline = () => void runSync(true);

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);

    // React to the user flipping the active backend in Settings (e.g.
    // signed into Drive). We swap the backend ref and force an
    // immediate sync so the new backend pulls a baseline.
    const unsubscribe = subscribeActiveBackend(() => {
      backendRef.current = getActiveBackend();
      // Reset the rate-limit so the user sees an immediate response
      // after toggling provider.
      lastAttemptAt.current = 0;
      void runSync(true);
    });

    return () => {
      cancelled = true;
      window.clearTimeout(startupTimer);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      unsubscribe();
    };
  }, [replaceAll, enabled, flushLocal]);
}
