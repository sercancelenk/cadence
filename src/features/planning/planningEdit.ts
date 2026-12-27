import { setTodoStatusWithSubtasks, updateTodoItem, updateTodoWithSubtasks } from '../../core/actions';
import { isTodoOpen, todoSubtasksBeside, type AppData, type TodoStatus } from '../../core/model';

/** Closes a task and its still open sub-tasks; every task that closed leaves Planning, as a single close does. */
export function closeWithSubtasks(data: AppData, id: string, status: TodoStatus): AppData {
  const item = data.todoItems.find((t) => t.id === id);
  if (!item) return data;
  const closing = [item, ...todoSubtasksBeside(data.todoItems, item).filter((t) => isTodoOpen(t.status))].map((t) => t.id);
  let out = setTodoStatusWithSubtasks(data, id, status);
  for (const t of closing) out = updateTodoItem(out, t, { planFocusToday: false, planInHub: false });
  return out;
}

/**
 * What Save in the Planning edit dialog does. The dialog can change the list too: sub-tasks go along, and a sub-task
 * that goes alone leaves its parent, as everywhere else. `withSubtasks`: the user chose to close the open ones as well.
 */
export function applyPlanningEdit(data: AppData, id: string, patch: Parameters<typeof updateTodoItem>[2], withSubtasks: boolean): AppData {
  const { status, ...rest } = patch;
  const leaves = status === 'done' || status === 'cancelled';
  if (leaves && withSubtasks) return closeWithSubtasks(updateTodoWithSubtasks(data, id, rest), id, status);
  const out = updateTodoWithSubtasks(data, id, patch);
  return leaves ? updateTodoItem(out, id, { planFocusToday: false, planInHub: false }) : out;
}
