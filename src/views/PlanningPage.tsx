import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useAppDataActions, useAppDataSelector } from '../AppDataContext';
import { axesRestorePatches } from '../features/planning/axesUndo';
import type { PlanningCardHandlers } from '../features/planning/PlanningMatrix';
import type { PlanningTodoPatch } from '../features/planning/PlanningTodoPreviewDialog';
import { addToPlanningHub, placeAllInPlanning } from '../features/planning/planningMutations';
import { capturePlanningFields, planningRestorePatches } from '../features/planning/planningUndo';
import { useAccount } from '../AccountContext';
import { hasUsableConnection } from '../lib/ai/connections';
import { addTaskForPerson, assignTaskToPerson, delegateOptions } from '../lib/ai/delegates';
import { linkedNotesFor } from '../lib/ai/linkedNotes';
import { useFeatures } from '../lib/features';
import { useToast } from '../components/ui/Toast';
import {
  setTodoStatus as setTodoStatusFn,
  setTodoStatusWithSubtasks as setTodoStatusWithSubtasksFn,
  updateTodoItem as updateTodoItemFn,
} from '../core/actions';
import { PlanningTreeContext, planningTreeInfo } from '../features/planning/planningTree';
import { useFinishSubtasksAsk } from '../features/todos/useTodoSubtaskFlows';
import { IcPlus, IcTarget } from '../components/icons';
import {
  AddToPlanningModal,
  PlanningFocusStrip,
  PlanningMatrixBoard,
  PlanningTodoPreviewDialog,
  usePlanningFocusDayRollover,
} from '../features/planning';
import {
  canToggleFocusToday,
  filterFocusTodayItems,
  filterPlanningCandidates,
  filterPlanningHubItems,
  PLANNING_FOCUS_MAX,
  PLANNING_QUADRANT_META,
  PLANNING_UNSORTED_META,
  planningPlacementPatches,
  planningPatchForRemoveFromHub,
  planningQuadrantFromItem,
  type PlanningQuadrant,
} from '../lib/planningMatrix';
import { isTodoOpen, todoSubtasksBeside, todoTree, type AppData, type TodoStatus } from '../model';

/** Closes a task and its still open sub-tasks; every task that closed leaves Planning, as a single close does. */
function closeWithSubtasks(data: AppData, id: string, status: TodoStatus): AppData {
  const item = data.todoItems.find((t) => t.id === id);
  if (!item) return data;
  const closing = [item, ...todoSubtasksBeside(data.todoItems, item).filter((t) => isTodoOpen(t.status))].map((t) => t.id);
  let out = setTodoStatusWithSubtasksFn(data, id, status);
  for (const t of closing) out = updateTodoItemFn(out, t, { planFocusToday: false, planInHub: false });
  return out;
}

const AIEisenhowerDialog = lazy(() =>
  import('../components/AIEisenhowerDialog').then((m) => ({ default: m.AIEisenhowerDialog })),
);

