import { AppModal } from '../../components/ui/AppModal';
import { t } from '../../lib/i18n';

export type UnsavedChangesDialogProps = {
  title: string;
  description: string;
  /** Hidden when nothing can be saved (e.g. the only file is read-only). */
  canSave: boolean;
  busy: boolean;
  error?: string | null;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
};

/**
 * Save / Don't save / Cancel. Escape and the backdrop are Cancel, never "Don't save": dropping text
 * takes the explicit button.
 */
export function UnsavedChangesDialog({
  title,
  description,
  canSave,
  busy,
  error,
  onSave,
  onDiscard,
  onCancel,
}: UnsavedChangesDialogProps) {
  return (
    <AppModal
      title={title}
      description={description}
      onClose={() => {
        if (!busy) onCancel();
      }}
      closeOnBackdrop={false}
      size="sm"
      className="file-mode-unsaved"
      footer={
        <div className="app-modal__actions file-mode-unsaved__actions">
          <button type="button" className="app-modal__btn-cancel" onClick={onDiscard} disabled={busy}>
            {t('Don’t save')}
          </button>
          <span className="file-mode-unsaved__spacer" />
          <button type="button" className="app-modal__btn-cancel" onClick={onCancel} disabled={busy}>
            {t('Cancel')}
          </button>
          {canSave ? (
            <button type="button" className="app-modal__btn-confirm" onClick={onSave} disabled={busy}>
              {busy ? t('Saving…') : t('Save')}
            </button>
          ) : null}
        </div>
      }
    >
      {error ? (
        <p className="file-mode-unsaved__error" role="alert">
          {error}
        </p>
      ) : null}
    </AppModal>
  );
}
