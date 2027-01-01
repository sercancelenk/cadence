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
/**
 * How many connections there may be is not limited in a way an agent at work could notice. Agent apps start a helper for every chat
 * and sub-agent and keep them for days; what they cost here follows how many are at work. Unused ones are kept only as
 * long as there are few (`MAX_UNUSED`) and not for long (`IDLE_MS`): the one that was quiet longest goes first, and its
 * helper connects again with its agent's next question. One with a request under way always stays; how many of those there
 * can be is settled per request (`turnFor` in controller.cjs), which waits its turn or hears why not.
 */
const MAX_UNUSED = 100;
/**
 * Of one client, at work or with an older helper. Those from before `lazy` come back a second after they were cut off, so
 * letting them go would only start an endless round in which their agents hear that Cadence is closed: they stay, and end
 * with the chats that were open during the update. Beyond this the helper hears that Cadence is busy, and says so.
 */
const MAX_PER_CLIENT = 1_000;
/** Connections that have not proved themselves yet. One more ends the one that takes longest: a real helper is done in no time. */
const MAX_HANDSHAKES = 256;
/** Keeps files free for the app itself: Chromium allows the process 8,192. Reached only by thousands that all ask at one moment. */
const MAX_SOCKETS = 3_000;
/** A connection whose agent asked nothing for this long is let go; its helper connects again with the next question. */
const IDLE_MS = 15 * 60_000;
const SWEEP_MS = 60_000;
/** A helper that was asked to let go has this long to do so. */
const LEAVE_MS = 5_000;
/** `sockaddr_un.sun_path` on macOS holds 104 bytes, the closing NUL included. */
const MAX_SOCKET_PATH_BYTES = 103;

/**
 * @typedef {{ clientId: string; stream: import('stream').Duplex; close: () => void; isBusy?: () => boolean; letGo?: () => void }} AgentSession
 *   Set by the receiver: isBusy is true while something this connection asked waits or has no answer yet; letGo asks the helper to
 *   close it.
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
 *   maxUnused?: number;
 *   maxPerClient?: number;
 *   idleMs?: number;
 *   sweepMs?: number;
 *   leaveMs?: number;
 *   now?: () => number;
 *   log?: (message: string) => void;
 * }} deps
 *   getClientSecret: the secret of a connected client, or null for an unknown or revoked one.
 */
