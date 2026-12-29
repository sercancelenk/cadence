import { lazy, Suspense, useEffect, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { t, tx } from '../../lib/i18n';
import { isComposingKey } from '../../lib/imeKey';
import { richTextPayloadToBodyFields } from '../../lib/richTextBody';
import { shortcutsEnvironment } from '../shortcuts/shortcutsState';
import type { useTodoRowEdit } from './useTodoRowEdit';

const RichTextEditor = lazy(() =>
  import('../../components/ui/RichTextEditor').then((m) => ({ default: m.RichTextEditor })),
);

const MOD = shortcutsEnvironment().platform === 'darwin' ? '⌘' : 'Ctrl';
const key = (c: ReactNode) => <kbd>{c}</kbd>;

/**
 * A task opened for editing in its row: the title where the title stood, the details under it. Enter in the title
 * saves, ⌘/Ctrl+Enter saves from anywhere, Escape cancels.
 */
export function TodoRowEditor({
  itemId,
  edit,
  attachmentUserId,
  rootRef,
}: {
  itemId: string;
  edit: ReturnType<typeof useTodoRowEdit>;
  attachmentUserId: string;
  rootRef: RefObject<HTMLDivElement>;
}) {
  const errorId = `todo-title-error-${itemId}`;
  // Opened on the last row of the window, the details and Save would stand below its edge. The details come a moment
  // after the title, so the first second of growing counts too.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const show = () => root.scrollIntoView?.({ block: 'nearest' });
    show();
    if (typeof ResizeObserver === 'undefined') return;
    const grown = new ResizeObserver(show);
    grown.observe(root);
    const t = window.setTimeout(() => grown.disconnect(), 1000);
    return () => {
      window.clearTimeout(t);
      grown.disconnect();
    };
  }, [rootRef]);

  // Caught on the way down: the details editor has its own ⌘Enter (a line break).
  const onKeyDownCapture = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || isComposingKey(e)) return;
    if (!rootRef.current?.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopPropagation();
    edit.save();
  };
  // On the way up: a popup inside the details editor that took the Escape for itself has marked it.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || e.defaultPrevented || isComposingKey(e)) return;
    if (!rootRef.current?.contains(e.target as Node)) return;
    e.preventDefault();
    e.stopPropagation();
    edit.cancel();
  };

  return (
    <div className="todos-row__edit" ref={rootRef} onKeyDownCapture={onKeyDownCapture} onKeyDown={onKeyDown}>
      <input
        className="todos-row__title-input"
        value={edit.title}
        onChange={(e) => edit.setTitle(e.target.value)}
        placeholder={t('Task title')}
        aria-label={t('Task title')}
        aria-invalid={edit.titleMissing || undefined}
        aria-describedby={edit.titleMissing ? errorId : undefined}
        autoFocus={edit.field === 'title'}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || isComposingKey(e)) return;
          e.preventDefault();
          edit.save();
        }}
      />
      {edit.titleMissing ? (
        <div className="todos-row__edit-error" id={errorId} role="alert">
          {t('A task needs a title')}
        </div>
      ) : null}
      <Suspense fallback={<div className="todos-row__details-loading muted small">{t('Loading editor…')}</div>}>
        <RichTextEditor
          key={edit.session}
          value={edit.body.body}
          valueFormat={edit.body.bodyFormat ?? 'auto'}
          onChange={(payload) => edit.setBody(richTextPayloadToBodyFields(payload))}
          placeholder={t('Details — paste screenshots with ⌘V, add tables, dates…')}
          minHeight={88}
          autoFocus={edit.field === 'body'}
          onEscape={edit.cancel}
          attachmentScope={{ documentKind: 'todo', documentId: itemId }}
          attachmentUserId={attachmentUserId}
        />
      </Suspense>
      <div className="todos-row__edit-actions">
        <span className="todos-row__edit-hint">
          {tx('<k>Enter</k> save · <k>{mod} Enter</k> from details · <k>Esc</k> cancel', { k: key, mod: MOD })}
        </span>
        <button type="button" className="btn btn--small" onClick={edit.cancel}>
          {t('Cancel')}
        </button>
        <button type="button" className="btn btn--small btn--primary" onClick={edit.save} disabled={!edit.title.trim()}>
          {t('Save')}
        </button>
      </div>
    </div>
  );
}
