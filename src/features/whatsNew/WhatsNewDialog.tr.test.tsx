import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The Turkish interface: the language is fixed when the page loads, so this file loads it in Turkish.
vi.mock('../../lib/i18n/language', async (original) => ({
  ...(await original<typeof import('../../lib/i18n/language')>()),
  uiLanguage: 'tr',
  displayLocale: () => 'tr-TR',
}));

const { WhatsNewDialog } = await import('./WhatsNewDialog');

afterEach(cleanup);

describe("What's new dialog in Turkish", () => {
  it('has Turkish chrome, keeps the notes English (lang="en") and says so once', () => {
    render(
      <WhatsNewDialog
        notes={[
          { version: '2026.12.106', beta: false, released: '2026-12-31', body: '## Fixed\n\nText' },
          { version: '2026.12.96', beta: false, released: '2026-12-21', body: 'Older' },
        ]}
        onClose={() => undefined}
      />,
    );
    const dialog = screen.getByRole('dialog', { name: "Cadence'teki yenilikler" });
    expect(screen.getByText('Sürüm notları yalnızca İngilizce.')).toBeTruthy();
    expect(screen.getByText('Yayın tarihi: 31 Aralık 2026')).toBeTruthy();
    expect(screen.getByText('Önceki sürümler')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Tüm sürümler web sitesinde' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Kapat' }).length).toBeGreaterThan(0);
    const texts = dialog.querySelectorAll('.whats-new__text');
    expect([...texts].every((el) => el.getAttribute('lang') === 'en')).toBe(true);
    expect(texts[0]!.textContent).toContain('Fixed');
  });
});
