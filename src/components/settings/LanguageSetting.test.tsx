import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UI_LANGUAGE_STORAGE_KEY } from '../../lib/i18n/language';

const order: string[] = [];
const flushPendingSave = vi.fn(async () => {
  order.push(`flush, stored=${localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)}`);
});
import {
  DRAFT_UNSAVED,
  registerBeforeFlushHook,
  registerFlushPendingSave,
  unregisterFlushPendingSave,
} from '../../lib/pendingSaveFlush';
import { LanguageSetting } from './LanguageSetting';

const reload = vi.fn(() => {
  order.push(`reload, stored=${localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)}`);
});

beforeEach(() => {
  order.length = 0;
  localStorage.clear();
  vi.clearAllMocks();
  registerFlushPendingSave(flushPendingSave);
});
afterEach(() => {
  cleanup();
  unregisterFlushPendingSave();
});

describe('LanguageSetting', () => {
  it('starts in English and saves everything before it reloads in Turkish', async () => {
    render(<LanguageSetting reload={reload} />);
    expect(screen.getByRole('button', { name: 'English' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(order).toEqual(['flush, stored=null', 'reload, stored=tr']);
  });

  it('changes nothing and does not reload when the save fails', async () => {
    flushPendingSave.mockRejectedValueOnce(new Error('disk full'));
    render(<LanguageSetting reload={reload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    expect(await screen.findByText(/could not be saved, so the language was not changed/)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)).toBeNull();
  });

  it('changes nothing while an editor holds a draft it cannot save', async () => {
    const off = registerBeforeFlushHook(() => DRAFT_UNSAVED);
    render(<LanguageSetting reload={reload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    expect(await screen.findByText(/could not be saved, so the language was not changed/)).toBeTruthy();
    off();
    expect(reload).not.toHaveBeenCalled();
    expect(localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)).toBeNull();
  });

  it('changes nothing while saving is stopped, although the flush resolves quietly', async () => {
    let stopped = true;
    registerFlushPendingSave(flushPendingSave, () => stopped);
    render(<LanguageSetting reload={reload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    expect(await screen.findByText(/Saving has stopped/)).toBeTruthy();
    expect(reload).not.toHaveBeenCalled();
    expect(localStorage.getItem(UI_LANGUAGE_STORAGE_KEY)).toBeNull();
    stopped = false;
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
  });

  it('does not reload when the device refuses to keep the choice', async () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    render(<LanguageSetting reload={reload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    expect(await screen.findByText(/did not keep the choice/)).toBeTruthy();
    spy.mockRestore();
    expect(reload).not.toHaveBeenCalled();
  });

  it('says what to do when unsaved text elsewhere holds the reload', async () => {
    render(<LanguageSetting reload={reload} />);
    fireEvent.click(screen.getByRole('button', { name: 'Türkçe' }));
    expect(await screen.findByText(/is not saved yet/, undefined, { timeout: 4000 })).toBeTruthy();
  });
});
