import { useEffect, useRef, useState, type ComponentType } from 'react';
import { IcSparkles } from '../../components/icons';
import { Button } from '../../components/ui/Button';
import { t } from '../../lib/i18n';
import type { ReleaseNote } from './releaseNotes';
import type { WhatsNewDialogProps } from './WhatsNewDialog';

type Shown = { Dialog: ComponentType<WhatsNewDialogProps>; notes: ReleaseNote[] };

/**
 * Settings > About: opens "What's new" with the versions this build carries, up to the running one (the newest ones
 * for everyone when the running version has none, as in a dev build). Opening it with the running version's notes
 * counts as seen, so the window does not open the same notes again by itself.
 */
export function WhatsNewButton({ appVersion }: { appVersion: string }) {
  const [shown, setShown] = useState<Shown | null>(null);
  // Not `disabled` meanwhile: the button would lose the focus it gets back when the dialog closes.
  const busy = useRef(false);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );

  const open = async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const [{ loadCandidates }, { notesForAbout, parseVersion, compareVersions }, { WhatsNewDialog }] = await Promise.all([
        import('./notesSource'),
        import('./releaseNotes'),
        import('./WhatsNewDialog'),
      ]);
      const notes = notesForAbout(appVersion, await loadCandidates(appVersion, null, 'about'));
      if (!alive.current) return;
      setShown({ Dialog: WhatsNewDialog, notes });
      const running = parseVersion(appVersion);
      if (running && notes.some((n) => compareVersions(n.version, appVersion) === 0)) {
        void window.cadence?.markWhatsNewSeen?.().catch(() => undefined);
      }
    } catch (err) {
      console.warn("[cadence] what's new could not be opened", err instanceof Error ? err.message : err);
    } finally {
      busy.current = false;
    }
  };

  return (
    <>
      <Button type="button" variant="secondary" icon={<IcSparkles size={17} />} onClick={() => void open()}>
        {t("What's new")}
      </Button>
      {shown ? <shown.Dialog notes={shown.notes} onClose={() => setShown(null)} /> : null}
    </>
  );
}
