'use strict';

/**
 * The local channel `cadence-agent` connects to: a Unix socket in a folder only this user can enter, never a
 * TCP port, so no web page and no other computer can reach it. Handshake and encryption: protocol.cjs.
 *
 * It knows nothing about notes or tasks. A client that proved itself is handed on as a plain duplex stream.
 */

const nodeNet = require('net');
const nodeFs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Duplex } = require('stream');
const {
  NONCE_BYTES,
  MAX_HANDSHAKE_FRAME,
  MAX_CHUNK,
  MAX_FRAME,
  PROTOCOL_VERSION,
  deriveSession,
  sameBytes,
  createSealer,
  createOpener,
  encodeFrame,
  createFrameReader,
  parseHello,
  parseFinish,
} = require('./protocol.cjs');

const HANDSHAKE_TIMEOUT_MS = 5_000;
const MAX_CONNECTIONS = 16;
/** `sockaddr_un.sun_path` on macOS holds 104 bytes, the closing NUL included. */
const MAX_SOCKET_PATH_BYTES = 103;

/**
 * @typedef {{ clientId: string; stream: import('stream').Duplex; close: () => void }} AgentSession
 */

/** The plaintext side of one connection. */
function createSecureStream(socket, seal) {
  return new Duplex({
    // The helper has gone once it stops sending, so the answer side ends with it.
    allowHalfOpen: false,
    read() {
      socket.resume();
    },
    write(chunk, _encoding, callback) {
      for (let at = 0; at < chunk.length; at += MAX_CHUNK) {
        socket.write(encodeFrame(seal(chunk.subarray(at, at + MAX_CHUNK))));
      }
      if (socket.destroyed) callback(new Error('connection closed'));
      else if (socket.writableNeedDrain) socket.once('drain', () => callback());
      else callback();
    },
    final(callback) {
      socket.end(() => callback());
    },
    destroy(err, callback) {
      socket.destroy();
      callback(err);
    },
  });
}

/**
 * @param {{
 *   socketPath: string;
 *   getClientSecret: (clientId: string) => Buffer | null;
 *   onSession: (session: AgentSession) => void;
 *   fs?: typeof nodeFs;
 *   net?: typeof nodeNet;
 *   handshakeTimeoutMs?: number;
 *   log?: (message: string) => void;
 * }} deps
 *   getClientSecret: the secret of a connected client, or null for an unknown or revoked one.
 */
