/**
 * The locked-note body reaches the workspace only after it is encrypted. For a sign-out this hook must
 * say truthfully whether a body is still held (T028 D1), and its typing encrypt counts as a user
 * operation the seal waits for (D2).
 */

import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppData, Note } from '../../model';
import type { NotesUnlockApi } from '../../providers/NotesUnlockContext';
import { runBeforeFlushHooksReporting, userOperationsInFlight } from '../../lib/pendingSaveFlush';

const crypto = vi.hoisted(() => ({
  encrypt: null as null | ((body: string) => Promise<{ ivB64: string; cipherB64: string }>),
}));

vi.mock('../../lib/notesCrypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../lib/notesCrypto')>();
  return {
    ...actual,
    encryptBodyWithMaster: (_key: CryptoKey, body: string) =>
      crypto.encrypt ? crypto.encrypt(body) : Promise.resolve({ ivB64: 'iv', cipherB64: `c:${body.length}` }),
  };
});

import { useNotesEditor } from './useNotesEditor';

const AT = '2024-01-01T00:00:00.000Z';

function lockedNote(id: string): Note {
  return {
    id,
    title: '',
    body: '',
    bodyFormat: 'prosemirror',
    locked: true,
    cipher: { ivB64: 'x', cipherB64: 'y' },
    createdAt: AT,
    updatedAt: AT,
  } as Note;
}

function payload(text: string) {
  return {
    doc: {
      type: 'doc' as const,
      content: [{ type: 'paragraph' as const, content: [{ type: 'text' as const, text }] }],
    },
    plainText: text,
  };
}

function setup(opts: { key: CryptoKey | null; accept: () => boolean }) {
  const keyRef = { current: opts.key };
  const unlock = { read: () => keyRef.current, remember: () => {}, clear: () => {} } as unknown as NotesUnlockApi;
  const update = vi.fn((_fn: (d: AppData) => AppData) => opts.accept());
  // Stable, like the app's: new identities would re-run the hook's cleanup flush on every render.
  const patchNote = vi.fn();
  const captureRevision = vi.fn();
  const onEncryptError = vi.fn();
  const view = renderHook(
    ({ selected }: { selected: Note }) =>
      useNotesEditor(selected, patchNote, update, unlock, captureRevision, undefined, onEncryptError),
    { initialProps: { selected: lockedNote('n1') } },
  );
  act(() => {
    view.result.current.setDecrypted({ noteId: 'n1', body: '{"type":"doc","content":[]}', bodyFormat: 'prosemirror' });
  });
  return { view, update, keyRef };
}

const KEY = {} as CryptoKey;

afterEach(() => {
  cleanup();
  crypto.encrypt = null;
  vi.restoreAllMocks();
});

