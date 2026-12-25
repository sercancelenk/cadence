import { useEffect, useState } from 'react';
import { useAppDataActions } from '../AppDataContext';
import { describeRestoreOutcome } from '../lib/backupOutcome';
import { trackUserOperation } from '../lib/pendingSaveFlush';
import type { UnfinishedImport } from '../vite-env';
import { useConfirm } from './ui/ConfirmProvider';
import { useToast } from './ui/Toast';
import { IcAlertTriangle } from './icons';

/**
 * Desktop only. An import or restore that was cut off (Cadence was closed, the computer lost power) has the notes in but
 * maybe not everything they show. This offers to bring in the rest; what was added since stays (electron/importJournal.cjs).
 */
export function UnfinishedImportBanner() {
  const [left, setLeft] = useState<UnfinishedImport[]>([]);

  useEffect(() => {
    let gone = false;
    void window.cadence?.backupImportUnfinished?.().then(
      (r) => {
        if (!gone) setLeft(r.imports);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, []);

  const current = left[0];
  if (!current) return null;
  const done = () => setLeft((all) => all.filter((x) => x.id !== current.id));
  return <Offer key={current.id} current={current} done={done} later={() => setLeft([])} />;
}

function Offer({ current, done, later }: { current: UnfinishedImport; done: () => void; later: () => void }) {
  const { syncFromDisk } = useAppDataActions();
  const { confirm } = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const restore = current.kind === 'snapshot';

  const finish = async () => {
    setBusy(true);
    try {
      const call = window.cadence!.backupImportFinish!;
      let r = await trackUserOperation(() => call({ id: current.id }));
      if (!r.ok && r.reason === 'file') {
        const choose = await confirm({
          title: `Where is ${current.name}?`,
          description: `${r.error ?? ''} Choose the same backup, or a copy of it. Your notes and tasks stay as they are.`.trim(),
          confirmLabel: 'Choose…',
        });
        if (!choose) return;
        r = await call({ id: current.id, choose: true });
      }
      if (r.canceled) return;
      if (!r.ok) {
        toast.showError(restore ? 'The restore was not finished' : 'The import was not finished', r.error);
        return;
      }
      done();
      const { detail, incomplete } = describeRestoreOutcome(r, restore ? 'restore' : 'import');
      if (incomplete) toast.showWarning('Finished, but incomplete', detail);
      else toast.showSuccess(restore ? 'Restore finished' : 'Import finished', detail);
      // Images that were missing a moment ago are looked for again.
      await syncFromDisk();
    } catch (err) {
      toast.showError('That did not work', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const forget = async () => {
    const sure = await confirm({
      title: 'Leave it as it is?',
      description: 'Cadence stops offering to finish it. What is missing stays missing; the backup itself is not changed.',
      confirmLabel: 'Leave it',
    });
    if (!sure) return;
    const r = await window.cadence?.backupImportForget?.({ id: current.id });
    if (r?.ok) done();
  };

  return (
    <div role="status" className="data-integrity-banner">
      <span className="data-integrity-banner__icon" aria-hidden>
        <IcAlertTriangle size={16} />
      </span>
      <div className="data-integrity-banner__text">
        <strong>{restore ? 'Restoring a snapshot was cut off.' : `Importing ${current.name} was cut off.`}</strong>{' '}
        <span className="data-integrity-banner__detail">
          Your notes and tasks are in. Some images, files or older versions may still be missing.
        </span>
      </div>
      <div className="data-integrity-banner__actions">
        <button type="button" className="data-integrity-banner__btn data-integrity-banner__btn--primary" disabled={busy} onClick={() => void finish()}>
          {busy ? 'Finishing…' : restore ? 'Finish the restore' : 'Finish the import'}
        </button>
        <button type="button" className="data-integrity-banner__btn" disabled={busy} title="Ask again the next time Cadence opens" onClick={later}>
          Later
        </button>
        <button type="button" className="data-integrity-banner__btn" disabled={busy} onClick={() => void forget()}>
          Leave it
        </button>
      </div>
    </div>
  );
}
