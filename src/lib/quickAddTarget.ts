/**
 * Where a quick-added task goes and which body fields it carries. Shared by the in-app Quick add
 * dialog and the desktop quick capture window so both create tasks the same way.
 */
import type { TodoGroup } from '../model';
import { richBodyFieldsIsEmpty, type RichTextBodyFields } from './richTextBody';

/** The list the user last added a task to from Quick add (device-local). */
export const QUICK_ADD_LAST_LIST_KEY = 'cadence.quickadd.lastList';

/** The remembered list when it is still active, else the first active list, else any list ('' when none). */
export function pickQuickAddGroupId(todoGroups: readonly TodoGroup[], storedId: string | null): string {
  const active = todoGroups.filter((g) => !g.archived).sort((a, b) => a.sortOrder - b.sortOrder);
  if (storedId && active.some((g) => g.id === storedId)) return storedId;
  return active[0]?.id ?? todoGroups[0]?.id ?? '';
}

export function readQuickAddLastListId(): string | null {
  try {
    return localStorage.getItem(QUICK_ADD_LAST_LIST_KEY);
  } catch {
    return null;
  }
}

/** Body extras for `addTodoItem`; undefined when the body is empty. */
export function todoBodyExtras(fields: RichTextBodyFields) {
  // Image-only / table-only docs have empty plainText but must still save.
  if (richBodyFieldsIsEmpty(fields)) return undefined;
  return {
    body: fields.body,
    bodyFormat: fields.bodyFormat,
    bodyPlainText: fields.bodyPlainText,
  };
}
