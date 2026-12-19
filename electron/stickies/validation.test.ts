import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const v = require('./validation.cjs') as {
  STICKY_COLORS: string[];
  MAX_STICKIES: number;
  MAX_MODEL_TEXT: number;
  isValidNoteId: (x: unknown) => boolean;
  sanitizeRevision: (x: unknown) => unknown;
  sanitizeDisplayModel: (x: unknown) => { title: string; blocks: Record<string, unknown>[]; truncated: boolean } | null;
  validateContentPush: (x: unknown) => unknown;
  validateToggleRequest: (x: unknown) => unknown;
  validateToggleResult: (x: unknown) => unknown;
  readNoteIdPayload: (x: unknown) => string | null;
};

describe('sticky validation', () => {
  it('approved palette and limit', () => {
    expect(v.STICKY_COLORS).toEqual(['yellow', 'pink', 'blue', 'green', 'purple', 'gray']);
    expect(v.MAX_STICKIES).toBe(8);
  });

  it('note ids: non-empty strings up to 200 characters without control characters', () => {
    expect(v.isValidNoteId('note-1')).toBe(true);
    expect(v.isValidNoteId('a'.repeat(200))).toBe(true);
    for (const bad of ['', 'a'.repeat(201), 'a\u0000b', 'a\nb', 1, null, undefined, {}]) expect(v.isValidNoteId(bad)).toBe(false);
    for (const reserved of ['__proto__', 'constructor', 'prototype']) expect(v.isValidNoteId(reserved)).toBe(false);
    expect(v.readNoteIdPayload({ noteId: 'n1' })).toBe('n1');
    expect(v.readNoteIdPayload('n1')).toBe('n1');
    expect(v.readNoteIdPayload({ noteId: 3 })).toBeNull();
  });

  it('revisions: a short string or a finite number', () => {
    expect(v.sanitizeRevision('2026-12-19T10:00:00.000Z')).toBe('2026-12-19T10:00:00.000Z');
    expect(v.sanitizeRevision(17)).toBe(17);
    for (const bad of ['', 'x'.repeat(101), Number.NaN, Infinity, null, {}]) expect(v.sanitizeRevision(bad)).toBeNull();
  });

  it('display model keeps only known fields and types', () => {
    const m = v.sanitizeDisplayModel({
      title: 'Plan\nweek',
      html: '<b>x</b>',
      blocks: [
        { type: 'heading', level: 2, runs: [{ text: 'Head', bold: true, color: 'red', onclick: 'x' }] },
        { type: 'paragraph', text: '<img src=x onerror=alert(1)>' },
        { type: 'task', checked: 'yes', taskIndex: 3, depth: 1, runs: [{ text: 'Do', strike: true, code: 1 }] },
        { type: 'task', checked: true, taskIndex: -1, runs: [{ text: 'No index' }] },
        { type: 'script', runs: [{ text: 'nope' }] },
        { type: 'ordered', depth: 99, runs: [{ text: 'one', italic: true }] },
        null,
      ],
    })!;
    expect(m.title).toBe('Plan week');
    expect(m).not.toHaveProperty('html');
    expect(m.blocks).toEqual([
      { type: 'heading', level: 2, runs: [{ text: 'Head', bold: true }] },
      { type: 'paragraph', runs: [{ text: '<img src=x onerror=alert(1)>' }] },
      { type: 'task', depth: 1, checked: false, taskIndex: 3, runs: [{ text: 'Do', strike: true }] },
      { type: 'task', checked: true, runs: [{ text: 'No index' }] },
      { type: 'ordered', runs: [{ text: 'one', italic: true }] },
    ]);
    expect(m.truncated).toBe(false);
  });

  it('display model text is capped and marked truncated', () => {
    const blocks = Array.from({ length: 20 }, () => ({ type: 'paragraph', text: 'x'.repeat(1000) }));
    const m = v.sanitizeDisplayModel({ title: 't', blocks })!;
    const total = m.blocks.reduce((n, b) => n + (b.runs as { text: string }[]).reduce((k, r) => k + r.text.length, 0), 0);
    expect(total).toBe(v.MAX_MODEL_TEXT);
    expect(m.truncated).toBe(true);
    expect(v.sanitizeDisplayModel({ title: 't' })).toBeNull();
    expect(v.sanitizeDisplayModel([])).toBeNull();
  });

  it('content push, tick request and tick result', () => {
    expect(v.validateContentPush({ noteId: 'n1', revision: 'r1', model: { title: 'a', blocks: [] } })).toEqual({
      noteId: 'n1',
      revision: 'r1',
      model: { title: 'a', blocks: [], truncated: false },
    });
    expect(v.validateContentPush({ noteId: 'n1', model: { blocks: [] } })).toBeNull();
    expect(v.validateToggleRequest({ noteId: 'n1', taskIndex: 2, checked: true, baseRevision: 'r1', extra: 1 })).toEqual({
      noteId: 'n1',
      taskIndex: 2,
      checked: true,
      baseRevision: 'r1',
    });
    for (const bad of [
      { noteId: 'n1', taskIndex: 1.5, checked: true, baseRevision: 'r1' },
      { noteId: 'n1', taskIndex: 10_000, checked: true, baseRevision: 'r1' },
      { noteId: 'n1', taskIndex: 1, checked: 1, baseRevision: 'r1' },
      { noteId: 'n1', taskIndex: 1, checked: true },
    ]) {
      expect(v.validateToggleRequest(bad)).toBeNull();
    }
    expect(v.validateToggleResult({ requestId: 'q', ok: true, error: 'x' })).toEqual({ requestId: 'q', ok: true });
    expect(v.validateToggleResult({ requestId: 'q', ok: false, error: 'stale' })).toEqual({ requestId: 'q', ok: false, error: 'stale' });
    expect(v.validateToggleResult({ requestId: 'q', ok: false, error: '<b>' })).toEqual({ requestId: 'q', ok: false, error: 'failed' });
    expect(v.validateToggleResult({ requestId: '', ok: true })).toBeNull();
    expect(v.validateToggleResult({ requestId: 'q' })).toBeNull();
  });
});
