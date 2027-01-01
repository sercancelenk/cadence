import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { IcCheck, IcEyeOff, IcPlus, IcTag } from '../../components/icons';
import { foldForSearch } from '../../lib/commandPaletteSearch';
import { cleanLabelName, findLabelByName, labelTone, LABEL_NAME_MAX, type Label } from '../../model';
import { t } from '../../lib/i18n';
import type { LabelMatch } from './labelFilterModel';
import { LabelDot } from './LabelChip';
import { pickerView, placePicker, PICKER_MAX_HEIGHT, type PickerAnchor, type PickerPlace } from './placePicker';

export type LabelPickerProps = {
  /** What it hangs on: an element, or a point (a context menu). A press on a button that opened it is left to that button. */
  anchor: RefObject<HTMLElement | null> | { x: number; y: number };
  /** Every label, in the order they are shown. */
  labels: readonly Label[];
  /** 'mixed': some of the records have it. */
  stateOf: (id: string) => boolean | 'mixed';
  onToggle: (id: string, on: boolean) => void;
  /** Whether it was made. Left out where only labels that are there make sense (a filter). */
  onCreate?: (name: string) => boolean;
  onManage?: () => void;
  /** `restoreFocus`: closed from the keyboard. */
  onClose: (restoreFocus: boolean) => void;
  title: string;
  /**
   * Only where the picker narrows a list: each row also says "does not have" (Shift+Enter, or its own button), and with
   * `match` the choice between all and any of the picked labels shows.
   */
  filter?: {
    excluded: (id: string) => boolean;
    onExclude: (id: string, on: boolean) => void;
    /** Left out while it means nothing (fewer than two labels picked). */
    match?: { value: LabelMatch; onChange: (match: LabelMatch) => void };
  };
};

const isPoint = (a: LabelPickerProps['anchor']): a is { x: number; y: number } => 'x' in a;

/**
 * Search, tick and make labels in one small panel. Focus stays in the search field: ↑ ↓ choose, Enter ticks and leaves the
 * panel open, Tab goes to *Manage labels* and then closes, Escape closes. It hangs on `document.body`, so no list or card cuts it off.
 */
