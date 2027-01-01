import { useEffect, useRef, useState, type ComponentType } from 'react';
import { usePersistStatus } from '../../providers/AppDataContext';
import { isCalmMoment, readCalmInput } from './calm';
import type { ReleaseNote } from './releaseNotes';
import type { WhatsNewDialogProps } from './WhatsNewDialog';

/** After the start has settled; the notes are only read after this, so opening the app is not slowed. */
export const START_DELAY_MS = 2_000;
/** How often a waiting dialog looks for a calm moment. */
export const POLL_MS = 1_000;

type Shown = { Dialog: ComponentType<WhatsNewDialogProps>; notes: ReleaseNote[] };

/**
 * Opens "What's new" by itself, once, after an update of the desktop app. Mounted inside the signed-in, unlocked and
 * loaded workspace, so a PIN lock, sign-in or recovery unmounts it (and it starts over after them).
 *
 * The main process says which version this device has seen (electron/updates/whatsNewMark.cjs). The version is
 * marked as seen just before the dialog opens; if that cannot be stored, nothing opens, so a device that cannot keep
 * the mark never sees the dialog at every start. Anything that fails means "nothing shown", never an error.
 * The web edition has no such bridge: nothing opens there by itself.
 */
export function WhatsNewHost() {
  const { lastSaveError, dataLossSuspicion } = usePersistStatus();
  const dataProblem = useRef(false);
  dataProblem.current = !!lastSaveError || !!dataLossSuspicion;
  const [shown, setShown] = useState<Shown | null>(null);

  useEffect(() => {
    const api = window.cadence;
    if (!api?.getWhatsNew || !api.markWhatsNewSeen) return undefined;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastInputAt = Date.now();
    const onInput = () => {
      lastInputAt = Date.now();
    };
    const events = ['keydown', 'pointerdown', 'wheel', 'touchstart'] as const;
    for (const e of events) window.addEventListener(e, onInput, { capture: true, passive: true });
    const sleep = (ms: number) =>
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, ms);
      });

    void (async () => {
      await sleep(START_DELAY_MS);
      if (cancelled) return;
      const state = await api.getWhatsNew!();
      if (cancelled || !state?.ok) return;
      const [{ loadCandidates }, { notesToShow }, { WhatsNewDialog }] = await Promise.all([
        import('./notesSource'),
        import('./releaseNotes'),
        import('./WhatsNewDialog'),
      ]);
      const notes = notesToShow(state.version, state.seen, await loadCandidates(state.version, state.seen, 'update'));
      if (cancelled || notes.length === 0) return;
      while (!cancelled && !isCalmMoment(readCalmInput(document, lastInputAt, Date.now(), dataProblem.current))) {
        await sleep(POLL_MS);
      }
      if (cancelled) return;
      const marked = await api.markWhatsNewSeen!();
      if (cancelled || !marked?.ok) return;
      setShown({ Dialog: WhatsNewDialog, notes });
    })().catch((err: unknown) => {
      console.warn("[cadence] what's new not shown", err instanceof Error ? err.message : err);
    });

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      for (const e of events) window.removeEventListener(e, onInput, { capture: true });
    };
  }, []);

  if (!shown) return null;
  const { Dialog, notes } = shown;
  return <Dialog notes={notes} onClose={() => setShown(null)} />;
}
