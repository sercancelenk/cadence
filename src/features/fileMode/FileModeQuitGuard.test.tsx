import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalFileDoc, ExternalFileQuitCheck } from '../../vite-env';
import { FileModeQuitGuard } from './FileModeQuitGuard';
import { FileModeHost } from './FileModeHost';
import { __resetFileSessionsForTests, getFileSession, loadFileSession, setFileSessionText } from './fileSessions';

function doc(id: string): ExternalFileDoc {
  return { id, name: `${id}.md`, dirLabel: 'Docs', text: 'base', eol: 'lf', bom: false, encoding: 'utf8', readOnly: false, hash: `h-${id}` };
}

let quitListener: ((r: ExternalFileQuitCheck) => void) | null = null;
let openedListener: ((e: { id: string }) => void) | null = null;
const api = {
  openExternalFile: vi.fn(async ({ id }: { id: string }) => ({ ok: true, file: doc(id) })),
  saveExternalFile: vi.fn(),
  externalFileQuitAnswer: vi.fn(),
  onExternalFileQuitCheck: vi.fn((cb: (r: ExternalFileQuitCheck) => void) => {
    quitListener = cb;
    return () => {
      quitListener = null;
    };
  }),
  onExternalFileOpened: vi.fn((cb: (e: { id: string }) => void) => {
    openedListener = cb;
    return () => {
      openedListener = null;
    };
  }),
};

beforeEach(() => {
  __resetFileSessionsForTests();
  api.saveExternalFile.mockReset();
  api.externalFileQuitAnswer.mockReset();
  (window as unknown as { cadence: typeof api }).cadence = api;
});
afterEach(() => {
  cleanup();
  delete (window as unknown as { cadence?: unknown }).cadence;
});

async function dirty(id: string, text = 'edited') {
  await loadFileSession(id);
  setFileSessionText(id, text);
}

function ask(requestId = 'q1', reason: 'quit' | 'close' = 'quit') {
  act(() => quitListener!({ requestId, reason }));
}

describe('FileModeQuitGuard', () => {
  it('lets quit go on at once when nothing is unsaved', () => {
    render(<FileModeQuitGuard />);
    ask();
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Cancel keeps the app open and the text', async () => {
    await dirty('a');
    render(<FileModeQuitGuard />);
    ask();
    expect(await screen.findByText('Save changes before quitting?')).toBeTruthy();
    expect(api.externalFileQuitAnswer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: false });
    expect(getFileSession('a')?.text).toBe('edited');
  });

  it('Save writes every unsaved file and then lets quit go on', async () => {
    await dirty('a');
    await dirty('b');
    api.saveExternalFile.mockResolvedValue({ ok: true, hash: 'new' });
    render(<FileModeQuitGuard />);
    ask('q2', 'close');
    expect(await screen.findByText('Save changes before closing?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q2', proceed: true }));
    expect(api.saveExternalFile).toHaveBeenCalledTimes(2);
  });

  it('a failed save keeps the dialog and the text; quit waits for Cancel or Don’t save', async () => {
    await dirty('a');
    api.saveExternalFile.mockResolvedValue({ ok: false, error: 'changed-on-disk' });
    render(<FileModeQuitGuard />);
    ask();
    fireEvent.click(await screen.findByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/changed on disk/);
    expect(api.externalFileQuitAnswer).not.toHaveBeenCalled();
    expect(getFileSession('a')?.text).toBe('edited');

    fireEvent.click(screen.getByRole('button', { name: 'Don’t save' }));
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: true });
    expect(getFileSession('a')).toBeUndefined();
  });

  it('a newer check answers the older one "stay" and every check gets one answer', async () => {
    await dirty('a');
    render(<FileModeQuitGuard />);
    ask('old');
    ask('new');
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'old', proceed: false });
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(api.externalFileQuitAnswer).toHaveBeenLastCalledWith({ requestId: 'new', proceed: false });
    expect(api.externalFileQuitAnswer).toHaveBeenCalledTimes(2);
  });

  it('does not name the file (it also shows on the lock screen)', async () => {
    await dirty('secret-plan');
    render(<FileModeQuitGuard />);
    ask();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).not.toMatch(/secret-plan/);
  });

  it('unmounting with a question open answers it "stay"', async () => {
    await dirty('a');
    const view = render(<FileModeQuitGuard />);
    ask();
    await screen.findByRole('dialog');
    view.unmount();
    expect(api.externalFileQuitAnswer).toHaveBeenCalledWith({ requestId: 'q1', proceed: false });
  });
});

describe('unload', () => {
  function unload(): boolean {
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    return ev.defaultPrevented;
  }

  it('holds an unload only while text is unsaved, read at that moment', async () => {
    render(<FileModeQuitGuard />);
    expect(unload()).toBe(false);
    await dirty('a');
    expect(unload()).toBe(true);
    // "Don't save" answers main and the window closes at once: no stale hold.
    ask();
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t save' }));
    expect(unload()).toBe(false);
  });
});

describe('dirty state for main', () => {
  it('tells main yes/no only when it changes', async () => {
    const sent: boolean[] = [];
    (window as unknown as { cadence: Record<string, unknown> }).cadence.externalFileDirtyState = (d: boolean) => sent.push(d);
    render(<FileModeQuitGuard />);
    await dirty('a', 'x');
    act(() => setFileSessionText('a', 'xy'));
    act(() => setFileSessionText('a', 'base'));
    expect(sent).toEqual([false, true, false]);
  });
});

describe('FileModeHost', () => {
  it('opens File mode for an id main registered and ignores anything that is not an id', () => {
    function Where() {
      return <div data-testid="where">{useLocation().pathname}</div>;
    }
    render(
      <MemoryRouter initialEntries={['/todos']}>
        <FileModeHost />
        <Where />
      </MemoryRouter>,
    );
    act(() => openedListener!({ id: '/Users/me/a.md' }));
    expect(screen.getByTestId('where').textContent).toBe('/todos');
    act(() => openedListener!({ id: 'abc' }));
    expect(screen.getByTestId('where').textContent).toBe('/file/abc');
  });

  it('shows a way back to a file with unsaved text', async () => {
    await dirty('a');
    render(
      <MemoryRouter initialEntries={['/todos']}>
        <FileModeHost />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'a.md' });
    expect(link.getAttribute('href')).toBe('/file/a');
    expect(screen.getByRole('status').textContent).toMatch(/Unsaved changes:/);
  });

  it('opens the first of several files handed over together and lists the others', () => {
    function Where() {
      return <div data-testid="where">{useLocation().pathname}</div>;
    }
    render(
      <MemoryRouter initialEntries={['/todos']}>
        <FileModeHost />
        <Where />
      </MemoryRouter>,
    );
    act(() => {
      openedListener!({ id: 'one', name: 'one.md' } as { id: string });
      openedListener!({ id: 'two', name: 'two.md' } as { id: string });
    });
    expect(screen.getByTestId('where').textContent).toBe('/file/one');
    expect(screen.getByRole('link', { name: 'two.md' }).getAttribute('href')).toBe('/file/two');
    fireEvent.click(screen.getByRole('link', { name: 'two.md' }));
    expect(screen.getByTestId('where').textContent).toBe('/file/two');
    expect(screen.queryByRole('link', { name: 'two.md' })).toBeNull();
  });
});
