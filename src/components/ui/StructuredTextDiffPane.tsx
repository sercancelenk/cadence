import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { EditorView, keymap } from '@codemirror/view';
import { EditorState, Prec, type Transaction } from '@codemirror/state';
import { history, historyField, redo, undo } from '@codemirror/commands';
import { MergeView } from '@codemirror/merge';
import { foldAll, unfoldAll } from '@codemirror/language';
import {
  IcArrowUp,
  IcBraces,
  IcChevronDown,
  IcSearch,
} from '../icons';
import { StructuredTextLanguageToggle } from './StructuredTextLanguageToggle';
import { StructuredTextToolbarButton } from './StructuredTextToolbarButton';
import {
  buildStructuredTextExtensions,
  createStructuredTextCompartments,
  structuredTextLanguageExtensions,
} from '../../lib/structuredTextEditorExtensions';
import {
  replaceStructuredTextDoc,
  resetUndoHistory,
  syncStructuredTextDocFromProp,
} from '../../lib/structuredTextEditorSync';
import { observeStructuredTextMergeHostResize, openStructuredTextSearch, jumpStructuredTextToPath } from '../../lib/structuredTextEditorLayout';
import {
  formatStructuredText,
  validateStructuredText,
  alignStructuredTextSidesForDiff,
  type StructuredTextLanguage,
  type StructuredTextValidation,
} from '../../lib/structuredText';
import { describeStructuredTextLosses } from '../../lib/structuredTextLossless';
import { describeLanguageSwitch, planLanguageSwitch } from '../../lib/structuredTextLanguageSwitch';
import { dispatchLanguageSwitch, languageRestoredBy } from '../../lib/structuredTextLanguageHistory';
import type { ConfirmStructuredTextLoss } from './StructuredTextEditor';
import { StructuredTextSemanticDiffPanel } from './StructuredTextSemanticDiffPanel';
import { useDebouncedEmit } from '../../hooks/useDebouncedEmit';
import { useEphemeralNotice } from '../../hooks/useEphemeralNotice';
import { useVerticalSplitResize } from '../../hooks/useVerticalSplitResize';
import { t } from '../../lib/i18n';

const DEFAULT_DEBOUNCE_MS = 150;
const SEMANTIC_DEFAULT_HEIGHT = 220;
const SEMANTIC_MIN_HEIGHT = 72;
const MERGE_MIN_HEIGHT = 240;

export type StructuredTextDiffCompareMode = 'line' | 'structured' | 'both';

export type StructuredTextDiffPaneProps = {
  valueA: string;
  valueB: string;
  onChangeA?: (value: string) => void;
  onChangeB?: (value: string) => void;
  language: StructuredTextLanguage;
  /** Both sides share one language; save it together with the two texts that belong to it. */
  onLanguageChange?: (language: StructuredTextLanguage, textA: string, textB: string) => void;
  /** Asked before a switch that cannot carry everything over; without it such a switch is refused. */
  confirmLoss?: ConfirmStructuredTextLoss;
  labelA?: string;
  labelB?: string;
  minHeight?: number;
  onChangeDebounceMs?: number;
  className?: string;
};

type BeforeAlign = {
  /** The real text behind the sorted copy. Starts as the pane's own, then follows every saved change. */
  text: string;
  /** Undo steps recorded on exactly `text`; dropped when either side changes from outside. */
  history: unknown;
};

function captureBeforeAlign(view: EditorView): BeforeAlign {
  return { text: view.state.doc.toString(), history: view.state.field(historyField, false) };
}

/** The transaction `step` would dispatch, without running it. */
function peekHistoryStep(view: EditorView, step: typeof undo): Transaction | null {
  let found: Transaction | null = null;
  step({ state: view.state, dispatch: (tr) => (found = tr) });
  return found;
}

/** The saved value changed while keys are aligned: by typing that was still waiting, or from outside. */
function followSavedValue(before: { a: BeforeAlign; b: BeforeAlign }, side: 'a' | 'b', value: string): void {
  if (value === before[side].text) return;
  before[side].text = value;
  // Both, because a language switch is one step across the two sides.
  before.a.history = undefined;
  before.b.history = undefined;
}

