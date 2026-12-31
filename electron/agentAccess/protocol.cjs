'use strict';

/**
 * Wire protocol between the app and `cadence-agent`, the small native helper an AI client starts
 * (electron/agentAccess/native/). The helper only carries bytes: MCP is spoken by the app itself.
 *
 * Every message is a frame: 4-byte big-endian length, then that many bytes.
 *
 *   helper -> app   hello   {"v":1,"client":"<id>","nonce":"<base64, 32 bytes>"}
 *   app -> helper   answer  {"v":1,"nonce":"<base64, 32 bytes>","proof":"<base64>"}
 *   helper -> app   finish  {"proof":"<base64>"}
 *   both ways       AES-256-GCM frames (ciphertext, then the 16-byte tag)
 *
 * Both sides prove they hold the client's secret without sending it. The two traffic keys come from the secret
 * and both nonces, so a program sitting in the middle (a pipe opened under the same name first) can pass the
 * proofs along but cannot read or change what follows. The app writes nothing before a well-formed hello from a
 * known client.
 *
 * The native helper implements the same steps; `VECTOR` pins both sides to the same bytes.
 */

const crypto = require('crypto');

const PROTOCOL_VERSION = 1;
const NONCE_BYTES = 32;
const SECRET_BYTES = 32;
const TAG_BYTES = 16;
/** Handshake frames are small; anything larger is not ours. */
const MAX_HANDSHAKE_FRAME = 1024;
/** Plaintext carried by one frame. Longer writes are split. */
const MAX_CHUNK = 64 * 1024;
const MAX_FRAME = MAX_CHUNK + TAG_BYTES;

const LABEL = Object.freeze({
  serverProof: 'cadence-agent/1 server proof',
  clientProof: 'cadence-agent/1 client proof',
  toApp: 'cadence-agent/1 helper to app',
  toHelper: 'cadence-agent/1 app to helper',
});

const CLIENT_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** @param {Buffer} key @param {...(Buffer | string)} parts */
function hmac(key, ...parts) {
  const h = crypto.createHmac('sha256', key);
  for (const part of parts) h.update(part);
  return h.digest();
}

/** HKDF-SHA256 for a single 32-byte block, written out so the helper can do the same with HMAC alone. */
function deriveKey(secret, salt, info) {
  return hmac(hmac(salt, secret), info, Buffer.from([1]));
}

/**
 * @param {Buffer} secret
 * @param {string} clientId
 * @param {Buffer} helperNonce
 * @param {Buffer} appNonce
 */
function deriveSession(secret, clientId, helperNonce, appNonce) {
  const transcript = Buffer.concat([Buffer.from(clientId, 'utf8'), Buffer.from([0]), helperNonce, appNonce]);
  const salt = Buffer.concat([helperNonce, appNonce]);
  return {
    serverProof: hmac(secret, LABEL.serverProof, transcript),
    clientProof: hmac(secret, LABEL.clientProof, transcript),
    toAppKey: deriveKey(secret, salt, LABEL.toApp),
    toHelperKey: deriveKey(secret, salt, LABEL.toHelper),
  };
}

function sameBytes(a, b) {
  return Buffer.isBuffer(a) && Buffer.isBuffer(b) && a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Strict base64 of an exact length, or null. */
function decodeBytes(value, length) {
  if (typeof value !== 'string' || value.length > 128) return null;
  const buf = Buffer.from(value, 'base64');
  return buf.length === length && buf.toString('base64') === value ? buf : null;
}

function counterNonce(counter) {
  const nonce = Buffer.alloc(12);
  nonce.writeBigUInt64BE(counter, 4);
  return nonce;
}

/** Seals plaintext in order. Each direction has its own key, so a counter is never reused under one key. */
function createSealer(key) {
  let counter = 0n;
  return (plain) => {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, counterNonce(counter));
    counter += 1n;
    return Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  };
}

/** Opens frames in order; throws on a changed, repeated, dropped or reordered frame. */
function createOpener(key) {
  let counter = 0n;
  return (sealed) => {
    if (sealed.length < TAG_BYTES) throw new Error('short frame');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, counterNonce(counter), { authTagLength: TAG_BYTES });
    counter += 1n;
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)), decipher.final()]);
  };
}

function encodeFrame(payload) {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(payload.length, 0);
  return Buffer.concat([head, payload]);
}

/**
 * Splits incoming bytes into frames. `limit()` is read for every frame, so the small handshake limit applies
 * until the session is up. Throws on an empty or oversized frame before buffering its body.
 * @param {() => number} limit
 */
function createFrameReader(limit) {
  /** @type {Buffer[]} */
  let chunks = [];
  let size = 0;
  const peek = (n) => {
    if (chunks.length > 1 && chunks[0].length < n) chunks = [Buffer.concat(chunks)];
    return chunks[0];
  };
  return {
    push(chunk) {
      chunks.push(chunk);
      size += chunk.length;
    },
    /** @returns {Buffer | null} the next whole frame, or null when more bytes are needed */
    next() {
      if (size < 4) return null;
      const length = peek(4).readUInt32BE(0);
      if (length === 0 || length > limit()) throw new Error('bad frame length');
      if (size < 4 + length) return null;
      const all = peek(4 + length);
      const frame = Buffer.from(all.subarray(4, 4 + length));
      const rest = all.subarray(4 + length);
      if (rest.length > 0) chunks[0] = rest;
      else chunks.shift();
      size -= 4 + length;
      return frame;
    },
  };
}

function parseObject(frame) {
  try {
    const value = JSON.parse(frame.toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** @returns {{ clientId: string; nonce: Buffer } | null} */
function parseHello(frame) {
  const o = parseObject(frame);
  if (!o || o.v !== PROTOCOL_VERSION) return null;
  if (typeof o.client !== 'string' || !CLIENT_ID_RE.test(o.client)) return null;
  const nonce = decodeBytes(o.nonce, NONCE_BYTES);
  return nonce ? { clientId: o.client, nonce, lazy: o.lazy === true } : null;
}

/** @returns {Buffer | null} */
function parseFinish(frame) {
  const o = parseObject(frame);
  return o ? decodeBytes(o.proof, 32) : null;
}

/** Fixed inputs and outputs, checked by the tests here and by `cadence-agent selftest`. */
const VECTOR = Object.freeze({
  secret: Buffer.alloc(32, 0x11),
  clientId: 'claude-code',
  helperNonce: Buffer.alloc(32, 0x22),
  appNonce: Buffer.alloc(32, 0x33),
  plain: Buffer.from('cadence', 'utf8'),
});

module.exports = {
  PROTOCOL_VERSION,
  NONCE_BYTES,
  SECRET_BYTES,
  TAG_BYTES,
  MAX_HANDSHAKE_FRAME,
  MAX_CHUNK,
  MAX_FRAME,
  CLIENT_ID_RE,
  VECTOR,
  deriveSession,
  sameBytes,
  decodeBytes,
  createSealer,
  createOpener,
  encodeFrame,
  createFrameReader,
  parseObject,
  parseHello,
  parseFinish,
};
