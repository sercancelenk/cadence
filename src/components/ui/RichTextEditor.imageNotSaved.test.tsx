/**
 * QA N2: when the browser refuses to store an uploaded image, the editor says so and inserts nothing
 * (no broken image node).
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./RichTextBubbleToolbar', () => ({ RichTextBubbleToolbar: () => null }));
vi.mock('../../lib/richTextAttachmentUser', () => ({
  fetchRichTextAttachmentUserId: vi.fn(async () => 'u1'),
  primeRichTextAttachmentUserId: vi.fn(),
}));
vi.mock('../../lib/richTextAttachmentStore', async (orig) => {
  const real = await orig<typeof import('../../lib/richTextAttachmentStore')>();
  return {
    ...real,
    electronAttachmentsAvailable: () => false,
    storeRichTextImage: vi.fn(async () => {
      throw new real.AttachmentNotSavedError(new DOMException('Error preparing Blob/File data', 'UnknownError'));
    }),
  };
});

import { RichTextEditor } from './RichTextEditor';
import { IMAGE_NOT_SAVED_IN_BROWSER, storeRichTextImage } from '../../lib/richTextAttachmentStore';

afterEach(() => cleanup());

describe('image upload the browser refuses to store', () => {
  it('shows the message and inserts no image', async () => {
    const onEditorNotice = vi.fn();
    const onChange = vi.fn();
    const view = render(
      <RichTextEditor
        value=""
        valueFormat="auto"
        onChange={onChange}
        onEditorNotice={onEditorNotice}
        attachmentScope={{ documentKind: 'note', documentId: 'n1' }}
      />,
    );
    const pm = await waitFor(() => {
      const el = view.container.querySelector('.ProseMirror');
      if (!el) throw new Error('editor not mounted');
      return el as HTMLElement;
    });
    const file = new File(['png'], 'shot.png', { type: 'image/png' });
    const clipboardData = {
      files: [file],
      items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
      types: ['Files'],
      getData: () => '',
    };
    await act(async () => {
      fireEvent.paste(pm, { clipboardData });
    });
    await waitFor(() => expect(onEditorNotice).toHaveBeenCalledWith(IMAGE_NOT_SAVED_IN_BROWSER));
    expect(storeRichTextImage).toHaveBeenCalledTimes(1);
    expect(view.container.querySelector('.ProseMirror img')).toBeNull();
    expect(view.container.textContent).toContain('could not be saved in this browser');
  });
});
