import { lazy, memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { IcCalendar, IcCheck, IcChevronRight, IcClock, IcFlag, IcGrip, IcTextLines } from '../../components/icons';
import { EntityLinkPills } from '../../components/ui/EntityLinkPills';
import { EntityLinkPicker, type EntityLinkPickerOption } from '../../components/ui/EntityLinkPicker';
import { SchedulePopover } from '../../components/ui/SchedulePopover';
import { buildScheduleDateTimePatch } from '../../components/ui/schedulePopoverPatch';
import { formatDateShort, formatTimeOnly, isPast, isSameLocalDay } from '../../lib/datetime';
import { t } from '../../lib/i18n';
import { PRIORITY_OPTIONS, TODO_STATUS_OPTIONS, isTodoOpen, labelsOf } from '../../model';
import { LabelChip } from '../labels/LabelChip';
import type { Label, NoteTodoLink, Priority, TodoGroup, TodoItem, TodoProgress } from '../../model';
import type { DropPlacement } from '../../lib/listReorder';
import { availableNoteOptions, linkedNotePills } from './todoNoteLinks';
import { schedulePatchToTodoPatch, todoHasBody } from './todoBody';
import { TodoMenu } from './TodoMenu';
import { TodoProgressPill } from './TodoProgressPill';
import { rowActionButtons, TodoRowActions, type RowMenuState } from './TodoRowActions';
import { TodoRowEditor } from './TodoRowEditor';
import { PriorityItems, StatusItems, TodoMoreMenu, type TodoRowMenuActions } from './TodoRowMenu';
import { useTodoRowEdit, type TodoEditField } from './useTodoRowEdit';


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
  /** 'sub' for a sub-task shown under its parent. */
  level?: 'top' | 'sub';
  /** Progress of the sub-tasks of a parent; null for a task without sub-tasks. */
  progress?: TodoProgress | null;
  /** Whether the sub-tasks of this parent are shown. */
  groupOpen?: boolean;
  /** Whether sub-tasks stand under this row now; the line from its circle goes down to them. */
  groupShown?: boolean;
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
  /** Every label by id, shared by every row. */
  labelsById?: ReadonlyMap<string, Label>;
  /** Goes to everything that has a label. */
  onOpenLabel?: (labelId: string) => void;
  /** Opens the label picker of this task at `anchor`. */
  onEditLabels?: (id: string, anchor: HTMLElement | null) => void;
  /** Extra content below the row's own lines, inside it. */
  footer?: ReactNode;
  onAskAI: (item: TodoItem) => void;
  onBreakDown: (item: TodoItem) => void;
  onOpenLinkedNote?: (noteId: string) => void;
  onLinkNote?: (noteId: string, todoId: string) => void;
  onUnlinkNote?: (noteId: string, todoId: string) => void;
  onPatch: (id: string, patch: TodoRowPatch) => void;
  /**
   * Writes the words of the row's editor; false when they were refused, and then the editor keeps them. `quiet`: not
   * the user's own save, so no message. Without it the words go through `onPatch`.
   */
  onSaveText?: (id: string, patch: TodoRowPatch, quiet: boolean) => boolean;
  /** The task as it is stored now; undefined when it is gone. An open editor compares with it before it writes. */
  readTodo?: (id: string) => TodoItem | undefined;
  /** Open the editor on this field as soon as the row is there (a task just added with ⇧ Enter). */
  startEditing?: TodoEditField;
  onEditStarted?: () => void;
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onDragStart: (itemId: string) => void;
  onDragOver: (itemId: string, placement: TodoDropPlacement) => void;
  onDrop: (itemId: string, placement: TodoDropPlacement) => void;
  onDragEnd: () => void;
  dropPlacement?: TodoDropPlacement;
};

/**
 * `memo`: every prop is a primitive or an identity-stable value (see
 * TodoListSection), so a change to one task re-renders only that task's row.
 */
