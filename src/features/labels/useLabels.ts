import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAppDataActions, useAppDataSelector } from '../../AppDataContext';
import { useToast } from '../../components/ui/Toast';
import { addLabel, changeLabels, removeLabel, restoreLabel, updateLabel, type LabelTargets, type RemovedLabel } from '../../core/actions/labels';
import { findLabelByName, labelsById, sortedLabels, type AppData, type Label } from '../../model';
import { PATH_LABELS } from '../../lib/routes';
import { labelPath } from './labelPath';
import { uuid } from '../../lib/uuid';
import { t } from '../../lib/i18n';

/** The labels of the workspace. The map and the list keep their identity until a label changes, so rows stay memoized. */
export function useLabels(): { labels: Label[]; byId: ReadonlyMap<string, Label> } {
  const stored = useAppDataSelector((d) => d.labels);
  return useMemo(() => ({ labels: sortedLabels(stored), byId: labelsById(stored) }), [stored]);
}

/** Changes to labels. Each says so when Cadence cannot save now, instead of doing nothing quietly. */
export function useLabelActions() {
  const { update } = useAppDataActions();
  const toast = useToast();
  const navigate = useNavigate();

  const apply = useCallback(
    (fn: (data: AppData) => AppData): boolean => {
      const applied = update(fn);
      if (!applied) toast.showWarning(t('Labels not changed'), t('Saving is paused, so nothing was changed. Restart or reload Cadence, then try again.'));
      return applied;
    },
    [toast, update],
  );

  /** Makes a label, or takes the one that has this name, and puts it on the records. Its id, or null when refused. */
  const create = useCallback(
    (name: string, targets: LabelTargets = {}): string | null => {
      const id = uuid();
      let used: string | null = null;
      const applied = apply((data) => {
        const next = addLabel(data, { id, name });
        used = findLabelByName(next.labels, name)?.id ?? null;
        return used ? changeLabels(next, targets, { add: [used] }) : data;
      });
      return applied ? used : null;
    },
    [apply],
  );
  const change = useCallback(
    (targets: LabelTargets, ids: { add?: readonly string[]; remove?: readonly string[] }) => apply((data) => changeLabels(data, targets, ids)),
    [apply],
  );
  const edit = useCallback((id: string, patch: { name?: string; color?: string }) => apply((data) => updateLabel(data, id, patch)), [apply]);
  const remove = useCallback(
    (id: string): boolean => {
      let removed: RemovedLabel | null = null;
      const applied = apply((data) => {
        const outcome = removeLabel(data, id);
        removed = outcome.removed;
        return outcome.data;
      });
      const gone = removed as RemovedLabel | null;
      if (!applied || !gone) return false;
      toast.show({
        kind: 'success',
        title: t('Label “{name}” deleted', { name: gone.label.name }),
        description: t('Its notes and tasks are still here.'),
        durationMs: 10_000,
        action: { label: t('Undo'), onClick: () => void apply((data) => restoreLabel(data, gone)) },
      });
      return true;
    },
    [apply, toast],
  );
  const open = useCallback((id: string) => navigate(labelPath(id)), [navigate]);
  const manage = useCallback(() => navigate(PATH_LABELS), [navigate]);

  return useMemo(() => ({ create, change, edit, remove, open, manage }), [create, change, edit, remove, open, manage]);
}
