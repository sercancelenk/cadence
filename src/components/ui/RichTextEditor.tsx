import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type MutableRefObject } from 'react';
import { SYNC_BEFORE_APPLY } from '../../lib/syncApplyGuard';
import { registerBeforeFlushHook, trackUserOperation } from '../../lib/pendingSaveFlush';
import { registerNoteEditorBusyProbe } from '../../lib/noteEditorBusy';
import { createPortal } from 'react-dom';
import type { Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import type { RichTextBodyFormat, RichTextDoc, RichTextPayload } from '../../lib/richText';
import {
  serializeRichDoc,
} from '../../lib/richText';
import { canonicalDocSignature } from '../../lib/richTextBody';
import { applyCodeBlockLanguage } from '../../lib/richTextCodeBlock';
import { isComposingKey } from '../../lib/imeKey';
import { createFreeEscapeExtension } from '../../lib/richTextFreeEscape';
import { createRichTextExtensions, isSafeEditorLinkUrl } from '../../lib/richTextEditorExtensions';
import {
  decidePendingExternalFlush,
  shouldClearPendingOnPropsEcho,
} from '../../lib/richTextExternalSync';
import { createSlashCommandExtension } from '../../lib/richTextSlashCommand';
import { createAiSlashItems } from '../../lib/richTextSlashItems';
import { availableAiActions, type AiHost } from '../../lib/ai/entryPoints';
import type { AiEditorTarget } from '../../lib/ai/editorTarget';
import { readRichTextToolbarState } from '../../lib/richTextToolbarState';
import { useEditorToolbarState } from '../../hooks/useEditorToolbarState';
import { EditorIcon } from './EditorIcon';
import { RichTextBubbleToolbar } from './RichTextBubbleToolbar';
import {
  attachmentUri,
  parseAttachmentId,
  type RichTextAttachmentScope,
} from '../../lib/richTextAttachmentUri';
import {
  dataTransferHasImageFiles,
  electronAttachmentsAvailable,
  pickImageFile,
  readDataTransferImageFile,
  releaseAttachmentBlobUrls,
  resolveAttachmentDisplayUrl,
  storeRichTextFile,
  storeRichTextImage,
} from '../../lib/richTextAttachmentStore';
import {
  fetchRichTextAttachmentUserId,
  primeRichTextAttachmentUserId,
} from '../../lib/richTextAttachmentUser';
import { collectAttachmentIds } from '../../lib/richTextDocAttachments';
import {
  fileAttachmentNode,
  insertAttachmentBlock,
  isFileAttachmentId,
  pickFiles,
  readDataTransferFiles,
} from '../../lib/richTextFileAttachment';
import { FILE_NOTICE_EVENT } from '../../lib/richTextFileChip';
import { noteImportExtension } from '../../lib/noteImport';
import { normalizeDocAttachmentsForStorage } from '../../lib/richTextDocAttachments';
import { formatDateChipLabel, todayIsoDate } from '../../lib/richTextDateChip';
import {
  findRichTextEditorImage,
  resolveRichTextImageLightboxSrc,
} from '../../lib/richTextImageLightbox';
import { resolveRichTextContent } from '../../lib/richTextImport';
import { insertMarkdownPaste, shouldPasteClipboardAsMarkdown } from '../../lib/richTextPaste';
import {
  serializeRichNodesToClipboardPlainText,
  writeRichClipboard,
} from '../../lib/richTextClipboard';
import {
  handleRichTextEditableLinkClick,
  handleRichTextPreviewLinkClick,
} from '../../lib/richTextPreviewLinks';
import { EDITOR_CHANGE_DEBOUNCE_MS, editorFlushDelayMs } from '../../lib/saveTiming';
import { RichTextImageLightbox } from './RichTextImageLightbox';
import { RichTextFindController } from './RichTextFindController';
import { useOptionalToast } from './Toast';
import { Tooltip } from './Tooltip';
import { t } from '../../lib/i18n';

/** Coalesce parent updates — editor stays instant; persist layer debounces again. */
const DEFAULT_ON_CHANGE_DEBOUNCE_MS = EDITOR_CHANGE_DEBOUNCE_MS;

export type RichTextEditorProps = {
  value?: RichTextDoc | string | null;
  valueFormat?: RichTextBodyFormat | 'auto';
  onChange?: (payload: RichTextPayload) => void;
  onBlur?: () => void;
  placeholder?: string;
  editable?: boolean;
  className?: string;
  toolbar?: boolean;
  minHeight?: number;
  /** Debounce `onChange` (ms). Default {@link EDITOR_CHANGE_DEBOUNCE_MS}. Set 0 to fire synchronously. */
  onChangeDebounceMs?: number;
  /** Optional hook for insert errors (oversized image, etc.). */
  onEditorNotice?: (message: string) => void;
  /** Scope for sidecar image files (note/todo id). Required for paste/upload. */
  attachmentScope?: RichTextAttachmentScope;
  /** Signed-in user id — scopes attachments on disk / IndexedDB. */
  attachmentUserId?: string;
  /** When true, toolbar stays visible while scrolling the surrounding pane. */
  stickyToolbar?: boolean;
  /** When set, the toolbar renders into this element (e.g. sticky chrome above the editor). */
  toolbarMountEl?: HTMLElement | null;
  /** Fired when local edits are pending vs flushed to `onChange`. */
  onSaveStateChange?: (state: 'idle' | 'pending' | 'saved') => void;
  /** Focus the editor once when it becomes editable (e.g. new note). */
  autoFocus?: boolean;
  onAutoFocusHandled?: () => void;
  /**
   * Opt-in: Escape that nothing inside the editor needed. Whatever is open in it (the slash menu, find, the link, image
   * and date fields, an enlarged picture) takes the Escape first and closes alone. ProseMirror marks every Escape as
   * handled, so a host cannot tell the two apart from the event.
   */
  onEscape?: () => void;
  /**
   * Opt-in: when provided, the selection bubble shows “Create task”.
   * Notes wire this; todos/people/utilities omit it (no UI change).
   */
  onCreateTaskFromSelection?: (title: string) => void;
  /**
   * Opt-in AI actions (notes only). When AI is enabled and a handler is given, the slash menu
   * gains an "AI" entry and the selection bubble a single ✨ menu. The handler receives the
   * action id and the selection (or the whole note for the slash menu when nothing is selected).
   */
  aiEnabled?: boolean;
  /** Which editor this is, so it only offers the actions that fit (default `notes`). */
  aiHost?: AiHost;
  onAiAction?: (actionId: string, text: string, target: AiEditorTarget) => void;
  /** Hands the live editor to a read-only consumer (e.g. the copy-content button); `null` on teardown. */
  onEditorReady?: (editor: Editor | null) => void;
  /** Accessible name of the editable area, for editors with no visible label. Read once, at mount. */
  ariaLabel?: string;
  /**
   * Notes only: the note this editor shows. While set, outside writers can ask whether the editor may still
   * write its own copy of the body (focused, unsaved typing, or a queued outside value) — see
   * src/lib/noteEditorBusy.ts.
   */
  busyProbeNoteId?: string;
};

function contentKey(
  value: RichTextDoc | string | null | undefined,
  valueFormat: RichTextBodyFormat | 'auto',
): string {
  const formatArg = valueFormat === 'auto' ? undefined : valueFormat;
  // Signature only — `bodyFormat` can flip (auto → prosemirror) before the
  // parent body string catches up; a format-prefixed key would run setContent
  // with stale empty props and reset the caret on the first keystroke.
  return canonicalDocSignature(value, formatArg);
}

/** Used by the external-sync paths, which compare against incoming props. */
function docSignatureFromEditor(ed: Editor): string {
  return canonicalDocSignature(ed.getJSON() as RichTextDoc, 'prosemirror');
}

/**
 * One pass over the open document per flush: read it, normalize attachments,
 * serialize once. The signature doubles as the change detector here and as the
 * persisted body downstream, so nothing re-derives it.
 */
function payloadFromEditor(ed: Editor): RichTextPayload & { docSignature: string } {
  const doc = normalizeDocAttachmentsForStorage(ed.getJSON() as RichTextDoc);
  return { doc, plainText: ed.getText(), docSignature: serializeRichDoc(doc) };
}

const HYDRATION_TX_META = 'cadenceHydration';

/** Stores a picture or any other file and returns the node that shows it. */
async function storeAsNode(file: File, scope: RichTextAttachmentScope, uid: string) {
  if (!file.type.startsWith('image/')) {
    const { attachmentId } = await storeRichTextFile(file, scope, uid);
    return fileAttachmentNode(attachmentId, file.name, file.size);
  }
  const { attachmentId, src, alt, width, height } = await storeRichTextImage(file, scope, uid, file.name);
  return {
    type: 'image',
    attrs: { src: await resolveAttachmentDisplayUrl(src, uid), attachmentId, alt: alt ?? null, width, height },
  };
}

/** Where in the document a drop landed; undefined when the point is outside the text. */
function dropPosition(view: EditorView, event: DragEvent): number | undefined {
  try {
    return view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
  } catch {
    return undefined;
  }
}

type ImageLightboxState = {
  src: string;
  alt: string;
  loading: boolean;
};

/**
 * Replace document from props without moving the caret unless the structure
 * makes the previous selection invalid (never force end-of-doc).
 */
function setExternalContentPreservingSelection(editor: Editor, content: RichTextDoc): void {
  const { from, to, empty } = editor.state.selection;
  const hadFocus = editor.view.hasFocus();

  editor.commands.setContent(content, false);

  if (!hadFocus) return;

  const docSize = editor.state.doc.content.size;
  const safeFrom = Math.max(0, Math.min(from, docSize));
  const safeTo = Math.max(0, Math.min(to, docSize));

  try {
    editor.commands.setTextSelection(
      empty ? { from: safeFrom, to: safeFrom } : { from: safeFrom, to: safeTo },
    );
    editor.view.focus();
  } catch {
    // Structural mismatch — leave ProseMirror default; do not jump to end.
  }
}

async function hydrateAttachmentImages(editor: Editor, userId: string): Promise<void> {
  const pendingIds = new Set<string>();
  editor.state.doc.descendants((node) => {
    if (node.type.name !== 'image') return;
    const src = String(node.attrs.src ?? '');
    const id = (node.attrs.attachmentId as string) || parseAttachmentId(src);
    // An attached file is not a picture: it keeps its stable address and is read only when the user opens it.
    if (id && !isFileAttachmentId(id)) pendingIds.add(id);
  });
  if (!pendingIds.size) return;

  const displayById = new Map<string, string>();
  await Promise.all(
    [...pendingIds].map(async (id) => {
      const displayUrl = await resolveAttachmentDisplayUrl(attachmentUri(id), userId);
      if (!displayUrl.startsWith('blob:')) return;
      displayById.set(id, displayUrl);
    }),
  );
  if (!displayById.size) return;

  let tr = editor.state.tr;
  let changed = false;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'image') return;
    const src = String(node.attrs.src ?? '');
    const id = (node.attrs.attachmentId as string) || parseAttachmentId(src);
    if (!id) return;
    const displayUrl = displayById.get(id);
    if (!displayUrl || displayUrl === src) return;
    tr = tr.setNodeMarkup(pos, undefined, {
      ...node.attrs,
      src: displayUrl,
      attachmentId: id,
    });
    changed = true;
  });

  if (changed) {
    tr.setMeta('addToHistory', false);
    tr.setMeta(HYDRATION_TX_META, true);
    editor.view.dispatch(tr);
  }
}

