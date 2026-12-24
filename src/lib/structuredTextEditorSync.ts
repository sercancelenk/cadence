import { Annotation, ChangeSet, Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { MutableRefObject } from 'react';

/** Marks a change that only affects what is shown (aligned keys); it is never saved. */
export const visualOnlyEdit = Annotation.define<true>();

type ReplaceDocOptions = {
  preserveSelection?: boolean;
  /** When false, the change is excluded from undo/redo. Default true. */
  recordHistory?: boolean;
  /** The change is display only: listeners must not save it. Default false. */
  visualOnly?: boolean;
};

/** Replace the full document in a CodeMirror view. */
export function replaceStructuredTextDoc(
  view: EditorView,
  text: string,
  { preserveSelection = true, recordHistory = true, visualOnly = false }: ReplaceDocOptions = {},
) {
  const doc = view.state.doc;
  if (text === doc.toString()) return;
  const changeSet = ChangeSet.of([{ from: 0, to: doc.length, insert: text }], doc.length);
  view.dispatch({
    changes: changeSet,
    ...(preserveSelection ? { selection: view.state.selection.map(changeSet) } : {}),
    annotations: [
      ...(recordHistory ? [] : [Transaction.addToHistory.of(false)]),
      ...(visualOnly ? [visualOnlyEdit.of(true)] : []),
    ],
  });
}

/**
 * Record a toolbar-driven local edit whose text the caller hands to the parent itself (convert).
 * It marks the text as already emitted, so a debounced `flush` of it afterwards emits nothing.
 * Prevents syncStructuredTextDocFromProp from reverting the editor on the next render.
 */
export function commitLocalStructuredTextEdit(
  view: EditorView,
  text: string,
  lastEmitted: MutableRefObject<string | null>,
  holdPropSync: MutableRefObject<boolean>,
): void {
  replaceStructuredTextDoc(view, text);
  lastEmitted.current = text;
  holdPropSync.current = true;
}

export function syncStructuredTextDocFromProp(
  view: EditorView,
  value: string,
  lastEmitted: MutableRefObject<string | null>,
  holdPropSync?: MutableRefObject<boolean>,
): boolean {
  const current = view.state.doc.toString();

  if (holdPropSync?.current) {
    if (value === current) {
      holdPropSync.current = false;
      lastEmitted.current = value;
    }
    return false;
  }

  if (current === value) {
    lastEmitted.current = value;
    return false;
  }
  if (value === lastEmitted.current) return false;
  replaceStructuredTextDoc(view, value, { recordHistory: false });
  lastEmitted.current = value;
  return true;
}
