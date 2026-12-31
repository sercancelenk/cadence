import { describe, expect, it, vi } from 'vitest';
import { reopenInLastFolder } from './openDialogFolder.cjs';

describe('open dialogs', () => {
  it('start in the folder used last, unless the caller names one or nothing was chosen yet', async () => {
    const showOpenDialog = vi.fn(async (..._args: unknown[]) => ({ canceled: false, filePaths: ['/work/plans/a.md'] }));
    const dialog = { showOpenDialog };
    reopenInLastFolder(dialog as never);
    const win = {};
    await dialog.showOpenDialog(win, { title: 'one' });
    await dialog.showOpenDialog({ title: 'two' });
    await dialog.showOpenDialog(win, { title: 'three', defaultPath: '/else' });
    showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await dialog.showOpenDialog(win, { title: 'cancelled' });
    await dialog.showOpenDialog(win, { title: 'five' });
    expect(showOpenDialog.mock.calls.map((call) => call.at(-1))).toEqual([
      { title: 'one' },
      { title: 'two', defaultPath: '/work/plans' },
      { title: 'three', defaultPath: '/else' },
      { title: 'cancelled', defaultPath: '/work/plans' },
      { title: 'five', defaultPath: '/work/plans' },
    ]);
  });
});
