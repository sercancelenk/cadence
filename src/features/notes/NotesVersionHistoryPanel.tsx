import { RichTextDocumentPane } from '../../components/ui/RichTextDocumentPane';
import { IcClock, IcX } from '../../components/icons';
import type { NoteRevisionPayload } from '../../lib/noteRevision/types';
import type { useNoteVersionHistory } from './useNoteVersionHistory';
import { displayLocale, t, tc, tn } from '../../lib/i18n';

type HistoryState = ReturnType<typeof useNoteVersionHistory>;

export type NotesVersionHistoryPanelProps = {
  attachmentUserId: string;
  noteId: string;
  history: HistoryState;
};

function formatRevisionWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(displayLocale(), {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function triggerLabel(revision: NoteRevisionPayload): string {
  const label = revision.label?.trim();
  // Stored in English by the AI edit (NotesPage); only drawn here in the interface language.
  if (label === 'Before AI change') return t('Before AI change');
  if (label === 'Before title change') return t('Before title change');
  if (label === 'Before an assistant’s change') return t('Before an assistant’s change');
  if (label) return label;
  switch (revision.trigger) {
    case 'manual':
      return t('Manual save');
    case 'pre-restore':
      return t('Before restore');
    case 'lock':
      return tc('revision', 'Locked');
    case 'session-end':
      return t('Edit session');
    default:
      return t('Autosave');
  }
}

/**
 * The summary is stored in English with the version (`buildNoteRevisionSummary`); each known part is drawn in the
 * interface language, anything else as stored.
 */
function summaryLabel(summary: string): string {
  return summary
    .split(' · ')
    .map((part) => {
      if (part === 'Title updated') return t('Title updated');
      if (part === 'Image added') return t('Image added');
      if (part === 'File added') return t('File added');
      if (part === 'Snapshot saved') return t('Snapshot saved');
      if (part === 'Locked') return tc('revision', 'Locked');
      if (part === 'Content updated') return t('Content updated');
      const chars = /^([+-]?\d+) characters$/.exec(part);
      if (chars) return t('{delta} characters', { delta: chars[1]! });
      const images = /^(\d+) images added$/.exec(part);
      if (images) return tn(Number(images[1]), '{n} image added', '{n} images added');
      const files = /^(\d+) files added$/.exec(part);
      if (files) return tn(Number(files[1]), '{n} file added', '{n} files added');
      return part;
    })
    .join(' · ');
}

export function NotesVersionHistoryPanel({
  attachmentUserId,
  noteId,
  history,
}: NotesVersionHistoryPanelProps) {
  if (!history.open) return null;

  const {
    setOpen,
    available,
    loading,
    previewLoading,
    revisions,
    selectedRevisionId,
    setSelectedRevisionId,
    previewBody,
    previewFormat,
    previewTitle,
    previewRevision,
    noteTitle,
    error,
    busy,
    manualLabel,
    setManualLabel,
    saveManualVersion,
    restoreSelected,
    needsUnlock,
  } = history;

  return (
    <div className="notes-version-history" role="dialog" aria-modal="true" aria-label={t('Note version history')}>
      <button
        type="button"
        className="notes-version-history__backdrop"
        aria-label={t('Close version history')}
        title={t('Close version history')}
        onClick={() => setOpen(false)}
      />
      <aside className="notes-version-history__panel">
        <header className="notes-version-history__header">
          <div className="notes-version-history__heading">
            <IcClock size={18} />
            <div>
              <h2>{t('Version history')}</h2>
              <p className="muted small">{noteTitle}</p>
            </div>
          </div>
          <button
            type="button"
            className="notes-version-history__close"
            aria-label={t('Close')}
            title={t('Close')}
            onClick={() => setOpen(false)}
          >
            <IcX size={18} />
          </button>
        </header>

        {!available ? (
          <p className="notes-version-history__message muted">
            {t('Version history is available in the Cadence desktop app.')}
          </p>
        ) : needsUnlock ? (
          <p className="notes-version-history__message muted">
            {t('Unlock this note to view and restore earlier versions.')}
          </p>
        ) : (
          <>
            <div className="notes-version-history__save-row">
              <input
                type="text"
                className="notes-version-history__label-input"
                placeholder={t('Optional label (e.g. Before rewrite)')}
                value={manualLabel}
                onChange={(e) => setManualLabel(e.target.value)}
                disabled={busy}
              />
              <button type="button" className="btn btn--sm" disabled={busy} onClick={() => void saveManualVersion()}>
                {t('Save version')}
              </button>
            </div>

            {error ? <p className="notes-version-history__error">{error}</p> : null}

            <div className="notes-version-history__body">
              <ul className="notes-version-history__list" aria-label={t('Saved versions')}>
                {loading ? (
                  <li className="notes-version-history__empty muted">{t('Loading…')}</li>
                ) : revisions.length === 0 ? (
                  <li className="notes-version-history__empty muted">
                    {t(
                      'No earlier versions yet. Cadence saves versions as you edit (about every 3 minutes) and when you leave the note.',
                    )}
                  </li>
                ) : (
                  revisions.map((revision) => (
                    <li key={revision.id}>
                      <button
                        type="button"
                        className={`notes-version-history__item${selectedRevisionId === revision.id ? ' notes-version-history__item--active' : ''}`}
                        onClick={() => setSelectedRevisionId(revision.id)}
                      >
                        <span className="notes-version-history__item-title">{triggerLabel(revision)}</span>
                        <span className="notes-version-history__item-meta muted small">
                          {formatRevisionWhen(revision.createdAt)}
                        </span>
                        <span className="notes-version-history__item-summary muted small">{summaryLabel(revision.summary)}</span>
                      </button>
                    </li>
                  ))
                )}
              </ul>

              <div className="notes-version-history__preview">
                {previewLoading ? (
                  <p className="muted notes-version-history__empty">{t('Loading preview…')}</p>
                ) : previewRevision ? (
                  <>
                    <h3 className="notes-version-history__preview-title">{previewTitle}</h3>
                    <RichTextDocumentPane
                      editorKey={`${noteId}-${previewRevision.id}`}
                      value={previewBody}
                      valueFormat={previewFormat}
                      editable={false}
                      minHeight={240}
                      attachmentScope={{ documentKind: 'note', documentId: noteId }}
                      attachmentUserId={attachmentUserId}
                      chromeHint={t('Read-only preview of this saved version')}
                      className="notes-version-history__preview-pane"
                      noteLook
                    />
                  </>
                ) : (
                  <p className="muted notes-version-history__empty">{t('Select a version to preview.')}</p>
                )}
              </div>
            </div>

            <footer className="notes-version-history__footer">
              <p className="muted small notes-version-history__footer-hint">
                {t('Restore saves your current note as a version first, then replaces it with the selected snapshot.')}
              </p>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                disabled={busy || !previewRevision}
                onClick={() => void restoreSelected()}
              >
                {t('Restore this version')}
              </button>
            </footer>
          </>
        )}
      </aside>
    </div>
  );
}
