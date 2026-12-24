import { history } from '@codemirror/commands';
import { Annotation, ChangeSet, Transaction, type Compartment } from '@codemirror/state';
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

/** Forget every undo step, for text that was replaced from outside: the old steps would insert into it. */
export function resetUndoHistory(view: EditorView, compartment: Compartment): void {
  view.dispatch({ effects: compartment.reconfigure([]) });
  view.dispatch({ effects: compartment.reconfigure(history()) });
}

/** Take over a value changed from outside. Returns true when it did; the caller then resets undo. */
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
