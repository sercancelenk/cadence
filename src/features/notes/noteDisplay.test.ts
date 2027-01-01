import { describe, expect, it } from 'vitest';
import type { Note } from '../../model';
import {
  deriveStoredTitleFromPlainText,
  noteDisplayTitle,
  noteSidebarPreview,
  noteTimeLabel,
  splitNotePlainText,
} from './noteDisplay';
import { PLACEHOLDER_TITLE } from './notePreferences';

function note(overrides: Partial<Note> = {}): Note {
  return {
    id: 'n1',
    title: '',
    body: '',
    locked: false,
    pinned: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('splitNotePlainText', () => {
  it('uses the first line as title and the rest as body', () => {
    expect(splitNotePlainText('Meeting notes\nDiscuss roadmap\nAction items')).toEqual({
      titleLine: 'Meeting notes',
      bodyText: 'Discuss roadmap\nAction items',
    });
  });

  it('handles single-line notes', () => {
    expect(splitNotePlainText('Only title')).toEqual({
      titleLine: 'Only title',
      bodyText: '',
    });
  });
});

describe('noteDisplayTitle', () => {
  it('shows a title the note was given, apart from its first line', () => {
    const n = note({
      title: 'Old title',
      body: JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'From body' }],
          },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'More' }],
          },
        ],
      }),
      bodyFormat: 'prosemirror',
      bodyPlainText: 'From body\nMore',
    });
    expect(noteDisplayTitle(n)).toBe('Old title');
    expect(noteSidebarPreview(n)).toBe('From body More');
    expect(noteDisplayTitle({ ...n, title: 'From body' })).toBe('From body');
    expect(noteSidebarPreview({ ...n, title: 'From body' })).toBe('More');
    expect(noteDisplayTitle({ ...n, title: 'Untitled 3' })).toBe('From body');
  });

  it('falls back to stored title for legacy title-only notes', () => {
    expect(noteDisplayTitle(note({ title: 'Legacy title' }))).toBe('Legacy title');
  });

  it('uses placeholder when note is empty', () => {
    expect(noteDisplayTitle(note())).toBe(PLACEHOLDER_TITLE);
  });
});

describe('noteSidebarPreview', () => {
  it('shows lines after the first as preview', () => {
    const n = note({
      bodyPlainText: 'Title line\nSecond line here',
      body: 'Title line\nSecond line here',
    });
    expect(noteSidebarPreview(n)).toBe('Second line here');
  });
});

describe('deriveStoredTitleFromPlainText', () => {
  it('returns first line without trailing body', () => {
    expect(deriveStoredTitleFromPlainText('My note\nBody')).toBe('My note');
  });
});

describe('noteTimeLabel', () => {
  // Local times on purpose: the label is about the reader's day.
  const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).toISOString();
  const label = (iso: string) => noteTimeLabel(iso, '2026-01-01');

  it('shows the hour today and names yesterday, also across a new year', () => {
    expect(label(at(2026, 1, 1, 0, 5))).toMatch(/\d{1,2}[:.]05/);
    expect(label(at(2025, 12, 31, 23, 59))).toBe('Yesterday');
  });

  it('shows the date before that, with the year only when it is another one', () => {
    expect(noteTimeLabel(at(2026, 3, 4), '2026-06-10')).not.toContain('2026');
    expect(noteTimeLabel(at(2026, 3, 4), '2026-06-10')).toContain('4');
    expect(label(at(2025, 12, 30))).toContain('2025');
    expect(label(at(2026, 1, 2))).toContain('2'); // a clock that ran ahead: a date, not an hour
  });

  it('shows nothing for a date it cannot read', () => {
    expect(label('')).toBe('');
    expect(label('not a date')).toBe('');
  });
});
