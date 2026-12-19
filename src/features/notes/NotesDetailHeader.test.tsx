import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Note } from '../../model';
import { NotesDetailHeader, type NotesStickyAction } from './NotesDetailHeader';

const TS = '2026-01-01T00:00:00.000Z';
const note = (over: Partial<Note> = {}): Note => ({
  id: 'n',
  title: 'T',
  body: '',
  locked: false,
  createdAt: TS,
  updatedAt: TS,
  ...over,
});

function renderHeader(selected: Note, extra: { archivedViaList?: boolean; onSaveToFile?: () => void; stickyAction?: NotesStickyAction } = {}) {
  const onToggleArchive = vi.fn();
  render(
    <NotesDetailHeader
      selected={selected}
      editorReady
      busy={false}
      aiEnabled={false}
      onBack={() => {}}
      onExtractTasks={() => {}}
      onTogglePinned={() => {}}
      onToggleArchive={onToggleArchive}
      onRequestAction={() => {}}
      onHideSelected={() => {}}
      onConfirmRemove={() => {}}
      {...extra}
    />,
  );
  return { onToggleArchive };
}

afterEach(cleanup);

describe('NotesDetailHeader archive control', () => {
  it('archives a normal note', () => {
    const { onToggleArchive } = renderHeader(note());
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }));
    expect(onToggleArchive).toHaveBeenCalledTimes(1);
  });

  it('is disabled for a note that is archived only because its list is archived', () => {
    const { onToggleArchive } = renderHeader(note(), { archivedViaList: true });
    const button = screen.getByRole('button', { name: 'Archived with its list' });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(button);
    expect(onToggleArchive).not.toHaveBeenCalled();
  });

  it('still unarchives a note that carries its own archived flag', () => {
    const { onToggleArchive } = renderHeader(note({ archived: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Unarchive' }));
    expect(onToggleArchive).toHaveBeenCalledTimes(1);
  });
});

describe('NotesDetailHeader save to file', () => {
  it('offers one Save to file button and no file-format dropdown: the extension is typed in the save dialog', () => {
    const onSaveToFile = vi.fn();
    renderHeader(note(), { onSaveToFile });
    expect(screen.queryByLabelText('File format for saving')).toBeNull();
    expect(document.querySelector('select')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save to file' }));
    expect(onSaveToFile).toHaveBeenCalledTimes(1);
  });
});

describe('NotesDetailHeader sticky note control', () => {
  it('is not shown without a sticky action (web, Windows, Linux)', () => {
    renderHeader(note());
    expect(screen.queryByRole('button', { name: 'Pin to desktop' })).toBeNull();
  });

  it('pins, and is disabled with its reason for a locked note', () => {
    const onSelect = vi.fn();
    renderHeader(note(), { stickyAction: { pinned: false, label: 'Pin to desktop', disabled: false, tooltip: 'Show', onSelect } });
    fireEvent.click(screen.getByRole('button', { name: 'Pin to desktop' }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    cleanup();
    const blocked = vi.fn();
    renderHeader(note({ locked: true }), {
      stickyAction: { pinned: false, label: 'Pin to desktop', disabled: true, tooltip: 'Locked', onSelect: blocked },
    });
    const button = screen.getByRole('button', { name: 'Pin to desktop' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(blocked).not.toHaveBeenCalled();
  });
});