/**
 * Side-by-side JSON / YAML diff (CodeMirror MergeView).
 * Lazy-load alongside StructuredTextEditor.
 */
export function StructuredTextDiffPane({
  valueA,
  valueB,
  onChangeA,
  onChangeB,
  language,
  onLanguageChange,
  confirmLoss,
  labelA = t('Left'),
  labelB = t('Right'),
  minHeight = 480,
  onChangeDebounceMs = DEFAULT_DEBOUNCE_MS,
  className = '',
}: StructuredTextDiffPaneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const mergeRef = useRef<MergeView | null>(null);
  const compartmentsRef = useRef<{
    a: ReturnType<typeof createStructuredTextCompartments>;
    b: ReturnType<typeof createStructuredTextCompartments>;
  } | null>(null);
  const languageRef = useRef(language);
  languageRef.current = language;
  const syncedLanguageRef = useRef(language);
  const holdPropSyncARef = useRef(false);
  const holdPropSyncBRef = useRef(false);

  const onChangeARef = useRef(onChangeA);
  onChangeARef.current = onChangeA;
  const onChangeBRef = useRef(onChangeB);
  onChangeBRef.current = onChangeB;
  const onLanguageChangeRef = useRef(onLanguageChange);
  onLanguageChangeRef.current = onLanguageChange;
  const refreshMetaRef = useRef<() => void>(() => {});

  const [validationA, setValidationA] = useState<StructuredTextValidation>(() =>
    validateStructuredText(valueA, language),
  );
  const [validationB, setValidationB] = useState<StructuredTextValidation>(() =>
    validateStructuredText(valueB, language),
  );
  const [liveA, setLiveA] = useState(valueA);
  const [liveB, setLiveB] = useState(valueB);
  const [compareMode, setCompareMode] = useState<StructuredTextDiffCompareMode>('both');
  const [alignKeys, setAlignKeys] = useState(false);

  const refreshMeta = useCallback(() => {
    const merge = mergeRef.current;
    if (!merge) return;
    const textA = merge.a.state.doc.toString();
    const textB = merge.b.state.doc.toString();
    setLiveA(textA);
    setLiveB(textB);
    setValidationA(validateStructuredText(textA, languageRef.current));
    setValidationB(validateStructuredText(textB, languageRef.current));
  }, []);
  refreshMetaRef.current = refreshMeta;

  const emitA = useDebouncedEmit(onChangeDebounceMs, (text) => {
    onChangeARef.current?.(text);
    refreshMetaRef.current();
  });
  const emitB = useDebouncedEmit(onChangeDebounceMs, (text) => {
    onChangeBRef.current?.(text);
    refreshMetaRef.current();
  });
  const { notice, showNotice, clearNotice } = useEphemeralNotice();

  /** After a change from outside. Both sides, because a language switch is one step across the two. */
  const resetBothHistories = useCallback(() => {
    const merge = mergeRef.current;
    const compartments = compartmentsRef.current;
    if (!merge || !compartments) return;
    resetUndoHistory(merge.a, compartments.a.history);
    resetUndoHistory(merge.b, compartments.b.history);
  }, []);

  /** What each side held before its keys were sorted for display; null while Align keys is off. */
  const beforeAlignRef = useRef<{ a: BeforeAlign; b: BeforeAlign } | null>(null);

  /**
   * Show both sides with sorted keys. Display only: nothing here is saved, and both sides are
   * read-only with their undo history set aside, so the sorted copy can never become an edit.
   */
  const showAligned = useCallback((): boolean => {
    const merge = mergeRef.current;
    const compartments = compartmentsRef.current;
    if (!merge || !compartments) return false;
    const before = beforeAlignRef.current ?? {
      a: captureBeforeAlign(merge.a),
      b: captureBeforeAlign(merge.b),
    };
    const aligned = alignStructuredTextSidesForDiff(before.a.text, before.b.text, languageRef.current);
    if (!aligned.ok) return false;
    beforeAlignRef.current = before;
    for (const [view, own, text] of [
      [merge.a, compartments.a, aligned.textA],
      [merge.b, compartments.b, aligned.textB],
    ] as const) {
      view.dispatch({
        effects: [own.readOnly.reconfigure(EditorState.readOnly.of(true)), own.history.reconfigure([])],
      });
      replaceStructuredTextDoc(view, text, { recordHistory: false, visualOnly: true });
    }
    refreshMeta();
    return true;
  }, [refreshMeta]);

  /** Put the real text and its undo history back. Does nothing when keys are not aligned. */
  const showOriginal = useCallback(() => {
    const merge = mergeRef.current;
    const compartments = compartmentsRef.current;
    const before = beforeAlignRef.current;
    if (!merge || !compartments || !before) return;
    beforeAlignRef.current = null;
    for (const [view, own, side] of [
      [merge.a, compartments.a, before.a],
      [merge.b, compartments.b, before.b],
    ] as const) {
      replaceStructuredTextDoc(view, side.text, { recordHistory: false, visualOnly: true });
      const steps = side.history;
      view.dispatch({
        effects: [
          own.readOnly.reconfigure(EditorState.readOnly.of(false)),
          own.history.reconfigure(steps ? [history(), historyField.init(() => steps)] : history()),
        ],
      });
    }
    refreshMeta();
  }, [refreshMeta]);

  /** Both panes now hold text in `next`: hand the three to the parent in one step. */
  const publishLanguage = useCallback(
    (next: StructuredTextLanguage) => {
      const merge = mergeRef.current;
      if (!merge) return;
      languageRef.current = next;
      const textA = merge.a.state.doc.toString();
      const textB = merge.b.state.doc.toString();
      emitA.markEmitted(textA);
      emitB.markEmitted(textB);
      holdPropSyncARef.current = true;
      holdPropSyncBRef.current = true;
      refreshMeta();
      onLanguageChangeRef.current?.(next, textA, textB);
    },
    [emitA.markEmitted, emitB.markEmitted, refreshMeta],
  );

  /**
   * Undo or redo in one pane. A language switch changed both panes, so its step is only taken in
   * both at once; otherwise the shared language would describe one side and not the other.
   */
  const stepHistory = useCallback(
    (view: EditorView, step: typeof undo): boolean => {
      const merge = mergeRef.current;
      const tr = peekHistoryStep(view, step);
      if (!merge || !tr) return false;
      const language = languageRestoredBy(tr);
      if (!language) {
        view.dispatch(tr);
        return true;
      }
      const other = view === merge.a ? merge.b : merge.a;
      const otherTr = peekHistoryStep(other, step);
      if (!otherTr || languageRestoredBy(otherTr) !== language) {
        showNotice(
          t('The other side was edited after the JSON / YAML switch. Undo those edits there first, or use the JSON / YAML buttons.'),
          8000,
        );
        return true;
      }
      languageRef.current = language;
      view.dispatch(tr);
      // The first dispatch also refreshes the other pane, so its step is read again.
      step(other);
      publishLanguage(language);
      return true;
    },
    [publishLanguage, showNotice],
  );

  const scheduleA = useCallback(
    (text: string) => {
      setValidationA(validateStructuredText(text, languageRef.current));
      emitA.schedule(text);
    },
    [emitA],
  );

  const scheduleB = useCallback(
    (text: string) => {
      setValidationB(validateStructuredText(text, languageRef.current));
      emitB.schedule(text);
    },
    [emitB],
  );

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const compartments = {
      a: createStructuredTextCompartments(),
      b: createStructuredTextCompartments(),
    };
    compartmentsRef.current = compartments;
    beforeAlignRef.current = null;
    emitA.lastEmitted.current = valueA;
    emitB.lastEmitted.current = valueB;
    syncedLanguageRef.current = language;

    const metaListenerA = EditorView.updateListener.of((update) => {
      if (update.docChanged) refreshMeta();
    });
    const metaListenerB = EditorView.updateListener.of((update) => {
      if (update.docChanged) refreshMeta();
    });

    const linkedHistory = Prec.highest([
      keymap.of([
        { key: 'Mod-z', run: (view) => stepHistory(view, undo), preventDefault: true },
        { key: 'Mod-y', mac: 'Mod-Shift-z', run: (view) => stepHistory(view, redo), preventDefault: true },
        { linux: 'Ctrl-Shift-z', run: (view) => stepHistory(view, redo), preventDefault: true },
      ]),
      // The app menu's Undo and Redo arrive as input events, not as keys.
      EditorView.domEventHandlers({
        beforeinput: (event, view) => {
          const step =
            event.inputType === 'historyUndo' ? undo : event.inputType === 'historyRedo' ? redo : null;
          if (!step) return false;
          event.preventDefault();
          stepHistory(view, step);
          return true;
        },
      }),
    ]);

    const merge = new MergeView({
      a: {
        doc: valueA,
        extensions: buildStructuredTextExtensions(
          compartments.a,
          language,
          false,
          [metaListenerA, linkedHistory],
          scheduleA,
        ),
      },
      b: {
        doc: valueB,
        extensions: buildStructuredTextExtensions(
          compartments.b,
          language,
          false,
          [metaListenerB, linkedHistory],
          scheduleB,
        ),
      },
      parent: host,
      gutter: true,
      highlightChanges: true,
    });
    mergeRef.current = merge;
    refreshMeta();
    const stopResizeObserver = observeStructuredTextMergeHostResize(host, merge);

    return () => {
      stopResizeObserver();
      merge.destroy();
      mergeRef.current = null;
      compartmentsRef.current = null;
    };
    // Mount once — prop sync in dedicated effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Also run on a language change: a switch holds both sides until the parent has caught up, and a
  // side whose text it left alone gets no new value to end that hold.
  useEffect(() => {
    const merge = mergeRef.current;
    if (!merge) return;
    if (beforeAlignRef.current) {
      // Shown by the align effect below; here only the text behind the sorted copy moves on.
      followSavedValue(beforeAlignRef.current, 'a', valueA);
      emitA.lastEmitted.current = valueA;
      holdPropSyncARef.current = false;
      return;
    }
    if (syncStructuredTextDocFromProp(merge.a, valueA, emitA.lastEmitted, holdPropSyncARef)) {
      resetBothHistories();
      refreshMeta();
    }
  }, [valueA, language, refreshMeta, resetBothHistories, emitA.lastEmitted]);

  useEffect(() => {
    const merge = mergeRef.current;
    if (!merge) return;
    if (beforeAlignRef.current) {
      // Shown by the align effect below; here only the text behind the sorted copy moves on.
      followSavedValue(beforeAlignRef.current, 'b', valueB);
      emitB.lastEmitted.current = valueB;
      holdPropSyncBRef.current = false;
      return;
    }
    if (syncStructuredTextDocFromProp(merge.b, valueB, emitB.lastEmitted, holdPropSyncBRef)) {
      resetBothHistories();
      refreshMeta();
    }
  }, [valueB, language, refreshMeta, resetBothHistories, emitB.lastEmitted]);

  useEffect(() => {
    const merge = mergeRef.current;
    const compartments = compartmentsRef.current;
    if (!merge || !compartments || syncedLanguageRef.current === language) return;
    syncedLanguageRef.current = language;
    const langExt = structuredTextLanguageExtensions(language);
    merge.a.dispatch({
      effects: compartments.a.language.reconfigure(langExt),
    });
    merge.b.dispatch({
      effects: compartments.b.language.reconfigure(langExt),
    });
    refreshMeta();
  }, [language, refreshMeta]);

  useEffect(() => {
    if (!alignKeys) {
      showOriginal();
    } else if (!showAligned()) {
      showOriginal();
      setAlignKeys(false);
      showNotice(t('Align keys needs valid text on both sides. Fix the errors first.'), 5000);
    }
    // Values and language are here so that a change from outside is sorted again.
  }, [alignKeys, language, valueA, valueB, showAligned, showOriginal, showNotice]);

  const switchLanguage = async (next: StructuredTextLanguage) => {
    const view = mergeRef.current;
    if (!view || next === languageRef.current) return;
    const readSides = () => {
      const before = beforeAlignRef.current;
      return before
        ? ([before.a.text, before.b.text] as const)
        : ([view.a.state.doc.toString(), view.b.state.doc.toString()] as const);
    };
    const [textA, textB] = readSides();
    const planA = planLanguageSwitch(textA, next);
    const planB = planLanguageSwitch(textB, next);
    // Both or neither: the two sides share one language.
    if (!planA.ok || !planB.ok) {
      const [side, error] = !planA.ok ? [labelA, planA.error] : [labelB, planB.ok ? '' : planB.error];
      showNotice(t('Not converted, nothing changed. {side}: {error}', { side, error }), 8000);
      return;
    }
    if (planA.losses || planB.losses) {
      const action = t('Convert to {name}', { name: next.toUpperCase() });
      const description = [
        planA.losses && `${labelA}: ${describeStructuredTextLosses(planA.losses)}`,
        planB.losses && `${labelB}: ${describeStructuredTextLosses(planB.losses)}`,
      ]
        .filter(Boolean)
        .join(' ');
      if (!confirmLoss) {
        showNotice(t('{action} skipped. {reason}', { action, reason: description }), 6000);
        return;
      }
      const accepted = await confirmLoss(action, description);
      if (!accepted || mergeRef.current !== view) return;
      const now = readSides();
      if (now[0] !== textA || now[1] !== textB) {
        showNotice(t('{action} skipped: the text changed in the meantime.', { action }), 6000);
        return;
      }
    }
    const compartments = compartmentsRef.current;
    if (!compartments) return;
    // Switch the real texts; the align effect sorts them again once the new language arrives.
    showOriginal();
    syncedLanguageRef.current = next;
    languageRef.current = next;
    const extensions = structuredTextLanguageExtensions(next);
    dispatchLanguageSwitch(view.a, planA.text, next, [compartments.a.language.reconfigure(extensions)]);
    dispatchLanguageSwitch(view.b, planB.text, next, [compartments.b.language.reconfigure(extensions)]);
    publishLanguage(next);
    const told = [planA, planB].find((plan) => plan.kind === 'converted') ?? [planA, planB].find((plan) => plan.kind === 'label');
    if (told) showNotice(describeLanguageSwitch(told, next), 5000);
    else clearNotice();
  };

  const toggleAlignKeys = () => {
    setAlignKeys((on) => !on);
  };

  const runFormatBoth = () => {
    const merge = mergeRef.current;
    if (!merge) return;
    // While keys are aligned the panes show a sorted copy: format the real text instead.
    const before = beforeAlignRef.current;
    const currentA = before ? before.a.text : merge.a.state.doc.toString();
    const currentB = before ? before.b.text : merge.b.state.doc.toString();
    const resultA = formatStructuredText(currentA, language);
    const resultB = formatStructuredText(currentB, language);
    // Atomic: if either side fails, leave both buffers unchanged.
    if (!resultA.ok) {
      showNotice(t('Left: {error}', { error: resultA.error }), 5000);
      return;
    }
    if (!resultB.ok) {
      showNotice(t('Right: {error}', { error: resultB.error }), 5000);
      return;
    }
    const lossSide = resultA.losses ? t('Left') : t('Right');
    const losses = resultA.losses ?? resultB.losses;
    if (losses) {
      showNotice(t('Format skipped. {side}: {reason}', { side: lossSide, reason: describeStructuredTextLosses(losses) }), 6000);
      return;
    }
    if (resultA.notice || resultB.notice) {
      showNotice(resultA.notice ?? resultB.notice ?? t('Formatted both sides'), 4000);
    } else {
      clearNotice();
    }
    const sides = [
      [merge.a, emitA, holdPropSyncARef, resultA.text],
      [merge.b, emitB, holdPropSyncBRef, resultB.text],
    ] as const;
    for (const [view, emit, hold, text] of sides) {
      if (!before) {
        replaceStructuredTextDoc(view, text);
        if (text !== emit.lastEmitted.current) hold.current = true;
      }
      emit.flush(text);
    }
    refreshMeta();
  };

  const statusFor = (validation: StructuredTextValidation, side: string) =>
    validation.valid
      ? t('{side}: valid', { side })
      : validation.issueCount != null && validation.issueCount > 1
        ? t('{side}: {count} errors (line {line})', { side, count: validation.issueCount, line: (validation.line ?? 0) + 1 })
        : validation.line != null
          ? t('{side}: error line {line}', { side, line: validation.line + 1 })
          : t('{side}: invalid', { side });

  const jumpToPath = useCallback((side: 'a' | 'b', path: string) => {
    setCompareMode((mode) => (mode === 'structured' ? 'both' : mode));
    requestAnimationFrame(() => {
      const merge = mergeRef.current;
      if (!merge) return;
      const view = side === 'b' ? merge.b : merge.a;
      if (!jumpStructuredTextToPath(view, path)) {
        openStructuredTextSearch(view);
      }
    });
  }, []);

  const showSemantic = compareMode === 'structured' || compareMode === 'both';
  const showLineMerge = compareMode === 'line' || compareMode === 'both';
  const showSplit = showSemantic && showLineMerge;

  const { topSize: semanticHeight, begin: beginSplit, move: moveSplit, end: endSplit } =
    useVerticalSplitResize({
      containerRef: bodyRef,
      defaultSize: SEMANTIC_DEFAULT_HEIGHT,
      minTop: SEMANTIC_MIN_HEIGHT,
      minBottom: MERGE_MIN_HEIGHT,
    });

  useEffect(() => {
    const merge = mergeRef.current;
    if (!merge) return;
    merge.a.requestMeasure();
    merge.b.requestMeasure();
  }, [semanticHeight, showSplit, showLineMerge]);

  return (
    <div className={`structured-text-diff-pane${className ? ` ${className}` : ''}`}>
      <div className="structured-text-editor__toolbar" role="toolbar" aria-label={t('Diff tools')}>
        <StructuredTextLanguageToggle
          language={language}
          onSwitch={onLanguageChange ? (next) => void switchLanguage(next) : undefined}
        />
        <span className="structured-text-editor__toolbar-divider" aria-hidden />
        <div className="structured-text-editor__lang" role="group" aria-label={t('Compare mode')}>
          {(
            [
              ['both', t('Line + summary')],
              ['line', t('Line only')],
              ['structured', t('Summary only')],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={`structured-text-editor__lang-btn${compareMode === mode ? ' structured-text-editor__lang-btn--active' : ''}`}
              aria-pressed={compareMode === mode}
              title={
                mode === 'structured'
                  ? t('Structural diff only — added/removed keys and changed values, no side-by-side text')
                  : mode === 'line'
                    ? t('Side-by-side line diff only')
                    : t('Line diff plus structural summary')
              }
              onClick={() => setCompareMode(mode)}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="structured-text-editor__toolbar-divider" aria-hidden />
        <button
          type="button"
          className={`structured-text-editor__lang-btn${alignKeys ? ' structured-text-editor__lang-btn--active' : ''}`}
          aria-pressed={alignKeys}
          title={
            alignKeys
              ? t('Showing sorted keys, read-only. Click to go back to your text.')
              : t('Show both sides with sorted keys for an easier line diff. Your text does not change.')
          }
          onClick={toggleAlignKeys}
        >
          {t('Align keys')}
        </button>
        <span className="structured-text-editor__toolbar-divider" aria-hidden />
        <div className="structured-text-editor__toolbar-actions">
          <StructuredTextToolbarButton
            label={t('Search')}
            tooltip={t('Find in focused side (⌘F · ⌘G next)')}
            icon={<IcSearch size={15} />}
            onClick={() => openStructuredTextSearch(undefined, mergeRef.current)}
          />
          <StructuredTextToolbarButton
            label={t('Format')}
            tooltip={
              language === 'json'
                ? t('Pretty-print both sides — high-confidence paste cleanup; aborts if either side is invalid')
                : t('Format both sides — high-confidence paste cleanup; aborts if either side is invalid')
            }
            icon={<IcBraces size={15} />}
            onClick={runFormatBoth}
          />
          <StructuredTextToolbarButton
            label={t('Collapse all')}
            tooltip={t('Collapse all nested blocks')}
            icon={<IcChevronDown size={15} />}
            onClick={() => {
              const merge = mergeRef.current;
              if (!merge) return;
              foldAll(merge.a);
              foldAll(merge.b);
            }}
          />
          <StructuredTextToolbarButton
            label={t('Expand all')}
            tooltip={t('Expand all nested blocks')}
            icon={<IcArrowUp size={15} />}
            onClick={() => {
              const merge = mergeRef.current;
              if (!merge) return;
              unfoldAll(merge.a);
              unfoldAll(merge.b);
            }}
          />
        </div>
      </div>
      {notice ? (
        <div className="structured-text-editor__notice" role="status">
          {notice}
        </div>
      ) : null}
      {alignKeys ? (
        <div className="structured-text-editor__notice" role="status">
          {t('Sorted view, read-only. Turn Align keys off to edit.')}
        </div>
      ) : null}
      <div
        ref={bodyRef}
        className={`structured-text-diff-pane__body${compareMode === 'structured' ? ' structured-text-diff-pane__body--summary-only' : ''}`}
      >
        {showSemantic ? (
          <div
            className={`structured-text-diff-pane__semantic-wrap${
              showSplit
                ? ' structured-text-diff-pane__semantic-wrap--split'
                : ' structured-text-diff-pane__semantic-wrap--fill'
            }`}
            style={showSplit ? { height: semanticHeight } : undefined}
          >
            <StructuredTextSemanticDiffPanel
              valueA={liveA}
              valueB={liveB}
              language={language}
              leftLabel={labelA}
              rightLabel={labelB}
              onJumpToPath={jumpToPath}
            />
          </div>
        ) : null}
        {showSplit ? (
          <div
            className="structured-text-diff-pane__splitter"
            role="separator"
            aria-orientation="horizontal"
            aria-label={t('Resize semantic summary and line diff')}
            title={t('Drag to resize panels')}
            onPointerDown={beginSplit}
            onPointerMove={moveSplit}
            onPointerUp={endSplit}
            onPointerCancel={endSplit}
          />
        ) : null}
        <div
          className={`structured-text-diff-pane__merge${showLineMerge ? '' : ' structured-text-diff-pane__merge--hidden'}`}
          aria-hidden={!showLineMerge}
        >
          <div className="structured-text-diff-pane__labels">
            <span
              className={`structured-text-diff-pane__label${validationA.valid ? '' : ' structured-text-diff-pane__label--err'}`}
            >
              {labelA}
              <span className="structured-text-diff-pane__label-meta muted small">
                {statusFor(validationA, labelA)}
              </span>
            </span>
            <span
              className={`structured-text-diff-pane__label${validationB.valid ? '' : ' structured-text-diff-pane__label--err'}`}
            >
              {labelB}
              <span className="structured-text-diff-pane__label-meta muted small">
                {statusFor(validationB, labelB)}
              </span>
            </span>
          </div>
          <p className="structured-text-diff-pane__legend muted small">
            {t('Highlighted lines differ between {left} and {right} — same color on both sides.', { left: labelA, right: labelB })}
          </p>
          <div
            ref={hostRef}
            className="structured-text-diff-pane__host"
            style={
              minHeight > 0
                ? ({ ['--structured-text-min-height' as string]: `${minHeight}px` } as CSSProperties)
                : undefined
            }
          />
        </div>
      </div>
    </div>
  );
}
