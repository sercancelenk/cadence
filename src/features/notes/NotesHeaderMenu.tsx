import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { NotesIconButton } from './NotesIconButton';

export type NotesHeaderMenuItem = {
  id: string;
  label: string;
  onSelect: () => void;
  /** Only for `radio` menus: marks the current choice. */
  checked?: boolean;
  /** Longer explanation shown as the native tooltip of the item. */
  title?: string;
  /** Destructive action: danger colour. */
  danger?: boolean;
  /** Draw a separator above this item. */
  separatorBefore?: boolean;
};

export type NotesHeaderMenuProps = {
  /** Accessible name of the trigger button. */
  label: string;
  tooltip?: string;
  icon: ReactNode;
  items: NotesHeaderMenuItem[];
  /** Items are mutually exclusive choices (`menuitemradio` + `aria-checked`). */
  radio?: boolean;
  variant?: 'ghost' | 'primary';
  circle?: boolean;
  /** Lets the header keep its hover-revealed actions visible while a menu is open. */
  onOpenChange?: (open: boolean) => void;
};

const VIEWPORT_MARGIN = 8;

/**
 * Icon button + small popup menu. The panel is portaled to `document.body`
 * and positioned with `fixed`, because the sidebar clips overflow. Reuses the
 * `.notes-context-menu` look so every Notes menu matches.
 */
export function NotesHeaderMenu({
  label,
  tooltip,
  icon,
  items,
  radio = false,
  variant,
  circle,
  onOpenChange,
}: NotesHeaderMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  // What the parent was last told, updated synchronously so two closes in the
  // same tick (e.g. a resize and a scroll) report `false` only once.
  const reportedOpenRef = useRef(false);
  // Set once the menu has moved focus into the panel for the current opening.
  const focusedOnOpenRef = useRef(false);

  const setOpenState = useCallback(
    (next: boolean) => {
      setOpen(next);
      if (!next) {
        setPosition(null);
        focusedOnOpenRef.current = false;
      }
      if (reportedOpenRef.current !== next) {
        reportedOpenRef.current = next;
        onOpenChange?.(next);
      }
    },
    [onOpenChange],
  );

  // If the menu unmounts while open (e.g. the view switches), release the header.
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  useEffect(
    () => () => {
      if (reportedOpenRef.current) {
        reportedOpenRef.current = false;
        onOpenChangeRef.current?.(false);
      }
    },
    [],
  );

  const close = useCallback(
    (returnFocus: boolean) => {
      setOpenState(false);
      if (returnFocus) triggerRef.current?.focus();
    },
    [setOpenState],
  );

  // Anchor the panel under the trigger, right-aligned, clamped to the viewport.
  useLayoutEffect(() => {
    if (!open) return;
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    const t = trigger.getBoundingClientRect();
    const w = panel.offsetWidth;
    const h = panel.offsetHeight;
    let left = t.right - w;
    left = Math.min(left, window.innerWidth - w - VIEWPORT_MARGIN);
    left = Math.max(VIEWPORT_MARGIN, left);
    let top = t.bottom + 6;
    if (top + h > window.innerHeight - VIEWPORT_MARGIN) {
      top = Math.max(VIEWPORT_MARGIN, t.top - h - 6);
    }
    setPosition({ left, top });
  }, [open, items.length]);

  // Focus the current (or first) item once the panel is positioned. Not on
  // the first commit: the panel is `visibility: hidden` until `position` is
  // set, and a browser refuses focus on a hidden element, which would leave
  // focus on the trigger (no arrow keys, no Escape).
  useEffect(() => {
    if (!open || !position || focusedOnOpenRef.current) return;
    const els = panelRef.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]');
    if (!els || els.length === 0) return;
    focusedOnOpenRef.current = true;
    const checked = Array.from(els).find((el) => el.getAttribute('aria-checked') === 'true');
    (checked ?? els[0]).focus();
  }, [open, position]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    const onScroll = (e: Event) => {
      if (panelRef.current?.contains(e.target as Node)) return;
      close(false);
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('scroll', onScroll, true);
    const onResize = () => close(false);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, close]);

  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const els = Array.from(
      panelRef.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]') ?? [],
    );
    const idx = els.findIndex((el) => el === document.activeElement);
    const focusAt = (i: number) => {
      e.preventDefault();
      els[(i + els.length) % els.length]?.focus();
    };
    switch (e.key) {
      case 'ArrowDown':
        focusAt(idx + 1);
        break;
      case 'ArrowUp':
        focusAt(idx < 0 ? els.length - 1 : idx - 1);
        break;
      case 'Home':
        focusAt(0);
        break;
      case 'End':
        focusAt(els.length - 1);
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        close(true);
        break;
      case 'Tab':
        // Put focus back on the trigger before the browser's default Tab
        // runs, so Tab / Shift+Tab continue from the header instead of from
        // the end of <body> where the panel is portaled.
        close(true);
        break;
    }
  };

  const onTriggerKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'ArrowDown' && !open) {
      e.preventDefault();
      setOpenState(true);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      close(true);
    }
  };

  const itemRole = radio ? 'menuitemradio' : 'menuitem';

  return (
    <span className="notes-header-menu" onKeyDown={onTriggerKeyDown}>
      <NotesIconButton
        buttonRef={triggerRef}
        label={label}
        tooltip={tooltip}
        variant={variant}
        circle={circle}
        ariaHasPopup="menu"
        ariaExpanded={open}
        onClick={() => (open ? close(false) : setOpenState(true))}
      >
        {icon}
      </NotesIconButton>
      {open
        ? createPortal(
            <div
              ref={panelRef}
              id={menuId}
              className="notes-context-menu notes-header-menu__panel"
              style={{
                left: position?.left ?? 0,
                top: position?.top ?? 0,
                visibility: position ? 'visible' : 'hidden',
              }}
              role="menu"
              aria-label={label}
              onKeyDown={onPanelKeyDown}
            >
              {items.map((item) => (
                <Fragment key={item.id}>
                {item.separatorBefore ? <div className="notes-context-menu__sep" role="separator" /> : null}
                <button
                  type="button"
                  title={item.title}
                  className={`notes-context-menu__item${item.danger ? ' notes-context-menu__item--danger' : ''}`}
                  role={itemRole}
                  aria-checked={radio ? item.checked === true : undefined}
                  tabIndex={-1}
                  onClick={() => {
                    close(true);
                    item.onSelect();
                  }}
                >
                  {item.label}
                  {radio && item.checked ? <span aria-hidden>✓</span> : null}
                </button>
                </Fragment>
              ))}
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}
