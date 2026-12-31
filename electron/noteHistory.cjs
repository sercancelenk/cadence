/**
 * Per-note version history sidecar store (Notes only).
 *
 * Lives outside workspace JSON. Files are sealed with the account's data key. Builds from
 * before that cannot read sealed files (they see no history there) and must not be run against
 * a data folder that a newer build has sealed. Verified against the previous release: its
 * attachment cleanup does not know the sealed revisions, so it deletes images only those
 * revisions use, and its next history write replaces a sealed `index.json` with a new plaintext
 * one (the sealed revision files stay on disk but are no longer listed). Notes, tasks and
 * images the notes use are not affected.
 * Full backup / rolling snapshots copy this tree alongside attachments/.
 */

const fs = require('fs');
const { readTextIfPresent } = require('./persistence/readIfPresent.cjs');
const path = require('path');
const crypto = require('crypto');

const { cloneTreeSync } = require('./persistence/sidecarSnapshot.cjs');
const { writeAllSync } = require('./persistence/writeAllSync.cjs');
const { isEncryptedFile, encryptPayload, decryptPayload } = require('./persistence/dataEnvelope.cjs');

const NOTE_HISTORY_DIRNAME = 'note-history';
const INDEX_VERSION = 1;
const REVISION_RETENTION_MAX = 40;
const REVISION_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
const REVISION_MAX_BYTES = 2 * 1024 * 1024;
/** Versions of one note whose text an agent wrote. They are counted by themselves, not among the user's 40. */
const AGENT_TEXT_MAX = 5;
/** A version as old as this is not counted on to stay for as long as an undo does. */
const SAME_VERSION_MS = 30 * 24 * 60 * 60 * 1000;
/** Stored in English and drawn in the interface language, like 'Before AI change' (NotesVersionHistoryPanel.tsx). */
const AGENT_LABEL = 'Before an assistant’s change';

/** @typedef {'autosave' | 'manual' | 'pre-restore' | 'lock' | 'session-end'} NoteRevisionTrigger */

/**
 * @typedef {object} NoteRevisionMeta
 * @property {string} id
 * @property {string} noteId
 * @property {string} createdAt
 * @property {NoteRevisionTrigger} trigger
 * @property {string} title
 * @property {string} summary
 * @property {boolean} locked
 * @property {string} [label]
 * @property {true} [agentText] an agent wrote this text. Older versions keep the mark and do not use it.
 * @property {string} [agentLeft] fingerprint of the text the agent's change left, to know that text again
 */

/**
 * @typedef {NoteRevisionMeta & {
 *   body?: string
 *   bodyFormat?: 'markdown' | 'prosemirror'
 *   bodyPlainText?: string
 *   cipher?: { ivB64: string; cipherB64: string }
 *   attachmentIds?: string[]
 *   plainContentSignature?: string
 * }} NoteRevisionPayload
 */

let resolveUserData = () => {
  throw new Error('noteHistory: initNoteHistory() not called');
};

/** The data key of a signed-in user, or null (plaintext account / not signed in). */
let resolveKey = () => null;
let resolvePreviousKeys = () => [];

function initNoteHistory(getUserDataPathFn, getDataKeyFn, getPreviousKeysFn) {
  resolveUserData = getUserDataPathFn;
  resolveKey = typeof getDataKeyFn === 'function' ? getDataKeyFn : () => null;
  resolvePreviousKeys = typeof getPreviousKeysFn === 'function' ? getPreviousKeysFn : () => [];
}

/** Returned by `readStoredJson` for a file that is there but cannot be read just now, or not opened with the key in hand. */
const UNREADABLE = Symbol('note-history-unreadable');

function sanitizeNoteId(noteId) {
  if (typeof noteId !== 'string') return null;
  const trimmed = noteId.trim();
  if (!/^[\w-]{8,128}$/.test(trimmed)) return null;
  return trimmed;
}

function noteHistoryRootForUser(userId) {
  if (typeof userId !== 'string' || !userId.trim()) return null;
  return path.join(resolveUserData(), NOTE_HISTORY_DIRNAME, userId.trim());
}

