import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { foldAll, unfoldAll } from '@codemirror/language';
import {
  IcArrowUp,
  IcBraces,
  IcChevronDown,
  IcCopy,
  IcQuotes,
  IcRowsCompact,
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
import { observeStructuredTextHostResize, openStructuredTextSearch } from '../../lib/structuredTextEditorLayout';
import {
  compactStructuredText,
  formatStructuredText,
  stringifyStructuredTextDocument,
  validateStructuredText,
  type StructuredTextLanguage,
  type StructuredTextValidation,
  type StructuredTextFormatResult,
} from '../../lib/structuredText';
import { describeStructuredTextLosses, type StructuredTextLoss } from '../../lib/structuredTextLossless';
import { describeLanguageSwitch, planLanguageSwitch } from '../../lib/structuredTextLanguageSwitch';
import { dispatchLanguageSwitch, languageRestoredBy } from '../../lib/structuredTextLanguageHistory';
import { copyText } from '../../lib/clipboard';
import { CopyContentButton } from './CopyContentButton';
import { useDebouncedEmit } from '../../hooks/useDebouncedEmit';
import { useEphemeralNotice } from '../../hooks/useEphemeralNotice';
import { t } from '../../lib/i18n';

const DEFAULT_DEBOUNCE_MS = 150;

export type ConfirmStructuredTextLoss = (action: string, description: string) => Promise<boolean>;

export type StructuredTextEditorProps = {
  value: string;
  onChange?: (value: string) => void;
  language: StructuredTextLanguage;
  /** The language changed, together with the text that belongs to it; save both in one step. */
  onLanguageChange?: (language: StructuredTextLanguage, text: string) => void;
  /**
   * Asked before a Format or Convert that cannot carry everything over. Without it such a
   * rewrite is refused, so nothing is ever dropped silently.
   */
  confirmLoss?: ConfirmStructuredTextLoss;
  readOnly?: boolean;
  minHeight?: number;
  onChangeDebounceMs?: number;
  onValidationChange?: (result: StructuredTextValidation) => void;
  className?: string;
};

/**
 * Reusable JSON / YAML code editor (CodeMirror 6).
 * Lazy-load this module from route pages to keep the main bundle lean.
 */
export function StructuredTextEditor({
  value,
  onChange,
  language,
  onLanguageChange,
  confirmLoss,
  readOnly = false,
  minHeight = 360,
  onChangeDebounceMs = DEFAULT_DEBOUNCE_MS,
  onValidationChange,
  className = '',
}: StructuredTextEditorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const compartmentsRef = useRef<ReturnType<typeof createStructuredTextCompartments> | null>(
    null,
  );
  const syncedLanguageRef = useRef(language);
  const holdPropSyncRef = useRef(false);
  const [editorReady, setEditorReady] = useState(false);
  const onValidationChangeRef = useRef(onValidationChange);
  onValidationChangeRef.current = onValidationChange;
  const languageRef = useRef(language);
  languageRef.current = language;
  const onLanguageChangeRef = useRef(onLanguageChange);
  onLanguageChangeRef.current = onLanguageChange;

  const { lastEmitted, flush: flushEmit, markEmitted, schedule: scheduleEmit } = useDebouncedEmit(
    onChangeDebounceMs,
    onChange,
  );
  const { notice, showNotice, clearNotice } = useEphemeralNotice();

  const [validation, setValidation] = useState<StructuredTextValidation>(() =>
    validateStructuredText(value, language),
  );

  const [hasText, setHasText] = useState(value.trim().length > 0);

  const pushValidation = useCallback((text: string, lang: StructuredTextLanguage) => {
    const next = validateStructuredText(text, lang);
    setHasText(text.trim().length > 0);
    setValidation(next);
    onValidationChangeRef.current?.(next);
    return next;
  }, []);

  const scheduleChange = useCallback(
    (text: string) => {
      pushValidation(text, languageRef.current);
      scheduleEmit(text);
    },
    [pushValidation, scheduleEmit],
  );

  /** The editor now holds `text` in `next`: hand both to the parent in one step. */
  const publishLanguage = useCallback(
    (next: StructuredTextLanguage, text: string) => {
      languageRef.current = next;
      markEmitted(text);
      holdPropSyncRef.current = true;
      pushValidation(text, next);
      onLanguageChangeRef.current?.(next, text);
    },
    [markEmitted, pushValidation],
  );

  const baseExtensions = useMemo(() => {
    const followUndo = EditorView.updateListener.of((update) => {
      for (const tr of update.transactions) {
        const restored = languageRestoredBy(tr);
        if (restored) publishLanguage(restored, update.state.doc.toString());
      }
    });
    return (compartments: ReturnType<typeof createStructuredTextCompartments>) =>
      buildStructuredTextExtensions(compartments, language, readOnly, [followUndo], scheduleChange);
  }, [language, publishLanguage, readOnly, scheduleChange]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const compartments = createStructuredTextCompartments();
    compartmentsRef.current = compartments;
    lastEmitted.current = value;
    pushValidation(value, language);
    syncedLanguageRef.current = language;

    const view = new EditorView({
      state: EditorState.create({
        doc: value,
        extensions: baseExtensions(compartments),
      }),
      parent: host,
    });
    viewRef.current = view;
    setEditorReady(true);
    const stopResizeObserver = observeStructuredTextHostResize(host, view);

    return () => {
      stopResizeObserver();
      view.destroy();
      viewRef.current = null;
      compartmentsRef.current = null;
      setEditorReady(false);
    };
    // Mount once — language/readOnly sync in dedicated effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    if (syncStructuredTextDocFromProp(view, value, lastEmitted, holdPropSyncRef)) {
      if (compartmentsRef.current) resetUndoHistory(view, compartmentsRef.current.history);
      pushValidation(value, language);
    }
  }, [value, language, pushValidation, lastEmitted]);

  useEffect(() => {
    const view = viewRef.current;
    const compartments = compartmentsRef.current;
    if (!view || !compartments || syncedLanguageRef.current === language) return;
    syncedLanguageRef.current = language;
    view.dispatch({
      effects: compartments.language.reconfigure(structuredTextLanguageExtensions(language)),
    });
    pushValidation(view.state.doc.toString(), language);
  }, [language, pushValidation]);

  useEffect(() => {
    const view = viewRef.current;
    const compartments = compartmentsRef.current;
    if (!view || !compartments) return;
    view.dispatch({
      effects: compartments.readOnly.reconfigure(EditorState.readOnly.of(readOnly)),
    });
  }, [readOnly]);

  /** Resolves true when a rewrite that drops `losses` may replace the text that is still in the editor. */
  const mayReplace = useCallback(
    async (losses: readonly StructuredTextLoss[] | undefined, action: string, source: string) => {
      if (!losses) return true;
      const description = describeStructuredTextLosses(losses);
      if (!confirmLoss) {
        showNotice(t('{action} skipped: {reason}', { action, reason: description }), 6000);
        return false;
      }
      const view = viewRef.current;
      const accepted = await confirmLoss(action, description);
      // The tab may have been closed, switched or edited while the question was open.
      if (!accepted || viewRef.current !== view) return false;
      if (view?.state.doc.toString() === source) return true;
      showNotice(t('{action} skipped: the text changed in the meantime.', { action }), 6000);
      return false;
    },
    [confirmLoss, showNotice],
  );

  const applyTransform = useCallback(
    async (transform: (text: string, language: StructuredTextLanguage) => StructuredTextFormatResult) => {
      const view = viewRef.current;
      if (!view || readOnly) return;
      const current = view.state.doc.toString();
      const result = transform(current, languageRef.current);
      if (!result.ok) {
        // Leave the buffer untouched on parse failure — never invent structure.
        showNotice(result.error, 4000);
        return;
      }
      if (result.losses && !(await mayReplace(result.losses, t('Format'), current))) return;
      if (result.notice) {
        showNotice(result.notice, 4000);
      } else {
        clearNotice();
      }
      replaceStructuredTextDoc(view, result.text);
      pushValidation(result.text, languageRef.current);
      // Only a text the parent does not have yet comes back as a prop that ends the hold.
      if (result.text !== lastEmitted.current) holdPropSyncRef.current = true;
      flushEmit(result.text);
    },
    [clearNotice, flushEmit, lastEmitted, mayReplace, pushValidation, readOnly, showNotice],
  );

  const switchLanguage = useCallback(
    async (next: StructuredTextLanguage) => {
      const view = viewRef.current;
      const compartments = compartmentsRef.current;
      if (!view || !compartments || readOnly || next === languageRef.current) return;
      // Planned on the editor's own text: the saved value can be a few keystrokes behind it.
      const current = view.state.doc.toString();
      const plan = planLanguageSwitch(current, next);
      if (!plan.ok) {
        showNotice(t('Not converted, nothing changed. {error}', { error: plan.error }), 8000);
        return;
      }
      if (plan.losses && !(await mayReplace(plan.losses, t('Convert to {name}', { name: next.toUpperCase() }), current))) return;
      syncedLanguageRef.current = next;
      languageRef.current = next;
      dispatchLanguageSwitch(view, plan.text, next, [
        compartments.language.reconfigure(structuredTextLanguageExtensions(next)),
      ]);
      publishLanguage(next, plan.text);
      if (plan.kind === 'empty') clearNotice();
      else showNotice(describeLanguageSwitch(plan, next), 5000);
    },
    [clearNotice, mayReplace, publishLanguage, readOnly, showNotice],
  );

  const readText = useCallback(() => viewRef.current?.state.doc.toString() ?? value, [value]);

  const copyAll = async () => {
    const ok = await copyText(readText());
    showNotice(ok ? t('Copied to clipboard') : t('Could not copy'));
  };

  const statusLabel = validation.valid
    ? t('Valid')
    : validation.issueCount != null && validation.issueCount > 1
      ? t('{count} errors (line {line})', { count: validation.issueCount, line: (validation.line ?? 0) + 1 })
      : validation.line != null
        ? t('Error (line {line})', { line: validation.line + 1 })
        : t('Invalid');

  return (
    <div className={`structured-text-editor${className ? ` ${className}` : ''}`}>
      <div className="structured-text-editor__toolbar" role="toolbar" aria-label={t('Structured text tools')}>
        <StructuredTextLanguageToggle
          language={language}
          onSwitch={onLanguageChange && !readOnly && editorReady ? (next) => void switchLanguage(next) : undefined}
        />
        <span className="structured-text-editor__toolbar-divider" aria-hidden />
        <div className="structured-text-editor__toolbar-actions">
          <StructuredTextToolbarButton
            label={t('Search')}
            tooltip={t('Find in document (⌘F · ⌘G next)')}
            icon={<IcSearch size={15} />}
            onClick={() => openStructuredTextSearch(viewRef.current)}
          />
          <StructuredTextToolbarButton
            label={t('Format')}
            tooltip={
              language === 'json'
                ? t('Pretty-print JSON — cleans high-confidence pastes (stringified, quotes, fences, assignments); never invents missing syntax')
                : t('Format YAML — cleans high-confidence pastes; never invents missing syntax')
            }
            icon={<IcBraces size={15} />}
            onClick={() => void applyTransform(formatStructuredText)}
            disabled={readOnly}
          />
          {language === 'json' ? (
            <>
              <StructuredTextToolbarButton
                label={t('Compact')}
                tooltip={t('Compact to one line (minify)')}
                icon={<IcRowsCompact size={15} />}
                onClick={() => void applyTransform(compactStructuredText)}
                disabled={readOnly}
              />
              <StructuredTextToolbarButton
                label={t('Stringify')}
                tooltip={t('Escape as JSON string (e.g. {example})', { example: '"{\\"a\\":1}"' })}
                icon={<IcQuotes size={15} />}
                onClick={() => void applyTransform(stringifyStructuredTextDocument)}
                disabled={readOnly}
              />
            </>
          ) : null}
          <StructuredTextToolbarButton
            label={t('Collapse all')}
            tooltip={t('Collapse all nested blocks')}
            icon={<IcChevronDown size={15} />}
            onClick={() => {
              const view = viewRef.current;
              if (view) foldAll(view);
            }}
          />
          <StructuredTextToolbarButton
            label={t('Expand all')}
            tooltip={t('Expand all nested blocks')}
            icon={<IcArrowUp size={15} />}
            onClick={() => {
              const view = viewRef.current;
              if (view) unfoldAll(view);
            }}
          />
          <StructuredTextToolbarButton
            label={t('Copy')}
            tooltip={t('Copy to clipboard')}
            icon={<IcCopy size={15} />}
            onClick={() => void copyAll()}
          />
        </div>
        <span
          className={`structured-text-editor__status${validation.valid ? ' structured-text-editor__status--ok' : ' structured-text-editor__status--err'}`}
          role="status"
          title={validation.message}
        >
          {statusLabel}
        </span>
      </div>
      {notice ? (
        <div className="structured-text-editor__notice" role="status">
          {notice}
        </div>
      ) : null}
      <div className="structured-text-editor__surface copy-surface">
        <div
          ref={hostRef}
          className="structured-text-editor__host"
          style={
            minHeight > 0
              ? ({ ['--structured-text-min-height' as string]: `${minHeight}px` } as CSSProperties)
              : undefined
          }
        />
        <CopyContentButton
          hasContent={hasText}
          getPayload={() => {
            const text = readText();
            return text ? { text } : null;
          }}
        />
      </div>
    </div>
  );
}
