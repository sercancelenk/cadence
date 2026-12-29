import { RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IcBell, IcCalendar, IcChevronLeft, IcChevronRight, IcClock, IcX } from '../icons';
import type { ReminderRepeat } from '../../model';
import { cancelPendingReminderSlots } from '../../lib/reminderDelivery/cancelReminderSlots';
import { requestNotificationPermissionFromGesture } from '../../lib/reminderDelivery/notificationPermission';
import {
  buildReminderToggleOffPatch,
  buildReminderToggleOnPatch,
  buildScheduleClearPatch,
  buildScheduleDateTimePatch,
} from './schedulePopoverPatch';
import { displayLocale, t, tc } from '../../lib/i18n';

export type { ReminderRepeat };

export type SchedulePatch = {
  /** `null` clears, `undefined` leaves untouched. */
  dueAt?: string | null;
  remindAt?: string | null;
  remindRepeat?: ReminderRepeat | null;
};

type Props = {
  dueAt?: string;
  remindAt?: string;
  remindRepeat?: ReminderRepeat;
  /**
   * Called once for each user-driven mutation. Callers can patch the
   * model granularly — we avoid bundling state into a "commit on close"
   * flow because the surrounding context already debounces writes.
   */
  onPatch: (patch: SchedulePatch) => void;
  onClose: () => void;
  /**
   * Optional label rendered on the "primary" action button at the bottom.
   * Default: "Done".
   */
  doneLabel?: string;
  /**
   * Element the popover is anchored to (typically the trigger button).
   * Used for two things:
   *   1) Outside-click detection ignores this element so re-clicking the
   *      trigger toggles the popover cleanly (without "close then immediate
   *      reopen" flicker caused by the trigger's own onClick).
   *   2) Placement: if the popover would extend past the viewport bottom
   *      we flip it above the anchor instead.
   */
  anchorRef?: RefObject<HTMLElement | null>;
  /** Task/item id — used to cancel OS pending reminders before save debounce. */
  itemId?: string;
};

const WEEKDAY_LABELS = [t('Mo'), t('Tu'), t('We'), t('Th'), t('Fr'), t('Sa'), t('Su')];

const REPEAT_OPTIONS: { value: ReminderRepeat | ''; label: string }[] = [
  { value: '', label: t("Don't repeat") },
  { value: 'daily', label: t('Daily') },
  { value: 'weekly', label: t('Weekly') },
  { value: 'monthly', label: t('Monthly') },
];

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function isoFromDateAndTime(date: Date, hhmm: string): string {
  // hhmm = "HH:MM". Build a Date in *local* time to match user expectation
  // ("9am" should be 9am where they live, not UTC) and then serialize to
  // ISO for storage. This is the same pattern `fromLocalDatetimeValue`
  // uses elsewhere in the codebase.
  const [h, m] = hhmm.split(':').map((x) => parseInt(x, 10) || 0);
  const d = new Date(date);
  d.setHours(h, m, 0, 0);
  return d.toISOString();
}

function timeOf(iso?: string): string {
  if (!iso) return '09:00';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '09:00';
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function startOfDay(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function sameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function monthLabel(d: Date) {
  return d.toLocaleDateString(displayLocale(), { month: 'long', year: 'numeric' });
}

function isInFuture(when: Date, now: Date) {
  return when.getTime() > now.getTime();
}

const TIME_CHIP_OPTIONS = ['09:00', '12:00', '17:00'] as const;

export const QUICK_PRESET_DEFS: { key: string; label: string; getDate: (now: Date) => Date }[] = [
  {
    key: 'today-5pm',
    label: t('Today 5pm'),
    getDate: (now) => {
      const d = new Date(now);
      d.setHours(17, 0, 0, 0);
      return d;
    },
  },
  {
    key: 'tomorrow-9am',
    label: t('Tomorrow 9am'),
    getDate: (now) => {
      const d = new Date(now);
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
      return d;
    },
  },
  {
    key: 'in-3h',
    label: t('+3h'),
    getDate: (now) => new Date(now.getTime() + 3 * 60 * 60 * 1000),
  },
  {
    key: 'next-mon',
    label: t('Mon 9am'),
    getDate: (now) => {
      const d = new Date(now);
      const day = d.getDay();
      let offset = (1 + 7 - day) % 7;
      if (offset === 0) {
        d.setHours(9, 0, 0, 0);
        if (!isInFuture(d, now)) {
          d.setDate(d.getDate() + 7);
        }
        return d;
      }
      d.setDate(d.getDate() + offset);
      d.setHours(9, 0, 0, 0);
      return d;
    },
  },
];

/**
 * Build a 6×7 grid of dates anchored to the first Monday on/before the
 * 1st of `viewMonth`. We always emit 42 cells so the popover doesn't
 * jump in height when months span 4, 5, or 6 weeks. Leading / trailing
 * days from neighbour months are rendered dim.
 */
function buildMonthGrid(viewMonth: Date): { date: Date; inMonth: boolean }[] {
  const first = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), 1);
  // JS Date.getDay() returns 0=Sun..6=Sat. We want Monday-first, so map
  // to 0=Mon..6=Sun.
  const dow = (first.getDay() + 6) % 7;
  const start = new Date(first);
  start.setDate(first.getDate() - dow);
  const out: { date: Date; inMonth: boolean }[] = [];
  for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    out.push({ date: d, inMonth: d.getMonth() === viewMonth.getMonth() });
  }
  return out;
}

