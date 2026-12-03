import { useCallback } from 'react';
import { useAppData } from '../../providers/AppDataContext';
import type { ArchiveEntry, ArchiveKind } from '../../lib/archive/archiveIndex';

type AppDataApi = ReturnType<typeof useAppData>;

/**
 * One existing AppData action per kind; a `Record` so a new kind fails typecheck
 * until it has a restore. Records never moved, so clearing the flag puts them
 * back where they were. A team's previous status is not recorded, so it comes
 * back as active.
 */
const RESTORE: Record<ArchiveKind, (api: AppDataApi, id: string) => boolean> = {
  note: (api, id) => api.patchNote(id, { archived: false }),
  noteList: (api, id) => api.updateNoteGroup(id, { archived: false }),
  todo: (api, id) => api.updateTodoItem(id, { archived: false }),
  todoList: (api, id) => api.updateTodoGroup(id, { archived: false }),
  document: (api, id) => api.setDocumentTabArchived(id, false),
  structured: (api, id) => api.setStructuredTabArchived(id, false),
  erd: (api, id) => api.setUtilityErdDocumentArchived(id, false),
  sketch: (api, id) => api.setUtilitySketchDocumentArchived(id, false),
  teamItem: (api, id) => api.setItemArchived(id, false),
  team: (api, id) => api.updateTeam(id, { status: 'active' }),
};

/**
 * Restores one archived record through the existing AppData actions only.
 * Returns false when the change was not applied (saving blocked, no data loaded).
 */
export function useArchiveRestore(): (entry: ArchiveEntry) => boolean {
  const api = useAppData();
  return useCallback((entry: ArchiveEntry) => RESTORE[entry.kind](api, entry.id), [api]);
}
