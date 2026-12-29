import type { Range } from '@tiptap/core';
import { BubbleMenu, type Editor } from '@tiptap/react';
import { useCallback, useEffect, useRef, useState, type MouseEvent, type MutableRefObject } from 'react';
import { IcListTodo } from '../icons';
import { AiActionsMenu } from '../ai/AiActionsMenu';
import { createEditorTarget, type AiEditorTarget } from '../../lib/ai/editorTarget';
import {
  FLOATING_MENU_BASE_Z_INDEX,
  floatingMenuHost,
  floatingMenuStrategy,
  floatingMenuZIndex,
} from '../../lib/floatingMenuHost';
import { isSafeEditorLinkUrl } from '../../lib/richTextEditorExtensions';
import { taskTitleFromEditorSelection } from '../../lib/richTextSelectionTask';
import { readRichTextBubbleToolbarState } from '../../lib/richTextToolbarState';
import { useEditorToolbarState } from '../../hooks/useEditorToolbarState';
import { t } from '../../lib/i18n';

type Props = {
  editor: Editor;
  /**
   * When set (notes only), show a “Create task” action that uses the
   * current selection text. Other surfaces omit this — no button, no side effects.
   */
  onCreateTaskFromSelection?: (title: string) => void;
  /** AI actions valid for a selection; shown as one ✨ menu. */
  aiActions?: readonly { id: string; label: string; hint: string }[];
  onAiAction?: (actionId: string, selectionText: string, target: AiEditorTarget) => void;
  /** Holds what closes the open link field; null while it is closed. */
  closeFieldRef?: MutableRefObject<(() => void) | null>;
};

/** Keep editor focus + selection when interacting with the bubble. */
function keepSelection(event: MouseEvent) {
  event.preventDefault();
}

/**
 * Selection bubble — compact marks while editing (always-edit notes).
 * Sticky toolbar remains for block inserts; this is the “selection first” path.
 *
 * Link editing uses an inline field (not `window.prompt`) — Electron does not
 * implement `window.prompt`, and a modal would steal focus / collapse the selection.
 */
