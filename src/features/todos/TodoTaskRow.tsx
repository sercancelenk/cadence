import { lazy, memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  IcArchive,
  IcCalendar,
  IcCheck,
  IcChevronRight,
  IcClock,
  IcGrip,
  IcListTodo,
  IcSparkles,
  IcTrash,
} from '../../components/icons';
import { EntityLinkPills } from '../../components/ui/EntityLinkPills';
import { EntityLinkPicker, type EntityLinkPickerOption } from '../../components/ui/EntityLinkPicker';
import { SchedulePopover } from '../../components/ui/SchedulePopover';
import { formatDateShort, formatTimeOnly, isPast } from '../../lib/datetime';
import {
  plainTextFromBodyFields,
  richTextPayloadToBodyFields,
  type RichTextBodyFields,
} from '../../lib/richTextBody';
import { PRIORITY_OPTIONS, TODO_STATUS_OPTIONS, isTodoOpen } from '../../model';
import type { NoteTodoLink, Priority, TodoGroup, TodoItem, TodoProgress } from '../../model';
import { registerTodoEditorBusy } from '../../lib/todoEditorBusy';
import type { DropPlacement } from '../../lib/listReorder';
import { availableNoteOptions, linkedNotePills } from './todoNoteLinks';
import {
  itemToBodyFields,
  schedulePatchToTodoPatch,
  todoBodyPatchFromFields,
  todoHasBody,
} from './todoBody';
import { priorityShort } from './todoUiUtils';
import { TodoProgressPill } from './TodoProgressPill';
import { TodoRowMenu, type TodoRowMenuActions } from './TodoRowMenu';

/** What a row may change on its task. `priority: ''` clears the priority; leaving it out keeps it. */
export type TodoRowPatch = Partial<
  Pick<
    TodoItem,
    | 'title'
    | 'body'
    | 'bodyFormat'
    | 'bodyPlainText'
    | 'groupId'
    | 'dueAt'
    | 'status'
    | 'remindAt'
    | 'remindRepeat'
    | 'archived'
  >
> & { priority?: Priority | '' };

/** Before or after a row, or (middle half of a top-level row) under it as a sub-task. */
export type TodoDropPlacement = DropPlacement | 'into';

/** Where a drop lands from the pointer: quarters at the edges reorder, the middle half nests when it may. */
export function todoDropPlacement(clientY: number, rect: Pick<DOMRect, 'top' | 'height'>, nestable: boolean): TodoDropPlacement {
  const at = clientY - rect.top;
  if (nestable && rect.height > 0) {
    if (at >= rect.height / 4 && at <= (rect.height * 3) / 4) return 'into';
    return at < rect.height / 4 ? 'before' : 'after';
  }
  return at < rect.height / 2 ? 'before' : 'after';
}

const RichTextEditor = lazy(() =>
  import('../../components/ui/RichTextEditor').then((m) => ({ default: m.RichTextEditor })),
);
export type TodoTaskRowProps = {
  item: TodoItem;
  group: TodoGroup;
  groups: TodoGroup[];
  compact: boolean;
  aiEnabled: boolean;
  allowDrag: boolean;
  isDragSrc: boolean;
  isDropTgt: boolean;
  /** This task's note links (from the page-level index); labels resolved here. */
  links?: readonly NoteTodoLink[];
  /** Note titles by id, shared by every row. */
  noteTitleById?: ReadonlyMap<string, string>;
  /** Every note as a picker option, shared by every row; already-linked ones are removed only when the picker opens. */
  noteOptions?: readonly EntityLinkPickerOption[];
  /**
   * When set, the row is rendered with a brief flash animation so a
   * user who arrived via "open this task" from another route can
   * spot it. The parent owns the lifetime — passing `false` removes
   * the highlight class.
   */
  isFocused?: boolean;
  attachmentUserId: string;
  /** 'sub' for a sub-task shown under its parent. A top-level row keeps an arrow slot so every circle lines up. */
  level?: 'top' | 'sub';
  /** Progress of the sub-tasks of a parent; null for a task without sub-tasks. */
  progress?: TodoProgress | null;
  /** Whether the sub-tasks of this parent are shown. */
  groupOpen?: boolean;
  onToggleGroup?: (id: string) => void;
  /** The parent of a sub-task shown on its own, for the "↳ parent" tag. */
  parentTag?: Pick<TodoItem, 'id' | 'title'>;
  onOpenParent?: (id: string) => void;
  /** Row menu: add / move sub-tasks. Left out where they do not apply. */
  menu?: TodoRowMenuActions;
  /** Count of sub-tasks; a parent is never deleted by the two-click confirm, its delete asks first. */
  subtaskCount?: number;
  /** Whether the task being dragged may become a sub-task of this row. */
  nestable?: boolean;
  /** Extra content below the row's own lines, inside it. */
  footer?: ReactNode;
  onAskAI: (item: TodoItem) => void;
  onBreakDown: (item: TodoItem) => void;
  onOpenLinkedNote?: (noteId: string) => void;
  onLinkNote?: (noteId: string, todoId: string) => void;
  onUnlinkNote?: (noteId: string, todoId: string) => void;
  onPatch: (id: string, patch: TodoRowPatch) => void;
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onDragStart: (itemId: string) => void;
  onDragOver: (itemId: string, placement: TodoDropPlacement) => void;
  onDrop: (itemId: string, placement: TodoDropPlacement) => void;
  onDragEnd: () => void;
  dropPlacement?: TodoDropPlacement;
};