const VIEW_MARGIN = 12;
const TRIGGER_GAP = 6;

/** The part of the window `el` can be seen in. */
function visibleArea(el: HTMLElement) {
  const area = { top: 0, left: 0, bottom: window.innerHeight, right: window.innerWidth };
  for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(n);
    if (overflowX === 'visible' && overflowY === 'visible') continue;
    const r = n.getBoundingClientRect();
    area.top = Math.max(area.top, r.top);
    area.left = Math.max(area.left, r.left);
    area.bottom = Math.min(area.bottom, r.bottom);
    area.right = Math.min(area.right, r.right);
  }
  // The phone's tab bar lies over the end of the pane.
  const bar = document.querySelector('.mobile-tabbar')?.getBoundingClientRect();
  if (bar && bar.height > 0) area.bottom = Math.min(area.bottom, bar.top);
  return { top: area.top + VIEW_MARGIN, left: area.left + VIEW_MARGIN, bottom: area.bottom - VIEW_MARGIN, right: area.right - VIEW_MARGIN };
}

function placeSchedulePopover(el: HTMLElement, trigger: HTMLElement | null) {
  for (const prop of ['max-height', 'top', 'left', 'right']) el.style.removeProperty(prop);
  el.setAttribute('data-placement', 'below');
  // On a phone the style sheet docks it above the tab bar.
  if (getComputedStyle(el).position === 'fixed') return;
  const area = visibleArea(el);
  // Rects are in window pixels; styles inside the zoomed page (App & menus size) are not.
  const scale = el.offsetHeight > 0 ? el.getBoundingClientRect().height / el.offsetHeight : 1;
  el.style.maxHeight = `${Math.floor((area.bottom - area.top) / scale)}px`;
  const rect = el.getBoundingClientRect();
  const aside = rect.left < area.left ? area.left - rect.left : Math.min(0, area.right - rect.right);
  if (aside !== 0) {
    el.style.left = `${el.offsetLeft + aside / scale}px`;
    el.style.right = 'auto';
  }
  if (rect.bottom <= area.bottom) return;
  if (trigger && trigger.getBoundingClientRect().top - TRIGGER_GAP - rect.height >= area.top) {
    el.setAttribute('data-placement', 'above');
    return;
  }
  el.style.top = `${el.offsetTop - (rect.bottom - area.bottom) / scale}px`;
}

/**
 * Mini calendar + time + quick-preset + reminder controls. Rendered
 * inside an absolutely-positioned popover by the caller — this
 * component only owns the layout / interaction; the caller decides
 * positioning, escape-on-outside-click, etc.
 */
