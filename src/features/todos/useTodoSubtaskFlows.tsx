import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAppDataActions } from '../../AppDataContext';
import { useToast } from '../../components/ui/Toast';
import { t, tn } from '../../lib/i18n';
import {
  isTodoOpen,
  subtaskRefusal,
  todoSubtasksBeside,
  todoTree,
  type TodoGroup,
  type TodoItem,
  type TodoStatus,
} from '../../model';
import {
  AddExistingTasksDialog,
  DeleteParentDialog,
  FinishSubtasksDialog,
  MoveUnderDialog,
  type DeleteChoice,
  type FinishChoice,
  type TaskChoice,
} from './TodoSubtaskDialogs';
import type { TodoRowPatch } from './TodoTaskRow';

/** 'none': the task has no open sub-task, nothing to ask. null: the user backed out. */
export type FinishAnswer = FinishChoice | 'none' | null;

const closing = (status: TodoStatus | undefined): status is 'done' | 'cancelled' => status === 'done' || status === 'cancelled';

/**
 * Asks once, before a parent is closed while some of its sub-tasks are open, whether those go too. Shared by the
 * To-dos rows and Planning. Render `dialog`.
 */
export function useFinishSubtasksAsk() {
  const { getLatestSnapshot } = useAppDataActions();
  const [request, setRequest] = useState<{
    title: string;
    open: number;
    status: 'done' | 'cancelled';
    resolve: (a: FinishAnswer) => void;
  } | null>(null);

  const askFinish = useCallback(
    (id: string, status: TodoStatus): Promise<FinishAnswer> => {
      const items = getLatestSnapshot().todoItems;
      const item = items.find((t) => t.id === id);
      if (!item || !closing(status) || !isTodoOpen(item.status)) return Promise.resolve('none');
      const open = todoSubtasksBeside(items, item).filter((t) => isTodoOpen(t.status)).length;
      if (open === 0) return Promise.resolve('none');
      return new Promise((resolve) => setRequest({ title: item.title, open, status, resolve }));
    },
    [getLatestSnapshot],
  );

  const dialog = request ? (
    <FinishSubtasksDialog
      title={request.title}
      openCount={request.open}
      status={request.status}
      onChoose={(choice) => {
        setRequest(null);
        request.resolve(choice);
      }}
    />
  ) : null;
  return { askFinish, dialog };
}