type EditDraft = { base: TodoItem; title: string; body: RichTextBodyFields };
/** Unsaved words of a row that is being mounted anew elsewhere in the list, for that moment only. */
const movingDrafts = new Map<string, EditDraft>();

/**
 * `memo`: every prop is a primitive or an identity-stable value (see
 * TodoListSection), so a change to one task re-renders only that task's row.
 */
export const TodoTaskRow = memo(function TodoTaskRow({
  item,
  group,
  groups,
  compact,
  aiEnabled,
  allowDrag,
  isDragSrc,
  isDropTgt,
  links,
  noteTitleById,
  noteOptions,
  isFocused,
  attachmentUserId,
  level = 'top',
  progress = null,
  groupOpen = true,
  onToggleGroup,
  parentTag,
  onOpenParent,
  menu,
  subtaskCount = 0,
  nestable = false,
  footer,
  onAskAI,
  onBreakDown,
  onOpenLinkedNote,
  onLinkNote,
  onUnlinkNote,
  onPatch,
  onToggle,
  onRemove,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  dropPlacement = 'before',
}: TodoTaskRowProps) {
  const linkedNotes = useMemo(
    () => linkedNotePills(links, noteTitleById ?? EMPTY_TITLES),
    [links, noteTitleById],
  );
  const [editing, setEditing] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  /**
   * Single "row is expanded" toggle. When true:
   *   - The title's 2-line clamp is removed so the full text is
   *     visible (the trailing `…` on the clamped text is the
   *     affordance the user clicks).
   *   - If the task has a Markdown body, it is rendered inline
   *     beneath the meta sub-row.
   *
   * One state, one gesture, every row: single-click on the title
   * toggles expand; double-click drops into edit mode. There is no
   * separate body chip — body content surfaces automatically as
   * part of the same expand action.
   */
  const [titleExpanded, setTitleExpanded] = useState(false);
  // Which inline chip-menu is open. We use one state for all three chips
  // because only one menu can be open at a time — clicking a different
  // chip should swap menus, clicking outside should close. The outside-
  // click handler below scopes to the chips wrapper so this works even
  // though the menus render inside their own chip containers.
  const [openChip, setOpenChip] = useState<null | 'status' | 'priority' | 'group'>(null);
  const statusChipRef = useRef<HTMLDivElement | null>(null);
  const priorityChipRef = useRef<HTMLDivElement | null>(null);
  const groupChipRef = useRef<HTMLDivElement | null>(null);
  const [draftTitle, setDraftTitle] = useState(() => item.title);
  const [draftBody, setDraftBody] = useState<RichTextBodyFields>(() => itemToBodyFields(item));
  /** The task as it was when editing began: Save writes only what the user changed since, never an older copy. */
  const editBase = useRef<TodoItem>(item);

  // While the row is in edit mode an outside writer (an AI agent) must not change the task under it.
  useEffect(() => (editing ? registerTodoEditorBusy(item.id) : undefined), [editing, item.id]);

  // A sub-task's row moves in the page when its parent stops or starts being shown, which mounts it anew. The unsaved
  // words go with it: the old row leaves them as it goes, and the new one takes them in the same commit.
  const leaving = useRef<EditDraft | null>(null);
  leaving.current = editing ? { base: editBase.current, title: draftTitle, body: draftBody } : null;
  useLayoutEffect(() => {
    const kept = movingDrafts.get(item.id);
    if (kept) {
      movingDrafts.delete(item.id);
      editBase.current = kept.base;
      setDraftTitle(kept.title);
      setDraftBody(kept.body);
      setEditing(true);
    }
    return () => {
      const draft = leaving.current;
      if (!draft) return;
      movingDrafts.set(item.id, draft);
      // Only for a row that is back at once; a row that really left the page takes its draft with it, as before.
      window.setTimeout(() => {
        if (movingDrafts.get(item.id) === draft) movingDrafts.delete(item.id);
      }, 0);
    };
  }, [item.id]);

  const beginEdit = () => {
    editBase.current = item;
    setDraftTitle(item.title);
    setDraftBody(itemToBodyFields(item));
    setEditing(true);
  };

  const saveEdit = () => {
    setEditing(false);
    const patch = todoEditPatch(editBase.current, draftTitle, draftBody);
    if (Object.keys(patch).length > 0) onPatch(item.id, patch);
  };
  const cancelEdit = () => {
    setDraftTitle(item.title);
    setDraftBody(itemToBodyFields(item));
    setEditing(false);
  };
  // The schedule trigger ref is forwarded to the popover so the popover's
  // outside-click detection ignores re-clicks on the trigger itself
  // (otherwise close+immediate-reopen ping-pongs around setState batching).
  const scheduleTriggerRef = useRef<HTMLButtonElement | null>(null);
  const rowRef = useRef<HTMLLIElement | null>(null);

  const toggleTitleExpanded = () => {
    setTitleExpanded((v) => !v);
  };

  const dueLabel = item.dueAt ? formatTimeOnly(item.dueAt) : '';
  const dueDateShort = formatDateShort(item.dueAt);
  // Only OPEN rows (todo / in_progress) can be overdue. Done items aren't
  // pending anymore, and cancelled ones were explicitly dropped — flagging
  // either with an "Overdue" warning would just add noise.
  const overdue = item.dueAt && isPast(item.dueAt) && isTodoOpen(item.status);
  const reminderArmed = !!item.remindAt && isTodoOpen(item.status);

  // Close the currently open chip menu when the user clicks outside its
  // container or hits Escape. Clicking ANOTHER chip's button counts as
  // "outside" the current one — that mousedown closes the old menu,
  // then the new chip's onClick opens the new one in the next tick.
  useEffect(() => {
    if (!openChip) return;
    const ref =
      openChip === 'status'
        ? statusChipRef
        : openChip === 'priority'
          ? priorityChipRef
          : groupChipRef;
    const onClick = (e: MouseEvent) => {
      const node = ref.current;
      if (node && !node.contains(e.target as Node)) setOpenChip(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenChip(null);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [openChip]);

  // 3-second "click-to-confirm" delete. We auto-revert the confirm state so
  // the trash button doesn't sit in a dangerous mode after the user navigates
  // away mentally. Two clicks are required only when the user is hovering on
  // the same row, which keeps the keyboard-driven flow as one mental step.
  useEffect(() => {
    if (!confirmDelete) return;
    const t = window.setTimeout(() => setConfirmDelete(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmDelete]);

  const handleDeleteClick = () => {
    // A parent's delete always asks in a dialog that names its sub-tasks.
    if (subtaskCount > 0) {
      setConfirmDelete(false);
      onRemove(item.id);
      return;
    }
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setConfirmDelete(false);
    onRemove(item.id);
  };

  // Status meta is centralised so we don't repeat the lookup in every JSX
  // branch. `tone` maps onto the `.badge--<tone>` modifiers in `app.css`,
  // keeping the row's accent in sync with the global badge palette
  // (info/warn/ok/muted).
  const statusMeta = TODO_STATUS_OPTIONS.find((o) => o.value === item.status);
  const statusTone = statusMeta?.tone ?? 'info';
  const statusShort = statusMeta?.shortLabel ?? 'To do';

  // The "done" CSS modifier was historically driven by `item.done` alone,
  // which is fine for the checkmark but not enough now: cancelled rows
  // also want the strikethrough treatment to read as "this is no longer
  // an active task". We branch on status here and pass that through to
  // every visual the row uses.
  const isTerminal = item.status === 'done' || item.status === 'cancelled';
  const isArchived = item.archived === true;

  return (
    <li
      ref={rowRef}
      data-todo-id={item.id}
      className={`todos-row${level === 'sub' ? ' todos-row--sub' : ''}${progress ? ' todos-row--parent' : ''}${compact ? ' todos-row--compact' : ''}${isTerminal ? ' todos-row--done' : ''}${
        item.status === 'cancelled' ? ' todos-row--cancelled' : ''
      }${item.status === 'in_progress' ? ' todos-row--wip' : ''}${
        isArchived ? ' todos-row--archived-item' : ''
      }${item.priority ? ` todos-row--prio-${item.priority}` : ''}${isDragSrc ? ' todos-row--dragging' : ''}${isDropTgt ? ' todos-row--drop-target' : ''}${
        isDropTgt && dropPlacement === 'before' ? ' todos-row--drop-before' : ''
      }${isDropTgt && dropPlacement === 'after' ? ' todos-row--drop-after' : ''}${
        isDropTgt && dropPlacement === 'into' ? ' todos-row--drop-into' : ''
      }${
        isFocused ? ' todos-row--focused' : ''
      }${allowDrag ? ' todos-row--manual' : ''}`}
      onDragEnter={(e) => {
        if (!allowDrag) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onDragOver(item.id, todoDropPlacement(e.clientY, e.currentTarget.getBoundingClientRect(), nestable));
      }}
      onDragOver={(e) => {
        if (!allowDrag) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onDragOver(item.id, todoDropPlacement(e.clientY, e.currentTarget.getBoundingClientRect(), nestable));
      }}
      onDrop={(e) => {
        if (!allowDrag) return;
        e.preventDefault();
        // Only this row handles it; the sub-task list around it must not see the same drop.
        e.stopPropagation();
        onDrop(item.id, todoDropPlacement(e.clientY, e.currentTarget.getBoundingClientRect(), nestable));
      }}
    >
      {allowDrag ? (
        <span
          className="todos-row__handle"
          draggable
          aria-hidden
          title="Drag to reorder"
          onDragStart={(e) => {
            onDragStart(item.id);
            e.dataTransfer.effectAllowed = 'move';
            // Some platforms (Safari) refuse to start a drag without setData.
            try {
              e.dataTransfer.setData('text/plain', item.id);
            } catch {
              /* ignore */
            }
            const row = rowRef.current;
            if (row) {
              try {
                e.dataTransfer.setDragImage(row, 24, 16);
              } catch {
                /* ignore — setDragImage is best-effort */
              }
            }
          }}
          onDragEnd={() => onDragEnd()}
        >
          <IcGrip size={14} />
        </span>
      ) : null}
      {level === 'top' ? (
        <span className="todos-row__arrow">
          {progress && onToggleGroup ? (
            <button
              type="button"
              className="todos-row__arrow-btn"
              aria-expanded={groupOpen}
              aria-label={`${groupOpen ? 'Hide' : 'Show'} sub-tasks of ${item.title}`}
              title={groupOpen ? 'Hide sub-tasks' : 'Show sub-tasks'}
              onClick={() => onToggleGroup(item.id)}
            >
              <IcChevronRight size={16} strokeWidth={2.5} />
            </button>
          ) : null}
        </span>
      ) : null}
      <button
        type="button"
        className={`todos-row__check${item.done ? ' todos-row__check--on' : ''}`}
        aria-checked={item.done}
        role="checkbox"
        title={item.done ? 'Undo' : 'Mark complete'}
        aria-label={`${item.done ? 'Mark not done' : 'Mark done'}: ${item.title}`}
        onClick={() => onToggle(item.id)}
      >
        {item.done ? <IcCheck size={14} strokeWidth={2.5} /> : null}
      </button>

      <div className={`todos-row__mid${editing ? '' : ' todos-row__mid--view'}`}>
        {editing ? (
          <div className="todos-row__edit">
            <input
              className="todos-row__title-input"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              placeholder="Task title"
              aria-label="Task title"
              autoFocus
            />
            <Suspense
              fallback={
                <div className="todos-row__details-loading muted small">Loading editor…</div>
              }
            >
              <RichTextEditor
                value={draftBody.body}
                valueFormat={draftBody.bodyFormat ?? 'auto'}
                onChange={(payload) => setDraftBody(richTextPayloadToBodyFields(payload))}
                placeholder="Details — paste screenshots with ⌘V, add tables, dates…"
                minHeight={160}
                attachmentScope={{ documentKind: 'todo', documentId: item.id }}
                attachmentUserId={attachmentUserId}
              />
            </Suspense>
            <div className="todos-row__edit-actions">
              <button type="button" className="btn btn--small" onClick={cancelEdit}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn--small btn--primary"
                onClick={saveEdit}
              >
                Save
              </button>
            </div>
          </div>
        ) : (
          <>
            <div
              className={`todos-row__title${titleExpanded ? ' todos-row__title--expanded' : ''}`}
              // Native tooltip surfaces the FULL title on hover even
              // when the visible row is line-clamped. Cheap a11y win
              // for users who paste long single-line content (e.g.
              // SSH prompts or stack traces) into the title field.
              title={item.title}
              aria-expanded={titleExpanded}
              role="button"
              tabIndex={0}
              onClick={(e) => {
                // Skip the toggle when this is the first click of a
                // dblclick (detail >= 2 fires for the second click; the
                // first click still toggles once before dblclick lands —
                // that flicker isn't visible because edit mode replaces
                // the title display immediately afterwards).
                if (e.detail >= 2) return;
                const sel = window.getSelection();
                if (sel && sel.toString().length > 0) return;
                toggleTitleExpanded();
              }}
              onDoubleClick={beginEdit}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  toggleTitleExpanded();
                }
              }}
            >
              {item.title}
            </div>
            <div className="todos-row__sched">
              <button
                ref={scheduleTriggerRef}
                type="button"
                className={`todos-row__date-trigger${item.dueAt ? ' todos-row__date-trigger--set' : ''}${
                  overdue ? ' todos-row__date-trigger--warn' : ''
                }${reminderArmed ? ' todos-row__date-trigger--reminder' : ''}`}
                aria-haspopup="dialog"
                aria-expanded={scheduleOpen}
                title={
                  item.dueAt
                    ? `Scheduled for ${formatDateShort(item.dueAt)} ${formatTimeOnly(item.dueAt)}${
                        reminderArmed ? ' · reminder set' : ''
                      } — click to change`
                    : 'Schedule a due date'
                }
                onClick={() => setScheduleOpen((o) => !o)}
              >
                <span className="todos-row__meta-ic" aria-hidden>
                  <IcCalendar size={14} />
                </span>
                {item.dueAt ? (
                  <>
                    <span>
                      {dueDateShort}
                      {dueLabel ? ` · ${dueLabel}` : ''}
                    </span>
                    {reminderArmed ? (
                      <span className="todos-row__meta-ic todos-row__meta-ic--muted" aria-hidden title="Reminder set">
                        <IcClock size={13} />
                      </span>
                    ) : null}
                  </>
                ) : null}
              </button>
              {scheduleOpen ? (
                <SchedulePopover
                  anchorRef={scheduleTriggerRef}
                  itemId={item.id}
                  dueAt={item.dueAt}
                  remindAt={item.remindAt}
                  remindRepeat={item.remindRepeat}
                  onPatch={(patch) => onPatch(item.id, schedulePatchToTodoPatch(patch))}
                  onClose={() => setScheduleOpen(false)}
                />
              ) : null}
            </div>
          </>
        )}

        {!editing && titleExpanded && todoHasBody(item) ? (
          <div
            className="todos-row__body-preview"
            onDoubleClick={beginEdit}
            title="Click image to enlarge · Double-click to edit"
          >
            <Suspense fallback={<div className="muted small">Loading preview…</div>}>
              <RichTextEditor
                value={item.body}
                valueFormat={item.bodyFormat ?? 'auto'}
                editable={false}
                toolbar={false}
                minHeight={72}
                attachmentScope={{ documentKind: 'todo', documentId: item.id }}
                attachmentUserId={attachmentUserId}
              />
            </Suspense>
          </div>
        ) : null}

        {!editing ? (
        /* ---- Sub row ----
         * Single horizontal strip ALWAYS rendered last in the row
         * (below title and any expanded body preview). Combines, in
         * order: group · priority · status, then a hover-
         * only action toolbar pushed to the right. Each chip is a
         * button that opens a small popover — replacing the three
         * <select>s that used to crowd the toolbar. */
        <div className="todos-row__sub">
          {parentTag ? (
            <button
              type="button"
              className="todos-row__parent-tag"
              title={onOpenParent ? `Sub-task of “${parentTag.title}”. Go to it` : `Sub-task of “${parentTag.title}”`}
              aria-label={`Sub-task of ${parentTag.title}${onOpenParent ? '. Go to it' : ''}`}
              disabled={!onOpenParent}
              onClick={() => onOpenParent?.(parentTag.id)}
            >
              <span aria-hidden>↳ </span>
              <span className="todos-row__parent-tag-name">{parentTag.title}</span>
            </button>
          ) : null}
          {progress ? (
            <TodoProgressPill
              progress={progress}
              title={item.title}
              expanded={groupOpen}
              onToggle={onToggleGroup ? () => onToggleGroup(item.id) : undefined}
              showNext={!groupOpen}
            />
          ) : null}
          <div className="todos-row__chip-wrap" ref={groupChipRef}>
            <button
              type="button"
              className="todos-row__tag todos-row__chip-btn"
              title={`List: ${group.name} — click to move`}
              aria-haspopup="menu"
              aria-expanded={openChip === 'group'}
              onClick={() => setOpenChip((cur) => (cur === 'group' ? null : 'group'))}
            >
              <span className="todos-row__tag-name">{group.name}</span>
              <span className="todos-row__hash">#</span>
            </button>
            {openChip === 'group' ? (
              <div className="todos-row__chip-menu" role="menu">
                {groups.map((gr) => (
                  <button
                    key={gr.id}
                    type="button"
                    role="menuitem"
                    className={`todos-row__chip-menu-item${item.groupId === gr.id ? ' is-active' : ''}`}
                    onClick={() => {
                      if (gr.id !== item.groupId) onPatch(item.id, { groupId: gr.id });
                      setOpenChip(null);
                    }}
                  >
                    {gr.name}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="todos-row__chip-wrap" ref={priorityChipRef}>
            <button
              type="button"
              className={`todos-row__prio${
                item.priority ? ` todos-row__prio--${item.priority}` : ' todos-row__prio--none'
              } todos-row__chip-btn`}
              title={`Priority: ${item.priority ?? 'none'} — click to change`}
              aria-haspopup="menu"
              aria-expanded={openChip === 'priority'}
              onClick={() => setOpenChip((cur) => (cur === 'priority' ? null : 'priority'))}
            >
              {item.priority ? priorityShort(item.priority) : '— Priority'}
            </button>
            {openChip === 'priority' ? (
              <div className="todos-row__chip-menu" role="menu">
                <button
                  type="button"
                  role="menuitem"
                  className={`todos-row__chip-menu-item${!item.priority ? ' is-active' : ''}`}
                  onClick={() => {
                    onPatch(item.id, { priority: '' });
                    setOpenChip(null);
                  }}
                >
                  No priority
                </button>
                {PRIORITY_OPTIONS.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    role="menuitem"
                    className={`todos-row__chip-menu-item${item.priority === p.value ? ' is-active' : ''}`}
                    onClick={() => {
                      onPatch(item.id, { priority: p.value as Priority });
                      setOpenChip(null);
                    }}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="todos-row__chip-wrap" ref={statusChipRef}>
            <button
              type="button"
              className={`todos-row__status todos-row__status--${item.status} todos-row__chip-btn`}
              data-tone={statusTone}
              title={`Status: ${statusMeta?.label ?? item.status} — click to change`}
              aria-haspopup="menu"
              aria-expanded={openChip === 'status'}
              onClick={() => setOpenChip((cur) => (cur === 'status' ? null : 'status'))}
            >
              {statusShort}
            </button>
            {openChip === 'status' ? (
              <div className="todos-row__chip-menu" role="menu">
                {TODO_STATUS_OPTIONS.map((s) => (
                  <button
                    key={s.value}
                    type="button"
                    role="menuitem"
                    className={`todos-row__chip-menu-item${item.status === s.value ? ' is-active' : ''}`}
                    onClick={() => {
                      onPatch(item.id, { status: s.value });
                      setOpenChip(null);
                    }}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {todoHasBody(item) ? (
            <button
              type="button"
              className="todos-row__desc-chip"
              aria-expanded={titleExpanded}
              title={titleExpanded ? 'Hide the description' : 'Show the description'}
              onClick={toggleTitleExpanded}
            >
              <span aria-hidden>≡</span>
              Description
            </button>
          ) : null}

          <div className="todos-row__entity-links">
            <EntityLinkPills
              items={linkedNotes}
              ariaLabel="Linked notes"
              onOpen={(noteId) => onOpenLinkedNote?.(noteId)}
              onAdd={onLinkNote ? () => setLinkPickerOpen(true) : undefined}
              onRemove={onUnlinkNote ? (noteId) => onUnlinkNote(noteId, item.id) : undefined}
              addLabel="Link note"
              hideWhenEmpty={!onLinkNote}
            />
          </div>

          <div className="todos-row__toolbar">
            {aiEnabled ? (
              <>
                <button
                  type="button"
                  className="todos-row__ai-btn"
                  title="Ask AI for recommendations"
                  onClick={() => onAskAI(item)}
                >
                  <IcSparkles size={15} />
                </button>
                <button
                  type="button"
                  className="todos-row__icon-btn"
                  title="Break this task into steps"
                  aria-label="Break down this task"
                  onClick={() => onBreakDown(item)}
                >
                  <IcListTodo size={15} />
                </button>
              </>
            ) : null}
            {menu ? <TodoRowMenu item={item} actions={menu} isSubtask={level === 'sub' || !!parentTag} hasSubtasks={subtaskCount > 0} /> : null}
            <button
              type="button"
              className="todos-row__icon-btn"
              title={isArchived ? 'Restore to active list' : 'Archive task'}
              aria-label={isArchived ? 'Unarchive task' : 'Archive task'}
              onClick={() => onPatch(item.id, { archived: isArchived ? false : true })}
            >
              <IcArchive size={16} />
            </button>
            <button
              type="button"
              className={`todos-row__icon-btn${confirmDelete ? ' todos-row__icon-btn--confirm' : ''}`}
              title={confirmDelete ? 'Click again to confirm delete' : 'Delete'}
              aria-label={confirmDelete ? 'Click again to confirm delete' : 'Delete'}
              onClick={handleDeleteClick}
              onBlur={() => setConfirmDelete(false)}
            >
              {confirmDelete ? (
                <span className="todos-row__icon-btn-label">Sure?</span>
              ) : (
                <IcTrash size={16} />
              )}
            </button>
          </div>
        </div>
        ) : null}
        {footer}
      </div>
      {onLinkNote && linkPickerOpen ? (
        <TodoLinkPicker
          noteOptions={noteOptions}
          links={links}
          onClose={() => setLinkPickerOpen(false)}
          onPick={(noteId) => onLinkNote(noteId, item.id)}
        />
      ) : null}
    </li>
  );
});

const EMPTY_TITLES: ReadonlyMap<string, string> = new Map();

/**
 * The fields a Save writes: only those the user changed against the task as it was when editing began. A body changed
 * meanwhile somewhere else is not put back by a Save that only touched the title.
 */
export function todoEditPatch(base: TodoItem, draftTitle: string, draftBody: RichTextBodyFields): TodoRowPatch {
  const patch: TodoRowPatch = {};
  const title = draftTitle.trim() || base.title;
  if (title !== base.title) patch.title = title;
  const nextBody = todoBodyPatchFromFields(draftBody);
  const bodyChanged =
    (nextBody.body ?? '') !== (base.body ?? '') ||
    (nextBody.bodyFormat ?? undefined) !== (base.bodyFormat ?? undefined) ||
    plainTextFromBodyFields(base) !== plainTextFromBodyFields(nextBody);
  if (bodyChanged) Object.assign(patch, nextBody);
  return patch;
}
const NO_OPTIONS: readonly EntityLinkPickerOption[] = [];

/** Mounted only while the picker is open, so the option list is built for one row at a time. */
function TodoLinkPicker({
  noteOptions = NO_OPTIONS,
  links,
  onClose,
  onPick,
}: {
  noteOptions?: readonly EntityLinkPickerOption[];
  links: readonly NoteTodoLink[] | undefined;
  onClose: () => void;
  onPick: (noteId: string) => void;
}) {
  const options = useMemo(() => availableNoteOptions(noteOptions, links), [noteOptions, links]);
  return (
    <EntityLinkPicker
      open
      title="Link a note"
      description="Choose a note to link with this task."
      options={options}
      onClose={onClose}
      onPick={onPick}
      searchPlaceholder="Search notes…"
      emptyLabel="No more notes to link"
    />
  );
}