export function SchedulePopover({
  dueAt,
  remindAt,
  remindRepeat,
  onPatch,
  onClose,
  doneLabel = t('Done'),
  anchorRef,
  itemId,
}: Props) {
  const today = useMemo(() => startOfDay(new Date()), []);
  const initialSelected = useMemo(() => {
    if (dueAt) {
      const d = new Date(dueAt);
      if (!Number.isNaN(d.getTime())) return startOfDay(d);
    }
    return today;
  }, [dueAt, today]);

  const [selectedDate, setSelectedDate] = useState<Date>(initialSelected);
  const [viewMonth, setViewMonth] = useState<Date>(
    () => new Date(initialSelected.getFullYear(), initialSelected.getMonth(), 1),
  );
  const [time, setTime] = useState<string>(() => timeOf(dueAt));
  const [reminderOn, setReminderOn] = useState<boolean>(!!remindAt);
  const [repeat, setRepeat] = useState<ReminderRepeat | ''>(remindRepeat || '');

  const rootRef = useRef<HTMLDivElement | null>(null);
  // Latest `onClose` mirrored into a ref so the global listeners can stay
  // mounted across renders without re-installing every time the parent
  // re-renders with a fresh inline callback. (Avoids effect churn that
  // could subtly break the "wait one tick" guard below.)
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Close on outside click + Escape — the only two ways to dismiss the
  // popover so the user's intent stays obvious. `anchorRef` lets the
  // trigger element re-toggle the popover without our outside-click
  // immediately closing it first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!rootRef.current || !target) return;
      if (rootRef.current.contains(target)) return;
      if (anchorRef?.current && anchorRef.current.contains(target)) return;
      onCloseRef.current();
    };
    window.addEventListener('keydown', onKey);
    // Wait one tick so the click that *opened* the popover doesn't
    // immediately close it.
    const id = window.setTimeout(() => {
      window.addEventListener('pointerdown', onDown);
    }, 0);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
      window.clearTimeout(id);
    };
    // Intentionally an empty dep array: we never want to reinstall these
    // listeners just because the parent re-renders. `anchorRef` is a
    // stable ref object across renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Placement: below the trigger, above it when only there is room, and otherwise moved along until all of it is in view.
  // Its height changes with its content (the repeat row, the quick dates of the hour), so it is measured again then.
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const place = () => {
      // Measuring at full height would send a scrolled middle back to its top.
      const { scrollTop } = el;
      placeSchedulePopover(el, anchorRef?.current ?? null);
      el.scrollTop = scrollTop;
    };
    place();
    window.addEventListener('resize', place);
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    sized?.observe(el);
    return () => {
      window.removeEventListener('resize', place);
      sized?.disconnect();
    };
  }, [anchorRef]);

  const grid = useMemo(() => buildMonthGrid(viewMonth), [viewMonth]);
  const now = new Date();
  const visibleQuickPresets = QUICK_PRESET_DEFS.filter((p) => isInFuture(p.getDate(now), now));
  const visibleTimeChips = TIME_CHIP_OPTIONS.filter((chip) => {
    if (!sameDay(selectedDate, today)) return true;
    return isInFuture(new Date(isoFromDateAndTime(selectedDate, chip)), now);
  });

  const commitDateTime = (date: Date, hhmm: string) => {
    const iso = isoFromDateAndTime(date, hhmm);
    onPatch(buildScheduleDateTimePatch(iso, reminderOn));
  };

  const commitDate = (date: Date) => {
    setSelectedDate(date);
    commitDateTime(date, time);
  };

  const handleTimeChange = (hhmm: string) => {
    setTime(hhmm);
    // Commit immediately on every time change. `selectedDate` is always
    // populated (defaults to today on mount), so we never produce a
    // nonsensical timestamp.
    commitDateTime(selectedDate, hhmm);
  };

  const toggleReminder = () => {
    const next = !reminderOn;
    setReminderOn(next);
    if (next) {
      // This click is the user gesture the browser permission prompt needs (Safari requires one).
      void requestNotificationPermissionFromGesture();
      const iso = dueAt || isoFromDateAndTime(selectedDate, time);
      onPatch(buildReminderToggleOnPatch(iso, !!dueAt));
    } else {
      cancelPendingReminderSlots(itemId);
      onPatch(buildReminderToggleOffPatch());
      setRepeat('');
    }
  };

  const handleRepeatChange = (next: ReminderRepeat | '') => {
    setRepeat(next);
    onPatch({ remindRepeat: next || null });
  };

  const goPrevMonth = () =>
    setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1));
  const goNextMonth = () =>
    setViewMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1));

  const clearAll = () => {
    if (remindAt || reminderOn) cancelPendingReminderSlots(itemId);
    onPatch(buildScheduleClearPatch());
    setReminderOn(false);
    setRepeat('');
  };

  const applyPreset = (when: Date) => {
    const day = startOfDay(when);
    const hhmm = `${pad2(when.getHours())}:${pad2(when.getMinutes())}`;
    setSelectedDate(day);
    setViewMonth(new Date(when.getFullYear(), when.getMonth(), 1));
    setTime(hhmm);
    commitDateTime(day, hhmm);
  };

  return (
    <div
      ref={rootRef}
      className="sched-pop"
      role="dialog"
      aria-label={tc('dateTime', 'Schedule')}
    >
      <div className="sched-pop__header">
        <button
          type="button"
          className="sched-pop__nav"
          onClick={goPrevMonth}
          aria-label={t('Previous month')}
          title={t('Previous month')}
        >
          <IcChevronLeft size={16} />
        </button>
        <div className="sched-pop__month">{monthLabel(viewMonth)}</div>
        <button
          type="button"
          className="sched-pop__nav"
          onClick={goNextMonth}
          aria-label={t('Next month')}
          title={t('Next month')}
        >
          <IcChevronRight size={16} />
        </button>
        <button
          type="button"
          className="sched-pop__close"
          onClick={onClose}
          aria-label={t('Close')}
          title={t('Close')}
        >
          <IcX size={14} />
        </button>
      </div>

      <div className="sched-pop__weekdays">
        {WEEKDAY_LABELS.map((w) => (
          <div key={w} className="sched-pop__weekday">
            {w}
          </div>
        ))}
      </div>

      <div className="sched-pop__grid">
        {grid.map(({ date, inMonth }, i) => {
          const isToday = sameDay(date, today);
          const isSelected = sameDay(date, selectedDate);
          const cls = [
            'sched-pop__day',
            inMonth ? '' : 'sched-pop__day--dim',
            isToday ? 'sched-pop__day--today' : '',
            isSelected ? 'sched-pop__day--selected' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={i}
              type="button"
              className={cls}
              onClick={() => commitDate(date)}
              aria-label={date.toLocaleDateString(displayLocale(), {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
                year: 'numeric',
              })}
            >
              {date.getDate()}
            </button>
          );
        })}
      </div>

      <div className="sched-pop__time-row">
        <span className="sched-pop__time-ic" aria-hidden>
          <IcClock size={14} />
        </span>
        <input
          type="time"
          className="sched-pop__time-input"
          value={time}
          onChange={(e) => handleTimeChange(e.target.value)}
          aria-label={tc('clock', 'Time')}
        />
        {visibleTimeChips.length > 0 ? (
          <div className="sched-pop__time-chips" role="group" aria-label={t('Quick time')}>
            {visibleTimeChips.map((chip) => (
              <button
                key={chip}
                type="button"
                className={`sched-pop__chip${time === chip ? ' sched-pop__chip--active' : ''}`}
                onClick={() => handleTimeChange(chip)}
              >
                {chip}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {visibleQuickPresets.length > 0 ? (
        <div className="sched-pop__presets" role="group" aria-label={t('Quick presets')}>
          {visibleQuickPresets.map((p) => (
            <button
              key={p.key}
              type="button"
              className="sched-pop__preset"
              onClick={() => applyPreset(p.getDate(now))}
            >
              {p.label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="sched-pop__reminder">
        <button
          type="button"
          className={`sched-pop__remind-toggle${reminderOn ? ' sched-pop__remind-toggle--on' : ''}`}
          onClick={toggleReminder}
          aria-pressed={reminderOn}
        >
          <IcBell size={14} />
          <span>{reminderOn ? t('Remind me') : t('Set reminder')}</span>
        </button>
        {reminderOn ? (
          <label className="sched-pop__repeat">
            <span className="muted small">{t('Repeat')}</span>
            <select
              className="select select--compact"
              value={repeat}
              onChange={(e) => handleRepeatChange(e.target.value as ReminderRepeat | '')}
            >
              {REPEAT_OPTIONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      <div className="sched-pop__footer">
        {dueAt || remindAt ? (
          <button type="button" className="sched-pop__clear" onClick={clearAll}>
            {t('Clear')}
          </button>
        ) : (
          <span />
        )}
        <div className="sched-pop__footer-meta">
          {dueAt ? (
            <span className="muted small">
              <IcCalendar size={12} />{' '}
              {new Date(dueAt).toLocaleString(displayLocale(), {
                day: 'numeric',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          ) : (
            <span className="muted small">{t('Pick a date')}</span>
          )}
        </div>
        <button type="button" className="btn btn--primary btn--compact" onClick={onClose}>
          {doneLabel}
        </button>
      </div>
    </div>
  );
}
