import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UtilityDocumentTab } from '../core/model';
import { registerBeforeFlushHook } from '../lib/pendingSaveFlush';

const state = vi.hoisted(() => ({
  tabs: [] as UtilityDocumentTab[],
  active: undefined as string | undefined,
  confirmResult: true,
  paneProps: null as null | Record<string, unknown>,
  ai: undefined as undefined | Record<string, unknown>,
}));
const actions = vi.hoisted(() => ({
  addDocumentTab: vi.fn(() => 'new-tab'),
  addDocumentTabWithContent: vi.fn(() => 'structured-tab'),
  closeDocumentTab: vi.fn(),
  renameDocumentTab: vi.fn(),
  setActiveDocumentTab: vi.fn(),
  patchDocumentTab: vi.fn(),
  setDocumentTabArchived: vi.fn((..._args: unknown[]) => true),
  toastInfo: vi.fn(),
  toastError: vi.fn(),
  confirm: vi.fn(async () => state.confirmResult),
  moveRequest: vi.fn(),
  fileSave: vi.fn(),
}));

vi.mock('../AppDataContext', () => ({
  useAppData: () => ({
    data: { utilityDocumentTabs: state.tabs, activeDocumentTabId: state.active, aiSettings: state.ai },
    flushPendingSave: vi.fn(async () => undefined),
    getLatestSnapshot: () => ({ utilityDocumentTabs: state.tabs, activeDocumentTabId: state.active }),
    ...actions,
  }),
}));
vi.mock('../components/AIStructureDialog', () => ({
  AIStructureDialog: (props: { text: string; tabTitle: string; onApply: (t: string, f: { body: string }) => unknown; onClose: () => void }) => (
    <div data-testid="structure-dialog" data-text={props.text} data-title={props.tabTitle}>
      <button type="button" onClick={() => props.onApply('Structured: x', { body: 'b' })}>apply</button>
    </div>
  ),
}));
vi.mock('../AccountContext', () => ({ useAccount: () => ({ user: { id: 'user-1' } }) }));
vi.mock('../components/ui/ConfirmProvider', () => ({ useConfirm: () => ({ confirm: actions.confirm }) }));
vi.mock('../features/tools/useToolFileSave', () => ({ useToolFileSave: actions.fileSave }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ showSuccess: vi.fn(), showError: actions.toastError, showInfo: actions.toastInfo }) }));
vi.mock('../features/tools/useMoveTabToNote', () => ({
  useMoveTabToNote: () => ({ request: actions.moveRequest, dialog: null }),
}));
vi.mock('../features/notes/prefetchRichTextEditor', () => ({ prefetchRichTextEditor: () => undefined }));
vi.mock('../components/ui/RichTextDocumentPane', () => ({
  RichTextDocumentPane: (props: Record<string, unknown>) => {
    state.paneProps = props;
    return <div data-testid="pane" data-key={String(props.editorKey)} data-value={String(props.value)} />;
  },
}));

import { UtilitiesDocumentPage } from './UtilitiesDocumentPage';

const T = '2026-01-01T00:00:00.000Z';
const tab = (id: string, over: Partial<UtilityDocumentTab> = {}): UtilityDocumentTab => ({ id, title: id, body: '', updatedAt: T, ...over });

