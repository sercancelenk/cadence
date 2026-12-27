import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createUndoWords, MAX_AGE_MS } = require('./undoWords.cjs');
const { listAgentAccessFiles } = require('./index.cjs');
const { encryptPayload, decryptPayload } = require('../persistence/dataEnvelope.cjs');

const KEY = randomBytes(32);
const K1 = '11111111-1111-4111-8111-111111111111';
const K2 = '22222222-2222-4222-8222-222222222222';
const WORDS = { title: { before: 'Wifi şifresi', after: 'Ofis' }, details: { before: { body: 'kahve1923' }, after: { body: 'x', bodyFormat: 'markdown' } } };

describe('words kept to undo a change', () => {
  let dir: string;
  let time: number;
  let writes: boolean;
  const make = () =>
    createUndoWords({
      dir: (id: string) => path.join(dir, `agent-undo-${id}`),
      fs,
      writeFile: (file: string, bytes: Buffer) => writes && (fs.writeFileSync(file, bytes), true),
      getKey: (id: string) => (id === 'none' ? null : KEY),
      seal: encryptPayload,
      open: decryptPayload,
      now: () => time,
    });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cadence-undo-'));
    time = Date.parse('2026-12-27T10:00:00.000Z');
    writes = true;
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('are sealed on disk under the change key, for this account only', () => {
    const words = make();
    expect(words.put('a', K1, WORDS)).toBe(true);
    expect(words.get('a', K1)).toEqual(WORDS);
    const files = listAgentAccessFiles(dir, 'a', fs);
    expect(files).toHaveLength(1);
    const raw = fs.readFileSync(files[0], 'utf8');
    expect(raw).not.toContain('kahve');
    expect(decryptPayload(raw, KEY)).toContain('cadence-agent-undo');
    expect(words.get('b', K1)).toBeNull();
    expect(words.get('a', K2)).toBeNull();
    expect(words.get('none', K1)).toBeNull();
  });

  it('are not kept when they cannot be written or are not words', () => {
    const words = make();
    writes = false;
    expect(words.put('a', K1, WORDS)).toBe(false);
    writes = true;
    expect(words.put('none', K1, WORDS)).toBe(false);
    for (const bad of [null, {}, { title: { before: 1, after: 'x' } }, { other: 1 }, { details: { before: { body: 3 }, after: {} } }]) {
      expect(words.put('a', K1, bad), JSON.stringify(bad)).toBe(false);
    }
    expect(words.put('a', '../x', WORDS)).toBe(false);
    expect(words.put('a', K1, { title: { before: 'x'.repeat(9 * 1024 * 1024), after: 'y' } })).toBe(false);
  });

  it('go after an undo and after 30 days', () => {
    const words = make();
    words.put('a', K1, WORDS);
    time += MAX_AGE_MS / 2;
    words.put('a', K2, WORDS);
    words.remove('a', K2);
    expect(words.get('a', K2)).toBeNull();
    words.put('a', K2, WORDS);
    time += MAX_AGE_MS / 2 + 1;
    words.prune('a');
    expect(words.get('a', K1)).toBeNull();
    expect(words.get('a', K2)).toEqual(WORDS);
  });

  it('a file that does not open answers like a missing one', () => {
    const words = make();
    words.put('a', K1, WORDS);
    const [file] = listAgentAccessFiles(dir, 'a', fs);
    fs.writeFileSync(file, 'garbage');
    expect(words.get('a', K1)).toBeNull();
  });
});
