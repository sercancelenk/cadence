import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useConfirm } from '../components/ui/ConfirmProvider';
import { useToast } from '../components/ui/Toast';
import { useAppDataActions, useAppDataSelector } from '../AppDataContext';
import { useAccount } from '../AccountContext';
import { SavedFlashConnected } from '../components/SavedFlash';
import {
  NotesBodyEditor,
  NotesDetailHeader,
  NotesListContextMenu,
  NotesLockDialogs,
  NotesLockedView,
  NotesSidebar,
  NotesVersionHistoryPanel,
  filterActiveNotes,
  notePlainText,
  prefetchRichTextEditor,
  useNoteGroupExpand,
  useNoteRevisionCapture,
  useNoteVersionHistory,
  useNotesBulkSelection,
  useNotesEditor,
  useNotesLock,
  useNotesSelection,
  useNotesSidebarCollapse,
  useNotesSidebarDnD,
  useNotesSort,
  useNoteFileActions,
  useSidebarResize,
  type NoteRevisionCapture,
} from '../features/notes';
import { buildGroupForest, flattenForestNoteIds, withoutEmptyGroups } from '../features/notes/noteGroupForest';
import { NoteLabels, RecordLabelPicker } from '../features/labels/RecordLabels';
import { useKeptWhileFiltered, useLabelFilter } from '../features/labels/useLabelFilter';
import { labelFilterOn, labelsForNewRecord, NO_LABEL_FILTER, type LabelFilterValue } from '../features/labels/labelFilterModel';
import { useLabels } from '../features/labels/useLabels';
import { changeLabels } from '../core/actions/labels';
import { addTodoItem as appendTodoItem, moveNoteToGroup, reorderNoteGroup } from '../core/actions';
import {
  importDroppedFile,
  importFileAsNote,
  pickLockedBody,
  type ImportedNoteFields,
} from '../features/notes/noteFileActions';
import { hasUsableConnection } from '../lib/ai/connections';
import type { AiEditorTarget } from '../lib/ai/editorTarget';
import { notesAiRequest } from '../lib/ai/entryPoints';
import { useFeatures } from '../lib/features';
import { useNotesUnlock } from '../lib/NotesUnlockContext';
import { noteSnapshotFromNote, tryAppendNoteRevision } from '../lib/noteRevision/noteRevisionStore';
import { runBeforeFlushHooks } from '../lib/pendingSaveFlush';
import { movableGroups } from '../features/notes/noteGroupForest';
import { purgeHistoryAfterDelete } from '../features/notes/purgeHistoryAfterDelete';
import { useFlushOnNoteSwitch } from '../features/notes/useFlushOnNoteSwitch';
import type { DropPlacement } from '../lib/listReorder';
import { defaultTodoGroupId } from '../lib/todoGroupPick';
import type { AppData, Note } from '../model';
import { isNoteEffectivelyArchived } from '../model';
import { PATH_ARCHIVE } from '../lib/routes';
import { stickyPinFailureMessage, useStickyPinAction, type StickyPinAction } from '../features/stickies/useStickyPinAction';
import { firstLineTitle } from '../lib/noteTitle';
import { noteOwnTitle } from '../features/notes/noteDisplay';
import { NoteTitleField } from '../features/notes/NoteTitleField';
import type { NotesStickyAction } from '../features/notes/NotesDetailHeader';
import { t, tn } from '../lib/i18n';

const AITaskExtractorDialog = lazy(() =>
  import('../components/AITaskExtractorDialog').then((m) => ({ default: m.AITaskExtractorDialog })),
);
const AIVisualizeDialog = lazy(() =>
  import('../components/AIVisualizeDialog').then((m) => ({ default: m.AIVisualizeDialog })),
);
const AIChallengeDialog = lazy(() =>
  import('../components/AIChallengeDialog').then((m) => ({ default: m.AIChallengeDialog })),
);

/**
 * macOS-Notes-style two-pane view. Left rail lists every note (title +
 * snippet); right pane is an always-editable rich-text surface for the
 * selected note (no Preview/Edit mode toggle).
 *
 * Lock model, strict per-note unlock UX, and crypto invariants are
 * documented in `useNotesLock` and the original NotesPage design — see
 * `docs/HEALTH-CHECK-AND-ROADMAP.md` (B2 notes module).
 */
