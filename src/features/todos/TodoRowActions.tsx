import { rawValueText } from '../../lib/rawValueText';
import { useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import {
  IcArchiveRestore,
  IcFileText,
  IcFlag,
  IcHalfCircle,
  IcMoreHorizontal,
  IcPencil,
  IcSubtaskAdd,
  IcTrash,
} from '../../components/icons';
import { TODO_STATUS_OPTIONS, type TodoItem } from '../../model';
import { t, tc } from '../../lib/i18n';
import { isShown } from './TodoMenu';

/** Which menu of a row is open, and where it hangs: on the actions or on the value shown on the second line. */
export type RowMenuState = { kind: 'priority' | 'status' | 'more'; at: 'bar' | 'meta'; focus?: string } | null;

const BUTTONS = '[data-row-action]';

/** A touch screen shows only ⋯. */
const entryButton = () => (window.matchMedia?.('(hover: none)').matches ? 'more' : 'edit');

/** The buttons of the group that are drawn now, the date at the end included. */
export function rowActionButtons(row: HTMLElement | null): HTMLElement[] {
  return Array.from(row?.querySelectorAll<HTMLElement>(BUTTONS) ?? []).filter((el) => isShown(el, row));
}

/**
 * The actions of a row, on the title's line next to the date. One stop for Tab: ← → move inside, Escape and ← from
 * the first go back to the title. What does not fit the width is hidden by todos.css and stands in ⋯.
 */
export function TodoRowActions({
  item,
  rowRef,
  menu,
  scheduleOpen,
  confirmDelete,
  onMenu,
  onEdit,
  onAddSubtask,
  onLinkNote,
  onRestore,
  onDelete,
  onDeleteBlur,
  onShortcut,
  focusTitle,
  children,
  menuContent,
}: {
  item: TodoItem;
  rowRef: RefObject<HTMLElement | null>;
  menu: RowMenuState;
  scheduleOpen: boolean;
  confirmDelete: boolean;
  onMenu: (kind: 'priority' | 'status' | 'more') => void;
  onEdit: () => void;
  onAddSubtask?: () => void;
  onLinkNote?: () => void;
  onRestore?: () => void;
  onDelete: () => void;
  onDeleteBlur: () => void;
  onShortcut: (e: KeyboardEvent) => void;
  focusTitle: () => void;
  /** The date, last in the group. */
  children: (rove: { tabIndex: number; onFocus: () => void }) => ReactNode;
  menuContent: ReactNode;
}) {
  // Tab enters at the first button; arrows move the stop along until focus leaves the group. It is not remembered: the
  // button could be hidden at the next width.
  const [last, setLast] = useState(entryButton);
  const status = TODO_STATUS_OPTIONS.find((o) => o.value === item.status)?.label ?? t('To do');
  const rove = (id: string) => ({ tabIndex: last === id ? 0 : -1, onFocus: () => setLast(id) });
  const inBar = (kind: 'priority' | 'status' | 'more') => menu?.kind === kind && menu.at === 'bar';

  const onKeyDown = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    // A held Enter or Space clicks a button again and again; the second click of a delete has to be meant.
    if (e.repeat && (e.key === 'Enter' || e.key === ' ') && target.closest('button')) e.preventDefault();
    if (e.defaultPrevented || !target.matches(BUTTONS)) return;
    const all = rowActionButtons(rowRef.current);
    const at = all.indexOf(target);
    let next: HTMLElement | undefined;
    if (e.key === 'ArrowRight') next = all[at + 1];
    else if (e.key === 'ArrowLeft') next = all[at - 1];
    else if (e.key === 'Home') next = all[0];
    else if (e.key === 'End') next = all[all.length - 1];
    else if (e.key !== 'Escape') {
      onShortcut(e);
      return;
    }
    e.preventDefault();
    if (next) next.focus();
    else if (e.key === 'ArrowLeft' || e.key === 'Escape') {
      if (e.key === 'Escape' && scheduleOpen) return;
      focusTitle();
    }
  };

  const menuButton = (kind: 'priority' | 'status' | 'more', icon: ReactNode, name: string, title: string, key?: string, tone = '') => (
    <button
      type="button"
      data-row-action={kind}
      className={`todos-row__icon-btn${tone}`}
      aria-haspopup="menu"
      aria-expanded={inBar(kind)}
      aria-label={name}
      aria-keyshortcuts={key}
      title={title}
      {...rove(kind)}
      onClick={() => onMenu(kind)}
    >
      {icon}
    </button>
  );

  return (
    <div
      className={`todos-row__when${item.dueAt || scheduleOpen ? '' : ' todos-row__when--unset'}`}
      role="toolbar"
      aria-label={t('Actions for {title}', { title: item.title })}
      onKeyDown={onKeyDown}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setLast(entryButton());
      }}
    >
      <div className="todos-row__toolbar">
        {onRestore ? (
          <button
            type="button"
            data-row-action="edit"
            className="todos-row__icon-btn todos-row__action-edit"
            aria-label={tc('archive', 'Restore {title}', { title: item.title })}
            title={t('Restore to active list')}
            {...rove('edit')}
            onClick={onRestore}
          >
            <IcArchiveRestore size={15} />
          </button>
        ) : (
          <button
            type="button"
            data-row-action="edit"
            className="todos-row__icon-btn todos-row__action-edit"
            aria-label={t('Edit {title}', { title: item.title })}
            aria-keyshortcuts="E F2"
            title={t('Edit (E)')}
            {...rove('edit')}
            onClick={onEdit}
          >
            <IcPencil size={15} />
          </button>
        )}
        {onRestore ? null : (
          <>
            <span className="todos-row__sep todos-row__action-medium" aria-hidden />
            <span className="todos-row__menu-wrap todos-row__action-medium">
              {menuButton(
                'priority',
                <IcFlag size={15} />,
                item.priority ? t('Priority: {priority}', { priority: rawValueText(item.priority) }) : t('Priority'),
                t('Priority (P)'),
                'P',
                item.priority ? ` todos-row__icon-btn--${item.priority}` : '',
              )}
              {inBar('priority') ? menuContent : null}
            </span>
            <span className="todos-row__menu-wrap todos-row__action-medium">
              {menuButton('status', <IcHalfCircle size={15} />, t('Status: {status}', { status }), t('Status (S)'), 'S')}
              {inBar('status') ? menuContent : null}
            </span>
            {onAddSubtask || onLinkNote ? <span className="todos-row__sep todos-row__action-wide" aria-hidden /> : null}
            {onAddSubtask ? (
              <button
                type="button"
                data-row-action="subtask"
                className="todos-row__icon-btn todos-row__action-wide"
                aria-label={t('Add sub-task')}
                aria-keyshortcuts="A"
                title={t('Add sub-task (A)')}
                {...rove('subtask')}
                onClick={onAddSubtask}
              >
                <IcSubtaskAdd size={15} />
              </button>
            ) : null}
            {onLinkNote ? (
              <button
                type="button"
                data-row-action="note"
                className="todos-row__icon-btn todos-row__action-wide"
                aria-label={t('Link a note')}
                aria-keyshortcuts="L"
                title={t('Link a note (L)')}
                {...rove('note')}
                onClick={onLinkNote}
              >
                <IcFileText size={15} />
              </button>
            ) : null}
          </>
        )}
        <span className="todos-row__sep todos-row__action-medium" aria-hidden />
        <span className="todos-row__menu-wrap todos-row__action-more">
          {menuButton('more', <IcMoreHorizontal size={16} />, t('More actions for {title}', { title: item.title }), t('More'))}
          {inBar('more') ? menuContent : null}
        </span>
        <button
          type="button"
          data-row-action="delete"
          className={`todos-row__icon-btn todos-row__icon-btn--delete todos-row__action-medium`}
          title={confirmDelete ? t('Click again to confirm delete') : t('Delete (Del)')}
          aria-label={confirmDelete ? t('Click again to confirm delete') : t('Delete')}
          aria-keyshortcuts="Delete"
          tabIndex={last === 'delete' ? 0 : -1}
          onFocus={() => setLast('delete')}
          onClick={onDelete}
          onBlur={onDeleteBlur}
        >
          <IcTrash size={15} />
          {confirmDelete ? <span className="todos-row__icon-btn-label">{t('Sure?')}</span> : null}
        </button>
      </div>
      {children(rove('date'))}
    </div>
  );
}