function createAgentChannel(deps) {
  const fs = deps.fs ?? nodeFs;
  const net = deps.net ?? nodeNet;
  const handshakeTimeoutMs = deps.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS;
  const log = deps.log ?? (() => {});
  /** @type {import('net').Server | null} */
  let server = null;
  /** @type {Set<import('net').Socket>} */
  const sockets = new Set();
  /** @type {Map<import('net').Socket, string>} */
  const clientOf = new Map();

  function handle(socket) {
    if (sockets.size >= MAX_CONNECTIONS) {
      socket.destroy();
      return;
    }
    sockets.add(socket);
    /** @type {'hello' | 'finish' | 'open'} */
    let step = 'hello';
    /** @type {{ clientId: string; keys: ReturnType<typeof deriveSession> } | null} */
    let hello = null;
    /** @type {((frame: Buffer) => Buffer) | null} */
    let open = null;
    /** @type {import('stream').Duplex | null} */
    let stream = null;
    const reader = createFrameReader(() => (step === 'open' ? MAX_FRAME : MAX_HANDSHAKE_FRAME));
    const timer = setTimeout(() => socket.destroy(), handshakeTimeoutMs);

    const onFrame = (frame) => {
      if (step === 'hello') {
        const parsed = parseHello(frame);
        const secret = parsed && deps.getClientSecret(parsed.clientId);
        if (!parsed || !secret) throw new Error('unknown client');
        const nonce = crypto.randomBytes(NONCE_BYTES);
        hello = { clientId: parsed.clientId, keys: deriveSession(secret, parsed.clientId, parsed.nonce, nonce) };
        step = 'finish';
        const answer = {
          v: PROTOCOL_VERSION,
          nonce: nonce.toString('base64'),
          proof: hello.keys.serverProof.toString('base64'),
        };
        socket.write(encodeFrame(Buffer.from(JSON.stringify(answer), 'utf8')));
        return;
      }
      if (step === 'finish') {
        if (!hello || !sameBytes(parseFinish(frame), hello.keys.clientProof)) throw new Error('wrong proof');
        // Revoked between the two messages.
        if (!deps.getClientSecret(hello.clientId)) throw new Error('unknown client');
        clearTimeout(timer);
        step = 'open';
        open = createOpener(hello.keys.toAppKey);
        clientOf.set(socket, hello.clientId);
        stream = createSecureStream(socket, createSealer(hello.keys.toHelperKey));
        stream.on('error', () => {});
        deps.onSession({ clientId: hello.clientId, stream, close: () => socket.destroy() });
        return;
      }
      if (!stream.push(open(frame))) socket.pause();
    };

    socket.on('data', (chunk) => {
      try {
        reader.push(chunk);
        for (let frame = reader.next(); frame; frame = reader.next()) onFrame(frame);
      } catch (err) {
        // The reason stays in the app's own log; the other side only sees the connection close.
        log(`agent connection refused: ${err instanceof Error ? err.message : 'error'}`);
        socket.destroy();
      }
    });
    socket.on('end', () => {
      if (stream) stream.push(null);
      else socket.destroy();
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      clearTimeout(timer);
      sockets.delete(socket);
      clientOf.delete(socket);
      if (stream) stream.destroy();
    });
  }

  /** Only our own leftover socket is removed; any other kind of file at that path stops the start. */
  function clearStaleSocket() {
    let stat;
    try {
      stat = fs.lstatSync(deps.socketPath);
    } catch (err) {
      if (err && err.code === 'ENOENT') return;
      throw err;
    }
    if (!stat.isSocket()) throw new Error('something else is at the socket path');
    fs.unlinkSync(deps.socketPath);
  }

  /** @type {ReturnType<typeof listen> | null} */
  let starting = null;

  /** Two starts at once are one: a second listen would take the first one's socket away. */
  function start() {
    starting ??= listen().finally(() => (starting = null));
    return starting;
  }

  /** @returns {Promise<{ ok: true } | { ok: false; error: 'path-too-long' | 'failed'; detail?: string }>} */
  async function listen() {
    if (server) return { ok: true };
    if (Buffer.byteLength(deps.socketPath, 'utf8') > MAX_SOCKET_PATH_BYTES) return { ok: false, error: 'path-too-long' };
    try {
      const dir = path.dirname(deps.socketPath);
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      // mkdir leaves an existing folder's mode alone.
      fs.chmodSync(dir, 0o700);
      clearStaleSocket();
      const next = net.createServer({ allowHalfOpen: true }, handle);
      await new Promise((resolve, reject) => {
        next.once('error', reject);
        next.listen(deps.socketPath, () => {
          next.removeListener('error', reject);
          resolve(undefined);
        });
      });
      next.on('error', (err) => log(`agent channel error: ${err.message}`));
      fs.chmodSync(deps.socketPath, 0o600);
      server = next;
      return { ok: true };
    } catch (err) {
      return { ok: false, error: 'failed', detail: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Closes the open connections of one client, or of every client. */
  function disconnect(clientId) {
    for (const socket of [...sockets]) {
      if (clientId === undefined || clientOf.get(socket) === clientId) socket.destroy();
    }
  }

  /** Stops listening and drops every connection. Node removes the socket file on close. */
  function stop() {
    const current = server;
    server = null;
    disconnect();
    if (current) current.close();
  }

  return {
    start,
    stop,
    disconnect,
    isListening: () => server !== null,
    connectionCount: () => sockets.size,
    connectedClients: () => [...new Set(clientOf.values())],
  };
}

module.exports = { createAgentChannel, MAX_SOCKET_PATH_BYTES, MAX_CONNECTIONS };
