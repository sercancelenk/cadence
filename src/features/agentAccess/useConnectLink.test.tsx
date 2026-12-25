import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';

const flags = { features: { agentAccess: true } };
const toast = { showInfo: vi.fn(), show: vi.fn() };
vi.mock('../../lib/features', () => ({ useFeatures: () => flags }));
vi.mock('../../components/ui/Toast', () => ({ useToast: () => toast }));
vi.mock('./AgentAccessSettings', () => ({ agentAccessAvailable: () => true }));

import { takeConnectRequest } from './connectRequest';
import { useConnectLink } from './useConnectLink';

let ask: ((agent: string) => void) | null = null;
let at = '';
function Host({ dialog = false, typed }: { dialog?: boolean; typed?: string }) {
  useConnectLink();
  const l = useLocation();
  at = l.pathname + l.hash;
  return dialog ? <div role="dialog" /> : typed === undefined ? null : <input aria-label="New list" defaultValue={typed} />;
}
const show = (dialog?: boolean, typed?: string) =>
  render(<MemoryRouter initialEntries={['/notes']}><Host dialog={dialog} typed={typed} /></MemoryRouter>);

describe('useConnectLink', () => {
  beforeEach(() => {
    flags.features.agentAccess = true;
    toast.showInfo.mockClear();
    toast.show.mockClear();
    window.cadence = { agentAccess: { onConnectAsked: (cb: typeof ask) => ((ask = cb), () => (ask = null)) } } as unknown as typeof window.cadence;
  });
  afterEach(() => {
    cleanup();
    delete window.cadence;
  });

  it('goes to the agent settings with the request waiting there', () => {
    show();
    act(() => ask!('codex'));
    expect(at).toBe('/settings#agent-access');
    expect(takeConnectRequest()).toBe('codex');
    expect(takeConnectRequest()).toBeNull();
  });

  it('never moves the user away from an open window, and says so', () => {
    show(true);
    act(() => ask!('codex'));
    expect(at).toBe('/notes');
    expect(takeConnectRequest()).toBeNull();
    expect(toast.showInfo).toHaveBeenCalledTimes(1);
  });

  it('leaves a field with something typed in it only when the user says so', () => {
    show(false, 'Groceries');
    screen.getByLabelText('New list').focus();
    act(() => ask!('codex'));
    expect([at, takeConnectRequest()]).toEqual(['/notes', null]);
    act(() => toast.show.mock.calls[0]![0].action.onClick());
    expect([at, takeConnectRequest()]).toEqual(['/settings#agent-access', 'codex']);
    cleanup();
    show(false, '');
    screen.getByLabelText('New list').focus();
    act(() => ask!('codex'));
    expect(at).toBe('/settings#agent-access');
    takeConnectRequest();
  });

  it('does nothing when agent access is not allowed', () => {
    flags.features.agentAccess = false;
    show();
    act(() => ask!('codex'));
    expect([at, takeConnectRequest()]).toEqual(['/notes', null]);
    expect(toast.showInfo).not.toHaveBeenCalled();
  });
});