/**
 * Reusable Cadence rich-text editor (Tiptap / ProseMirror).
 * Legacy markdown in → ProseMirror JSON out. Never persists HTML.
 *
 * Caret policy: the selection never moves unless the user moves it (click,
 * arrow keys, toolbar on a selection, paste, etc.). Autosave echoes and
 * attachment hydration must not call setContent or focus when content is
 * already equivalent; external setContent restores the prior selection when
 * possible and never jumps to end-of-document on failure.
 */
export function RichTextEditor({
  value,
  valueFormat = 'auto',
  onChange,
  onBlur,
  placeholder = t('Write here…'),
  editable = true,
  className = '',
  toolbar = true,
  minHeight = 280,
  onChangeDebounceMs = DEFAULT_ON_CHANGE_DEBOUNCE_MS,
  onEditorNotice,
  attachmentScope,
  attachmentUserId,
  stickyToolbar = false,
  toolbarMountEl = null,
  onSaveStateChange,
  autoFocus = false,
  onCreateTaskFromSelection,
  aiEnabled = false,
  onAiAction,
  aiHost,
  onAutoFocusHandled,
  onEscape,
  onEditorReady,
  ariaLabel,
  busyProbeNoteId,
}: RichTextEditorProps) {
  const [editorNotice, setEditorNotice] = useState<string | null>(null);
  const [imageLightbox, setImageLightbox] = useState<ImageLightboxState | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const toast = useOptionalToast();
  const unmountedRef = useRef(false);
  const showEditorNotice = useCallback(
    (message: string) => {
      if (unmountedRef.current) {
        // The note is no longer on screen, so its own notice would reach nobody.
        toast?.showWarning(t('Attachment not added'), message);
        return;
      }
      setEditorNotice(message);
      onEditorNotice?.(message);
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
      noticeTimer.current = setTimeout(() => setEditorNotice(null), 5000);
    },
    [onEditorNotice, toast],
  );

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onBlurRef = useRef(onBlur);
  onBlurRef.current = onBlur;
  const onSaveStateChangeRef = useRef(onSaveStateChange);
  onSaveStateChangeRef.current = onSaveStateChange;
  const onAutoFocusHandledRef = useRef(onAutoFocusHandled);
  onAutoFocusHandledRef.current = onAutoFocusHandled;
  const autoFocusRef = useRef(autoFocus);
  autoFocusRef.current = autoFocus;
  const editableRef = useRef(editable);
  editableRef.current = editable;
  const debounceMsRef = useRef(onChangeDebounceMs);
  debounceMsRef.current = onChangeDebounceMs;
  const pendingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** When the current unflushed typing burst began; caps the debounce so non-stop typing still flushes. */
  const burstStartedAt = useRef<number | null>(null);
  const editorRef = useRef<Editor | null>(null);
  const attachmentScopeRef = useRef(attachmentScope);
  attachmentScopeRef.current = attachmentScope;
  const attachmentUserIdRef = useRef(attachmentUserId);
  attachmentUserIdRef.current = attachmentUserId;
  const showEditorNoticeRef = useRef(showEditorNotice);
  showEditorNoticeRef.current = showEditorNotice;
  const insertImageRef = useRef<(file: Blob | File, alt?: string) => Promise<void>>(async () => {});
  const insertFilesRef = useRef<(files: File[], at?: number) => Promise<void>>(async () => {});
  const attachmentIdsRef = useRef<Set<string>>(new Set());
  const imageLightboxOpenRef = useRef(false);
  const lightboxRequestRef = useRef(0);
  const closeImageLightboxRef = useRef<() => void>(() => {});
  /** Suppress duplicate parent writes when mount/hydration normalizes JSON without edits. */
  const lastEmittedSig = useRef<string | null>(null);
  /**
   * True from the moment a real edit (a doc-changing, non-hydration transaction) is scheduled until the
   * next flush. Lets `flushChange` tell "nothing was typed" from "typed before the baseline existed".
   */
  const hasUnflushedEdit = useRef(false);
  /**
   * External value skipped while focused / debounce-pending. Applied at the
   * next blur/flush boundary so sync/restore cannot be dropped forever.
   * `queuedAtLocalGen` ties the queue to `localEditGen` so a later local emit
   * never gets silently reverted by a stale queued document.
   */
  const pendingExternalRef = useRef<{
    externalKey: string;
    value: RichTextDoc | string | null | undefined;
    formatArg: RichTextBodyFormat | undefined;
    queuedAtLocalGen: number;
  } | null>(null);
  /** Bumped when we actually emit onChange — used to drop stale queued externals. */
  const localEditGen = useRef(0);
  // hydrateAndTrack is declared below; ref avoids TDZ / circular hook deps.
  const hydrateAndTrackRef = useRef<(ed: Editor, userId: string) => Promise<void>>(async () => {});


  // In-editor find & replace (⌘F). `findOpenRef` mirrors the state so the
  // (stable) ProseMirror keydown handler can read/toggle it without stale
  // closures.
  const [findOpen, setFindOpen] = useState(false);
  const findOpenRef = useRef(false);
  findOpenRef.current = findOpen;

  const formatArg: RichTextBodyFormat | undefined =
    valueFormat === 'auto' ? undefined : valueFormat;

  const resolvedDoc = useMemo(
    () => resolveRichTextContent(value, formatArg),
    [value, formatArg],
  );

  const externalKey = contentKey(value, valueFormat);
  const lastExternalKey = useRef(externalKey);

  // The slash extension reads the AI items lazily, so toggling AI never rebuilds the editor.
  const onAiActionRef = useRef(onAiAction);
  onAiActionRef.current = onAiAction;
  const aiOn = aiEnabled && !!onAiAction;
  const aiSlashItems = useMemo(
    () =>
      aiOn
        ? createAiSlashItems(availableAiActions('slash', { aiEnabled: true, host: aiHost }), (id, text, target) =>
            onAiActionRef.current?.(id, text, target),
          )
        : [],
    [aiOn, aiHost],
  );
  const aiSlashItemsRef = useRef(aiSlashItems);
  aiSlashItemsRef.current = aiSlashItems;
  const onEscapeRef = useRef(onEscape);
  onEscapeRef.current = onEscape;
  const flushLocalPendingRef = useRef<() => void>(() => {});
  /** Closes what the toolbar has open (link, image, date); null while nothing is. */
  const closeToolbarFieldRef = useRef<(() => void) | null>(null);
  /** The same for the link field of the selection bubble. */
  const closeBubbleLinkRef = useRef<(() => void) | null>(null);
  const closeOpenLayer = useCallback((): boolean => {
    if (imageLightboxOpenRef.current) closeImageLightboxRef.current();
    else if (closeBubbleLinkRef.current) closeBubbleLinkRef.current();
    else if (closeToolbarFieldRef.current) closeToolbarFieldRef.current();
    else if (findOpenRef.current) setFindOpen(false);
    else return false;
    return true;
  }, []);
  const extensions = useMemo(
    () => [
      ...createRichTextExtensions(placeholder),
      createFreeEscapeExtension(() => {
        if (!onEscapeRef.current) return false;
        if (!closeOpenLayer()) {
          // The words of the last moment are still waiting for the pause in typing: the host gets them first.
          flushLocalPendingRef.current();
          onEscapeRef.current();
        }
        return true;
      }),
      createSlashCommandExtension({ getExtraItems: () => aiSlashItemsRef.current }),
    ],
    [closeOpenLayer, placeholder],
  );

  const syncBaselineFromEditor = useCallback((ed: Editor) => {
    lastEmittedSig.current = docSignatureFromEditor(ed);
  }, []);

  const tryAutoFocus = useCallback((ed: Editor) => {
    if (!autoFocusRef.current || !editableRef.current) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!autoFocusRef.current || !editableRef.current) return;
        const focused = ed.chain().focus('start').run();
        if (focused && ed.view.hasFocus()) {
          onAutoFocusHandledRef.current?.();
        }
      });
    });
  }, []);

  const flushChange = useCallback((ed: Editor) => {
    burstStartedAt.current = null;
    const payload = payloadFromEditor(ed);
    const sig = payload.docSignature;
    const edited = hasUnflushedEdit.current;
    hasUnflushedEdit.current = false;
    if (lastEmittedSig.current === null && !edited) {
      // Flushed before Tiptap's `create` event (a note switch flushes in the same commit that mounts the
      // new editor) and nothing was typed: the open document is the stored one, so it becomes the baseline.
      // Emitting here would rewrite the note's title and bump `updatedAt` just for opening it.
      lastEmittedSig.current = sig;
      onSaveStateChangeRef.current?.('idle');
      return;
    }
    if (sig === lastEmittedSig.current) {
      onSaveStateChangeRef.current?.('idle');
      return;
    }
    lastEmittedSig.current = sig;
    localEditGen.current += 1;
    onChangeRef.current?.(payload);
    onSaveStateChangeRef.current?.('saved');
  }, []);

  const flushPendingExternalRef = useRef<() => void>(() => {});

  const scheduleChange = useCallback(
    (ed: Editor) => {
      hasUnflushedEdit.current = true;
      onSaveStateChangeRef.current?.('pending');
      const ms = debounceMsRef.current;
      if (ms <= 0) {
        flushChange(ed);
        flushPendingExternalRef.current();
        return;
      }
      const now = Date.now();
      if (burstStartedAt.current === null) burstStartedAt.current = now;
      if (pendingTimer.current) clearTimeout(pendingTimer.current);
      pendingTimer.current = setTimeout(() => {
        pendingTimer.current = null;
        flushChange(ed);
        flushPendingExternalRef.current();
      }, Math.min(ms, editorFlushDelayMs(now, burstStartedAt.current)));
    },
    [flushChange],
  );

  const applyExternalDocument = useCallback(
    (
      ed: Editor,
      nextValue: RichTextDoc | string | null | undefined,
      nextFormat: RichTextBodyFormat | undefined,
      nextKey: string,
    ) => {
      lastExternalKey.current = nextKey;
      setExternalContentPreservingSelection(ed, resolveRichTextContent(nextValue, nextFormat));
      // Baseline from the live editor after setContent (canonical pre-sig can
      // diverge slightly from what ProseMirror materializes).
      syncBaselineFromEditor(ed);
      const uid = attachmentUserIdRef.current;
      if (uid) {
        void hydrateAndTrackRef.current(ed, uid);
      }
    },
    [syncBaselineFromEditor],
  );

  const flushPendingExternal = useCallback(() => {
    const pending = pendingExternalRef.current;
    const ed = editorRef.current;
    if (!pending || !ed) return;

    const incomingSig = canonicalDocSignature(pending.value, pending.formatArg);
    const liveSig = docSignatureFromEditor(ed);
    const decision = decidePendingExternalFlush({
      hasPending: true,
      hasFocus: ed.view.hasFocus(),
      hasPendingTimer: pendingTimer.current !== null,
      incomingSig,
      liveSig,
      lastEmittedSig: lastEmittedSig.current,
      queuedAtLocalGen: pending.queuedAtLocalGen,
      localEditGen: localEditGen.current,
    });

    if (decision.action === 'wait') return;

    pendingExternalRef.current = null;

    if (decision.action === 'ack' || decision.action === 'drop-stale') {
      // Ack the key so the same stale props do not re-queue forever; keep live.
      lastExternalKey.current = pending.externalKey;
      lastEmittedSig.current = liveSig;
      return;
    }

    applyExternalDocument(ed, pending.value, pending.formatArg, pending.externalKey);
  }, [applyExternalDocument]);
  flushPendingExternalRef.current = flushPendingExternal;

  const flushLocalPending = useCallback(() => {
    if (pendingTimer.current) {
      clearTimeout(pendingTimer.current);
      pendingTimer.current = null;
    }
    const ed = editorRef.current;
    if (ed) flushChange(ed);
  }, [flushChange]);
  flushLocalPendingRef.current = flushLocalPending;

  const flushPending = useCallback(() => {
    flushLocalPending();
    flushPendingExternal();
  }, [flushLocalPending, flushPendingExternal]);

  useEffect(() => {
    return () => {
      // Unmount: persist local edits only — never apply queued external docs
      // into an editor that is tearing down.
      flushLocalPending();
      pendingExternalRef.current = null;
      releaseAttachmentBlobUrls(attachmentIdsRef.current);
      attachmentIdsRef.current.clear();
    };
  }, [flushLocalPending]);

  useEffect(() => {
    const onBeforeSync = () => flushPending();
    window.addEventListener(SYNC_BEFORE_APPLY, onBeforeSync);
    return () => window.removeEventListener(SYNC_BEFORE_APPLY, onBeforeSync);
  }, [flushPending]);

  // Flush the debounced onChange buffer whenever a consumer drains pending
  // saves (version restore, "Save version", delete, pre-sync apply). Without
  // this the last <=120ms of typing could be missed by those code paths since
  // the editor stays mounted (so the unmount flush never fires). Runs in the
  // 'editor' phase so locked-note encryption (default phase) sees this content.
  useEffect(() => registerBeforeFlushHook(() => flushPending(), 'editor'), [flushPending]);

  // Before paint: an agent's change must not slip in between an editor that took the text and this check.
  useLayoutEffect(() => {
    if (!busyProbeNoteId) return;
    return registerNoteEditorBusyProbe(busyProbeNoteId, () => {
      const ed = editorRef.current;
      // `isFocused` follows the editor's focus/blur events; `view.hasFocus()` is what the queueing above reads.
      const focused = !!ed && !ed.isDestroyed && (ed.isFocused || ed.view.hasFocus());
      return focused || pendingTimer.current !== null || pendingExternalRef.current !== null;
    });
  }, [busyProbeNoteId]);

  const trackAttachmentId = useCallback((id: string) => {
    attachmentIdsRef.current.add(id);
  }, []);

  // Paste, drop and the image button all land here. The image reaches the workspace only after it is
  // stored (and then through the editor debounce), so a sign-out waits for this to finish.
  const insertImageFromFile = useCallback((file: Blob | File, alt?: string) => trackUserOperation(async () => {
    const scope = attachmentScopeRef.current;
    const ed = editorRef.current;
    if (!scope) {
      showEditorNoticeRef.current(t('Open a note or task to attach images.'));
      return;
    }
    if (!ed) return;
    const uid = await fetchRichTextAttachmentUserId(attachmentUserIdRef.current);
    attachmentUserIdRef.current = uid;
    if (electronAttachmentsAvailable() && uid === 'anonymous') {
      showEditorNoticeRef.current(t('Sign in to attach images in the desktop app.'));
      return;
    }
    try {
      const stored = await storeRichTextImage(file, scope, uid, alt);
      trackAttachmentId(stored.attachmentId);
      let src = await resolveAttachmentDisplayUrl(stored.src, uid);
      if (!src.startsWith('blob:')) {
        showEditorNoticeRef.current(
          t('Image saved but could not be displayed. Restart the app (⌘Q → npm run dev).'),
        );
        return;
      }
      ed
        .chain()
        .focus()
        .insertContent({
          type: 'image',
          attrs: {
            src,
            attachmentId: stored.attachmentId,
            alt: stored.alt ?? null,
            width: stored.width ?? null,
            height: stored.height ?? null,
          },
        })
        .run();
    } catch (err) {
      showEditorNoticeRef.current(
        err instanceof Error ? err.message : t('Could not attach image.'),
      );
    }
  }), [trackAttachmentId]);

  insertImageRef.current = insertImageFromFile;

  // Files go in one after another, each into the note only once it is stored. A failure names its file and the
  // rest still go in. `at` is where a drop landed; otherwise they go where the caret was.
  const insertFiles = useCallback((files: File[], at?: number) => trackUserOperation(async () => {
    const scope = attachmentScopeRef.current;
    const ed = editorRef.current;
    if (!scope || !ed || files.length === 0) return;
    // Storing takes a moment: the place follows whatever the user types meanwhile, and their selection is left alone.
    let pos = at ?? ed.state.selection.to;
    const follow = ({ transaction }: { transaction: Transaction }) => {
      pos = transaction.mapping.map(pos);
    };
    ed.on('transaction', follow);
    const failures: string[] = [];
    try {
      const uid = await fetchRichTextAttachmentUserId(attachmentUserIdRef.current);
      attachmentUserIdRef.current = uid;
      if (electronAttachmentsAvailable() && uid === 'anonymous') {
        failures.push(t('Sign in to attach files in the desktop app.'));
        return;
      }
      for (const [i, file] of files.entries()) {
        try {
          const node = await storeAsNode(file, scope, uid);
          // The note was closed or locked meanwhile. The user's own files are intact; ours is cleaned up later.
          // The editor object outlives its place on screen for a moment; nothing it takes then is saved.
          if (unmountedRef.current || ed.isDestroyed || !ed.isEditable) {
            const names = files.slice(i).map((f) => `“${f.name}”`).join(', ');
            failures.push(t('Not added, because the note was closed first: {names}.', { names }));
            break;
          }
          trackAttachmentId(node.attrs.attachmentId);
          pos = insertAttachmentBlock(ed, pos, node);
        } catch (err) {
          failures.push(err instanceof Error ? err.message : t('“{name}” could not be added.', { name: file.name }));
        }
      }
    } finally {
      ed.off('transaction', follow);
      if (failures.length) showEditorNoticeRef.current(failures.join(' '));
    }
  }), [trackAttachmentId]);
  insertFilesRef.current = insertFiles;

  const closeImageLightbox = useCallback(() => {
    lightboxRequestRef.current += 1;
    setImageLightbox(null);
  }, []);
  closeImageLightboxRef.current = closeImageLightbox;

  useEffect(() => {
    imageLightboxOpenRef.current = imageLightbox !== null;
  }, [imageLightbox]);

  const openImageLightbox = useCallback(
    async (img: HTMLImageElement) => {
      const requestId = ++lightboxRequestRef.current;
      const alt = img.alt?.trim() || t('Image');
      setImageLightbox({ src: '', alt, loading: true });
      try {
        const src = await resolveRichTextImageLightboxSrc(img, attachmentUserIdRef.current);
        if (requestId !== lightboxRequestRef.current) return;
        if (!src) {
          setImageLightbox(null);
          showEditorNoticeRef.current(t('Could not open this image.'));
          return;
        }
        setImageLightbox({ src, alt, loading: false });
      } catch {
        if (requestId !== lightboxRequestRef.current) return;
        setImageLightbox(null);
        showEditorNoticeRef.current(t('Could not open this image.'));
      }
    },
    [],
  );

  /**
   * Always-edit: mod-click opens links / mod+shift copies; double-click images.
   * Read-only: plain-click opens links / mod copies; single-click images lightbox.
   */
  const handleEditorClickCapture = useCallback(
    (event: MouseEvent) => {
      if (editableRef.current) {
        void handleRichTextEditableLinkClick(event);
        return;
      }
      const img = findRichTextEditorImage(event.target);
      if (img) {
        event.preventDefault();
        event.stopPropagation();
        void openImageLightbox(img);
        return;
      }
      void handleRichTextPreviewLinkClick(event);
    },
    [openImageLightbox],
  );

  const handleEditorImageDoubleClick = useCallback(
    (event: MouseEvent) => {
      if (!editableRef.current) return;
      const img = findRichTextEditorImage(event.target);
      if (!img) return;
      event.preventDefault();
      event.stopPropagation();
      void openImageLightbox(img);
    },
    [openImageLightbox],
  );

  const hydrateAndTrack = useCallback(async (ed: Editor, userId: string) => {
    await hydrateAttachmentImages(ed, userId);
    for (const id of collectAttachmentIds(ed.getJSON() as RichTextDoc)) {
      attachmentIdsRef.current.add(id);
    }
  }, []);
  hydrateAndTrackRef.current = hydrateAndTrack;

  const editor = useEditor({
    extensions,
    content: resolvedDoc,
    editable,
    shouldRerenderOnTransaction: false,
    editorProps: {
      attributes: {
        class: 'rich-editor__prose',
        spellcheck: 'true',
        ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
      },
      // Compact plain text for any TipTap path that serializes the slice directly.
      clipboardTextSerializer: (slice) => {
        const raw = slice.content.toJSON() as RichTextDoc[] | RichTextDoc | null;
        const nodes = Array.isArray(raw) ? raw : raw ? [raw] : [];
        return serializeRichNodesToClipboardPlainText(nodes);
      },
      handleKeyDown: (_view, event) => {
        if ((event.metaKey || event.ctrlKey) && (event.key === 'f' || event.key === 'F')) {
          event.preventDefault();
          setFindOpen(true);
          return true;
        }
        if (event.key === 'Escape' && findOpenRef.current) {
          event.preventDefault();
          setFindOpen(false);
          return true;
        }
        if (event.key === 'Escape' && imageLightboxOpenRef.current) {
          event.preventDefault();
          closeImageLightboxRef.current();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        if (!editableRef.current) return false;
        const clipboard = event.clipboardData;
        if (!clipboard) return false;
        const ed = editorRef.current;

        if (attachmentScopeRef.current) {
          if (attachmentScopeRef.current.documentKind === 'note') {
            const { files, others } = readDataTransferFiles(clipboard);
            if (others > 0) {
              event.preventDefault();
              void insertFilesRef.current(files);
              return true;
            }
          }
          const file = readDataTransferImageFile(clipboard);
          if (file) {
            event.preventDefault();
            void insertImageRef.current(file);
            return true;
          }
          const html = clipboard.getData('text/html') ?? '';
          if (
            /<img\b/i.test(html) &&
            (html.includes('file://') || html.includes('webkit-fake-url'))
          ) {
            event.preventDefault();
            showEditorNoticeRef.current(
              t('Could not read the pasted image. Try drag-and-drop, or use Copy Image from the source app.'),
            );
            return true;
          }
        }

        // Inside a code fence, always paste as a text node — string insertContent
        // runs DOMParser and can split the fence on `<div>`, `<br>`, JSX, etc.
        if (ed?.isActive('codeBlock')) {
          const plain = clipboard.getData('text/plain');
          event.preventDefault();
          if (plain) {
            ed.chain().focus().insertContent({ type: 'text', text: plain }).run();
          }
          return true;
        }

        if (shouldPasteClipboardAsMarkdown(clipboard)) {
          if (ed && insertMarkdownPaste(ed, clipboard.getData('text/plain'))) {
            event.preventDefault();
            return true;
          }
        }

        return false;
      },
      handleDrop: (view, event) => {
        if (!editableRef.current) return false;
        if (!attachmentScopeRef.current) return false;
        const { files, others, folders } = readDataTransferFiles(event.dataTransfer);
        const onlyTextDocuments = files.every((f) => noteImportExtension(f.name) !== null);
        // Text documents keep opening as new notes when dropped (NotesPage); the File button attaches them.
        if (attachmentScopeRef.current.documentKind === 'note' && (folders > 0 || (others > 0 && !onlyTextDocuments))) {
          event.preventDefault();
          if (folders) showEditorNoticeRef.current(t('Folders cannot be attached. Attach the files inside, or a ZIP of the folder.'));
          void insertFilesRef.current(files, dropPosition(view, event));
          return true;
        }
        const file = readDataTransferImageFile(event.dataTransfer);
        if (!file) return false;
        event.preventDefault();
        void insertImageRef.current(file);
        return true;
      },
      handleDOMEvents: {
        dragover: (_view, event) => {
          if (!editableRef.current) return false;
          if (!attachmentScopeRef.current) return false;
          // While dragging, the browser only says that there are files, not which ones.
          const takesFiles =
            attachmentScopeRef.current.documentKind === 'note' && !!event.dataTransfer?.types?.includes('Files');
          if (!takesFiles && !dataTransferHasImageFiles(event.dataTransfer)) return false;
          event.preventDefault();
          return true;
        },
        // Preview + edit: compact copy so VS Code / WhatsApp / Notes match on-screen lines.
        copy: (view, event) => writeRichClipboard(view, event),
        cut: (view, event) => {
          if (!editableRef.current) return false;
          if (!writeRichClipboard(view, event)) return false;
          view.dispatch(view.state.tr.deleteSelection().scrollIntoView());
          return true;
        },
      },
    },
    onUpdate: ({ editor: ed, transaction }) => {
      editorRef.current = ed;
      if (!transaction.docChanged) return;
      if (transaction.getMeta(HYDRATION_TX_META)) {
        // Attachment display-URL swaps only — never advance the emit baseline
        // (async hydration can race with typed edits already debounced).
        return;
      }
      if (!editableRef.current) {
        syncBaselineFromEditor(ed);
        return;
      }
      scheduleChange(ed);
    },
    onCreate: ({ editor: ed }) => {
      editorRef.current = ed;
      // An edit made before this event must still be emitted: taking the baseline from the already
      // edited document would make the next flush see "nothing changed" and drop it.
      if (!hasUnflushedEdit.current) syncBaselineFromEditor(ed);
      tryAutoFocus(ed);
      void fetchRichTextAttachmentUserId(attachmentUserIdRef.current).then((uid) => {
        attachmentUserIdRef.current = uid;
        void hydrateAndTrackRef.current(ed, uid);
      });
    },
    onBlur: () => {
      flushPending();
      onBlurRef.current?.();
    },
  });

  editorRef.current = editor;

  const onEditorReadyRef = useRef(onEditorReady);
  onEditorReadyRef.current = onEditorReady;
  useEffect(() => {
    onEditorReadyRef.current?.(editor);
    return () => onEditorReadyRef.current?.(null);
  }, [editor]);

  useEffect(() => {
    if (!editor) return;
    if (externalKey === lastExternalKey.current) return;

    const incomingSig = canonicalDocSignature(value, formatArg);
    const liveSig = docSignatureFromEditor(editor);

    // Parent echoed our own onChange, or editor already matches — never setContent.
    if (incomingSig === lastEmittedSig.current || incomingSig === liveSig) {
      lastExternalKey.current = externalKey;
      lastEmittedSig.current = liveSig;
      const pending = pendingExternalRef.current;
      if (pending) {
        const pendingSig = canonicalDocSignature(pending.value, pending.formatArg);
        if (
          shouldClearPendingOnPropsEcho({
            hasPending: true,
            pendingSig,
            incomingSig,
            liveSig,
            queuedAtLocalGen: pending.queuedAtLocalGen,
            localEditGen: localEditGen.current,
          })
        ) {
          pendingExternalRef.current = null;
        }
      }
      return;
    }

    // Parent props lag local typing (debounced onChange) or body/format split —
    // never clobber focused/pending editor state with stale empty content.
    // Queue the latest external value and apply it after blur/flush.
    if (
      incomingSig !== liveSig &&
      (editor.view.hasFocus() || pendingTimer.current !== null)
    ) {
      pendingExternalRef.current = {
        externalKey,
        value,
        formatArg,
        queuedAtLocalGen: localEditGen.current,
      };
      return;
    }

    pendingExternalRef.current = null;
    applyExternalDocument(editor, value, formatArg, externalKey);
  }, [editor, externalKey, value, formatArg, applyExternalDocument]);

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    if (!autoFocus || !editor || !editable) return;
    tryAutoFocus(editor);
  }, [autoFocus, editor, editable, tryAutoFocus]);

  const prevEditableRef = useRef(editable);
  useLayoutEffect(() => {
    const wasEditable = prevEditableRef.current;
    prevEditableRef.current = editable;
    if (wasEditable && !editable) {
      flushPending();
    }
  }, [editable, flushPending]);

  attachmentUserIdRef.current = attachmentUserId;
  primeRichTextAttachmentUserId(attachmentUserId);

  useEffect(() => {
    let cancelled = false;
    void fetchRichTextAttachmentUserId(attachmentUserId).then((uid) => {
      if (cancelled) return;
      attachmentUserIdRef.current = uid;
      if (editor) {
        void hydrateAndTrack(editor, uid);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [attachmentUserId, editor, hydrateAndTrack]);

  useEffect(() => {
    if (!editor) return;
    const uid = attachmentUserIdRef.current;
    if (!uid) return;
    void hydrateAndTrack(editor, uid);
  }, [editor, externalKey, hydrateAndTrack]);


  // Chips are plain DOM inside the editor; what they have to say arrives as an event.
  const rootRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const onNotice = (e: Event) => showEditorNoticeRef.current((e as CustomEvent<string>).detail);
    root.addEventListener(FILE_NOTICE_EVENT, onNotice);
    return () => root.removeEventListener(FILE_NOTICE_EVENT, onNotice);
  }, []);

  const toolbarNode =
    toolbar && editor ? (
      <RichTextToolbar
        editor={editor}
        onNotice={showEditorNotice}
        onInsertImageFile={insertImageFromFile}
        onInsertFiles={attachmentScope?.documentKind === 'note' ? insertFiles : undefined}
        closeFieldRef={closeToolbarFieldRef}
      />
    ) : null;

  return (
    <div
      ref={rootRef}
      className={`rich-editor${stickyToolbar ? ' rich-editor--sticky-toolbar' : ''}${className ? ` ${className}` : ''}`}
      style={{ '--rich-editor-min-h': `${minHeight}px` } as CSSProperties}
      onClickCapture={handleEditorClickCapture}
      onDoubleClickCapture={handleEditorImageDoubleClick}
      onKeyDown={(e) => {
        // Focus on a button of the toolbar, of an open field or of the enlarged picture.
        if (e.key === 'Escape' && onEscape && !e.defaultPrevented && !isComposingKey(e) && closeOpenLayer()) e.preventDefault();
      }}
    >
      {toolbarNode && !toolbarMountEl ? toolbarNode : null}
      {toolbarNode && toolbarMountEl ? createPortal(toolbarNode, toolbarMountEl) : null}
      {editorNotice ? (
        <div className="rich-editor__notice" role="status">
          {editorNotice}
        </div>
      ) : null}
      {findOpen && editor ? (
        <RichTextFindController
          editor={editor}
          editable={editable}
          onClose={() => setFindOpen(false)}
        />
      ) : null}
      <EditorContent editor={editor} className="rich-editor__surface" />
      {editor && editable ? (
        <RichTextBubbleToolbar
          editor={editor}
          onCreateTaskFromSelection={onCreateTaskFromSelection}
          aiActions={aiOn ? availableAiActions('bubble', { aiEnabled: true, host: aiHost }) : undefined}
          onAiAction={aiOn ? onAiAction : undefined}
          closeFieldRef={closeBubbleLinkRef}
        />
      ) : null}
      {imageLightbox ? (
        <RichTextImageLightbox
          src={imageLightbox.src}
          alt={imageLightbox.alt}
          loading={imageLightbox.loading}
          onClose={closeImageLightbox}
        />
      ) : null}
    </div>
  );
}

type ToolbarProps = {
  editor: Editor;
  onNotice: (message: string) => void;
  onInsertImageFile: (file: Blob | File, alt?: string) => Promise<void>;
  /** Notes only; without it there is no File button. */
  onInsertFiles?: (files: File[]) => Promise<void>;
  /** Holds what closes the open link, image or date field. */
  closeFieldRef: MutableRefObject<(() => void) | null>;
};

function RichTextToolbar({ editor, onNotice, onInsertImageFile, onInsertFiles, closeFieldRef }: ToolbarProps) {
  const active = useEditorToolbarState(editor, readRichTextToolbarState);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const [imageOpen, setImageOpen] = useState(false);
  const [imageUrl, setImageUrl] = useState('');
  const [dateOpen, setDateOpen] = useState(false);
  const [dateIso, setDateIso] = useState(todayIsoDate);
  useEffect(() => {
    if (!linkOpen && !imageOpen && !dateOpen) return;
    closeFieldRef.current = () => {
      setLinkOpen(false);
      setImageOpen(false);
      setDateOpen(false);
    };
    return () => {
      closeFieldRef.current = null;
    };
  }, [closeFieldRef, dateOpen, imageOpen, linkOpen]);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const inTable = active.inTable;

  const run = useCallback((fn: () => boolean) => {
    fn();
  }, []);

  const openLinkEditor = useCallback(() => {
    const prev = editor.getAttributes('link').href as string | undefined;
    setLinkUrl(prev ?? 'https://');
    setLinkError(null);
    setLinkOpen(true);
    setImageOpen(false);
    setDateOpen(false);
    queueMicrotask(() => linkInputRef.current?.focus());
  }, [editor]);

  const applyLink = useCallback(() => {
    const raw = linkUrl.trim();
    if (!raw) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      setLinkError(null);
      setLinkOpen(false);
      return;
    }
    // Accept a bare domain by assuming https://, then enforce the safe-protocol
    // allowlist. `setLink` bypasses the extension's isAllowedUri gate, so this
    // is the only thing stopping a hand-typed `javascript:`/`data:` href from
    // being persisted as a link mark in note JSON.
    const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw);
    const candidate = hasScheme ? raw : `https://${raw}`;
    if (!isSafeEditorLinkUrl(candidate)) {
      setLinkError(t('Only http(s) and mailto links are allowed.'));
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: candidate }).run();
    setLinkError(null);
    setLinkOpen(false);
  }, [editor, linkUrl]);

  const openImageEditor = useCallback(() => {
    setImageUrl('');
    setImageOpen(true);
    setLinkOpen(false);
    setDateOpen(false);
    queueMicrotask(() => imageInputRef.current?.focus());
  }, []);

  const insertImageSrc = useCallback(
    (src: string, alt?: string) => {
      editor.chain().focus().setImage({ src, alt: alt?.trim() || undefined }).run();
      setImageOpen(false);
    },
    [editor],
  );

  const applyImageUrl = useCallback(() => {
    const url = imageUrl.trim();
    if (!url) {
      onNotice(t('Enter an image URL or upload a file.'));
      return;
    }
    if (!/^https?:\/\//i.test(url)) {
      onNotice(t('Remote images must use an http(s) URL.'));
      return;
    }
    insertImageSrc(url);
  }, [imageUrl, insertImageSrc, onNotice]);

  const uploadImage = useCallback(async () => {
    const file = await pickImageFile();
    if (!file) return;
    await onInsertImageFile(file, file.name);
    setImageOpen(false);
  }, [onInsertImageFile]);

  const openDateEditor = useCallback(() => {
    setDateIso(todayIsoDate());
    setDateOpen(true);
    setLinkOpen(false);
    setImageOpen(false);
  }, []);

  const insertDate = useCallback(
    (iso: string) => {
      const day = iso.slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        onNotice(t('Pick a valid date.'));
        return;
      }
      editor
        .chain()
        .focus()
        .insertDateChip({ iso: day, label: formatDateChipLabel(day) })
        .run();
      setDateOpen(false);
    },
    [editor, onNotice],
  );

  return (
    <div className="rich-editor__toolbar" role="toolbar" aria-label={t('Formatting')}>
      <ToolbarGroup label={t('Style')}>
        <ToolbarButton
          title={t('Bold (⌘B)')}
          active={active.bold}
          onClick={() => run(() => editor.chain().focus().toggleBold().run())}
        >
          <EditorIcon name="bold" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Italic (⌘I)')}
          active={active.italic}
          onClick={() => run(() => editor.chain().focus().toggleItalic().run())}
        >
          <EditorIcon name="italic" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Underline (⌘U)')}
          active={active.underline}
          onClick={() => run(() => editor.chain().focus().toggleUnderline().run())}
        >
          <EditorIcon name="underline" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Strikethrough')}
          active={active.strike}
          onClick={() => run(() => editor.chain().focus().toggleStrike().run())}
        >
          <EditorIcon name="strike" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Highlight')}
          active={active.highlight}
          onClick={() => run(() => editor.chain().focus().toggleHighlight().run())}
        >
          <EditorIcon name="highlight" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Inline code')}
          active={active.code}
          onClick={() => run(() => editor.chain().focus().toggleCode().run())}
        >
          <EditorIcon name="code" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Clear formatting')}
          onClick={() =>
            run(() => editor.chain().focus().unsetAllMarks().clearNodes().run())
          }
        >
          <EditorIcon name="clear" />
        </ToolbarButton>
      </ToolbarGroup>

      <ToolbarGroup label={t('Structure')}>
        <ToolbarButton
          title={t('Paragraph')}
          active={active.paragraph}
          onClick={() => run(() => editor.chain().focus().setParagraph().run())}
        >
          <EditorIcon name="text" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Heading 1')}
          active={active.heading1}
          onClick={() => run(() => editor.chain().focus().toggleHeading({ level: 1 }).run())}
        >
          H1
        </ToolbarButton>
        <ToolbarButton
          title={t('Heading 2')}
          active={active.heading2}
          onClick={() => run(() => editor.chain().focus().toggleHeading({ level: 2 }).run())}
        >
          H2
        </ToolbarButton>
        <ToolbarButton
          title={t('Heading 3')}
          active={active.heading3}
          onClick={() => run(() => editor.chain().focus().toggleHeading({ level: 3 }).run())}
        >
          H3
        </ToolbarButton>
        <ToolbarButton
          title={t('Blockquote')}
          active={active.blockquote}
          onClick={() => run(() => editor.chain().focus().toggleBlockquote().run())}
        >
          <EditorIcon name="quote" />
        </ToolbarButton>
      </ToolbarGroup>

      <ToolbarGroup label={t('Lists')}>
        <ToolbarButton
          title={t('Bullet list')}
          active={active.bulletList}
          onClick={() => run(() => editor.chain().focus().toggleBulletList().run())}
        >
          <EditorIcon name="bullets" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Numbered list')}
          active={active.orderedList}
          onClick={() => run(() => editor.chain().focus().toggleOrderedList().run())}
        >
          <EditorIcon name="numbers" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Checkbox list')}
          active={active.taskList}
          onClick={() => run(() => editor.chain().focus().toggleTaskList().run())}
        >
          <EditorIcon name="tasks" />
        </ToolbarButton>
      </ToolbarGroup>

      <ToolbarGroup label={t('Insert')}>
        <ToolbarButton
          title={t('Code block')}
          active={active.codeBlock && !active.mermaidBlock}
          onClick={() =>
            run(() => {
              if (editor.isActive('codeBlock', { language: 'mermaid' })) {
                return applyCodeBlockLanguage(editor, 'javascript');
              }
              if (editor.isActive('codeBlock')) {
                // Second click on Code while already in a non-mermaid block exits.
                return editor.chain().focus().toggleCodeBlock().run();
              }
              return applyCodeBlockLanguage(editor, 'javascript');
            })
          }
        >
          <EditorIcon name="codeBlock" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Mermaid diagram')}
          active={active.mermaidBlock}
          onClick={() =>
            run(() => {
              if (editor.isActive('codeBlock', { language: 'mermaid' })) {
                return editor.chain().focus().toggleCodeBlock().run();
              }
              return applyCodeBlockLanguage(editor, 'mermaid');
            })
          }
        >
          <EditorIcon name="diagram" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Horizontal divider')}
          onClick={() => run(() => editor.chain().focus().setHorizontalRule().run())}
        >
          <EditorIcon name="divider" />
        </ToolbarButton>
        <ToolbarButton title={t('Add link')} active={active.link} onClick={openLinkEditor}>
          <EditorIcon name="link" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Remove link')}
          disabled={!active.link}
          onClick={() => run(() => editor.chain().focus().unsetLink().run())}
        >
          <EditorIcon name="unlink" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Insert image')}
          active={imageOpen}
          onClick={openImageEditor}
        >
          <EditorIcon name="image" />
        </ToolbarButton>
        {onInsertFiles ? (
          <ToolbarButton title={t('Attach files (up to 25 MB each)')} onClick={() => void pickFiles().then(onInsertFiles)}>
            <EditorIcon name="file" />
          </ToolbarButton>
        ) : null}
        <ToolbarButton title={t('Insert date')} active={dateOpen} onClick={openDateEditor}>
          <EditorIcon name="date" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Insert table (3×3 with header)')}
          onClick={() =>
            run(() =>
              editor
                .chain()
                .focus()
                .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                .run(),
            )
          }
        >
          <EditorIcon name="table" />
        </ToolbarButton>
      </ToolbarGroup>

      {inTable ? (
        <ToolbarGroup label={t('Table')}>
          <ToolbarButton
            title={t('Add row below')}
            onClick={() => run(() => editor.chain().focus().addRowAfter().run())}
          >
            +R
          </ToolbarButton>
          <ToolbarButton
            title={t('Add column right')}
            onClick={() => run(() => editor.chain().focus().addColumnAfter().run())}
          >
            +C
          </ToolbarButton>
          <ToolbarButton
            title={t('Delete row')}
            onClick={() => run(() => editor.chain().focus().deleteRow().run())}
          >
            −R
          </ToolbarButton>
          <ToolbarButton
            title={t('Delete column')}
            onClick={() => run(() => editor.chain().focus().deleteColumn().run())}
          >
            −C
          </ToolbarButton>
          <ToolbarButton
            title={t('Delete table')}
            onClick={() => run(() => editor.chain().focus().deleteTable().run())}
          >
            ⊟
          </ToolbarButton>
        </ToolbarGroup>
      ) : null}

      <ToolbarGroup label={t('History')}>
        <ToolbarButton
          title={t('Undo (⌘Z)')}
          disabled={!active.canUndo}
          onClick={() => run(() => editor.chain().focus().undo().run())}
        >
          <EditorIcon name="undo" />
        </ToolbarButton>
        <ToolbarButton
          title={t('Redo (⌘⇧Z)')}
          disabled={!active.canRedo}
          onClick={() => run(() => editor.chain().focus().redo().run())}
        >
          <EditorIcon name="redo" />
        </ToolbarButton>
      </ToolbarGroup>

      {linkOpen ? (
        <div className="rich-editor__pop">
          <input
            ref={linkInputRef}
            className="input rich-editor__pop-input"
            type="url"
            value={linkUrl}
            placeholder="https://…"
            aria-label={t('Link URL')}
            aria-invalid={linkError ? true : undefined}
            onChange={(e) => {
              setLinkUrl(e.target.value);
              if (linkError) setLinkError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyLink();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setLinkOpen(false);
              }
            }}
          />
          <button type="button" className="btn btn--sm btn--primary" onClick={applyLink}>
            {t('Apply')}
          </button>
          <button type="button" className="btn btn--sm" onClick={() => setLinkOpen(false)}>
            {t('Cancel')}
          </button>
          {linkError ? (
            <p className="rich-editor__pop-error" role="alert">
              {linkError}
            </p>
          ) : null}
        </div>
      ) : null}

      {imageOpen ? (
        <div className="rich-editor__pop">
          <button type="button" className="btn btn--sm" onClick={() => void uploadImage()}>
            {t('Upload…')}
          </button>
          <input
            ref={imageInputRef}
            className="input rich-editor__pop-input"
            type="url"
            value={imageUrl}
            placeholder={t('https://… or upload')}
            aria-label={t('Image URL')}
            onChange={(e) => setImageUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                applyImageUrl();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setImageOpen(false);
              }
            }}
          />
          <button type="button" className="btn btn--sm btn--primary" onClick={applyImageUrl}>
            {t('Insert')}
          </button>
          <button type="button" className="btn btn--sm" onClick={() => setImageOpen(false)}>
            {t('Cancel')}
          </button>
        </div>
      ) : null}

      {dateOpen ? (
        <div className="rich-editor__pop">
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => insertDate(todayIsoDate())}
          >
            {t('Today')}
          </button>
          <input
            className="input rich-editor__pop-input rich-editor__pop-input--date"
            type="date"
            value={dateIso}
            aria-label={t('Date')}
            onChange={(e) => setDateIso(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                insertDate(dateIso);
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                setDateOpen(false);
              }
            }}
          />
          <span className="rich-editor__date-preview">{formatDateChipLabel(dateIso)}</span>
          <button
            type="button"
            className="btn btn--sm btn--primary"
            onClick={() => insertDate(dateIso)}
          >
            {t('Insert')}
          </button>
          <button type="button" className="btn btn--sm" onClick={() => setDateOpen(false)}>
            {t('Cancel')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function ToolbarGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="rich-editor__group" role="group" aria-label={label}>
      {children}
    </div>
  );
}

function ToolbarButton({
  children,
  title,
  active,
  disabled,
  onClick,
}: {
  children: React.ReactNode;
  title: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip label={title} placement="bottom">
      <button
        type="button"
        className={`rich-editor__btn${active ? ' rich-editor__btn--active' : ''}`}
        aria-label={title}
        aria-pressed={active ?? false}
        disabled={disabled}
        onMouseDown={(e) => {
          e.preventDefault();
        }}
        onClick={onClick}
      >
        {children}
      </button>
    </Tooltip>
  );
}