function noteHistoryDirForNote(userId, noteId) {
  const safe = sanitizeNoteId(noteId);
  if (!safe) return null;
  const root = noteHistoryRootForUser(userId);
  if (!root) return null;
  return path.join(root, safe);
}

function indexPathForNote(userId, noteId) {
  const dir = noteHistoryDirForNote(userId, noteId);
  return dir ? path.join(dir, 'index.json') : null;
}

function revisionPathForNote(userId, noteId, revisionId) {
  const dir = noteHistoryDirForNote(userId, noteId);
  if (!dir || typeof revisionId !== 'string' || !/^[\w-]{8,128}$/.test(revisionId)) return null;
  return path.join(dir, `${revisionId}.json`);
}

/**
 * Parsed JSON of a history file. Files written by older versions are plaintext
 * and read as before; sealed files need the user's key. `null` means absent or
 * not JSON; `UNREADABLE` means there but not readable or not openable, which callers must treat
 * as "do not overwrite, do not delete", never as empty.
 */
function readStoredJson(userId, filePath) {
  if (!filePath) return null;
  let text;
  try {
    text = readTextIfPresent(filePath);
  } catch {
    return UNREADABLE;
  }
  return text === null ? null : parseStored(userId, text);
}

function parseStored(userId, text) {
  if (isEncryptedFile(text)) {
    const key = resolveKey(userId);
    if (!key) return UNREADABLE;
    let plain = decryptPayload(text, key);
    if (plain == null) {
      // A snapshot made before a password change is sealed under an earlier key.
      for (const earlier of resolvePreviousKeys(userId)) {
        plain = decryptPayload(text, earlier);
        if (plain != null) break;
      }
    }
    if (plain == null) return UNREADABLE;
    try {
      return JSON.parse(plain);
    } catch {
      // It opened but is not JSON: something other than us wrote it. Never read it as "empty".
      return UNREADABLE;
    }
  }
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function writeTextAtomic(filePath, text) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  // Durable write: fsync the data to disk BEFORE the rename, then fsync the
  // directory so the rename itself survives a crash / power loss. Without this,
  // a renamed-but-unflushed file can vanish on an OS crash, silently losing a
  // note revision the user believed was saved.
  const fd = fs.openSync(tmp, 'w');
  try {
    writeAllSync(fs, fd, text);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, filePath);
  try {
    const dirFd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } catch {
    // Windows disallows fsync on directory fds; the rename is still atomic.
  }
}

/** Sealed under the user's key when there is one (title, summary and body included), plaintext otherwise. */
function writeStoredJson(userId, filePath, value) {
  const json = JSON.stringify(value, null, 2);
  const key = resolveKey(userId);
  writeTextAtomic(filePath, key ? encryptPayload(json, key) : json);
}

function emptyIndex(noteId) {
  return { version: INDEX_VERSION, noteId, revisions: [] };
}

function readIndex(userId, noteId) {
  const indexPath = indexPathForNote(userId, noteId);
  if (!indexPath) return null;
  const raw = readStoredJson(userId, indexPath);
  if (raw === UNREADABLE) return { ...emptyIndex(noteId), unreadable: true };
  if (!raw || typeof raw !== 'object') return emptyIndex(noteId);
  const revisions = Array.isArray(raw.revisions) ? raw.revisions : [];
  return {
    version: INDEX_VERSION,
    noteId: sanitizeNoteId(noteId) || String(raw.noteId || noteId),
    revisions: revisions.filter((r) => r && typeof r.id === 'string'),
  };
}

