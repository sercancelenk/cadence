import { useEffect, useRef } from 'react';

/**
 * Lands typing on disk when the user moves to another note or leaves the notes
 * view. Typing is written on a slow interval; this is the "does not wait"
 * half of that contract.
 *
 * No ordering against the outgoing editor's unmount is assumed. When the whole
 * page unmounts, this cleanup can run before the editor's own unmount cleanup
 * (parent before child). That is fine either way: the flush starts the
 * before-flush hooks synchronously (the first editor hook runs while the editor
 * is still registered), the editor's own unmount cleanup hands its buffer to
 * AppData synchronously in the same commit, and the flush reads what is
 * pending only after its awaits. So the last debounced keystrokes are part of
 * the write. This holds for plain notes; a locked note's body reaches AppData
 * only after async encryption in `useNotesEditor`, which this reasoning does
 * not cover. The flush only writes when an edit is actually pending.
 */
export function useFlushOnNoteSwitch(
  selectedId: string | null | undefined,
  flushIfPending: () => Promise<void>,
): void {
  const flushRef = useRef(flushIfPending);
  flushRef.current = flushIfPending;

  const run = () => {
    void flushRef.current().catch((err: unknown) => {
      console.error('[cadence] flush on note switch failed', err);
    });
  };

  const previousId = useRef(selectedId);
  useEffect(() => {
    if (previousId.current === selectedId) return;
    previousId.current = selectedId;
    run();
  }, [selectedId]);

  useEffect(() => run, []);
}
