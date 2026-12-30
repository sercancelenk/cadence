import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const {
  initNoteHistory,
  appendNoteRevision,
  keepVersionBeforeAgent,
  listNoteRevisions,
  readNoteRevision,
  purgeNoteHistory,
  importNoteHistoryFromDir,
  collectReferencedAttachmentIdsFromNoteHistory,
} = require('./noteHistory.cjs');

describe('noteHistory', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-note-history-'));
    initNoteHistory(() => tmpRoot);
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const userId = 'user-test';
  const noteId = 'note-abc123456789';

  it('appends, lists, reads, and purges revisions', () => {
    const append = appendNoteRevision(userId, {
      noteId,
      trigger: 'manual',
      title: 'Hello',
      summary: 'Snapshot saved',
      locked: false,
      body: '{"type":"doc","content":[]}',
      bodyFormat: 'prosemirror',
    });
    expect(append.ok).toBe(true);

    const list = listNoteRevisions(userId, noteId);
    expect(list.ok).toBe(true);
    expect(list.revisions).toHaveLength(1);

    const read = readNoteRevision(userId, noteId, list.revisions[0].id);
    expect(read.ok).toBe(true);
    expect(read.revision.title).toBe('Hello');

    const purge = purgeNoteHistory(userId, noteId);
    expect(purge.ok).toBe(true);
    expect(listNoteRevisions(userId, noteId).revisions).toHaveLength(0);
  });

  describe('before an agent changes a note', () => {
    type Says = { noteId: string; title: string; body: string; bodyFormat: string; bodyPlainText: string };
    const says = (body: string, title = 'T'): Says => ({ noteId, title, body, bodyFormat: 'markdown', bodyPlainText: body });
    const list = () => listNoteRevisions(userId, noteId).revisions as Array<{ id: string; agentText?: true }>;
    const saved = () => list().map((r) => readNoteRevision(userId, noteId, r.id).revision.body as string);
    const files = () => fs.readdirSync(path.join(tmpRoot, 'note-history', userId, noteId)).filter((f) => f !== 'index.json').length;
    const change = (from: string, to: string) => keepVersionBeforeAgent(userId, says(from), says(to));
    const typed = (body: string) => appendNoteRevision(userId, { ...says(body), trigger: 'autosave', summary: 's', locked: false });
    const texts = (name: string, from: number, count: number) => Array.from({ length: count }, (_x, i) => `${name} ${from - i}`);

    it('keeps the text as it is, labelled, and not twice when the latest version already says it', () => {
      expect(change('mine', 'x').ok).toBe(true);
      expect(change('mine', 'y').ok).toBe(true);
      expect(saved()).toEqual(['mine']);
      expect(list()[0]).toMatchObject({ trigger: 'manual', label: 'Before an assistant’s change', title: 'T', locked: false });
      expect(keepVersionBeforeAgent(userId, says('mine', 'Other'), says('z')).ok).toBe(true);
      expect(saved()).toHaveLength(2);
      // Only what the latest change left is an agent's text.
      change('y', 'z');
      expect(list()[0]).not.toHaveProperty('agentText');
      change('z', 'end');
      expect(list()[0]).toHaveProperty('agentText', true);
    });

    it('a long run of agent changes never pushes out what the user wrote, at the limit of 40 either', () => {
      for (let i = 0; i < 40; i += 1) typed(`user ${i}`);
      change('user last', 'agent 0');
      for (let i = 0; i < 60; i += 1) expect(change(`agent ${i}`, `agent ${i + 1}`).ok).toBe(true);
      expect(saved()).toEqual([...texts('agent', 59, 5), 'user last', ...texts('user', 39, 40)]);
      expect(files()).toBe(46);
      // The user's own next version makes room as ever: 40 of the user's, and the agent's apart.
      typed('user next');
      expect(saved()).toEqual(['user next', ...texts('agent', 59, 5), 'user last', ...texts('user', 39, 38)]);
      expect(files()).toBe(45);
    });

    it('versions of more than 90 days ago stay when an agent changes the note, images and all', () => {
      const old = [1, 2, 3].map((i) => typed(`old ${i} cadence-attachment://note-old-${i}`).revisionId);
      const index = path.join(tmpRoot, 'note-history', userId, noteId, 'index.json');
      const raw = JSON.parse(fs.readFileSync(index, 'utf8'));
      raw.revisions.forEach((r: { createdAt: string }) => (r.createdAt = '2020-01-01T00:00:00.000Z'));
      fs.writeFileSync(index, JSON.stringify(raw));
      const images = [...collectReferencedAttachmentIdsFromNoteHistory(userId)].sort();
      for (let i = 0; i < 9; i += 1) change(`agent ${i}`, `agent ${i + 1}`);
      expect(list().map((r) => r.id)).toEqual(expect.arrayContaining(old));
      expect([...collectReferencedAttachmentIdsFromNoteHistory(userId)].sort()).toEqual(images);
    });

    it('writes a version anew when the latest equal one is older than 30 days, so it stays for as long as an undo does', () => {
      typed('mine');
      const index = path.join(tmpRoot, 'note-history', userId, noteId, 'index.json');
      const raw = JSON.parse(fs.readFileSync(index, 'utf8'));
      raw.revisions[0].createdAt = new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString();
      fs.writeFileSync(index, JSON.stringify(raw));
      expect(change('mine', 'agent').ok).toBe(true);
      expect(list()).toHaveLength(2);
    });

    it('a text the user changed after the agent, or that a refused change was to leave, is the user’s', () => {
      change('mine', 'agent');
      change('agent and me', 'agent 2');
      change('agent 2', 'never made');
      change('agent 2, mine', 'x');
      expect(list().map((r) => r.agentText)).toEqual([undefined, true, undefined, undefined]);
      // The refused change's text, typed by the user later on.
      change('never made', 'y');
      expect(list()[0]).not.toHaveProperty('agentText');
    });

    it('says no when the history cannot be read, and leaves it as it is', () => {
      change('mine', 'x');
      const index = path.join(tmpRoot, 'note-history', userId, noteId, 'index.json');
      fs.rmSync(index);
      fs.mkdirSync(index);
      expect(change('next', 'y').ok).toBe(false);
      expect(fs.statSync(index).isDirectory()).toBe(true);
    });

    it('says no for a note too large to keep, or without a proper id', () => {
      expect(change('x'.repeat(2 * 1024 * 1024), 'x').ok).toBe(false);
      expect(keepVersionBeforeAgent(userId, { ...says('x'), noteId: '../x' }, says('y')).ok).toBe(false);
    });

    it('a window cannot mark a version as an agent’s', () => {
      appendNoteRevision(userId, { ...says('mine'), trigger: 'manual', summary: 's', locked: false, agentText: true, agentLeft: 'x' });
      expect(list()[0]).not.toHaveProperty('agentText');
      expect(list()[0]).not.toHaveProperty('agentLeft');
    });
  });

  it('stores locked revisions with cipher only', () => {
    const append = appendNoteRevision(userId, {
      noteId,
      trigger: 'lock',
      title: 'Secret',
      summary: 'Locked',
      locked: true,
      cipher: { ivB64: 'iv', cipherB64: 'cipher' },
      bodyFormat: 'prosemirror',
    });
    expect(append.ok).toBe(true);
    const read = readNoteRevision(userId, noteId, append.revisionId);
    expect(read.revision.locked).toBe(true);
    expect(read.revision.cipher.cipherB64).toBe('cipher');
    expect(read.revision.body).toBeUndefined();
  });

  it('merges imported note history without deleting live revisions', () => {
    appendNoteRevision(userId, {
      noteId,
      trigger: 'manual',
      title: 'Live',
      summary: 'Live copy',
      locked: false,
      body: 'live',
    });

    const importRoot = path.join(tmpRoot, 'import-src', userId, noteId);
    fs.mkdirSync(importRoot, { recursive: true });
    const importedId = '11111111-1111-4111-8111-111111111111';
    const importedMeta = {
      id: importedId,
      noteId,
      createdAt: new Date(Date.now() - 86_400_000).toISOString(),
      trigger: 'manual',
      title: 'Imported',
      summary: 'From backup',
      locked: false,
    };
    fs.writeFileSync(
      path.join(importRoot, 'index.json'),
      JSON.stringify({ version: 1, noteId, revisions: [importedMeta] }),
    );
    fs.writeFileSync(
      path.join(importRoot, `${importedId}.json`),
      JSON.stringify({ ...importedMeta, body: 'imported-body' }),
    );

    const merged = importNoteHistoryFromDir(userId, path.join(tmpRoot, 'import-src', userId));
    expect(merged.ok).toBe(true);
    const list = listNoteRevisions(userId, noteId);
    expect(list.revisions.length).toBeGreaterThanOrEqual(2);
  });

  it('rejects oversized revision payloads', () => {
    const hugeBody = 'x'.repeat(3 * 1024 * 1024);
    const append = appendNoteRevision(userId, {
      noteId,
      trigger: 'manual',
      title: 'Huge',
      summary: 'Too big',
      locked: false,
      body: hugeBody,
    });
    expect(append.ok).toBe(false);
  });

  it('collects attachment ids from locked revision metadata', () => {
    appendNoteRevision(userId, {
      noteId,
      trigger: 'lock',
      title: 'Locked image',
      summary: 'Locked',
      locked: true,
      cipher: { ivB64: 'iv', cipherB64: 'cipher' },
      bodyFormat: 'prosemirror',
      attachmentIds: ['note-doc1-abc123456789'],
    });
    const ids = collectReferencedAttachmentIdsFromNoteHistory(userId);
    expect(ids.has('note-doc1-abc123456789')).toBe(true);
  });

  it('collects attachment ids referenced in note history bodies', () => {
    appendNoteRevision(userId, {
      noteId,
      trigger: 'autosave',
      title: 'With image',
      summary: 'Image added',
      locked: false,
      body: JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'image',
            attrs: {
              attachmentId: 'note-doc1-abc123456789',
              src: 'cadence-attachment://note-doc1-abc123456789',
            },
          },
        ],
      }),
      bodyFormat: 'prosemirror',
    });
    const ids = collectReferencedAttachmentIdsFromNoteHistory(userId);
    expect(ids.has('note-doc1-abc123456789')).toBe(true);
  });
});
