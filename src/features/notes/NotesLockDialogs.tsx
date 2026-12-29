import { IcLock } from '../../components/icons';
import { AppModalActions } from '../../components/ui/AppModal';
import type { Note } from '../../model';
import type { AppData } from '../../model';
import { NotesDialog } from './NotesDialog';
import type { useNotesLock } from './useNotesLock';
import { MIN_NOTES_PASSPHRASE_LENGTH } from './noteLockTypes';
import { t, tx } from '../../lib/i18n';
import {
  unlockDialogBody,
  unlockDialogButton,
  unlockDialogTitle,
} from './notesUiUtils';

export type NotesLockDialogsProps = {
  notes: Note[];
  data: AppData;
  lock: ReturnType<typeof useNotesLock>;
};

export function NotesLockDialogs({ notes, data, lock }: NotesLockDialogsProps) {
  const {
    busy,
    setupOpen,
    setSetupOpen,
    unlockOpen,
    setUnlockOpen,
    pendingIntent,
    setPendingIntent,
    confirmRemoveId,
    setConfirmRemoveId,
    confirmDisableLock,
    setConfirmDisableLock,
    setupPw1,
    setSetupPw1,
    setupPw2,
    setSetupPw2,
    setupEnableRecovery,
    setSetupEnableRecovery,
    setupAccountPw,
    setSetupAccountPw,
    unlockPw,
    setUnlockPw,
    setupErr,
    setSetupErr,
    unlockErr,
    setUnlockErr,
    disableErr,
    setDisableErr,
    forceResetOpen,
    setForceResetOpen,
    forceResetInput,
    setForceResetInput,
    recoverOpen,
    setRecoverOpen,
    recoverPw,
    setRecoverPw,
    recoverErr,
    setRecoverErr,
    addRecoveryOpen,
    setAddRecoveryOpen,
    addRecoveryNotesPw,
    setAddRecoveryNotesPw,
    addRecoveryAccountPw,
    setAddRecoveryAccountPw,
    addRecoveryErr,
    setAddRecoveryErr,
    submitSetup,
    submitUnlock,
    submitRecover,
    submitAddRecovery,
    forceReset,
    confirmDelete,
    confirmDisableLockAction,
    FORCE_RESET_PHRASE,
  } = lock;

  return (
    <>
      {setupOpen ? (
        <NotesDialog
          title={t('Set a Notes passphrase')}
          icon={<IcLock size={18} />}
          onClose={() => {
            setSetupOpen(false);
            setPendingIntent(null);
            setSetupPw1('');
            setSetupPw2('');
            setSetupAccountPw('');
            setSetupErr(null);
          }}
          footer={
            <div className="notes-dialog__footer-actions">
              {setupErr ? <p className="text-error notes-dialog__footer-error">{setupErr}</p> : null}
              <AppModalActions
                onCancel={() => {
                  setSetupOpen(false);
                  setPendingIntent(null);
                  setSetupPw1('');
                  setSetupPw2('');
                  setSetupAccountPw('');
                  setSetupErr(null);
                }}
                onConfirm={() => void submitSetup()}
                confirmLabel={t('Save passphrase')}
                busy={busy}
              />
            </div>
          }
        >
          <p>
            {tx(
              "This passphrase is required to lock and unlock notes. It's <b>different from your account password</b> and is <b>never stored on disk</b> — only a verifier blob is saved, used to check whether the passphrase you type later is correct.",
              { b: (c) => <strong>{c}</strong> },
            )}
          </p>
          <label className="field">
            <span>{t('Passphrase')}</span>
            <input
              type="password"
              className="input"
              value={setupPw1}
              onChange={(e) => setSetupPw1(e.target.value)}
              autoFocus
              autoComplete="new-password"
              minLength={MIN_NOTES_PASSPHRASE_LENGTH}
            />
            <span className="muted small">
              {t('At least {n} characters — separate from your account login password.', {
                n: MIN_NOTES_PASSPHRASE_LENGTH,
              })}
            </span>
          </label>
          <label className="field">
            <span>{t('Confirm passphrase')}</span>
            <input
              type="password"
              className="input"
              value={setupPw2}
              onChange={(e) => setSetupPw2(e.target.value)}
              autoComplete="new-password"
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !setupEnableRecovery) void submitSetup();
              }}
            />
          </label>
          <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <input
              type="checkbox"
              checked={setupEnableRecovery}
              onChange={(e) => setSetupEnableRecovery(e.target.checked)}
            />
            <span>{t('Enable recovery using my account password (recommended)')}</span>
          </label>
          {setupEnableRecovery ? (
            <>
              <p style={{ fontSize: 12, opacity: 0.8 }}>
                {t(
                  "We'll wrap this passphrase with a key derived from your account password and store the encrypted blob alongside the verifier. If you forget the Notes passphrase, you can recover by entering your account password. With recovery on, either password opens your locked notes, so they are only as well protected as the weaker of the two.",
                )}
              </p>
              <label className="field">
                <span>{t('Account password')}</span>
                <input
                  type="password"
                  className="input"
                  value={setupAccountPw}
                  onChange={(e) => setSetupAccountPw(e.target.value)}
                  autoComplete="current-password"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void submitSetup();
                  }}
                />
              </label>
            </>
          ) : (
            <p className="text-warn">
              {tx('Without recovery: if you forget this passphrase, locked notes <b>cannot be recovered</b>.', { b: (c) => <strong>{c}</strong> })}
            </p>
          )}
        </NotesDialog>
      ) : null}

      {unlockOpen ? (
        <NotesDialog
          title={unlockDialogTitle(pendingIntent)}
          icon={<IcLock size={18} />}
          onClose={() => {
            setUnlockOpen(false);
            setPendingIntent(null);
            setUnlockPw('');
            setUnlockErr(null);
          }}
          footer={
            <AppModalActions
              onCancel={() => {
                setUnlockOpen(false);
                setPendingIntent(null);
                setUnlockPw('');
                setUnlockErr(null);
              }}
              onConfirm={() => void submitUnlock()}
              confirmLabel={unlockDialogButton(pendingIntent)}
              busy={busy}
            />
          }
        >
          <p>{unlockDialogBody(pendingIntent)}</p>
          <label className="field">
            <span>{t('Passphrase')}</span>
            <input
              type="password"
              className="input"
              value={unlockPw}
              onChange={(e) => setUnlockPw(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitUnlock();
              }}
              autoFocus
              autoComplete="current-password"
            />
          </label>
          {unlockErr ? <p className="text-error">{unlockErr}</p> : null}
          <p style={{ marginTop: 12, fontSize: 12 }}>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                if (data.notesLock?.recovery) {
                  setRecoverErr(null);
                  setRecoverPw('');
                  setRecoverOpen(true);
                } else {
                  setForceResetOpen(true);
                }
              }}
            >
              {t('Forgot passphrase?')}
            </button>
          </p>
        </NotesDialog>
      ) : null}

      {recoverOpen ? (
        <NotesDialog
          title={t('Recover with your account password')}
          icon={<IcLock size={18} />}
          onClose={() => {
            setRecoverOpen(false);
            setRecoverPw('');
            setRecoverErr(null);
          }}
          footer={
            <AppModalActions
              onCancel={() => {
                setRecoverOpen(false);
                setRecoverPw('');
                setRecoverErr(null);
              }}
              onConfirm={() => void submitRecover()}
              confirmLabel={t('Recover & unlock')}
              confirmDisabled={!recoverPw}
              busy={busy}
            />
          }
        >
          <p>
            {tx(
              "Enter your <b>account password</b> (the one you log in with). We'll use it to decrypt the Notes passphrase that was stored at setup time, then unlock the workspace. If these notes came from a backup of <b>another account</b>, enter that account's password; you can then tie the recovery to this account.",
              { b: (c) => <strong>{c}</strong> },
            )}
          </p>
          <label className="field">
            <span>{t('Account password')}</span>
            <input
              type="password"
              className="input"
              value={recoverPw}
              onChange={(e) => setRecoverPw(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitRecover();
              }}
              autoFocus
              autoComplete="current-password"
            />
          </label>
          {recoverErr ? <p className="text-error">{recoverErr}</p> : null}
          <p style={{ marginTop: 12, fontSize: 12 }}>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setRecoverOpen(false);
                setRecoverPw('');
                setRecoverErr(null);
                setForceResetOpen(true);
              }}
            >
              {t('Account password also lost? Delete locked notes & reset')}
            </button>
          </p>
        </NotesDialog>
      ) : null}

      {addRecoveryOpen ? (
        <NotesDialog
          title={t('Add account-password recovery')}
          icon={<IcLock size={18} />}
          onClose={() => {
            setAddRecoveryOpen(false);
            setAddRecoveryNotesPw('');
            setAddRecoveryAccountPw('');
            setAddRecoveryErr(null);
          }}
          footer={
            <AppModalActions
              onCancel={() => {
                setAddRecoveryOpen(false);
                setAddRecoveryNotesPw('');
                setAddRecoveryAccountPw('');
                setAddRecoveryErr(null);
              }}
              onConfirm={() => void submitAddRecovery()}
              confirmLabel={t('Enable recovery')}
              confirmDisabled={!addRecoveryNotesPw || !addRecoveryAccountPw}
              busy={busy}
            />
          }
        >
          <p>
            {t(
              "Add a recovery path so a forgotten Notes passphrase can be recovered using your account password. We need both the current Notes passphrase (to confirm it's you) and your account password (so the wrap actually works).",
            )}
          </p>
          <label className="field">
            <span>{t('Current Notes passphrase')}</span>
            <input
              type="password"
              className="input"
              value={addRecoveryNotesPw}
              onChange={(e) => setAddRecoveryNotesPw(e.target.value)}
              autoFocus
              autoComplete="current-password"
            />
          </label>
          <label className="field">
            <span>{t('Account password')}</span>
            <input
              type="password"
              className="input"
              value={addRecoveryAccountPw}
              onChange={(e) => setAddRecoveryAccountPw(e.target.value)}
              autoComplete="current-password"
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitAddRecovery();
              }}
            />
          </label>
          {addRecoveryErr ? <p className="text-error">{addRecoveryErr}</p> : null}
        </NotesDialog>
      ) : null}

      {forceResetOpen ? (
        <NotesDialog
          title={t('Forgot the Notes passphrase?')}
          icon={<IcLock size={18} />}
          onClose={() => {
            setForceResetOpen(false);
            setForceResetInput('');
          }}
          footer={
            <AppModalActions
              onCancel={() => {
                setForceResetOpen(false);
                setForceResetInput('');
              }}
              onConfirm={forceReset}
              confirmLabel={t('Delete locked notes & reset')}
              confirmVariant="danger"
              confirmDisabled={forceResetInput !== FORCE_RESET_PHRASE}
            />
          }
        >
          {data.notesLock?.recovery ? (
            <>
              <p>
                {tx(
                  'You may not need to delete anything: account-password recovery is on for these notes. <b>Try it first</b>; it can open your locked notes and deletes nothing.',
                  { b: (c) => <strong>{c}</strong> },
                )}
              </p>
              <p>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setForceResetOpen(false);
                    setForceResetInput('');
                    setConfirmDisableLock(false);
                    setDisableErr(null);
                    setRecoverErr(null);
                    setRecoverPw('');
                    setRecoverOpen(true);
                  }}
                >
                  {t('Recover with your account password')}
                </button>
              </p>
              <p>{t('Continue only if the account password does not open them either. We will then:')}</p>
            </>
          ) : (
            <p>
              {t(
                "There is no recovery path for the Notes passphrase — that's the whole point of at-rest encryption. If you proceed, we will:",
              )}
            </p>
          )}
          <ul>
            <li>{t("Permanently delete every note that's currently locked (ciphertext gone, unrecoverable).")}</li>
            <li>{t('Remove the workspace passphrase so you can start fresh.')}</li>
            <li>{t('Leave every plaintext note untouched.')}</li>
          </ul>
          <p className="text-warn">
            {tx('This cannot be undone. Type {phrase} below to confirm.', {
              phrase: <code>{FORCE_RESET_PHRASE}</code>,
            })}
          </p>
          <label className="field">
            <span>{t('Confirmation')}</span>
            <input
              type="text"
              className="input"
              value={forceResetInput}
              onChange={(e) => setForceResetInput(e.target.value)}
              placeholder={FORCE_RESET_PHRASE}
              autoFocus={!data.notesLock?.recovery}
            />
          </label>
        </NotesDialog>
      ) : null}

      {confirmRemoveId ? (
        <NotesDialog
          title={t('Delete note?')}
          onClose={() => setConfirmRemoveId(null)}
          footer={
            <AppModalActions
              onCancel={() => setConfirmRemoveId(null)}
              onConfirm={confirmDelete}
              confirmLabel={t('Delete')}
              confirmVariant="danger"
            />
          }
        >
          <p>
            {(() => {
              const n = notes.find((x) => x.id === confirmRemoveId);
              if (!n) return t('This note will be removed permanently.');
              return t('This note will be removed permanently. There is no undo.');
            })()}
          </p>
        </NotesDialog>
      ) : null}

      {confirmDisableLock ? (
        <NotesDialog
          title={t('Remove the Notes passphrase?')}
          icon={<IcLock size={18} />}
          onClose={() => {
            setConfirmDisableLock(false);
            setDisableErr(null);
          }}
          footer={
            <AppModalActions
              onCancel={() => {
                setConfirmDisableLock(false);
                setDisableErr(null);
              }}
              onConfirm={confirmDisableLockAction}
              confirmLabel={t('Remove passphrase')}
              confirmVariant="danger"
              busy={busy}
            />
          }
        >
          <p>
            {t(
              'This will decrypt every locked note back to plain text on disk and remove the workspace passphrase. After that, anyone who can open this file can read your notes.',
            )}
          </p>
          <p className="text-warn">
            {t('We will refuse to proceed if even one locked note fails to decrypt — your data will be left unchanged.')}
          </p>
          {disableErr ? (
            <>
              <p className="text-error">{disableErr}</p>
              <p style={{ marginTop: 12, fontSize: 12 }}>
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setForceResetOpen(true)}
                >
                  {t("Can't recover? Delete locked notes & reset")}
                </button>
              </p>
            </>
          ) : null}
        </NotesDialog>
      ) : null}
    </>
  );
}
