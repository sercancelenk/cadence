/**
 * An image being stored is a user operation (T028 D2): a sign-out waits for it, because the image reaches
 * the workspace only after it is stored.
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ finish: null as null | (() => void) }));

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
    // Hangs until the test lets it finish, then fails (no image node is needed for this test).
    storeRichTextImage: vi.fn(
      () =>
        new Promise((_, reject) => {
          store.finish = () => reject(new Error('stored elsewhere'));
        }),
    ),
  };
});

import { RichTextEditor } from './RichTextEditor';
import { storeRichTextImage } from '../../lib/richTextAttachmentStore';
import { userOperationsInFlight } from '../../lib/pendingSaveFlush';

afterEach(() => {
  cleanup();
  store.finish = null;
});

describe('an image being stored', () => {
  it('counts as a user operation from the paste until the store settles (review D2e)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = render(
      <RichTextEditor
        value=""
        valueFormat="auto"
        onChange={vi.fn()}
        onEditorNotice={vi.fn()}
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
    expect(userOperationsInFlight()).toBe(0);
    await act(async () => {
      fireEvent.paste(pm, { clipboardData });
    });
    await waitFor(() => expect(storeRichTextImage).toHaveBeenCalledTimes(1));
    expect(userOperationsInFlight()).toBe(1);
    await act(async () => {
      store.finish?.();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(userOperationsInFlight()).toBe(0);
  });
});
