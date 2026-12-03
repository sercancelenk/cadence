import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CopyContentButton } from './CopyContentButton';
import { StructuredTextEditor } from './StructuredTextEditor';

class NoopResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  Reflect.deleteProperty(navigator, 'clipboard');
});

const withClipboard = (writeText: (t: string) => Promise<void>) =>
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

describe('CopyContentButton', () => {
  it('renders nothing without content', () => {
    render(<CopyContentButton hasContent={false} getPayload={() => ({ text: 'x' })} />);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('copies plain text and shows success, then failure', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    withClipboard(writeText);
    render(<CopyContentButton hasContent getPayload={() => ({ text: 'abc' })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy content' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('abc'));
    await waitFor(() => expect(document.querySelector('.sr-only')?.textContent).toBe('Copied'));

    withClipboard(() => Promise.reject(new Error('no')));
    fireEvent.click(screen.getByRole('button', { name: 'Copy content' }));
    await waitFor(() => expect(document.querySelector('.sr-only')?.textContent).toBe('Copy failed'));
  });
});

describe('StructuredTextEditor hover copy', () => {
  it('copies the editor text and is hidden when empty', async () => {
    vi.stubGlobal('ResizeObserver', NoopResizeObserver);
    const writeText = vi.fn(() => Promise.resolve());
    withClipboard(writeText);
    const { unmount } = render(<StructuredTextEditor value={'{"a": 1}'} language="json" onChange={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy content' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('{"a": 1}'));
    unmount();
    render(<StructuredTextEditor value="" language="json" onChange={() => {}} />);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole('button', { name: 'Copy content' })).toBeNull();
  });
});
