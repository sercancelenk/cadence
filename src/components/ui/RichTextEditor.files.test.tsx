/** Attaching files to a note: paste, drop and what the chip in the note does. */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));
vi.mock('../../lib/richTextAttachmentUser', () => ({
  fetchRichTextAttachmentUserId: vi.fn(async () => 'u1'),
  primeRichTextAttachmentUserId: vi.fn(),
}));

import type { RichTextPayload } from '../../lib/richText';
import { fileAttachmentNode } from '../../lib/richTextFileAttachment';
import { RichTextEditor } from './RichTextEditor';

const ID = 'note-n1-file-0a1b2c3d4e5f';
const docWith = (...nodes: object[]) => JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }, ...nodes] });
const pdf = () => new File(['%PDF body'], 'Report.pdf', { type: 'application/pdf' });

let cad: Record<string, ReturnType<typeof vi.fn>>;
beforeEach(() => {
  cad = {
    attachmentWrite: vi.fn(async () => ({ ok: true })),
    attachedFileWrite: vi.fn(async () => ({ ok: true })),
    attachedFileStatus: vi.fn(async () => ({ ok: true, onDevice: true, openable: true })),
    attachedFileOpen: vi.fn(async () => ({ ok: true })),
    attachedFileSave: vi.fn(async () => ({ ok: true, path: '/x/Report.pdf' })),
  };
  (window as { cadence?: unknown }).cadence = cad;
});
afterEach(() => {
  cleanup();
  delete (window as { cadence?: unknown }).cadence;
});

async function mount(props: Partial<Parameters<typeof RichTextEditor>[0]> = {}) {
  const onChange = vi.fn<(p: RichTextPayload) => void>();
  const onEditorNotice = vi.fn();
  const view = render(
    <RichTextEditor
      value={docWith()}
      valueFormat="prosemirror"
      onChangeDebounceMs={0}
      onChange={onChange}
      onEditorNotice={onEditorNotice}
      attachmentScope={{ documentKind: 'note', documentId: 'n1' }}
      {...props}
    />,
  );
  const pm = await waitFor(() => {
    const el = view.container.querySelector<HTMLElement>('.ProseMirror');
    if (!el) throw new Error('editor not mounted');
    return el;
  });
  const images = () => (onChange.mock.lastCall?.[0].doc.content ?? []).filter((n) => n.type === 'image');
  return { view, pm, onChange, onEditorNotice, images };
}
const transfer = (...files: File[]) => ({
  files,
  items: files.map((f) => ({ kind: 'file', type: f.type, getAsFile: () => f, webkitGetAsEntry: () => ({ isDirectory: f.name === 'folder' }) })),
  types: ['Files'],
  getData: () => '',
});

describe('attaching files to a note', () => {
  it('stores a pasted file first and then writes it into the note', async () => {
    const { pm, images } = await mount();
    await act(async () => void fireEvent.paste(pm, { clipboardData: transfer(pdf()) }));
    await waitFor(() => expect(images()).toHaveLength(1));
    const attrs = images()[0]!.attrs!;
    expect(attrs).toMatchObject({ alt: 'Report.pdf', title: 'PDF · 9 B', src: `cadence-attachment://${attrs.attachmentId}` });
    expect(cad.attachedFileWrite).toHaveBeenCalledWith(expect.objectContaining({ attachmentId: attrs.attachmentId }));
    expect(await screen.findByText('Report.pdf')).toBeTruthy();
  });

  it('adds nothing for a file that could not be stored, names it, and still adds the others', async () => {
    cad.attachedFileWrite!.mockResolvedValueOnce({ ok: false, error: 'Disk full' });
    const { pm, images, onEditorNotice } = await mount();
    await act(async () => void fireEvent.paste(pm, { clipboardData: transfer(pdf(), new File(['x'], 'b.zip', { type: 'application/zip' })) }));
    await waitFor(() => expect(images()).toHaveLength(1));
    expect(images()[0]!.attrs!.alt).toBe('b.zip');
    expect(onEditorNotice).toHaveBeenCalledWith('Disk full');
  });

  it('takes a dropped file, but leaves text documents to open as new notes', async () => {
    const { pm, images } = await mount();
    const drop = (f: File) => {
      const event = new Event('drop', { bubbles: true, cancelable: true });
      Object.assign(event, { dataTransfer: transfer(f), clientX: 0, clientY: 0 });
      (document as { elementFromPoint?: unknown }).elementFromPoint ??= () => pm;
      act(() => void pm.dispatchEvent(event));
      return event.defaultPrevented;
    };
    expect(drop(new File(['# t'], 'notes.md', { type: 'text/markdown' }))).toBe(false);
    expect(drop(pdf())).toBe(true);
    await waitFor(() => expect(images()).toHaveLength(1));
    expect(cad.attachedFileWrite).toHaveBeenCalledTimes(1);
  });

  it('has the File button only on notes', async () => {
    await mount();
    expect(screen.getByRole('button', { name: /Attach files/ })).toBeTruthy();
    cleanup();
    await mount({ attachmentScope: { documentKind: 'todo', documentId: 't1' } });
    expect(screen.queryByRole('button', { name: /Attach files/ })).toBeNull();
  });
});

describe('an attached file in a note', () => {
  const value = docWith(fileAttachmentNode(ID, 'Report.pdf', 2048));

  it('opens and saves on request, without changing the note', async () => {
    const { onChange, onEditorNotice, view } = await mount({ value });
    expect(view.container.querySelector('.ProseMirror img[data-attachment-id]')).toBeNull();
    const open = await screen.findByRole('button', { name: 'Open: Report.pdf' });
    await act(async () => void fireEvent.click(open));
    expect(cad.attachedFileOpen).toHaveBeenCalledWith({ attachmentId: ID, name: 'Report.pdf' });
    expect(onEditorNotice).toHaveBeenCalledWith(expect.stringMatching(/read-only copy/));
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Save a copy: Report.pdf' })));
    expect(onEditorNotice).toHaveBeenCalledWith('Saved a copy to /x/Report.pdf.');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('works in a read-only note, and offers only Save for a program', async () => {
    cad.attachedFileStatus!.mockResolvedValue({ ok: true, onDevice: true, openable: false });
    await mount({ value: docWith(fileAttachmentNode(ID, 'setup.exe', 2048)), editable: false });
    expect(await screen.findByRole('button', { name: 'Save a copy: setup.exe' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open: setup.exe' })).toBeNull();
  });

  it('says when the file is not on this device and keeps it in the note', async () => {
    cad.attachedFileStatus!.mockResolvedValue({ ok: true, onDevice: false, openable: true });
    const { onChange } = await mount({ value });
    expect(await screen.findByText('Not on this device')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Save a copy/ })).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('shows a hostile name as text', async () => {
    const { view } = await mount({ value: docWith(fileAttachmentNode(ID, '<img src=x onerror=alert(1)>.pdf', 1)) });
    expect(await screen.findByText('<img src=x onerror=alert(1)>.pdf')).toBeTruthy();
    expect(view.container.querySelector('.rich-editor-file img')).toBeNull();
  });
});
