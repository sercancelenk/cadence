/**
 * Whether a task is open for editing somewhere in the window: a To-dos row in edit mode, a Planning card whose title is
 * being renamed, or the Planning edit dialog. Those editors write the fields they hold when they save, so a change made
 * from outside meanwhile (an AI agent) could be put back by that save. Writers from outside ask here first and refuse
 * while the task is busy. Same idea as noteEditorBusy.ts, but an editor registers for as long as it is open.
 */

const open = new Map<string, number>();

/** Marks `id` as being edited; returns the function that ends it. Calling that function twice ends it once. */
export function registerTodoEditorBusy(id: string): () => void {
  open.set(id, (open.get(id) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (open.get(id) ?? 1) - 1;
    if (left > 0) open.set(id, left);
    else open.delete(id);
  };
}

/** True while at least one editor holds `id` open. */
export function isTodoEditorBusy(id: string): boolean {
  return (open.get(id) ?? 0) > 0;
}
