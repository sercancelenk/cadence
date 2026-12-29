import type { TeamStatus } from '../model';
import { t } from './i18n';

const labels: Record<TeamStatus, string> = {
  active: t('Active'),
  paused: t('Paused'),
  archived: t('Archived'),
};

export function teamStatusLabel(s: TeamStatus | undefined): string {
  return labels[s ?? 'active'] ?? labels.active;
}

export const TEAM_STATUS_OPTIONS: { value: TeamStatus; label: string }[] = [
  { value: 'active', label: t('Active') },
  { value: 'paused', label: t('Paused') },
  { value: 'archived', label: t('Archived') },
];
