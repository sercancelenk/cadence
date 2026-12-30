'use strict';

/**
 * The native helper's half of the protocol in JavaScript, for tests. Run as a program it stands in for the
 * helper: `node referenceHelper.cjs mcp <client file>`, or `cli <client file> <words>`.
 */

const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const {
  PROTOCOL_VERSION,
  MAX_FRAME,
  MAX_CHUNK,
  deriveSession,
  sameBytes,
  decodeBytes,
  createSealer,
  createOpener,
  encodeFrame,
  createFrameReader,
  parseObject,
} = require('../protocol.cjs');

const json = (value) => encodeFrame(Buffer.from(JSON.stringify(value), 'utf8'));

/**
 * @param {{ clientId: string; secret: Buffer; socketPath: string }} client
 * @param {(plain: Buffer) => void} onPlain
 * @param {{ lazy?: boolean }} [options] lazy: as helpers since 2026.12 say; without it, as the ones before
 */
function connectHelper(client, onPlain = () => {}, { lazy = false } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(client.socketPath);
    const nonce = crypto.randomBytes(32);
    const reader = createFrameReader(() => MAX_FRAME);
    let open = null;
    let settled = false;
    const fail = (err) => {
      socket.destroy();
      if (!settled) reject(err);
      settled = true;
    };
    socket.on('error', fail);
    socket.on('close', () => fail(new Error('closed')));
    socket.on('connect', () => {
      socket.write(json({ v: PROTOCOL_VERSION, client: client.clientId, nonce: nonce.toString('base64'), ...(lazy ? { lazy } : {}) }));
    });
    socket.on('data', (chunk) => {
      reader.push(chunk);
      for (let frame = reader.next(); frame; frame = reader.next()) {
        if (open) {
          onPlain(open(frame));
          continue;
        }
        const answer = parseObject(frame);
        const appNonce = decodeBytes(answer?.nonce, 32);
        const proof = decodeBytes(answer?.proof, 32);
        const keys = appNonce && deriveSession(client.secret, client.clientId, nonce, appNonce);
        if (!keys || !sameBytes(proof, keys.serverProof)) return fail(new Error('not Cadence'));
        socket.write(json({ proof: keys.clientProof.toString('base64') }));
        open = createOpener(keys.toHelperKey);
        const seal = createSealer(keys.toAppKey);
        settled = true;
        resolve({
          socket,
          send: (plain) => {
            const bytes = Buffer.from(plain);
            for (let at = 0; at < bytes.length; at += MAX_CHUNK) {
              socket.write(encodeFrame(seal(bytes.subarray(at, at + MAX_CHUNK))));
            }
          },
        });
      }
    });
  });
}

module.exports = { connectHelper };

if (require.main === module) {
  const [mode, clientFile, ...words] = process.argv.slice(2);
  const file = JSON.parse(fs.readFileSync(clientFile, 'utf8'));
  const client = { clientId: file.client, secret: Buffer.from(file.secret, 'base64'), socketPath: file.socket };
  let answer = '';
  const onPlain = (plain) => {
    if (mode === 'mcp') {
      process.stdout.write(plain);
      return;
    }
    answer += plain;
    if (!answer.endsWith('\n')) return;
    const result = JSON.parse(answer);
    process.stderr.write(result.err);
    process.stdout.write(result.out);
    process.exitCode = result.exit;
  };
  connectHelper(client, onPlain).then(
    (link) => {
      if (mode === 'cli') {
        const session = process.env.CADENCE_SESSION;
        link.send(`${JSON.stringify({ v: 1, args: words, session, terminal: process.env.TEST_TERMINAL === '1' })}\n`);
        return;
      }
      process.stdin.on('data', (chunk) => link.send(chunk));
      process.stdin.on('end', () => link.socket.end());
      link.socket.on('close', () => process.exit(0));
    },
    (err) => {
      process.stderr.write(`${err.message}\n`);
      process.exit(1);
    },
  );
}
