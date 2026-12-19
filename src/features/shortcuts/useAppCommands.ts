import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSession } from '../../providers/AuthContext';
import { openQuickAdd } from '../../lib/quickAddEvents';
import { PATH_AGENDA, PATH_NOTES, PATH_PLANNING, PATH_SETTINGS, PATH_TODOS } from '../../lib/routes';
import { isShortcutRecording, openShortcutsSheet } from './shortcutsState';

export type AppCommandDeps = {
  navigate: (path: string) => void;
  openQuickAdd: (mode: 'note' | 'task') => void;
  openShortcutsSheet: () => void;
};

/**
 * Runs one app menu command. Unknown ids do nothing. `newTask` is accepted as well as
 * `newTaskInApp`, so the menu's New Task works whichever id main sends for it.
 * Returns whether the id was handled.
 */
export function runAppCommand(id: unknown, deps: AppCommandDeps): boolean {
  switch (id) {
    case 'newNote':
      deps.openQuickAdd('note');
      return true;
    case 'newTask':
    case 'newTaskInApp':
      deps.openQuickAdd('task');
      return true;
    case 'goTodos':
      deps.navigate(PATH_TODOS);
      return true;
    case 'goAgenda':
      deps.navigate(PATH_AGENDA);
      return true;
    case 'goPlanning':
      deps.navigate(PATH_PLANNING);
      return true;
    case 'goNotes':
      deps.navigate(PATH_NOTES);
      return true;
    case 'openSettings':
      deps.navigate(PATH_SETTINGS);
      return true;
    case 'showShortcuts':
      deps.openShortcutsSheet();
      return true;
    default:
      return false;
  }
}

/**
 * Listens for `app:command` from the app menu (File › New Note, View › Go to …, Settings…, Help ›
 * Keyboard Shortcuts). Mounted once in the signed-in shell, under the lock gate; it still ignores
 * commands unless the session is open, and while Settings is recording a new shortcut.
 */
export function useAppCommands(): void {
  const navigate = useNavigate();
  const { phase } = useSession();
  const live = useRef({ navigate, phase });
  live.current = { navigate, phase };

  useEffect(() => {
    const subscribe = window.cadence?.onAppCommand;
    if (!subscribe) return;
    const off = subscribe((event) => {
      if (live.current.phase !== 'open' || isShortcutRecording()) return;
      runAppCommand(event?.id, {
        navigate: (path) => live.current.navigate(path),
        openQuickAdd,
        openShortcutsSheet,
      });
    });
    return () => {
      off?.();
    };
  }, []);
}
