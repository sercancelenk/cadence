import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ALLOWED_SORT_MODES,
  parseClosedParents,
  parseStatusFilter,
  todoHideDoneKey,
  todoItemViewKey,
  todoSectionsStorageKey,
  todoShowArchivedKey,
  todoSortModeKey,
  todoStatusFilterKey,
  todoSubtasksClosedKey,
  type SortMode,
  type StatusFilter,
  type TodoItemViewMode,
} from './todoPreferences';

/** Persisted todos page filter + section-collapse preferences (per user). */
export function useTodoPagePreferences(userId: string) {
  const [sectionOpenMap, setSectionOpenMap] = useState<Record<string, boolean>>({});
  const [sectionsHydrated, setSectionsHydrated] = useState(false);
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [itemViewMode, setItemViewMode] = useState<TodoItemViewMode>('active');
  const [hideDone, setHideDone] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('manual');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [closedParentList, setClosedParentList] = useState<string[]>([]);

  useEffect(() => {
    if (!userId) {
      setSectionOpenMap({});
      setSectionsHydrated(true);
      return;
    }
    setSectionsHydrated(false);
    try {
      const raw = localStorage.getItem(todoSectionsStorageKey(userId));
      let fromStorage: Record<string, boolean> = {};
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          fromStorage = parsed as Record<string, boolean>;
        }
      }
      setSectionOpenMap(fromStorage);
      setShowArchived(localStorage.getItem(todoShowArchivedKey(userId)) === '1');
      const viewRaw = localStorage.getItem(todoItemViewKey(userId));
      setItemViewMode(viewRaw === 'archived' ? 'archived' : 'active');
      setHideDone(localStorage.getItem(todoHideDoneKey(userId)) === '1');
      const sortRaw = localStorage.getItem(todoSortModeKey(userId));
      setSortMode(
        ALLOWED_SORT_MODES.includes(sortRaw as SortMode) ? (sortRaw as SortMode) : 'manual',
      );
      setStatusFilter(parseStatusFilter(localStorage.getItem(todoStatusFilterKey(userId))));
      setClosedParentList(parseClosedParents(localStorage.getItem(todoSubtasksClosedKey(userId))));
    } catch {
      setSectionOpenMap({});
    }
    setSectionsHydrated(true);
  }, [userId]);

  useEffect(() => {
    if (!sectionsHydrated || !userId) return;
    try {
      localStorage.setItem(todoSectionsStorageKey(userId), JSON.stringify(sectionOpenMap));
    } catch {
      /* ignore */
    }
  }, [sectionOpenMap, sectionsHydrated, userId]);

  useEffect(() => {
    if (!sectionsHydrated || !userId) return;
    try {
      localStorage.setItem(todoShowArchivedKey(userId), showArchived ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [showArchived, sectionsHydrated, userId]);

  useEffect(() => {
    if (!sectionsHydrated || !userId) return;
    try {
      localStorage.setItem(todoItemViewKey(userId), itemViewMode);
    } catch {
      /* ignore */
    }
  }, [itemViewMode, sectionsHydrated, userId]);

  useEffect(() => {
    if (!sectionsHydrated || !userId) return;
    try {
      localStorage.setItem(todoHideDoneKey(userId), hideDone ? '1' : '0');
      localStorage.setItem(todoSortModeKey(userId), sortMode);
      localStorage.setItem(todoStatusFilterKey(userId), statusFilter);
    } catch {
      /* ignore */
    }
  }, [hideDone, sortMode, statusFilter, sectionsHydrated, userId]);

  useEffect(() => {
    if (!sectionsHydrated || !userId) return;
    try {
      localStorage.setItem(todoSubtasksClosedKey(userId), JSON.stringify(closedParentList));
    } catch {
      /* ignore */
    }
  }, [closedParentList, sectionsHydrated, userId]);

  const closedParents = useMemo(() => new Set(closedParentList), [closedParentList]);
  const setParentOpen = useCallback((id: string, open: boolean) => {
    setClosedParentList((prev) => {
      const has = prev.includes(id);
      if (open) return has ? prev.filter((x) => x !== id) : prev;
      return has ? prev : [...prev, id];
    });
  }, []);
  /** Forgets closed groups of tasks that no longer exist. Call only with a loaded workspace. */
  const pruneClosedParents = useCallback((existing: ReadonlySet<string>) => {
    setClosedParentList((prev) => {
      const kept = prev.filter((id) => existing.has(id));
      return kept.length === prev.length ? prev : kept;
    });
  }, []);

  return {
    closedParents,
    setParentOpen,
    pruneClosedParents,
    sectionOpenMap,
    setSectionOpenMap,
    search,
    setSearch,
    showArchived,
    setShowArchived,
    itemViewMode,
    setItemViewMode,
    hideDone,
    setHideDone,
    sortMode,
    setSortMode,
    statusFilter,
    setStatusFilter,
    filtersOpen,
    setFiltersOpen,
  };
}
