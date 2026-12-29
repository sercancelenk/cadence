import type { ItemKind, Priority, TodoStatus } from '../model';
import { tc } from './i18n';

/** For the few places that draw a stored value as it is ("high", "in_progress"): the same word in the interface language. */
export function rawValueText(value: Priority | TodoStatus | ItemKind): string {
  switch (value) {
    case 'urgent':
      return tc('raw value', 'urgent');
    case 'high':
      return tc('raw value', 'high');
    case 'normal':
      return tc('raw value', 'normal');
    case 'low':
      return tc('raw value', 'low');
    case 'todo':
      return tc('raw value', 'todo');
    case 'in_progress':
      return tc('raw value', 'in_progress');
    case 'done':
      return tc('raw value', 'done');
    case 'cancelled':
      return tc('raw value', 'cancelled');
    case 'task':
      return tc('raw value', 'task');
    case 'note':
      return tc('raw value', 'note');
    case 'goal':
      return tc('raw value', 'goal');
    case 'feedback':
      return tc('raw value', 'feedback');
    default:
      return value;
  }
}
