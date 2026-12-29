import { tc } from '../../lib/i18n';
import type { Priority, TodoGroup } from '../../model';

export function priorityShort(p: Priority): string {
  switch (p) {
    case 'urgent':
      return tc('priority letter', 'U');
    case 'high':
      return tc('priority letter', 'H');
    case 'normal':
      return tc('priority letter', 'N');
    case 'low':
      return tc('priority letter', 'L');
    default:
      return '';
  }
}

/** Pinned → unpinned → archived, each tier by sortOrder. */
export function sortGroups(groups: TodoGroup[]): TodoGroup[] {
  return [...groups].sort((a, b) => {
    const ap = !!a.pinned;
    const bp = !!b.pinned;
    const aa = !!a.archived;
    const ba = !!b.archived;
    if (aa !== ba) return aa ? 1 : -1;
    if (ap !== bp) return ap ? -1 : 1;
    return a.sortOrder - b.sortOrder;
  });
}
