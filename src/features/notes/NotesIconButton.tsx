import type { ReactNode, Ref } from 'react';
import { Tooltip } from '../../components/ui/Tooltip';

export type NotesIconButtonProps = {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  /** Used as `aria-label` for screen readers. */
  label: string;
  /** Hover tooltip text. Defaults to `label`. */
  tooltip?: string;
  variant?: 'ghost' | 'primary' | 'danger';
  /** When true, paints the button with the accent fill (e.g. pinned state). */
  pressed?: boolean;
  /** For panel toggles — mirrors `aria-expanded` on the underlying button. */
  ariaExpanded?: boolean;
  /** Set on buttons that open a menu. */
  ariaHasPopup?: 'menu' | 'dialog';
  /** Round instead of rounded-square (the header's primary `+`). */
  circle?: boolean;
  buttonRef?: Ref<HTMLButtonElement>;
};

/**
 * Compact, icon-only action button used across the Notes header bars.
 */
export function NotesIconButton({
  children,
  onClick,
  disabled,
  label,
  tooltip,
  variant = 'ghost',
  pressed,
  ariaExpanded,
  ariaHasPopup,
  circle,
  buttonRef,
}: NotesIconButtonProps) {
  const tip = tooltip ?? label;
  const cls = [
    'notes-icon-btn',
    `notes-icon-btn--${variant}`,
    pressed ? 'notes-icon-btn--pressed' : '',
    circle ? 'notes-icon-btn--circle' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Tooltip label={tip} placement="bottom">
      <button
        ref={buttonRef}
        type="button"
        className={cls}
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-pressed={pressed}
        aria-expanded={ariaExpanded}
        aria-haspopup={ariaHasPopup}
      >
        {children}
      </button>
    </Tooltip>
  );
}
