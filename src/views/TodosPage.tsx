import { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAccount } from '../AccountContext';
import { useAppDataActions, useAppDataSelector, usePersistStatus } from '../AppDataContext';
import { useToast } from '../components/ui/Toast';
import {
  legacyBodyPlainText,
  prefetchRichTextEditor,
  sortGroups,
  TodoListSection,
  TodosFilteredEmptyHint,
  TodosArchivedEmptyHint,
  TodosNoLabelMatchHint,
  TodosGroupDropTail,
  TodosNoListsHint,
  TodosPageHeader,
  TodosToolbar,
  todoBodyPatchFromFields,
  buildItemsByGroup,
  todoPassesFilters,
  filterTodoItemsForView,
  useTodoFocus,
  useTodoPagePreferences,
} from '../features/todos';
import { useTodoSubtaskFlows } from '../features/todos/useTodoSubtaskFlows';
import { RecordLabelPicker } from '../features/labels/RecordLabels';
import { useKeptWhileFiltered, useLabelFilter } from '../features/labels/useLabelFilter';
import { labelFilterOn, labelsForNewRecord } from '../features/labels/labelFilterModel';
import { NO_PRIORITY_FILTER, passesPriorityFilter, priorityForNewTask, type PriorityFilter } from '../features/todos/priorityFilter';
import { updateTodoItem as patchTodoIn } from '../core/actions';
import { useLabelActions, useLabels } from '../features/labels/useLabels';
import { changeLabels } from '../core/actions/labels';
import { uuid } from '../lib/uuid';
import { todoTree } from '../model';
import { noteDisplayTitle } from '../features/notes/noteDisplay';
import { noteLinkOptions } from '../features/todos/todoNoteLinks';
import { listTones } from '../lib/listTones';
import { indexLinksByTodo } from '../lib/noteTodoLinks';
import { stepsForTopInsert } from '../lib/ai/breakdownTasks';
import { bodyRestorePatch } from '../features/todos/bodyUndo';
import { appendChecklistToBodyFields, appendPlainTextToBodyFields } from '../lib/richTextBody';
import { hasUsableConnection } from '../lib/ai/connections';
import { aiIntentFromSearch } from '../lib/ai/entryPoints';
import { toLocalDatetimeValue } from '../lib/datetime';
import { useFeatures } from '../lib/features';
import { t, tn } from '../lib/i18n';
import type { Note, TodoItem } from '../model';

const AIAssistantDialog = lazy(() =>
  import('../components/AIAssistantDialog').then((m) => ({ default: m.AIAssistantDialog })),
);
const AITaskExtractorDialog = lazy(() =>
  import('../components/AITaskExtractorDialog').then((m) => ({ default: m.AITaskExtractorDialog })),
);
const AIBreakDownDialog = lazy(() =>
  import('../components/AIBreakDownDialog').then((m) => ({ default: m.AIBreakDownDialog })),
);

