import { useMemo } from 'react';
import { Button } from '../../components/ui/Button';
import { useAppDataSelector } from '../../providers/AppDataContext';
import type { AgentGrants } from '../../lib/agentAccess/scope';
import type { AppData } from '../../model';
import { NO_WRITE } from '../../lib/agentAccess/scope';
import { noteListRows, toggleId, toggleNoteList, toggleNoteListEdit, toggleNoteListWrite, withWrite } from './agentLists';
import type { PreviewTarget } from './AgentPreviewDialog';
import { t, tc, tn } from '../../lib/i18n';

const selectNoteGroups = (d: AppData) => d.noteGroups;
const selectTodoGroups = (d: AppData) => d.todoGroups;

/** The note and task lists as checkboxes: ticked ones can be read by assistants, and changed with a second tick. */
export function AgentListPicker({ grants, onChange, onPreview, disabled }: {
  grants: AgentGrants;
  onChange: (next: AgentGrants) => void;
  onPreview?: (target: PreviewTarget) => void;
  disabled?: boolean;
}) {
  const noteGroups = useAppDataSelector(selectNoteGroups);
  const todoGroups = useAppDataSelector(selectTodoGroups);
  const rows = useMemo(() => noteListRows(noteGroups), [noteGroups]);
  const taskLists = useMemo(() => todoGroups.filter((g) => !g.archived), [todoGroups]);
  const preview = (label: string, target: PreviewTarget) =>
    onPreview ? (
      <Button type="button" variant="ghost" aria-label={t('Preview {list} as an assistant', { list: label })} onClick={() => onPreview(target)}>
        {t('Preview')}
      </Button>
    ) : null;

  const write = grants.write ?? NO_WRITE;
  /** Offered only for a list that is open: nothing can be changed that cannot be read. */
  const mayChange = (name: string, what: string, on: boolean, onToggle: (on: boolean) => void) => (
    <label className="agent-access__write">
      <input type="checkbox" aria-label={t('{what} in {list}', { what, list: name })} checked={on} onChange={(e) => onToggle(e.target.checked)} />
      <span className="small">{what}</span>
    </label>
  );

  return (
    <>
      <fieldset className="agent-access__lists" disabled={disabled}>
        <legend>{t('Note lists')}</legend>
        {rows.map((row) => {
          const open = grants.noteLists.includes(row.id);
          const closedInside = open ? row.children.filter((c) => !grants.noteLists.includes(c)).length : 0;
          return (
            <div key={row.id} className="agent-access__list" style={{ paddingInlineStart: row.depth * 18 }}>
              <label>
                <input type="checkbox" checked={open} onChange={(e) => onChange(toggleNoteList(grants, row, e.target.checked))} />
                <span>{row.name}</span>
              </label>
              {closedInside > 0 ? (
                <span className="muted small">{tn(closedInside, '1 list inside is closed', '{n} lists inside are closed')}</span>
              ) : null}
              {open ? mayChange(row.name, t('Can add and label notes'), write.noteLists.includes(row.id), (on) => onChange(toggleNoteListWrite(grants, row, on))) : null}
              {open ? mayChange(row.name, t('Can edit notes'), write.editNoteLists?.includes(row.id) === true, (on) => onChange(toggleNoteListEdit(grants, row, on))) : null}
              {preview(row.name, { name: row.name, list: { noteList: row.id } })}
            </div>
          );
        })}
        <div className="agent-access__list">
          <label>
            <input type="checkbox" checked={grants.unlistedNotes} onChange={(e) => onChange(withWrite({ ...grants, unlistedNotes: e.target.checked }, grants.write))} />
            <span>{t('Notes in no list')}</span>
          </label>
          {grants.unlistedNotes ? mayChange(tc('agent list', 'no list'), t('Can add and label notes'), write.unlistedNotes, (on) => onChange(withWrite(grants, { ...write, unlistedNotes: on }))) : null}
          {grants.unlistedNotes ? mayChange(tc('agent list', 'no list'), t('Can edit notes'), write.editUnlistedNotes === true, (on) => onChange(withWrite(grants, { ...write, editUnlistedNotes: on }))) : null}
          {preview(t('notes in no list'), { name: t('Notes in no list'), list: 'unlistedNotes' })}
        </div>
      </fieldset>

      <fieldset className="agent-access__lists" disabled={disabled}>
        <legend>{t('Task lists')}</legend>
        {taskLists.map((g) => (
          <div key={g.id} className="agent-access__list">
            <label>
              <input
                type="checkbox"
                checked={grants.taskLists.includes(g.id)}
                onChange={(e) => onChange(withWrite({ ...grants, taskLists: toggleId(grants.taskLists, g.id, e.target.checked) }, grants.write))}
              />
              <span>{g.name}</span>
            </label>
            {grants.taskLists.includes(g.id)
              ? mayChange(g.name, t('Can add and change tasks'), write.taskLists.includes(g.id), (on) =>
                  onChange(withWrite(grants, { ...write, taskLists: toggleId(write.taskLists, g.id, on) })),
                )
              : null}
            {preview(g.name, { name: g.name, list: { taskList: g.id } })}
          </div>
        ))}
      </fieldset>
      <p className="muted small">
        {t(
          'A note or task moved into an open list becomes readable. A list you make inside an open one starts closed. Changing tasks means their status, box in Planning, title, date and priority, adding sub-tasks, moving them, linking open notes to them, adding to their details or changing a phrase there, and archiving finished ones. Finished tasks stay in what assistants can report, by title and date, also after you archive them. Assistants cannot delete anything.',
        )}
      </p>
      <p className="muted small">
        {t(
          'Editing notes means changing the title, adding text or changing a phrase in notes that are already there. The earlier version stays in the note’s version history. Text inside a note can try to talk an assistant into changing other notes, so allow this only where you need it.',
        )}
      </p>
    </>
  );
}
