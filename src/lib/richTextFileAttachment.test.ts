import { getSchema } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentPlainText } from './agentAccess/plainText';
import { buildNoteRevisionSummary } from './noteRevision/noteRevisionSummary';
import type { RichTextDoc } from './richText';
import { extractPlainText } from './richText';
import { collectReferencedAttachmentIds } from './richTextAttachmentIndex';
import { isValidAttachmentId } from './richTextAttachmentUri';
import { serializeRichNodesToClipboardPlainText } from './richTextClipboard';
import { normalizeDocAttachmentsForStorage } from './richTextDocAttachments';
import { createRichTextExtensions } from './richTextEditorExtensions';
import {
  createFileAttachmentId,
  displayFileName,
  fileAttachmentFromAttrs,
  fileAttachmentNode,
  fileKind,
  formatFileSize,
  isFileAttachmentId,
  readDataTransferFiles,
} from './richTextFileAttachment';
import { exportNoteContent } from './noteExport';

const ID = 'note-n1-file-0a1b2c3d4e5f';
const NODE = fileAttachmentNode(ID, 'Quarterly report.pdf', 1_258_291);
const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'See:' }] }, NODE] } as RichTextDoc;

afterEach(() => vi.unstubAllGlobals());

describe('what makes an attachment a file', () => {
  it('is its id, which stays valid whatever the note is called', () => {
    for (const documentId of ['n1', '7f0a5f0e-8d5c-4b7f-9c51-0123456789ab', 'x'.repeat(200), 'özel not']) {
      const id = createFileAttachmentId({ documentKind: 'note', documentId });
      expect(isFileAttachmentId(id), id).toBe(true);
      expect(isValidAttachmentId(id), id).toBe(true);
    }
    vi.stubGlobal('crypto', {}); // the fallback without randomUUID
    expect(isFileAttachmentId(createFileAttachmentId({ documentKind: 'note', documentId: 'n1' }))).toBe(true);
  });

  it('never takes an image for a file', () => {
    for (const id of ['note-n1-0a1b2c3d4e5f', 'attachment-compat-0001', 'note-file-0a1b2c3d4e5f-aabbccddeeff', '', null]) {
      expect(isFileAttachmentId(id), String(id)).toBe(false);
    }
    expect(fileAttachmentFromAttrs({ src: 'https://example.com/a-file-0a1b2c3d4e5f', alt: 'a.pdf' })).toBeNull();
    expect(fileAttachmentFromAttrs(undefined)).toBeNull();
  });

  it('is recognized by address alone, as after a markdown import', () => {
    expect(fileAttachmentFromAttrs({ src: `cadence-attachment://${ID}`, alt: 'a.pdf' })).toEqual({ id: ID, name: 'a.pdf', info: '' });
  });
});

describe('names, kinds and sizes', () => {
  it('shows a name that cannot disguise its extension', () => {
    expect(displayFileName('invoice\u202Efdp.exe')).toBe('invoicefdp.exe');
    expect(displayFileName(' \n ')).toBe('File');
    const long = displayFileName(`${'x'.repeat(300)}.pdf`);
    expect(long).toHaveLength(120);
    expect(long.endsWith('….pdf')).toBe(true);
  });

  it('describes the file', () => {
    expect(NODE.attrs.title).toBe('PDF · 1.2 MB');
    expect(fileAttachmentNode(ID, 'Makefile', 12).attrs.title).toBe('12 B');
    expect(fileKind('.gitignore')).toBe('');
    expect(formatFileSize(2048)).toBe('2 KB');
  });
});

describe('the rest of the app sees the file', () => {
  it('keeps the node through the editor schema and storage', () => {
    const stored = normalizeDocAttachmentsForStorage(getSchema(createRichTextExtensions('')).nodeFromJSON(DOC).toJSON() as RichTextDoc);
    expect(fileAttachmentFromAttrs(stored.content![1]!.attrs)).toEqual({ id: ID, name: 'Quarterly report.pdf', info: 'PDF · 1.2 MB' });
  });

  it('counts it as used in notes, tasks and locked notes', () => {
    const body = JSON.stringify(DOC);
    const used = (data: object) => collectReferencedAttachmentIds(data as never);
    expect(used({ notes: [{ body, bodyFormat: 'prosemirror' }] })).toEqual([ID]);
    expect(used({ todoItems: [{ body, bodyFormat: 'prosemirror' }] })).toEqual([ID]);
    expect(used({ notes: [{ body: 'sealed', locked: true, attachmentRefs: [ID] }] })).toEqual([ID]);
  });

  it('finds it by name in search, and names it in copied and exported text', () => {
    expect(extractPlainText(DOC)).toContain('Quarterly report.pdf');
    expect(serializeRichNodesToClipboardPlainText(DOC.content!)).toContain('[file: Quarterly report.pdf]');
    for (const format of ['md', 'txt', 'html'] as const) {
      const text = exportNoteContent(DOC, 'Title', format);
      expect(text, format).toContain('[file: Quarterly report.pdf]');
      expect(text, format).not.toContain(ID);
    }
  });

  it('gives agents neither the content nor the name', () => {
    const text = agentPlainText({ body: JSON.stringify(DOC), bodyFormat: 'prosemirror' });
    expect(text).toContain('[file]');
    expect(text).not.toContain('Quarterly');
  });

  it('is told apart from images in the version history', () => {
    const snap = (body: object) => ({ title: 'n', body: JSON.stringify(body), bodyFormat: 'prosemirror', bodyPlainText: '' }) as never;
    const empty = { type: 'doc', content: [{ type: 'paragraph' }] };
    expect(buildNoteRevisionSummary(snap(empty), snap(DOC))).toBe('File added');
    expect(buildNoteRevisionSummary(snap(empty), snap({ ...DOC, content: [NODE, NODE] }))).toBe('2 files added');
  });
});

describe('files in a paste or drop', () => {
  const item = (file: File, isDirectory = false) => ({ kind: 'file', type: file.type, getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory }) });
  const pdf = new File(['x'], 'a.pdf', { type: 'application/pdf' });
  const png = new File(['x'], 'a.png', { type: 'image/png' });

  it('takes files, leaves pictures and text, and counts folders', () => {
    const items = [item(pdf), item(png), item(new File([], 'folder'), true), { kind: 'string', type: 'text/plain' }];
    expect(readDataTransferFiles({ items, files: [] } as never)).toEqual({ files: [pdf], folders: 1 });
    expect(readDataTransferFiles({ items: [], files: [pdf, png] } as never)).toEqual({ files: [pdf], folders: 0 });
    expect(readDataTransferFiles(null)).toEqual({ files: [], folders: 0 });
  });
});