function validateRevisionPayload(payload) {
  if (!payload || typeof payload !== 'object') return { ok: false, error: 'payload required' };
  const noteId = sanitizeNoteId(payload.noteId);
  if (!noteId) return { ok: false, error: 'invalid noteId' };
  if (typeof payload.title !== 'string') return { ok: false, error: 'title required' };
  if (typeof payload.summary !== 'string') return { ok: false, error: 'summary required' };
  const trigger = payload.trigger;
  const allowed = ['autosave', 'manual', 'pre-restore', 'lock', 'session-end'];
  if (!allowed.includes(trigger)) return { ok: false, error: 'invalid trigger' };
  const locked = payload.locked === true;
  if (locked) {
    if (!payload.cipher || typeof payload.cipher !== 'object') {
      return { ok: false, error: 'cipher required for locked revision' };
    }
    if (typeof payload.cipher.ivB64 !== 'string' || typeof payload.cipher.cipherB64 !== 'string') {
      return { ok: false, error: 'invalid cipher' };
    }
  } else if (typeof payload.body !== 'string') {
    return { ok: false, error: 'body required for unlocked revision' };
  }
  try {
    const bytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
    if (bytes > REVISION_MAX_BYTES) {
      return { ok: false, error: 'revision payload exceeds size limit' };
    }
  } catch {
    return { ok: false, error: 'revision payload too large' };
  }
  return { ok: true, noteId, locked };
}

function pruneRevisionList(revisions) {
  const now = Date.now();
  const sorted = [...revisions].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const withinAge = sorted.filter((r) => {
    const t = Date.parse(String(r.createdAt));
    return Number.isFinite(t) && now - t <= REVISION_RETENTION_MS;
  });
  const spare = new Set([
    ...withinAge.filter((r) => r.agentText !== true).slice(REVISION_RETENTION_MAX),
    ...withinAge.filter((r) => r.agentText === true).slice(AGENT_TEXT_MAX),
  ]);
  const kept = withinAge.filter((r) => !spare.has(r));
  return { kept, prunedIds: sorted.filter((r) => !kept.some((k) => k.id === r.id)).map((r) => r.id) };
}

function pruneAgentTexts(revisions) {
  const spare = revisions.filter((r) => r.agentText === true).slice(AGENT_TEXT_MAX);
  return { kept: revisions.filter((r) => !spare.includes(r)), prunedIds: spare.map((r) => r.id) };
}

function collectAttachmentIdsFromDocNode(node, out) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'image' && node.attrs && typeof node.attrs === 'object') {
    const id =
      (typeof node.attrs.attachmentId === 'string' && node.attrs.attachmentId.trim()) || null;
    if (id) out.add(id);
    const src = typeof node.attrs.src === 'string' ? node.attrs.src : '';
    const m = src.match(/^cadence-attachment:\/\/(.+)$/i);
    if (m?.[1]) out.add(m[1].trim());
  }
  if (Array.isArray(node.content)) {
    for (const child of node.content) collectAttachmentIdsFromDocNode(child, out);
  }
}

function collectAttachmentIdsFromBody(body, bodyFormat) {
  const ids = new Set();
  if (!body || typeof body !== 'string' || !body.trim()) return ids;
  if (bodyFormat === 'prosemirror') {
    try {
      collectAttachmentIdsFromDocNode(JSON.parse(body), ids);
      return ids;
    } catch {
      /* malformed prosemirror — fall through to raw URI scan */
    }
  }
  // Markdown / legacy / unknown-format revisions store attachments as raw
  // `cadence-attachment://<id>` URIs the structural scan can't see. Scanning
  // them keeps GC from deleting images a markdown-bodied revision still uses.
  for (const m of body.matchAll(/cadence-attachment:\/\/([a-zA-Z0-9_-]{8,128})/g)) {
    const id = m[1] && m[1].trim();
    if (id) ids.add(id);
  }
  return ids;
}

/**
 * Attachment ids still referenced by saved revisions. `complete` is false when
 * some revision could not be opened: the caller must then not delete anything
 * on the strength of this list. `unknownLocked`: a locked revision does not say which images it uses (older builds
 * wrote no list both for "none" and for "not known").
 */
