import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyData, type AppData } from '../core/model';
import { ARCHIVE_PAGE_SIZE } from '../features/archive/ArchiveList';

const SECRET = 'SECRET-BODY-TEXT';
const TS = '2026-01-01T00:00:00.000Z';

const actions = vi.hoisted(() => ({
  patchNote: vi.fn((..._args: unknown[]) => true),
  updateNoteGroup: vi.fn((..._args: unknown[]) => true),
  updateTodoItem: vi.fn((..._args: unknown[]) => true),
  updateTodoGroup: vi.fn((..._args: unknown[]) => true),
  setDocumentTabArchived: vi.fn((..._args: unknown[]) => true),
  setStructuredTabArchived: vi.fn((..._args: unknown[]) => true),
  setUtilityErdDocumentArchived: vi.fn((..._args: unknown[]) => true),
  setUtilitySketchDocumentArchived: vi.fn((..._args: unknown[]) => true),
  setItemArchived: vi.fn((..._args: unknown[]) => true),
  updateTeam: vi.fn((..._args: unknown[]) => true),
}));
const toast = vi.hoisted(() => ({ showSuccess: vi.fn(), showError: vi.fn() }));
let workspace: AppData;

vi.mock('../providers/AppDataContext', () => ({ useAppData: () => ({ data: workspace, ...actions }) }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => toast }));
vi.mock('../features/archive/ArchiveRichBody', () => ({
  ArchiveRichBody: ({ body }: { body: string }) => <div data-testid="rich-body">{body}</div>,
}));

import { ArchivePage } from './ArchivePage';

const stamp = (n: number) => ({ archived: true, archivedAt: `2026-03-0${n}T00:00:00.000Z` });

function mixedData(): AppData {
  return {
    ...emptyData(),
    teams: [
      { id: 'team1', name: 'Platform', createdAt: TS, status: 'archived' },
      { id: 'team2', name: 'Live team', createdAt: TS, status: 'active' },
    ],
    people: [{ id: 'p1', teamId: 'team2', name: 'Ada', createdAt: TS }],
    items: [
      { id: 'item1', personId: 'p1', kind: 'task', title: 'Team item one', body: SECRET, createdAt: TS, updatedAt: TS, done: false, ...stamp(1) },
    ],
    notes: [
      { id: 'n1', title: 'Plain note', body: SECRET, bodyPlainText: SECRET, locked: false, createdAt: TS, updatedAt: TS, ...stamp(5) },
      { id: 'n2', title: 'Locked note', body: '', locked: true, createdAt: TS, updatedAt: TS, ...stamp(4) },
    ],
    noteGroups: [{ id: 'ng1', name: 'Old list', sortOrder: 0, createdAt: TS, ...stamp(3) }],
    todoGroups: [
      { id: 'tg1', name: 'Chores', sortOrder: 0, createdAt: TS, priority: 'normal' },
      { id: 'tg2', name: 'Gone list', sortOrder: 1, createdAt: TS, priority: 'normal', ...stamp(2) },
    ],
    todoItems: [
      { id: 't1', groupId: 'tg1', title: 'Old todo', body: SECRET, status: 'todo', done: false, createdAt: TS, updatedAt: TS, ...stamp(2) },
    ],
    utilityDocumentTabs: [{ id: 'd1', title: 'Doc one', body: SECRET, updatedAt: TS, ...stamp(6) }],
    utilityStructuredTabs: [
      { id: 's1', title: 'Json one', content: `{"k":"${SECRET}"}`, language: 'json', updatedAt: TS, ...stamp(7) } as AppData['utilityStructuredTabs'] extends (infer T)[] | undefined ? T : never,
    ],
    utilityErdDocuments: [
      { id: 'e1', title: 'Erd one', createdAt: TS, updatedAt: TS, document: { version: 1, tables: [{ id: 't', name: 'users', columns: [], x: 0, y: 0 }], relations: [] }, ...stamp(8) } as unknown as NonNullable<AppData['utilityErdDocuments']>[number],
    ],
    utilitySketchDocuments: [
      { id: 'k1', title: 'Sketch one', createdAt: TS, updatedAt: TS, sceneJson: JSON.stringify({ elements: [{}, {}, {}], note: SECRET }), ...stamp(9) },
    ],
  };
}

const list = () => screen.getByRole('list', { name: 'Archived items' });
const rowTitles = () => within(list()).getAllByRole('listitem').map((li) => li.querySelector('.archive-row__title')?.textContent);

beforeEach(() => {
  workspace = mixedData();
  Object.values(actions).forEach((f) => {
    f.mockReset();
    f.mockReturnValue(true);
  });
  toast.showSuccess.mockClear();
  toast.showError.mockClear();
});
afterEach(cleanup);

