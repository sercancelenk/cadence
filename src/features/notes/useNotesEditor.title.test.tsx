/**
 * A title of its own (an import, a moved tab, an AI text, an old version) stays while the text is edited; one that is the
 * first line goes on following it. The note goes through `patchNote` like in the app, so several edits follow each other.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyData, type AppData, type Note } from '../../model';
import type { NotesUnlockApi } from '../../providers/NotesUnlockContext';
import { patchNote as patch } from '../../core/actions';
import { NoteTitleField } from './NoteTitleField';
import { useNotesEditor } from './useNotesEditor';

vi.mock('../../lib/notesCrypto', async (orig) => ({
  ...(await orig<typeof import('../../lib/notesCrypto')>()),
  encryptBodyWithMaster: async (_key: unknown, body: string) => ({ ivB64: 'iv', cipherB64: btoa(unescape(encodeURIComponent(body))) }),
}));
afterEach(() => cleanup());

const AT = '2026-01-01T00:00:00.000Z';
const doc = (text: string) => ({ type: 'doc' as const, content: text.split('\n').map((line) => ({ type: 'paragraph' as const, content: line ? [{ type: 'text' as const, text: line }] : [] })) });
const make = (title: string, text: string, extra: Partial<Note> = {}): Note => ({
  id: 'n', title, body: text && JSON.stringify(doc(text)), bodyFormat: 'prosemirror', bodyPlainText: text || undefined, locked: false, createdAt: AT, updatedAt: AT, ...extra,
});

function open(first: Note, others: Note[] = []) {
  const unlock = { read: () => ({}) as CryptoKey, set: () => {}, clear: () => {} } as unknown as NotesUnlockApi;
  const revisions = vi.fn();
  const { result } = renderHook(() => {
    const [data, setData] = useState<AppData>({ ...emptyData(), notes: [first, ...others] });
    const [id, select] = useState(first.id);
    const editor = useNotesEditor(data.notes.find((n) => n.id === id)!, (noteId, p) => setData((d) => patch(d, noteId, p)), (fn) => setData(fn), unlock, revisions);
    return { ...editor, data, select, setData };
  });
  const type = async (text: string, id?: string) => act(async () => result.current.onChangeBody({ doc: doc(text), plainText: text }, id));
  const title = (id = first.id) => result.current.data.notes.find((n) => n.id === id)!.title;
  return { result, type, title, revisions };
}

describe('the title while the text is edited', () => {
  it('a title of its own stays through many edits, also when the first line reads the same for a moment', async () => {
    const e = open(make('Groceries', 'Milk, eggs'));
    for (const text of ['Milk, eggs!', 'Groc', 'Groceries', 'Groceries for June', '', 'Bread']) await e.type(text);
    expect(e.title()).toBe('Groceries');
    expect(e.result.current.data.notes[0]!.bodyPlainText).toBe('Bread');
    expect(e.revisions.mock.calls.every(([, next]) => next.title === 'Groceries')).toBe(true);
  });

  it('a title that is the first line goes on following it, also after the text was emptied', async () => {
    const e = open(make('Milk', 'Milk\nbread'));
    for (const [text, title] of [['Milk, eggs\nbread', 'Milk, eggs'], ['', ''], ['Tea', 'Tea']] as const) {
      await e.type(text);
      expect(e.title()).toBe(title);
    }
  });

  it.each(['', 'New note', 'Untitled 2'])('a new note called %j takes its first line', async (name) => {
    const e = open(make(name, ''));
    await e.type('Tea');
    await e.type('Tea and cake');
    expect(e.title()).toBe('Tea and cake');
  });

  it('a version that is put back decides anew', async () => {
    const e = open(make('Milk', 'Milk'));
    await e.type('Milk, eggs');
    act(() => e.result.current.setData((d) => patch(d, 'n', { ...make('Milk, eggs', 'Other text') })));
    await e.type('Other text!');
    expect(e.title()).toBe('Milk, eggs');
  });

  it('a late edit of the note that was open before keeps to that note and its title', async () => {
    const e = open(make('Groceries', 'Milk'), [make('B', 'B', { id: 'b' })]);
    act(() => e.result.current.select('b'));
    await e.type('Milk!', 'n');
    await e.type('B!', 'b');
    expect([e.title('n'), e.title('b')]).toEqual(['Groceries', 'B!']);
  });

  it.each([
    ['Groceries', 'Groceries'],
    ['Milk', 'Milk, eggs!'],
  ])('locked, opened for reading: %j becomes %j', async (before, after) => {
    const e = open(make(before, '', { locked: true, cipher: { ivB64: 'a', cipherB64: 'b' } }), [make('B', 'B', { id: 'b' })]);
    act(() => e.result.current.setDecrypted({ noteId: 'n', body: JSON.stringify(doc('Milk')), bodyFormat: 'prosemirror', bodyPlainText: 'Milk' }));
    await e.type('Milk, eggs');
    act(() => e.result.current.select('b'));
    // Its text is gone from the page by now.
    await e.type('Milk, eggs!', 'n');
    expect(e.title('n')).toBe(after);
  });
});

describe('NoteTitleField', () => {
  function Field({ title: first, text }: { title: string; text: string }) {
    const [title, setTitle] = useState(first);
    return <><NoteTitleField title={title} plainText={text} onChange={setTitle} /><output>{title}</output></>;
  }
  it('shows only a title of its own; emptied, the first line is the title again', () => {
    const { unmount } = render(<Field title="Milk" text={'Milk\nbread'} />);
    expect(screen.queryByRole('textbox')).toBeNull();
    unmount();
    render(<Field title="Groceries" text={'Milk\nbread'} />);
    const field = screen.getByRole('textbox', { name: 'Note title' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'Milk' } });
    expect(screen.getByRole('textbox')).toBe(field);
    fireEvent.change(field, { target: { value: '' } });
    fireEvent.blur(field);
    expect(screen.getByRole('status').textContent).toBe('Milk');
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
