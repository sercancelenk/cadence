import { useCallback } from 'react';
import { useToast } from '../../components/ui/Toast';
import type { Item } from '../../core/model';
import { runBeforeFlushHooks } from '../../lib/pendingSaveFlush';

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
        toast.showError('Could not archive', 'Changes are not being saved right now.');
        return;
      }
      toast.showInfo('Archived', item.title);
    },
    [setItemArchived, toast],
  );
}
