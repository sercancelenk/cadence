import { AppModal } from '../../components/ui/AppModal';
import { t } from '../../lib/i18n';

export type RecoveredCopyDialogProps = {
  title: string;
  description: string;
  /** "Delete it and close", "Delete it and quit"… */
  deleteLabel: string;
  /** Hidden where the file cannot be shown (the lock screen). */
  onOpenBackups?: () => void;
  onDelete: () => void;
  onCancel: () => void;
};

/**
 * The text kept by "Load the disk version" lives only in Backups, which main deletes when the file closes.
 * Asked before that, like unsaved text. Escape and the backdrop are Cancel: deleting takes the button.
 */
export function RecoveredCopyDialog({ title, description, deleteLabel, onOpenBackups, onDelete, onCancel }: RecoveredCopyDialogProps) {
  return (
    <AppModal
      title={title}
      description={description}
      onClose={onCancel}
      closeOnBackdrop={false}
      size="sm"
      className="file-mode-unsaved"
      footer={
        <div className="app-modal__actions file-mode-unsaved__actions">
          <button type="button" className="app-modal__btn-cancel" onClick={onDelete}>
            {deleteLabel}
          </button>
          <span className="file-mode-unsaved__spacer" />
          <button type="button" className="app-modal__btn-cancel" onClick={onCancel}>
            {t('Cancel')}
          </button>
          {onOpenBackups ? (
            <button type="button" className="app-modal__btn-confirm" onClick={onOpenBackups}>
              {t('Open Backups')}
            </button>
          ) : null}
        </div>
      }
    />
  );
}
