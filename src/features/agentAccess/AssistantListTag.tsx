import { useSyncExternalStore } from 'react';
import type { AgentGrants } from '../../lib/agentAccess/scope';
import { t } from '../../lib/i18n';

/**
 * Which task lists an assistant made and may still write to, for the mark in To-dos. Read once from main and again
 * whenever agent access changes; every tag on screen shares the one copy.
 */
let lists: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
let stop: (() => void) | null = null;

/** Made by an assistant, and still open to assistants for writing. */
export function assistantWritableLists(grants: AgentGrants | null | undefined): ReadonlySet<string> {
  const write = grants?.write;
  return new Set((write?.madeTaskLists ?? []).filter((id) => write?.taskLists.includes(id) && grants?.taskLists.includes(id)));
}

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((id) => b.has(id));

function load() {
  const api = window.cadence?.agentAccess;
  if (!api) return;
  void api.status().then(
    (status) => {
      const next = status.enabled ? assistantWritableLists(status.grants) : new Set<string>();
      if (same(next, lists)) return;
      lists = next;
      for (const l of listeners) l();
    },
    () => undefined,
  );
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!stop) {
    stop = window.cadence?.agentAccess?.onChanged(load) ?? (() => {});
    load();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      stop?.();
      stop = null;
    }
  };
}

export function useAssistantWritableLists(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => lists, () => lists);
}

/** "Assistant can write" beside the name of a task list an assistant made, while it may still write there. */
export function AssistantListTag({ listId }: { listId: string }) {
  const writable = useAssistantWritableLists();
  if (!writable.has(listId)) return null;
  return (
    <span className="pill" style={{ marginLeft: 8 }} title={t('An assistant made this list and can add and change tasks in it. Undo is in Settings > Agent access.')}>
      {t('Assistant can write')}
    </span>
  );
}