export function RichTextBubbleToolbar({ editor, onCreateTaskFromSelection, aiActions, onAiAction, closeFieldRef }: Props) {
  const active = useEditorToolbarState(editor, readRichTextBubbleToolbarState);
  const [linkOpen, setLinkOpen] = useState(false);
  // The AI menu must not stay expanded when the selection moves and the bubble comes back later.
  const [selectionNonce, setSelectionNonce] = useState(0);
  const lastSelectionKey = useRef('');
  useEffect(() => {
    // Typing moves the caret on every key; only a changed range (or the selection going away) counts.
    const bump = () => {
      const { from, to, empty } = editor.state.selection;
      const key = empty ? 'empty' : `${from}-${to}`;
      if (key === lastSelectionKey.current) return;
      lastSelectionKey.current = key;
      setSelectionNonce((n) => n + 1);
    };
    editor.on('selectionUpdate', bump);
    return () => {
      editor.off('selectionUpdate', bump);
    };
  }, [editor]);
  const [linkUrl, setLinkUrl] = useState('');
  const [linkError, setLinkError] = useState<string | null>(null);
  const linkOpenRef = useRef(linkOpen);
  linkOpenRef.current = linkOpen;
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  /** Selection at Link-open time — restored on Apply so input focus cannot drop the range. */
  const linkRangeRef = useRef<Range | null>(null);

  const createTaskFromSelection = useCallback(() => {
    if (!editor.isEditable || !onCreateTaskFromSelection) return;
    const title = taskTitleFromEditorSelection(editor);
    if (!title) return;
    onCreateTaskFromSelection(title);
  }, [editor, onCreateTaskFromSelection]);

  const openLinkEditor = useCallback(() => {
    if (!editor.isEditable) return;
    const { from, to } = editor.state.selection;
    linkRangeRef.current = { from, to };
    const prev = (editor.getAttributes('link').href as string | undefined) ?? '';
    setLinkUrl(prev || 'https://');
    setLinkError(null);
    setLinkOpen(true);
    queueMicrotask(() => linkInputRef.current?.focus());
  }, [editor]);

  const applyLink = useCallback(() => {
    if (!editor.isEditable) return;
    const range = linkRangeRef.current;
    const chain = editor.chain().focus();
    if (range) chain.setTextSelection(range);
    const raw = linkUrl.trim();
    if (!raw) {
      chain.extendMarkRange('link').unsetLink().run();
      setLinkError(null);
      setLinkOpen(false);
      linkRangeRef.current = null;
      return;
    }
    const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw);
    const href = hasScheme ? raw : `https://${raw}`;
    if (!isSafeEditorLinkUrl(href)) {
      setLinkError(t('Only http(s) and mailto links are allowed.'));
      return;
    }
    chain.extendMarkRange('link').setLink({ href }).run();
    setLinkError(null);
    setLinkOpen(false);
    linkRangeRef.current = null;
  }, [editor, linkUrl]);

  const closeLinkEditor = useCallback(() => {
    setLinkOpen(false);
    setLinkError(null);
    linkRangeRef.current = null;
    editor.chain().focus().run();
  }, [editor]);

  useEffect(() => {
    if (!linkOpen || !closeFieldRef) return;
    closeFieldRef.current = closeLinkEditor;
    return () => {
      closeFieldRef.current = null;
    };
  }, [closeFieldRef, closeLinkEditor, linkOpen]);

  return (
    <BubbleMenu
      editor={editor}
      tippyOptions={{
        duration: 120,
        placement: 'top',
        zIndex: FLOATING_MENU_BASE_Z_INDEX,
        // In a dialog (quick add "New note"), lift the menu above the dialog's backdrop. Through
        // `setProps`: tippy rewrites the popper's z-index from its props right after `onShow`
        // and on every later `setProps` (the bubble calls it on each editor update).
        // In a scrolled modal, position against the modal (see `floatingMenuStrategy`).
        onShow: (instance) => {
          const zIndex = floatingMenuZIndex(editor.view.dom);
          const strategy = floatingMenuStrategy(floatingMenuHost(editor.view.dom));
          const next: { zIndex?: number; popperOptions?: { strategy: 'fixed' | 'absolute' } } = {};
          if (instance.props.zIndex !== zIndex) next.zIndex = zIndex;
          if (instance.props.popperOptions?.strategy !== strategy) next.popperOptions = { strategy };
          if (Object.keys(next).length > 0) instance.setProps(next);
        },
        // Transparent tippy chrome — the menu paints its own surface
        // (avoids the default dark shell + white pill double frame).
        theme: 'cadence-bubble',
        arrow: false,
        offset: [0, 8],
        // Outside `.main` (its CSS `zoom` skews Popper offsets) but inside the
        // React root: tippy moving the menu into `document.body` left every
        // button's `onClick` unreachable. `.rich-bubble-menu` applies
        // `--ui-scale` for App & menus size.
        appendTo: () => floatingMenuHost(editor.view.dom),
        popperOptions: { strategy: 'fixed' },
      }}
      shouldShow={({ editor: ed, state }) => {
        if (!ed.isEditable) return false;
        const { empty } = state.selection;
        if (empty) {
          // Keep the bubble mounted while the inline link field is open so
          // focusing the input does not dismiss the menu mid-edit.
          return linkOpenRef.current;
        }
        if (ed.isActive('codeBlock')) return false;
        return true;
      }}
      className="rich-bubble-menu"
    >
      {linkOpen ? (
        <div className="rich-bubble-menu__link">
          <input
            ref={linkInputRef}
            className="rich-bubble-menu__link-input"
            type="url"
            value={linkUrl}
            placeholder="https://"
            aria-label={t('Link URL')}
            aria-invalid={linkError ? true : undefined}
            // Allow the input to take focus (do not preventDefault on mousedown).
            onMouseDown={(e) => e.stopPropagation()}
            onChange={(e) => {
              setLinkUrl(e.target.value);
              if (linkError) setLinkError(null);
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                applyLink();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                closeLinkEditor();
              }
            }}
          />
          <button
            type="button"
            className="rich-bubble-menu__btn"
            onMouseDown={keepSelection}
            onClick={applyLink}
          >
            {t('Apply')}
          </button>
          <button
            type="button"
            className="rich-bubble-menu__btn"
            onMouseDown={keepSelection}
            onClick={closeLinkEditor}
          >
            {t('Cancel')}
          </button>
          {linkError ? <span className="rich-bubble-menu__link-error">{linkError}</span> : null}
        </div>
      ) : (
        <>
          <button
            type="button"
            className={`rich-bubble-menu__btn${active.bold ? ' is-active' : ''}`}
            title={t('Bold')}
            onMouseDown={keepSelection}
            onClick={() => {
              if (!editor.isEditable) return;
              editor.chain().focus().toggleBold().run();
            }}
          >
            B
          </button>
          <button
            type="button"
            className={`rich-bubble-menu__btn${active.italic ? ' is-active' : ''}`}
            title={t('Italic')}
            onMouseDown={keepSelection}
            onClick={() => {
              if (!editor.isEditable) return;
              editor.chain().focus().toggleItalic().run();
            }}
          >
            I
          </button>
          <button
            type="button"
            className={`rich-bubble-menu__btn${active.underline ? ' is-active' : ''}`}
            title={t('Underline')}
            onMouseDown={keepSelection}
            onClick={() => {
              if (!editor.isEditable) return;
              editor.chain().focus().toggleUnderline().run();
            }}
          >
            U
          </button>
          <button
            type="button"
            className={`rich-bubble-menu__btn${active.strike ? ' is-active' : ''}`}
            title={t('Strikethrough')}
            onMouseDown={keepSelection}
            onClick={() => {
              if (!editor.isEditable) return;
              editor.chain().focus().toggleStrike().run();
            }}
          >
            S
          </button>
          <button
            type="button"
            className={`rich-bubble-menu__btn${active.highlight ? ' is-active' : ''}`}
            title={t('Highlight')}
            onMouseDown={keepSelection}
            onClick={() => {
              if (!editor.isEditable) return;
              editor.chain().focus().toggleHighlight().run();
            }}
          >
            H
          </button>
          <button
            type="button"
            className={`rich-bubble-menu__btn${active.code ? ' is-active' : ''}`}
            title={t('Inline code')}
            onMouseDown={keepSelection}
            onClick={() => {
              if (!editor.isEditable) return;
              editor.chain().focus().toggleCode().run();
            }}
          >
            {'</>'}
          </button>
          <button
            type="button"
            className={`rich-bubble-menu__btn${active.link ? ' is-active' : ''}`}
            title={t('Link')}
            onMouseDown={keepSelection}
            onClick={openLinkEditor}
          >
            {t('Link')}
          </button>
          {onCreateTaskFromSelection && active.hasTaskTitle ? (
            <>
              <span className="rich-bubble-menu__sep" aria-hidden="true" />
              <button
                type="button"
                className="rich-bubble-menu__btn rich-bubble-menu__btn--task"
                title={t('Create task from selection')}
                aria-label={t('Create task from selection')}
                onMouseDown={keepSelection}
                onClick={createTaskFromSelection}
              >
                <IcListTodo size={14} strokeWidth={2} />
                <span>{t('Task')}</span>
              </button>
            </>
          ) : null}
          {aiActions && aiActions.length > 0 && onAiAction ? (
            <>
              <span className="rich-bubble-menu__sep" aria-hidden="true" />
              <AiActionsMenu
                resetKey={selectionNonce}
                actions={aiActions}
                onSelect={(id) => {
                  const { from, to } = editor.state.selection;
                  const text = editor.state.doc.textBetween(from, to, '\n');
                  onAiAction(id, text, createEditorTarget(editor, { from, to }, text));
                }}
              />
            </>
          ) : null}
        </>
      )}
    </BubbleMenu>
  );
}
