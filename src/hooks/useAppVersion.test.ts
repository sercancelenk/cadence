import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import pkg from '../../package.json';
import { useAppVersion } from './useAppVersion';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  window.cadence = undefined;
});

describe('useAppVersion', () => {
  it('shows the version stamped into the web build', () => {
    vi.stubEnv('CADENCE_WEB_VERSION', '2026.12.93');
    const { result } = renderHook(() => useAppVersion());
    expect(result.current).toBe('2026.12.93');
  });

  it('falls back to package.json on the web when the build was not stamped', () => {
    vi.stubEnv('CADENCE_WEB_VERSION', '');
    const { result } = renderHook(() => useAppVersion());
    expect(result.current).toBe(pkg.version);
  });

  it('asks the desktop app and ignores the web stamp there', async () => {
    vi.stubEnv('CADENCE_WEB_VERSION', '2026.12.93');
    const getAppVersion = vi.fn(async () => '2026.12.90');
    window.cadence = { saveData: vi.fn(), getAppVersion } as unknown as typeof window.cadence;
    const { result } = renderHook(() => useAppVersion());
    await waitFor(() => expect(result.current).toBe('2026.12.90'));
    expect(getAppVersion).toHaveBeenCalledTimes(1);
  });
});
