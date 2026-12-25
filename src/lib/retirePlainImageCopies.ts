/**
 * Desktop only: removes the unencrypted image copies that versions up to 2026.12.97 kept in IndexedDB beside the
 * encrypted ones. A copy goes only when the main process says so, after it read the encrypted image back from disk
 * and found the same bytes (electron/plainImageCopies.cjs). In every other case (locked, unreadable, different,
 * failed) it stays and the next pass tries again. The browser version keeps its images in IndexedDB and never gets here.
 */
import { attachmentDbName, withAttachmentDb } from './richTextAttachmentStore';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function hasCopies(userId: string): Promise<boolean> {
  if (typeof indexedDB === 'undefined') return false;
  // Opening creates the database, so look first.
  if (typeof indexedDB.databases !== 'function') return true;
  return (await indexedDB.databases()).some((db) => db.name === attachmentDbName(userId));
}

function deleteDatabase(name: string): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(name);
    // Another window may still hold it open; it is empty, and goes when that one closes.
    req.onsuccess = req.onerror = req.onblocked = () => resolve();
  });
}

export async function retirePlainImageCopies(
  userId: string,
  { stopped = () => false, pauseMs = 50 }: { stopped?: () => boolean; pauseMs?: number } = {},
): Promise<{ removed: number; kept: number }> {
  const result = { removed: 0, kept: 0 };
  const cad = window.cadence;
  if (!cad?.plainImageCopiesSort || !cad.plainImageCopySettle) return result;
  if (!(await hasCopies(userId))) {
    // Nothing left to remove; main still looks after the images it repaired earlier.
    await cad.plainImageCopiesSort({ userId, ids: [] });
    return result;
  }

  const keys = await withAttachmentDb(userId, 'readonly', (store) => store.getAllKeys());
  if (keys.length > 0) {
    const ids = keys.filter((k): k is string => typeof k === 'string');
    const sorted = await cad.plainImageCopiesSort({ userId, ids });
    if (!sorted.ok) return { removed: 0, kept: keys.length };
    const remove = async (id: string) => {
      await withAttachmentDb(userId, 'readwrite', (store) => store.delete(id));
      result.removed += 1;
    };
    for (const id of sorted.expired ?? []) {
      if (stopped()) break;
      await remove(id);
    }
    for (const id of sorted.check ?? []) {
      if (stopped()) break;
      try {
        const blob = (await withAttachmentDb(userId, 'readonly', (store) => store.get(id))) as Blob | undefined;
        if (blob?.size) {
          const bytes = new Uint8Array(await blob.arrayBuffer());
          if ((await cad.plainImageCopySettle({ userId, attachmentId: id, bytes })).removable) await remove(id);
        }
      } catch {
        /* this one stays; the others go on */
      }
      await pause(pauseMs);
    }
    result.kept = keys.length - result.removed;
  }
  if (result.kept === 0 && !stopped()) {
    // Nothing was added meanwhile: this version writes no copies on the desktop. Checked again all the same.
    const left = await withAttachmentDb(userId, 'readonly', (store) => store.count());
    if (left === 0) await deleteDatabase(attachmentDbName(userId));
  }
  return result;
}