describe('UtilitiesDocumentPage', () => {
  beforeEach(() => {
    state.tabs = [tab('a', { body: 'alpha text' }), tab('b')];
    state.active = 'a';
    state.ai = undefined;
    state.confirmResult = true;
    Object.values(actions).forEach((f) => f.mockClear());
    actions.setDocumentTabArchived.mockReturnValue(true);
  });
  afterEach(cleanup);

  it('seeds exactly one tab for a workspace that has none', async () => {
    state.tabs = [];
    state.active = undefined;
    render(<UtilitiesDocumentPage />);
    await waitFor(() => expect(actions.addDocumentTab).toHaveBeenCalledTimes(1));
  });

  it('does not seed a tab when tabs already exist', () => {
    render(<UtilitiesDocumentPage />);
    expect(actions.addDocumentTab).not.toHaveBeenCalled();
  });

  it('shows one tab per document and gives the editor the active tab', () => {
    render(<UtilitiesDocumentPage />);
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    const pane = screen.getByTestId('pane');
    expect(pane.getAttribute('data-key')).toBe('a');
    expect(pane.getAttribute('data-value')).toBe('alpha text');
    expect(state.paneProps!.attachmentScope).toEqual({ documentKind: 'utility', documentId: 'a' });
  });

  it('switches the active tab', () => {
    render(<UtilitiesDocumentPage />);
    fireEvent.click(screen.getByText('b'));
    expect(actions.setActiveDocumentTab).toHaveBeenCalledWith('b');
  });

  it('gives the editor a new key and attachment scope when another tab becomes active', () => {
    const { rerender } = render(<UtilitiesDocumentPage />);
    expect(screen.getByTestId('pane').getAttribute('data-key')).toBe('a');
    state.active = 'b';
    rerender(<UtilitiesDocumentPage />);
    expect(screen.getByTestId('pane').getAttribute('data-key')).toBe('b');
    expect(state.paneProps!.attachmentScope).toEqual({ documentKind: 'utility', documentId: 'b' });
    expect(screen.getByTestId('pane').getAttribute('data-value')).toBe('');
  });

  it('patches only the active tab when the editor reports a change', () => {
    render(<UtilitiesDocumentPage />);
    const onChange = state.paneProps!.onChange as (p: unknown) => void;
    onChange({ doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'changed' }] }] }, plainText: 'changed' });
    expect(actions.patchDocumentTab).toHaveBeenCalledTimes(1);
    expect(actions.patchDocumentTab.mock.calls[0]![0]).toBe('a');
  });

  it('asks before closing a tab that has content, and keeps it when declined', async () => {
    state.confirmResult = false;
    render(<UtilitiesDocumentPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Close a' }));
    await waitFor(() => expect(actions.confirm).toHaveBeenCalledTimes(1));
    expect(actions.closeDocumentTab).not.toHaveBeenCalled();
  });

  it('closes a tab with content after confirmation', async () => {
    render(<UtilitiesDocumentPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Close a' }));
    await waitFor(() => expect(actions.closeDocumentTab).toHaveBeenCalledWith('a'));
  });

  it('closes an empty tab without asking', () => {
    render(<UtilitiesDocumentPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Close b' }));
    expect(actions.confirm).not.toHaveBeenCalled();
    expect(actions.closeDocumentTab).toHaveBeenCalledWith('b');
  });

  it('asks to move the active document to Notes', () => {
    render(<UtilitiesDocumentPage />);
    fireEvent.click(screen.getByRole('button', { name: /Move to Notes/ }));
    expect(actions.moveRequest).toHaveBeenCalledWith('a');
  });

  describe('Structure with AI', () => {
    const configured = { provider: 'openai', apiKey: 'sk-test-key-12345', model: 'm' };

    it('is not offered without a connected provider', () => {
      render(<UtilitiesDocumentPage />);
      expect(screen.queryByRole('button', { name: /Structure with AI/ })).toBeNull();
    });

    it('is offered for a document with text, and opens the dialog on that text', async () => {
      state.ai = configured;
      render(<UtilitiesDocumentPage />);
      fireEvent.click(screen.getByRole('button', { name: /Structure with AI/ }));
      const dialog = await screen.findByTestId('structure-dialog');
      expect(dialog.getAttribute('data-text')).toBe('alpha text');
      expect(dialog.getAttribute('data-title')).toBe('a');
    });

    it('is not offered for an empty document', () => {
      state.ai = configured;
      state.active = 'b';
      render(<UtilitiesDocumentPage />);
      expect(screen.queryByRole('button', { name: /Structure with AI/ })).toBeNull();
    });

    it('adds the structured copy as a new tab through the provider', async () => {
      state.ai = configured;
      render(<UtilitiesDocumentPage />);
      fireEvent.click(screen.getByRole('button', { name: /Structure with AI/ }));
      fireEvent.click(await screen.findByRole('button', { name: 'apply' }));
      expect(actions.addDocumentTabWithContent).toHaveBeenCalledWith({ title: 'Structured: x', body: 'b' });
    });
  });

  it('hands the latest active tab to the save-to-file shortcut as Markdown by default', () => {
    render(<UtilitiesDocumentPage />);
    const args = actions.fileSave.mock.calls[actions.fileSave.mock.calls.length - 1]![0] as { active: boolean; getFile: () => { suggestedName: string; defaultExt: string } | null };
    expect(args.active).toBe(true);
    expect(args.getFile()).toMatchObject({ suggestedName: 'a.md', defaultExt: 'md' });
  });

  describe('archived tabs', () => {
    const archived = (id: string, body = 'hidden body') => tab(id, { body, archived: true, archivedAt: T });

    it('with every tab archived, seeds one fresh tab and never shows or edits an archived one', async () => {
      state.tabs = [archived('x'), archived('y')];
      state.active = undefined;
      const before = JSON.stringify(state.tabs);
      const { rerender } = render(<UtilitiesDocumentPage />);
      await waitFor(() => expect(actions.addDocumentTab).toHaveBeenCalledTimes(1));
      expect(screen.queryByTestId('pane')).toBeNull();
      expect(screen.queryByRole('tab')).toBeNull();

      // The provider appends the fresh tab after the archived ones.
      state.tabs = [...state.tabs, tab('fresh')];
      state.active = 'fresh';
      rerender(<UtilitiesDocumentPage />);
      expect(screen.getByTestId('pane').getAttribute('data-key')).toBe('fresh');
      expect(screen.getAllByRole('tab')).toHaveLength(1);

      (state.paneProps!.onChange as (p: unknown) => void)({ format: 'markdown', markdown: 'typed' });
      for (const call of actions.patchDocumentTab.mock.calls) expect(call[0]).toBe('fresh');
      expect(actions.addDocumentTab).toHaveBeenCalledTimes(1);
      expect(actions.closeDocumentTab).not.toHaveBeenCalled();
      expect(JSON.stringify(state.tabs.slice(0, 2))).toBe(before);
    });

    it('does not fall back to an archived tab when the active id points at one', () => {
      state.tabs = [archived('x'), tab('b', { body: 'visible' })];
      state.active = 'x';
      render(<UtilitiesDocumentPage />);
      expect(screen.getByTestId('pane').getAttribute('data-key')).toBe('b');
      expect(screen.getAllByRole('tab')).toHaveLength(1);
      expect(actions.addDocumentTab).not.toHaveBeenCalled();
    });

    it('exports the visible tab, not an archived one', () => {
      state.tabs = [archived('x'), tab('b')];
      state.active = 'x';
      render(<UtilitiesDocumentPage />);
      const args = actions.fileSave.mock.calls[actions.fileSave.mock.calls.length - 1]![0] as { getFile: () => { suggestedName: string } | null };
      expect(args.getFile()?.suggestedName).toBe('b.md');
    });

    it('archives a tab only after the editor has drained its pending keystrokes', async () => {
      const order: string[] = [];
      const off = registerBeforeFlushHook(() => void order.push('flush'), 'editor');
      actions.setDocumentTabArchived.mockImplementation(() => {
        order.push('archive');
        return true;
      });
      render(<UtilitiesDocumentPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Archive a' }));
      await waitFor(() => expect(actions.setDocumentTabArchived).toHaveBeenCalledWith('a', true));
      expect(order).toEqual(['flush', 'archive']);
      expect(actions.closeDocumentTab).not.toHaveBeenCalled();
      off();
    });

    it('toasts "Archived" when the change was applied', async () => {
      render(<UtilitiesDocumentPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Archive a' }));
      await waitFor(() => expect(actions.toastInfo).toHaveBeenCalledWith('Archived', 'a'));
      expect(actions.toastError).not.toHaveBeenCalled();
    });

    it('shows an error and no success toast when saving is blocked', async () => {
      actions.setDocumentTabArchived.mockReturnValue(false);
      render(<UtilitiesDocumentPage />);
      fireEvent.click(screen.getByRole('button', { name: 'Archive a' }));
      await waitFor(() => expect(actions.toastError).toHaveBeenCalledWith('Could not archive', expect.stringMatching(/not being saved/)));
      expect(actions.toastInfo).not.toHaveBeenCalled();
    });
  });
});
