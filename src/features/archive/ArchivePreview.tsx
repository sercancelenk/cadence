import type { ReactNode } from 'react';
import type { AppData } from '../../core/model';
import { effectiveParentId } from '../../core/model/noteGroupTree';
import { todoSubtasksBeside, todoTree } from '../../core/model';
import { ARCHIVE_KIND_LABEL, archiveEntryKey } from '../../lib/archive/archiveCategories';
import type { ArchiveEntry } from '../../lib/archive/archiveIndex';
import { erdSummary, sketchSummary } from '../../lib/archive/archiveSummary';
import { IcLock } from '../../components/icons';
import { formatArchivedAt, RestoreButton } from './ArchiveList';
import { ArchiveRichBody } from './ArchiveRichBody';

/** Longest JSON / YAML text shown; the rest stays in the tab. */
export const ARCHIVE_STRUCTURED_PREVIEW_CHARS = 100_000;
/** Longest list of titles shown inside an archived list. */
const MAX_LISTED_TITLES = 100;

const fmtDate = (iso: string | undefined) => (iso ? formatArchivedAt(iso) : '—');

function TitleList({ titles, noun }: { titles: string[]; noun: string }) {
  if (titles.length === 0) return <p className="muted small">No {noun}.</p>;
  return (
    <>
      <ul className="archive-preview__titles">
        {titles.slice(0, MAX_LISTED_TITLES).map((t, i) => (
          <li key={i}>{t.trim() || 'Untitled'}</li>
        ))}
      </ul>
      {titles.length > MAX_LISTED_TITLES ? <p className="muted small">and {titles.length - MAX_LISTED_TITLES} more</p> : null}
    </>
  );
}