export const TodoTaskRow = memo(function TodoTaskRow({
  item,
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
  groupShown = false,
  onToggleGroup,
  parentTag,
  onOpenParent,
  menu,
  subtaskCount = 0,
  nestable = false,
  labelsById,
  onOpenLabel,
  onEditLabels,
  footer,
  onAskAI,
  onBreakDown,
  onOpenLinkedNote,
  onLinkNote,
  onUnlinkNote,
  onPatch,
  onSaveText,
  readTodo,
  startEditing,
  onEditStarted,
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
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [linkPickerOpen, setLinkPickerOpen] = useState(false);
  /** One click on the title: the whole title instead of two lines, and the task's description under it. */
  const [titleExpanded, setTitleExpanded] = useState(false);
  const [openMenu, setOpenMenu] = useState<RowMenuState>(null);
  const rowRef = useRef<HTMLLIElement | null>(null);
  const titleRef = useRef<HTMLDivElement | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  // The popover ignores presses on its own trigger, so a second click on it closes the popover once.
  const scheduleTriggerRef = useRef<HTMLButtonElement | null>(null);
  /** Where focus stood when a menu or the calendar was opened. */
  const openedFrom = useRef<HTMLElement | null>(null);
  const focusTitleNext = useRef(false);

  const edit = useTodoRowEdit({
    item,
    userId: attachmentUserId ?? '',
    read: readTodo ? () => readTodo(item.id) : undefined,
    editorRef,
    write: (patch, quiet) => {
      if (onSaveText) return onSaveText(item.id, patch, quiet);
      onPatch(item.id, patch);
      return true;
    },
    onClosed: () => {
      focusTitleNext.current = true;
    },
  });
  const { editing } = edit;
  useLayoutEffect(() => {
    if (editing || !focusTitleNext.current) return;
    focusTitleNext.current = false;
    titleRef.current?.focus({ preventScroll: true });
  }, [editing]);

  const beginEdit = (field: TodoEditField = 'title') => {
    setOpenMenu(null);
    setScheduleOpen(false);
    setConfirmDelete(false);
    edit.begin(field);
  };
  useEffect(() => {
    if (!startEditing) return;
    beginEdit(startEditing);
    onEditStarted?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per request
  }, [startEditing]);

  const toggleTitleExpanded = () => setTitleExpanded((v) => !v);
  const focusTitle = () => titleRef.current?.focus();

  const dueTime = item.dueAt ? formatTimeOnly(item.dueAt) : '';
  const dueDateShort = formatDateShort(item.dueAt);
  // Only OPEN rows (todo / in_progress) can be overdue.
  const overdue = !!item.dueAt && isPast(item.dueAt) && isTodoOpen(item.status);
  const reminderArmed = !!item.remindAt && isTodoOpen(item.status);

  // The second click of a delete has to come soon, so the button does not stay armed.
  useEffect(() => {
    if (!confirmDelete) return;
    const t = window.setTimeout(() => setConfirmDelete(false), 3000);
    return () => window.clearTimeout(t);
  }, [confirmDelete]);

  /**
   * Runs an action that may take the row, or the button that has focus, off the page. Focus that would be lost goes to
   * the row's title, or to the next row (else the one before) when this one is gone.
   */
  const keepingFocus = (run: () => void) => {
    const titles = allTitles();
    const own = titleRef.current;
    const at = titles.indexOf(own!);
    const candidates = [own, titles[at + 1], titles[at - 1]];
    run();
    window.setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      candidates.find((el) => el?.isConnected)?.focus({ preventScroll: true });
    }, 0);
  };
  const handleDelete = () => {
    // A parent's delete always asks in a dialog that names its sub-tasks.
    if (subtaskCount > 0) {
      setConfirmDelete(false);
      setOpenMenu(null);
      onRemove(item.id);
      return;
    }
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setConfirmDelete(false);
    setOpenMenu(null);
    if (rowRef.current?.contains(document.activeElement)) keepingFocus(() => onRemove(item.id));
    else onRemove(item.id);
  };

  const rememberOpener = () => {
    const active = document.activeElement;
    openedFrom.current = active instanceof HTMLElement && rowRef.current?.contains(active) ? active : null;
  };
  const toggleMenu = (next: NonNullable<RowMenuState>) => {
    rememberOpener();
    setScheduleOpen(false);
    setConfirmDelete(false);
    setOpenMenu((cur) => (cur && cur.kind === next.kind && cur.at === next.at ? null : next));
  };
  const closeMenu = (restoreFocus: boolean) => {
    setOpenMenu(null);
    setConfirmDelete(false);
    if (!restoreFocus) return;
    const back = openedFrom.current;
    (back?.isConnected ? back : titleRef.current)?.focus({ preventScroll: true });
  };
  const openSchedule = () => {
    rememberOpener();
    setOpenMenu(null);
    setScheduleOpen(true);
  };
  const closeSchedule = () => {
    // Escape or Done inside the calendar: focus must not fall out of the row.
    const inside = document.activeElement?.closest('.sched-pop');
    setScheduleOpen(false);
    if (inside && rowRef.current?.contains(inside)) (openedFrom.current ?? titleRef.current)?.focus({ preventScroll: true });
  };
  const editLabels = onEditLabels ? () => onEditLabels(item.id, titleRef.current) : undefined;
  const openLinkPicker = onLinkNote ? () => setLinkPickerOpen(true) : undefined;

  const statusMeta = TODO_STATUS_OPTIONS.find((o) => o.value === item.status);
  // Cancelled rows are struck through like done ones: neither is an active task any more.
  const isTerminal = item.status === 'done' || item.status === 'cancelled';
  const isArchived = item.archived === true;

  // A sub-task cannot have sub-tasks of its own, so "Add sub-task" on one adds beside it, under the same parent.
  const subtaskParent = level === 'sub' ? item.parentId : parentTag ? undefined : item.id;
  const addSubtask = !isArchived && menu?.onAddSubtask && subtaskParent ? () => menu.onAddSubtask!(subtaskParent) : undefined;

  /** Keys on the focused title and on the action group. Never with a modifier, never while something is typed. */
  const onShortcut = (e: KeyboardEvent) => {
    // A key that is held down acts once: a held Delete must not confirm itself, nor go on to the next task.
    if (e.nativeEvent.isComposing || e.repeat) return;
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z') {
      if (edit.undoCancel()) e.preventDefault();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    /** Opens the row's own button for it, or the same line of ⋯ where that button is hidden. */
    const open = (action: string, direct: () => void, line: string) => {
      if (rowActionButtons(rowRef.current).some((b) => b.dataset.rowAction === action)) direct();
      else toggleMenu({ kind: 'more', at: 'bar', focus: line });
    };
    const run: Record<string, (() => void) | undefined> = {
      e: () => beginEdit(),
      F2: () => beginEdit(),
      // An archived task has no priority or status control to open.
      p: isArchived ? undefined : () => open('priority', () => toggleMenu({ kind: 'priority', at: 'bar' }), '[aria-label="Priority"]'),
      s: isArchived ? undefined : () => open('status', () => toggleMenu({ kind: 'status', at: 'bar' }), '[aria-label="Status"]'),
      d: () => open('date', openSchedule, '[aria-label="Date"]'),
      a: addSubtask,
      l: openLinkPicker,
      t: editLabels,
      Delete: () => deleteByKey(),
      Backspace: () => deleteByKey(),
    };
    const action = run[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    action();
  };
  const deleteByKey = () => {
    const button = rowActionButtons(rowRef.current).find((b) => b.dataset.rowAction === 'delete');
    if (!button && subtaskCount === 0) {
      toggleMenu({ kind: 'more', at: 'bar', focus: '[data-menu-delete]' });
      setConfirmDelete(true);
      return;
    }
    handleDelete();
    if (!confirmDelete && subtaskCount === 0) button?.focus();
  };

  const onTitleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggleTitleExpanded();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const titles = allTitles();
      titles[titles.indexOf(titleRef.current!) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      rowActionButtons(rowRef.current)[0]?.focus();
    } else onShortcut(e);
  };

  const choose = (run: () => void) => () => {
    closeMenu(true);
    keepingFocus(run);
  };
  const menuContent =
    openMenu?.kind === 'priority' ? (
      <TodoMenu label={t('Priority')} className={openMenu.at === 'meta' ? 'todos-row__menu--start' : ''} onClose={closeMenu}>
        <PriorityItems item={item} choose={choose} onPick={(priority) => onPatch(item.id, { priority })} />
      </TodoMenu>
    ) : openMenu?.kind === 'status' ? (
      <TodoMenu label={t('Status')} className={openMenu.at === 'meta' ? 'todos-row__menu--start' : ''} onClose={closeMenu}>
        <StatusItems item={item} choose={choose} onPick={(status) => onPatch(item.id, { status })} />
      </TodoMenu>
    ) : openMenu?.kind === 'more' ? (
      <TodoMoreMenu
        item={item}
        groups={groups}
        actions={menu}
        isSubtask={level === 'sub' || !!parentTag}
        nested={level === 'sub'}
        hasSubtasks={subtaskCount > 0}
        aiEnabled={aiEnabled}
        confirmDelete={confirmDelete}
        focus={openMenu.focus}
        onClose={closeMenu}
        choose={choose}
        onEdit={() => beginEdit()}
        onSchedule={(when) => onPatch(item.id, schedulePatchToTodoPatch(buildScheduleDateTimePatch(when.toISOString(), !!item.remindAt)))}
        onPickDate={openSchedule}
        onPriority={(priority) => onPatch(item.id, { priority })}
        onStatus={(status) => onPatch(item.id, { status })}
        onAddSubtask={addSubtask}
        onLinkNote={openLinkPicker}
        onLabels={editLabels}
        onMoveToList={(groupId) => onPatch(item.id, { groupId })}
        onAskAI={() => onAskAI(item)}
        onBreakDown={() => onBreakDown(item)}
        onArchive={() => onPatch(item.id, { archived: !isArchived })}
        onDelete={handleDelete}
      />
    ) : null;

  const priority = PRIORITY_OPTIONS.find((p) => p.value === item.priority);
  const showsStatus = item.status === 'in_progress' || item.status === 'cancelled';
  const hasBody = todoHasBody(item);
  const labels = labelsById && item.labelIds ? labelsOf(item, labelsById) : [];
  const hasMeta = !!parentTag || !!progress || !!priority || showsStatus || hasBody || labels.length > 0 || linkedNotes.length > 0;

  const over = (e: React.DragEvent<HTMLLIElement>) => {
    if (!allowDrag) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    onDragOver(item.id, todoDropPlacement(e.clientY, e.currentTarget.getBoundingClientRect(), nestable));
  };

  const classes = [
    'todos-row',
    level === 'sub' && 'todos-row--sub',
    progress && 'todos-row--parent',
    groupShown && 'todos-row--open',
    compact && 'todos-row--compact',
    isTerminal && 'todos-row--done',
    item.status === 'cancelled' && 'todos-row--cancelled',
    item.status === 'in_progress' && 'todos-row--wip',
    isArchived && 'todos-row--archived-item',
    item.priority && `todos-row--prio-${item.priority}`,
    editing && 'todos-row--editing',
    (openMenu || scheduleOpen) && 'todos-row--menu-open',
    confirmDelete && 'todos-row--confirming',
    isDragSrc && 'todos-row--dragging',
    isDropTgt && `todos-row--drop-target todos-row--drop-${dropPlacement}`,
    isFocused && 'todos-row--focused',
    allowDrag && 'todos-row--manual',
  ].filter(Boolean);

  return (
    <li
      ref={rowRef}
      data-todo-id={item.id}
      className={classes.join(' ')}
      onDragEnter={over}
      onDragOver={over}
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
          title={t('Drag to reorder')}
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
      {level === 'top' && progress && onToggleGroup ? (
        <button
          type="button"
          className="todos-row__arrow-btn"
          aria-expanded={groupOpen}
          aria-label={
            groupOpen ? t('Hide sub-tasks of {title}', { title: item.title }) : t('Show sub-tasks of {title}', { title: item.title })
          }
          title={groupOpen ? t('Hide sub-tasks') : t('Show sub-tasks')}
          onClick={() => onToggleGroup(item.id)}
        >
          <IcChevronRight size={16} strokeWidth={2.5} />
        </button>
      ) : null}
      <button
        type="button"
        className={`todos-row__check${item.done ? ' todos-row__check--on' : ''}`}
        aria-checked={item.done}
        role="checkbox"
        title={item.done ? t('Undo') : t('Mark complete')}
        aria-label={item.done ? t('Mark not done: {title}', { title: item.title }) : t('Mark done: {title}', { title: item.title })}
        onClick={() => onToggle(item.id)}
      >
        <span className="todos-row__ring">
          {item.done ? <IcCheck size={level === 'sub' ? 11 : 14} strokeWidth={level === 'sub' ? 3 : 2.5} /> : null}
        </span>
      </button>

      <div className={`todos-row__mid${editing ? '' : ' todos-row__mid--view'}`}>
        {editing ? (
          <TodoRowEditor itemId={item.id} edit={edit} attachmentUserId={attachmentUserId} rootRef={editorRef} />
        ) : (
          <>
            <div
              ref={titleRef}
              className={`todos-row__title${titleExpanded ? ' todos-row__title--expanded' : ''}`}
              // The full title for a row that is cut after two lines.
              title={item.title}
              aria-expanded={titleExpanded}
              aria-keyshortcuts="E F2 P S D A L T Delete"
              role="button"
              tabIndex={0}
              onClick={(e) => {
                // The second click of a double click opens the editor instead.
                if (e.detail >= 2) return;
                const sel = window.getSelection();
                if (sel && sel.toString().length > 0) return;
                toggleTitleExpanded();
              }}
              onDoubleClick={() => beginEdit()}
              onKeyDown={onTitleKeyDown}
            >
              {item.title}
            </div>
            <TodoRowActions
              item={item}
              rowRef={rowRef}
              menu={openMenu}
              scheduleOpen={scheduleOpen}
              confirmDelete={confirmDelete}
              onMenu={(kind) => toggleMenu({ kind, at: 'bar' })}
              onEdit={() => beginEdit()}
              onAddSubtask={addSubtask}
              onLinkNote={openLinkPicker}
              onRestore={isArchived ? () => keepingFocus(() => onPatch(item.id, { archived: false })) : undefined}
              onDelete={handleDelete}
              onDeleteBlur={() => setConfirmDelete(false)}
              onShortcut={onShortcut}
              focusTitle={focusTitle}
              menuContent={openMenu?.at === 'bar' ? menuContent : null}
            >
              {(rove) => (
                <div className="todos-row__sched">
                  <button
                    ref={scheduleTriggerRef}
                    type="button"
                    data-row-action="date"
                    className={`todos-row__date-trigger${
                      overdue ? ' todos-row__date-trigger--warn' : ''
                    }${item.dueAt && !overdue && isSameLocalDay(item.dueAt) ? ' todos-row__date-trigger--today' : ''}`}
                    aria-haspopup="dialog"
                    aria-expanded={scheduleOpen}
                    aria-keyshortcuts="D"
                    title={
                      item.dueAt
                        ? overdue
                          ? reminderArmed
                            ? t('Overdue since {date} {time} · reminder set — click to change (D)', { date: dueDateShort, time: dueTime })
                            : t('Overdue since {date} {time} — click to change (D)', { date: dueDateShort, time: dueTime })
                          : reminderArmed
                            ? t('Scheduled for {date} {time} · reminder set — click to change (D)', { date: dueDateShort, time: dueTime })
                            : t('Scheduled for {date} {time} — click to change (D)', { date: dueDateShort, time: dueTime })
                        : t('Schedule a due date (D)')
                    }
                    {...rove}
                    onClick={() => (scheduleOpen ? setScheduleOpen(false) : openSchedule())}
                  >
                    <span className="todos-row__meta-ic" aria-hidden>
                      <IcCalendar size={14} />
                    </span>
                    {item.dueAt ? (
                      <>
                        <span>{overdue ? t('Overdue · {date}', { date: dueDateShort }) : `${dueDateShort}${dueTime ? ` · ${dueTime}` : ''}`}</span>
                        {reminderArmed ? (
                          <span className="todos-row__meta-ic" aria-hidden>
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
                      onClose={closeSchedule}
                    />
                  ) : null}
                </div>
              )}
            </TodoRowActions>

            {hasMeta ? (
              // What the task has, never an empty prompt. The values repeat what the actions do, so for the keyboard
              // they are no stops of their own; the parent and the linked notes lead elsewhere and are.
              <div className="todos-row__sub">
                {parentTag ? (
                  <button
                    type="button"
                    className="todos-row__value todos-row__parent-tag"
                    title={
                      onOpenParent
                        ? t('Sub-task of “{title}”. Go to it', { title: parentTag.title })
                        : t('Sub-task of “{title}”', { title: parentTag.title })
                    }
                    aria-label={
                      onOpenParent
                        ? t('Sub-task of {title}. Go to it', { title: parentTag.title })
                        : t('Sub-task of {title}', { title: parentTag.title })
                    }
                    disabled={!onOpenParent}
                    onClick={() => onOpenParent?.(parentTag.id)}
                  >
                    <span aria-hidden>↳ </span>
                    <span className="todos-row__value-text">{parentTag.title}</span>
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
                {priority ? (
                  <span className="todos-row__menu-wrap">
                    <button
                      type="button"
                      tabIndex={-1}
                      className={`todos-row__value todos-row__value--${priority.value}`}
                      title={t('Priority: {priority} — click to change', { priority: priority.value })}
                      aria-haspopup="menu"
                      aria-expanded={openMenu?.kind === 'priority' && openMenu.at === 'meta'}
                      onClick={() => toggleMenu({ kind: 'priority', at: 'meta' })}
                    >
                      <IcFlag size={13} />
                      {priority.label}
                    </button>
                    {openMenu?.kind === 'priority' && openMenu.at === 'meta' ? menuContent : null}
                  </span>
                ) : null}
                {showsStatus ? (
                  <span className="todos-row__menu-wrap">
                    <button
                      type="button"
                      tabIndex={-1}
                      className={`todos-row__value todos-row__value--${item.status}`}
                      title={t('Status: {status} — click to change', { status: statusMeta?.label ?? item.status })}
                      aria-haspopup="menu"
                      aria-expanded={openMenu?.kind === 'status' && openMenu.at === 'meta'}
                      onClick={() => toggleMenu({ kind: 'status', at: 'meta' })}
                    >
                      {statusMeta?.label ?? item.status}
                    </button>
                    {openMenu?.kind === 'status' && openMenu.at === 'meta' ? menuContent : null}
                  </span>
                ) : null}
                {labels.length > 0 ? (
                  <span className="todo-row-labels" role="group" aria-label={t('Labels')}>
                    {labels.map((l) => (
                      <LabelChip key={l.id} label={l} onOpen={onOpenLabel} />
                    ))}
                  </span>
                ) : null}
                {hasBody ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    className="todos-row__value todos-row__desc-chip"
                    aria-expanded={titleExpanded}
                    title={titleExpanded ? t('Hide the description') : t('Show the description')}
                    onClick={toggleTitleExpanded}
                  >
                    <IcTextLines size={13} />
                    {t('Description')}
                  </button>
                ) : null}
                <EntityLinkPills
                  items={linkedNotes}
                  ariaLabel={t('Linked notes')}
                  onOpen={(noteId) => onOpenLinkedNote?.(noteId)}
                  onRemove={onUnlinkNote ? (noteId) => onUnlinkNote(noteId, item.id) : undefined}
                />
              </div>
            ) : null}

            {titleExpanded && hasBody ? (
              <div
                className="todos-row__body-preview"
                onDoubleClick={() => beginEdit('body')}
                title={t('Click image to enlarge · Double-click to edit')}
              >
                <Suspense fallback={<div className="muted small">{t('Loading preview…')}</div>}>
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
          </>
        )}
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

/** The titles of the page in the order they stand, for ↑ and ↓. */
const allTitles = () => Array.from(document.querySelectorAll<HTMLElement>('.todos-row__title'));

const EMPTY_TITLES: ReadonlyMap<string, string> = new Map();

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
      title={t('Link a note')}
      description={t('Choose a note to link with this task.')}
      options={options}
      onClose={onClose}
      onPick={onPick}
      searchPlaceholder={t('Search notes…')}
      emptyLabel={t('No more notes to link')}
    />
  );
}
