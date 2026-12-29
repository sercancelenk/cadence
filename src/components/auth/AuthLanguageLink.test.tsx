import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UI_LANGUAGE_STORAGE_KEY } from '../../lib/i18n/language';
import { AuthLanguageLink } from './AuthLanguageLink';

beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('AuthLanguageLink', () => {
  it('offers Turkish, named in Turkish, on the English screen', () => {
    render(<AuthLanguageLink reload={vi.fn()} />);
    const link = screen.getByRole('button', { name: 'Türkçe' });
    expect(link.getAttribute('lang')).toBe('tr');
  });

  it('stores the choice before it reloads', () => {
    const reload = vi.fn(() => {
      expect(localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)).toBe('tr');
    });
    render(<AuthLanguageLink reload={reload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload when the browser refuses storage', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const reload = vi.fn();
    render(<AuthLanguageLink reload={reload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    expect(reload).not.toHaveBeenCalled();
  });
});
