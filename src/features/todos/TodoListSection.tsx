import { rawValueText } from '../../lib/rawValueText';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { clearableClosedTodos } from '../../core/actions';
import { IcChevronDown, IcGrip, IcListFolder, IcPlus, IcStar } from '../../components/icons';
import type { ListTone } from '../../lib/listTones';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import { t, tc, tn } from '../../lib/i18n';
import type { EntityLinkPickerOption } from '../../components/ui/EntityLinkPicker';
import { PRIORITY_OPTIONS, isTodoOpen, subtaskRefusal, todoTree } from '../../model';
import type { Label, NoteTodoLink, Priority, TodoGroup, TodoItem } from '../../model';
import { isTodoEditorBusy, subscribeTodoEditorBusy, todoEditorBusyVersion } from '../../lib/todoEditorBusy';
import { AssistantListTag } from '../agentAccess/AssistantListTag';
import { prefetchRichTextEditor } from './prefetchRichTextEditor';
import { isSectionOpen, type SortMode, type StatusFilter, type TodoItemViewMode } from './todoPreferences';
import { todoPassesFilters } from './sortTodoItemsByGroup';
import { labelFilterOn, NO_LABEL_FILTER, type LabelFilterValue } from '../labels/labelFilterModel';
import { NO_PRIORITY_FILTER, type PriorityFilter } from './priorityFilter';
import { uuid } from '../../lib/uuid';
import { TodoAddField } from './TodoAddField';
import { TodoTaskRow, type TodoDropPlacement, type TodoRowPatch } from './TodoTaskRow';
import { TodoSubtaskGroup } from './TodoSubtaskGroup';
import { buildTodoRows, unitIdHolding, type TodoRowUnit } from './todoListRows';
import { todoDropAction } from './todoDrop';
import type { TodoRowMenuActions } from './TodoRowMenu';
import { TodoRowsLoadMore } from './TodoRowsLoadMore';
import { DEFAULT_PROGRESSIVE, useProgressiveRows, type ProgressiveConfig } from './useProgressiveRows';

export type TodoListSectionCallbacks = {
  addTodoItem: (
    groupId: string,
    title: string,
    extra?: { id?: string },
  ) => void | boolean;
  updateTodoItem: (id: string, patch: TodoRowPatch) => void;
  /** The task as it is stored now (see TodoTaskRow `readTodo`). */
  readTodo?: (id: string) => TodoItem | undefined;
  /** Words typed in a row's editor; false when they were refused (see TodoTaskRow `onSaveText`). */
  saveTodoText?: (id: string, patch: TodoRowPatch, quiet: boolean) => boolean;
  toggleTodoItem: (id: string) => void;
  removeTodoItem: (id: string) => void;
  reorderTodoItem: (itemId: string, groupId: string, beforeItemId: string | null) => void;
  updateTodoGroup: (id: string, patch: Partial<Pick<TodoGroup, 'name' | 'pinned' | 'archived'>>) => void;
  updateTodoGroupPriority: (id: string, priority: Priority | undefined) => void;
  moveTodoGroup: (id: string, dir: 'up' | 'down') => void;
  removeTodoGroup: (id: string) => void;
  clearCompletedInGroup: (groupId: string, asked?: readonly string[]) => void;
  markAllCompleteInGroup: (groupId: string) => void;
  reorderTodoGroup: (sourceId: string, targetId: string | null) => void;
  onOpenSourceNote: (noteId: string) => void;
  onLinkNote: (noteId: string, todoId: string) => void;
  onUnlinkNote: (noteId: string, todoId: string) => void;
  onAskAI: (item: TodoItem) => void;
  onBreakDown: (item: TodoItem) => void;
  /** Makes tasks sub-tasks of `parentId`, or separate with null; `beforeId` then places the task as a reorder does. */
  setTodoParent?: (ids: string[], parentId: string | null, beforeId?: string | null) => void;
  addSubTodoItem?: (parentId: string, title: string) => void | boolean;
  onMoveUnder?: (id: string) => void;
  onAddExisting?: (id: string) => void;
  /** Goes to a task (the "↳ parent" tag). */
  onOpenTask?: (id: string) => void;
  /** Goes to everything that has a label. */
  onOpenLabel?: (labelId: string) => void;
  /** Opens the label picker of a task at `anchor`. */
  onEditLabels?: (id: string, anchor: HTMLElement | null) => void;
};

