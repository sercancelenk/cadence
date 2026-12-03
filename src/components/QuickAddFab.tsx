import {
  Suspense,
  lazy,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAccount } from '../AccountContext';
import { useAppDataActions, useAppDataSelector } from '../AppDataContext';
import type { AppData } from '../model';
import {
  richBodyFieldsIsEmpty,
  richTextPayloadToBodyFields,
  type RichTextBodyFields,
} from '../lib/richTextBody';
import {
  PATH_LOGIN,
  PATH_NOTES,
  PATH_REGISTER,
  PATH_SETTINGS,
  PATH_TODOS,
  PATH_UTILITIES_TOOLS_SKETCH,
} from '../lib/routes';
import { AutoResizeTextarea } from './ui/AutoResizeTextarea';
import {
  QUICK_ADD_MENU_EVENT,
  QUICK_ADD_OPEN_EVENT,
  type QuickAddMode,
  type QuickAddOpenDetail,
} from '../lib/quickAddEvents';
import { IcListTodo, IcPencil, IcPlus, IcStickyNote, IcX } from './icons';

const RichTextEditor = lazy(() =>
  import('./ui/RichTextEditor').then((m) => ({ default: m.RichTextEditor })),
);

type Mode = QuickAddMode;

function emptyBodyFields(): RichTextBodyFields {
  return { body: '', bodyFormat: undefined, bodyPlainText: undefined };
}

function todoBodyExtras(fields: RichTextBodyFields) {
  // Image-only / table-only docs have empty plainText but must still save.
  if (richBodyFieldsIsEmpty(fields)) return undefined;
  return {
    body: fields.body,
    bodyFormat: fields.bodyFormat,
    bodyPlainText: fields.bodyPlainText,
  };
}

/**
 * Floating "+" button anchored to the bottom-right corner of the app
 * shell. Tapping it pops a small upward menu with shortcuts to create
 * a new task or note from anywhere — no need to navigate to /todos or
 * /notes first. Each shortcut opens a focused dialog that gathers
 * just enough fields to create the item, then drops the user on the
 * matching page so they can keep iterating.
 */
