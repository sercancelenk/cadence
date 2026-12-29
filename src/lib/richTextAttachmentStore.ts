import { STORAGE_PREFIX } from './appBranding';
import {
  attachmentUri,
  createAttachmentId,
  parseAttachmentId,
  type RichTextAttachmentScope,
} from './richTextAttachmentUri';
import { blobToBase64, compressImageForAttachment } from './richTextImagePipeline';
import { fetchRichTextAttachmentUserId } from './richTextAttachmentUser';
import {
  createFileAttachmentId,
  FILE_MAX_BYTES,
  isFileAttachmentId,
  type FileAttachment,
} from './richTextFileAttachment';
import { t } from './i18n';

export type StoredRichTextImage = {
  attachmentId: string;
  src: string;
  width: number;
  height: number;
  alt?: string;
};

const IDB_NAME = `${STORAGE_PREFIX}-attachments`;
const IDB_VERSION = 1;
const IDB_STORE = 'blobs';

export const attachmentDbName = (userId: string): string => `${IDB_NAME}-${userId}`;

const blobUrlCache = new Map<string, string>();

function base64ToBlob(b64: string, mimeType: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

function hasElectronAttachments(): boolean {
  return typeof window !== 'undefined' && !!window.cadence?.attachmentWrite;
}

export function electronAttachmentsAvailable(): boolean {
  return hasElectronAttachments();
}

function idbOpen(userId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(attachmentDbName(userId), IDB_VERSION);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed.'));
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
  });
}

async function idbPut(userId: string, attachmentId: string, blob: Blob): Promise<void> {
  const db = await idbOpen(userId);
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed.'));
      // A refused Blob (WebKit private sessions) can abort the transaction without an error event;
      // without this the write would never settle and the upload would hang silently.
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write was aborted.'));
      tx.objectStore(IDB_STORE).put(blob, attachmentId);
    });
  } finally {
    db.close();
  }
}

/** Shown when the browser refuses to store an image; nothing is added to the note in that case. */
export const IMAGE_NOT_SAVED_IN_BROWSER =
  t('This image could not be saved in this browser, so it was not added. Private browsing or full browser storage can block images.');

/** The browser's storage refused the image (IndexedDB open or write failed). */
export class AttachmentNotSavedError extends Error {
  constructor(cause: unknown) {
    super(IMAGE_NOT_SAVED_IN_BROWSER, { cause });
    this.name = 'AttachmentNotSavedError';
  }
}

/** One request against the store, settled only when its transaction is: a delete that did not commit is a failure. */
export async function withAttachmentDb<T>(
  userId: string,
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await idbOpen(userId);
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, mode);
      const req = run(tx.objectStore(IDB_STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB request failed.'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB request was aborted.'));
    });
  } finally {
    db.close();
  }
}

async function idbGet(userId: string, attachmentId: string): Promise<Blob | null> {
  const db = await idbOpen(userId);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    tx.oncomplete = () => db.close();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB read failed.'));
    const req = tx.objectStore(IDB_STORE).get(attachmentId);
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed.'));
  });
}

async function storeViaElectron(
  attachmentId: string,
  blob: Blob,
  mimeType: string,
): Promise<void> {
  const dataBase64 = await blobToBase64(blob);
  const r = await window.cadence!.attachmentWrite!({
    attachmentId,
    dataBase64,
    mimeType,
  });
  if (!r?.ok) throw new Error(r?.error ?? t('Could not save image attachment.'));
}

/**
 * Compress, persist as a sidecar attachment, return stable URI for JSON.
 */
export async function storeRichTextImage(
  input: Blob | File,
  scope: RichTextAttachmentScope,
  userId: string,
  alt?: string,
): Promise<StoredRichTextImage> {
  const compressed = await compressImageForAttachment(input);
  const attachmentId = createAttachmentId(scope.documentKind, scope.documentId);

  if (hasElectronAttachments()) {
    await storeViaElectron(attachmentId, compressed.blob, compressed.mimeType);
  } else {
    try {
      await idbPut(userId, attachmentId, compressed.blob);
    } catch (err) {
      throw new AttachmentNotSavedError(err);
    }
  }

  // Keep an in-memory blob URL so the image renders immediately after paste
  // without a read-after-write round trip (Electron IPC / protocol can lag).
  const prev = blobUrlCache.get(attachmentId);
  if (prev) URL.revokeObjectURL(prev);
  blobUrlCache.set(attachmentId, URL.createObjectURL(compressed.blob));

  return {
    attachmentId,
    src: attachmentUri(attachmentId),
    width: compressed.width,
    height: compressed.height,
    alt: alt?.trim() || undefined,
  };
}

/** Shown when the browser refuses to store a file; nothing is added to the note in that case. */
export const FILE_NOT_SAVED_IN_BROWSER =
  t('This file could not be saved in this browser, so it was not added. Private browsing or full browser storage can block files.');