function createAgentChannel(deps) {
  const fs = deps.fs ?? nodeFs;
  const net = deps.net ?? nodeNet;
  const handshakeTimeoutMs = deps.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS;
  const maxUnused = deps.maxUnused ?? MAX_UNUSED;
  const maxPerClient = deps.maxPerClient ?? MAX_PER_CLIENT;
  const idleMs = deps.idleMs ?? IDLE_MS;
  const leaveMs = deps.leaveMs ?? LEAVE_MS;
  // Not the time of day: the user may set the clock.
  const now = deps.now ?? (() => performance.now());
  const log = deps.log ?? (() => {});
  /** @type {import('net').Server | null} */
  let server = null;
  /** @type {Set<import('net').Socket>} */
  const sockets = new Set();
  /**
   * The proven ones, quiet longest first.
   * @type {Map<import('net').Socket, { session: AgentSession; heardAt: number; lazy: boolean }>}
   */
  const proven = new Map();
  /** Asked to let go: no longer counted, and closed when the time is up. @type {Map<import('net').Socket, ReturnType<typeof setTimeout>>} */
  const leaving = new Map();
  /** The rest of `sockets`, the oldest first. @type {Set<import('net').Socket>} */
  const unproven = new Set();
  let sweeper = null;

  /** Moves a connection to the end: the first one is always the one that was quiet longest. */
  function heard(socket) {
    const entry = proven.get(socket);
    if (!entry) return;
    // It asked something while it was told to go: it stays.
    clearTimeout(leaving.get(socket));
    leaving.delete(socket);
    entry.heardAt = now();
    proven.delete(socket);
    proven.set(socket, entry);
  }

  /** Lets an unused connection go. Its helper is asked, so that a question on its way at this moment is not lost. */
  function release(socket, { session }) {
    const timer = setTimeout(() => socket.destroy(), leaveMs);
    timer.unref?.();
    leaving.set(socket, timer);
    session.letGo();
  }

  const unused = () => [...proven].filter(([socket, { session, lazy }]) => lazy && session.letGo && !leaving.has(socket) && !session.isBusy?.());

  /** After one more came: the least used ones go, of the client that has the most, so nobody pays for another's many. */
  function trim() {
    const all = unused();
    /** @type {Map<string, number>} */
    const counts = new Map();
    for (const [, { session }] of all) counts.set(session.clientId, (counts.get(session.clientId) ?? 0) + 1);
    for (let over = all.length - maxUnused; over > 0; over -= 1) {
      const [most] = [...counts].reduce((a, b) => (b[1] > a[1] ? b : a));
      counts.set(most, counts.get(most) - 1);
      const [found] = all.splice(all.findIndex(([, { session }]) => session.clientId === most), 1);
      release(...found);
    }
  }

  /**
   * Lets go of every connection nobody uses right now, whatever its age (Settings, "Refresh connection"). Their helpers
   * connect again with their agent's next question; one with a question under way, and one of an older helper that does
   * not connect again by itself, stays.
   * @returns {number} how many were let go
   */
  function releaseUnused() {
    const all = unused();
    for (const found of all) release(...found);
    return all.length;
  }

  /** Lets go what nobody uses, also while there is room. */
  function sweep() {
    for (const [socket, entry] of unused()) {
      if (now() - entry.heardAt >= idleMs) release(socket, entry);
    }
  }

  function handle(socket) {
    if (sockets.size >= MAX_SOCKETS) {
      socket.destroy();
      return;
    }
    if (unproven.size >= MAX_HANDSHAKES) {
      const slowest = unproven.values().next().value;
      unproven.delete(slowest);
      slowest.destroy();
    }
    sockets.add(socket);
    unproven.add(socket);
    socket.once('close', () => unproven.delete(socket));
    /** @type {'hello' | 'finish' | 'open'} */
    let step = 'hello';
    /** @type {{ clientId: string; lazy: boolean; keys: ReturnType<typeof deriveSession> } | null} */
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
        hello = { clientId: parsed.clientId, lazy: parsed.lazy, keys: deriveSession(secret, parsed.clientId, parsed.nonce, nonce) };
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
        if ([...proven.values()].filter((p) => p.session.clientId === hello.clientId).length >= maxPerClient) throw new Error('too many connections');
        clearTimeout(timer);
        step = 'open';
        open = createOpener(hello.keys.toAppKey);
        stream = createSecureStream(socket, createSealer(hello.keys.toHelperKey));
        stream.on('error', () => {});
        /** @type {AgentSession} */
        const session = { clientId: hello.clientId, stream, close: () => socket.destroy() };
        unproven.delete(socket);
        proven.set(socket, { session, heardAt: now(), lazy: hello.lazy });
        deps.onSession(session);
        trim();
        return;
      }
      heard(socket);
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
      if (!stream) {
        socket.destroy();
        return;
      }
      stream.push(null);
      // At once, not when everything before it was read: that may have to wait its turn.
      stream.end();
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      clearTimeout(timer);
      sockets.delete(socket);
      proven.delete(socket);
      clearTimeout(leaving.get(socket));
      leaving.delete(socket);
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

  /** For a start that does not listen yet: the caller knows that no other Cadence runs. */
  function clearLeftover() {
    if (!server && !starting) clearStaleSocket();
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
      sweeper = setInterval(sweep, deps.sweepMs ?? SWEEP_MS);
      sweeper.unref?.();
      return { ok: true };
    } catch (err) {
      return { ok: false, error: 'failed', detail: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Closes the open connections of one client, or of every client. */
  function disconnect(clientId) {
    for (const socket of [...sockets]) {
      if (clientId === undefined || proven.get(socket)?.session.clientId === clientId) socket.destroy();
    }
  }

  /** Stops listening and drops every connection. Node removes the socket file on close. */
  function stop() {
    const current = server;
    server = null;
    clearInterval(sweeper);
    disconnect();
    if (current) current.close();
  }

  return {
    start,
    stop,
    disconnect,
    releaseUnused,
    clearLeftover,
    isListening: () => server !== null,
    connectionCount: () => sockets.size,
    connectedClients: () => [...new Set([...proven.values()].map((p) => p.session.clientId))],
  };
}

module.exports = { createAgentChannel, MAX_SOCKET_PATH_BYTES, MAX_HANDSHAKES, MAX_UNUSED };