export function QuickAddFab() {
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [mode, setMode] = useState<Mode | null>(null);
  const modeRef = useRef<Mode | null>(null);
  modeRef.current = mode;
  const rootRef = useRef<HTMLDivElement | null>(null);

  const onAuthPage =
    location.pathname.startsWith(PATH_LOGIN) || location.pathname.startsWith(PATH_REGISTER);
  // Settings is a fill-height pane with its own scroller — the FAB covers
  // the bottom of the detail body (PIN / Storage actions) for no benefit.
  const onSettingsPage = location.pathname.startsWith(PATH_SETTINGS);
  // Sketch is a full-bleed board: the cluster sits on top of the canvas and covers
  // Excalidraw's own help button, and the Sketch shortcut would point at this very page.
  const onSketchPage = location.pathname.startsWith(PATH_UTILITIES_TOOLS_SKETCH);
  const onSketchPageRef = useRef(onSketchPage);
  onSketchPageRef.current = onSketchPage;

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (!rootRef.current) return;
      if (!rootRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (onAuthPage) return;
    const onOpenDialog = (e: Event) => {
      const detail = (e as CustomEvent<QuickAddOpenDetail>).detail;
      if (detail?.mode !== 'task' && detail?.mode !== 'note') return;
      // Never replace an in-progress draft from ⌘K / external open.
      if (modeRef.current) return;
      setMenuOpen(false);
      setMode(detail.mode);
    };
    const onOpenMenu = () => {
      if (modeRef.current) return;
      // The "+" is not rendered on Sketch, so an open menu would be invisible and
      // would show up open when the user leaves the page.
      if (onSketchPageRef.current) return;
      setMenuOpen(true);
    };
    window.addEventListener(QUICK_ADD_OPEN_EVENT, onOpenDialog);
    window.addEventListener(QUICK_ADD_MENU_EVENT, onOpenMenu);
    return () => {
      window.removeEventListener(QUICK_ADD_OPEN_EVENT, onOpenDialog);
      window.removeEventListener(QUICK_ADD_MENU_EVENT, onOpenMenu);
    };
  }, [onAuthPage]);

  // A menu left open when the route changes to Sketch (e.g. via the command palette) would be
  // invisible there and reappear open on the next page.
  useEffect(() => {
    if (onSketchPage) setMenuOpen(false);
  }, [onSketchPage]);

  if (onAuthPage || onSettingsPage) return null;
  // On Sketch only the buttons are hidden. A quick-add dialog that is already open (or opened from
  // the command palette) keeps rendering so its draft is never discarded by a route change.
  if (onSketchPage && !mode) return null;

  const openMode = (m: Mode) => {
    setMode(m);
    setMenuOpen(false);
  };

  // Keep one tree shape on every route: the dialog must stay at the same child position, or React
  // remounts it when the route moves to / from Sketch, which drops the typed draft and leaves the
  // provisional note behind.
  return (
    <div ref={rootRef} className="quick-fab">
      {menuOpen && !onSketchPage ? (
        <div className="quick-fab__menu" role="menu" aria-label="Quick add">
          <button
            type="button"
            role="menuitem"
            className="quick-fab__menu-item"
            title="Add task"
            onClick={() => openMode('task')}
          >
            <span className="quick-fab__menu-ic" aria-hidden>
              <IcListTodo size={16} />
            </span>
            <span>Add task</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="quick-fab__menu-item"
            title="Add note"
            onClick={() => openMode('note')}
          >
            <span className="quick-fab__menu-ic" aria-hidden>
              <IcStickyNote size={16} />
            </span>
            <span>Add note</span>
          </button>
        </div>
      ) : null}

      {onSketchPage ? null : (
        <div className="quick-fab__row">
          {mode ? null : (
            <button
              type="button"
              className="quick-fab__btn quick-fab__btn--secondary"
              aria-label="Open Sketch"
              title="Open Sketch"
              onClick={() => {
                setMenuOpen(false);
                navigate(PATH_UTILITIES_TOOLS_SKETCH);
              }}
            >
              <IcPencil size={20} />
            </button>
          )}
          <button
            type="button"
            className={`quick-fab__btn${menuOpen ? ' quick-fab__btn--open' : ''}`}
            aria-label={menuOpen ? 'Close quick add menu' : 'Open quick add menu'}
            title={menuOpen ? 'Close quick add menu' : 'Open quick add menu'}
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            onClick={() => setMenuOpen((o) => !o)}
          >
            <IcPlus size={26} strokeWidth={2.5} />
          </button>
        </div>
      )}

      {mode ? <QuickAddDialog mode={mode} onClose={() => setMode(null)} /> : null}
    </div>
  );
}

type DialogProps = {
  mode: Mode;
  onClose: () => void;
};

const LAST_LIST_KEY = 'cadence.quickadd.lastList';
const NEW_LIST_TOKEN = '__new__';

const selectQuickAddSlice = (d: AppData) => ({ todoGroups: d.todoGroups, hasNotesLock: !!d.notesLock });
const quickAddSliceEqual = (
  a: ReturnType<typeof selectQuickAddSlice>,
  b: ReturnType<typeof selectQuickAddSlice>,
) => a.todoGroups === b.todoGroups && a.hasNotesLock === b.hasNotesLock;

