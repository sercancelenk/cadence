import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import type { AiEditorTarget } from '../../lib/ai/editorTarget';
import { EntityLinkPills } from '../../components/ui/EntityLinkPills';
import { EntityLinkPicker } from '../../components/ui/EntityLinkPicker';
import { RichTextDocumentPane } from '../../components/ui/RichTextDocumentPane';
import type { RichTextPayload } from '../../lib/richText';
import type { RichTextBodyFormat } from '../../lib/richText';
import type { RichTextDoc } from '../../lib/richText';
import {
  linksForNote,
  todoIdsLinkedToNote,
  truncateEntityLinkLabel,
} from '../../lib/noteTodoLinks';
import type { NoteTodoLink, TodoGroup, TodoItem } from '../../model';
import { isTodoItemArchived } from '../../model';
import { t } from '../../lib/i18n';

export type NotesBodyEditorProps = {
  noteId: string;
  editorBody: RichTextDoc | string;
  editorBodyFormat: RichTextBodyFormat | 'auto';
  editorReady: boolean;
  editorAutoFocus?: boolean;
  onEditorAutoFocusHandled?: () => void;
  onChangeBody: (payload: RichTextPayload, noteId: string) => void;
  attachmentUserId: string;
  todoItems: TodoItem[];
  todoGroups: TodoGroup[];
  noteTodoLinks?: NoteTodoLink[];
  onOpenTask: (taskId: string) => void;
  onLinkTodo?: (todoId: string) => void;
  onUnlinkTodo?: (todoId: string) => void;
  /** Selection bubble → create Cadence todo (does not mutate note body). */
  onCreateTaskFromSelection?: (title: string) => void;
  /** AI actions in the slash menu and selection bubble. */
  aiEnabled?: boolean;
  onAiAction?: (actionId: string, text: string, target: AiEditorTarget) => void;
  /** The note's labels, in front of its linked tasks. Pass the same element while nothing in it changes. */
  labels?: ReactNode;
};

/**
 * `memo` keeps this pane out of the notes page's unrelated re-renders — version
 * history, dialogs, bulk selection — which would otherwise re-render the editor
 * tree and re-derive the linked-todo lists on every one of them.
 *
 * It does not skip renders caused by typing: `editorBody` is read from the
 * workspace copy of the note, so each autosave flush changes it. Removing that
 * cost means keeping the body out of this pane's props while its own editor is
 * the source of truth, not tuning the memo.
 */
export const NotesBodyEditor = memo(function NotesBodyEditor({
  noteId,
  editorBody,
  editorBodyFormat,
  editorReady,
  editorAutoFocus = false,
  onEditorAutoFocusHandled,
  onChangeBody,
  attachmentUserId,
  todoItems,
  todoGroups,
  noteTodoLinks,
  onOpenTask,
  onLinkTodo,
  onUnlinkTodo,
  onCreateTaskFromSelection,
  aiEnabled,
  onAiAction,
  labels,
}: NotesBodyEditorProps) {
  const [pickerOpen, setPickerOpen] = useState(false);

  /**
   * Binds the note this editor is showing to its own flushes. The editor is
   * keyed by note id, so the instance being torn down on a note switch never
   * sees a later render — it keeps this closure, and its unmount flush lands
   * on the note the text was actually typed into.
   */
  const onChangeBodyForNote = useCallback(
    (payload: RichTextPayload) => onChangeBody(payload, noteId),
    [onChangeBody, noteId],
  );

  const linkedTodoIds = useMemo(
    () => new Set(todoIdsLinkedToNote(noteTodoLinks, noteId)),
    [noteTodoLinks, noteId],
  );

  const pillItems = useMemo(() => {
    return linksForNote(noteTodoLinks, noteId).map((link) => {
      const todo = todoItems.find((item) => item.id === link.todoId);
      return {
        id: link.todoId,
        label: truncateEntityLinkLabel(todo?.title ?? t('Deleted todo')),
        orphan: !todo,
      };
    });
  }, [noteTodoLinks, noteId, todoItems]);

  const pickerOptions = useMemo(() => {
    return todoItems
      .filter((item) => !isTodoItemArchived(item) && !linkedTodoIds.has(item.id))
      .map((item) => ({
        id: item.id,
        label: item.title.trim() || t('Untitled task'),
        hint: todoGroups.find((g) => g.id === item.groupId)?.name,
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [todoItems, todoGroups, linkedTodoIds]);

  return (
    <div className="notes-page__editor">
      <div className="notes-entity-links">
        {labels}
        <EntityLinkPills
          items={pillItems}
          ariaLabel={t('Linked todos')}
          onOpen={onOpenTask}
          onAdd={onLinkTodo ? () => setPickerOpen(true) : undefined}
          onRemove={onUnlinkTodo}
          addLabel={t('Link todo')}
          hideWhenEmpty={!onLinkTodo}
        />
      </div>

      <RichTextDocumentPane
        editorKey={noteId}
        value={editorBody}
        valueFormat={editorBodyFormat}
        onChange={onChangeBodyForNote}
        editable={editorReady}
        autoFocusEditor={editorAutoFocus}
        onEditorAutoFocusHandled={onEditorAutoFocusHandled}
        placeholder={t('Write your note… or type / for blocks')}
        minHeight={360}
        attachmentScope={{ documentKind: 'note', documentId: noteId }}
        attachmentUserId={attachmentUserId}
        onCreateTaskFromSelection={onCreateTaskFromSelection}
        aiEnabled={aiEnabled}
        onAiAction={onAiAction}
        copyContent
        noteLook
        busyProbeNoteId={noteId}
      />

      {onLinkTodo ? (
        <EntityLinkPicker
          open={pickerOpen}
          title={t('Link a todo')}
          description={t('Choose a task to link with this note.')}
          options={pickerOptions}
          onClose={() => setPickerOpen(false)}
          onPick={(todoId) => onLinkTodo(todoId)}
          searchPlaceholder={t('Search todos…')}
          emptyLabel={t('No more todos to link')}
        />
      ) : null}
    </div>
  );
});
