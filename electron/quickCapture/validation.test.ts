import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { validateQuickCaptureInput, validateQuickCaptureResult, MAX_QUICK_CAPTURE_TEXT } = require('./validation.cjs') as {
  validateQuickCaptureInput: (input: unknown) => { ok: boolean; mode?: string; text?: string; captureId?: string; error?: string };
  validateQuickCaptureResult: (input: unknown) => { requestId: string; ok: boolean; error?: string } | null;
  MAX_QUICK_CAPTURE_TEXT: number;
};

const CAP = '3f1c2a9e-1b2c-4d5e-8f90-123456789abc';

describe('validateQuickCaptureInput', () => {
  it('accepts a note and a task and keeps the text exactly', () => {
    expect(validateQuickCaptureInput({ mode: 'note', text: '  line 1\nline 2 ', captureId: CAP })).toEqual({
      ok: true,
      mode: 'note',
      text: '  line 1\nline 2 ',
      captureId: CAP,
    });
    expect(validateQuickCaptureInput({ mode: 'task', text: 'Call Ana', captureId: CAP })).toMatchObject({ ok: true, mode: 'task' });
  });

  it('accepts text at the limit and refuses it above, instead of cutting it', () => {
    expect(MAX_QUICK_CAPTURE_TEXT).toBe(20000);
    expect(validateQuickCaptureInput({ mode: 'note', text: 'a'.repeat(20000), captureId: CAP }).ok).toBe(true);
    expect(validateQuickCaptureInput({ mode: 'note', text: 'a'.repeat(20001), captureId: CAP })).toEqual({ ok: false, error: 'too-long' });
  });

  it('refuses empty or whitespace-only text', () => {
    expect(validateQuickCaptureInput({ mode: 'note', text: ' \n\t ', captureId: CAP })).toEqual({ ok: false, error: 'empty' });
  });

  it.each([
    ['null', null],
    ['a string', 'note'],
    ['an unknown mode', { mode: 'event', text: 'x' }],
    ['a missing mode', { text: 'x' }],
    ['non-string text', { mode: 'note', text: 42, captureId: CAP }],
    ['a missing captureId', { mode: 'note', text: 'x' }],
    ['a captureId with other characters', { mode: 'note', text: 'x', captureId: '../../etc/passwd' }],
    ['a too short captureId', { mode: 'note', text: 'x', captureId: 'abc' }],
  ])('refuses %s', (_name, input) => {
    expect(validateQuickCaptureInput(input)).toEqual({ ok: false, error: 'invalid' });
  });
});

describe('validateQuickCaptureResult', () => {
  it('accepts success and failure answers', () => {
    expect(validateQuickCaptureResult({ requestId: 'r1', ok: true, error: 'ignored' })).toEqual({ requestId: 'r1', ok: true });
    expect(validateQuickCaptureResult({ requestId: 'r1', ok: false, error: 'quota' })).toEqual({
      requestId: 'r1',
      ok: false,
      error: 'quota',
    });
    expect(validateQuickCaptureResult({ requestId: 'r1', ok: false })).toEqual({ requestId: 'r1', ok: false, error: 'failed' });
  });

  it('caps the error text', () => {
    expect(validateQuickCaptureResult({ requestId: 'r', ok: false, error: 'e'.repeat(500) })?.error).toHaveLength(200);
  });

  it.each([
    ['null', null],
    ['no request id', { ok: true }],
    ['an empty request id', { requestId: '', ok: true }],
    ['a long request id', { requestId: 'r'.repeat(101), ok: true }],
    ['a non-boolean ok', { requestId: 'r', ok: 'yes' }],
  ])('refuses %s', (_name, input) => {
    expect(validateQuickCaptureResult(input)).toBeNull();
  });
});
