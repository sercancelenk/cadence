import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

/** Whether `el` is drawn: neither it nor a parent inside `root` is switched off by the list's width or a touch screen. */
export function isShown(el: Element, root: Element | null): boolean {
  for (let n: Element | null = el; n && n !== root; n = n.parentElement) {
    if (getComputedStyle(n).display === 'none') return false;
  }
  return true;
}

const ITEMS = '[role="menuitem"], [role="menuitemradio"]';
const MARGIN = 8;

/**
 * A small menu below its opener (above it when the window ends there). It opens with focus on the checked item or on
 * `focus`; ↑ ↓ go from line to line (a line of chips is one stop, ← → move inside it), a letter jumps, Escape and Tab
 * close. The caller renders it inside a `position: relative` element together with the opener.
 */
export function TodoMenu({
  label,
  onClose,
  className = '',
  focus,
  children,
}: {
  label: string;
  /** `restoreFocus`: closed from the keyboard, so focus goes back where it was. */
  onClose: (restoreFocus: boolean) => void;
  className?: string;
  /** Selector of the item (or the line of chips) that gets focus first. */
  focus?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [flip, setFlip] = useState({ up: false, side: '' });

  const items = () => Array.from(root.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []).filter((el) => isShown(el, root.current));

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const opener = el.parentElement?.getBoundingClientRect();
    const up = r.bottom > window.innerHeight - MARGIN && !!opener && opener.top - r.height - MARGIN > 0;
    const side = r.left < MARGIN ? 'start' : r.right > window.innerWidth - MARGIN ? 'end' : '';
    setFlip({ up, side });
  }, []);

  useEffect(() => {
    const all = items();
    const wanted = focus ? root.current?.querySelector<HTMLElement>(focus) : null;
    const scope = wanted && !wanted.matches(ITEMS) ? all.filter((el) => wanted.contains(el)) : all;
    const first =
      wanted && all.includes(wanted) ? wanted : (scope.find((el) => el.getAttribute('aria-checked') === 'true') ?? scope[0]);
    // A chip that is checked in another line is not where a menu without a `focus` starts.
    ((focus || !first?.closest('.todos-row__chips') ? first : undefined) ?? all[0])?.focus({ preventScroll: true });
    const onDown = (e: MouseEvent) => {
      const opener = root.current?.parentElement;
      if (opener && !opener.contains(e.target as Node)) close.current(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it opens
  }, []);

  const onKeyDown = (e: KeyboardEvent) => {
    // The row's keys stay quiet while a menu is open; the app's own (⌘K, ⌘S) go through.
    if (e.metaKey || e.ctrlKey) return;
    e.stopPropagation();
    // A held Enter would click again and again: "Press again to delete" has to be a second press.
    if (e.repeat && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      return;
    }
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      close.current(true);
      return;
    }
    const all = items();
    const active = document.activeElement as HTMLElement;
    const lineOf = (el: HTMLElement) => el.closest<HTMLElement>('.todos-row__chips') ?? el;
    const lines = [...new Set(all.map(lineOf))];
    const enter = (line: HTMLElement | undefined) => {
      const inside = all.filter((el) => lineOf(el) === line);
      (inside.find((el) => el.getAttribute('aria-checked') === 'true') ?? inside[0])?.focus();
    };
    const at = lines.indexOf(lineOf(active));
    const chips = all.filter((el) => lineOf(el) === lineOf(active));
    const step = (list: HTMLElement[], by: number) => list[(list.indexOf(active) + by + list.length) % list.length];
    if (e.key === 'ArrowDown') enter(lines[(at + 1) % lines.length]);
    else if (e.key === 'ArrowUp') enter(lines[(at - 1 + lines.length) % lines.length]);
    else if (e.key === 'Home') enter(lines[0]);
    else if (e.key === 'End') enter(lines[lines.length - 1]);
    else if (e.key === 'ArrowRight' && chips.length > 1) step(chips, 1)?.focus();
    else if (e.key === 'ArrowLeft' && chips.length > 1) step(chips, -1)?.focus();
    else if (e.key.length === 1 && e.key !== ' ' && !e.altKey) {
      const from = all.indexOf(active) + 1;
      const letter = e.key.toLowerCase();
      [...all.slice(from), ...all.slice(0, from)].find((el) => el.textContent?.trim().toLowerCase().startsWith(letter))?.focus();
    } else return;
    e.preventDefault();
  };

  return (
    <div
      ref={root}
      className={`todos-row__menu${flip.up ? ' todos-row__menu--up' : ''}${flip.side ? ` todos-row__menu--${flip.side}` : ''}${className ? ` ${className}` : ''}`}
      role="menu"
      aria-label={label}
      onKeyDown={onKeyDown}
    >
      {children}
    </div>
  );
}
