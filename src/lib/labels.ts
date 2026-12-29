import type { ItemKind } from '../model';
import { t } from './i18n';

const labels: Record<ItemKind, string> = {
  task: t('Task'),
  note: t('Note'),
  goal: t('Goal'),
  document: t('Document'),
  feedback: t('Feedback'),
};

export function kindLabel(k: ItemKind): string {
  return labels[k] ?? k;
}
