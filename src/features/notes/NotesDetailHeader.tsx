import {
  IcArchive,
  IcArchiveRestore,
  IcArrowLeft,
  IcClock,
  IcEyeOff,
  IcKey,
  IcLock,
  IcMenu,
  IcSave,
  IcSparkles,
  IcStar,
  IcStickyNote,
  IcTrash,
  IcUnlock,
} from '../../components/icons';
import type { ReactNode } from 'react';
import type { Note } from '../../model';
import { Tooltip } from '../../components/ui/Tooltip';
import { NotesIconButton } from './NotesIconButton';
import type { PendingIntent } from './noteLockTypes';
import { t, tc } from '../../lib/i18n';

export type NotesDetailHeaderProps = {
  selected: Note;
  editorReady: boolean;
  busy: boolean;
  aiEnabled: boolean;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onBack: () => void;
  onExtractTasks: () => void;
  onTogglePinned: () => void;
  onToggleArchive: () => void;
  onRequestAction: (intent: PendingIntent) => void;
  onHideSelected: () => void;
  onConfirmRemove: () => void;
  onOpenVersionHistory?: () => void;
  versionHistoryAvailable?: boolean;
  /** Archived only because its list is archived: restore the list instead. */
  archivedViaList?: boolean;
  /** Omit to hide the save controls (e.g. no desktop bridge). */
  onSaveToFile?: () => void;
  /** Autosave confirmation (green check) shown at the start of the actions. */
  saveFlash?: ReactNode;
  /** "Pin to desktop" / "Unpin from desktop" (macOS desktop sticky notes); omit to hide it. */
  stickyAction?: NotesStickyAction;
};

export type NotesStickyAction = {
  pinned: boolean;
  label: string;
  disabled: boolean;
  tooltip: string;
  onSelect: () => void;
};

export function NotesDetailHeader({
  selected,
  editorReady,
  busy,
  aiEnabled,
  sidebarCollapsed = false,
  onToggleSidebar,
  onBack,
  onExtractTasks,
  onTogglePinned,
  onToggleArchive,
  onRequestAction,
  onHideSelected,
  onConfirmRemove,
  onOpenVersionHistory,
  versionHistoryAvailable = false,
  onSaveToFile,
  archivedViaList = false,
  saveFlash,
  stickyAction,
}: NotesDetailHeaderProps) {
  const extractBlocked = selected.locked && !editorReady;
  const deleteBlocked = selected.locked;

  return (
    <header className="notes-page__main-header">
      {sidebarCollapsed && onToggleSidebar ? (
        <NotesIconButton
          onClick={onToggleSidebar}
          label={t('Show notes list')}
          tooltip={t('Show the notes list sidebar')}
          ariaExpanded={false}
        >
          <IcMenu size={18} />
        </NotesIconButton>
      ) : null}
      <Tooltip label={t('Back to notes list — clear the open note')} placement="bottom">
        <button
          type="button"
          className="notes-page__back"
          onClick={onBack}
          aria-label={t('Back to notes list')}
        >
          <IcArrowLeft size={18} />
          <span>{t('Notes')}</span>
        </button>
      </Tooltip>
      <div className="notes-page__main-actions">
        {saveFlash}
        {aiEnabled ? (
          <NotesIconButton
            onClick={onExtractTasks}
            disabled={extractBlocked}
            label={t('Extract tasks from this note')}
            tooltip={
              extractBlocked
                ? t('Unlock this note first — AI needs to read the content')
                : t('Use AI to pull actionable tasks from this note')
            }
          >
            <IcSparkles size={16} />
          </NotesIconButton>
        ) : null}

        {onOpenVersionHistory ? (
          <NotesIconButton
            onClick={onOpenVersionHistory}
            label={t('Version history')}
            tooltip={
              versionHistoryAvailable
                ? t('Browse and restore previous versions of this note')
                : t('Version history — available in the Cadence desktop app')
            }
          >
            <IcClock size={16} />
          </NotesIconButton>
        ) : null}

        <NotesIconButton
          onClick={onTogglePinned}
          label={selected.pinned ? t('Unpin') : t('Pin to top')}
          tooltip={
            selected.pinned
              ? t('Unpin — return this note to normal sort order in its list')
              : t('Pin to top — keep this note at the top of its list')
          }
          pressed={!!selected.pinned}
        >
          <IcStar size={16} />
        </NotesIconButton>

        {stickyAction ? (
          <NotesIconButton
            onClick={stickyAction.onSelect}
            disabled={stickyAction.disabled}
            label={stickyAction.label}
            tooltip={stickyAction.tooltip}
            pressed={stickyAction.pinned}
          >
            <IcStickyNote size={16} />
          </NotesIconButton>
        ) : null}

        <NotesIconButton
          onClick={onToggleArchive}
          disabled={archivedViaList}
          label={archivedViaList ? t('Archived with its list') : selected.archived ? t('Unarchive') : tc('notes', 'Archive')}
          tooltip={
            archivedViaList
              ? t('This note is archived with its list — restore the list from the Archive page')
              : selected.archived
                ? t('Unarchive — put this note back in your notes list')
                : t('Archive — move to the Archive page without deleting')
          }
        >
          {selected.archived ? <IcArchiveRestore size={16} /> : <IcArchive size={16} />}
        </NotesIconButton>

        {onSaveToFile ? (
          <>
            <NotesIconButton
              onClick={onSaveToFile}
              disabled={extractBlocked}
              label={t('Save to file')}
              tooltip={
                extractBlocked
                  ? t('Unlock this note first — it must be readable to save')
                  : t('Save this note to your computer (⇧⌘S / Ctrl+Shift+S) — end the file name with .md, .txt or .html to choose the format')
              }
            >
              <IcSave size={16} />
            </NotesIconButton>
          </>
        ) : null}

        {!selected.locked ? (
          <NotesIconButton
            onClick={() => onRequestAction('lock')}
            disabled={busy}
            label={t('Lock note')}
            tooltip={t('Encrypt this note with your Notes passphrase')}
          >
            <IcLock size={16} />
          </NotesIconButton>
        ) : editorReady ? (
          <NotesIconButton
            onClick={onHideSelected}
            disabled={busy}
            label={t('Hide note')}
            tooltip={t('Hide decrypted content — re-lock the view until you unlock again')}
          >
            <IcEyeOff size={16} />
          </NotesIconButton>
        ) : (
          <NotesIconButton
            onClick={() => onRequestAction('view')}
            disabled={busy}
            label={t('Unlock to view')}
            tooltip={t('Enter your Notes passphrase to read and edit this note')}
          >
            <IcUnlock size={16} />
          </NotesIconButton>
        )}

        {selected.locked && editorReady ? (
          <NotesIconButton
            onClick={() => onRequestAction('unlock-selected')}
            disabled={busy}
            label={t('Remove lock')}
            tooltip={t('Permanently decrypt this note and remove its lock')}
          >
            <IcKey size={16} />
          </NotesIconButton>
        ) : null}

        <NotesIconButton
          onClick={onConfirmRemove}
          disabled={deleteBlocked}
          label={t('Delete note')}
          tooltip={
            deleteBlocked
              ? t('Remove the lock before deleting — locked notes cannot be deleted')
              : t('Delete this note permanently — this cannot be undone')
          }
          variant="danger"
        >
          <IcTrash size={16} />
        </NotesIconButton>
      </div>
    </header>
  );
}
