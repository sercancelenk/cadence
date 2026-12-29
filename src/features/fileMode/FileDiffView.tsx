import { useEffect, useRef } from 'react';
import { EditorState } from '@codemirror/state';
import { EditorView, lineNumbers } from '@codemirror/view';
import { MergeView } from '@codemirror/merge';
import { t } from '../../lib/i18n';

/**
 * Read-only side-by-side diff: the file on disk (left) and the editor's text (right). Uses
 * @codemirror/merge, already a dependency (StructuredTextDiffPane). Nothing here can be edited.
 */
export function FileDiffView({ diskText, mineText }: { diskText: string; mineText: string }) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return undefined;
    const readOnly = [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.lineWrapping, lineNumbers()];
    const merge = new MergeView({
      a: { doc: diskText, extensions: readOnly },
      b: { doc: mineText, extensions: readOnly },
      parent: host,
      gutter: true,
      highlightChanges: true,
    });
    return () => merge.destroy();
  }, [diskText, mineText]);

  return (
    <div className="file-mode-diff">
      <div className="file-mode-diff__labels" aria-hidden="true">
        <span>{t('On disk')}</span>
        <span>{t('Yours (not saved)')}</span>
      </div>
      <div className="file-mode-diff__host" ref={hostRef} />
    </div>
  );
}

export default FileDiffView;
