import type { NoteTodoLink } from '../core/model';
import { t } from './i18n';

export function noteTodoLinksOf(links: NoteTodoLink[] | undefined): NoteTodoLink[] {
  return links ?? [];
}

export function linksForNote(
  links: NoteTodoLink[] | undefined,
  noteId: string,
): NoteTodoLink[] {
  return noteTodoLinksOf(links).filter((l) => l.noteId === noteId);
}

export function linksForTodo(
  links: NoteTodoLink[] | undefined,
  todoId: string,
): NoteTodoLink[] {
  return noteTodoLinksOf(links).filter((l) => l.todoId === todoId);
}

export function todoIdsLinkedToNote(
  links: NoteTodoLink[] | undefined,
  noteId: string,
): string[] {
  return linksForNote(links, noteId).map((l) => l.todoId);
}

export function noteIdsLinkedToTodo(
  links: NoteTodoLink[] | undefined,
  todoId: string,
): string[] {
  return linksForTodo(links, todoId).map((l) => l.noteId);
}

/** Truncate pill labels — parent controls content; this is a shared helper. */
export function truncateEntityLinkLabel(label: string, max = 28): string {
  const text = label.trim() || t('Untitled');
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1))}…`;
}

/**
 * Links grouped by todo id, built once where the data enters a page so a row
 * can look up its own links in O(1) instead of scanning every link per row.
 * Derived and read-only; the order of links within a todo is preserved.
 */
export function indexLinksByTodo(
  links: NoteTodoLink[] | undefined,
): ReadonlyMap<string, NoteTodoLink[]> {
  const byTodo = new Map<string, NoteTodoLink[]>();
  for (const link of noteTodoLinksOf(links)) {
    const list = byTodo.get(link.todoId);
    if (list) list.push(link);
    else byTodo.set(link.todoId, [link]);
  }
  return byTodo;
}