function QuickAddDialog({ mode, onClose }: DialogProps) {
  const { addTodoGroup, addTodoItem, addNote, patchNote, removeNote, getLatestSnapshot } =
    useAppDataActions();
  const { todoGroups, hasNotesLock } = useAppDataSelector(selectQuickAddSlice, quickAddSliceEqual);
  const { user } = useAccount();
  const navigate = useNavigate();

  const activeGroups = useMemo(
    () => todoGroups.filter((g) => !g.archived).sort((a, b) => a.sortOrder - b.sortOrder),
    [todoGroups],
  );

  const initialGroupId = useMemo(() => {
    try {
      const stored = localStorage.getItem(LAST_LIST_KEY);
      if (stored && activeGroups.some((g) => g.id === stored)) return stored;
    } catch {
      /* ignore */
    }
    return activeGroups[0]?.id ?? todoGroups[0]?.id ?? '';
  }, [activeGroups, todoGroups]);

  const [title, setTitle] = useState('');
  const [bodyFields, setBodyFields] = useState<RichTextBodyFields>(() => emptyBodyFields());
  const [noteId, setNoteId] = useState<string | null>(null);
  const [groupId, setGroupId] = useState(initialGroupId);
  const [newListName, setNewListName] = useState('');
  const [creatingList, setCreatingList] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const provisionalNoteIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (mode !== 'note' || noteId) return;
    const id = addNote();
    provisionalNoteIdRef.current = id;
    setNoteId(id);
  }, [mode, noteId, addNote]);

  const sweepPristineProvisionalNote = () => {
    // Cancel / teardown of a never-submitted note should not leave an empty row.
    const provisionalId = provisionalNoteIdRef.current;
    if (
      mode !== 'note' ||
      !provisionalId ||
      title.trim() ||
      !richBodyFieldsIsEmpty(bodyFields)
    ) {
      return;
    }
    // Read the note as it is now, without subscribing this dialog to every note edit.
    const note = getLatestSnapshot().notes.find((n) => n.id === provisionalId);
    const stillPristine =
      note &&
      !(note.title ?? '').trim() &&
      richBodyFieldsIsEmpty({
        body: note.body ?? '',
        bodyFormat: note.bodyFormat,
        bodyPlainText: note.bodyPlainText,
      });
    if (stillPristine) {
      removeNote(provisionalId);
      provisionalNoteIdRef.current = null;
    }
  };
  const sweepPristineRef = useRef(sweepPristineProvisionalNote);
  sweepPristineRef.current = sweepPristineProvisionalNote;

  const closeDialog = () => {
    sweepPristineProvisionalNote();
    onClose();
  };
  const closeDialogRef = useRef(closeDialog);
  closeDialogRef.current = closeDialog;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeDialogRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      // Route/auth teardown must not leave an empty provisional note behind.
      sweepPristineRef.current();
    };
  }, []);

  const taskTargetReady =
    creatingList ? newListName.trim().length > 0 : !!groupId && groupId !== NEW_LIST_TOKEN;

  const bodyHasContent = !richBodyFieldsIsEmpty(bodyFields);

  const canSubmit =
    mode === 'task'
      ? title.trim().length > 0 && taskTargetReady
      : title.trim().length > 0 || bodyHasContent;

  const attachmentUserId = user?.id ?? 'anonymous';

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (!canSubmit) return;
    if (mode === 'task') {
      const trimmedTitle = title.trim();
      const targetGroupId = creatingList ? addTodoGroup(newListName.trim()) : groupId;
      addTodoItem(targetGroupId, trimmedTitle, todoBodyExtras(bodyFields));
      try {
        localStorage.setItem(LAST_LIST_KEY, targetGroupId);
      } catch {
        /* ignore */
      }
      onClose();
      navigate(PATH_TODOS);
      return;
    }
    const id = noteId ?? addNote();
    provisionalNoteIdRef.current = null;
    const notePatch: Parameters<typeof patchNote>[1] = {
      title: title.trim() || 'Untitled',
    };
    if (bodyHasContent) {
      notePatch.body = bodyFields.body;
      notePatch.bodyFormat = bodyFields.bodyFormat;
      notePatch.bodyPlainText = bodyFields.bodyPlainText;
    }
    patchNote(id, notePatch);
    onClose();
    navigate(PATH_NOTES);
  };

  const isTask = mode === 'task';

  return (
    <div className="quick-add-backdrop" role="dialog" aria-modal="true" onClick={closeDialog}>
      <form
        className="quick-add-dialog"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <header className="quick-add-dialog__header">
          <span className="quick-add-dialog__icon" aria-hidden>
            {isTask ? <IcListTodo size={18} /> : <IcStickyNote size={18} />}
          </span>
          <h2 className="quick-add-dialog__title">{isTask ? 'New task' : 'New note'}</h2>
          <button type="button" className="quick-add-dialog__close" aria-label="Close" title="Close" onClick={closeDialog}>
            <IcX size={18} />
          </button>
        </header>

        <div className="quick-add-dialog__body">
          {isTask ? (
            <>
              <label className="quick-add-dialog__field">
                <span className="quick-add-dialog__label">Task</span>
                <AutoResizeTextarea
                  className="textarea quick-add-dialog__textarea"
                  placeholder="What needs to get done?"
                  value={title}
                  autoFocus
                  minRows={2}
                  maxRows={6}
                  ariaLabel="Task title"
                  onChange={setTitle}
                  onSubmit={() => submit()}
                  onCancel={closeDialog}
                />
              </label>
              <div className="quick-add-dialog__field">
                <span className="quick-add-dialog__label">List</span>
                {creatingList ? (
                  <div className="quick-add-dialog__new-list">
                    <input
                      className="input"
                      placeholder="New list name"
                      value={newListName}
                      autoFocus
                      onChange={(e) => setNewListName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          e.stopPropagation();
                          setCreatingList(false);
                          setNewListName('');
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => {
                        setCreatingList(false);
                        setNewListName('');
                      }}
                    >
                      Use existing
                    </button>
                  </div>
                ) : (
                  <select
                    className="select"
                    value={groupId}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === NEW_LIST_TOKEN) {
                        setCreatingList(true);
                        return;
                      }
                      setGroupId(v);
                    }}
                  >
                    {activeGroups.length === 0 ? (
                      <option value="" disabled>
                        No lists yet — create one
                      </option>
                    ) : null}
                    {activeGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                    <option value={NEW_LIST_TOKEN}>＋ New list…</option>
                  </select>
                )}
              </div>
              {showDetails ? (
                <label className="quick-add-dialog__field">
                  <span className="quick-add-dialog__label">Details</span>
                  <Suspense fallback={<div className="quick-add-dialog__loading muted small">Loading editor…</div>}>
                    <RichTextEditor
                      value={bodyFields.body}
                      valueFormat={bodyFields.bodyFormat ?? 'auto'}
                      onChange={(payload) => setBodyFields(richTextPayloadToBodyFields(payload))}
                      placeholder="Optional details — paste screenshots, add tables…"
                      minHeight={140}
                      attachmentScope={{ documentKind: 'todo', documentId: `quickadd-${groupId}` }}
                      attachmentUserId={attachmentUserId}
                    />
                  </Suspense>
                </label>
              ) : null}
            </>
          ) : (
            <>
              <label className="quick-add-dialog__field">
                <span className="quick-add-dialog__label">Title</span>
                <input
                  className="input"
                  placeholder="Untitled"
                  value={title}
                  autoFocus
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              <label className="quick-add-dialog__field">
                <span className="quick-add-dialog__label">Body</span>
                <Suspense fallback={<div className="quick-add-dialog__loading muted small">Loading editor…</div>}>
                  {noteId ? (
                    <RichTextEditor
                      value={bodyFields.body}
                      valueFormat={bodyFields.bodyFormat ?? 'auto'}
                      onChange={(payload) => setBodyFields(richTextPayloadToBodyFields(payload))}
                      placeholder="Write here…"
                      minHeight={180}
                      attachmentScope={{ documentKind: 'note', documentId: noteId }}
                      attachmentUserId={attachmentUserId}
                    />
                  ) : (
                    <div className="quick-add-dialog__loading muted small">Preparing editor…</div>
                  )}
                </Suspense>
              </label>
              {hasNotesLock ? (
                <p className="quick-add-dialog__hint muted small">
                  Notes are encrypted. This note will be added unlocked; you can lock it from the Notes page
                  after it&apos;s created.
                </p>
              ) : null}
            </>
          )}
        </div>

        <footer className="quick-add-dialog__footer">
          {isTask ? (
            <button
              type="button"
              className="quick-add-dialog__details-toggle"
              aria-expanded={showDetails}
              onClick={() => setShowDetails((v) => !v)}
            >
              <IcStickyNote size={14} />
              <span>{showDetails ? 'Hide details' : 'Add details'}</span>
            </button>
          ) : (
            <span />
          )}
          <div className="app-modal__actions">
            <button type="button" className="app-modal__btn-cancel" onClick={closeDialog}>
              Cancel
            </button>
            <button type="submit" className="app-modal__btn-confirm" disabled={!canSubmit}>
              {isTask ? 'Add task' : 'Add note'}
            </button>
          </div>
        </footer>
      </form>
    </div>
  );
}
