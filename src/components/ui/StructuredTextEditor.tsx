import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { EditorView } from '@codemirror/view';
import { EditorState } from '@codemirror/state';
import { foldAll, unfoldAll } from '@codemirror/language';
import {
  IcArrowLeft,
  IcArrowRight,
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
  commitLocalStructuredTextEdit,
  replaceStructuredTextDoc,
  syncStructuredTextDocFromProp,
} from '../../lib/structuredTextEditorSync';
import { observeStructuredTextHostResize, openStructuredTextSearch } from '../../lib/structuredTextEditorLayout';
import {
  compactStructuredText,
  convertJsonToYaml,
  convertYamlToJson,
  emptyTextForLanguageSwitch,
  formatStructuredText,
  stringifyStructuredTextDocument,
  validateStructuredText,
  type StructuredTextLanguage,
  type StructuredTextValidation,
  type StructuredTextFormatResult,
} from '../../lib/structuredText';
import { describeStructuredTextLosses } from '../../lib/structuredTextLossless';
import { copyText } from '../../lib/clipboard';
import { CopyContentButton } from './CopyContentButton';
import { useDebouncedEmit } from '../../hooks/useDebouncedEmit';
import { useEphemeralNotice } from '../../hooks/useEphemeralNotice';

const DEFAULT_DEBOUNCE_MS = 150;

export type ConfirmStructuredTextLoss = (action: string, description: string) => Promise<boolean>;