describe('ArchivePage', () => {
  it('opens on the category named by ?category=, and on All for an unknown one', () => {
    const { unmount } = render(
      <MemoryRouter initialEntries={['/archive?category=notes']}>
        <ArchivePage />
      </MemoryRouter>,
    );
    expect(rowTitles().sort()).toEqual(['Locked note', 'Old list', 'Plain note']);
    unmount();
    render(
      <MemoryRouter initialEntries={['/archive?category=bogus']}>
        <ArchivePage />
      </MemoryRouter>,
    );
    expect(rowTitles()).toHaveLength(11);
  });

  it('shows every category with its count', () => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    const nav = screen.getByRole('navigation', { name: 'Archive categories' });
    const counts = Object.fromEntries(within(nav).getAllByRole('button').map((b) => [b.firstChild?.textContent, b.lastChild?.textContent]));
    expect(counts).toEqual({
      All: '11', Notes: '3', 'To-dos': '2', Documents: '1', 'JSON / YAML': '1', ERD: '1', Sketch: '1', Team: '2',
    });
  });

  it('lists titles only and keeps bodies out of the DOM until one is selected', () => {
    const { container } = render(<ArchivePage />, { wrapper: MemoryRouter });
    expect(rowTitles()).toEqual([
      'Sketch one', 'Erd one', 'Json one', 'Doc one', 'Plain note', 'Locked note', 'Old list', 'Gone list', 'Old todo', 'Team item one', 'Platform',
    ]);
    expect(container.textContent).not.toContain(SECRET);
    expect(screen.queryByTestId('rich-body')).toBeNull();
    expect(screen.getByText('Select an item to preview it.')).toBeTruthy();
  });

  it('sorts newest archived first and undated last', () => {
    workspace = { ...workspace, utilityDocumentTabs: [{ id: 'd2', title: 'Undated doc', body: '', updatedAt: TS, archived: true }, ...(workspace.utilityDocumentTabs ?? [])] };
    render(<ArchivePage />, { wrapper: MemoryRouter });
    const titles = rowTitles();
    expect(titles[0]).toBe('Sketch one');
    expect(titles[titles.length - 1]).toBe('Undated doc');
  });

  it('previews only the selected record, read-only', () => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByText('Doc one'));
    const preview = screen.getByRole('region', { name: 'Preview of Doc one' });
    expect(within(preview).getByTestId('rich-body').textContent).toBe(SECRET);
    expect(screen.getAllByTestId('rich-body')).toHaveLength(1);
    expect(within(preview).getByText('Utilities / Document')).toBeTruthy();
  });

  it('shows a locked note as locked and never its body', () => {
    const { container } = render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByText('Locked note'));
    expect(screen.getByText(/Locked — restore it and unlock in Notes to read it/)).toBeTruthy();
    expect(screen.queryByTestId('rich-body')).toBeNull();
    expect(container.textContent).not.toContain(SECRET);
  });

  it('shows JSON as plain text and truncates very long content', () => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByText('Json one'));
    expect(document.querySelector('pre')?.textContent).toContain(SECRET);
    cleanup();
    workspace = { ...workspace, utilityStructuredTabs: [{ ...workspace.utilityStructuredTabs![0]!, content: 'x'.repeat(100_050) }] };
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByText('Json one'));
    expect(document.querySelector('pre')?.textContent).toHaveLength(100_000);
    expect(screen.getByText(/Truncated/)).toBeTruthy();
  });

  it('summarises ERD and Sketch without rendering them', () => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByText('Erd one'));
    expect(screen.getByText('1 table, 0 relations')).toBeTruthy();
    expect(screen.getByText('Restore to open it in ERD.')).toBeTruthy();
    fireEvent.click(within(list()).getByText('Sketch one'));
    expect(screen.getByText('3 elements')).toBeTruthy();
    expect(screen.getByText('Restore to open it in Sketch.')).toBeTruthy();
  });

  it('shows no summary when a stored scene cannot be parsed', () => {
    workspace = { ...workspace, utilitySketchDocuments: [{ ...workspace.utilitySketchDocuments![0]!, sceneJson: '{nope' }] };
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByText('Sketch one'));
    expect(screen.queryByText('Contents')).toBeNull();
  });

  it('lists the titles inside an archived list and the member count of a team', () => {
    workspace = { ...workspace, notes: [...workspace.notes, { ...workspace.notes[0]!, id: 'n3', title: 'Inner note', groupId: 'ng1', archived: undefined }] };
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByText('Old list'));
    expect(screen.getByText('Inner note')).toBeTruthy();
    expect(screen.getByText('1 note, 0 sub-lists')).toBeTruthy();
    fireEvent.click(within(list()).getByText('Platform'));
    expect(screen.getByText('Members')).toBeTruthy();
  });

  it('filters by category and by title, with an empty state for no match', () => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(screen.getByRole('button', { name: /^Notes/ }));
    expect(rowTitles().sort()).toEqual(['Locked note', 'Old list', 'Plain note']);
    fireEvent.change(screen.getByLabelText('Search archive by title'), { target: { value: 'plain' } });
    expect(rowTitles()).toEqual(['Plain note']);
    fireEvent.change(screen.getByLabelText('Search archive by title'), { target: { value: 'zzz' } });
    expect(screen.getByText('No archived items match your search.')).toBeTruthy();
  });

  it('shows the empty state when nothing is archived', () => {
    workspace = emptyData();
    render(<ArchivePage />, { wrapper: MemoryRouter });
    expect(screen.getByText('Nothing is archived.')).toBeTruthy();
  });

  it('marks the selected row as current', () => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    const row = within(list()).getByText('Doc one').closest('button')!;
    fireEvent.click(row);
    expect(row.getAttribute('aria-current')).toBe('true');
  });

  it('moves selection with the arrow keys', () => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    const first = within(list()).getAllByRole('listitem')[0]!.querySelector('button')!;
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(screen.getByRole('region', { name: /Preview of/ }).getAttribute('aria-label')).toBe('Preview of Erd one');
  });

  const cases: [string, keyof typeof actions, unknown[]][] = [
    ['Plain note', 'patchNote', ['n1', { archived: false }]],
    ['Old list', 'updateNoteGroup', ['ng1', { archived: false }]],
    ['Old todo', 'updateTodoItem', ['t1', { archived: false }]],
    ['Gone list', 'updateTodoGroup', ['tg2', { archived: false }]],
    ['Doc one', 'setDocumentTabArchived', ['d1', false]],
    ['Json one', 'setStructuredTabArchived', ['s1', false]],
    ['Erd one', 'setUtilityErdDocumentArchived', ['e1', false]],
    ['Sketch one', 'setUtilitySketchDocumentArchived', ['k1', false]],
    ['Team item one', 'setItemArchived', ['item1', false]],
    ['Platform', 'updateTeam', ['team1', { status: 'active' }]],
  ];
  it.each(cases)('restores %s through %s', (title, action, args) => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByRole('button', { name: `Restore ${title}` }));
    expect(actions[action]).toHaveBeenCalledTimes(1);
    expect(actions[action]).toHaveBeenCalledWith(...args);
    expect(toast.showSuccess).toHaveBeenCalledWith(expect.stringMatching(/^Restored to /));
  });

  it('does not claim success or move selection when the restore was not applied', () => {
    actions.setDocumentTabArchived.mockReturnValue(false);
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByText('Doc one').closest('button')!);
    fireEvent.click(within(list()).getByRole('button', { name: 'Restore Doc one' }));
    expect(toast.showSuccess).not.toHaveBeenCalled();
    expect(toast.showError).toHaveBeenCalledWith('Could not restore', expect.stringMatching(/not being saved/));
    expect(screen.getByRole('region', { name: /Preview of/ }).getAttribute('aria-label')).toBe('Preview of Doc one');
    expect(rowTitles()).toContain('Doc one');
  });

  it('labels a team restore as active and moves selection to the next row', () => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    expect(screen.getByRole('button', { name: 'Restore Platform' }).textContent).toContain('Restore as active');
    fireEvent.click(within(list()).getByText('Sketch one'));
    const preview = screen.getByRole('region', { name: 'Preview of Sketch one' });
    fireEvent.click(within(preview).getByRole('button', { name: 'Restore Sketch one' }));
    expect(screen.getByRole('region', { name: 'Preview of Erd one' })).toBeTruthy();
  });

  it('ignores the second click of a double-click, which would land on the next record', () => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByRole('button', { name: 'Restore Sketch one' }), { detail: 1 });
    fireEvent.click(within(list()).getByRole('button', { name: 'Restore Erd one' }), { detail: 2 });
    fireEvent.click(within(list()).getByText('Doc one'));
    const preview = screen.getByRole('region', { name: 'Preview of Doc one' });
    fireEvent.click(within(preview).getByRole('button', { name: 'Restore Doc one' }), { detail: 2 });
    expect(actions.setUtilitySketchDocumentArchived).toHaveBeenCalledTimes(1);
    expect(actions.setUtilityErdDocumentArchived).not.toHaveBeenCalled();
    expect(actions.setDocumentTabArchived).not.toHaveBeenCalled();
  });

  it('keeps keyboard focus in the list after restoring a row', () => {
    render(<ArchivePage />, { wrapper: MemoryRouter });
    fireEvent.click(within(list()).getByText('Sketch one'));
    const restoreBtn = within(list()).getByRole('button', { name: 'Restore Sketch one' });
    restoreBtn.focus();
    fireEvent.click(restoreBtn);
    expect(document.activeElement).toBe(within(list()).getByText('Erd one').closest('button'));
  });

  it('caps the rendered rows and reveals more on demand', () => {
    const many = Array.from({ length: ARCHIVE_PAGE_SIZE + 5 }, (_, i) => ({
      id: `m${i}`, title: `Many ${i}`, body: '', updatedAt: TS, archived: true, archivedAt: TS,
    }));
    workspace = { ...emptyData(), utilityDocumentTabs: many };
    render(<ArchivePage />, { wrapper: MemoryRouter });
    expect(within(list()).getAllByRole('listitem')).toHaveLength(ARCHIVE_PAGE_SIZE);
    fireEvent.click(screen.getByRole('button', { name: /Show more/ }));
    expect(within(list()).getAllByRole('listitem')).toHaveLength(ARCHIVE_PAGE_SIZE + 5);
  });
});