export type TodoListSectionProps = {
  group: TodoGroup;
  sectionIndex: number;
  list: TodoItem[];
  searchQuery: string;
  statusFilter: StatusFilter;
  hideDone: boolean;
  itemsViewMode: TodoItemViewMode;
  sortMode: SortMode;
  compact: boolean;
  aiEnabled: boolean;
  focusedTaskId: string | null;
  sectionOpenMap: Record<string, boolean>;
  onSectionOpenChange: (groupId: string, open: boolean) => void;
  /** The words in the field for a new task. */
  draft: string;
  onDraftChange: (draft: string) => void;
  addingOpen: boolean;
  onAddingOpenChange: (open: boolean) => void;
  allGroupsSorted: TodoGroup[];
  /** Menu tone (tokens.css) of the list: its icon, its tasks' rings and their list tag. */
  tone?: ListTone;
  noteTitleById: ReadonlyMap<string, string>;
  /** Every note as a link-picker option (built once by the page). */
  noteOptions: readonly EntityLinkPickerOption[];
  /** Note links grouped by todo id (built once by the page). */
  linksByTodo: ReadonlyMap<string, NoteTodoLink[]>;
  /** Every task, for sub-tasks and their parents; defaults to `list`. */
  allItems?: TodoItem[];
  /** Parents whose sub-tasks are folded away. */
  closedParents?: ReadonlySet<string>;
  onParentOpenChange?: (id: string, open: boolean) => void;
  /** How many rows mount first and per step; defaults suit the real page. */
  progressive?: ProgressiveConfig;
  labelsById?: ReadonlyMap<string, Label>;
  /** Only tasks that pass it are shown. */
  labelFilter?: LabelFilterValue;
  /** Only tasks with one of these priorities are shown (none: all). */
  priorityFilter?: PriorityFilter;
  /** Tasks made under those two filters that they had no single answer for: shown anyway. */
  keptIds?: ReadonlySet<string>;
  attachmentUserId: string;
  totalGroupCount: number;
  isGroupDragSrc: boolean;
  isGroupDropTgt: boolean;
  dragGroupId: string | null;
  onGroupDragStart: (id: string) => void;
  onGroupDragEnd: () => void;
  onGroupDropTarget: (id: string | null) => void;
  dragItemId: string | null;
  dropItemTargetId: string | null;
  onItemDragStart: (id: string) => void;
  onItemDragOver: (id: string) => void;
  onItemDragEnd: () => void;
  actions: TodoListSectionCallbacks;
};

const NO_CLOSED: ReadonlySet<string> = new Set();
const NO_KEPT: ReadonlySet<string> = new Set();
const unitRow = (u: TodoRowUnit) => ({ id: u.item.id });

/**
 * The "Clear closed" question. It counts what goes, says how many of those are sub-tasks, and says when closed parents
 * stay because a sub-task of theirs is still open.
 */
export function clearClosedQuestion(listName: string, clearable: readonly TodoItem[], allItems: readonly TodoItem[], groupId: string) {
  const { parentOf } = todoTree(allItems);
  const n = clearable.length;
  const subs = clearable.filter((t) => parentOf.has(t.id)).length;
  const going = new Set(clearable.map((t) => t.id));
  const kept = allItems.filter(
    (t) => t.groupId === groupId && !t.archived && (t.status === 'done' || t.status === 'cancelled') && !going.has(t.id),
  ).length;
  let description =
    subs === 0
      ? tn(
          n,
          "{n} done or cancelled task will be removed from this list. This can't be undone.",
          "{n} done or cancelled tasks will be removed from this list. This can't be undone.",
        )
      : subs === 1
        ? tn(
            n,
            "{n} done or cancelled task will be removed from this list, {subs} of them a sub-task. This can't be undone.",
            "{n} done or cancelled tasks will be removed from this list, {subs} of them a sub-task. This can't be undone.",
            { subs },
          )
        : t("{n} done or cancelled tasks will be removed from this list, {subs} of them sub-tasks. This can't be undone.", {
            n,
            subs,
          });
  if (kept > 0) {
    description += ` ${tn(kept, '{n} closed task stays because it has open sub-tasks.', '{n} closed tasks stay because they have open sub-tasks.')}`;
  }
  return {
    title: t('Clear closed tasks in “{name}”?', { name: listName }),
    description,
    confirmLabel: t('Clear closed'),
    danger: true,
  };
}

