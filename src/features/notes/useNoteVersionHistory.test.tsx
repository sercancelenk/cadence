import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Note } from '../../model';

const rev = { id: 'r1', noteId: 'n1', title: 'Old', body: 'old body', bodyFormat: 'markdown', locked: false, createdAt: '2026-01-01T00:00:00.000Z' };
vi.mock('../../lib/noteRevision/noteRevisionStore', () => ({
  noteRevisionAvailable: () => true,
  listNoteRevisions: vi.fn(async () => [rev]),
  readNoteRevision: vi.fn(async () => rev),
  noteSnapshotFromNote: (n: Note) => n,
  revisionToNotePatch: () => ({ title: 'Old', body: 'old body' }),
  tryAppendNoteRevision: vi.fn(async () => true),
}));

import { useNoteVersionHistory } from './useNoteVersionHistory';

const note = { id: 'n1', title: 'Now', body: 'now', locked: false, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as Note;
const unlock = { read: () => null, clear: () => undefined } as never;

async function setup(flush: () => Promise<void>) {
  const patchNote = vi.fn();
  const view = renderHook(() =>
    useNoteVersionHistory(note, true, unlock, patchNote, vi.fn(), flush, vi.fn()),
  );
  act(() => view.result.current.setOpen(true));
  await waitFor(() => expect(view.result.current.previewRevision).not.toBeNull());
  return { view, patchNote };
}

describe('useNoteVersionHistory restore', () => {
  it('says the version is restored but not yet saved when the final flush fails, and keeps the dialog open', async () => {
    const flush = vi.fn<() => Promise<void>>().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('disk full'));
    const { view, patchNote } = await setup(flush);
    await act(() => view.result.current.restoreSelected());
    expect(patchNote).toHaveBeenCalled();
    expect(view.result.current.error).toMatch(/restored, but it could not be saved/);
    expect(view.result.current.open).toBe(true);
  });

  it('keeps the plain failure message when nothing was restored', async () => {
    const flush = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('disk full'));
    const { view, patchNote } = await setup(flush);
    await act(() => view.result.current.restoreSelected());
    expect(patchNote).not.toHaveBeenCalled();
    expect(view.result.current.error).toBe('Could not restore this version.');
  });
});
