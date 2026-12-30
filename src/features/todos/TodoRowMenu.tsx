import { useState, type ReactNode } from 'react';
import {
  IcArchive,
  IcArchiveRestore,
  IcFileText,
  IcFlag,
  IcListTodo,
  IcMoveTo,
  IcMoveUnder,
  IcPencil,
  IcSparkles,
  IcSubtaskAdd,
  IcTag,
  IcTrash,
} from '../../components/icons';
import { QUICK_PRESET_DEFS } from '../../components/ui/SchedulePopover';
import { PRIORITY_OPTIONS, TODO_STATUS_OPTIONS, type Priority, type TodoGroup, type TodoItem, type TodoStatus } from '../../model';
import { t, tc } from '../../lib/i18n';
import { TodoMenu } from './TodoMenu';

/** Sub-task actions the page offers; left out where they do not apply. */
export type TodoRowMenuActions = {
  /** Opens the add field under the task with this id. */
  onAddSubtask?: (id: string) => void;
  onAddExisting?: (id: string) => void;
  onMoveUnder?: (id: string) => void;
  onMakeSeparate?: (id: string) => void;
};

type Choose = (run: () => void) => () => void;

function Key({ children }: { children: string }) {
  return (
    <span className="todos-row__menu-key" aria-hidden>
      <kbd>{children}</kbd>
    </span>
  );
}

export function PriorityItems({ item, choose, onPick }: { item: TodoItem; choose: Choose; onPick: (p: Priority | '') => void }) {
  const options: Array<{ value: Priority | ''; label: string }> = [{ value: '', label: t('No priority') }, ...PRIORITY_OPTIONS];
  return options.map((p) => (
    <button
      key={p.value || 'none'}
      type="button"
      role="menuitemradio"
      aria-checked={(item.priority ?? '') === p.value}
      className={`todos-row__menu-item${p.value ? ` todos-row__menu-item--${p.value}` : ''}`}
      onClick={choose(() => onPick(p.value))}
    >
      <IcFlag size={13} />
      {p.label}
    </button>
  ));
}

export function StatusItems({ item, choose, onPick }: { item: TodoItem; choose: Choose; onPick: (s: TodoStatus) => void }) {
  return TODO_STATUS_OPTIONS.map((s) => (
    <button
      key={s.value}
      type="button"
      role="menuitemradio"
      aria-checked={item.status === s.value}
      className="todos-row__menu-item"
      onClick={choose(() => onPick(s.value))}
    >
      <span className={`todos-row__status-dot todos-row__status-dot--${s.value}`} aria-hidden />
      {s.label}
    </button>
  ));
}

/** One line of the ⋯ menu that settles a value with one click. */
function ChipLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="todos-row__menu-line todos-only-narrow" role="group" aria-label={label}>
      <span className="todos-row__menu-label" aria-hidden>
        {label}
      </span>
      <div className="todos-row__chips">{children}</div>
    </div>
  );
}

const DATE_CHIPS = [
  { key: 'today-5pm', short: t('Today') },
  { key: 'tomorrow-9am', short: t('Tomorrow') },
  { key: 'next-mon', short: t('Mon 9am') },
];

/**
 * "⋯" of a row. What the row shows as a button of its own at this width is left out here: the classes `todos-only-*`
 * (todos.css) decide it, so a wide row does not repeat itself and a narrow one still offers everything.
 */
