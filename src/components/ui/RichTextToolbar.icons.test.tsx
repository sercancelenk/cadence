import { cleanup, render, screen, within } from '@testing-library/react';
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
});