const FILE_NOT_HERE = t('This file is not on this device. A full backup from the device it was added on brings it back.');

/** Our own sealed data format; inside an attachment it could not be told apart from the seal around it. */
function looksSealed(bytes: Uint8Array): boolean {
  let i = 0;
  while (i < bytes.length && (bytes[i] === 0x20 || (bytes[i]! >= 0x09 && bytes[i]! <= 0x0d))) i += 1;
  if (bytes[i] !== 0x7b) return false;
  try {
    const o = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown> | null;
    return !!o && typeof o.magic === 'string' && typeof o.iv === 'string' && typeof o.ct === 'string';
  } catch {
    return false;
  }
}

/** Stores the bytes as they are. On the desktop only the encrypted store gets them: IndexedDB is not encrypted. */
async function putFile(userId: string, attachmentId: string, blob: Blob): Promise<void> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (looksSealed(bytes)) throw new Error(t('This is an encrypted Cadence data file. It cannot be attached to a note.'));
  if (hasElectronAttachments()) {
    const r = await window.cadence!.attachedFileWrite?.({ attachmentId, bytes });
    if (!r?.ok) throw new Error(r?.error ?? t('The file could not be saved on this device, so it was not added.'));
    return;
  }
  try {
    await idbPut(userId, attachmentId, new Blob([bytes], { type: 'application/octet-stream' }));
  } catch (err) {
    throw new Error(FILE_NOT_SAVED_IN_BROWSER, { cause: err });
  }
}

/** Stores a file the user picked, pasted or dropped. Resolves only when it is safely stored. */
export async function storeRichTextFile(
  file: File,
  scope: RichTextAttachmentScope,
  userId: string,
): Promise<{ attachmentId: string }> {
  if (file.size > FILE_MAX_BYTES) throw new Error(t('“{name}” is larger than 25 MB, so it was not added.', { name: file.name }));
  if (file.size === 0) throw new Error(t('“{name}” is empty, so it was not added.', { name: file.name }));
  const attachmentId = createFileAttachmentId(scope);
  await putFile(userId, attachmentId, file);
  return { attachmentId };
}

export async function fileStatus(file: FileAttachment): Promise<{ onDevice: boolean; openable: boolean }> {
  if (hasElectronAttachments()) {
    const r = await window.cadence!.attachedFileStatus?.({ attachmentId: file.id, name: file.name }).catch(() => null);
    // Unknown is shown as present: the buttons then say what is wrong when pressed.
    return { onDevice: r?.onDevice !== false, openable: r?.openable === true };
  }
  return { onDevice: await attachmentExistsLocally(file.id, ''), openable: false };
}

/** Opens a read-only copy in the program the computer uses for it. Resolves with what to tell the user. */
export async function openFileAttachment(file: FileAttachment): Promise<string> {
  const r = await window.cadence?.attachedFileOpen?.({ attachmentId: file.id, name: file.name }).catch(() => null);
  if (r?.ok) return t('Opened a read-only copy. Changes made there are not saved in the note.');
  return r?.error ?? t('The file could not be opened. Save a copy instead.');
}