function collectReferencedAttachmentsFromNoteHistory(userId) {
  const ids = new Set();
  let complete = true;
  let unknownLocked = false;
  const root = noteHistoryRootForUser(userId);
  if (!root || !fs.existsSync(root)) return { ids, complete, unknownLocked };
  let noteDirs;
  try {
    noteDirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return { ids, complete: false };
  }
  for (const noteDir of noteDirs) {
    const dir = path.join(root, noteDir.name);
    let files;
    try {
      files = fs.readdirSync(dir);
    } catch {
      complete = false;
      continue;
    }
    for (const name of files) {
      if (!name.endsWith('.json') || name === 'index.json') continue;
      const payload = readStoredJson(userId, path.join(dir, name));
      if (payload === UNREADABLE) {
        complete = false;
        continue;
      }
      if (!payload) continue;
      if (payload.locked && payload.cipher) {
        if (Array.isArray(payload.attachmentIds)) {
          for (const id of payload.attachmentIds) {
            const safe = typeof id === 'string' ? id.trim() : '';
            if (safe) ids.add(safe);
          }
        } else {
          unknownLocked = true;
        }
        continue;
      }
      for (const id of collectAttachmentIdsFromBody(payload.body, payload.bodyFormat)) ids.add(id);
    }
  }
  return { ids, complete, unknownLocked };
}

function collectReferencedAttachmentIdsFromNoteHistory(userId) {
  return collectReferencedAttachmentsFromNoteHistory(userId).ids;
}

/**
 * @param {{ agent?: { agentText: boolean; agentLeft: string } }} [options] only from the main process, never from a
 *   window: this version is made room for before an agent's change.
 */