/** Everything the To-dos page does with sub-tasks, its questions and its Undo toasts. Render `dialogs`. */
export function useTodoSubtaskFlows(groups: readonly TodoGroup[], onSubAdded?: (id: string) => void) {
  const toast = useToast();
  const {
    getLatestSnapshot,
    updateTodoItem,
    toggleTodoItem,
    reorderTodoItem,
    setTodoStatusWithSubtasks,
    setTodoParent: setParent,
    restoreTodoPlaces,
    removeTodoItems,
    restoreTodoItems,
    addSubTodoItem,
  } = useAppDataActions();
  const { askFinish, dialog: finishDialog } = useFinishSubtasksAsk();
  const [deleting, setDeleting] = useState<{ item: TodoItem; subtasks: readonly TodoItem[] } | null>(null);
  const [picking, setPicking] = useState<{ kind: 'under' | 'existing'; id: string } | null>(null);
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const listName = useCallback((id: string) => groupsRef.current.find((g) => g.id === id)?.name ?? t('another list'), []);
  const blocked = useCallback(() => toast.showWarning(t('Not saved'), t('Saving is temporarily blocked. Try again in a moment.')), [toast]);

  const toggle = useCallback(
    async (id: string) => {
      const item = getLatestSnapshot().todoItems.find((t) => t.id === id);
      if (!item) return;
      if (!isTodoOpen(item.status)) {
        toggleTodoItem(id);
        return;
      }
      const answer = await askFinish(id, 'done');
      if (answer === 'all') setTodoStatusWithSubtasks(id, 'done');
      else if (answer) toggleTodoItem(id);
    },
    [askFinish, getLatestSnapshot, setTodoStatusWithSubtasks, toggleTodoItem],
  );

  const patch = useCallback(
    async (id: string, change: TodoRowPatch) => {
      if (!closing(change.status)) {
        const items = getLatestSnapshot().todoItems;
        const item = items.find((t) => t.id === id);
        const going = change.archived === true && item && item.archived !== true ? todoSubtasksBeside(items, item).length : 0;
        if (!updateTodoItem(id, change)) {
          blocked();
          return;
        }
        // Sub-tasks go to the archive with their parent; Undo brings back exactly those.
        if (going > 0 && item) {
          toast.show({
            kind: 'success',
            title: tn(going, 'Archived “{title}” and {n} sub-task', 'Archived “{title}” and {n} sub-tasks', { title: item.title }),
            durationMs: 8_000,
            action: { label: t('Undo'), onClick: () => updateTodoItem(id, { archived: false }) || blocked() },
          });
        }
        return;
      }
      const answer = await askFinish(id, change.status);
      if (answer === null) return;
      if (answer === 'all') {
        const { status, ...rest } = change;
        setTodoStatusWithSubtasks(id, status);
        if (Object.keys(rest).length > 0) updateTodoItem(id, rest);
        return;
      }
      updateTodoItem(id, change);
    },
    [askFinish, blocked, getLatestSnapshot, setTodoStatusWithSubtasks, toast, updateTodoItem],
  );

  const read = useCallback((id: string) => getLatestSnapshot().todoItems.find((t) => t.id === id), [getLatestSnapshot]);

  /**
   * Words typed in a row's editor. False when they did not reach the task (saving is blocked, or the task is gone):
   * the editor then keeps them. `quiet`: a flush in the background, not the user's own save.
   */
  const saveText = useCallback(
    (id: string, change: TodoRowPatch, quiet: boolean): boolean => {
      if (!getLatestSnapshot().todoItems.some((t) => t.id === id)) return false;
      if (updateTodoItem(id, change)) return true;
      if (!quiet) blocked();
      return false;
    },
    [blocked, getLatestSnapshot, updateTodoItem],
  );

  /** A task without sub-tasks goes at once, with Undo (its row asked twice already); a parent asks first, in a dialog. */
  const remove = useCallback(
    (id: string) => {
      const items = getLatestSnapshot().todoItems;
      const item = items.find((t) => t.id === id);
      if (!item) return;
      const subtasks = todoSubtasksBeside(items, item);
      if (subtasks.length === 0) {
        const removed = removeTodoItems([id]);
        if (!removed) {
          blocked();
          return;
        }
        toast.show({
          kind: 'success',
          // No title: the toast can still be up when the lock screen comes.
          title: t('Task deleted'),
          durationMs: 8_000,
          action: { label: t('Undo'), onClick: () => restoreTodoItems(removed) || blocked() },
        });
      }
      else setDeleting({ item, subtasks });
    },
    [blocked, getLatestSnapshot, removeTodoItems, restoreTodoItems, toast],
  );

  const finishDelete = (choice: DeleteChoice | null) => {
    const asked = deleting;
    setDeleting(null);
    if (!asked || !choice) return;
    // Exactly the ids the question named, never sub-tasks that came after it was asked.
    const ids = choice === 'all' ? [asked.item.id, ...asked.subtasks.map((t) => t.id)] : [asked.item.id];
    const removed = removeTodoItems(ids);
    if (!removed) {
      blocked();
      return;
    }
    const n = removed.items.length - 1;
    toast.show({
      kind: 'success',
      title:
        choice === 'all'
          ? tn(n, 'Deleted “{title}” and {n} sub-task', 'Deleted “{title}” and {n} sub-tasks', { title: asked.item.title })
          : t('Deleted “{title}”', { title: asked.item.title }),
      description:
        choice === 'all'
          ? undefined
          : tn(asked.subtasks.length, 'Its sub-task stay as separate tasks.', 'Its sub-tasks stay as separate tasks.'),
      durationMs: 10_000,
      action: {
        label: t('Undo'),
        onClick: () => {
          if (!restoreTodoItems(removed)) blocked();
        },
      },
    });
  };

  const setTodoParent = useCallback(
    (ids: string[], parentId: string | null, beforeId?: string | null) => {
      const before = getLatestSnapshot().todoItems;
      const lists = new Map(before.filter((t) => ids.includes(t.id)).map((t) => [t.id, t.groupId]));
      const move = setParent(ids, parentId);
      if (!move) {
        if (ids.length > 0) toast.showWarning(t('Not moved'), t('The task could not be moved there.'));
        return;
      }
      if (beforeId !== undefined && move.after.length === 1) {
        reorderTodoItem(move.after[0]!.id, move.after[0]!.groupId, beforeId);
      }
      const after = getLatestSnapshot().todoItems;
      const parent = parentId ? after.find((t) => t.id === parentId) : undefined;
      const changedList = move.after.find((p) => lists.get(p.id) !== p.groupId);
      const n = move.after.length;
      const title = changedList
        ? t('Moved to {list}', { list: listName(changedList.groupId) })
        : parent
          ? n === 1
            ? t('Moved under “{title}”', { title: parent.title })
            : t('{n} tasks moved under “{title}”', { n, title: parent.title })
          : t('Made a separate task');
      toast.show({
        kind: 'success',
        title,
        description: changedList && parent ? t('Now under “{title}”.', { title: parent.title }) : undefined,
        durationMs: 8_000,
        action: {
          label: t('Undo'),
          onClick: () => {
            if (!restoreTodoPlaces(move)) blocked();
          },
        },
      });
    },
    [blocked, getLatestSnapshot, listName, reorderTodoItem, restoreTodoPlaces, setParent, toast],
  );

  const added = useRef(onSubAdded);
  added.current = onSubAdded;
  const addSub = useCallback(
    (parentId: string, title: string) => {
      const id = addSubTodoItem(parentId, title);
      if (id !== null) {
        added.current?.(id);
        return true;
      }
      blocked();
      return false;
    },
    [addSubTodoItem, blocked],
  );

  const openMoveUnder = useCallback((id: string) => setPicking({ kind: 'under', id }), []);
  const openAddExisting = useCallback((id: string) => setPicking({ kind: 'existing', id }), []);

  let pickDialog: ReactNode = null;
  if (picking) {
    const items = getLatestSnapshot().todoItems;
    const item = items.find((t) => t.id === picking.id);
    const tree = todoTree(items);
    const byGroup = new Map(groups.map((g) => [g.id, g]));
    const open = (t: TodoItem) => isTodoOpen(t.status) && t.archived !== true;
    if (item && picking.kind === 'under') {
      const choices: TaskChoice[] = items
        .filter((t) => open(t) && t.id !== item.id && tree.parentOf.get(item.id) !== t.id && subtaskRefusal(items, item.id, t.id) === null)
        .map((t) => ({ item: t, group: byGroup.get(t.groupId) }));
      pickDialog = (
        <MoveUnderDialog
          item={item}
          choices={choices}
          onClose={() => setPicking(null)}
          onPick={(parentId) => {
            setPicking(null);
            setTodoParent([item.id], parentId);
          }}
        />
      );
    } else if (item) {
      const choices: TaskChoice[] = items
        .filter((t) => open(t) && t.id !== item.id && tree.parentOf.get(t.id) !== item.id && subtaskRefusal(items, t.id, item.id) === null)
        .map((t) => ({ item: t, group: byGroup.get(t.groupId) }));
      pickDialog = (
        <AddExistingTasksDialog
          parent={item}
          choices={choices}
          onClose={() => setPicking(null)}
          onAdd={(ids) => {
            setPicking(null);
            setTodoParent(ids, item.id);
          }}
        />
      );
    }
  }

  const dialogs = (
    <>
      {finishDialog}
      {deleting ? <DeleteParentDialog item={deleting.item} subtasks={deleting.subtasks} onChoose={finishDelete} /> : null}
      {pickDialog}
    </>
  );

  const actions = useMemo(
    () => ({ toggle, patch, read, saveText, remove, setTodoParent, addSub, openMoveUnder, openAddExisting }),
    [toggle, patch, read, saveText, remove, setTodoParent, addSub, openMoveUnder, openAddExisting],
  );
  return { actions, dialogs };
}
