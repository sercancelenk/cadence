/**
 * QA N2: a browser that refuses the image Blob (WebKit private sessions) must make the upload fail
 * with a clear message instead of hanging or inserting a broken image.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./richTextImagePipeline', async (orig) => ({
  ...(await orig<typeof import('./richTextImagePipeline')>()),
  compressImageForAttachment: vi.fn(async () => ({ blob: new Blob(['webp'], { type: 'image/webp' }), mimeType: 'image/webp', width: 1, height: 1 })),
}));

type Failure = 'abort' | 'error' | 'throw';

/** An IndexedDB whose write fails the way the browser chose. */
function installRefusingIndexedDB(failure: Failure) {
  const closed = vi.fn();
  vi.stubGlobal('indexedDB', {
    open() {
      const req: { result: unknown; onsuccess: (() => void) | null; onerror: (() => void) | null; onupgradeneeded: (() => void) | null } = {
        result: null,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      req.result = {
        objectStoreNames: { contains: () => true },
        close: closed,
        transaction: () => {
          const tx = {
            error: new DOMException('Error preparing Blob/File data to be stored in object store', 'UnknownError'),
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            objectStore: () => ({
              put: () => {
                if (failure === 'throw') throw new DOMException('refused', 'DataCloneError');
                queueMicrotask(() => (failure === 'abort' ? tx.onabort?.() : tx.onerror?.()));
                return {};
              },
            }),
          };
          return tx;
        },
      };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  });
  return closed;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe('storeRichTextImage when the browser refuses the image', () => {
  it.each(['abort', 'error', 'throw'] as const)('fails with the plain message (%s) and closes the database', async (failure) => {
    const closed = installRefusingIndexedDB(failure);
    const store = await import('./richTextAttachmentStore');
    const attempt = store.storeRichTextImage(new Blob(['x'], { type: 'image/png' }), { documentKind: 'note', documentId: 'n1' }, 'u1');
    await expect(attempt).rejects.toBeInstanceOf(store.AttachmentNotSavedError);
    await expect(attempt).rejects.toThrow(store.IMAGE_NOT_SAVED_IN_BROWSER);
    expect(closed).toHaveBeenCalled();
  });
});
