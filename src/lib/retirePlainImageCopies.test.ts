import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attachmentDbName } from './richTextAttachmentStore';
import { retirePlainImageCopies } from './retirePlainImageCopies';

const UID = 'u1';
type Store = Map<string, Blob>;
let dbs: Map<string, Store>;
let failDelete: string | null;

/** IndexedDB as far as this needs it: requests answer in a microtask, then the transaction completes. */
function installIndexedDb() {
  const answer = <T>(result: T) => ({ result });
  vi.stubGlobal('indexedDB', {
    databases: async () => [...dbs.keys()].map((name) => ({ name, version: 1 })),
    open(name: string) {
      if (!dbs.has(name)) dbs.set(name, new Map());
      const store = dbs.get(name)!;
      const req: Record<string, any> = {
        result: {
          objectStoreNames: { contains: () => true },
          close: () => {},
          transaction: () => {
            const tx: Record<string, any> = {
              error: null,
              objectStore: () => ({
                getAllKeys: () => answer([...store.keys()]),
                get: (k: string) => answer(store.get(k)),
                count: () => answer(store.size),
                delete: (k: string) => {
                  if (k === failDelete) tx.error = new Error('delete failed');
                  else store.delete(k);
                  return answer(undefined);
                },
              }),
            };
            queueMicrotask(() => (tx.error ? tx.onerror() : tx.oncomplete()));
            return tx;
          },
        },
      };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
    deleteDatabase(name: string) {
      dbs.delete(name);
      const req: Record<string, any> = {};
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  });
}

const sort = vi.fn();
const settle = vi.fn();
const copies = (...ids: string[]) => dbs.set(attachmentDbName(UID), new Map(ids.map((id) => [id, new Blob([`bytes of ${id}`])])));
const left = () => [...(dbs.get(attachmentDbName(UID))?.keys() ?? [])];
const run = (o = {}) => retirePlainImageCopies(UID, { pauseMs: 0, ...o });

beforeEach(() => {
  dbs = new Map();
  failDelete = null;
  installIndexedDb();
  sort.mockReset().mockImplementation(async ({ ids }) => ({ ok: true, check: ids, expired: [] }));
  settle.mockReset().mockResolvedValue({ removable: true, reason: 'same' });
  (window as { cadence?: unknown }).cadence = { plainImageCopiesSort: sort, plainImageCopySettle: settle };
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as { cadence?: unknown }).cadence;
});

describe('removing the unencrypted image copies', () => {
  it('sends each one to be proven, removes it, and drops the empty database', async () => {
    copies('image-0001', 'image-0002');
    expect(await run()).toEqual({ removed: 2, kept: 0 });
    expect(new TextDecoder().decode(settle.mock.calls[1]![0].bytes)).toBe('bytes of image-0002');
    expect(settle.mock.calls[1]![0]).toMatchObject({ userId: UID, attachmentId: 'image-0002' });
    expect(dbs.has(attachmentDbName(UID))).toBe(false);
  });

  it('keeps every copy that was not proven, whatever the reason, and goes on with the others', async () => {
    copies('image-0001', 'image-0002', 'image-0003', 'image-0004');
    settle
      .mockResolvedValueOnce({ removable: false, reason: 'different' })
      .mockRejectedValueOnce(new Error('main process gone'))
      .mockResolvedValue({ removable: true, reason: 'same' });
    failDelete = 'image-0003';
    expect(await run()).toEqual({ removed: 1, kept: 3 });
    expect(left()).toEqual(['image-0001', 'image-0002', 'image-0003']);
  });

  it('touches nothing when the account is locked or gone', async () => {
    copies('image-0001');
    sort.mockResolvedValue({ ok: false, reason: 'no-key' });
    expect(await run()).toEqual({ removed: 0, kept: 1 });
    expect(settle).not.toHaveBeenCalled();
    expect(left()).toEqual(['image-0001']);
  });

  it('leaves waiting and empty copies, and removes the expired ones without sending them', async () => {
    copies('image-0001', 'image-0002', 'image-0003');
    dbs.get(attachmentDbName(UID))!.set('image-0003', new Blob([]));
    sort.mockResolvedValue({ ok: true, check: ['image-0003'], expired: ['image-0001'] });
    expect(await run()).toEqual({ removed: 1, kept: 2 });
    expect(settle).not.toHaveBeenCalled();
    expect(left()).toEqual(['image-0002', 'image-0003']);
  });

  it('stops at once when the user signs out', async () => {
    copies('image-0001', 'image-0002');
    let stop = false;
    settle.mockImplementation(async () => ((stop = true), { removable: true, reason: 'same' }));
    expect(await run({ stopped: () => stop })).toEqual({ removed: 1, kept: 1 });
    expect(left()).toEqual(['image-0002']);
  });

  it('does nothing where there are no copies, and never in a browser', async () => {
    expect(await run()).toEqual({ removed: 0, kept: 0 });
    expect(sort).toHaveBeenCalledWith({ userId: UID, ids: [] }); // main still looks after repaired images
    expect(dbs.size).toBe(0);
    copies('image-0001');
    delete (window as { cadence?: unknown }).cadence;
    expect(await run()).toEqual({ removed: 0, kept: 0 });
    expect(left()).toEqual(['image-0001']);
  });
});