export function TodoMoreMenu({
  item,
  groups,
  actions,
  isSubtask,
  nested,
  hasSubtasks,
  aiEnabled,
  confirmDelete,
  focus,
  onClose,
  choose,
  onEdit,
  onSchedule,
  onPickDate,
  onPriority,
  onStatus,
  onAddSubtask,
  onLinkNote,
  onLabels,
  onMoveToList,
  onAskAI,
  onBreakDown,
  onArchive,
  onDelete,
}: {
  item: TodoItem;
  groups: readonly TodoGroup[];
  actions: TodoRowMenuActions | undefined;
  isSubtask: boolean;
  /** A sub-task shown under its parent; it stays in the parent's list. */
  nested: boolean;
  hasSubtasks: boolean;
  aiEnabled: boolean;
  confirmDelete: boolean;
  focus?: string;
  onClose: (restoreFocus: boolean) => void;
  /** Closes the menu, then acts. */
  choose: Choose;
  onEdit: () => void;
  onSchedule: (when: Date) => void;
  onPickDate: () => void;
  onPriority: (p: Priority | '') => void;
  onStatus: (s: TodoStatus) => void;
  onAddSubtask?: () => void;
  onLinkNote?: () => void;
  onLabels?: () => void;
  onMoveToList: (groupId: string) => void;
  onAskAI: () => void;
  onBreakDown: () => void;
  onArchive: () => void;
  /** Asks a second time by itself; the menu stays open for that. */
  onDelete: () => void;
}) {
  const [listsOpen, setListsOpen] = useState(false);
  const archived = item.archived === true;
  const now = new Date();
  const dates = DATE_CHIPS.flatMap((c) => {
    const preset = QUICK_PRESET_DEFS.find((p) => p.key === c.key);
    const when = preset?.getDate(now);
    return preset && when && when.getTime() > now.getTime() ? [{ ...c, label: preset.label, when }] : [];
  });
  const listName = groups.find((g) => g.id === item.groupId)?.name ?? '';

  return (
    <TodoMenu label={t('Actions for {title}', { title: item.title })} className="todos-row__menu--more" onClose={onClose} focus={focus}>
      <button type="button" role="menuitem" className="todos-row__menu-item todos-only-touch" onClick={choose(onEdit)}>
        <IcPencil size={15} />
        {t('Edit')}
        <Key>E</Key>
      </button>
      <ChipLine label={t('Date')}>
        {dates.map((d) => (
          <button key={d.key} type="button" role="menuitem" className="todos-row__chip" title={d.label} onClick={choose(() => onSchedule(d.when))}>
            {d.short}
          </button>
        ))}
        <button type="button" role="menuitem" className="todos-row__chip" title={t('Pick a date')} onClick={choose(onPickDate)}>
          {t('Pick…')}
        </button>
      </ChipLine>
      <ChipLine label={t('Priority')}>
        {PRIORITY_OPTIONS.map((p) => (
          <button
            key={p.value}
            type="button"
            role="menuitemradio"
            aria-checked={item.priority === p.value}
            className={`todos-row__chip todos-row__menu-item--${p.value}`}
            title={item.priority === p.value ? t('Clear the priority') : undefined}
            onClick={choose(() => onPriority(item.priority === p.value ? '' : p.value))}
          >
            {p.label}
          </button>
        ))}
      </ChipLine>
      <ChipLine label={t('Status')}>
        {TODO_STATUS_OPTIONS.map((s) => (
          <button
            key={s.value}
            type="button"
            role="menuitemradio"
            aria-checked={item.status === s.value}
            className="todos-row__chip"
            onClick={choose(() => onStatus(s.value))}
          >
            {s.label}
          </button>
        ))}
      </ChipLine>
      <hr className="todos-only-narrow" />
      {onAddSubtask ? (
        <button type="button" role="menuitem" className="todos-row__menu-item todos-only-medium" onClick={choose(onAddSubtask)}>
          <IcSubtaskAdd size={15} />
          {t('Add sub-task')}
          <Key>A</Key>
        </button>
      ) : null}
      {onLinkNote ? (
        <button type="button" role="menuitem" className="todos-row__menu-item todos-only-medium" onClick={choose(onLinkNote)}>
          <IcFileText size={15} />
          {t('Link a note…')}
          <Key>L</Key>
        </button>
      ) : null}
      {onAddSubtask || onLinkNote ? <hr className="todos-only-medium" /> : null}
      {onLabels ? (
        <button type="button" role="menuitem" className="todos-row__menu-item" onClick={choose(onLabels)}>
          <IcTag size={15} />
          {t('Labels…')}
          <Key>T</Key>
        </button>
      ) : null}
      {!nested && groups.length > 1 ? (
        <>
          <button
            type="button"
            role="menuitem"
            className="todos-row__menu-item"
            aria-expanded={listsOpen}
            onClick={() => setListsOpen((o) => !o)}
          >
            <IcMoveTo size={15} />
            {t('Move to list')}
            <span className="todos-row__menu-key">{listName}</span>
          </button>
          {listsOpen
            ? groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={g.id === item.groupId}
                  className="todos-row__menu-item todos-row__menu-item--inner"
                  onClick={choose(() => {
                    if (g.id !== item.groupId) onMoveToList(g.id);
                  })}
                >
                  <span className="todos-row__menu-text">{g.name}</span>
                </button>
              ))
            : null}
        </>
      ) : null}
      {!archived && !hasSubtasks && actions?.onMoveUnder ? (
        <button type="button" role="menuitem" className="todos-row__menu-item" onClick={choose(() => actions.onMoveUnder!(item.id))}>
          <IcMoveUnder size={15} />
          {t('Move under…')}
        </button>
      ) : null}
      {!archived && !isSubtask && actions?.onAddExisting ? (
        <button type="button" role="menuitem" className="todos-row__menu-item" onClick={choose(() => actions.onAddExisting!(item.id))}>
          <IcSubtaskAdd size={15} />
          {t('Add existing tasks…')}
        </button>
      ) : null}
      {!archived && isSubtask && actions?.onMakeSeparate ? (
        <button type="button" role="menuitem" className="todos-row__menu-item" onClick={choose(() => actions.onMakeSeparate!(item.id))}>
          <IcMoveTo size={15} />
          {t('Make it a separate task')}
        </button>
      ) : null}
      {aiEnabled ? (
        <>
          <hr />
          <button type="button" role="menuitem" className="todos-row__menu-item" onClick={choose(onAskAI)}>
            <IcSparkles size={15} />
            {t('Ask AI')}
          </button>
          <button type="button" role="menuitem" className="todos-row__menu-item" onClick={choose(onBreakDown)}>
            <IcListTodo size={15} />
            {t('Break into steps')}
          </button>
        </>
      ) : null}
      <hr />
      <button type="button" role="menuitem" className="todos-row__menu-item" onClick={choose(onArchive)}>
        {archived ? <IcArchiveRestore size={15} /> : <IcArchive size={15} />}
        {archived ? tc('archive', 'Restore') : tc('action', 'Archive')}
      </button>
      <button
        type="button"
        role="menuitem"
        className={`todos-row__menu-item todos-row__menu-item--danger todos-only-narrow${confirmDelete ? ' todos-row__menu-item--armed' : ''}`}
        data-menu-delete
        onClick={onDelete}
      >
        <IcTrash size={15} />
        {confirmDelete ? t('Press again to delete') : t('Delete')}
        {confirmDelete ? null : <Key>Del</Key>}
      </button>
    </TodoMenu>
  );
}