function appendNoteRevision(userId, payload, { agent } = {}) {
  const valid = validateRevisionPayload(payload);
  if (!valid.ok) return valid;

  const noteId = valid.noteId;
  const dir = noteHistoryDirForNote(userId, noteId);
  if (!dir) return { ok: false, error: 'invalid note path' };

  // An index we cannot open must not be replaced by a fresh one: that would orphan every saved revision. Read once,
  // so the one that was checked is the one that is written back.
  const index = readIndex(userId, noteId);
  if (index.unreadable) {
    return { ok: false, error: 'note history cannot be read or is sealed under another key, so it cannot be extended' };
  }

  const revisionId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const meta = {
    id: revisionId,
    noteId,
    createdAt,
    trigger: payload.trigger,
    title: payload.title,
    summary: payload.summary,
    locked: valid.locked,
    ...(typeof payload.label === 'string' && payload.label.trim() ? { label: payload.label.trim() } : {}),
    ...(agent?.agentText ? { agentText: true } : {}),
  };

  const revisionFile = {
    ...meta,
    ...(valid.locked
      ? {
          cipher: payload.cipher,
          bodyFormat: payload.bodyFormat === 'markdown' || payload.bodyFormat === 'prosemirror' ? payload.bodyFormat : undefined,
          // An empty list is information ("uses no images"); no list means nobody looked.
          ...(Array.isArray(payload.attachmentIds)
            ? { attachmentIds: payload.attachmentIds.filter((id) => typeof id === 'string' && id.trim()) }
            : {}),
          ...(typeof payload.plainContentSignature === 'string' && payload.plainContentSignature
            ? { plainContentSignature: payload.plainContentSignature }
            : {}),
        }
      : {
          body: payload.body,
          bodyFormat: payload.bodyFormat === 'markdown' || payload.bodyFormat === 'prosemirror' ? payload.bodyFormat : undefined,
          bodyPlainText: typeof payload.bodyPlainText === 'string' ? payload.bodyPlainText : undefined,
        }),
  };

  try {
    fs.mkdirSync(dir, { recursive: true });
    const revPath = path.join(dir, `${revisionId}.json`);
    writeStoredJson(userId, revPath, revisionFile);

    index.revisions.unshift(agent ? { ...meta, agentLeft: agent.agentLeft } : meta);
    // An agent's change makes room among texts agents wrote and nowhere else: a version of the user's goes, by age or
    // number, only when the user's own next version comes.
    const { kept, prunedIds } = agent ? pruneAgentTexts(index.revisions) : pruneRevisionList(index.revisions);
    index.revisions = kept;
    writeStoredJson(userId, path.join(dir, 'index.json'), index);

    for (const oldId of prunedIds) {
      const oldPath = path.join(dir, `${oldId}.json`);
      if (fs.existsSync(oldPath)) {
        try {
          fs.unlinkSync(oldPath);
        } catch {
          /* best effort */
        }
      }
    }

    return { ok: true, revisionId, pruned: prunedIds.length };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

/**
 * What a note says, before an agent changes it. On disk when this says ok, also when the latest version already is that
 * text. `after`: what the change makes of it. A text that an earlier change left, and the user did not touch, is an
 * agent's; the latest version knows it by the fingerprint of that change, however long ago it was.
 * @param {{ noteId: string; title: string; body: string; bodyFormat?: string; bodyPlainText?: string }} note
 * @param {{ title: string; body?: string; bodyFormat?: string }} after
 */
function keepVersionBeforeAgent(userId, note, after) {
  const [latest] = listNoteRevisions(userId, note.noteId).revisions;
  const agentLeft = fingerprint(after);
  if (latest && latest.locked !== true && Date.now() - Date.parse(String(latest.createdAt)) < SAME_VERSION_MS) {
    const saved = readNoteRevision(userId, note.noteId, latest.id);
    const same = saved.ok && saved.revision.title === note.title && saved.revision.body === note.body && (saved.revision.bodyFormat ?? undefined) === (note.bodyFormat ?? undefined);
    if (same) return markAgentLeft(userId, note.noteId, latest.id, agentLeft);
  }
  return appendNoteRevision(userId, { ...note, trigger: 'manual', summary: 'Snapshot saved', locked: false, label: AGENT_LABEL }, {
    agent: { agentText: latest?.agentLeft === fingerprint(note), agentLeft },
  });
}

const fingerprint = ({ title, body = '', bodyFormat = 'markdown' }) =>
  crypto.createHash('sha256').update(JSON.stringify([title, bodyFormat, body])).digest('base64url');

function markAgentLeft(userId, noteId, revisionId, agentLeft) {
  const index = readIndex(userId, noteId);
  if (index.unreadable) return { ok: false, error: 'note history cannot be read or is sealed under another key' };
  try {
    writeStoredJson(userId, indexPathForNote(userId, noteId), {
      ...index,
      revisions: index.revisions.map((r) => (r.id === revisionId ? { ...r, agentLeft } : r)),
    });
    return { ok: true, revisionId, pruned: 0 };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

function listNoteRevisions(userId, noteId) {
  const safe = sanitizeNoteId(noteId);
  if (!safe) return { ok: false, error: 'invalid noteId', revisions: [] };
  const index = readIndex(userId, safe);
  if (index.unreadable) return { ok: false, error: 'note history cannot be read or is sealed under another key', revisions: [] };
  return { ok: true, revisions: index.revisions };
}

/**
 * Lists a version again that is on disk but missing from the list: an older release that cannot open a sealed list
 * starts a new one. Nothing is pruned here; the next saved version does that as always.
 * Does nothing when the list opens under no key we have. Throws when a file cannot be read or written just now.
 */
function relistNoteRevision(userId, noteId, revisionId) {
  const payload = parseStored(userId, fs.readFileSync(revisionPathForNote(userId, noteId, revisionId), 'utf8'));
  if (!payload || payload === UNREADABLE) return;
  // Read once and strictly: a list that could not be read just now must not be taken for an empty one and written back.
  const indexPath = indexPathForNote(userId, noteId);
  let text = null;
  try {
    text = fs.readFileSync(indexPath, 'utf8');
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err;
  }
  const raw = text === null ? null : parseStored(userId, text);
  if (raw === UNREADABLE) return;
  const revisions = Array.isArray(raw?.revisions) ? raw.revisions.filter((r) => r && typeof r.id === 'string') : [];
  if (revisions.some((r) => r.id === revisionId)) return;
  const { createdAt, trigger, title, summary, locked, label, agentText } = payload;
  revisions.push({ id: revisionId, noteId, createdAt, trigger, title, summary, locked: locked === true, ...(label ? { label } : {}), ...(agentText === true ? { agentText } : {}) });
  revisions.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  writeStoredJson(userId, indexPath, { ...emptyIndex(noteId), revisions });
}

function readNoteRevision(userId, noteId, revisionId) {
  const revPath = revisionPathForNote(userId, noteId, revisionId);
  if (!revPath || !fs.existsSync(revPath)) return { ok: false, error: 'revision not found' };
  const payload = readStoredJson(userId, revPath);
  if (!payload || payload === UNREADABLE) return { ok: false, error: 'revision unreadable' };
  return { ok: true, revision: payload };
}

function purgeNoteHistory(userId, noteId) {
  const dir = noteHistoryDirForNote(userId, noteId);
  if (!dir || !fs.existsSync(dir)) return { ok: true, purged: false };
  try {
    fs.rmSync(dir, { recursive: true, force: true });
    return { ok: true, purged: true };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

function snapshotNoteHistoryForUser(userId, label, ts) {
  try {
    const srcDir = noteHistoryRootForUser(userId);
    if (!srcDir || !fs.existsSync(srcDir)) return null;
    const entries = fs.readdirSync(srcDir);
    if (!entries.length) return null;
    const backupsRoot = path.join(resolveUserData(), 'backups', userId);
    fs.mkdirSync(backupsRoot, { recursive: true });
    const targetDir = path.join(backupsRoot, `note-history-${label}-${ts}`);
    // Hardlinked, not copied: revisions are only ever written via
    // `writeTextAtomic` (tmp + rename), so links never see later edits.
    // A staged copy (`.rekey`) or a half-written temp file is not history; it must not outlive its operation inside a snapshot.
    cloneTreeSync(fs, path, srcDir, targetDir, isHistoryLeftover);
    return targetDir;
  } catch (err) {
    console.warn('[cadence] note-history snapshot failed (continuing)', err);
    return null;
  }
}

function pairedNoteHistoryBackupDir(dataBackupPath) {
  const base = path.basename(dataBackupPath, '.json');
  if (!base.startsWith('data-')) return null;
  const dir = path.join(path.dirname(dataBackupPath), base.replace(/^data-/, 'note-history-'));
  return fs.existsSync(dir) ? dir : null;
}

const REVISION_ID_RE = /^[\w-]{1,128}$/;

/** A revision id is a file name: letters, digits, `_` and `-` only. */
function isSafeRevisionId(id) {
  return typeof id === 'string' && REVISION_ID_RE.test(id);
}

function mergeNoteHistoryNoteDir(userId, destNoteDir, srcNoteDir) {
  fs.mkdirSync(destNoteDir, { recursive: true });
  const destIndexRaw = readStoredJson(userId, path.join(destNoteDir, 'index.json'));
  // Cannot read what is already here: adding to it could replace it. Leave both sides alone.
  if (destIndexRaw === UNREADABLE) return false;
  const destIndex = destIndexRaw || {
    version: INDEX_VERSION,
    noteId: path.basename(destNoteDir),
    revisions: [],
  };
  const srcIndex = readStoredJson(userId, path.join(srcNoteDir, 'index.json'));
  if (!srcIndex || srcIndex === UNREADABLE || !Array.isArray(srcIndex.revisions)) {
    return false;
  }
  const known = new Set(
    (Array.isArray(destIndex.revisions) ? destIndex.revisions : []).map((r) => r.id),
  );
  for (const meta of srcIndex.revisions) {
    // The id becomes a file name on both sides. A backup is untrusted: an id that is not a plain name
    // (`../other-note/rev`) must never reach another note's folder.
    if (!isSafeRevisionId(meta?.id) || known.has(meta.id)) continue;
    const payload = readStoredJson(userId, path.join(srcNoteDir, `${meta.id}.json`));
    if (!payload || payload === UNREADABLE) continue;
    const destRev = path.join(destNoteDir, `${meta.id}.json`);
    // Written via tmp + rename: a revision file can already exist here without
    // being in the index (a prune whose unlink failed), and it is hardlinked
    // into every note-history snapshot. A rename only moves the directory entry.
    writeStoredJson(userId, destRev, payload);
    destIndex.revisions.push(meta);
    known.add(meta.id);
  }
  destIndex.revisions.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const { kept, prunedIds } = pruneRevisionList(destIndex.revisions);
  destIndex.revisions = kept;
  writeStoredJson(userId, path.join(destNoteDir, 'index.json'), destIndex);
  for (const oldId of prunedIds) {
    if (!isSafeRevisionId(oldId)) continue;
    const p = path.join(destNoteDir, `${oldId}.json`);
    if (fs.existsSync(p)) {
      try {
        fs.unlinkSync(p);
      } catch {
        /* ignore */
      }
    }
  }
  return true;
}

function importNoteHistoryFromDir(userId, srcRoot) {
  if (!srcRoot || !fs.existsSync(srcRoot)) return { ok: true, merged: 0 };
  const destRoot = noteHistoryRootForUser(userId);
  if (!destRoot) return { ok: false, error: 'invalid user' };
  fs.mkdirSync(destRoot, { recursive: true });
  let merged = 0;
  let skipped = 0;
  for (const name of fs.readdirSync(srcRoot)) {
    const srcNoteDir = path.join(srcRoot, name);
    try {
      if (!fs.statSync(srcNoteDir).isDirectory()) continue;
    } catch {
      continue;
    }
    if (!sanitizeNoteId(name)) continue;
    if (mergeNoteHistoryNoteDir(userId, path.join(destRoot, name), srcNoteDir)) merged += 1;
    // A note whose history was there but could not be opened is a gap the caller must be able to report.
    else if (fs.existsSync(path.join(srcNoteDir, 'index.json'))) skipped += 1;
  }
  return { ok: true, merged, skipped };
}

/**
 * Copy the tree, writing each history file as plain JSON like the rest of a full
 * backup. A file that cannot be opened is copied as it is, never dropped.
 */
function copyHistoryTreeReadable(userId, srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const from = path.join(srcDir, entry.name);
    const to = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyHistoryTreeReadable(userId, from, to);
      continue;
    }
    if (isHistoryLeftover(entry.name)) continue;
    copyHistoryFileReadable(userId, from, to);
  }
}

/** Staged copies and half-written temp files are not history; they must not travel into a backup. */
function isHistoryLeftover(name) {
  return name.endsWith('.rekey') || name.endsWith('.tmp');
}

/** One history file as plain JSON; a file that cannot be opened is copied as it is, never dropped. */
function copyHistoryFileReadable(userId, from, to) {
  if (from.endsWith('.json')) {
    const value = readStoredJson(userId, from);
    if (value && value !== UNREADABLE) {
      fs.writeFileSync(to, JSON.stringify(value, null, 2));
      return;
    }
  }
  fs.copyFileSync(from, to);
}

/**
 * Same result as `exportNoteHistoryToDir`, but hands the event loop back every few files so a large
 * history does not freeze the app (used by the background daily backup).
 */
async function exportNoteHistoryToDirAsync(userId, destFolder) {
  const srcDir = noteHistoryRootForUser(userId);
  const target = path.join(destFolder, NOTE_HISTORY_DIRNAME);
  if (!srcDir || !fs.existsSync(srcDir)) {
    fs.mkdirSync(target, { recursive: true });
    return { ok: true, copied: false };
  }
  let sinceYield = 0;
  const walk = async (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const src = path.join(from, entry.name);
      const dest = path.join(to, entry.name);
      if (entry.isDirectory()) {
        await walk(src, dest);
        continue;
      }
      if (isHistoryLeftover(entry.name)) continue;
      copyHistoryFileReadable(userId, src, dest);
      sinceYield += 1;
      if (sinceYield >= 20) {
        sinceYield = 0;
        await new Promise((resolve) => setImmediate(resolve));
      }
    }
  };
  await walk(srcDir, target);
  return { ok: true, copied: true };
}

function exportNoteHistoryToDir(userId, destFolder) {
  const srcDir = noteHistoryRootForUser(userId);
  const target = path.join(destFolder, NOTE_HISTORY_DIRNAME);
  if (!srcDir || !fs.existsSync(srcDir)) {
    fs.mkdirSync(target, { recursive: true });
    return { ok: true, copied: false };
  }
  copyHistoryTreeReadable(userId, srcDir, target);
  return { ok: true, copied: true };
}

function countNoteHistoryRevisions(userId) {
  const root = noteHistoryRootForUser(userId);
  if (!root || !fs.existsSync(root)) return 0;
  let count = 0;
  for (const name of fs.readdirSync(root)) {
    const index = readStoredJson(userId, path.join(root, name, 'index.json'));
    if (index && index !== UNREADABLE && Array.isArray(index.revisions)) count += index.revisions.length;
  }
  return count;
}

function historyJsonFiles(root) {
  const out = [];
  if (!root || !fs.existsSync(root)) return out;
  for (const noteDir of fs.readdirSync(root, { withFileTypes: true })) {
    if (!noteDir.isDirectory()) continue;
    const dir = path.join(root, noteDir.name);
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.json')) out.push(path.join(dir, name));
    }
  }
  return out;
}

/**
 * Seal history files that an older version left as plaintext, in place. Each
 * file is read back and compared before the swap, one that is not valid JSON is
 * left alone, and running it again does nothing.
 */
function upgradeNoteHistoryToEncrypted(userId) {
  const result = { ok: true, upgraded: 0, skipped: 0, failed: [] };
  const key = resolveKey(userId);
  const root = noteHistoryRootForUser(userId);
  if (!key || !root) return result;
  for (const file of historyJsonFiles(root)) sealOneHistoryFile(file, key, result);
  return result;
}

/** One file, start to finish in one go (no await inside), so nothing can write it in between. */
function sealOneHistoryFile(file, key, result) {
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (isEncryptedFile(text)) return;
    JSON.parse(text);
    const sealed = encryptPayload(text, key);
    if (decryptPayload(sealed, key) !== text) {
      result.skipped += 1;
      return;
    }
    writeTextAtomic(file, sealed);
    result.upgraded += 1;
  } catch {
    result.skipped += 1;
  }
}

const upgradesInFlight = new Set();

/**
 * The same upgrade, for the moments after signing in: a large history is thousands of small files, each written
 * and flushed to disk (about 12 ms apiece, measured), so doing it in one go froze the app for minutes.
 * Here each file is still sealed in one uninterrupted step, but the event loop gets a turn between files, so the
 * app stays usable and a revision written meanwhile is neither lost nor sealed twice. Only one run per account.
 * It stops (leaving the rest as it was) if the key goes away, for example on sign-out.
 */
async function upgradeNoteHistoryToEncryptedAsync(userId) {
  const result = { ok: true, upgraded: 0, skipped: 0, failed: [] };
  if (upgradesInFlight.has(userId)) return { ...result, alreadyRunning: true };
  const root = noteHistoryRootForUser(userId);
  if (!resolveKey(userId) || !root) return result;
  upgradesInFlight.add(userId);
  try {
    for (const file of historyJsonFiles(root)) {
      const key = resolveKey(userId);
      if (!key) return { ...result, stoppedEarly: true };
      sealOneHistoryFile(file, key, result);
      await new Promise((resolve) => setImmediate(resolve));
    }
    return result;
  } finally {
    upgradesInFlight.delete(userId);
  }
}

/** Every history json file (index and revisions) for the user. */
function listNoteHistoryFiles(userId) {
  return historyJsonFiles(noteHistoryRootForUser(userId));
}

module.exports = {
  NOTE_HISTORY_DIRNAME,
  noteHistoryRootForUser,
  isHistoryLeftover,
  REVISION_RETENTION_MAX,
  initNoteHistory,
  sanitizeNoteId,
  appendNoteRevision,
  keepVersionBeforeAgent,
  listNoteRevisions,
  readNoteRevision,
  relistNoteRevision,
  purgeNoteHistory,
  snapshotNoteHistoryForUser,
  pairedNoteHistoryBackupDir,
  importNoteHistoryFromDir,
  exportNoteHistoryToDir,
  exportNoteHistoryToDirAsync,
  collectReferencedAttachmentIdsFromNoteHistory,
  collectReferencedAttachmentsFromNoteHistory,
  countNoteHistoryRevisions,
  upgradeNoteHistoryToEncrypted,
  upgradeNoteHistoryToEncryptedAsync,
  listNoteHistoryFiles,
};