export type StructuredTextEditorProps = {
  value: string;
  onChange?: (value: string) => void;
  language: StructuredTextLanguage;
  onLanguageChange?: (language: StructuredTextLanguage) => void;
  /** Atomically persist converted content + target language (avoids prop sync races). */
  onConvert?: (text: string, language: StructuredTextLanguage) => void;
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
  onConvert,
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

  const { lastEmitted, flush: flushEmit, schedule: scheduleEmit } = useDebouncedEmit(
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

  const baseExtensions = useMemo(
    () => (compartments: ReturnType<typeof createStructuredTextCompartments>) =>
      buildStructuredTextExtensions(compartments, language, readOnly, [], scheduleChange),
    [language, readOnly, scheduleChange],
  );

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

  /** Resolves true when `result` may replace the text that is still in the editor. */
  const mayReplace = useCallback(
    async (result: StructuredTextFormatResult & { ok: true }, action: string, source: string) => {
      if (!result.losses) return true;
      const description = describeStructuredTextLosses(result.losses);
      if (!confirmLoss) {
        showNotice(`${action} skipped: ${description}`, 6000);
        return false;
      }
      const view = viewRef.current;
      const accepted = await confirmLoss(action, description);
      // The tab may have been closed, switched or edited while the question was open.
      if (!accepted || viewRef.current !== view) return false;
      if (view?.state.doc.toString() === source) return true;
      showNotice(`${action} skipped: the text changed in the meantime.`, 6000);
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
      if (result.losses && !(await mayReplace(result, 'Format', current))) return;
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

  /**
   * An empty document takes the empty form of the new language (`{}` for JSON, nothing for YAML).
   * Decided on the editor's own text: the saved value can be a few keystrokes behind it.
   * Returns false when the document has content, which a language switch never changes.
   */
  const switchEmptyDocument = useCallback(
    (next: StructuredTextLanguage): boolean => {
      const view = viewRef.current;
      const compartments = compartmentsRef.current;
      if (!view || !compartments || readOnly || !onConvert) return false;
      const empty = emptyTextForLanguageSwitch(view.state.doc.toString(), next);
      if (empty === null) return false;
      syncedLanguageRef.current = next;
      languageRef.current = next;
      // Not an undo step: undo should not bring the other language's empty text back.
      replaceStructuredTextDoc(view, empty, { recordHistory: false });
      lastEmitted.current = empty;
      holdPropSyncRef.current = true;
      view.dispatch({
        effects: compartments.language.reconfigure(structuredTextLanguageExtensions(next)),
      });
      pushValidation(empty, next);
      onConvert(empty, next);
      return true;
    },
    [lastEmitted, onConvert, pushValidation, readOnly],
  );

  const handleLanguageChange = useCallback(
    (next: StructuredTextLanguage) => {
      if (next === languageRef.current) return;
      if (switchEmptyDocument(next)) return;
      onLanguageChange?.(next);
    },
    [onLanguageChange, switchEmptyDocument],
  );

  const applyConvert = useCallback(async () => {
    if (readOnly) return;
    const view = viewRef.current;
    const compartments = compartmentsRef.current;
    const source = languageRef.current;
    const target: StructuredTextLanguage = source === 'json' ? 'yaml' : 'json';
    if (switchEmptyDocument(target)) {
      viewRef.current?.focus();
      showNotice(`Switched to ${target.toUpperCase()} mode`, 4000);
      return;
    }
    const current = view?.state.doc.toString() ?? value;

    const result = target === 'yaml' ? convertJsonToYaml(current) : convertYamlToJson(current);
    if (!result.ok) {
      const hint =
        source === 'json'
          ? 'Paste valid JSON first, or switch the toggle to YAML for YAML → JSON.'
          : 'Paste valid YAML first, or switch the toggle to JSON for JSON → YAML.';
      showNotice(`${result.error} ${hint}`, 6000);
      return;
    }

    const action = `Convert to ${target.toUpperCase()}`;
    if (result.losses && !(await mayReplace(result, action, current))) return;

    const reconfigureLanguage = () => {
      if (!view || !compartments) return;
      syncedLanguageRef.current = target;
      view.dispatch({
        effects: compartments.language.reconfigure(structuredTextLanguageExtensions(target)),
      });
      view.focus();
    };

    if (result.text === current) {
      lastEmitted.current = result.text;
      holdPropSyncRef.current = true;
      pushValidation(result.text, target);
      reconfigureLanguage();
      if (onConvert) {
        onConvert(result.text, target);
      } else {
        onLanguageChange?.(target);
      }
      showNotice(`Switched to ${target.toUpperCase()} mode`, 4000);
      return;
    }

    clearNotice();
    if (view) {
      commitLocalStructuredTextEdit(view, result.text, lastEmitted, holdPropSyncRef);
    } else {
      lastEmitted.current = result.text;
      holdPropSyncRef.current = true;
    }
    pushValidation(result.text, target);
    reconfigureLanguage();

    if (onConvert) {
      onConvert(result.text, target);
    } else {
      flushEmit(result.text);
      onLanguageChange?.(target);
    }

    showNotice(
      target === 'yaml' ? 'Converted JSON → YAML' : 'Converted YAML → JSON',
      5000,
    );
  }, [
    clearNotice,
    flushEmit,
    mayReplace,
    onConvert,
    onLanguageChange,
    pushValidation,
    readOnly,
    showNotice,
    switchEmptyDocument,
    value,
  ]);

  const readText = useCallback(() => viewRef.current?.state.doc.toString() ?? value, [value]);

  const copyAll = async () => {
    const ok = await copyText(readText());
    showNotice(ok ? 'Copied to clipboard' : 'Could not copy');
  };

  const statusLabel = validation.valid
    ? 'Valid'
    : validation.issueCount != null && validation.issueCount > 1
      ? `${validation.issueCount} errors (line ${(validation.line ?? 0) + 1})`
      : validation.line != null
        ? `Error (line ${validation.line + 1})`
        : 'Invalid';

  return (
    <div className={`structured-text-editor${className ? ` ${className}` : ''}`}>
      <div className="structured-text-editor__toolbar" role="toolbar" aria-label="Structured text tools">
        <StructuredTextLanguageToggle
          language={language}
          onLanguageChange={onLanguageChange ? handleLanguageChange : undefined}
        />
        <span className="structured-text-editor__toolbar-divider" aria-hidden />
        <button
          type="button"
          className="btn btn--secondary btn--small structured-text-editor__convert-btn"
          disabled={readOnly || !editorReady}
          title={
            language === 'json'
              ? 'Parse document as JSON and convert to YAML'
              : 'Parse document as YAML and convert to JSON'
          }
          onClick={() => void applyConvert()}
        >
          {language === 'json' ? (
            <>
              <IcArrowRight size={14} />
              <span>Convert to YAML</span>
            </>
          ) : (
            <>
              <IcArrowLeft size={14} />
              <span>Convert to JSON</span>
            </>
          )}
        </button>
        <span className="structured-text-editor__toolbar-divider" aria-hidden />
        <div className="structured-text-editor__toolbar-actions">
          <StructuredTextToolbarButton
            label="Search"
            tooltip="Find in document (⌘F · ⌘G next)"
            icon={<IcSearch size={15} />}
            onClick={() => openStructuredTextSearch(viewRef.current)}
          />
          <StructuredTextToolbarButton
            label="Format"
            tooltip={
              language === 'json'
                ? 'Pretty-print JSON — cleans high-confidence pastes (stringified, quotes, fences, assignments); never invents missing syntax'
                : 'Format YAML — cleans high-confidence pastes; never invents missing syntax'
            }
            icon={<IcBraces size={15} />}
            onClick={() => void applyTransform(formatStructuredText)}
            disabled={readOnly}
          />
          {language === 'json' ? (
            <>
              <StructuredTextToolbarButton
                label="Compact"
                tooltip="Compact to one line (minify)"
                icon={<IcRowsCompact size={15} />}
                onClick={() => void applyTransform(compactStructuredText)}
                disabled={readOnly}
              />
              <StructuredTextToolbarButton
                label="Stringify"
                tooltip='Escape as JSON string (e.g. "{\"a\":1}")'
                icon={<IcQuotes size={15} />}
                onClick={() => void applyTransform(stringifyStructuredTextDocument)}
                disabled={readOnly}
              />
            </>
          ) : null}
          <StructuredTextToolbarButton
            label="Collapse all"
            tooltip="Collapse all nested blocks"
            icon={<IcChevronDown size={15} />}
            onClick={() => {
              const view = viewRef.current;
              if (view) foldAll(view);
            }}
          />
          <StructuredTextToolbarButton
            label="Expand all"
            tooltip="Expand all nested blocks"
            icon={<IcArrowUp size={15} />}
            onClick={() => {
              const view = viewRef.current;
              if (view) unfoldAll(view);
            }}
          />
          <StructuredTextToolbarButton
            label="Copy"
            tooltip="Copy to clipboard"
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
