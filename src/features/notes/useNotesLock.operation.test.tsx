/**
 * Lock actions change the workspace only after an encrypt or decrypt, so each is a user operation a
 * sign-out waits for (T028 D2).
 */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppData, Note } from '../../model';
import type { NotesUnlockApi } from '../../providers/NotesUnlockContext';

const crypto = vi.hoisted(() => ({ finish: null as null | ((body: string | null) => void) }));

vi.mock('../../AccountContext', () => ({ useAccount: () => ({ user: { id: 'u1' } }) }));
vi.mock('../../lib/notesCrypto', async (orig) => {
  const real = await orig<typeof import('../../lib/notesCrypto')>();
  return {
    ...real,
    decryptBodyWithMaster: vi.fn(
      () =>
        new Promise<string | null>((resolve) => {
          crypto.finish = resolve;
        }),
    ),
  };
});

import { useNotesLock } from './useNotesLock';
import { userOperationsInFlight } from '../../lib/pendingSaveFlush';

afterEach(() => {
  cleanup();
  crypto.finish = null;
});

const lockedNote = {
  id: 'n1',
  title: 'n1',
  body: '',
  locked: true,
  cipher: { ivB64: 'iv', cipherB64: 'c' },
  bodyFormat: 'prosemirror',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as Note;

describe('lock actions', () => {
  it('performAction counts as a user operation until its decrypt has settled (review D2f)', async () => {
    const unlock = { read: () => null, remember: vi.fn(), clear: vi.fn() } as unknown as NotesUnlockApi;
    const { result } = renderHook(() =>
      useNotesLock({
        data: { notes: [lockedNote] } as unknown as AppData,
        selected: lockedNote,
        decrypted: null,
        setDecrypted: vi.fn(),
        unlock,
        replaceNote: vi.fn(),
        setNotesLock: vi.fn(),
        update: vi.fn(),
        removeNote: vi.fn(),
        deleteLockedNotesAndLock: vi.fn(),
      }),
    );
    expect(userOperationsInFlight()).toBe(0);
    let run!: Promise<unknown>;
    await act(async () => {
      run = Promise.resolve(result.current.performAction('view', {} as CryptoKey, lockedNote));
      await Promise.resolve();
    });
    expect(crypto.finish).not.toBeNull();
    expect(userOperationsInFlight()).toBe(1);
    await act(async () => {
      crypto.finish?.(null);
      await run;
    });
    expect(userOperationsInFlight()).toBe(0);
  });
});
