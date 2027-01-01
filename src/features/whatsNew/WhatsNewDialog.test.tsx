import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReleaseNote } from './releaseNotes';
import { renderNote, WhatsNewDialog } from './WhatsNewDialog';

afterEach(cleanup);

const NOTES: ReleaseNote[] = [
  { version: '2027.1.110', beta: false, released: null, body: '## Fixed\n\n- **Window** no longer scrolls.' },
  { version: '2026.12.109-beta.1', beta: true, released: null, body: 'A newer engine.' },
  { version: '2026.12.106', beta: false, released: '2026-12-31', body: 'Labels.' },
];

describe("What's new dialog", () => {
  it('shows the newest version open and folds the older ones under their version', () => {
    render(<WhatsNewDialog notes={NOTES} onClose={() => undefined} />);
    const dialog = screen.getByRole('dialog', { name: "What's new in Cadence" });
    expect(screen.getByRole('heading', { level: 3, name: '2027.1.110' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 4, name: 'Fixed' })).toBeTruthy();
    const folds = dialog.querySelectorAll('details');
    expect([...folds].map((d) => d.querySelector('summary')?.textContent)).toEqual(['2026.12.109-beta.1', '2026.12.106']);
    expect([...folds].every((d) => !d.open)).toBe(true);
    expect(screen.getByText(/^Released on .*2026$/)).toBeTruthy();
    // English notes are marked as such; the English interface has no line about the language.
    expect(dialog.querySelectorAll('.whats-new__text[lang="en"]').length).toBe(3);
    expect(dialog.querySelector('.whats-new__language')).toBeNull();
    const all = screen.getByRole('link', { name: 'All versions on the website' });
    expect(all.getAttribute('href')).toBe('https://sercancelenk.github.io/cadence/whats-new/');
    expect(all.getAttribute('target')).toBe('_blank');
  });

  it('takes the focus, closes with Esc and with its button, and gives the focus back', () => {
    const before = document.createElement('button');
    document.body.appendChild(before);
    before.focus();
    const onClose = vi.fn();
    const { unmount } = render(<WhatsNewDialog notes={NOTES} onClose={onClose} />);
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
    expect(document.activeElement).toBe(before);
    before.remove();
  });

  it('says so when there are no notes', () => {
    render(<WhatsNewDialog notes={[]} onClose={() => undefined} />);
    expect(screen.getByText('There are no release notes in this version of Cadence.')).toBeTruthy();
  });

  it('shows markup in a note as text, no images, only https links, opened outside', () => {
    const html = renderNote(
      '<img src=x onerror=alert(1)> <script>alert(1)</script>\n\n[a](javascript:alert(1)) [b](http://x.test) [c](https://x.test/) ![d](https://x.test/p.png)',
    );
    expect(html).not.toMatch(/<(script|img)/i);
    expect(html).toContain('&lt;script&gt;');
    expect(html.match(/<a [^>]*>/g)).toEqual([
      '<a href="https://x.test/" target="_blank" rel="noopener noreferrer">',
      '<a href="https://x.test/p.png" target="_blank" rel="noopener noreferrer">',
    ]);
  });
});
