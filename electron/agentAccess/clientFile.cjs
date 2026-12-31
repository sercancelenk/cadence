'use strict';

/**
 * The file `cadence-agent` reads to reach the app: the client's id, its secret and the socket path. It lies in a
 * folder only this user can enter; an AI client's own configuration holds this file's path, never the secret.
 *
 * Writing one does not connect a client: the app accepts only the clients it keeps itself.
 */

const nodeFs = require('fs');
const path = require('path');
const { CLIENT_ID_RE, SECRET_BYTES } = require('./protocol.cjs');

const CLIENTS_DIRNAME = 'clients';
const TOOLS_FILENAME = 'tools.json';

function clientFilePath(rootDir, clientId) {
  if (!CLIENT_ID_RE.test(clientId)) throw new Error('invalid client id');
  return path.join(rootDir, CLIENTS_DIRNAME, `${clientId}.json`);
}

/**
 * @param {string} rootDir `userData/agent-access`
 * @param {{ clientId: string; secret: Buffer; socketPath: string }} client
 * @param {typeof nodeFs} [fs]
 * @returns {string} the file's path
 */
function writeClientFile(rootDir, client, fs = nodeFs) {
  if (!Buffer.isBuffer(client.secret) || client.secret.length !== SECRET_BYTES) throw new Error('invalid secret');
  const file = clientFilePath(rootDir, client.clientId);
  const dir = path.dirname(file);
  for (const d of [rootDir, dir]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
    fs.chmodSync(d, 0o700);
  }
  const tmp = `${file}.tmp`;
  fs.rmSync(tmp, { force: true });
  const body = { v: 1, client: client.clientId, secret: client.secret.toString('base64'), socket: client.socketPath };
  // `wx`: a new file, so the mode applies and a planted link is not followed.
  fs.writeFileSync(tmp, `${JSON.stringify(body)}\n`, { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, file);
  return file;
}

/**
 * The tools' names and descriptions, for the helper to name while Cadence is closed: some agent apps ask once, when a
 * chat starts, and take an empty answer for good. Nothing in it is the user's.
 */
function writeToolList(rootDir, tools, fs = nodeFs) {
  const file = path.join(rootDir, TOOLS_FILENAME);
  const text = `${JSON.stringify({ v: 1, tools })}\n`;
  try {
    if (fs.readFileSync(file, 'utf8') === text) return;
  } catch {
    /* not there yet, or not readable: written below */
  }
  const tmp = `${file}.tmp`;
  fs.rmSync(tmp, { force: true });
  fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, file);
}

function removeClientFile(rootDir, clientId, fs = nodeFs) {
  fs.rmSync(clientFilePath(rootDir, clientId), { force: true });
}

module.exports = { clientFilePath, writeClientFile, writeToolList, removeClientFile };
