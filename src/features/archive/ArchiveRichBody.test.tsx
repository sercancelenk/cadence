import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RichTextDocumentPaneProps } from '../../components/ui/RichTextDocumentPane';

const paneProps = vi.hoisted(() => ({ last: null as RichTextDocumentPaneProps | null }));

vi.mock('../../providers/AccountContext', () => ({ useAccount: () => ({ user: { id: 'user-1' } }) }));
vi.mock('../../components/ui/RichTextDocumentPane', () => ({
  RichTextDocumentPane: (props: RichTextDocumentPaneProps) => {
    paneProps.last = props;
    return <div data-testid="pane" />;
  },
}));

import { ArchiveRichBody } from './ArchiveRichBody';

afterEach(() => {
  cleanup();
  paneProps.last = null;
});

describe('ArchiveRichBody', () => {
  // The editor's only route back into AppData is `onChange` (RichTextEditor flushChange);
  // with editable={false} it never schedules a change and paste/drop uploads are refused.
  it('mounts the pane read-only with no onChange, so nothing can be written back', async () => {
    render(<ArchiveRichBody recordId="n1" body="# Hello" format="markdown" documentKind="note" />);
    await screen.findByTestId('pane');
    const props = paneProps.last!;
    expect(props.editable).toBe(false);
    expect(props.onChange).toBeUndefined();
    expect(props.value).toBe('# Hello');
    expect(props.attachmentScope).toEqual({ documentKind: 'note', documentId: 'n1' });
    expect(props.attachmentUserId).toBe('user-1');
  });

  it('does not load the editor for an empty body', () => {
    render(<ArchiveRichBody recordId="n1" body="   " format={undefined} documentKind="note" />);
    expect(screen.getByText('No content.')).toBeTruthy();
    expect(paneProps.last).toBeNull();
  });
});
