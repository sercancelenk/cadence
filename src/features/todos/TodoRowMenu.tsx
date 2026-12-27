import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { IcMoreHorizontal } from '../../components/icons';
import type { TodoItem } from '../../model';

export type TodoRowMenuActions = {
  onAddSubtask?: (id: string) => void;
  onAddExisting?: (id: string) => void;
  onMoveUnder?: (id: string) => void;
  onMakeSeparate?: (id: string) => void;
};

/** "⋯" on a row: the sub-task actions. Arrow keys move between the items, Escape closes and returns focus. */
export function TodoRowMenu({
  item,
  actions,
  isSubtask,
  hasSubtasks,
}: {
  item: TodoItem;
  actions: TodoRowMenuActions;
  isSubtask: boolean;
  hasSubtasks: boolean;
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const archived = item.archived === true;

  const entries: Array<{ label: string; run: () => void }> = [];
  if (!archived && !isSubtask && actions.onAddSubtask) entries.push({ label: 'Add sub-task', run: () => actions.onAddSubtask!(item.id) });
  if (!archived && !isSubtask && actions.onAddExisting)
    entries.push({ label: 'Add existing tasks…', run: () => actions.onAddExisting!(item.id) });
  if (!archived && !hasSubtasks && actions.onMoveUnder) entries.push({ label: 'Move under…', run: () => actions.onMoveUnder!(item.id) });
  if (!archived && isSubtask && actions.onMakeSeparate)
    entries.push({ label: 'Make it a separate task', run: () => actions.onMakeSeparate!(item.id) });

  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  if (entries.length === 0) return null;

  const onKeyDown = (e: KeyboardEvent) => {
    const items = Array.from(wrap.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = (at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    }
  };

  return (
    <div className="todos-row__chip-wrap todos-row__more" ref={wrap} onKeyDown={open ? onKeyDown : undefined}>
      <button
        ref={trigger}
        type="button"
        className="todos-row__icon-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`More actions for ${item.title}`}
        title="More"
        onClick={() => setOpen((o) => !o)}
      >
        <IcMoreHorizontal size={16} />
      </button>
      {open ? (
        <div className="todos-row__chip-menu todos-row__more-menu" role="menu" aria-label={`Actions for ${item.title}`}>
          {entries.map((e) => (
            <button
              key={e.label}
              type="button"
              role="menuitem"
              className="todos-row__chip-menu-item"
              onClick={() => {
                setOpen(false);
                e.run();
              }}
            >
              {e.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