export function TodoListSection(props: TodoListSectionProps) {
  const { confirm } = useConfirm();
  const {
    group: g,
    sectionIndex: idx,
    list,
    searchQuery: q,
    statusFilter,
    hideDone,
    itemsViewMode,
    sortMode,
    compact,
    aiEnabled,
    focusedTaskId,
    sectionOpenMap,
    onSectionOpenChange,
    draft,
    onDraftChange,
    addingOpen,
    onAddingOpenChange,
    allGroupsSorted,
    tone,
    noteTitleById,
    noteOptions,
    linksByTodo,
    allItems = list,
    closedParents = NO_CLOSED,
    onParentOpenChange,
    progressive = DEFAULT_PROGRESSIVE,
    labelsById,
    labelFilter = NO_LABEL_FILTER,
    priorityFilter = NO_PRIORITY_FILTER,
    keptIds = NO_KEPT,
    attachmentUserId,
    totalGroupCount,
    isGroupDragSrc: isDragSrc,
    isGroupDropTgt: isDropTgt,
    dragGroupId,
    onGroupDragStart,
    onGroupDragEnd,
    onGroupDropTarget,
    dragItemId,
    dropItemTargetId,
    onItemDragStart,
    onItemDragOver,
    onItemDragEnd,
    actions,
  } = props;

  // Stamp the source id in a ref at dragstart (not only from props after paint).
  // Drop must not depend on React having committed `dragItemId` / `dragGroupId`.
  const dragItemIdRef = useRef(dragItemId);
  dragItemIdRef.current = dragItemId;
  const dragGroupIdRef = useRef(dragGroupId);
  dragGroupIdRef.current = dragGroupId;
  const dropPlacementRef = useRef<TodoDropPlacement>('before');
  const [dropPlacement, setDropPlacement] = useState<TodoDropPlacement>('before');
  const [addingSubFor, setAddingSubFor] = useState<string | null>(null);
  /** Words in the add fields of the groups, by parent. */
  const [subDrafts, setSubDrafts] = useState<Record<string, string>>({});
  /** A task just added with ⇧ Enter: its row opens its editor on the description. */
  const [editNew, setEditNew] = useState<string | null>(null);
  const clearEditNew = useCallback(() => setEditNew(null), []);
  // A new task that a search or a filter hides must not open its editor later, when it happens to be shown again.
  useEffect(() => {
    if (!editNew) return;
    const t = window.setTimeout(clearEditNew, 1000);
    return () => window.clearTimeout(t);
  }, [clearEditNew, editNew]);
  const addButton = useRef<HTMLButtonElement>(null);
  /** The task added last from the open field: the next one goes behind it, so a run of tasks keeps its order. */
  const lastAdded = useRef<string | null>(null);

  const archivedView = itemsViewMode === 'archived';

  // The full lists. Counts, search, status filter, hide-done and sort all run
  // against these; progressive mounting below only limits what is in the DOM.
  const labelled = labelFilterOn(labelFilter);
  // Narrowed by label or priority: a list with nothing left is left out.
  const narrowed = labelled || priorityFilter.length > 0;
  const matches = useCallback(
    (it: TodoItem) =>
      todoPassesFilters(it, { query: q, status: statusFilter, labels: labelFilter, priorities: priorityFilter, kept: keptIds, labelsById }),
    [labelFilter, priorityFilter, keptIds, labelsById, q, statusFilter],
  );
  const matchedList = useMemo(() => list.filter(matches), [list, matches]);
  const closed = useMemo(() => matchedList.filter((x) => !isTodoOpen(x.status)), [matchedList]);
  const editorVersion = useSyncExternalStore(subscribeTodoEditorBusy, todoEditorBusyVersion);
  // Rows with their groups. Each task is judged by itself; a sub-task whose parent is not shown is a row of its own.
  const units = useMemo(() => {
    const built = buildTodoRows({
      list,
      allItems,
      matches,
      hideDone,
      filtering: q.trim() !== '' || statusFilter !== 'all' || narrowed,
      closedParents,
      focusedId: focusedTaskId,
      isEditing: isTodoEditorBusy,
      sortMode,
    });
    return [...built.active, ...built.closed];
    // editorVersion: a folded group keeps a sub-task that is being edited until that edit ends.
  }, [editorVersion, list, allItems, matches, q, statusFilter, narrowed, hideDone, closedParents, focusedTaskId, sortMode]);
  const unitRows = useMemo(() => units.map(unitRow), [units]);
  const mounted = useProgressiveRows(unitRows, unitIdHolding(units, focusedTaskId), progressive);
  const unitById = useMemo(() => new Map(units.map((u) => [u.item.id, u])), [units]);

  // A focus link to a sub-task of a closed group opens that group for good: the user went there.
  useEffect(() => {
    if (!focusedTaskId || !onParentOpenChange) return;
    const parentId = todoTree(allItems).parentOf.get(focusedTaskId);
    if (parentId && closedParents.has(parentId)) onParentOpenChange(parentId, true);
  }, [focusedTaskId, allItems, closedParents, onParentOpenChange]);

  // Latest values for the stable drag handlers below, so every row gets the
  // same function identities on every render.
  const latest = useRef({ list, allItems, groupId: g.id, actions, onItemDragStart, onItemDragOver, onItemDragEnd });
  latest.current = { list, allItems, groupId: g.id, actions, onItemDragStart, onItemDragOver, onItemDragEnd };
  const handleItemDragStart = useCallback((id: string) => {
    dragItemIdRef.current = id;
    latest.current.onItemDragStart(id);
  }, []);
  const handleItemDragOver = useCallback((targetId: string, placement: TodoDropPlacement) => {
    dropPlacementRef.current = placement;
    setDropPlacement((prev) => (prev === placement ? prev : placement));
    latest.current.onItemDragOver(targetId);
  }, []);
  const handleItemDrop = useCallback((targetId: string, placement: TodoDropPlacement) => {
    const { list: group, allItems: everything, groupId, actions: act, onItemDragEnd: end } = latest.current;
    const sourceId = dragItemIdRef.current;
    if (sourceId && sourceId !== targetId) {
      // Placed in the whole list as it reads with its groups, not in the rows that survived the search / status
      // filter (nor the rows currently mounted): `reorderTodoItem` positions the task among *every* task of the
      // list, so the order handed to it has to describe that same list. Computing against the visible subset
      // resolves "dropped after the last visible row" to "append to the list", which parks the task behind tasks
      // the filter is hiding. Drag is only offered in manual sort mode, where `list` is already in `sortOrder`.
      const drop = todoDropAction(group, everything, sourceId, targetId, placement || dropPlacementRef.current);
      if (drop?.kind === 'reorder') act.reorderTodoItem(sourceId, groupId, drop.beforeId);
      else if (drop && act.setTodoParent) act.setTodoParent([sourceId], drop.parentId, drop.beforeId);
    }
    end();
  }, []);
  const handleItemDragEnd = useCallback(() => {
    dragItemIdRef.current = null;
    latest.current.onItemDragEnd();
  }, []);

  // After "Show more" by button, move focus to the first newly mounted row so a
  // keyboard / screen-reader user continues from the new content, not the button.
  // Only the button sets the target; the scroll sentinel never moves focus.
  // No deps: runs after the commit that follows the click even when that click
  // mounted nothing new (the next row was already kept mounted), so a stale
  // target can never fire on a later, unrelated render.
  const focusAfterLoadRef = useRef<string | null>(null);
  useEffect(() => {
    const id = focusAfterLoadRef.current;
    if (!id) return;
    focusAfterLoadRef.current = null;
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-todo-id]')).find(
      (el) => el.dataset.todoId === id,
    );
    row?.querySelector<HTMLElement>('.todos-row__check')?.focus();
  });
  const loadMoreByButton = useCallback(() => {
    focusAfterLoadRef.current = mounted.head.length < units.length ? units[mounted.head.length]?.item.id ?? null : null;
    mounted.loadMore();
  }, [mounted, units]);
  const toggleParent = useCallback(
    (id: string) => onParentOpenChange?.(id, closedParents.has(id)),
    [closedParents, onParentOpenChange],
  );
  const addSubtask = useCallback(
    (id: string) => {
      onParentOpenChange?.(id, true);
      setAddingSubFor(id);
    },
    [onParentOpenChange],
  );
  const menu = useMemo<TodoRowMenuActions | undefined>(
    () =>
      actions.setTodoParent
        ? {
            onAddSubtask: actions.addSubTodoItem ? addSubtask : undefined,
            onAddExisting: actions.onAddExisting,
            onMoveUnder: actions.onMoveUnder,
            onMakeSeparate: (id) => actions.setTodoParent?.([id], null),
          }
        : undefined,
    [actions, addSubtask],
  );

  useEffect(() => {
    if (!addingOpen) lastAdded.current = null;
  }, [addingOpen]);
  const addTask = (details: boolean) => {
    const id = uuid();
    if (actions.addTodoItem(g.id, draft.trim(), { id }) === false) return;
    // A new task goes to the top; the ones after it follow it.
    const previous = lastAdded.current;
    const { parentOf } = todoTree(allItems);
    const inOrder = allItems.filter((t) => t.groupId === g.id).sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
    const at = previous ? inOrder.findIndex((t) => t.id === previous) : -1;
    if (at >= 0) {
      const next = inOrder.slice(at + 1).find((t) => parentOf.get(t.id) !== previous);
      actions.reorderTodoItem(id, g.id, next?.id ?? null);
    }
    lastAdded.current = id;
    onDraftChange('');
    if (details) {
      setEditNew(id);
      onAddingOpenChange(false);
    }
  };

  if (archivedView && list.length === 0) return null;
  if ((q.trim() || narrowed) && matchedList.length === 0) return null;

  const totalActive = list.filter((x) => isTodoOpen(x.status)).length;
  const totalClosed = list.filter((x) => !isTodoOpen(x.status)).length;
  const sectionOpen = isSectionOpen(sectionOpenMap, g.id);
  const clearable = archivedView ? [] : clearableClosedTodos({ todoItems: allItems }, g.id);
  const isAdding = addingOpen;
  // These two act on the whole list. While a search or a filter hides a task they would change or delete, they wait.
  const markable = archivedView ? [] : allItems.filter((x) => x.groupId === g.id && !x.archived && isTodoOpen(x.status));
  const markHides = markable.some((x) => !matches(x));
  const clearHides = clearable.some((x) => !matches(x));
  const onlyLabels = labelled && !q.trim() && statusFilter === 'all' && priorityFilter.length === 0;
  const hiddenTitle = onlyLabels
    ? t('This acts on the whole list, also on tasks the label filter hides. Clear the filter first.')
    : t('This acts on the whole list, also on tasks the search or filters hide. Clear them first.');

  const peers = allGroupsSorted.filter(
    (p) => !!p.pinned === !!g.pinned && !!p.archived === !!g.archived,
  );
  const myIdx = peers.findIndex((p) => p.id === g.id);
  const canMoveUp = myIdx > 0;
  const canMoveDown = myIdx >= 0 && myIdx < peers.length - 1;

  const dragTree = dragItemId ? todoTree(allItems) : null;
  const renderRow = (it: TodoItem, unit: TodoRowUnit | null) => {
    // Only open rows of a manual-sorted, non-archived list can be dragged.
    const allowDrag = sortMode === 'manual' && !archivedView && isTodoOpen(it.status);
    const isDropTgt = allowDrag && dropItemTargetId === it.id && dragItemId !== it.id;
    const nestable =
      !!unit &&
      !!dragItemId &&
      !!actions.setTodoParent &&
      dragTree?.parentOf.get(dragItemId) !== it.id &&
      subtaskRefusal(allItems, dragItemId, it.id) === null;
    return (
      <TodoTaskRow
        key={it.id}
        item={it}
        groups={allGroupsSorted}
        compact={compact}
        aiEnabled={aiEnabled && !archivedView}
        allowDrag={allowDrag}
        isDragSrc={allowDrag && dragItemId === it.id}
        isDropTgt={isDropTgt}
        dropPlacement={isDropTgt ? dropPlacement : 'before'}
        links={linksByTodo.get(it.id)}
        noteTitleById={noteTitleById}
        noteOptions={noteOptions}
        isFocused={focusedTaskId === it.id}
        attachmentUserId={attachmentUserId}
        level={unit ? 'top' : 'sub'}
        progress={unit?.progress ?? null}
        groupOpen={unit?.open ?? true}
        groupShown={(unit?.children.length ?? 0) > 0}
        onToggleGroup={onParentOpenChange ? toggleParent : undefined}
        parentTag={unit?.parent}
        onOpenParent={unit?.parent ? actions.onOpenTask : undefined}
        menu={menu}
        subtaskCount={unit?.subtasks.length ?? 0}
        nestable={nestable}
        labelsById={labelsById}
        onOpenLabel={actions.onOpenLabel}
        onEditLabels={actions.onEditLabels}
        onAskAI={actions.onAskAI}
        onBreakDown={actions.onBreakDown}
        onOpenLinkedNote={actions.onOpenSourceNote}
        onLinkNote={actions.onLinkNote}
        onUnlinkNote={actions.onUnlinkNote}
        onPatch={actions.updateTodoItem}
        onSaveText={actions.saveTodoText}
        readTodo={actions.readTodo}
        startEditing={editNew === it.id ? 'body' : undefined}
        onEditStarted={clearEditNew}
        onToggle={actions.toggleTodoItem}
        onRemove={actions.removeTodoItem}
        onDragStart={handleItemDragStart}
        onDragOver={handleItemDragOver}
        onDrop={handleItemDrop}
        onDragEnd={handleItemDragEnd}
      />
    );
  };
  /** A row, and under a parent its group: sub-tasks, the "all done" line and the add controls. */
  const renderUnit = (row: { id: string }) => {
    const unit = unitById.get(row.id);
    if (!unit) return [];
    const it = unit.item;
    const adding = addingSubFor === it.id && !archivedView;
    const out = [renderRow(it, unit)];
    if ((unit.subtasks.length > 0 && unit.open) || unit.children.length > 0 || adding) {
      out.push(
        <TodoSubtaskGroup
          key={`sub-${it.id}`}
          parent={it}
          progress={unit.progress}
          rows={unit.children.map((c) => renderRow(c, null))}
          archivedView={archivedView}
          folded={!unit.open}
          adding={adding}
          onAddingChange={(open) => setAddingSubFor(open ? it.id : null)}
          draft={subDrafts[it.id] ?? ''}
          onDraftChange={(next) => setSubDrafts((prev) => ({ ...prev, [it.id]: next }))}
          onAdd={actions.addSubTodoItem}
          onAddExisting={actions.onAddExisting}
          onFinishParent={() => actions.updateTodoItem(it.id, { status: 'done' })}
        />,
      );
    }
    return out;
  };

  return (
    <section
      className={`card todos-section${g.pinned ? ' todos-section--pinned' : ''}${
        g.archived ? ' todos-section--archived' : ''
      }${isDragSrc ? ' todos-section--dragging' : ''}${isDropTgt ? ' todos-section--drop-target' : ''}`}
      data-tone={tone}
      onDragOver={(e) => {
        const sourceId = dragGroupIdRef.current;
        if (!sourceId || sourceId === g.id) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onGroupDropTarget(g.id);
      }}
      onDragLeave={(e) => {
        if (!(e.currentTarget as Node).contains(e.relatedTarget as Node)) {
          onGroupDropTarget(null);
        }
      }}
      onDrop={(e) => {
        const sourceId = dragGroupIdRef.current;
        if (!sourceId || sourceId === g.id) return;
        e.preventDefault();
        actions.reorderTodoGroup(sourceId, g.id);
        onGroupDragEnd();
      }}
    >
      <div className="todos-section__head">
        <button
          type="button"
          className="todos-section__grip"
          draggable
          aria-label={t('Drag {name} to reorder', { name: g.name })}
          title={t('Drag to reorder')}
          onDragStart={(e) => {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/x-todo-group', g.id);
            dragGroupIdRef.current = g.id;
            onGroupDragStart(g.id);
          }}
          onDragEnd={() => {
            dragGroupIdRef.current = null;
            onGroupDragEnd();
          }}
          onClick={(e) => e.preventDefault()}
        >
          <IcGrip size={14} />
        </button>
        <button
          type="button"
          className={`todos-section__toggle${sectionOpen ? '' : ' todos-section__toggle--collapsed'}`}
          title={sectionOpen ? t('Collapse list') : t('Expand list')}
          aria-expanded={sectionOpen}
          aria-label={sectionOpen ? t('Collapse list') : t('Expand list')}
          onClick={() => onSectionOpenChange(g.id, !sectionOpen)}
        >
          <IcChevronDown size={16} className="todos-section__chev" strokeWidth={2.25} />
        </button>
        <span className="notes-list-tile" aria-hidden>
          <IcListFolder size={15} open={sectionOpen} />
        </span>
        <input
          className="todos-section__title"
          defaultValue={g.name}
          key={`gn-${g.id}-${g.name}`}
          aria-label={t('List name')}
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== g.name) actions.updateTodoGroup(g.id, { name: v });
          }}
        />
        <span className="todos-section__counts" title={t('Open · Total')}>
          {totalActive}
          <span className="muted"> / {totalActive + totalClosed}</span>
          {g.priority ? (
            <span
              className={`pill todos-section__prio todos-section__prio--${g.priority}`}
              style={{ marginLeft: 8 }}
              title={t('List priority: {priority}', { priority: rawValueText(g.priority) })}
            >
              {rawValueText(g.priority)}
            </span>
          ) : null}
          {g.archived ? <span className="pill" style={{ marginLeft: 8 }}>{t('archived')}</span> : null}
          <AssistantListTag listId={g.id} />
        </span>
        <button
          type="button"
          className={`todos-section__pin${g.pinned ? ' todos-section__pin--on' : ''}`}
          title={g.pinned ? t('Unpin list') : t('Pin to top')}
          aria-label={g.pinned ? t('Unpin list') : t('Pin to top')}
          aria-pressed={!!g.pinned}
          onClick={() => actions.updateTodoGroup(g.id, { pinned: !g.pinned })}
        >
          <IcStar size={16} />
        </button>
        {!archivedView ? (
        <button
          ref={addButton}
          type="button"
          className={`todos-section__add${isAdding ? ' todos-section__add--active' : ''}`}
          title={t('Add task')}
          aria-label={t('Add task to {name}', { name: g.name })}
          aria-expanded={isAdding}
          onClick={(e) => {
            e.stopPropagation();
            prefetchRichTextEditor();
            onSectionOpenChange(g.id, true);
            onAddingOpenChange(!isAdding);
          }}
        >
          <IcPlus size={18} strokeWidth={2.5} />
        </button>
        ) : null}
        <details className="todos-section__menu">
          <summary className="todos-section__menu-btn" aria-label={t('List options')} title={t('List options')}>
            <span aria-hidden>⋯</span>
          </summary>
          <div className="todos-section__menu-panel">
            <button type="button" className="todos-section__menu-item" disabled={!canMoveUp} onClick={() => actions.moveTodoGroup(g.id, 'up')}>
              {t('Move up')}
            </button>
            <button type="button" className="todos-section__menu-item" disabled={!canMoveDown} onClick={() => actions.moveTodoGroup(g.id, 'down')}>
              {t('Move down')}
            </button>
            <button type="button" className="todos-section__menu-item" onClick={() => actions.updateTodoGroup(g.id, { pinned: !g.pinned })}>
              {g.pinned ? t('Unpin') : t('Pin to top')}
            </button>
            <button type="button" className="todos-section__menu-item" onClick={() => actions.updateTodoGroup(g.id, { archived: !g.archived })}>
              {g.archived ? t('Unarchive') : tc('action', 'Archive')}
            </button>
            <div className="todos-section__menu-sep" />
            <div className="todos-section__menu-row">
              <span className="muted small">{t('List priority')}</span>
              <select
                className="input"
                value={g.priority ?? ''}
                onChange={(e) =>
                  actions.updateTodoGroupPriority(g.id, (e.target.value || undefined) as Priority | undefined)
                }
                aria-label={t('List priority')}
                title={t('List priority')}
              >
                <option value="">{t('None')}</option>
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="todos-section__menu-sep" />
            {!archivedView ? (
            <>
            <button
              type="button"
              className="todos-section__menu-item"
              disabled={markHides || totalActive === 0}
              title={markHides ? hiddenTitle : undefined}
              onClick={async () => {
                if (
                  await confirm({
                    title: t('Mark all complete in “{name}”?', { name: g.name }),
                    description: t('Every open task in this list will be marked as done.'),
                    confirmLabel: t('Mark all complete'),
                  })
                ) {
                  actions.markAllCompleteInGroup(g.id);
                }
              }}
            >
              {t('Mark all complete')}
            </button>
            <button
              type="button"
              className="todos-section__menu-item"
              disabled={clearHides || clearable.length === 0}
              title={clearHides ? hiddenTitle : t('Removes the done and cancelled tasks from this list')}
              onClick={async () => {
                if (await confirm(clearClosedQuestion(g.name, clearable, allItems, g.id))) {
                  actions.clearCompletedInGroup(g.id, clearable.map((x) => x.id));
                }
              }}
            >
              {t('Clear closed ({n})', { n: clearable.length })}
            </button>
            </>
            ) : null}
            {totalGroupCount > 1 ? (
              <>
                <div className="todos-section__menu-sep" />
                <button
                  type="button"
                  className="todos-section__menu-item todos-section__menu-item--danger"
                  onClick={async () => {
                    if (
                      await confirm({
                        title: t('Delete “{title}”?', { title: g.name }),
                        description: t('Its tasks will be moved to another list.'),
                        confirmLabel: t('Delete list'),
                        danger: true,
                      })
                    ) {
                      actions.removeTodoGroup(g.id);
                    }
                  }}
                >
                  {t('Delete list')}
                </button>
              </>
            ) : null}
          </div>
        </details>
      </div>

      {sectionOpen ? (
        <>
          {isAdding && !archivedView ? (
            <TodoAddField
              level="top"
              value={draft}
              onChange={onDraftChange}
              onAdd={addTask}
              onClose={() => {
                onAddingOpenChange(false);
                addButton.current?.focus();
              }}
              label={t('New task in {name}', { name: g.name })}
              placeholder={t('New task')}
            />
          ) : null}

          {units.length === 0 ? (
            <p className="todos-section__empty">
              {q.trim()
                ? t('No matching tasks in this list.')
                : statusFilter !== 'all'
                  ? t('No tasks match this status filter.')
                  : hideDone && closed.length > 0
                    ? tn(closed.length, '{n} closed task hidden.', '{n} closed tasks hidden.')
                  : archivedView
                    ? t('No archived tasks in this list.')
                    : t('No tasks in this list.')}
            </p>
          ) : (
            <ul className="todos-list">
              {/* One keyed array, so a row that moves between the slice and the
                  kept-mounted tail keeps its DOM node (and its drafts). */}
              {[
                ...mounted.head.flatMap(renderUnit),
                ...(mounted.hidden > 0
                  ? [
                      <TodoRowsLoadMore
                        key="__more__"
                        hidden={mounted.hidden}
                        step={mounted.step}
                        onLoadMore={mounted.loadMore}
                        onActivate={loadMoreByButton}
                      />,
                    ]
                  : []),
                ...mounted.extras.flatMap(renderUnit),
              ]}
            </ul>
          )}
        </>
      ) : null}
      <span hidden>{idx}</span>
    </section>
  );
}
