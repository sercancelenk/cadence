/** Dragging itself is covered in NotesSidebarDrag.test.tsx. */

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Note } from '../../model';
import { NotesListRow, type NotesListRowProps } from './NotesListRow';

const note: Note = {
  id: 'a',
  title: 'A note',
  body: '',
  locked: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

function renderRow(isManual: boolean, overrides: Partial<NotesListRowProps> = {}) {
  const props: NotesListRowProps = {
    note,
    selectedId: null,
    bulkSelected: false,
    bulkSelectionSize: 0,
    onNoteClick: () => {},
    onNoteContextMenu: () => {},
    decrypted: null,
    isManual,
    today: '2026-01-01',
    ...overrides,
  };
  const { container } = render(<NotesListRow {...props} />);
  const row = container.querySelector('.notes-page__list-row');
  if (!row) throw new Error('row did not render');
  return row;
}

describe('NotesListRow', () => {
  it('shows the grip under manual sort', () => {
    const row = renderRow(true);
    expect(row.querySelector('.notes-page__drag-handle')?.classList.contains('notes-page__drag-handle--subtle')).toBe(false);
    expect(row.classList.contains('notes-page__list-row--manual')).toBe(true);
  });

  it('keeps a subtle grip under the other sort modes, where a note can still move to another list', () => {
    const handle = renderRow(false).querySelector('.notes-page__drag-handle');
    expect(handle?.classList.contains('notes-page__drag-handle--subtle')).toBe(true);
  });

  it('adds no native drag source and no extra tab stop or role to the row', () => {
    const row = renderRow(true);
    expect(row.querySelector('[draggable]')).toBeNull();
    for (const attr of ['draggable', 'role', 'tabindex']) expect(row.getAttribute(attr), attr).toBeNull();
  });

  it('scopes the ellipsis class to the title text, not the pin or the lock', () => {
    const row = renderRow(false, { note: { ...note, pinned: true, locked: true } });
    const title = row.querySelector('.notes-page__list-title');
    const text = title?.querySelector('.notes-page__list-title-text');
    expect(text?.textContent).toBe('A note');
    expect(row.querySelector('.notes-page__pin')?.classList.contains('notes-page__list-title-text')).toBe(false);
    expect(row.querySelector('.notes-page__list-lock')?.classList.contains('notes-page__list-title-text')).toBe(false);
    expect(title?.querySelectorAll('.notes-page__list-title-text')).toHaveLength(1);
  });
});