export function PlanningPage() {
  const toast = useToast();
  const { user } = useAccount();
  const { update, updateTodoItem, getLatestSnapshot, addItem, addSubTodoItem } = useAppDataActions();
  const { askFinish, dialog: finishDialog } = useFinishSubtasksAsk();
  const { features } = useFeatures();
  const aiSettings = useAppDataSelector((d) => d.aiSettings);
  const aiEnabled = features.ai && hasUsableConnection(aiSettings);
  const [classifyOpen, setClassifyOpen] = useState(false);
  const { todoItems, todoGroups } = useAppDataSelector(
    (d) => ({ todoItems: d.todoItems, todoGroups: d.todoGroups }),
    (a, b) => a.todoItems === b.todoItems && a.todoGroups === b.todoGroups,
  );
  const { people, teams } = useAppDataSelector(
    (d) => ({ people: d.people, teams: d.teams }),
    (a, b) => a.people === b.people && a.teams === b.teams,
  );
  const delegates = useMemo(() => delegateOptions(people, teams), [people, teams]);
  const [addOpen, setAddOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const previewItem = useMemo(
    () => (previewId ? todoItems.find((t) => t.id === previewId) ?? null : null),
    [previewId, todoItems],
  );

  useEffect(() => {
    if (previewId && !previewItem) setPreviewId(null);
  }, [previewId, previewItem]);

  usePlanningFocusDayRollover();

  const hubItems = useMemo(() => filterPlanningHubItems(todoItems), [todoItems]);
  const focusItems = useMemo(() => filterFocusTodayItems(todoItems), [todoItems]);
  const candidates = useMemo(() => filterPlanningCandidates(todoItems), [todoItems]);
  const focusIds = useMemo(() => new Set(focusItems.map((x) => x.id)), [focusItems]);
  const unsortedItems = useMemo(() => hubItems.filter((i) => planningQuadrantFromItem(i) === 'unsorted'), [hubItems]);

  const quadrantTitle = (q: PlanningQuadrant) =>
    q === 'unsorted' ? PLANNING_UNSORTED_META.title : PLANNING_QUADRANT_META.find((m) => m.id === q)?.title ?? q;

  /**
   * One planning board change in one save, with Undo for a while afterwards.
   * Undo restores only the planning fields, and only on tasks nobody moved since.
   */
  const applyPlanningChange = useCallback(
    (ids: string[], mutate: (data: AppData) => AppData, title: string | null) => {
      if (ids.length === 0) return;
      const before = capturePlanningFields(getLatestSnapshot().todoItems, ids);
      const applied = update(mutate);
      if (!applied) {
        toast.showWarning('Could not update planning', 'Saving is temporarily blocked.');
        return;
      }
      if (!title) return;
      const after = capturePlanningFields(getLatestSnapshot().todoItems, ids);
      toast.show({
        kind: 'success',
        title,
        durationMs: 8_000,
        action: {
          label: 'Undo',
          onClick: () => {
            const { restore, skipped } = planningRestorePatches(getLatestSnapshot().todoItems, before, after);
            if (restore.length > 0) {
              update((data) => {
                let next = data;
                for (const r of restore) next = updateTodoItemFn(next, r.id, r.patch);
                return next;
              });
            }
            if (skipped > 0) {
              toast.showWarning('Some tasks were left as they are', `${skipped} changed since, so Undo did not touch them.`);
            }
          },
        },
      });
    },
    [getLatestSnapshot, toast, update],
  );

  const placeItem = useCallback(
    (itemId: string, quadrant: PlanningQuadrant, index: number) => {
      const item = hubItems.find((x) => x.id === itemId);
      if (!item) return;
      const patches = planningPlacementPatches(hubItems, itemId, quadrant, index);
      if (patches.length === 0) return;
      const changedQuadrant = planningQuadrantFromItem(item) !== quadrant;
      applyPlanningChange(
        patches.map((p) => p.id),
        (data) => placeAllInPlanning(data, [itemId], quadrant, index),
        changedQuadrant ? `Moved to ${quadrantTitle(quadrant)}` : null,
      );
    },
    [applyPlanningChange, hubItems],
  );

  const moveMany = useCallback(
    (ids: string[], quadrant: PlanningQuadrant) => {
      const moving = ids.filter((id) => {
        const item = hubItems.find((x) => x.id === id);
        return item && planningQuadrantFromItem(item) !== quadrant;
      });
      if (moving.length === 0) return;
      const touched = new Set(moving);
      for (const item of hubItems) if (planningQuadrantFromItem(item) === quadrant) touched.add(item.id);
      applyPlanningChange(
        [...touched],
        (data) => placeAllInPlanning(data, moving, quadrant),
        `${moving.length === 1 ? 'Moved' : `Moved ${moving.length} tasks`} to ${quadrantTitle(quadrant)}`,
      );
    },
    [applyPlanningChange, hubItems],
  );

  const removeMany = useCallback(
    (ids: string[]) => {
      if (ids.length === 0) return;
      applyPlanningChange(
        ids,
        (data) => {
          let next = data;
          for (const id of ids) next = updateTodoItemFn(next, id, planningPatchForRemoveFromHub());
          return next;
        },
        ids.length === 1 ? 'Removed from Planning' : `Removed ${ids.length} tasks from Planning`,
      );
    },
    [applyPlanningChange],
  );

  const addManyToHub = useCallback(
    (ids: string[], quadrant: PlanningQuadrant = 'unsorted') => {
      if (ids.length === 0) return;
      let addedCount = 0;
      const applied = update((data) => {
        const result = addToPlanningHub(data, ids, quadrant);
        addedCount = result.added;
        return result.data;
      });
      if (!applied) {
        toast.showWarning('Could not update planning', 'Saving is temporarily blocked.');
        return;
      }
      if (addedCount === 0) return;
      setAddOpen(false);
      const where = quadrant === 'unsorted' ? 'planning hub' : quadrantTitle(quadrant);
      toast.showSuccess(addedCount === 1 ? `Added to ${where}` : `Added ${addedCount} tasks to ${where}`);
    },
    [toast, update],
  );

  const removeFromHub = useCallback((itemId: string) => removeMany([itemId]), [removeMany]);

  const toggleFocus = useCallback(
    (itemId: string) => {
      const item = todoItems.find((x) => x.id === itemId);
      if (!item?.planInHub) return;
      const focused = item.planFocusToday === true;
      if (!canToggleFocusToday(focusItems.length, focused)) {
        toast.showWarning(
          'Today focus is full',
          `Unstar a task first (max ${PLANNING_FOCUS_MAX}).`,
        );
        return;
      }
      updateTodoItem(itemId, { planFocusToday: focused ? false : true });
    },
    [focusItems.length, todoItems, toast, updateTodoItem],
  );

  const clearTodayFocus = useCallback(() => {
    let cleared = 0;
    const applied = update((data) => {
      let next = data;
      cleared = 0;
      for (const item of data.todoItems) {
        if (item.planFocusToday === true) {
          next = updateTodoItemFn(next, item.id, { planFocusToday: false });
          cleared += 1;
        }
      }
      return cleared > 0 ? next : data;
    });
    if (applied && cleared > 0) {
      toast.showSuccess('Cleared today focus');
    }
  }, [toast, update]);

  const toggleComplete = useCallback(
    async (itemId: string) => {
      const item = todoItems.find((x) => x.id === itemId);
      if (!item) return;
      const next: TodoStatus = isTodoOpen(item.status) ? 'done' : 'todo';
      const answer = next === 'done' ? await askFinish(itemId, next) : 'none';
      if (answer === null) return;
      if (answer === 'all') {
        update((data) => closeWithSubtasks(data, itemId, next));
        return;
      }
      update((data) => {
        let out = setTodoStatusFn(data, itemId, next);
        if (next === 'done') {
          out = updateTodoItemFn(out, itemId, { planFocusToday: false, planInHub: false });
        }
        return out;
      });
    },
    [askFinish, todoItems, update],
  );

  /**
   * Writes the importance and urgency of the accepted rows in one update, then offers Undo for a
   * while. Only those two settings change; Undo puts them back only for tasks not moved since.
   */
  const applyClassification = useCallback(
    (assign: Array<{ id: string; important: boolean; urgent: boolean }>): boolean => {
      const previous: Record<string, { planImportant?: boolean; planUrgent?: boolean }> = {};
      for (const a of assign) {
        const t = todoItems.find((x) => x.id === a.id);
        if (t) previous[a.id] = { planImportant: t.planImportant, planUrgent: t.planUrgent };
      }
      const applied = update((data) => {
        let next = data;
        for (const a of assign) next = updateTodoItemFn(next, a.id, { planImportant: a.important, planUrgent: a.urgent });
        return next;
      });
      if (!applied) return false;
      toast.show({
        kind: 'success',
        title: `${assign.length} ${assign.length === 1 ? 'task' : 'tasks'} classified`,
        description: 'Only importance and urgency were set.',
        durationMs: 10_000,
        action: {
          label: 'Undo',
          onClick: () => {
            const { restore, skipped } = axesRestorePatches(getLatestSnapshot().todoItems, assign, previous);
            if (restore.length > 0) {
              update((data) => {
                let next = data;
                for (const r of restore) next = updateTodoItemFn(next, r.id, r.patch);
                return next;
              });
            }
            if (skipped > 0) {
              toast.showWarning('Some tasks were left as they are', `${skipped} moved since, so Undo did not touch them.`);
            }
          },
        },
      });
      return true;
    },
    [getLatestSnapshot, toast, todoItems, update],
  );

  const setItemStatus = useCallback(
    async (itemId: string, status: TodoStatus) => {
      const answer = await askFinish(itemId, status);
      if (answer === null) return;
      if (answer === 'all') {
        update((data) => closeWithSubtasks(data, itemId, status));
        return;
      }
      update((data) => {
        let out = setTodoStatusFn(data, itemId, status);
        if (status === 'done' || status === 'cancelled') {
          out = updateTodoItemFn(out, itemId, { planFocusToday: false, planInHub: false });
        }
        return out;
      });
    },
    [askFinish, update],
  );

  const renameItem = useCallback(
    (itemId: string, title: string) => {
      if (!updateTodoItem(itemId, { title })) toast.showWarning('Could not rename', 'Saving is temporarily blocked.');
    },
    [toast, updateTodoItem],
  );

  const delegateItem = useCallback(
    (itemId: string, personId: string) => {
      const item = todoItems.find((x) => x.id === itemId);
      const person = delegates.find((d) => d.id === personId);
      if (!item || !person) return;
      const result = assignTaskToPerson(getLatestSnapshot(), addItem, personId, item.title);
      if (result === 'exists') {
        toast.showInfo(`Already in ${person.name}'s tasks`, 'Nothing was added. Their open task has the same title.');
        return;
      }
      if (result === 'failed') {
        toast.showWarning('Could not assign', `${person.name} is no longer on your teams, or saving is blocked.`);
        return;
      }
      toast.show({
        kind: 'success',
        title: `Added to ${person.name}'s tasks`,
        description: 'Your to-do stays as it is.',
        durationMs: 8_000,
        action: { label: 'Remove from Planning', onClick: () => removeMany([itemId]) },
      });
    },
    [addItem, delegates, getLatestSnapshot, removeMany, todoItems, toast],
  );

  const saveEdit = useCallback(
    (itemId: string, patch: PlanningTodoPatch, options?: { withSubtasks: boolean }): boolean => {
      const leaves = patch.status === 'done' || patch.status === 'cancelled';
      const ok = update((data) => {
        if (leaves && options?.withSubtasks && patch.status) {
          const { status, ...rest } = patch;
          return closeWithSubtasks(updateTodoItemFn(data, itemId, rest), itemId, status);
        }
        let out = updateTodoItemFn(data, itemId, patch);
        if (leaves) out = updateTodoItemFn(out, itemId, { planFocusToday: false, planInHub: false });
        return out;
      });
      if (!ok) toast.showWarning('Could not save', 'Saving is temporarily blocked.');
      return ok;
    },
    [toast, update],
  );

  const treeInfo = useMemo(() => planningTreeInfo(todoItems, [...hubItems, ...focusItems]), [todoItems, hubItems, focusItems]);
  const previewTree = useMemo(() => {
    if (!previewItem) return null;
    const parentId = todoTree(todoItems).parentOf.get(previewItem.id);
    const parent = parentId ? todoItems.find((t) => t.id === parentId) : undefined;
    return parent ? { parent } : { subtasks: todoSubtasksBeside(todoItems, previewItem) };
  }, [previewItem, todoItems]);
  const addSubtaskToPreview = useCallback(
    (title: string) => {
      if (!previewId) return;
      if (addSubTodoItem(previewId, title) === null) toast.showWarning('Could not add', 'Saving is temporarily blocked.');
    },
    [addSubTodoItem, previewId, toast],
  );

  const cardHandlers = useMemo<PlanningCardHandlers>(
    () => ({
      onToggleFocus: toggleFocus,
      onRemoveFromHub: removeFromHub,
      onToggleComplete: toggleComplete,
      onStatusChange: setItemStatus,
      onMove: (id, quadrant) => moveMany([id], quadrant),
      onPreview: setPreviewId,
      onRename: renameItem,
      onDelegate: delegates.length > 0 ? delegateItem : undefined,
    }),
    [delegateItem, delegates.length, moveMany, removeFromHub, renameItem, setItemStatus, toggleComplete, toggleFocus],
  );

  return (
    <div className="page page--wide planning-page">
      <header className="page-head planning-page__head">
        <div className="planning-page__head-main">
          <div className="planning-page__title-row">
            <span className="planning-page__icon" aria-hidden>
              <IcTarget size={22} />
            </span>
            <div>
              <h1 className="planning-page__title">Planning</h1>
              <p className="planning-page__lead muted">
                Personal Eisenhower matrix — separate from team to-do lists. Import open tasks,
                classify by importance and urgency, pin up to {PLANNING_FOCUS_MAX} for today.
              </p>
            </div>
          </div>
        </div>
        <button
          type="button"
          className="btn btn--primary planning-page__add-btn"
          title={
            candidates.length === 0
              ? 'All open to-dos are already in Planning — create or reopen a task in To-dos'
              : 'Add open to-dos to the planning hub'
          }
          onClick={() => setAddOpen(true)}
        >
          <IcPlus size={16} />
          <span>Add from to-dos</span>
        </button>
      </header>

      <PlanningTreeContext.Provider value={treeInfo}>
      <div className="planning-page__body">
        <PlanningMatrixBoard
          hubItems={hubItems}
          groups={todoGroups}
          focusIds={focusIds}
          handlers={cardHandlers}
          onPlace={placeItem}
          onMoveMany={moveMany}
          onRemoveMany={removeMany}
          delegates={delegates}
          onClassifyWithAi={aiEnabled ? () => setClassifyOpen(true) : undefined}
          aiNeedsSetup={features.ai && !aiEnabled}
          userId={user?.id ?? ''}
          focusPanel={
            <PlanningFocusStrip
              items={focusItems}
              onToggleFocus={toggleFocus}
              onStatusChange={setItemStatus}
              onPreview={setPreviewId}
              onClearFocus={clearTodayFocus}
            />
          }
        />
      </div>
      </PlanningTreeContext.Provider>
      {finishDialog}

      {classifyOpen ? (
        <Suspense fallback={null}>
          <AIEisenhowerDialog
            open
            onClose={() => setClassifyOpen(false)}
            tasks={unsortedItems}
            groups={todoGroups}
            onApply={applyClassification}
            delegates={delegates}
            notesFor={(taskId) => linkedNotesFor(getLatestSnapshot(), taskId)}
            onDelegate={(personId, title) => addTaskForPerson(getLatestSnapshot(), addItem, personId, title)}
          />
        </Suspense>
      ) : null}

      {addOpen ? (
        <AddToPlanningModal
          candidates={candidates}
          allItems={todoItems}
          groups={todoGroups}
          onAddMany={addManyToHub}
          onClose={() => setAddOpen(false)}
        />
      ) : null}

      {previewItem ? (
        <PlanningTodoPreviewDialog
          key={previewItem.id}
          item={previewItem}
          groups={todoGroups}
          attachmentUserId={user?.id ?? 'anonymous'}
          onSave={(patch, options) => saveEdit(previewItem.id, patch, options)}
          onClose={() => setPreviewId(null)}
          parent={previewTree?.parent}
          subtasks={previewTree?.subtasks}
          onSubtaskStatus={setItemStatus}
          onAddSubtask={previewItem.archived === true ? undefined : addSubtaskToPreview}
          onOpenTask={setPreviewId}
        />
      ) : null}
    </div>
  );
}