/** Saves a copy where the user chooses. Resolves with what to tell the user, or null when they cancelled. */
export async function saveFileAttachment(file: FileAttachment): Promise<string | null> {
  if (hasElectronAttachments()) {
    const r = await window.cadence!.attachedFileSave?.({ attachmentId: file.id, name: file.name }).catch(() => null);
    if (r?.canceled) return null;
    return r?.ok ? t('Saved a copy to {path}.', { path: String(r.path) }) : (r?.error ?? t('The file could not be saved.'));
  }
  const blob = await loadAttachmentBlob(file.id, '');
  if (!blob) return FILE_NOT_HERE;
  // Never the file's own type: the browser must download it, not show it as a page of this site.
  const url = URL.createObjectURL(new Blob([blob], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return null;
}

async function loadAttachmentBlob(id: string, userId: string): Promise<Blob | null> {
  // 1) IPC read — uses Electron session uid (no renderer userId needed).
  if (window.cadence?.attachmentRead) {
    try {
      const r = await window.cadence.attachmentRead({ attachmentId: id });
      if (r?.ok && r.dataBase64) {
        return base64ToBlob(r.dataBase64, r.mimeType ?? 'image/webp');
      }
    } catch {
      /* stale main process — fall through */
    }
  }

  // 2) Custom protocol (Electron img + fetch previews).
  try {
    const resp = await fetch(attachmentUri(id));
    if (resp.ok) {
      const blob = await resp.blob();
      if (blob.size > 0) return blob;
    }
  } catch {
    /* not in Electron or protocol unavailable */
  }

  // 3) IndexedDB: the browser's store, and on the desktop the copies older versions left there until
  // `retirePlainImageCopies` has proven the encrypted image. Session scope first, then prop scope.
  const idbScopes = new Set<string>();
  if (userId) idbScopes.add(userId);
  const sessionId = await fetchRichTextAttachmentUserId(userId);
  if (sessionId) idbScopes.add(sessionId);
  for (const uid of idbScopes) {
    try {
      const blob = await idbGet(uid, id);
      if (blob?.size) return blob;
    } catch {
      /* try next scope */
    }
  }
  return null;
}

/**
 * Resolve attachment URI for in-editor display.
 * Always returns a `blob:` URL when the sidecar exists.
 */
export async function resolveAttachmentDisplayUrl(
  src: string,
  userId: string,
): Promise<string> {
  const id = parseAttachmentId(src);
  if (!id) return src;

  const cached = blobUrlCache.get(id);
  if (cached) return cached;

  const blob = await loadAttachmentBlob(id, userId);
  if (!blob) return src;
  const prev = blobUrlCache.get(id);
  if (prev) URL.revokeObjectURL(prev);
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(id, url);
  return url;
}

/** Drop cached blob URLs (call when leaving a screen — not global page unload). */
export function releaseAttachmentBlobUrls(ids?: Iterable<string>): void {
  if (!ids) {
    for (const url of blobUrlCache.values()) URL.revokeObjectURL(url);
    blobUrlCache.clear();
    return;
  }
  for (const id of ids) {
    const url = blobUrlCache.get(id);
    if (url) URL.revokeObjectURL(url);
    blobUrlCache.delete(id);
  }
}

/** @deprecated Prefer releaseAttachmentBlobUrls(ids) from the owning screen. */
export function revokeAttachmentBlobUrls(): void {
  releaseAttachmentBlobUrls();
}

export function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/*';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.click();
  });
}

/**
 * Read an image from clipboard or drag-and-drop data transfer.
 * Must stay synchronous — ProseMirror paste/drop handlers cannot await.
 */
export function readDataTransferImageFile(clipboardData: DataTransfer | null): Blob | null {
  if (!clipboardData) return null;

  for (const file of clipboardData.files) {
    if (file.type.startsWith('image/') && file.size > 0) return file;
  }

  for (const item of clipboardData.items) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue;
    const file = item.getAsFile();
    if (file instanceof Blob && file.size > 0) return file;
  }

  // macOS screenshot paste often ships HTML with a file:// src but no file item.
  const html = clipboardData.getData('text/html') ?? '';
  const dataUrlMatch = html.match(/\bsrc=["'](data:image\/[^"']+)["']/i);
  if (dataUrlMatch?.[1]) {
    try {
      return dataUrlToBlob(dataUrlMatch[1]);
    } catch {
      /* fall through */
    }
  }

  return null;
}

/**
 * Cap the base64 payload we will `atob` from clipboard HTML. base64 inflates
 * bytes by ~4/3, so this bounds the decoded image to roughly 40 MB and prevents
 * a crafted multi-hundred-MB clipboard data: URL from exhausting renderer
 * memory before the compression pipeline's own size guard runs.
 */
const MAX_DATA_URL_BASE64_LENGTH = 56 * 1024 * 1024;

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, b64] = dataUrl.split(',');
  if (!b64) throw new Error('Invalid data URL.');
  if (b64.length > MAX_DATA_URL_BASE64_LENGTH) {
    throw new Error(t('Pasted image is too large.'));
  }
  const mime = header?.match(/data:([^;]+)/)?.[1] ?? 'image/png';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** @deprecated Use readDataTransferImageFile */
export function readClipboardImageFile(clipboardData: DataTransfer | null): Blob | null {
  return readDataTransferImageFile(clipboardData);
}

export function dataTransferHasImageFiles(dataTransfer: DataTransfer | null): boolean {
  return readDataTransferImageFile(dataTransfer) !== null;
}

export async function attachmentExistsLocally(id: string, userId: string): Promise<boolean> {
  const blob = await loadAttachmentBlob(id, userId);
  return !!blob && blob.size > 0;
}

export async function readAttachmentBlobForSync(id: string, userId: string): Promise<Blob | null> {
  return loadAttachmentBlob(id, userId);
}

export async function importAttachmentBlob(
  userId: string,
  attachmentId: string,
  blob: Blob,
  mimeType?: string,
): Promise<void> {
  if (isFileAttachmentId(attachmentId)) {
    await putFile(userId, attachmentId, blob);
    return;
  }
  const type = mimeType || blob.type || 'image/webp';
  if (hasElectronAttachments()) {
    await storeViaElectron(attachmentId, blob, type);
  } else {
    await idbPut(userId, attachmentId, blob);
  }
  const prev = blobUrlCache.get(attachmentId);
  if (prev) URL.revokeObjectURL(prev);
  blobUrlCache.set(attachmentId, URL.createObjectURL(blob));
}
