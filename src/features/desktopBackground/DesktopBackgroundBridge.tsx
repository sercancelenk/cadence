import { useEffect, useMemo, useRef } from 'react';
import { useSession } from '../../providers/AuthContext';
import { useAppDataActions, useAppDataSelector, usePersistStatus } from '../../providers/AppDataContext';
import { readQuickAddLastListId } from '../../lib/quickAddTarget';
import type { AppData } from '../../model';
import type { TrayFocusItem } from '../../vite-env';
import { buildTrayFocusSummary, trayFocusSummaryKey } from './trayFocusSummary';
import {
  applyQuickCapture,
  parseQuickCaptureRequest,
  quickCaptureRequestId,
  type QuickCaptureError,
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

/**
 * Answers quick capture requests from main. It listens only while the app is unlocked and the
 * workspace has loaded: the preload tells main whether this window listens, so main can hold a
 * request (or refuse it) instead of sending it to a window that cannot create anything. A request
 * that still lands at a bad moment is refused, never half-applied.
 */
function useQuickCaptureBridge(phaseOpen: boolean, ready: boolean): void {
  const { addNote, patchNote, addTodoItem, getLatestSnapshot, isPersistBlocked } = useAppDataActions();
  const state = useRef({ phaseOpen, ready, addNote, patchNote, addTodoItem, getLatestSnapshot, isPersistBlocked });
  state.current = { phaseOpen, ready, addNote, patchNote, addTodoItem, getLatestSnapshot, isPersistBlocked };

  const canCreate = phaseOpen && ready;

  useEffect(() => {
    if (!canCreate) return;
    const subscribe = window.cadence?.onQuickCaptureCreate;
    if (!subscribe) return;
    let alive = true;

    const reply = (requestId: string, ok: boolean, error?: QuickCaptureError) => {
      window.cadence?.quickCaptureResult?.(error ? { requestId, ok, error } : { requestId, ok });
    };

    const handle = async (raw: unknown) => {
      const request = parseQuickCaptureRequest(raw);
      if (!request) {
        const id = quickCaptureRequestId(raw);
        if (id) reply(id, false, 'invalid');
        return;
      }
      if (!state.current.phaseOpen) return reply(request.requestId, false, 'locked');
      if (!state.current.ready) return reply(request.requestId, false, 'not-ready');
      let toBodyFields;
      try {
        ({ plainTextToBodyFields: toBodyFields } = await import('./quickCaptureBody'));
      } catch {
        return reply(request.requestId, false, 'failed');
      }
      // The app may have locked, or this account signed out, while the module loaded.
      const s = state.current;
      if (!s.phaseOpen) return reply(request.requestId, false, 'locked');
      if (!alive || !s.ready) return reply(request.requestId, false, 'not-ready');
      let outcome;
      try {
        outcome = applyQuickCapture(request, {
          addNote: () => s.addNote(),
          patchNote: (id, patch) => s.patchNote(id, patch),
          addTodoItem: (groupId, title, extras) => s.addTodoItem(groupId, title, extras),
          getLatestSnapshot: s.getLatestSnapshot,
          isPersistBlocked: s.isPersistBlocked,
          readStoredGroupId: readQuickAddLastListId,
          toBodyFields,
        });
      } catch {
        return reply(request.requestId, false, 'failed');
      }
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
  const focusItems = useMemo(() => buildTrayFocusSummary(todoItems), [todoItems]);
  const open = phase === 'open';

  useTrayFocusSummarySync(open && ready, focusItems);
  useQuickCaptureBridge(open, ready);
  return null;
}
