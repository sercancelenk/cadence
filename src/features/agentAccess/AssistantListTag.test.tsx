import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssistantListTag, assistantWritableLists } from './AssistantListTag';

const grants = (made: string[], writable: string[]) => ({
  noteLists: [], unlistedNotes: false, taskLists: ['a', 'b', 'c'], hiddenNotes: [], hiddenTasks: [],
  write: { noteLists: [], unlistedNotes: false, taskLists: writable, createTaskLists: true, madeTaskLists: made },
});

let status: { enabled: boolean; grants: ReturnType<typeof grants> | null };
let changed: () => void;
beforeEach(() => {
  status = { enabled: true, grants: grants(['a', 'b'], ['a']) };
  window.cadence = {
    agentAccess: {
      status: vi.fn(async () => status),
      onChanged: (cb: () => void) => ((changed = cb), () => {}),
    },
  } as unknown as typeof window.cadence;
});
afterEach(() => {
  cleanup();
  delete window.cadence;
});

describe('AssistantListTag', () => {
  it('marks only lists an assistant made and may still write to', () => {
    expect([...assistantWritableLists(grants(['a', 'b'], ['a', 'c']))]).toEqual(['a']);
    expect(assistantWritableLists(null).size).toBe(0);
  });

  it('shows on such a list, and goes when the list is closed or access is off', async () => {
    render(
      <>
        <AssistantListTag listId="a" />
        <AssistantListTag listId="b" />
      </>,
    );
    expect(await screen.findAllByText('Assistant can write')).toHaveLength(1);
    status = { enabled: false, grants: grants(['a'], ['a']) };
    await act(async () => changed());
    expect(screen.queryByText('Assistant can write')).toBeNull();
  });
});
