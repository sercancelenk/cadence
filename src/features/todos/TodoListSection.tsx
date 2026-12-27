import { FormEvent, lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { clearableClosedTodos } from '../../core/actions';
import { IcChevronDown, IcGrip, IcListFolder, IcPlus, IcStar } from '../../components/icons';
import type { ListTone } from '../../lib/listTones';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import type { EntityLinkPickerOption } from '../../components/ui/EntityLinkPicker';
import { richTextPayloadToBodyFields } from '../../lib/richTextBody';
import { PRIORITY_OPTIONS, isTodoOpen, subtaskRefusal, todoTree } from '../../model';
import type { NoteTodoLink, Priority, TodoGroup, TodoItem } from '../../model';
import { isTodoEditorBusy, subscribeTodoEditorBusy, todoEditorBusyVersion } from '../../lib/todoEditorBusy';
import { AssistantListTag } from '../agentAccess/AssistantListTag';
import { prefetchRichTextEditor } from './prefetchRichTextEditor';
import { emptyInlineAddDraft, todoBodyPatchFromFields, type InlineAddDraft } from './todoBody';
import { matchesStatusFilter, isSectionOpen, type SortMode, type StatusFilter, type TodoItemViewMode } from './todoPreferences';
import { todoMatchesSearchQuery } from './sortTodoItemsByGroup';
import { TodoTaskRow, type TodoDropPlacement, type TodoRowPatch } from './TodoTaskRow';
import { TodoSubtaskGroup } from './TodoSubtaskGroup';
import { buildTodoRows, unitIdHolding, type TodoRowUnit } from './todoListRows';
import { todoDropAction } from './todoDrop';
import type { TodoRowMenuActions } from './TodoRowMenu';
import { TodoRowsLoadMore } from './TodoRowsLoadMore';
import { DEFAULT_PROGRESSIVE, useProgressiveRows, type ProgressiveConfig } from './useProgressiveRows';

const RichTextEditor = lazy(() =>
  import('../../components/ui/RichTextEditor').then((m) => ({ default: m.RichTextEditor })),
);

export type TodoListSectionCallbacks = {
  addTodoItem: (
    groupId: string,
    title: string,
    extra?: { body?: string; bodyFormat?: TodoItem['bodyFormat']; bodyPlainText?: string },
  ) => void;
  updateTodoItem: (id: string, patch: TodoRowPatch) => void;
  toggleTodoItem: (id: string) => void;
  removeTodoItem: (id: string) => void;
  reorderTodoItem: (itemId: string, groupId: string, beforeItemId: string | null) => void;
  updateTodoGroup: (id: string, patch: Partial<Pick<TodoGroup, 'name' | 'pinned' | 'archived'>>) => void;
  updateTodoGroupPriority: (id: string, priority: Priority | undefined) => void;
  moveTodoGroup: (id: string, dir: 'up' | 'down') => void;
  removeTodoGroup: (id: string) => void;
  clearCompletedInGroup: (groupId: string) => void;
  markAllCompleteInGroup: (groupId: string) => void;
  reorderTodoGroup: (sourceId: string, targetId: string | null) => void;
  onOpenSourceNote: (noteId: string) => void;
  onLinkNote: (noteId: string, todoId: string) => void;
  onUnlinkNote: (noteId: string, todoId: string) => void;
  onAskAI: (item: TodoItem) => void;
  onBreakDown: (item: TodoItem) => void;
  /** Makes tasks sub-tasks of `parentId`, or separate with null; `beforeId` then places the task as a reorder does. */
  setTodoParent?: (ids: string[], parentId: string | null, beforeId?: string | null) => void;
  addSubTodoItem?: (parentId: string, title: string) => void;
  onMoveUnder?: (id: string) => void;
  onAddExisting?: (id: string) => void;
  /** Goes to a task (the "↳ parent" tag). */
  onOpenTask?: (id: string) => void;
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
  draft: InlineAddDraft;
  onDraftChange: (draft: InlineAddDraft) => void;
  addingOpen: boolean;
  onAddingOpenChange: (open: boolean) => void;
  allGroupsSorted: TodoGroup[];
  /** Menu tone (tokens.css) of the list: its icon, its tasks' rings and their list tag. */
  tone?: ListTone;
  groupById: Map<string, TodoGroup>;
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
  let description = `${n} done or cancelled ${n === 1 ? 'task' : 'tasks'} will be removed from this list`;
  if (subs > 0) description += `, ${subs} of them ${subs === 1 ? 'a sub-task' : 'sub-tasks'}`;
  description += ". This can't be undone.";
  if (kept > 0) {
    description += ` ${kept} closed ${kept === 1 ? 'task stays' : 'tasks stay'} because ${kept === 1 ? 'it has' : 'they have'} open sub-tasks.`;
  }
  return { title: `Clear closed tasks in “${listName}”?`, description, confirmLabel: 'Clear closed', danger: true };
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
    groupById,
    noteTitleById,
    noteOptions,
    linksByTodo,
    allItems = list,
    closedParents = NO_CLOSED,
    onParentOpenChange,
    progressive = DEFAULT_PROGRESSIVE,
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

  const archivedView = itemsViewMode === 'archived';

  // The full lists. Counts, search, status filter, hide-done and sort all run
  // against these; progressive mounting below only limits what is in the DOM.
  const matchedList = useMemo(
    () => list.filter((it) => todoMatchesSearchQuery(it, q) && matchesStatusFilter(it.status, statusFilter)),
    [list, q, statusFilter],
  );
  const closed = useMemo(() => matchedList.filter((x) => !isTodoOpen(x.status)), [matchedList]);
  const editorVersion = useSyncExternalStore(subscribeTodoEditorBusy, todoEditorBusyVersion);
  // Rows with their groups. Each task is judged by itself; a sub-task whose parent is not shown is a row of its own.
  const units = useMemo(() => {
    const built = buildTodoRows({
      list,
      allItems,
      matches: (it) => todoMatchesSearchQuery(it, q) && matchesStatusFilter(it.status, statusFilter),
      hideDone,
      filtering: q.trim() !== '' || statusFilter !== 'all',
      closedParents,
      focusedId: focusedTaskId,
      isEditing: isTodoEditorBusy,
      sortMode,
    });
    return [...built.active, ...built.closed];
    // editorVersion: a folded group keeps a sub-task that is being edited until that edit ends.
  }, [editorVersion, list, allItems, q, statusFilter, hideDone, closedParents, focusedTaskId, sortMode]);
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

  if (archivedView && list.length === 0) return null;
  if (q.trim() && matchedList.length === 0) return null;

  const totalActive = list.filter((x) => isTodoOpen(x.status)).length;
  const totalClosed = list.filter((x) => !isTodoOpen(x.status)).length;
  const sectionOpen = isSectionOpen(sectionOpenMap, g.id);
  const clearable = archivedView ? [] : clearableClosedTodos({ todoItems: allItems }, g.id);
  const isAdding = addingOpen;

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
        group={groupById.get(it.groupId) ?? g}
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
        onToggleGroup={onParentOpenChange ? toggleParent : undefined}
        parentTag={unit?.parent}
        onOpenParent={unit?.parent ? actions.onOpenTask : undefined}
        menu={menu}
        subtaskCount={unit?.subtasks.length ?? 0}
        nestable={nestable}
        onAskAI={actions.onAskAI}
        onBreakDown={actions.onBreakDown}
        onOpenLinkedNote={actions.onOpenSourceNote}
        onLinkNote={actions.onLinkNote}
        onUnlinkNote={actions.onUnlinkNote}
        onPatch={actions.updateTodoItem}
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
          aria-label={`Drag ${g.name} to reorder`}
          title="Drag to reorder"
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
          title={sectionOpen ? 'Collapse list' : 'Expand list'}
          aria-expanded={sectionOpen}
          aria-label={sectionOpen ? 'Collapse list' : 'Expand list'}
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
          aria-label="List name"
          onBlur={(e) => {
            const v = e.target.value.trim();
            if (v && v !== g.name) actions.updateTodoGroup(g.id, { name: v });
          }}
        />
        <span className="todos-section__counts" title="Open · Total">
          {totalActive}
          <span className="muted"> / {totalActive + totalClosed}</span>
          {g.priority ? (
            <span
              className={`pill todos-section__prio todos-section__prio--${g.priority}`}
              style={{ marginLeft: 8 }}
              title={`List priority: ${g.priority}`}
            >
              {g.priority}
            </span>
          ) : null}
          {g.archived ? <span className="pill" style={{ marginLeft: 8 }}>archived</span> : null}
          <AssistantListTag listId={g.id} />
        </span>
        <button
          type="button"
          className={`todos-section__pin${g.pinned ? ' todos-section__pin--on' : ''}`}
          title={g.pinned ? 'Unpin list' : 'Pin to top'}
          aria-label={g.pinned ? 'Unpin list' : 'Pin to top'}
          aria-pressed={!!g.pinned}
          onClick={() => actions.updateTodoGroup(g.id, { pinned: !g.pinned })}
        >
          <IcStar size={16} />
        </button>
        {!archivedView ? (
        <button
          type="button"
          className={`todos-section__add${isAdding ? ' todos-section__add--active' : ''}`}
          title="Add task"
          aria-label={`Add task to ${g.name}`}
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
          <summary className="todos-section__menu-btn" aria-label="List options" title="List options">
            <span aria-hidden>⋯</span>
          </summary>
          <div className="todos-section__menu-panel">
            <button type="button" className="todos-section__menu-item" disabled={!canMoveUp} onClick={() => actions.moveTodoGroup(g.id, 'up')}>
              Move up
            </button>
            <button type="button" className="todos-section__menu-item" disabled={!canMoveDown} onClick={() => actions.moveTodoGroup(g.id, 'down')}>
              Move down
            </button>
            <button type="button" className="todos-section__menu-item" onClick={() => actions.updateTodoGroup(g.id, { pinned: !g.pinned })}>
              {g.pinned ? 'Unpin' : 'Pin to top'}
            </button>
            <button type="button" className="todos-section__menu-item" onClick={() => actions.updateTodoGroup(g.id, { archived: !g.archived })}>
              {g.archived ? 'Unarchive' : 'Archive'}
            </button>
            <div className="todos-section__menu-sep" />
            <div className="todos-section__menu-row">
              <span className="muted small">List priority</span>
              <select
                className="input"
                value={g.priority ?? ''}
                onChange={(e) =>
                  actions.updateTodoGroupPriority(g.id, (e.target.value || undefined) as Priority | undefined)
                }
                aria-label="List priority"
                title="List priority"
              >
                <option value="">None</option>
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
              disabled={totalActive === 0}
              onClick={async () => {
                if (
                  await confirm({
                    title: `Mark all complete in “${g.name}”?`,
                    description: 'Every open task in this list will be marked as done.',
                    confirmLabel: 'Mark all complete',
                  })
                ) {
                  actions.markAllCompleteInGroup(g.id);
                }
              }}
            >
              Mark all complete
            </button>
            <button
              type="button"
              className="todos-section__menu-item"
              disabled={clearable.length === 0}
              title="Removes the done and cancelled tasks from this list"
              onClick={async () => {
                if (await confirm(clearClosedQuestion(g.name, clearable, allItems, g.id))) {
                  actions.clearCompletedInGroup(g.id);
                }
              }}
            >
              Clear closed ({clearable.length})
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
                        title: `Delete “${g.name}”?`,
                        description: 'Its tasks will be moved to another list.',
                        confirmLabel: 'Delete list',
                        danger: true,
                      })
                    ) {
                      actions.removeTodoGroup(g.id);
                    }
                  }}
                >
                  Delete list
                </button>
              </>
            ) : null}
          </div>
        </details>
      </div>

      {sectionOpen ? (
        <>
          {isAdding && !archivedView ? (
            <form
              className="todos-add-inline todos-add-inline--multi"
              aria-label="New task"
              onSubmit={(e: FormEvent) => {
                e.preventDefault();
                const title = draft.title.trim();
                if (!title) {
                  onAddingOpenChange(false);
                  return;
                }
                const bodyPatch = todoBodyPatchFromFields(draft.body);
                actions.addTodoItem(
                  g.id,
                  title,
                  bodyPatch.body
                    ? {
                        body: bodyPatch.body,
                        bodyFormat: bodyPatch.bodyFormat,
                        bodyPlainText: bodyPatch.bodyPlainText,
                      }
                    : undefined,
                );
                onDraftChange(emptyInlineAddDraft());
                onAddingOpenChange(false);
              }}
            >
              <div className="todos-add-inline__header">
                <span className="todos-add-inline__heading">New task</span>
                <div className="todos-add-inline__actions todos-add-inline__actions--top">
                  <button
                    type="button"
                    className="todos-add-inline__cancel"
                    onClick={() => onAddingOpenChange(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="todos-add-inline__submit">
                    Add task
                  </button>
                </div>
              </div>
              <div className="todos-add-inline__body" role="region" aria-label="New task">
                <input
                  className="todos-row__title-input todos-add-inline__title"
                  value={draft.title}
                  onChange={(e) => onDraftChange({ ...draft, title: e.target.value })}
                  placeholder="Task title"
                  aria-label="New task title"
                  autoFocus
                />
                <Suspense fallback={<div className="todos-row__details-loading muted small">Loading editor…</div>}>
                  <RichTextEditor
                    value={draft.body.body}
                    valueFormat={draft.body.bodyFormat ?? 'auto'}
                    onChange={(payload) =>
                      onDraftChange({ ...draft, body: richTextPayloadToBodyFields(payload) })
                    }
                    placeholder="Details (optional)"
                    minHeight={140}
                    attachmentScope={{ documentKind: 'todo', documentId: `new-${g.id}` }}
                    attachmentUserId={attachmentUserId}
                  />
                </Suspense>
              </div>
              <div className="todos-add-inline__actions todos-add-inline__actions--bottom">
                <button type="button" className="todos-add-inline__cancel" onClick={() => onAddingOpenChange(false)}>
                  Cancel
                </button>
                <button type="submit" className="todos-add-inline__submit">
                  Add task
                </button>
              </div>
            </form>
          ) : null}

          {units.length === 0 ? (
            <p className="todos-section__empty">
              {q.trim()
                ? 'No matching tasks in this list.'
                : statusFilter !== 'all'
                  ? 'No tasks match this status filter.'
                  : hideDone && closed.length > 0
                    ? `${closed.length} closed task${closed.length === 1 ? '' : 's'} hidden.`
                  : archivedView
                    ? 'No archived tasks in this list.'
                    : 'No tasks in this list.'}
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