export function TodosPage() {
  const { user } = useAccount();
  const userId = user?.id ?? '';
  const toast = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const {
    addTodoGroup,
    removeTodoGroup,
    addTodoItem,
    updateTodoItem,
    getLatestSnapshot,
    reorderTodoItem,
    addSubTodoItem,
    updateTodoGroupPriority,
    updateTodoGroup,
    moveTodoGroup,
    reorderTodoGroup,
    clearCompletedInGroup,
    markAllCompleteInGroup,
    linkNoteTodo,
    unlinkNoteTodo,
    update,
  } = useAppDataActions();
  const workspace = useAppDataSelector(
    (d) => ({
      todoGroups: d.todoGroups,
      todoItems: d.todoItems,
      notes: d.notes,
      noteTodoLinks: d.noteTodoLinks,
      aiSettings: d.aiSettings,
    }),
    (a, b) =>
      a.todoGroups === b.todoGroups &&
      a.todoItems === b.todoItems &&
      a.notes === b.notes &&
      a.noteTodoLinks === b.noteTodoLinks &&
      a.aiSettings === b.aiSettings,
  );

  const [newGroupName, setNewGroupName] = useState('');
  const [newListOpen, setNewListOpen] = useState(false);
  const [draftByGroup, setDraftByGroup] = useState<Record<string, string>>({});
  const [addingGroupId, setAddingGroupId] = useState<string | null>(null);
  const [compact, setCompact] = useState(false);
  const [dragGroupId, setDragGroupId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [dragItemId, setDragItemId] = useState<string | null>(null);
  const [dropItemTargetId, setDropItemTargetId] = useState<string | null>(null);
  const [aiTask, setAiTask] = useState<TodoItem | null>(null);
  const [breakTask, setBreakTask] = useState<TodoItem | null>(null);
  const [extractorOpen, setExtractorOpen] = useState(false);
  const { labels, byId: labelsById } = useLabels();
  const labelFilter = useLabelFilter(labelsById);
  const [priorityFilter, setPriorityFilter] = useState<PriorityFilter>(NO_PRIORITY_FILTER);
  // Tasks made under the label or priority filter that it had no single answer for: kept in sight until it changes.
  const narrowing = useMemo(() => ({ labels: labelFilter.value, priorities: priorityFilter }), [labelFilter.value, priorityFilter]);
  const { kept: keptIds, keep: keepTask } = useKeptWhileFiltered(narrowing);
  const { open: openLabel } = useLabelActions();
  const [labelsFor, setLabelsFor] = useState<{ todoIds: string[]; anchor: { current: HTMLElement | null }; near: HTMLElement[] } | null>(null);

  const prefs = useTodoPagePreferences(userId);
  const {
    closedParents,
    setParentOpen,
    pruneClosedParents,
    sectionOpenMap,
    setSectionOpenMap,
    search,
    setSearch,
    showArchived,
    setShowArchived,
    itemViewMode,
    setItemViewMode,
    hideDone,
    setHideDone,
    sortMode,
    setSortMode,
    statusFilter,
    setStatusFilter,
    filtersOpen,
    setFiltersOpen,
  } = prefs;

  const { features: appFeatures } = useFeatures();
  const aiEnabled = appFeatures.ai && hasUsableConnection(workspace.aiSettings);

  const { set: setLabelFilter, clear: clearLabelFilter, matches: matchesLabels, value: labelFilterValue } = labelFilter;
  const clearNarrowing = useCallback(() => {
    clearLabelFilter();
    setPriorityFilter(NO_PRIORITY_FILTER);
  }, [clearLabelFilter]);
  // The tasks it makes have no labels and priorities of their own choosing, so with those filters on they would not be seen.
  const openExtractor = useCallback(() => {
    clearNarrowing();
    setExtractorOpen(true);
  }, [clearNarrowing]);
  // What is added while the page is narrowed by label or priority stays in sight: it gets what the filter asks for when
  // that is one clear answer, and is kept in sight otherwise (or when that write is refused). Never an excluded label.
  const labelNew = useCallback(
    (id: string) => {
      const labels = labelFilterOn(labelFilterValue) ? labelsForNewRecord(labelFilterValue) : [];
      const priority = priorityForNewTask(priorityFilter);
      const add = labels ?? [];
      const set = priority?.priority;
      let kept = labels === null || priority === null;
      if (add.length > 0 || set) {
        const saved = update((d) => {
          const labelled = add.length > 0 ? changeLabels(d, { todoIds: [id] }, { add }) : d;
          return set ? patchTodoIn(labelled, id, { priority: set }) : labelled;
        });
        if (!saved) kept = true;
      }
      if (kept) keepTask(id);
    },
    [labelFilterValue, priorityFilter, keepTask, update],
  );
  const revealLabels = useCallback(
    (target: TodoItem) => {
      if (keptIds.has(target.id)) return;
      if (!matchesLabels(target)) clearLabelFilter();
      if (!passesPriorityFilter(target, priorityFilter)) setPriorityFilter(NO_PRIORITY_FILTER);
    },
    [keptIds, matchesLabels, clearLabelFilter, priorityFilter],
  );
  const editLabels = useCallback((id: string, anchor: HTMLElement | null) => {
    // Where focus goes when the filter hides the row meanwhile: the rows after it, else the ones before it, nearest first.
    const titles = [...document.querySelectorAll<HTMLElement>('.todos-row__title')];
    const next = titles.findIndex((el) => !!anchor && !!(anchor.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
    const from = next < 0 ? titles.length : next;
    setLabelsFor({ todoIds: [id], anchor: { current: anchor }, near: [...titles.slice(from), ...titles.slice(0, from).reverse()] });
  }, []);

  // ⌘K "AI: Extract tasks from notes" arrives as /todos?ai=extract: open the extractor, then
  // drop the parameter so a reload or the back button does not reopen it.
  const aiIntent = aiIntentFromSearch(location.search);
  useEffect(() => {
    if (!aiIntent) return;
    if (aiIntent === 'extract' && aiEnabled) openExtractor();
    navigate(location.pathname, { replace: true });
  }, [aiIntent, aiEnabled, navigate, location.pathname, openExtractor]);
  const allGroupsSorted = useMemo(() => sortGroups(workspace.todoGroups), [workspace.todoGroups]);
  const { actions: subtaskFlows, dialogs: subtaskDialogs } = useTodoSubtaskFlows(allGroupsSorted, labelNew);

  // Closed groups of tasks that are gone are forgotten, but only from a loaded workspace: an empty one while loading
  // would forget them all.
  const { ready } = usePersistStatus();
  useEffect(() => {
    if (ready) pruneClosedParents(new Set(workspace.todoItems.map((t) => t.id)));
  }, [ready, workspace.todoItems, pruneClosedParents]);
  const archivedItemCount = useMemo(
    () => workspace.todoItems.filter((it) => it.archived === true).length,
    [workspace.todoItems],
  );
  const visibleTodoItems = useMemo(
    () => filterTodoItemsForView(workspace.todoItems, itemViewMode),
    [workspace.todoItems, itemViewMode],
  );
  const visibleGroups = useMemo(() => {
    if (itemViewMode === 'archived') {
      const groupIds = new Set(visibleTodoItems.map((it) => it.groupId));
      return allGroupsSorted.filter((g) => groupIds.has(g.id));
    }
    return allGroupsSorted.filter((g) => showArchived || !g.archived);
  }, [allGroupsSorted, itemViewMode, showArchived, visibleTodoItems]);

  useEffect(() => {
    prefetchRichTextEditor();
  }, []);

  const noteTitleById = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of workspace.notes) {
      if (n?.id) m.set(n.id, noteDisplayTitle(n));
    }
    return m;
  }, [workspace.notes]);

  const noteOptions = useMemo(() => noteLinkOptions(noteTitleById), [noteTitleById]);
  const linksByTodo = useMemo(() => indexLinksByTodo(workspace.noteTodoLinks), [workspace.noteTodoLinks]);

  // Stable identity: it is handed to every row, which is memoized.
  const openSourceNote = useCallback(
    (noteId: string) => {
      navigate(`/notes?focus=${encodeURIComponent(noteId)}`);
    },
    [navigate],
  );
  // The input stays on `search` (instant); the filtering runs on the deferred
  // value so a keystroke never waits for the list. Same matching, just later.
  const deferredSearch = useDeferredValue(search);

  const focusedTaskId = useTodoFocus(
    location.search,
    location.pathname,
    navigate,
    workspace.todoItems,
    workspace.todoGroups,
    statusFilter,
    hideDone,
    showArchived,
    itemViewMode,
    {
      setSearch,
      setStatusFilter,
      setHideDone,
      setShowArchived,
      setItemViewMode,
      setSectionOpenMap,
      revealLabels,
    },
  );

  const itemsByGroup = useMemo(
    () => buildItemsByGroup(workspace.todoGroups, visibleTodoItems, sortMode),
    [workspace.todoGroups, visibleTodoItems, sortMode],
  );
  const tones = useMemo(() => listTones(allGroupsSorted), [allGroupsSorted]);

  const openTask = useCallback((id: string) => navigate(`/todos?focus=${encodeURIComponent(id)}`), [navigate]);
  // The label or priority filter alone empties the page: without them something would show.
  const nothingNarrowed = useMemo((): 'label' | 'priority' | 'both' | null => {
    const byLabel = labelFilter.on;
    const byPriority = priorityFilter.length > 0;
    if (!byLabel && !byPriority) return null;
    const shown = new Set(visibleGroups.map((g) => g.id));
    const passes = (narrow: boolean) =>
      visibleTodoItems.some(
        (it) =>
          shown.has(it.groupId) &&
          todoPassesFilters(it, {
            query: deferredSearch,
            status: statusFilter,
            labelsById,
            ...(narrow ? { labels: labelFilterValue, priorities: priorityFilter, kept: keptIds } : {}),
          }),
      );
    if (passes(true) || !passes(false)) return null;
    return byLabel && byPriority ? 'both' : byLabel ? 'label' : 'priority';
  }, [labelFilter.on, priorityFilter, visibleGroups, visibleTodoItems, labelFilterValue, keptIds, deferredSearch, labelsById, statusFilter]);

  const listActions = useMemo(
    () => ({
      addTodoItem: (groupId: string, title: string, extra: { id?: string } = {}) => {
        const id = extra.id ?? uuid();
        if (addTodoItem(groupId, title, { ...extra, id }) === false) return false;
        labelNew(id);
      },
      updateTodoItem: subtaskFlows.patch,
      saveTodoText: subtaskFlows.saveText,
      readTodo: subtaskFlows.read,
      toggleTodoItem: subtaskFlows.toggle,
      removeTodoItem: subtaskFlows.remove,
      reorderTodoItem,
      setTodoParent: subtaskFlows.setTodoParent,
      addSubTodoItem: subtaskFlows.addSub,
      onMoveUnder: subtaskFlows.openMoveUnder,
      onAddExisting: subtaskFlows.openAddExisting,
      onOpenTask: openTask,
      updateTodoGroup,
      updateTodoGroupPriority,
      moveTodoGroup,
      removeTodoGroup,
      clearCompletedInGroup,
      markAllCompleteInGroup,
      reorderTodoGroup,
      onOpenSourceNote: openSourceNote,
      onLinkNote: linkNoteTodo,
      onUnlinkNote: unlinkNoteTodo,
      onAskAI: setAiTask,
      onBreakDown: setBreakTask,
      onOpenLabel: openLabel,
      onEditLabels: editLabels,
    }),
    [
      labelNew,
      openLabel,
      editLabels,
      addTodoItem,
      subtaskFlows,
      openTask,
      reorderTodoItem,
      updateTodoGroup,
      updateTodoGroupPriority,
      moveTodoGroup,
      removeTodoGroup,
      clearCompletedInGroup,
      markAllCompleteInGroup,
      reorderTodoGroup,
      openSourceNote,
      linkNoteTodo,
      unlinkNoteTodo,
    ],
  );

  /**
   * After an AI change appended to a task's details, offer Undo for a while. It puts the details
   * back as they were, and only if the task has not been edited since.
   */
  const offerBodyUndo = (
    title: string,
    description: string,
    taskId: string,
    applied: Parameters<typeof bodyRestorePatch>[1],
    previous: Parameters<typeof bodyRestorePatch>[2],
  ) => {
    toast.show({
      kind: 'success',
      title,
      description,
      durationMs: 10_000,
      action: {
        label: t('Undo'),
        onClick: () => {
          const current = getLatestSnapshot().todoItems.find((t) => t.id === taskId);
          const restore = bodyRestorePatch(current, applied, previous);
          if (!restore.ok) {
            toast.showWarning(
              t('Not undone'),
              restore.reason === 'changed'
                ? t('The task was edited since, so its details were left as they are.')
                : t('The task no longer exists.'),
            );
            return;
          }
          if (updateTodoItem(taskId, restore.patch) === false) {
            toast.showWarning(t('Not undone'), t('Saving is temporarily blocked. Try again in a moment.'));
          }
        },
      },
    });
  };

  return (
    <div className="page page--wide todos-route">
      <TodosPageHeader
        newListOpen={newListOpen}
        onToggleNewList={() => setNewListOpen((o) => !o)}
        compact={compact}
        onToggleCompact={() => setCompact((c) => !c)}
        newGroupName={newGroupName}
        onNewGroupNameChange={setNewGroupName}
        onCreateList={(name) => {
          // A new list is empty, so a label or priority filter would hide it.
          clearNarrowing();
          addTodoGroup(name);
          setNewGroupName('');
          setNewListOpen(false);
        }}
        onCancelNewList={() => {
          setNewGroupName('');
          setNewListOpen(false);
        }}
      />

      <TodosToolbar
        itemViewMode={itemViewMode}
        onItemViewModeChange={setItemViewMode}
        archivedCount={archivedItemCount}
        search={search}
        onSearchChange={setSearch}
        sortMode={sortMode}
        onSortModeChange={setSortMode}
        statusFilter={statusFilter}
        onStatusFilterChange={setStatusFilter}
        hideDone={hideDone}
        onHideDoneChange={setHideDone}
        showArchived={showArchived}
        onShowArchivedChange={setShowArchived}
        filtersOpen={filtersOpen}
        onFiltersOpenChange={setFiltersOpen}
        aiEnabled={aiEnabled}
        onOpenExtractor={openExtractor}
        labels={labels}
        labelsById={labelsById}
        labelFilter={labelFilterValue}
        onLabelFilterChange={setLabelFilter}
        priorityFilter={priorityFilter}
        onPriorityFilterChange={setPriorityFilter}
      />

      {nothingNarrowed ? <TodosNoLabelMatchHint by={nothingNarrowed} onClear={clearNarrowing} /> : null}

      {itemViewMode === 'archived' && archivedItemCount === 0 ? <TodosArchivedEmptyHint /> : null}

      {itemViewMode === 'active' && visibleGroups.length === 0 && allGroupsSorted.length > 0 ? (
        <TodosFilteredEmptyHint
          allGroupsSorted={allGroupsSorted}
          todoItems={workspace.todoItems}
          showArchived={showArchived}
          onShowArchived={() => setShowArchived(true)}
        />
      ) : null}

      {visibleGroups.map((g, idx) => (
        <TodoListSection
          key={g.id}
          group={g}
          sectionIndex={idx}
          list={itemsByGroup.get(g.id) ?? []}
          allItems={workspace.todoItems}
          closedParents={closedParents}
          onParentOpenChange={setParentOpen}
          searchQuery={deferredSearch}
          statusFilter={statusFilter}
          hideDone={hideDone}
          itemsViewMode={itemViewMode}
          sortMode={sortMode}
          compact={compact}
          aiEnabled={aiEnabled}
          focusedTaskId={focusedTaskId}
          sectionOpenMap={sectionOpenMap}
          onSectionOpenChange={(groupId, open) =>
            setSectionOpenMap((prev) => ({ ...prev, [groupId]: open }))
          }
          draft={draftByGroup[g.id] ?? ''}
          onDraftChange={(next) => setDraftByGroup((prev) => ({ ...prev, [g.id]: next }))}
          addingOpen={addingGroupId === g.id}
          onAddingOpenChange={(open) => setAddingGroupId(open ? g.id : null)}
          allGroupsSorted={allGroupsSorted}
          tone={tones.get(g.id)}
          noteTitleById={noteTitleById}
          noteOptions={noteOptions}
          linksByTodo={linksByTodo}
          attachmentUserId={user?.id ?? 'anonymous'}
          labelsById={labelsById}
          labelFilter={labelFilterValue}
          priorityFilter={priorityFilter}
          keptIds={keptIds}
          totalGroupCount={workspace.todoGroups.length}
          isGroupDragSrc={dragGroupId === g.id}
          isGroupDropTgt={dropTargetId === g.id && dragGroupId !== null && dragGroupId !== g.id}
          dragGroupId={dragGroupId}
          onGroupDragStart={setDragGroupId}
          onGroupDragEnd={() => {
            setDragGroupId(null);
            setDropTargetId(null);
          }}
          onGroupDropTarget={setDropTargetId}
          dragItemId={dragItemId}
          dropItemTargetId={dropItemTargetId}
          onItemDragStart={setDragItemId}
          onItemDragOver={setDropItemTargetId}
          onItemDragEnd={() => {
            setDragItemId(null);
            setDropItemTargetId(null);
          }}
          actions={listActions}
        />
      ))}

      {itemViewMode === 'active' ? (
      <TodosGroupDropTail
        active={!!dragGroupId}
        isDropTarget={dropTargetId === '__end__'}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (dropTargetId !== '__end__') setDropTargetId('__end__');
        }}
        onDragLeave={() => {
          if (dropTargetId === '__end__') setDropTargetId(null);
        }}
        onDrop={(e) => {
          if (!dragGroupId) return;
          e.preventDefault();
          reorderTodoGroup(dragGroupId, null);
          setDragGroupId(null);
          setDropTargetId(null);
        }}
      />
      ) : null}

      {allGroupsSorted.length === 0 ? <TodosNoListsHint /> : null}
      {subtaskDialogs}
      {labelsFor ? (
        <RecordLabelPicker
          key={labelsFor.todoIds[0]}
          targets={labelsFor}
          anchor={labelsFor.anchor}
          onClose={(restore) => {
            setLabelsFor(null);
            if (!restore) return;
            // Its row is gone when the filter hides it by now.
            const back = [labelsFor.anchor.current, ...labelsFor.near].find((el) => el?.isConnected) ?? document.querySelector<HTMLElement>('.todos-toolbar__search');
            back?.focus({ preventScroll: true });
          }}
        />
      ) : null}

      {aiTask || extractorOpen || breakTask ? (
        <Suspense fallback={null}>
          {aiTask ? (
            <AIAssistantDialog
              open={!!aiTask}
              onClose={() => setAiTask(null)}
              task={{
                title: aiTask.title,
                body: legacyBodyPlainText(aiTask) || undefined,
              }}
              context={{
                listName: workspace.todoGroups.find((g) => g.id === aiTask.groupId)?.name,
                dueAt: aiTask.dueAt ? toLocalDatetimeValue(aiTask.dueAt).slice(0, 10) || undefined : undefined,
                priority: aiTask.priority,
                linkedNoteTitle: linkedNoteTitle(workspace.notes, aiTask.sourceNoteId),
              }}
              onAppendToBody={(markdown) => {
                // Append to the task as it is now, not as it was when the dialog opened.
                const latest = getLatestSnapshot().todoItems.find((t) => t.id === aiTask.id);
                if (!latest) return false;
                const applied = appendPlainTextToBodyFields(latest, markdown);
                const saved = updateTodoItem(aiTask.id, todoBodyPatchFromFields(applied));
                if (saved === false) return false;
                offerBodyUndo(
                  t('Saved to task notes'),
                  t('The assistant\u2019s reply was appended to this task\u2019s details.'),
                  aiTask.id,
                  applied,
                  latest,
                );
                setAiTask(null);
                return true;
              }}
            />
          ) : null}
          {breakTask ? (
            <AIBreakDownDialog
              open
              onClose={() => setBreakTask(null)}
              task={{ title: breakTask.title, body: legacyBodyPlainText(breakTask) || undefined }}
              context={{
                listName: workspace.todoGroups.find((g) => g.id === breakTask.groupId)?.name,
                dueAt: breakTask.dueAt ? toLocalDatetimeValue(breakTask.dueAt).slice(0, 10) || undefined : undefined,
                priority: breakTask.priority,
                linkedNoteTitle: linkedNoteTitle(workspace.notes, breakTask.sourceNoteId),
              }}
              onAppendChecklist={(titles) => {
                // Append to the task as it is now, not as it was when the dialog opened.
                const latest = getLatestSnapshot().todoItems.find((t) => t.id === breakTask.id);
                if (!latest) return false;
                const applied = appendChecklistToBodyFields(latest, titles);
                const saved = updateTodoItem(breakTask.id, todoBodyPatchFromFields(applied));
                if (saved === false) return false;
                offerBodyUndo(
                  t('Checklist added'),
                  t('The steps were added to this task\u2019s details.'),
                  breakTask.id,
                  applied,
                  latest,
                );
                return true;
              }}
              onCreateSubtasks={
                breakTask.archived === true || todoTree(workspace.todoItems).parentOf.has(breakTask.id)
                  ? undefined
                  : (steps) => {
                      // Sub-tasks go in last among the parent's, so first to last keeps the order.
                      let created = 0;
                      for (const step of steps) {
                        const note = step.detail?.trim();
                        const id = addSubTodoItem(
                          breakTask.id,
                          step.title,
                          note ? { body: note, bodyFormat: 'markdown', bodyPlainText: note } : undefined,
                        );
                        if (id === null) return created > 0 ? { created } : false;
                        labelNew(id);
                        created += 1;
                      }
                      setParentOpen(breakTask.id, true);
                      toast.showSuccess(
                        tn(steps.length, '{n} sub-task added', '{n} sub-tasks added'),
                        t('They are under “{title}”.', { title: breakTask.title }),
                      );
                      return true;
                    }
              }
              onCreateTasks={(steps) => {
                // New tasks go to the top of the list, so add them last to first to keep the order.
                let created = 0;
                for (const step of stepsForTopInsert(steps)) {
                  const note = step.detail?.trim();
                  const id = uuid();
                  const added = addTodoItem(breakTask.groupId, step.title, {
                    id,
                    ...(note ? { body: note, bodyFormat: 'markdown' as const, bodyPlainText: note } : {}),
                  });
                  if (added === false) return created > 0 ? { created } : false;
                  labelNew(id);
                  created += 1;
                }
                toast.showSuccess(
                  tn(steps.length, '{n} task created', '{n} tasks created'),
                  t('They are in the same list as the original task.'),
                );
                return true;
              }}
            />
          ) : null}
          {extractorOpen ? (
            <AITaskExtractorDialog
              open={extractorOpen}
              onClose={() => setExtractorOpen(false)}
              defaultGroupId={visibleGroups[0]?.id}
            />
          ) : null}
        </Suspense>
      ) : null}
    </div>
  );
}

/** Title of the note a task came from, for the AI context. A locked note's title is never sent. */
function linkedNoteTitle(notes: Note[], noteId: string | undefined): string | undefined {
  const note = noteId ? notes.find((n) => n.id === noteId) : undefined;
  return note && !note.locked ? noteDisplayTitle(note) : undefined;
}
