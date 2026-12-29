'use strict';

/**
 * Recovery codes the user chose to keep on this Mac.
 *
 * The codes are encrypted to a key inside this Mac's Secure Enclave that works only after macOS has confirmed the
 * person with Touch ID or the Mac password (electron/codeSafe/native/main.swift). `safeStorage` is not used: it
 * opens for the app without asking anyone, which would make the codes a way around the PIN lock.
 *
 * One file per account, `cadence-codesafe-<uid>.json`, tied to one recovery envelope. New codes, a password change
 * or a reset replace the envelope, so an old file can never look current. Older builds ignore the file.
 *
 * What it never does: read or write notes, tasks, backups or the account record, or show the codes to the renderer.
 *
 * Limits: whoever can confirm on this Mac (a finger enrolled in Touch ID, or the Mac password) can use the codes;
 * the screen says so before anything is kept. A program running as the same user can bring up the same question with
 * its own wording, as it could for anything else. The file is useless on any other Mac.
 */

const crypto = require('crypto');
const { spawn } = require('child_process');
const { t } = require('../i18n/index.cjs');

const SAFE_VERSION = 1;
const QUICK_MS = 15_000;
/** Long enough to find the password; the prompt goes away with the helper. */
const ASK_MS = 120_000;
const MAX_OUTPUT = 64 * 1024;

/** Names one set of codes: any new envelope has another id. */
function envelopeId(envelope) {
  const { kdfSaltB64, ivB64, tagB64, ctB64 } = envelope;
  return crypto.createHash('sha256').update([kdfSaltB64, ivB64, tagB64, ctB64].join('|')).digest('hex');
}

function contextFor(uid, id) {
  return `cadence-recovery-codes/1:${uid}:${id}`;
}

/**
 * Runs the helper once. The request goes over stdin so a secret never shows up in the process list.
 * @returns {Promise<Record<string, unknown>>} always resolves; `{ ok: false, reason }` when anything went wrong
 */
function runHelper(file, command, request, timeoutMs) {
  return new Promise((resolve) => {
    let out = '';
    let settled = false;
    const finish = (reply) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(reply);
    };
    let child;
    const timer = setTimeout(() => {
      child?.kill('SIGKILL');
      finish({ ok: false, reason: 'timeout' });
    }, timeoutMs);
    try {
      child = spawn(file, [command], { stdio: ['pipe', 'pipe', 'ignore'], env: {} });
    } catch {
      finish({ ok: false, reason: 'failed' });
      return;
    }
    child.on('error', () => finish({ ok: false, reason: 'failed' }));
    child.stdin.on('error', () => undefined);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.length > MAX_OUTPUT) {
        child.kill('SIGKILL');
        finish({ ok: false, reason: 'failed' });
      }
    });
    child.on('close', () => {
      try {
        const reply = JSON.parse(out);
        finish(reply && typeof reply === 'object' ? reply : { ok: false, reason: 'failed' });
      } catch {
        finish({ ok: false, reason: 'failed' });
      }
    });
    child.stdin.end(request ? JSON.stringify(request) : '');
  });
}

/**
 * @typedef {{ v: number; envelopeId: string; key: string; epk: string; box: string; keptAt: string }} SafeRecord
 *
 * @param {{
 *   fs: typeof import('fs');
 *   platform: string;
 *   helperPath: () => string;
 *   fileFor: (uid: string) => string;
 *   writeFile: (file: string, text: string) => { ok: boolean };
 *   run?: typeof runHelper;
 * }} deps
 */
function createCodeSafe(deps) {
  const { fs } = deps;
  const run = deps.run ?? runHelper;
  /** @type {Promise<boolean> | null} */
  let availability = null;
  let asking = false;

  /** Whether this Mac can keep codes at all: macOS, our helper, and a Secure Enclave. */
  function available() {
    if (deps.platform !== 'darwin' || !fs.existsSync(deps.helperPath())) return Promise.resolve(false);
    availability ??= run(deps.helperPath(), 'status', null, QUICK_MS).then((r) => {
      // A helper that did not answer is asked again next time; "no Secure Enclave" does not change.
      if (r.ok !== true) availability = null;
      return r.ok === true && r.available === true;
    });
    return availability;
  }

  /** @returns {SafeRecord | null} */
  function read(uid) {
    try {
      const o = JSON.parse(fs.readFileSync(deps.fileFor(uid), 'utf8'));
      const texts = [o?.envelopeId, o?.key, o?.epk, o?.box];
      return o?.v === SAFE_VERSION && texts.every((t) => typeof t === 'string' && t) ? o : null;
    } catch {
      return null;
    }
  }

  /** The record for this envelope, or null when there is none (or it belongs to codes that no longer work). */
  function recordFor(uid, envelope) {
    const record = read(uid);
    return record && record.envelopeId === envelopeId(envelope) ? record : null;
  }

  /** @returns {Promise<{ ok: true; codes: string[] } | { ok: false; reason: string }>} macOS asks the person. */
  async function unseal(uid, record, reason) {
    if (asking) return { ok: false, reason: 'busy' };
    asking = true;
    try {
      const { key, epk, box } = record;
      const context = contextFor(uid, record.envelopeId);
      const r = await run(deps.helperPath(), 'open', { key, epk, box, context, reason }, ASK_MS);
      if (r.ok !== true || typeof r.secret !== 'string') return { ok: false, reason: String(r.reason || 'failed') };
      const codes = Buffer.from(r.secret, 'base64').toString('utf8').split('\n').filter(Boolean);
      return { ok: true, codes };
    } finally {
      asking = false;
    }
  }

  /**
   * Seals the codes and opens them once, so nobody is told their codes are kept when this Mac cannot give them back.
   * Nothing is on disk until `store`.
   * @returns {Promise<{ ok: true; record: SafeRecord } | { ok: false; reason: string }>}
   */
  async function prepare(uid, codes, envelope) {
    if (!(await available())) return { ok: false, reason: 'unavailable' };
    const id = envelopeId(envelope);
    const text = codes.join('\n');
    const secret = Buffer.from(text, 'utf8').toString('base64');
    const r = await run(deps.helperPath(), 'seal', { secret, context: contextFor(uid, id) }, QUICK_MS);
    if (r.ok !== true) return { ok: false, reason: String(r.reason || 'failed') };
    const record = { v: SAFE_VERSION, envelopeId: id, key: r.key, epk: r.epk, box: r.box, keptAt: new Date().toISOString() };
    const back = await unseal(uid, record, t('keep your Cadence recovery codes on this Mac'));
    if (!back.ok) return back;
    return back.codes.join('\n') === text ? { ok: true, record } : { ok: false, reason: 'failed' };
  }

  function store(uid, record) {
    return deps.writeFile(deps.fileFor(uid), JSON.stringify(record)).ok === true;
  }

  /** @returns {Promise<{ ok: true; codes: string[] } | { ok: false; reason: string }>} */
  async function open(uid, envelope, reason) {
    const record = recordFor(uid, envelope);
    if (!record) return { ok: false, reason: 'missing' };
    if (!(await available())) return { ok: false, reason: 'unavailable' };
    return unseal(uid, record, reason);
  }

  /** @returns {boolean} true when no kept codes are left on disk for this account */
  function remove(uid) {
    try {
      fs.rmSync(deps.fileFor(uid), { force: true });
      return true;
    } catch (err) {
      console.warn('[cadence] could not remove the recovery codes kept on this Mac', err);
      return false;
    }
  }

  return { available, has: (uid, envelope) => recordFor(uid, envelope) !== null, prepare, store, open, remove };
}

module.exports = { createCodeSafe, envelopeId, runHelper };
