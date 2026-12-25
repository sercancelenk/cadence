/**
 * Makes a JSON ⇄ YAML switch one undo step that holds the text and the language, so undo and redo
 * can never leave YAML text labelled as JSON or the other way round.
 */
import { invertedEffects, isolateHistory } from '@codemirror/commands';
import { StateEffect, type Extension, type Transaction } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type { StructuredTextLanguage } from './structuredText';

const languageSwitched = StateEffect.define<{ from: StructuredTextLanguage; to: StructuredTextLanguage }>();

export const languageSwitchHistory: Extension = invertedEffects.of((tr) =>
  tr.effects
    .filter((effect) => effect.is(languageSwitched))
    .map((effect) => languageSwitched.of({ from: effect.value.to, to: effect.value.from })),
);

/** Replace the text and record the language change with it. Recorded even when the text stays the same. */
export function dispatchLanguageSwitch(
  view: EditorView,
  text: string,
  to: StructuredTextLanguage,
  effects: readonly StateEffect<unknown>[],
): void {
  const { state } = view;
  const changes = state.changes(
    text === state.doc.toString() ? [] : { from: 0, to: state.doc.length, insert: text },
  );
  view.dispatch({
    changes,
    selection: state.selection.map(changes),
    effects: [languageSwitched.of({ from: to === 'json' ? 'yaml' : 'json', to }), ...effects],
    annotations: isolateHistory.of('full'),
  });
}

/** The language an undo or redo step brings back, or null for an ordinary step. */
export function languageRestoredBy(tr: Transaction): StructuredTextLanguage | null {
  if (!tr.isUserEvent('undo') && !tr.isUserEvent('redo')) return null;
  for (const effect of tr.effects) if (effect.is(languageSwitched)) return effect.value.to;
  return null;
}