describe('useNotesEditor locked body at sign-out', () => {
  it('no session key: the hook reports the typed body as unsaved and keeps it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { view, update } = setup({ key: null, accept: () => true });
    act(() => {
      view.result.current.onChangeBody(payload('typed after the key was dropped'));
    });
    expect((await runBeforeFlushHooksReporting()).unsaved).toBe(1);
    expect(update).not.toHaveBeenCalled();
    expect(view.result.current.getLatestBodyFields()?.noteId).toBe('n1');
  });

  it('encryption fails: unsaved; once it works the same body is written and nothing is unsaved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    crypto.encrypt = () => Promise.reject(new Error('crypto down'));
    const { view, update } = setup({ key: KEY, accept: () => true });
    await act(async () => {
      view.result.current.onChangeBody(payload('secret text'));
      await Promise.resolve();
    });
    expect((await runBeforeFlushHooksReporting()).unsaved).toBe(1);
    expect(update).not.toHaveBeenCalled();
    crypto.encrypt = null;
    let report!: { unsaved: number };
    await act(async () => {
      report = await runBeforeFlushHooksReporting();
    });
    expect(report.unsaved).toBe(0);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('the workspace refuses the encrypted body: unsaved and kept; accepted on the next drain', async () => {
    let accept = false;
    const { view, update } = setup({ key: KEY, accept: () => accept });
    await act(async () => {
      view.result.current.onChangeBody(payload('typed text'));
      await new Promise((r) => setTimeout(r, 0));
    });
    let report!: { unsaved: number };
    await act(async () => {
      report = await runBeforeFlushHooksReporting();
    });
    expect(report.unsaved).toBe(1);
    expect(view.result.current.getLatestBodyFields()?.noteId).toBe('n1');
    accept = true;
    const callsBefore = update.mock.calls.length;
    await act(async () => {
      report = await runBeforeFlushHooksReporting();
    });
    expect(report.unsaved).toBe(0);
    expect(update.mock.calls.length).toBe(callsBefore + 1);
  });

  it('the typing encrypt is a user operation until it has written', async () => {
    let finish!: () => void;
    crypto.encrypt = () =>
      new Promise((resolve) => {
        finish = () => resolve({ ivB64: 'iv', cipherB64: 'c' });
      });
    const { view, update } = setup({ key: KEY, accept: () => true });
    act(() => {
      view.result.current.onChangeBody(payload('typed text'));
    });
    expect(userOperationsInFlight()).toBe(1);
    await act(async () => {
      finish();
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(update).toHaveBeenCalledTimes(1);
    expect(userOperationsInFlight()).toBe(0);
  });
});

describe('a kept (refused) locked draft after the workspace was replaced from outside', () => {
  const cipherOf = (d: AppData, id: string) => d.notes.find((n) => n.id === id)?.cipher;

  /** A real workspace: `update` applies to it unless refused; `selected` follows it, as in the app. */
  function setupLive(initial: Note) {
    let data = { notes: [initial] } as unknown as AppData;
    let accept = false;
    const keyRef = { current: KEY as CryptoKey | null };
    const unlock = { read: () => keyRef.current, remember: () => {}, clear: () => {} } as unknown as NotesUnlockApi;
    const update = vi.fn((fn: (d: AppData) => AppData) => {
      if (!accept) return false;
      data = fn(data);
      return true;
    });
    const patchNote = vi.fn();
    const captureRevision = vi.fn();
    const onEncryptError = vi.fn();
    const view = renderHook(
      ({ selected }: { selected: Note }) =>
        useNotesEditor(selected, patchNote, update, unlock, captureRevision, undefined, onEncryptError),
      { initialProps: { selected: initial } },
    );
    act(() => {
      view.result.current.setDecrypted({ noteId: initial.id, body: '{"type":"doc","content":[]}', bodyFormat: 'prosemirror' });
    });
    return {
      view,
      update,
      get data() {
        return data;
      },
      accept: (v: boolean) => {
        accept = v;
      },
      /** Import / reload: the workspace is replaced from outside (no `update`). */
      replaceFromOutside: (note: Note) => {
        data = { notes: [note] } as unknown as AppData;
        view.rerender({ selected: note });
      },
    };
  }

  async function keepRefusedDraft(live: ReturnType<typeof setupLive>) {
    // Blocked workspace: the typing encrypt and the next flush are both refused, the body is kept.
    await act(async () => {
      live.view.result.current.onChangeBody(payload('typed while blocked'));
      await new Promise((r) => setTimeout(r, 0));
    });
    let report!: { unsaved: number };
    await act(async () => {
      report = await runBeforeFlushHooksReporting();
    });
    expect(report.unsaved).toBe(1);
  }

  it('the note was replaced by an import / reload: the next flush does not write the kept body over it', async () => {
    const live = setupLive(lockedNote('n1'));
    await keepRefusedDraft(live);
    const restored = { ...lockedNote('n1'), cipher: { ivB64: 'restored-iv', cipherB64: 'restored-body' } } as Note;
    live.replaceFromOutside(restored);
    live.accept(true);
    let report!: { unsaved: number };
    await act(async () => {
      report = await runBeforeFlushHooksReporting();
    });
    expect(cipherOf(live.data, 'n1')).toEqual({ ivB64: 'restored-iv', cipherB64: 'restored-body' });
    expect(report.unsaved).toBe(0);
  });

  it('the note did not change: the next flush writes the kept body', async () => {
    const live = setupLive(lockedNote('n1'));
    await keepRefusedDraft(live);
    live.accept(true);
    let report!: { unsaved: number };
    await act(async () => {
      report = await runBeforeFlushHooksReporting();
    });
    expect(report.unsaved).toBe(0);
    expect(cipherOf(live.data, 'n1')).not.toEqual({ ivB64: 'x', cipherB64: 'y' });
  });
});
