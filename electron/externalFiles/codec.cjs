'use strict';

/**
 * Bytes <-> editor text for files opened from Finder (file mode). Pure: no fs, no Electron.
 *
 * The rule this module exists for: a file is editable only when the bytes we would write back for the text we
 * show are EXACTLY the bytes on disk (`inspectBytes` checks the round trip). Anything else (invalid UTF-8,
 * mixed or old-Mac line endings, UTF-16 BE, NUL characters) opens view-only, so saving can never change a byte
 * the user did not edit.
 */

// util's decoder, not a test environment's global (jsdom replaces some globals).
const { TextDecoder } = require('util');
const crypto = require('crypto');

const { NOTE_FILE_MAX_BYTES } = require('../noteFileIo.cjs');

/** Extensions file mode opens (Finder associations and the Open dialog use the same list). */
const FILE_MODE_EXTENSIONS = Object.freeze(['md', 'markdown', 'txt']);

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const UTF16LE_BOM = Buffer.from([0xff, 0xfe]);
const UTF16BE_BOM = Buffer.from([0xfe, 0xff]);

/**
 * @typedef {'utf8' | 'utf16le'} Encoding
 * @typedef {'lf' | 'crlf' | 'none' | 'mixed'} Eol
 * @typedef {'not-utf8' | 'unsupported-encoding' | 'mixed-eol' | 'not-text' | 'not-round-trippable'} CodecReadOnlyReason
 * @typedef {{ encoding: Encoding; bom: boolean; eol: Eol; text: string; readOnlyReason: CodecReadOnlyReason | null }} Inspection
 */

/** @param {string} name a file name or path @returns {string} lower-case extension without the dot, or '' */
function extensionOf(name) {
  const base = String(name).split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/** @param {string} name */
function isFileModeExtension(name) {
  return FILE_MODE_EXTENSIONS.includes(extensionOf(name));
}

/** @param {Buffer} buf */
function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** @param {Buffer} a @param {Buffer} b */
function startsWith(a, b) {
  return a.length >= b.length && a.subarray(0, b.length).equals(b);
}

/**
 * @param {string} text
 * @returns {Exclude<Eol, 'mixed'> | 'mixed'}
 */
function detectEol(text) {
  let crlf = 0;
  let lf = 0;
  let cr = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) {
        crlf += 1;
        i += 1;
      } else {
        cr += 1;
      }
    } else if (c === 10) {
      lf += 1;
    }
  }
  // A lone CR (classic Mac) or both styles in one file: a save would have to pick one, so view-only.
  if (cr > 0 || (crlf > 0 && lf > 0)) return 'mixed';
  if (crlf > 0) return 'crlf';
  if (lf > 0) return 'lf';
  return 'none';
}

/** Unpaired UTF-16 surrogates cannot be written as UTF-8 without a replacement character. */
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** @param {string} text */
function isWellFormedText(text) {
  return !LONE_SURROGATE.test(text);
}

/**
 * The bytes for `text` in the file's own format. Line breaks in `text` may be \n, \r\n or \r; they are all
 * written in the file's style (`none` is written as LF, the editor's own style).
 * @param {string} text
 * @param {{ encoding: Encoding; bom: boolean; eol: Eol }} format
 * @returns {Buffer}
 */
function encodeText(text, format) {
  const normalized = String(text).replace(/\r\n?/g, '\n');
  const joined = format.eol === 'crlf' ? normalized.replace(/\n/g, '\r\n') : normalized;
  if (format.encoding === 'utf16le') {
    const body = Buffer.from(joined, 'utf16le');
    return format.bom ? Buffer.concat([UTF16LE_BOM, body]) : body;
  }
  const body = Buffer.from(joined, 'utf8');
  return format.bom ? Buffer.concat([UTF8_BOM, body]) : body;
}

/**
 * What a file's bytes are and the text the editor shows (line breaks normalized to \n).
 * @param {Buffer} buf
 * @returns {Inspection}
 */
function inspectBytes(buf) {
  /** @type {Encoding} */
  let encoding = 'utf8';
  let bom = false;
  /** @type {CodecReadOnlyReason | null} */
  let reason = null;
  let raw;
  if (startsWith(buf, UTF8_BOM)) {
    bom = true;
    raw = decodeStrict('utf-8', buf.subarray(3));
  } else if (startsWith(buf, UTF16LE_BOM)) {
    bom = true;
    encoding = 'utf16le';
    raw = decodeStrict('utf-16le', buf.subarray(2));
  } else if (startsWith(buf, UTF16BE_BOM)) {
    // Shown, never written: Node cannot encode UTF-16 BE and we do not want a home-made encoder.
    bom = true;
    const swapped = Buffer.from(buf.subarray(2));
    if (swapped.length % 2 === 0) swapped.swap16();
    raw = decodeStrict('utf-16le', swapped);
    reason = 'unsupported-encoding';
  } else {
    raw = decodeStrict('utf-8', buf);
  }
  let text;
  if (raw === null) {
    if (!reason) reason = 'not-utf8';
    text = encoding === 'utf16le' ? buf.subarray(2).toString('utf16le') : buf.subarray(bom ? 3 : 0).toString('utf8');
  } else {
    text = raw;
  }
  const eol = detectEol(text);
  if (!reason && eol === 'mixed') reason = 'mixed-eol';
  if (!reason && text.includes('\u0000')) reason = 'not-text';
  const normalized = text.replace(/\r\n?/g, '\n');
  if (!reason && !encodeText(normalized, { encoding, bom, eol }).equals(buf)) reason = 'not-round-trippable';
  return { encoding, bom, eol, text: normalized, readOnlyReason: reason };
}

/**
 * @param {'utf-8' | 'utf-16le'} label
 * @param {Buffer} bytes
 * @returns {string | null} null when the bytes are not valid in that encoding
 */
function decodeStrict(label, bytes) {
  if (label === 'utf-16le' && bytes.length % 2 !== 0) return null;
  try {
    // ignoreBOM: the BOM was already taken off; a second one is content and must survive.
    return new TextDecoder(label, { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

module.exports = {
  FILE_MODE_EXTENSIONS,
  MAX_FILE_BYTES: NOTE_FILE_MAX_BYTES,
  extensionOf,
  isFileModeExtension,
  sha256Hex,
  detectEol,
  isWellFormedText,
  encodeText,
  inspectBytes,
};