/** Looks up only the selected record; `meta` are short facts, `body` the read-only content. */
function describe(entry: ArchiveEntry, data: AppData): { meta: [string, string][]; body: ReactNode } | null {
  const { id } = entry;
  switch (entry.kind) {
    case 'note': {
      const n = data.notes.find((x) => x.id === id);
      if (!n) return null;
      return {
        meta: [['Updated', fmtDate(n.updatedAt)]],
        body: n.locked ? (
          <p className="archive-preview__locked">
            <IcLock size={14} /> Locked — restore it and unlock in Notes to read it
          </p>
        ) : (
          <ArchiveRichBody recordId={n.id} body={n.body} format={n.bodyFormat} documentKind="note" />
        ),
      };
    }
    case 'todo': {
      const t = data.todoItems.find((x) => x.id === id);
      if (!t) return null;
      const parentId = todoTree(data.todoItems).parentOf.get(t.id);
      const parent = parentId ? data.todoItems.find((x) => x.id === parentId) : undefined;
      const subtasks = todoSubtasksBeside(data.todoItems, t).length;
      return {
        meta: [
          ['Status', t.status],
          ['Priority', t.priority ?? '—'],
          ['Due', fmtDate(t.dueAt)],
          ...(parent ? ([['Sub-task of', parent.title]] as [string, string][]) : []),
          // Restoring a parent brings back the sub-tasks archived with it.
          ...(subtasks > 0 ? ([['Sub-tasks', `${subtasks} (restored with it)`]] as [string, string][]) : []),
        ],
        body: <ArchiveRichBody recordId={t.id} body={t.body ?? ''} format={t.bodyFormat} documentKind="todo" />,
      };
    }
    case 'teamItem': {
      const it = data.items.find((x) => x.id === id);
      if (!it) return null;
      return {
        meta: [
          ['Type', it.kind],
          ['Updated', fmtDate(it.updatedAt)],
        ],
        body: <ArchiveRichBody recordId={it.id} body={it.body} format={it.bodyFormat} documentKind="item" />,
      };
    }
    case 'document': {
      const d = data.utilityDocumentTabs?.find((x) => x.id === id);
      if (!d) return null;
      return {
        meta: [['Updated', fmtDate(d.updatedAt)]],
        body: <ArchiveRichBody recordId={d.id} body={d.body} format={d.bodyFormat} documentKind="utility" />,
      };
    }
    case 'structured': {
      const d = data.utilityStructuredTabs?.find((x) => x.id === id);
      if (!d) return null;
      const truncated = d.content.length > ARCHIVE_STRUCTURED_PREVIEW_CHARS;
      return {
        meta: [
          ['Language', d.language.toUpperCase()],
          ['Updated', fmtDate(d.updatedAt)],
        ],
        body: (
          <>
            <pre className="archive-preview__code">{truncated ? d.content.slice(0, ARCHIVE_STRUCTURED_PREVIEW_CHARS) : d.content}</pre>
            {truncated ? <p className="muted small">Truncated: showing the first {ARCHIVE_STRUCTURED_PREVIEW_CHARS.toLocaleString()} characters.</p> : null}
          </>
        ),
      };
    }
    case 'noteList': {
      const notes = data.notes.filter((n) => n.groupId === id);
      const lists = data.noteGroups.filter((g) => effectiveParentId(data.noteGroups, g.id) === id);
      return {
        meta: [['Contains', `${notes.length} ${notes.length === 1 ? 'note' : 'notes'}, ${lists.length} ${lists.length === 1 ? 'sub-list' : 'sub-lists'}`]],
        body: (
          <>
            <h4>Sub-lists</h4>
            <TitleList titles={lists.map((g) => g.name)} noun="sub-lists" />
            <h4>Notes</h4>
            <TitleList titles={notes.map((n) => n.title)} noun="notes" />
          </>
        ),
      };
    }
    case 'todoList': {
      const todos = data.todoItems.filter((t) => t.groupId === id);
      return {
        meta: [['Contains', `${todos.length} ${todos.length === 1 ? 'to-do' : 'to-dos'}`]],
        body: <TitleList titles={todos.map((t) => t.title)} noun="to-dos" />,
      };
    }
    case 'erd': {
      const d = data.utilityErdDocuments?.find((x) => x.id === id);
      if (!d) return null;
      const extra = erdSummary(d);
      return {
        meta: [['Created', fmtDate(d.createdAt)], ['Updated', fmtDate(d.updatedAt)], ...(extra ? ([['Contents', extra]] as [string, string][]) : [])],
        body: <p className="muted">Restore to open it in ERD.</p>,
      };
    }
    case 'sketch': {
      const d = data.utilitySketchDocuments?.find((x) => x.id === id);
      if (!d) return null;
      const extra = sketchSummary(d);
      return {
        meta: [['Created', fmtDate(d.createdAt)], ['Updated', fmtDate(d.updatedAt)], ...(extra ? ([['Contents', extra]] as [string, string][]) : [])],
        body: <p className="muted">Restore to open it in Sketch.</p>,
      };
    }
    case 'team': {
      const members = data.people.filter((p) => p.teamId === id).length;
      return { meta: [['Members', String(members)]], body: null };
    }
  }
}

type Props = {
  entry: ArchiveEntry;
  data: AppData;
  onRestore: (entry: ArchiveEntry) => void;
};

export function ArchivePreview({ entry, data, onRestore }: Props) {
  const shown = describe(entry, data);
  if (!shown) return null;
  return (
    <section className="archive-preview" aria-label={`Preview of ${entry.title}`}>
      <header className="archive-preview__head">
        <div>
          <span className="archive-preview__kind muted small">{ARCHIVE_KIND_LABEL[entry.kind]}</span>
          <h3 className="archive-preview__title">{entry.title}</h3>
        </div>
        <RestoreButton entry={entry} className="btn btn--primary btn--small" onRestore={onRestore} />
      </header>
      <dl className="archive-preview__meta">
        {[['From', entry.location], ['Archived', formatArchivedAt(entry.archivedAt)], ...shown.meta].map(([label, value]) => (
          <div key={`${archiveEntryKey(entry)}:${label}`} className="archive-preview__meta-row">
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="archive-preview__body">{shown.body}</div>
    </section>
  );
}
