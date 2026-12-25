/**
 * Files attached to a note (PDF, Word, ZIP, ...).
 *
 * In the document a file IS an `image` node: every supported release keeps image nodes and counts their
 * attachment id as "in use", while a node type of our own would be dropped (and the file deleted) by an older
 * release. What makes it a file is the id, which ends in `-file-<random>`. `alt` is the file name and `title` the
 * short description; an older release shows the name where the picture would be. See docs/COMPATIBILITY.md.
 */
import type { Editor } from '@tiptap/core';
import {
  attachmentUri,
  createAttachmentId,
  parseAttachmentId,
  type RichTextAttachmentScope,
} from './richTextAttachmentUri';

/** Mirrored in electron/fileAttachments.cjs, which has the last word on the desktop. */
export const FILE_MAX_BYTES = 25 * 1024 * 1024;

const FILE_ID_RE = /-file-[a-z0-9]{8,24}$/;
const MAX_NAME = 120;

export function isFileAttachmentId(id: string | null | undefined): boolean {
  return !!id && FILE_ID_RE.test(id);
}

export function createFileAttachmentId(scope: RichTextAttachmentScope): string {
  const id = createAttachmentId(scope.documentKind, scope.documentId);
  const cut = id.lastIndexOf('-');
  return `${id.slice(0, cut)}-file${id.slice(cut)}`;
}

/** The name as shown and stored: no line breaks, and no characters that reorder text to disguise the extension. */
export function displayFileName(name: string): string {
  const clean = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, '')
    .trim();
  if (!clean) return 'File';
  if (clean.length <= MAX_NAME) return clean;
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 ? clean.slice(dot).slice(0, 20) : '';
  return `${clean.slice(0, MAX_NAME - ext.length - 1)}…${ext}`;
}

/** `PDF`, `DOCX`; empty when the name has no extension. */
export function fileKind(name: string): string {
  const m = /[^.]\.([a-z0-9]{1,8})$/i.exec(name);
  return m ? m[1]!.toUpperCase() : '';
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type FileAttachment = { id: string; name: string; info: string };

/** The file an `image` node stands for, or null when the node is a picture. */
export function fileAttachmentFromAttrs(attrs: Record<string, unknown> | null | undefined): FileAttachment | null {
  if (!attrs) return null;
  const own = typeof attrs.attachmentId === 'string' ? attrs.attachmentId : '';
  const id = own || parseAttachmentId(typeof attrs.src === 'string' ? attrs.src : '');
  if (!id || !isFileAttachmentId(id)) return null;
  return {
    id,
    name: displayFileName(typeof attrs.alt === 'string' ? attrs.alt : ''),
    info: typeof attrs.title === 'string' ? attrs.title : '',
  };
}

export function fileAttachmentNode(id: string, name: string, size: number) {
  const shown = displayFileName(name);
  return {
    type: 'image',
    attrs: {
      src: attachmentUri(id),
      attachmentId: id,
      alt: shown,
      title: [fileKind(shown), formatFileSize(size)].filter(Boolean).join(' · '),
    },
  };
}

/** The picture the system adds to a copied file (its icon) or to copied text: made for this paste, not a file. */
const isClipboardBitmap = (file: File) => file.name === 'image.png' && Date.now() - file.lastModified < 5000;

/**
 * Every file a paste or drop holds, pictures included, in order. `others` counts the ones that are not pictures;
 * `folders` counts dropped folders, which have no content to attach. Must stay synchronous: the browser empties the
 * transfer once the event is over.
 */
export function readDataTransferFiles(transfer: DataTransfer | null): { files: File[]; others: number; folders: number } {
  let files: File[] = [];
  let folders = 0;
  const items = Array.from(transfer?.items ?? []);
  if (items.length === 0) files = Array.from(transfer?.files ?? []);
  for (const item of items) {
    if (item.kind !== 'file') continue;
    if (item.webkitGetAsEntry?.()?.isDirectory) {
      folders += 1;
      continue;
    }
    const file = item.getAsFile();
    if (file) files.push(file);
  }
  const others = files.filter((f) => !f.type.startsWith('image/')).length;
  if (others > 0) files = files.filter((f) => !isClipboardBitmap(f));
  return { files, others, folders };
}

/**
 * Puts an attachment on its own line next to `pos` and returns the place after it. It never replaces text or a
 * selection and never moves the caret: before an empty line, otherwise after the line `pos` is in. A line to write on
 * is added when nothing follows.
 */
export function insertAttachmentBlock(editor: Editor, pos: number, json: { type: string; attrs: object }): number {
  const { state, view } = editor;
  const node = state.schema.nodeFromJSON(json);
  const $pos = state.doc.resolve(Math.max(0, Math.min(pos, state.doc.content.size)));
  let at = $pos.pos;
  if ($pos.parent.isTextblock) {
    const outer = $pos.node(-1);
    const index = $pos.index(-1);
    const before = $pos.parent.content.size === 0 && outer.canReplaceWith(index, index, node.type);
    at = before ? $pos.before() : $pos.after();
  }
  const tr = state.tr.insert(at, node);
  const after = at + node.nodeSize;
  if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, state.schema.nodes.paragraph!.create());
  view.dispatch(tr.scrollIntoView());
  return after;
}

export function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}
