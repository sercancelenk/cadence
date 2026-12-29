import { useCallback } from 'react';
import { useToast } from '../../components/ui/Toast';
import type { Item } from '../../core/model';
import { runBeforeFlushHooks } from '../../lib/pendingSaveFlush';
import { t } from '../../lib/i18n';

/**
 * "Move to archive" for a person's record: drains any open editor's pending text
 * into the record first, then hides it and says whether that actually happened.
 */
export function useArchivePersonItem(setItemArchived: (id: string, archived: boolean) => boolean) {
  const toast = useToast();
  return useCallback(
    async (item: Pick<Item, 'id' | 'title'>) => {
      await runBeforeFlushHooks();
      if (!setItemArchived(item.id, true)) {
        toast.showError(t('Could not archive'), t('Changes are not being saved right now.'));
        return;
      }
      toast.showInfo(t('Archived'), item.title);
    },
    [setItemArchived, toast],
  );
}
