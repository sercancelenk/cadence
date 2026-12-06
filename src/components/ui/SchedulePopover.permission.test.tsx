import { readFileSync } from 'node:fs';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchedulePopover } from './SchedulePopover';

const requestPermission = vi.fn(() => Promise.resolve<NotificationPermission>('granted'));

beforeEach(() => {
  requestPermission.mockClear();
  vi.stubGlobal('Notification', { permission: 'default', requestPermission });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('notification permission timing', () => {
  it('is requested by the click that turns a reminder on', () => {
    const onPatch = vi.fn();
    render(<SchedulePopover onPatch={onPatch} onClose={() => {}} itemId="t1" />);
    expect(requestPermission).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /set reminder/i }));
    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(onPatch).toHaveBeenCalled();
  });

  it('is not requested when a reminder is turned off', () => {
    render(<SchedulePopover remindAt="2030-01-01T09:00:00.000Z" dueAt="2030-01-01T09:00:00.000Z" onPatch={() => {}} onClose={() => {}} itemId="t1" />);
    fireEvent.click(screen.getByRole('button', { name: /remind me/i }));
    expect(requestPermission).not.toHaveBeenCalled();
  });

  it('is never requested on load by the reminder watcher', () => {
    const src = readFileSync('src/providers/AppDataContext.tsx', 'utf8');
    expect(src).not.toMatch(/Notification\.requestPermission\(/);
  });
});
