import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

/** Bytes <-> editor text: a file is editable only when the text writes back to exactly its bytes. */

const require = createRequire(import.meta.url);
type Format = { encoding: 'utf8' | 'utf16le'; bom: boolean; eol: 'lf' | 'crlf' | 'none' | 'mixed' };
const codec = require('./codec.cjs') as {
  inspectBytes: (b: Buffer) => Format & { text: string; readOnlyReason: string | null };
  encodeText: (t: string, f: Format) => Buffer;
  isWellFormedText: (t: string) => boolean;
  isFileModeExtension: (n: string) => boolean;
};

const TR = 'Çalışma notları: ğüşıöç İĞÜŞÖÇ — “tırnak” ✓ 🎸';

const samples: Array<[string, Buffer]> = [
  ['UTF-8, LF, trailing newline', Buffer.from(`# Başlık\n\n${TR}\n`, 'utf8')],
  ['UTF-8, no trailing newline', Buffer.from(`line one\nline two`, 'utf8')],
  ['UTF-8, CRLF', Buffer.from(`a\r\nb\r\n${TR}\r\n`, 'utf8')],
  ['UTF-8 BOM, CRLF', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`x\r\ny`, 'utf8')])],
  ['UTF-8 BOM, LF', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`${TR}\n`, 'utf8')])],
  ['UTF-16 LE BOM, LF', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${TR}\nend`, 'utf16le')])],
  ['UTF-16 LE BOM, CRLF', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`a\r\n${TR}\r\n`, 'utf16le')])],
  ['empty file', Buffer.alloc(0)],
  ['no line break at all', Buffer.from(TR, 'utf8')],
  ['two BOMs (the second is content)', Buffer.from([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61])],
];

describe('inspectBytes / encodeText round trip', () => {
  it.each(samples)('%s: editable, and the shown text writes back byte for byte', (_name, bytes) => {
    const r = codec.inspectBytes(bytes);
    expect(r.readOnlyReason).toBeNull();
    expect(r.text.includes('\r')).toBe(false);
    expect(codec.encodeText(r.text, r).equals(bytes)).toBe(true);
  });

  it('keeps the format when text is edited', () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a\r\nb\r\n', 'utf8')]);
    const r = codec.inspectBytes(bytes);
    expect(r).toMatchObject({ encoding: 'utf8', bom: true, eol: 'crlf' });
    const out = codec.encodeText(`${r.text}ğ\n`, r);
    expect(out.equals(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('a\r\nb\r\nğ\r\n', 'utf8')]))).toBe(true);
  });

  it('UTF-16 LE text is written as UTF-16 LE with its BOM', () => {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('x\ny', 'utf16le')]);
    const r = codec.inspectBytes(bytes);
    expect(r).toMatchObject({ encoding: 'utf16le', bom: true, eol: 'lf', text: 'x\ny' });
    expect(codec.encodeText('x\nyz', r).equals(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('x\nyz', 'utf16le')]))).toBe(true);
  });
});

describe('view-only cases', () => {
  it('mixed line endings', () => {
    expect(codec.inspectBytes(Buffer.from('a\r\nb\nc')).readOnlyReason).toBe('mixed-eol');
  });
  it('a lone CR (classic Mac line ending)', () => {
    expect(codec.inspectBytes(Buffer.from('a\rb')).readOnlyReason).toBe('mixed-eol');
  });
  it('invalid UTF-8', () => {
    const r = codec.inspectBytes(Buffer.from([0x61, 0xc3, 0x28, 0x62]));
    expect(r.readOnlyReason).toBe('not-utf8');
    expect(typeof r.text).toBe('string');
  });
  it('Latin-1 bytes (not UTF-8)', () => {
    expect(codec.inspectBytes(Buffer.from([0x63, 0x61, 0x66, 0xe9])).readOnlyReason).toBe('not-utf8');
  });
  it('UTF-16 BE is shown but not written', () => {
    const be = Buffer.from('hi', 'utf16le').swap16();
    const r = codec.inspectBytes(Buffer.concat([Buffer.from([0xfe, 0xff]), be]));
    expect(r.readOnlyReason).toBe('unsupported-encoding');
    expect(r.text).toBe('hi');
  });
  it('UTF-16 LE with an odd byte count', () => {
    expect(codec.inspectBytes(Buffer.from([0xff, 0xfe, 0x61, 0x00, 0x62])).readOnlyReason).toBe('not-utf8');
  });
  it('NUL characters (binary data)', () => {
    expect(codec.inspectBytes(Buffer.from([0x61, 0x00, 0x62])).readOnlyReason).toBe('not-text');
  });
});

describe('text checks', () => {
  it('a lone surrogate cannot be saved', () => {
    expect(codec.isWellFormedText('a\uD800b')).toBe(false);
    expect(codec.isWellFormedText('a\uDC00')).toBe(false);
    expect(codec.isWellFormedText('🎸 ok')).toBe(true);
  });
  it('extensions', () => {
    expect(codec.isFileModeExtension('/a/b.MD')).toBe(true);
    expect(codec.isFileModeExtension('/a/b.markdown')).toBe(true);
    expect(codec.isFileModeExtension('/a/b.txt')).toBe(true);
    expect(codec.isFileModeExtension('/a/b.html')).toBe(false);
    expect(codec.isFileModeExtension('/a/.md')).toBe(false);
    expect(codec.isFileModeExtension('/a/md')).toBe(false);
  });
});
