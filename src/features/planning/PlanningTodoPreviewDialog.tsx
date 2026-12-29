import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AppModal } from '../../components/ui/AppModal';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import { RichTextEditor } from '../../components/ui/RichTextEditor';
import { plainTextFromBodyFields, richTextPayloadToBodyFields, type RichTextBodyFields } from '../../lib/richTextBody';
import { PATH_TODOS } from '../../lib/routes';
import { PRIORITY_OPTIONS, TODO_STATUS_OPTIONS, isTodoOpen, type Priority, type TodoGroup, type TodoItem, type TodoStatus } from '../../model';
import { registerTodoEditorBusy } from '../../lib/todoEditorBusy';
import { t, tc, tn } from '../../lib/i18n';
import { PlanningSubtaskSection } from './PlanningSubtaskSection';
import { itemToBodyFields, todoBodyPatchFromFields } from '../todos/todoBody';

/**
 * `dueAt: ''` and `priority: ''` clear the field; `updateTodoItem` reads an
 * omitted or `undefined` field as "keep", so a clear must never be `undefined`.
 */
export type PlanningTodoPatch = Partial<
  Pick<TodoItem, 'title' | 'body' | 'bodyFormat' | 'bodyPlainText' | 'groupId' | 'dueAt' | 'status'>
> & { priority?: Priority | '' };

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO → value for `<input type="datetime-local">`, in local time. Empty when unset or unreadable. */
export function isoToLocalInput(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `datetime-local` value → ISO. Undefined for an empty or unreadable value. */
export function localInputToIso(value: string): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export type PlanningTodoDraft = {
  title: string;
  status: TodoStatus;
  priority: Priority | '';
  groupId: string;
  due: string;
  body: RichTextBodyFields;
  bodyTouched: boolean;
};

export function draftFromItem(item: TodoItem): PlanningTodoDraft {
  return {
    title: item.title,
    status: item.status,
    priority: item.priority ?? '',
    groupId: item.groupId,
    due: isoToLocalInput(item.dueAt),
    body: itemToBodyFields(item),
    bodyTouched: false,
  };
}

/**
 * Only the fields the user actually changed, compared with `item` as it was when
 * the dialog opened. An untouched due date keeps its exact stored value (seconds
 * included); an untouched body is never rewritten. A cleared due date or priority
 * is sent as `''`, which `updateTodoItem` stores as unset.
 */
export function planningTodoPatchFromDraft(item: TodoItem, draft: PlanningTodoDraft): PlanningTodoPatch {
  const patch: PlanningTodoPatch = {};
  const title = draft.title.trim();
  if (title && title !== item.title) patch.title = title;
  if (draft.status !== item.status) patch.status = draft.status;
  if ((draft.priority || undefined) !== (item.priority || undefined)) patch.priority = draft.priority;
  if (draft.groupId !== item.groupId) patch.groupId = draft.groupId;
  if (draft.due !== isoToLocalInput(item.dueAt)) {
    // An unreadable value is not a clear: leave the stored date alone.
    const dueAt = draft.due ? localInputToIso(draft.due) : '';
    if (dueAt !== undefined) patch.dueAt = dueAt;
  }
  if (draft.bodyTouched) {
    const next = todoBodyPatchFromFields(draft.body);
    const changed =
      (next.body ?? '') !== (item.body ?? '') ||
      (next.bodyFormat ?? undefined) !== (item.bodyFormat ?? undefined) ||
      plainTextFromBodyFields(item) !==
        plainTextFromBodyFields({ body: next.body, bodyFormat: next.bodyFormat, bodyPlainText: next.bodyPlainText });
    if (changed) Object.assign(patch, next);
  }
  return patch;
}

export type PlanningTodoPreviewDialogProps = {
  item: TodoItem;
  groups: TodoGroup[];
  attachmentUserId?: string;
  /**
   * Writes the changed fields. Returns false when the save was refused. `withSubtasks`: the user chose to close the
   * open sub-tasks with the task.
   */
  onSave: (patch: PlanningTodoPatch, options?: { withSubtasks: boolean }) => boolean;
  onClose: () => void;
  /** The sub-tasks of a parent (live), with what may be done to them; left out for a sub-task. */
  subtasks?: readonly TodoItem[];
  onSubtaskStatus?: (id: string, status: TodoStatus) => void;
  onAddSubtask?: (title: string) => void;
  /** For a sub-task: its parent, which the dialog can switch to. */
  parent?: Pick<TodoItem, 'id' | 'title'>;
  onOpenTask?: (id: string) => void;
};

/**
 * Edit a planning task without leaving the matrix: title, notes, status,
 * priority, list and due date. Only the fields changed here are written, on
 * Save, so a change made elsewhere while the dialog is open is not overwritten.
 * With unsaved edits, Escape, Cancel and Open in To-dos ask before discarding,
 * and a backdrop click does nothing.
 */
export function PlanningTodoPreviewDialog({
  item,
  groups,
  attachmentUserId,
  onSave,
  onClose,
  subtasks,
  onSubtaskStatus,
  onAddSubtask,
  parent,
  onOpenTask,
}: PlanningTodoPreviewDialogProps) {
  const { confirm } = useConfirm();
  const navigate = useNavigate();
  // The item as it was when the dialog opened: the baseline for "what the user changed".
  const [opened] = useState<TodoItem>(item);
  const [draft, setDraft] = useState<PlanningTodoDraft>(() => draftFromItem(opened));
  const patch = useMemo(() => planningTodoPatchFromDraft(opened, draft), [opened, draft]);
  const dirty = Object.keys(patch).length > 0;
  const titleMissing = !draft.title.trim();
  const confirming = useRef(false);
  // An outside writer (an AI agent) must not change the task while it is open here.
  useEffect(() => registerTodoEditorBusy(opened.id), [opened.id]);
  const openSubtasks = (subtasks ?? []).filter((t) => isTodoOpen(t.status)).length;
  const closingStatus = draft.status === 'done' || draft.status === 'cancelled';
  const asksSubtasks = closingStatus && isTodoOpen(opened.status) && openSubtasks > 0;
  const [subtaskChoice, setSubtaskChoice] = useState<'all' | 'one' | null>(null);
  const choiceMissing = asksSubtasks && subtaskChoice === null;
  const set = <K extends keyof PlanningTodoDraft>(key: K, value: PlanningTodoDraft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const save = () => {
    if (titleMissing || choiceMissing) return;
    const saved = () => (asksSubtasks ? onSave(patch, { withSubtasks: subtaskChoice === 'all' }) : onSave(patch));
    if (!dirty || saved()) onClose();
  };

  /** Closes right away when nothing changed; otherwise only after the user agrees to discard. */
  const requestClose = (then?: () => void) => {
    if (!dirty) {
      onClose();
      then?.();
      return;
    }
    // Escape inside the confirm dialog also reaches this modal's key handler: ignore it there.
    if (confirming.current) return;
    confirming.current = true;
    void confirm({
      title: t('Discard your changes?'),
      description: t('Your edits to this task have not been saved.'),
      confirmLabel: tc('leaveUnsaved', 'Discard'),
      cancelLabel: t('Keep editing'),
      danger: true,
    }).then((discard) => {
      confirming.current = false;
      if (!discard) return;
      onClose();
      then?.();
    });
  };

  const todosHref = `${PATH_TODOS}?focus=${encodeURIComponent(opened.id)}`;

  return (
    <AppModal
      onClose={() => requestClose()}
      onEscape={() => requestClose()}
      closeOnBackdrop={!dirty}
      title={t('Edit task')}
      size="lg"
      layout="flex"
      bodyClassName="planning-todo-preview__body"
      footer={
        <div className="planning-todo-preview__footer">
          <Link
            to={todosHref}
            className="btn btn--ghost planning-todo-preview__open"
            onClick={(e) => {
              if (!dirty) {
                onClose();
                return;
              }
              e.preventDefault();
              requestClose(() => navigate(todosHref));
            }}
          >
            {t('Open in To-dos')}
          </Link>
          <button type="button" className="btn btn--ghost" onClick={() => requestClose()}>
            {t('Cancel')}
          </button>
          <button type="button" className="btn btn--primary" onClick={save} disabled={titleMissing || choiceMissing}>
            {dirty ? t('Save') : tc('close', 'Done')}
          </button>
        </div>
      }
    >
      <form
        className="planning-edit"
        aria-label={t('Edit task')}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            save();
          }
        }}
      >
        <label className="planning-edit__field planning-edit__field--title">
          <span className="planning-edit__label">{t('Title')}</span>
          <input
            value={draft.title}
            onChange={(e) => set('title', e.target.value)}
            aria-invalid={titleMissing}
            autoFocus
            required
          />
        </label>
        <div className="planning-edit__row">
          <label className="planning-edit__field">
            <span className="planning-edit__label">{t('Status')}</span>
            <select value={draft.status} onChange={(e) => set('status', e.target.value as TodoStatus)}>
              {TODO_STATUS_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="planning-edit__field">
            <span className="planning-edit__label">{t('Priority')}</span>
            <select value={draft.priority} onChange={(e) => set('priority', e.target.value as Priority | '')}>
              <option value="">{t('None')}</option>
              {PRIORITY_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="planning-edit__field">
            <span className="planning-edit__label">{t('List')}</span>
            <select value={draft.groupId} onChange={(e) => set('groupId', e.target.value)}>
              {groups.some((g) => g.id === draft.groupId) ? null : <option value={draft.groupId}>{t('List')}</option>}
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          </label>
          <label className="planning-edit__field">
            <span className="planning-edit__label">{t('Due')}</span>
            <span className="planning-edit__due">
              <input type="datetime-local" value={draft.due} onChange={(e) => set('due', e.target.value)} />
              {draft.due ? (
                <button type="button" className="btn btn--ghost btn--small" onClick={() => set('due', '')}>
                  {t('Clear')}
                </button>
              ) : null}
            </span>
          </label>
        </div>
        <div className="planning-edit__field">
          <span className="planning-edit__label">{tc('todoBody', 'Notes')}</span>
          <div className="planning-todo-preview__editor">
            <RichTextEditor
              value={draft.body.body}
              valueFormat={draft.body.bodyFormat ?? 'auto'}
              onChange={(payload) => setDraft((d) => ({ ...d, body: richTextPayloadToBodyFields(payload), bodyTouched: true }))}
              onChangeDebounceMs={0}
              placeholder={t('Details…')}
              minHeight={160}
              attachmentScope={{ documentKind: 'todo', documentId: opened.id }}
              attachmentUserId={attachmentUserId}
            />
          </div>
        </div>
        {asksSubtasks ? (
          <fieldset className="planning-edit__finish">
            <legend className="planning-edit__label">
              {tn(openSubtasks, '{n} sub-task is still open', '{n} sub-tasks are still open')}
            </legend>
            <label>
              <input type="radio" name="planning-finish" checked={subtaskChoice === 'all'} onChange={() => setSubtaskChoice('all')} />
              {draft.status === 'cancelled' ? t('Cancel those too') : t('Finish those too')}
            </label>
            <label>
              <input type="radio" name="planning-finish" checked={subtaskChoice === 'one'} onChange={() => setSubtaskChoice('one')} />
              {t('Only this one')}
            </label>
          </fieldset>
        ) : null}
        {parent ? (
          <p className="planning-edit__field">
            <span className="planning-edit__label">{t('Sub-task of')}</span>
            {onOpenTask ? (
              <button type="button" className="planning-subtasks__parent" onClick={() => requestClose(() => onOpenTask(parent.id))}>
                ↳ {parent.title}
              </button>
            ) : (
              <span>↳ {parent.title}</span>
            )}
          </p>
        ) : subtasks && onSubtaskStatus ? (
          <PlanningSubtaskSection subtasks={subtasks} onStatus={onSubtaskStatus} onAdd={onAddSubtask} />
        ) : null}
        {opened.status !== draft.status && (draft.status === 'done' || draft.status === 'cancelled') ? (
          <p className="planning-edit__note muted small">{t('Done and cancelled tasks leave Planning when you save.')}</p>
        ) : null}
      </form>
    </AppModal>
  );
}

/** Resolve list name for a todo (shared by matrix + focus strip). */
export function planningGroupNameForItem(item: TodoItem, groups: TodoGroup[]): string {
  return groups.find((g) => g.id === item.groupId)?.name ?? t('List');
}
