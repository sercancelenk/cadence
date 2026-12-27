import { describe, expect, it } from 'vitest';
import { isTodoEditorBusy, registerTodoEditorBusy } from './todoEditorBusy';

describe('todoEditorBusy', () => {
  it('is busy while at least one editor holds the task', () => {
    expect(isTodoEditorBusy('t1')).toBe(false);
    const a = registerTodoEditorBusy('t1');
    const b = registerTodoEditorBusy('t1');
    expect(isTodoEditorBusy('t1')).toBe(true);
    expect(isTodoEditorBusy('t2')).toBe(false);
    a();
    a();
    expect(isTodoEditorBusy('t1')).toBe(true);
    b();
    expect(isTodoEditorBusy('t1')).toBe(false);
  });
});
