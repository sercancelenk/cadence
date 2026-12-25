import { useEffect } from 'react';
import { hasWorkspaceToFlush } from '../lib/pendingSaveFlush';

/**
 * Answers main's question before a quit on the screens that have no workspace (sign in, sign up, reset password),
 * where `AppDataProvider` is not there to do it. Without an answer every quit from them waited its full 8 seconds.
 */
export function useAnswerQuitSave(): void {
  useEffect(() => {
    const off = window.cadence?.onRequestFlush?.(() => {
      if (!hasWorkspaceToFlush()) window.cadence?.notifyFlushDone?.({ saved: true });
    });
    window.cadence?.notifyFlushReady?.(true);
    return () => {
      window.cadence?.notifyFlushReady?.(false);
      off?.();
    };
  }, []);
}