export function NotesPage() {
  const {
    addNote,
    addNoteGroup,
    moveNoteGroup,
    updateNoteGroup,
    removeNoteGroup,
    patchNote,
    replaceNote,
    removeNote,
    setNotesLock,
    deleteLockedNotesAndLock,
    update,
    flushPendingSave,
    flushIfPending,
    getLatestSnapshot,
    isPersistBlocked,
    linkNoteTodo,
    unlinkNoteTodo,
  } = useAppDataActions();
  const notesWorkspace = useAppDataSelector(
    (d) => ({
      notes: d.notes,
      noteGroups: d.noteGroups,
      notesLock: d.notesLock,
      todoItems: d.todoItems,
      todoGroups: d.todoGroups,
      noteTodoLinks: d.noteTodoLinks,
      aiSettings: d.aiSettings,
    }),
    (a, b) =>
      a.notes === b.notes &&
      a.noteGroups === b.noteGroups &&
      a.notesLock === b.notesLock &&
      a.todoItems === b.todoItems &&
      a.todoGroups === b.todoGroups &&
      a.noteTodoLinks === b.noteTodoLinks &&
      a.aiSettings === b.aiSettings,
  );
  const { user } = useAccount();
  const unlock = useNotesUnlock();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { features } = useFeatures();
  const aiEnabled = features.ai && hasUsableConnection(notesWorkspace.aiSettings);

  const [extractorContext, setExtractorContext] = useState<{ noteId: string; notes: string } | null>(
    null,
  );
  const [aiPanel, setAiPanel] = useState<{ kind: 'visualize' | 'challenge'; text: string; target: AiEditorTarget } | null>(null);
  const [listContextMenu, setListContextMenu] = useState<{
    x: number;
    y: number;
    noteIds: string[];
  } | null>(null);

  const { labels, byId: labelsById } = useLabels();
  const labelFilter = useLabelFilter(labelsById);
  const [labelsFor, setLabelsFor] = useState<{ x: number; y: number; noteIds: string[] } | null>(null);
  // While the list is narrowed to a label, lists stand open, and folding one is not remembered.
  const [foldedWhileFiltered, setFoldedWhileFiltered] = useState<ReadonlySet<string>>(() => new Set());
  const filtering = labelFilter.on;
  const setLabelFilterValue = labelFilter.set;
  const onLabelFilterChange = useCallback(
    (value: LabelFilterValue) => {
      setLabelFilterValue(value);
      setFoldedWhileFiltered(new Set());
    },
    [setLabelFilterValue],
  );
  const clearLabelFilter = useCallback(() => onLabelFilterChange(NO_LABEL_FILTER), [onLabelFilterChange]);
  // Notes made under a filter that has no single answer (any of several labels) get no label; they stay listed here.
  const { kept: keptNotes, keep: keepNote } = useKeptWhileFiltered(labelFilter.value);

  const stored = useNoteGroupExpand(user?.id ?? '');
  const isExpanded = useCallback(
    (id: string) => (filtering ? !foldedWhileFiltered.has(id) : stored.isExpanded(id)),
    [filtering, foldedWhileFiltered, stored.isExpanded],
  );
  const toggleExpanded = useCallback(
    (id: string) => {
      if (!filtering) return stored.toggleExpanded(id);
      setFoldedWhileFiltered((was) => {
        const next = new Set(was);
        if (!next.delete(id)) next.add(id);
        return next;
      });
    },
    [filtering, stored.toggleExpanded],
  );
  const expandGroup = useCallback(
    (id: string) => {
      stored.expandGroup(id);
      setFoldedWhileFiltered((was) => (was.has(id) ? new Set([...was].filter((x) => x !== id)) : was));
    },
    [stored.expandGroup],
  );
  const groups = useMemo(
    () => [...notesWorkspace.noteGroups].sort((a, b) => a.sortOrder - b.sortOrder),
    [notesWorkspace.noteGroups],
  );
  // Archived notes (own flag or an archived ancestor list) belong to the Archive page.
  const visibleNotes = useMemo(
    () => filterActiveNotes(notesWorkspace.notes, notesWorkspace.noteGroups),
    [notesWorkspace.notes, notesWorkspace.noteGroups],
  );

  useEffect(() => {
    prefetchRichTextEditor();
  }, []);

  const pendingSelectNoteIdRef = useRef<string | null>(null);
  const createNoteEditIntentRef = useRef<string | null>(null);

  // The note being worked on keeps its place in the sidebar until the user
  // moves to another one, so typing does not drag it up the list. Selection is
  // resolved from the sorted list below, so this can only ever trail it —
  // harmless in itself, because at that point the held snapshot equals the live
  // note and the order does not change. What matters is that the hold is
  // engaged before the user can type into the newly selected note; see the
  // layout effect below.
  const [heldSortNoteId, setHeldSortNoteId] = useState<string | null>(null);
  const { sortMode, setSortMode, notes } = useNotesSort(visibleNotes, user?.id, heldSortNoteId);
  const passesLabels = labelFilter.matches;
  const matchesLabels = useCallback((n: Note) => keptNotes.has(n.id) || passesLabels(n), [keptNotes, passesLabels]);
  // What the list holds now. When the open note goes, the next one opens from here, never one the filter hides.
  const listedNotes = useMemo(() => (filtering ? notes.filter(matchesLabels) : notes), [filtering, notes, matchesLabels]);
  // Built once and shared: the sidebar draws it, bulk selection orders by it.
  const forest = useMemo(() => {
    const all = buildGroupForest({ groups, notes: listedNotes });
    return filtering ? withoutEmptyGroups(all) : all;
  }, [groups, listedNotes, filtering]);
  const orderedNoteIds = useMemo(() => flattenForestNoteIds(forest), [forest]);
  const bulkSelection = useNotesBulkSelection(orderedNoteIds);
  const { selectedId, setSelectedId, selected } = useNotesSelection(
    listedNotes,
    notesWorkspace.notes,
    searchParams,
    setSearchParams,
    sortMode,
    patchNote,
    pendingSelectNoteIdRef,
  );
  useFlushOnNoteSwitch(selectedId, flushIfPending);

  // A note opened from elsewhere (search, a task, the Labels page) is shown in the list, so a filter that hides it goes.
  const linkedNoteId = searchParams.get('id') ?? searchParams.get('focus');
  useEffect(() => {
    if (!linkedNoteId || !filtering) return;
    const linked = notesWorkspace.notes.find((n) => n.id === linkedNoteId);
    if (linked && !matchesLabels(linked)) clearLabelFilter();
  }, [linkedNoteId, filtering, matchesLabels, notesWorkspace.notes, clearLabelFilter]);

  // Actions on several notes must never reach one the filter hides.
  const { bulkIds, clearBulk } = bulkSelection;
  useEffect(() => {
    if (!filtering || bulkIds.size === 0) return;
    const shown = new Set(orderedNoteIds);
    if ([...bulkIds].some((id) => !shown.has(id))) clearBulk();
  }, [filtering, bulkIds, orderedNoteIds, clearBulk]);

  // Layout, not passive: a passive effect runs *after* paint, which leaves a
  // window where the new note is on screen and selectable but not yet held.
  // A keystroke landing in that window bumps `updatedAt` with the old note
  // still held, and the row the user just clicked jumps up the sidebar under
  // "Last updated" / "Title". Committing the hold before paint closes it.
  useLayoutEffect(() => {
    setHeldSortNoteId(selectedId);
  }, [selectedId]);

  const toast = useToast();
  const revisionCaptureRef = useRef<ReturnType<typeof useNoteRevisionCapture> | null>(null);
  // Goes through the ref, so a stable identity here keeps `onChangeBody` — and
  // with it the memoized editor — stable too.
  const captureRevisionViaRef = useCallback<NoteRevisionCapture>(
    (...args) => revisionCaptureRef.current?.captureAfterSave(...args),
    [],
  );
  const editorState = useNotesEditor(
    selected,
    patchNote,
    update,
    unlock,
    captureRevisionViaRef,
    createNoteEditIntentRef,
    (message) => toast.showError(t('Locked note not saved'), message),
  );
  const revisionCapture = useNoteRevisionCapture(selected, editorState.getRevisionSnapshot);
  revisionCaptureRef.current = revisionCapture;
  const { captureAfterSave } = revisionCapture;

  const {
    decrypted,
    setDecrypted,
    editorAutoFocus,
    clearEditorAutoFocus,
    decryptedForSelected,
    editorReady,
    editorBodyFormat,
    editorBody,
    onChangeBody,
    hideSelected,
  } = editorState;

  const fileNotify = {
    success: (title: string, description?: string) => void toast.showSuccess(title, description),
    error: (title: string, description?: string) => void toast.showError(title, description),
  };
  const fileActions = useNoteFileActions({
    selectedId: selected?.id,
    getLatestSnapshot,
    flushPendingSave,
    getLockedBody: (noteId) =>
      pickLockedBody(noteId, editorState.getLatestBodyFields(), decryptedForSelected),
    notify: fileNotify,
  });

  const versionHistory = useNoteVersionHistory(
    selected,
    editorReady,
    unlock,
    patchNote,
    replaceNote,
    flushPendingSave,
    setDecrypted,
    editorState.getRevisionSnapshot,
  );

  const deleteNotes = useCallback(
    (noteIds: string[]) => {
      for (const noteId of noteIds) removeNote(noteId);
      void purgeHistoryAfterDelete(noteIds, { flushPendingSave, isPersistBlocked, getLatestSnapshot });
    },
    [removeNote, flushPendingSave, isPersistBlocked, getLatestSnapshot],
  );

  const lock = useNotesLock({
    data: notesWorkspace as AppData,
    selected,
    decrypted,
    setDecrypted,
    unlock,
    replaceNote,
    setNotesLock,
    update,
    removeNote: (id) => deleteNotes([id]),
    deleteLockedNotesAndLock,
    captureRevision: captureAfterSave,
    getLatestBodyFields: editorState.getLatestBodyFields,
    onEncryptError: (message) => toast.showError(t('Locked note not saved'), message),
  });

  const {
    sidebarWidth,
    beginSidebarResize,
    onSidebarResizeMove,
    endSidebarResize,
  } = useSidebarResize();

  const { sidebarCollapsed, toggleSidebar, expandSidebar, collapseSidebar } =
    useNotesSidebarCollapse(user?.id ?? '');

  const onNoteDrop = useNotesSidebarDnD(sortMode, notes, update, setSortMode);

  // Once the new note lands in workspace data, force selection and expand its list.
  useEffect(() => {
    const pendingId = pendingSelectNoteIdRef.current;
    if (!pendingId) return;
    const note = notesWorkspace.notes.find((n) => n.id === pendingId);
    if (!note) return;
    if (note.groupId) expandGroup(note.groupId);
    if (selectedId !== pendingId) setSelectedId(pendingId);
  }, [notesWorkspace.notes, selectedId, setSelectedId, expandGroup]);

  // What is made while the list is narrowed by label stays in sight: it gets the labels when the filter has one answer
  // for them, and is kept in the list otherwise (or when that write is refused). Never an excluded label.
  const filterValue = labelFilter.value;
  const labelNewNote = useCallback(
    (id: string) => {
      if (!labelFilterOn(filterValue)) return;
      const add = labelsForNewRecord(filterValue);
      if (add === null || (add.length > 0 && !update((d) => changeLabels(d, { noteIds: [id] }, { add })))) keepNote(id);
    },
    [filterValue, keepNote, update],
  );

  const onCreate = useCallback(
    (groupId?: string) => {
      const id = addNote(groupId);
      // `addNote` hands back an id even when the workspace refused the write. Selecting that id would leave the
      // page waiting for a note that never comes, with every further click doing nothing.
      if (!getLatestSnapshot().notes.some((n) => n.id === id)) {
        toast.showWarning(
          t('Note not created'),
          t('Saving is paused, so nothing was added. Restart or reload Cadence, then try again.'),
        );
        return;
      }
      labelNewNote(id);
      setDecrypted(null);
      clearBulk();
      setListContextMenu(null);
      pendingSelectNoteIdRef.current = id;
      createNoteEditIntentRef.current = id;
      setSelectedId(id);
      if (groupId) expandGroup(groupId);
    },
    [addNote, clearBulk, expandGroup, getLatestSnapshot, labelNewNote, setDecrypted, setSelectedId, toast],
  );

  const createImportedNote = useCallback(
    (fields: ImportedNoteFields): boolean => {
      const id = addNote();
      // `addNote` hands back an id even when the workspace refused the write.
      if (!getLatestSnapshot().notes.some((n) => n.id === id)) return false;
      patchNote(id, fields);
      labelNewNote(id);
      setDecrypted(null);
      clearBulk();
      setListContextMenu(null);
      pendingSelectNoteIdRef.current = id;
      setSelectedId(id);
      return true;
    },
    [addNote, getLatestSnapshot, patchNote, labelNewNote, clearBulk, setDecrypted, setSelectedId],
  );

  const onOpenFile = useCallback(() => {
    void importFileAsNote({
      openFile: window.cadence?.openNoteFile,
      createNote: createImportedNote,
      notify: fileNotify,
    });
    // fileNotify only wraps the stable toast API
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createImportedNote]);

  const onDropFiles = useCallback(
    (event: React.DragEvent) => {
      if (event.defaultPrevented) return; // the editor already took an image drop
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length === 0) return;
      event.preventDefault();
      for (const file of files) {
        void importDroppedFile(file, { createNote: createImportedNote, notify: fileNotify });
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [createImportedNote],
  );

  // Stable, so the memoized sidebar does not re-render on every page render.
  const openNotesArchive = useCallback(
    () => navigate(`${PATH_ARCHIVE}?category=notes`),
    [navigate],
  );

  const selectPrimaryNote = useCallback(
    (id: string) => {
      pendingSelectNoteIdRef.current = null;
      createNoteEditIntentRef.current = null;
      setSelectedId(id);
    },
    [setSelectedId],
  );

  const handleNoteClick = bulkSelection.handleNoteClick;

  const onNoteClick = useCallback(
    (id: string, event: React.MouseEvent) => {
      handleNoteClick(
        id,
        { shiftKey: event.shiftKey, metaKey: event.metaKey || event.ctrlKey },
        selectedId,
        selectPrimaryNote,
      );
    },
    [handleNoteClick, selectPrimaryNote, selectedId],
  );

  const selectedNoteId = selected?.id;

  /**
   * Before an AI result changes the note, keep a restore point of it in the note's version
   * history (regular autosave revisions can be minutes apart). Best effort; never blocks the edit.
   */
  const saveRestorePoint = useCallback(() => {
    // The snapshot is taken now, before the edit; it is written only if the dialog reports the edit went in.
    const snapshot = editorState.getRevisionSnapshot?.();
    if (!snapshot) return undefined;
    return () => {
      void tryAppendNoteRevision(null, snapshot, 'manual', { force: true, label: 'Before AI change' });
    };
  }, [editorState.getRevisionSnapshot]);

  // An AI dialog belongs to the note it was started on. Switching notes (for example from ⌘K)
  // closes it, so its result can never be applied to, or lost against, a different note.
  const aiNoteId = selected?.id;
  useEffect(() => {
    setAiPanel(null);
  }, [aiNoteId]);

  /** Slash menu and selection bubble: open the dialog for the action, on the selection or the whole note. */
  const onAiAction = useCallback(
    (actionId: string, text: string, target: AiEditorTarget) => {
      if (!selected) return;
      const request = notesAiRequest(actionId, text, () => notePlainText(selected, decryptedForSelected));
      if (!request) return;
      if (request.kind === 'extract') setExtractorContext({ noteId: selected.id, notes: request.text });
      else setAiPanel({ kind: request.kind, text: request.text, target });
    },
    [selected, decryptedForSelected],
  );

  const onCreateTaskFromSelection = useCallback(
    (title: string) => {
      if (!selectedNoteId) return;
      const groupId = defaultTodoGroupId(notesWorkspace.todoGroups);
      if (!groupId) {
        toast.showWarning(
          t('No to-do list'),
          t('Create a list first, then create a task from the note.'),
        );
        return;
      }
      const applied = update((data) =>
        appendTodoItem(data, groupId, title, { sourceNoteId: selectedNoteId }),
      );
      if (!applied) {
        toast.showWarning(t('Could not create task'), t('Saving is temporarily blocked.'));
        return;
      }
      toast.showSuccess(t('Task created'), title);
    },
    [notesWorkspace.todoGroups, selectedNoteId, toast, update],
  );

  // The editor pane is memoized, so its handlers must keep their identity
  // across the re-renders a keystroke causes elsewhere on the page.
  const onOpenTask = useCallback(
    (taskId: string) => {
      navigate(`/todos?focus=${encodeURIComponent(taskId)}`);
    },
    [navigate],
  );

  const onLinkSelectedNoteTodo = useCallback(
    (todoId: string) => {
      if (selectedNoteId) linkNoteTodo(selectedNoteId, todoId);
    },
    [linkNoteTodo, selectedNoteId],
  );

  const onUnlinkSelectedNoteTodo = useCallback(
    (todoId: string) => {
      if (selectedNoteId) unlinkNoteTodo(selectedNoteId, todoId);
    },
    [selectedNoteId, unlinkNoteTodo],
  );

  const prepareContextMenu = bulkSelection.prepareContextMenu;

  const onNoteContextMenu = useCallback(
    (id: string, event: React.MouseEvent) => {
      event.preventDefault();
      const noteIds = prepareContextMenu(id);
      selectPrimaryNote(id);
      setListContextMenu({ x: event.clientX, y: event.clientY, noteIds });
    },
    [prepareContextMenu, selectPrimaryNote],
  );

  const onBulkPin = useCallback(
    (noteIds: string[]) => {
      for (const noteId of noteIds) patchNote(noteId, { pinned: true });
    },
    [patchNote],
  );

  const onBulkUnpin = useCallback(
    (noteIds: string[]) => {
      for (const noteId of noteIds) patchNote(noteId, { pinned: false });
    },
    [patchNote],
  );

  const onBulkMoveToGroup = useCallback(
    (noteIds: string[], groupId: string | undefined) => {
      update((d) => noteIds.reduce((acc, noteId) => moveNoteToGroup(acc, noteId, groupId), d));
      if (groupId) expandGroup(groupId);
    },
    [update, expandGroup],
  );

  const onLabelNotes = (noteIds: string[]) => {
    if (listContextMenu) setLabelsFor({ x: listContextMenu.x, y: listContextMenu.y, noteIds });
  };

  const { confirm } = useConfirm();

  const onBulkDelete = useCallback(
    async (noteIds: string[]) => {
      const lockedIds = noteIds.filter((id) => notesWorkspace.notes.find((n) => n.id === id)?.locked);
      if (lockedIds.length > 0) {
        toast.showInfo(
          tn(lockedIds.length, 'Note is locked', '{n} notes are locked'),
          t('Remove the lock before deleting locked notes.'),
        );
        return;
      }
      const deletableIds = noteIds;
      const title = tn(deletableIds.length, 'Delete this note?', 'Delete {n} notes?');
      const description = t("This can't be undone.");
      if (!(await confirm({ title, description, confirmLabel: t('Delete'), danger: true }))) return;
      try {
        await runBeforeFlushHooks();
      } catch {
        /* best effort */
      }
      deleteNotes(deletableIds);
      if (selectedId && deletableIds.includes(selectedId)) {
        setSelectedId(null);
      }
      bulkSelection.clearBulk();
    },
    [bulkSelection, confirm, deleteNotes, notesWorkspace.notes, selectedId, setSelectedId, toast],
  );

  const onCreateGroup = useCallback(
    (name: string, parentId?: string) => {
      // A new list is empty, so a label filter would hide it.
      clearLabelFilter();
      const id = addNoteGroup(name, parentId);
      if (parentId) expandGroup(parentId);
      expandGroup(id);
    },
    [addNoteGroup, expandGroup, clearLabelFilter],
  );

  const onSetGroupArchived = useCallback(
    (groupId: string, archived: boolean) => {
      updateNoteGroup(groupId, { archived });
      const name = notesWorkspace.noteGroups.find((g) => g.id === groupId)?.name ?? t('List');
      toast.showSuccess(
        archived ? t('“{name}” archived', { name }) : t('“{name}” restored', { name }),
        archived
          ? t('Its sub-lists and notes moved to Archive with it. Restore them from the Archive page.')
          : t('Everything is back where it was.'),
      );
    },
    [notesWorkspace.noteGroups, toast, updateNoteGroup],
  );

  const onMoveGroup = useCallback(
    (groupId: string, newParentId: string | undefined) => {
      moveNoteGroup(groupId, newParentId);
      if (newParentId) expandGroup(newParentId);
    },
    [moveNoteGroup, expandGroup],
  );

  const onReorderGroup = useCallback(
    (groupId: string, targetId: string, placement: DropPlacement) => {
      update((d) => reorderNoteGroup(d, groupId, targetId, placement));
    },
    [update],
  );

  const onRenameGroup = useCallback(
    (groupId: string, name: string) => {
      updateNoteGroup(groupId, { name });
    },
    [updateNoteGroup],
  );

  const onRemoveGroup = useCallback(
    (groupId: string) => {
      removeNoteGroup(groupId);
    },
    [removeNoteGroup],
  );

  const onTogglePinned = () => {
    if (!selected) return;
    patchNote(selected.id, { pinned: !selected.pinned });
  };

  const onToggleArchive = () => {
    if (!selected) return;
    const nextArchived = selected.archived !== true;
    patchNote(selected.id, { archived: nextArchived ? true : false });
    if (nextArchived) {
      setSelectedId(null);
    }
  };

  // macOS desktop sticky notes: "Pin to desktop" in the note header and the list's context menu.
  const contextMenuNote =
    listContextMenu?.noteIds.length === 1
      ? (notesWorkspace.notes.find((n) => n.id === listContextMenu.noteIds[0]) ?? null)
      : null;
  const selectedStickyAction = useStickyPinAction(
    selected ?? null,
    selected ? isNoteEffectivelyArchived(selected, notesWorkspace.noteGroups) : false,
  );
  const contextStickyAction = useStickyPinAction(
    contextMenuNote,
    contextMenuNote ? isNoteEffectivelyArchived(contextMenuNote, notesWorkspace.noteGroups) : false,
  );
  const toStickyMenuAction = (action: StickyPinAction | null): NotesStickyAction | undefined =>
    action
      ? {
          pinned: action.pinned,
          label: action.label,
          disabled: action.disabled,
          tooltip: action.tooltip,
          onSelect: () => {
            void action.run().then((outcome) => {
              const message = stickyPinFailureMessage(outcome);
              if (message) toast.showError(t('Sticky note not changed'), message);
            });
          },
        }
      : undefined;

  // Kept while the note's labels stay the same: the editor pane under it is memoized.
  const selectedLabelIds = selected?.labelIds;
  const noteLabels = useMemo(
    () => (selectedNoteId ? <NoteLabels key={selectedNoteId} noteId={selectedNoteId} labelIds={selectedLabelIds} byId={labelsById} /> : null),
    [selectedNoteId, selectedLabelIds, labelsById],
  );

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
      }}
      onDrop={onDropFiles}
      className={[
        'notes-page',
        'page--bleed',
        selected ? 'notes-page--mobile-detail' : 'notes-page--mobile-list',
        sidebarCollapsed ? 'notes-page--sidebar-collapsed' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      style={
        sidebarCollapsed
          ? undefined
          : { gridTemplateColumns: `minmax(0, ${sidebarWidth}px) 6px minmax(0, 1fr)` }
      }
    >
      <NotesSidebar
        groups={groups}
        forest={forest}
        allNotes={notesWorkspace.notes}
        sortMode={sortMode}
        onSortModeChange={setSortMode}
        selectedId={selectedId}
        bulkSelectedIds={bulkSelection.bulkIds}
        onNoteClick={onNoteClick}
        onNoteContextMenu={onNoteContextMenu}
        onCreateNote={onCreate}
        onOpenFile={window.cadence?.openNoteFile ? onOpenFile : undefined}
        onOpenArchive={openNotesArchive}
        onCreateGroup={onCreateGroup}
        onRenameGroup={onRenameGroup}
        onRemoveGroup={onRemoveGroup}
        onSetGroupArchived={onSetGroupArchived}
        onMoveGroup={onMoveGroup}
        onReorderGroup={onReorderGroup}
        isGroupExpanded={isExpanded}
        onToggleGroup={toggleExpanded}
        onExpandGroup={expandGroup}
        hasLock={lock.hasLock}
        hasRecovery={lock.hasRecovery}
        onOpenAddRecovery={lock.openAddRecovery}
        onOpenDisableLocking={lock.openDisableLocking}
        decrypted={decrypted}
        onNoteDrop={onNoteDrop}
        onCollapseSidebar={collapseSidebar}
        labels={labels}
        labelsById={labelsById}
        labelFilter={labelFilter.value}
        onLabelFilterChange={onLabelFilterChange}
      />

      {!sidebarCollapsed ? (
        <div
          className="notes-page__resize-handle"
          role="separator"
          aria-orientation="vertical"
          aria-label={t('Resize notes sidebar')}
          title={t('Resize notes sidebar')}
          onPointerDown={beginSidebarResize}
          onPointerMove={onSidebarResizeMove}
          onPointerUp={endSidebarResize}
          onPointerCancel={endSidebarResize}
        />
      ) : null}

      <section className="notes-page__main">
        {!selected ? (
          <div className="notes-page__placeholder">
            {sidebarCollapsed ? (
              <button
                type="button"
                className="notes-page__show-list-btn"
                title={t('Show notes list')}
                onClick={expandSidebar}
              >
                {t('Show notes list')}
              </button>
            ) : null}
            <p className="muted">
              {t('Select a note on the left, or create a new one.')}
            </p>
          </div>
        ) : (
          <>
            <NotesDetailHeader
              saveFlash={<SavedFlashConnected />}
              selected={selected}
              editorReady={editorReady}
              busy={lock.busy}
              aiEnabled={aiEnabled}
              sidebarCollapsed={sidebarCollapsed}
              onToggleSidebar={toggleSidebar}
              onBack={() => {
                pendingSelectNoteIdRef.current = null;
                createNoteEditIntentRef.current = null;
                setSelectedId(null);
              }}
              onExtractTasks={() =>
                setExtractorContext({
                  noteId: selected.id,
                  notes: notePlainText(selected, decryptedForSelected),
                })
              }
              onTogglePinned={onTogglePinned}
              onToggleArchive={onToggleArchive}
              onRequestAction={lock.requestAction}
              onHideSelected={hideSelected}
              onConfirmRemove={() => {
                if (selected.locked) return;
                lock.setConfirmRemoveId(selected.id);
              }}
              onOpenVersionHistory={() => versionHistory.setOpen(true)}
              versionHistoryAvailable={versionHistory.available}
              archivedViaList={
                selected.archived !== true &&
                isNoteEffectivelyArchived(selected, notesWorkspace.noteGroups)
              }
              onSaveToFile={fileActions.available ? () => void fileActions.saveSelected() : undefined}
              stickyAction={toStickyMenuAction(selectedStickyAction)}
            />

            {editorReady ? (
              <NoteTitleField
                key={selected.id}
                title={selected.title ?? ''}
                own={noteOwnTitle(selected, decryptedForSelected) !== null}
                firstLine={() => firstLineTitle(selected.locked ? (decryptedForSelected ?? {}) : selected, notePlainText(selected, decryptedForSelected))}
                onEdited={() => void tryAppendNoteRevision(null, noteSnapshotFromNote(selected), 'manual', { force: true, label: 'Before title change' })}
                onChange={(title) => patchNote(selected.id, { title }, { typing: true })}
                onDone={() => document.querySelector<HTMLElement>('.notes-page__editor .ProseMirror')?.focus()}
              />
            ) : null}

            {selected.locked && !editorReady ? (
              <NotesLockedView busy={lock.busy} onRequestAction={lock.requestAction} labels={noteLabels} />
            ) : (
              <NotesBodyEditor
                noteId={selected.id}
                editorBody={editorBody}
                editorBodyFormat={editorBodyFormat}
                editorReady={editorReady}
                editorAutoFocus={editorAutoFocus}
                onEditorAutoFocusHandled={clearEditorAutoFocus}
                onChangeBody={onChangeBody}
                attachmentUserId={user?.id ?? 'anonymous'}
                todoItems={notesWorkspace.todoItems}
                todoGroups={notesWorkspace.todoGroups}
                noteTodoLinks={notesWorkspace.noteTodoLinks}
                onOpenTask={onOpenTask}
                onLinkTodo={onLinkSelectedNoteTodo}
                onUnlinkTodo={onUnlinkSelectedNoteTodo}
                onCreateTaskFromSelection={onCreateTaskFromSelection}
                aiEnabled={aiEnabled}
                onAiAction={onAiAction}
                labels={noteLabels}
              />
            )}
          </>
        )}
      </section>

      {listContextMenu ? (
        <NotesListContextMenu
          x={listContextMenu.x}
          y={listContextMenu.y}
          noteIds={listContextMenu.noteIds}
          notes={notesWorkspace.notes}
          groups={movableGroups(groups)}
          onClose={() => setListContextMenu(null)}
          onPin={onBulkPin}
          onUnpin={onBulkUnpin}
          onMoveToGroup={onBulkMoveToGroup}
          onDelete={onBulkDelete}
          onLabels={onLabelNotes}
          stickyAction={toStickyMenuAction(contextStickyAction)}
        />
      ) : null}

      {labelsFor ? (
        <RecordLabelPicker targets={labelsFor} anchor={labelsFor} onClose={(restore) => {
            setLabelsFor(null);
            // The menu it came from is gone; its note's row is what was in use.
            if (restore) document.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(labelsFor.noteIds[0] ?? '')}"]`)?.focus({ preventScroll: true });
          }} />
      ) : null}

      {extractorContext ? (
        <Suspense fallback={null}>
          <AITaskExtractorDialog
            open
            onClose={() => setExtractorContext(null)}
            sourceNoteId={extractorContext.noteId}
            initialNotes={extractorContext.notes}
          />
        </Suspense>
      ) : null}

      {aiPanel ? (
        <Suspense fallback={null}>
          {aiPanel.kind === 'visualize' ? (
            <AIVisualizeDialog
              open
              onClose={() => setAiPanel(null)}
              text={aiPanel.text}
              target={aiPanel.target}
              beforeApply={saveRestorePoint}
              noteUnlocked={!!selected?.locked}
            />
          ) : (
            <AIChallengeDialog
              open
              onClose={() => setAiPanel(null)}
              text={aiPanel.text}
              target={aiPanel.target}
              beforeApply={saveRestorePoint}
              noteUnlocked={!!selected?.locked}
            />
          )}
        </Suspense>
      ) : null}

      <NotesLockDialogs notes={notesWorkspace.notes} data={notesWorkspace as AppData} lock={lock} />

      {selected ? (
        <NotesVersionHistoryPanel
          noteId={selected.id}
          attachmentUserId={user?.id ?? 'anonymous'}
          history={versionHistory}
        />
      ) : null}
    </div>
  );
}
