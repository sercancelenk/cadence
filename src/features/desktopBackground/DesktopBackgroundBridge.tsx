import { useEffect, useMemo, useRef } from 'react';
import { useSession } from '../../providers/AuthContext';
import { useAppDataActions, useAppDataSelector, usePersistStatus } from '../../providers/AppDataContext';
import { readQuickAddLastListId } from '../../lib/quickAddTarget';
import type { AppData } from '../../model';
import type { TrayFocusItem } from '../../vite-env';
import { agentWritesHeld } from '../../lib/agentAccess/hold';
import { buildTrayFocusSummary, trayFocusSummaryKey } from './trayFocusSummary';
import {
  applyQuickCapture,
  createCaptureLedger,
  parseQuickCaptureRequest,
  quickCaptureRequestId,
  type QuickCaptureError,
  type QuickCaptureOutcome,
} from './quickCapture';

export const TRAY_FOCUS_DEBOUNCE_MS = 500;
const EMPTY_KEY = trayFocusSummaryKey([]);

/**
 * Keeps main's copy of the Today focus rows (macOS menu bar menu) in step with the workspace.
 * While `active` it sends the rows after they settle for {@link TRAY_FOCUS_DEBOUNCE_MS}, skipping
 * a send main already has; when it stops being active, and on unmount (sign-out, account switch),
 * it sends `[]` at once so no task title stays in the menu.
 */
export function useTrayFocusSummarySync(active: boolean, items: TrayFocusItem[]): void {
  const lastSentKey = useRef<string | null>(null);

  useEffect(() => {
    const send = window.cadence?.setTrayFocusSummary;
    if (!send) return;
    if (!active) {
      if (lastSentKey.current !== EMPTY_KEY) {
        send([]);
        lastSentKey.current = EMPTY_KEY;
      }
      return;
    }
    const key = trayFocusSummaryKey(items);
    if (key === lastSentKey.current) return;
    const timer = window.setTimeout(() => {
      send(items);
      lastSentKey.current = key;
    }, TRAY_FOCUS_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [active, items]);

  useEffect(
    () => () => {
      window.cadence?.setTrayFocusSummary?.([]);
    },
    [],
  );
}

const selectTodoItems = (d: AppData) => d.todoItems;
const selectHasNotesLock = (d: AppData) => !!d.notesLock;

/**
 * Tells main whether this account's notes are encrypted, so the quick capture window can say a new note
 * is added unlocked (as Quick add does). A yes/no only; false when inactive and on unmount.
 */
export function useQuickCaptureNotesEncryptedSync(active: boolean, encrypted: boolean): void {
  useEffect(() => {
    window.cadence?.setQuickCaptureNotesEncrypted?.(active && encrypted);
  }, [active, encrypted]);
  useEffect(
    () => () => {
      window.cadence?.setQuickCaptureNotesEncrypted?.(false);
    },
    [],
  );
}

/**
 * Answers quick capture requests from main. It listens only while the app is unlocked and the
 * workspace has loaded: the preload tells main whether this window listens, so main can hold a
 * request (or refuse it) instead of sending it to a window that cannot create anything. A request
 * that still lands at a bad moment is refused, never half-applied.
 *
 * A capture id already created here is answered ok without creating it again (main may have given up
 * waiting and the quick capture window retries the same text). The ledger lives as long as this hook,
 * which mounts once per signed-in account (App.tsx keys AppDataProvider by user id), and survives a lock.
 * After a reload the ledger is new; the created note or task carries the capture id (`quickCaptureId`),
 * so a retry finds it in the loaded workspace and creates nothing.
 */
function useQuickCaptureBridge(phaseOpen: boolean, ready: boolean): void {
  const { addNote, patchNote, addTodoItem, getLatestSnapshot, isPersistBlocked } = useAppDataActions();
  const state = useRef({ phaseOpen, ready, addNote, patchNote, addTodoItem, getLatestSnapshot, isPersistBlocked });
  state.current = { phaseOpen, ready, addNote, patchNote, addTodoItem, getLatestSnapshot, isPersistBlocked };
  const ledger = useRef<ReturnType<typeof createCaptureLedger> | null>(null);
  if (!ledger.current) ledger.current = createCaptureLedger();

  const canCreate = phaseOpen && ready;

  useEffect(() => {
    if (!canCreate) return;
    const subscribe = window.cadence?.onQuickCaptureCreate;
    if (!subscribe) return;
    let alive = true;

    const reply = (requestId: string, ok: boolean, error?: QuickCaptureError) => {
      window.cadence?.quickCaptureResult?.(error ? { requestId, ok, error } : { requestId, ok });
    };

    const create = async (request: NonNullable<ReturnType<typeof parseQuickCaptureRequest>>): Promise<QuickCaptureOutcome> => {
      if (!state.current.phaseOpen) return { ok: false, error: 'locked' };
      if (!state.current.ready) return { ok: false, error: 'not-ready' };
      let toBodyFields;
      try {
        ({ plainTextToBodyFields: toBodyFields } = await import('./quickCaptureBody'));
      } catch {
        return { ok: false, error: 'failed' };
      }
      // The app may have locked, or this account signed out, while the module loaded.
      const s = state.current;
      if (!s.phaseOpen) return { ok: false, error: 'locked' };
      if (!alive || !s.ready || agentWritesHeld()) return { ok: false, error: 'not-ready' };
      try {
        return applyQuickCapture(request, {
          addNote: () => s.addNote(),
          patchNote: (id, patch) => s.patchNote(id, patch),
          addTodoItem: (groupId, title, extras) => s.addTodoItem(groupId, title, extras),
          getLatestSnapshot: s.getLatestSnapshot,
          isPersistBlocked: s.isPersistBlocked,
          readStoredGroupId: readQuickAddLastListId,
          toBodyFields,
        });
      } catch {
        return { ok: false, error: 'failed' };
      }
    };

    const handle = async (raw: unknown) => {
      const request = parseQuickCaptureRequest(raw);
      if (!request) {
        const id = quickCaptureRequestId(raw);
        if (id) reply(id, false, 'invalid');
        return;
      }
      const outcome = await ledger.current!.run(request.captureId, () => create(request));
      if (outcome.ok) reply(request.requestId, true);
      else reply(request.requestId, false, outcome.error);
    };

    const unsubscribe = subscribe((raw) => {
      void handle(raw);
    });
    return () => {
      alive = false;
      unsubscribe?.();
    };
  }, [canCreate]);
}

/**
 * Desktop background bridge (menu bar focus rows + quick capture). Renders nothing; a no-op in the
 * web build and in desktop builds whose preload lacks these calls.
 */
export function DesktopBackgroundBridge() {
  const { phase } = useSession();
  const { ready } = usePersistStatus();
  const todoItems = useAppDataSelector(selectTodoItems);
  const hasNotesLock = useAppDataSelector(selectHasNotesLock) === true;
  const focusItems = useMemo(() => buildTrayFocusSummary(todoItems), [todoItems]);
  const open = phase === 'open';

  useTrayFocusSummarySync(open && ready, focusItems);
  useQuickCaptureBridge(open, ready);
  useQuickCaptureNotesEncryptedSync(open && ready, hasNotesLock);
  return null;
}
