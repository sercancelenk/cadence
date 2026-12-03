import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RichTextDocumentPane } from './RichTextDocumentPane';

vi.mock('./RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));

const PM = (content: unknown[]) => JSON.stringify({ type: 'doc', content });
const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

let written: Record<string, string> | null = null;

class FakeClipboardItem {
  constructor(public items: Record<string, Blob>) {}
}

function installClipboard(opts: { rich: boolean; fail?: boolean }) {
  written = null;
  const writeText = vi.fn(async (t: string) => {
    if (opts.fail) throw new Error('denied');
    written = { 'text/plain': t };
  });
  const write = vi.fn(async (items: FakeClipboardItem[]) => {
    if (opts.fail) throw new Error('denied');
    const out: Record<string, string> = {};
    for (const [type, blob] of Object.entries(items[0]!.items)) out[type] = await blob.text();
    written = out;
  });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText, write }, configurable: true });
  if (opts.rich) vi.stubGlobal('ClipboardItem', FakeClipboardItem);
  else vi.stubGlobal('ClipboardItem', undefined);
  return { writeText, write };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, 'clipboard');
});

const mount = (value: string, extra: Partial<React.ComponentProps<typeof RichTextDocumentPane>> = {}) =>
  render(
    <RichTextDocumentPane
      value={value}
      valueFormat="prosemirror"
      editorKey="k"
      copyContent
      {...extra}
    />,
  );

describe('RichTextDocumentPane copy-content button', () => {
  it('renders nothing for an empty document', async () => {
    mount(PM([{ type: 'paragraph' }]));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByRole('button', { name: 'Copy content' })).toBeNull();
  });

  it('is absent unless the pane opts in', async () => {
    mount(PM([para('hello')]), { copyContent: false });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByRole('button', { name: 'Copy content' })).toBeNull();
  });

  it('is absent when the pane is not editable (locked / not shown)', async () => {
    mount(PM([para('secret')]), { editable: false });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByRole('button', { name: 'Copy content' })).toBeNull();
  });

  it('copies the whole document as html and plain text, without calling onChange', async () => {
    installClipboard({ rich: true });
    const onChange = vi.fn();
    mount(PM([para('first'), para('second')]), { onChange });
    const btn = await screen.findByRole('button', { name: 'Copy content' });
    expect(btn.tagName).toBe('BUTTON');
    expect(btn.getAttribute('tabindex')).toBeNull(); // a real button in the tab order
    expect(fireEvent.mouseDown(btn)).toBe(false); // default prevented: the caret stays in the editor
    fireEvent.click(btn);
    await waitFor(() => expect(written).not.toBeNull());
    expect(written!['text/plain']).toBe('first\nsecond');
    expect(written!['text/html']).toContain('first');
    expect(written!['text/html']).toContain('second');
    await waitFor(() => expect(document.querySelector('.copy-content .sr-only')?.textContent).toBe('Copied'));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 300));
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('falls back to plain text when ClipboardItem is unavailable', async () => {
    const { writeText, write } = installClipboard({ rich: false });
    mount(PM([para('plain only')]));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy content' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('plain only'));
    expect(write).not.toHaveBeenCalled();
  });

  it('tracks content replaced from props (sync / version restore), not only typing', async () => {
    // External content lands via setContent(…, false), which emits no `update` event.
    const view = mount(PM([{ type: 'paragraph' }]));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.queryByRole('button', { name: 'Copy content' })).toBeNull();
    view.rerender(
      <RichTextDocumentPane value={PM([para('restored')])} valueFormat="prosemirror" editorKey="k" copyContent />,
    );
    expect(await screen.findByRole('button', { name: 'Copy content' })).toBeTruthy();
    view.rerender(
      <RichTextDocumentPane value={PM([{ type: 'paragraph' }])} valueFormat="prosemirror" editorKey="k" copyContent />,
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Copy content' })).toBeNull());
  });

  it('reports a failure', async () => {
    installClipboard({ rich: true, fail: true });
    mount(PM([para('x')]));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy content' }));
    await waitFor(() => expect(document.querySelector('.copy-content .sr-only')?.textContent).toBe('Copy failed'));
  });
});
