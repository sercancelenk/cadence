import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import type { Editor } from '@tiptap/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RichTextDoc } from '../../lib/richText';
import { RichTextEditor } from './RichTextEditor';

// The selection bubble positions itself with tippy, which needs layout jsdom does not have.
vi.mock('./RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));

afterEach(cleanup);

const doc: RichTextDoc = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'plain ' },
        { type: 'text', text: 'link', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] },
      ],
    },
  ],
};

describe('formatting toolbar', () => {
  it('names every button, and shows an icon or a heading level on it', async () => {
    render(<RichTextEditor value={doc} valueFormat="prosemirror" toolbar editable />);
    const toolbar = await screen.findByRole('toolbar', { name: 'Formatting' });
    const buttons = within(toolbar).getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(20);
    for (const b of buttons) {
      const name = b.getAttribute('aria-label')!;
      expect(name).toBeTruthy();
      if (/^Heading/.test(name)) expect(b.textContent).toMatch(/^H[1-3]$/);
      else expect(b.querySelector('svg path')?.getAttribute('d'), name).toMatch(/^M[\d.]/);
    }
  });

  it('offers "Remove link" only on a link', async () => {
    let editor: Editor | null = null;
    render(
      <RichTextEditor value={doc} valueFormat="prosemirror" toolbar editable onEditorReady={(e) => (editor = e)} />,
    );
    await screen.findByRole('toolbar', { name: 'Formatting' });
    await waitFor(() => expect(editor).not.toBeNull());
    expect(screen.queryByRole('button', { name: 'Remove link' })).toBeNull();
    act(() => void editor!.commands.setTextSelection(9));
    expect(await screen.findByRole('button', { name: 'Remove link' })).toBeTruthy();
  });
});
