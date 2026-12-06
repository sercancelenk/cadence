import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserGuidePage } from './UserGuidePage';

afterEach(() => {
  cleanup();
  window.cadence = undefined;
});

describe('UserGuidePage README links', () => {
  it('point at the README on GitHub in a new tab on the web', () => {
    render(<UserGuidePage />);
    const links = screen.getAllByRole('link', { name: 'README' });
    expect(links).toHaveLength(2);
    for (const a of links) {
      expect(a.getAttribute('href')).toBe('https://github.com/sercancelenk/cadence/blob/main/README.md');
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toMatch(/noopener/);
    }
  });

  it('are left as they were in the desktop app', () => {
    window.cadence = { saveData: vi.fn() } as unknown as typeof window.cadence;
    render(<UserGuidePage />);
    for (const a of screen.getAllByRole('link', { name: 'README' })) {
      expect(a.getAttribute('href')).toBe('../README.md');
      expect(a.getAttribute('target')).toBeNull();
    }
  });
});
