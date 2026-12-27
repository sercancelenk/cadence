/**
 * Whether a task is open for editing (its row in To-dos, the Planning dialog). Writers from outside, such as an AI
 * agent, refuse while it is: the editor would save its own copy of the title and details over their change.
 * Modelled on noteEditorBusy.ts.
 */

const open = new Map<string, number>();

/** Marks `id` as being edited; returns the function that ends it. Safe to call twice. */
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

export function isTodoEditorBusy(id: string): boolean {
  return open.has(id);
}