export function LabelPicker({ anchor, labels, stateOf, onToggle, onCreate, onManage, onClose, title, filter }: LabelPickerProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [made, setMade] = useState('');
  const [place, setPlace] = useState<PickerPlace | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const hintId = useId();
  const close = useRef(onClose);
  close.current = onClose;
  const at = useRef(anchor);
  at.current = anchor;
  /** Kept when the opener goes away (its row left the list), so the panel does not jump to a corner. */
  const last = useRef<PickerAnchor | null>(null);
  const manageButton = useRef<HTMLButtonElement>(null);
  /** Where the mouse was: rows that scroll under a mouse that rests are not chosen by it. */
  const mouse = useRef('');

  const found = useMemo(() => {
    const q = foldForSearch(query.trim());
    if (!q) return labels;
    // The one that is called just this comes first, so Enter takes it.
    const exact = findLabelByName(labels, query);
    const rest = labels.filter((l) => l !== exact && foldForSearch(l.name).includes(q));
    return exact ? [exact, ...rest] : rest;
  }, [labels, query]);
  const newName = onCreate ? cleanLabelName(query) : '';
  const canCreate = newName !== '' && !findLabelByName(labels, newName);
  const count = found.length + (canCreate ? 1 : 0);
  const current = Math.min(active, Math.max(0, count - 1));

  useLayoutEffect(() => {
    const put = () => {
      const el = panel.current;
      if (!el) return;
      const a = at.current;
      if (isPoint(a)) last.current = { left: a.x, top: a.y, bottom: a.y };
      else if (a.current?.isConnected) last.current = a.current.getBoundingClientRect();
      if (!last.current) last.current = { left: 0, top: 0, bottom: 0 };
      // The height it wants, not the one the last place allowed.
      const before = el.style.maxHeight;
      el.style.maxHeight = `${PICKER_MAX_HEIGHT}px`;
      const size = { width: el.offsetWidth, height: el.offsetHeight };
      el.style.maxHeight = before;
      setPlace(placePicker(last.current, size, pickerView()));
    };
    put();
    const onScroll = (e: Event) => {
      if (!panel.current?.contains(e.target as Node)) put();
    };
    window.addEventListener('resize', put);
    window.visualViewport?.addEventListener('resize', put);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', put);
      window.visualViewport?.removeEventListener('resize', put);
      window.removeEventListener('scroll', onScroll, true);
    };
    // Again when the list grows or shrinks: the room was measured for the rows of then.
  }, [count, !!filter?.match]);

  const placed = place !== null;
  useEffect(() => {
    if (placed) input.current?.focus({ preventScroll: true });
  }, [placed]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      const a = at.current;
      if (panel.current?.contains(target) || (!isPoint(a) && a.current?.hasAttribute('aria-haspopup') && a.current.contains(target))) return;
      close.current(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, []);

  useEffect(() => {
    panel.current?.querySelector('[data-active]')?.scrollIntoView?.({ block: 'nearest' });
  }, [current, placed]);

  const create = () => {
    setMade(onCreate?.(newName) ? newName : '');
    setQuery('');
    setActive(0);
    input.current?.focus({ preventScroll: true });
  };
  const run = (index: number) => {
    const label = found[index];
    if (label) onToggle(label.id, stateOf(label.id) !== true);
    else if (canCreate) create();
  };
  const runExclude = (index: number) => {
    const label = found[index];
    if (label && filter) filter.onExclude(label.id, !filter.excluded(label.id));
  };
  /** Tab goes through the search field, the all/any choice and *Manage labels*, then closes; Shift+Tab goes back the same way. */
  const focusables = () =>
    [input.current, ...Array.from(panel.current?.querySelectorAll<HTMLElement>('.label-picker__match-btn') ?? []), manageButton.current].filter(
      (el): el is HTMLElement => !!el,
    );

  const onKeyDown = (e: KeyboardEvent) => {
    // The row or list this hangs on has keys of its own; the app's own (⌘K, ⌘S) go through.
    if (e.metaKey || e.ctrlKey) {
      // The palette opens over the page, not under this.
      if (e.key.toLowerCase() === 'k') close.current(false);
      return;
    }
    e.stopPropagation();
    if (e.nativeEvent.isComposing) return;
    const chain = focusables();
    const here = chain.indexOf(e.target as HTMLElement);
    const next = here === -1 ? undefined : chain[here + (e.shiftKey ? -1 : 1)];
    if (e.key === 'Tab' && next) {
      e.preventDefault();
      next.focus();
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      close.current(true);
    } else if (e.target !== input.current) {
      return;
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (count) setActive((current + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      if (e.shiftKey && filter) runExclude(current);
      else run(current);
    }
  };

  const option = (index: number) => ({
    id: `${listId}-${index}`,
    role: 'option',
    'data-active': index === current ? '' : undefined,
    // Focus stays in the field.
    onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
    onMouseMove: (e: React.MouseEvent) => {
      const now = `${e.clientX},${e.clientY}`;
      if (now === mouse.current) return;
      mouse.current = now;
      setActive(index);
    },
    onClick: () => run(index),
  });

  return createPortal(
    <div
      ref={panel}
      className="label-picker"
      role="dialog"
      aria-label={title}
      style={place ?? { left: 0, top: 0, visibility: 'hidden' }}
      onKeyDown={onKeyDown}
      // React events reach the row through the portal: a press here must not start a drag or open the row there.
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <input
        ref={input}
        className="label-picker__search"
        type="text"
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-activedescendant={count ? `${listId}-${current}` : undefined}
        aria-describedby={filter && found.length > 0 ? hintId : undefined}
        aria-label={onCreate ? t('Find a label or type a new name') : t('Find a label')}
        placeholder={onCreate ? t('Find a label or type a new name…') : t('Find a label…')}
        autoComplete="off"
        spellCheck={false}
        maxLength={LABEL_NAME_MAX * 2}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          setMade('');
        }}
      />
      {filter?.match ? (
        <div className="label-picker__match" role="group" aria-label={t('Labels to match')}>
          {(['all', 'any'] as const).map((m) => (
            <button
              key={m}
              type="button"
              className="label-picker__match-btn"
              aria-pressed={filter.match!.value === m}
              onClick={() => filter.match!.onChange(m)}
            >
              {m === 'all' ? t('All of them') : t('Any of them')}
            </button>
          ))}
        </div>
      ) : null}
      <ul id={listId} className="label-picker__list" role="listbox" aria-multiselectable aria-label={t('Labels')}>
        {found.map((l, i) => {
          const on = stateOf(l.id);
          if (filter) {
            const off = filter.excluded(l.id);
            const row = option(i);
            return (
              <li key={l.id} role="none" className={`label-picker__row${off ? ' label-picker__row--excluded' : ''}`}>
                <div
                  {...row}
                  aria-selected={on === true}
                  aria-checked={on}
                  className={`label-picker__item${i === current ? ' label-picker__item--active' : ''}`}
                  data-label-tone={labelTone(l.color)}
                  title={l.name}
                >
                  <LabelDot color={l.color} />
                  <span className="label-picker__name">{l.name}</span>
                  {off ? <span className="sr-only">{t('(excluded)')}</span> : null}
                  <span className="label-picker__check" aria-hidden>
                    {on === true ? <IcCheck size={14} strokeWidth={2.6} /> : null}
                  </span>
                </div>
                <div
                  id={`${listId}-${i}-not`}
                  role="option"
                  aria-selected={off}
                  aria-label={t('Without “{name}”', { name: l.name })}
                  title={t('Without “{name}”', { name: l.name })}
                  className={`label-picker__exclude${off ? ' label-picker__exclude--on' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={row.onMouseMove}
                  onClick={() => runExclude(i)}
                >
                  <IcEyeOff size={14} />
                </div>
              </li>
            );
          }
          return (
            <li
              key={l.id}
              {...option(i)}
              aria-selected={on === true}
              aria-checked={on}
              className={`label-picker__item${i === current ? ' label-picker__item--active' : ''}`}
              data-label-tone={labelTone(l.color)}
              title={l.name}
            >
              <LabelDot color={l.color} />
              <span className="label-picker__name">{l.name}</span>
              <span className="label-picker__check" aria-hidden>
                {on === true ? <IcCheck size={14} strokeWidth={2.6} /> : on === 'mixed' ? '–' : null}
              </span>
            </li>
          );
        })}
        {canCreate ? (
          <li {...option(found.length)} aria-selected={false} className={`label-picker__item${current === found.length ? ' label-picker__item--active' : ''}`}>
            <span className="label-picker__plus" aria-hidden>
              <IcPlus size={13} strokeWidth={2.5} />
            </span>
            <span className="label-picker__name">{t('Create “{name}”', { name: newName })}</span>
          </li>
        ) : null}
      </ul>
      <span className="sr-only" role="status">
        {made ? t('“{name}” is made and added.', { name: made }) : ''}
      </span>
      {filter && found.length > 0 ? (
        <p id={hintId} className="label-picker__hint">
          {t('Shift+Enter or the eye: hide what has the label')}
        </p>
      ) : null}
      {count === 0 ? (
        <p className="label-picker__empty" role="status">{labels.length === 0 ? t('No labels yet. Type a name to make the first one.') : t('No label with that name.')}</p>
      ) : null}
      {onManage ? (
        <div className="label-picker__foot">
          <button ref={manageButton} type="button" className="label-picker__item label-picker__manage" onClick={onManage}>
            <IcTag size={14} />
            <span className="label-picker__name">{t('Manage labels')}</span>
          </button>
        </div>
      ) : null}
    </div>,
    document.body,
  );
}
