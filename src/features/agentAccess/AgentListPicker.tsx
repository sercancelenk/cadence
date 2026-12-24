import { useMemo } from 'react';
import { Button } from '../../components/ui/Button';
import { useAppDataSelector } from '../../providers/AppDataContext';
import type { AgentGrants } from '../../lib/agentAccess/scope';
import type { AppData } from '../../model';
import { noteListRows, toggleId, toggleNoteList } from './agentLists';
import type { PreviewTarget } from './AgentPreviewDialog';

const selectNoteGroups = (d: AppData) => d.noteGroups;
const selectTodoGroups = (d: AppData) => d.todoGroups;

/** The note and task lists as checkboxes: ticked ones can be read by agents. */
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
      <Button type="button" variant="ghost" aria-label={`Preview ${label} as an agent`} onClick={() => onPreview(target)}>
        Preview
      </Button>
    ) : null;

  return (
    <>
      <fieldset className="agent-access__lists" disabled={disabled}>
        <legend>Note lists agents can read</legend>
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
                <span className="muted small">{closedInside === 1 ? '1 list inside is closed' : `${closedInside} lists inside are closed`}</span>
              ) : null}
              {preview(row.name, { name: row.name, list: { noteList: row.id } })}
            </div>
          );
        })}
        <div className="agent-access__list">
          <label>
            <input type="checkbox" checked={grants.unlistedNotes} onChange={(e) => onChange({ ...grants, unlistedNotes: e.target.checked })} />
            <span>Notes in no list</span>
          </label>
          {preview('notes in no list', { name: 'Notes in no list', list: 'unlistedNotes' })}
        </div>
      </fieldset>

      <fieldset className="agent-access__lists" disabled={disabled}>
        <legend>Task lists agents can read</legend>
        {taskLists.map((g) => (
          <div key={g.id} className="agent-access__list">
            <label>
              <input
                type="checkbox"
                checked={grants.taskLists.includes(g.id)}
                onChange={(e) => onChange({ ...grants, taskLists: toggleId(grants.taskLists, g.id, e.target.checked) })}
              />
              <span>{g.name}</span>
            </label>
            {preview(g.name, { name: g.name, list: { taskList: g.id } })}
          </div>
        ))}
      </fieldset>
      <p className="muted small">
        A note or task moved into an open list becomes readable. A list you make inside an open one starts closed.
      </p>
    </>
  );
}
