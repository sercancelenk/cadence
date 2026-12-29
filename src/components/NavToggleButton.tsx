import { IcMenu } from './icons';
import { t } from '../lib/i18n';

type NavToggleButtonProps = {
  /** True while the sidebar is open (the full panel on desktop, the drawer on a phone). */
  expanded: boolean;
  onToggle: () => void;
  className?: string;
};

/**
 * The one "Toggle sidebar" control. The shell renders it in exactly one place per layout: the sidebar's
 * brand row on desktop, the top bar on a phone (a closed drawer cannot hold its own opener).
 */
export function NavToggleButton({ expanded, onToggle, className = '' }: NavToggleButtonProps) {
  return (
    <button
      type="button"
      className={`icon-btn ${className}`.trim()}
      // Lets the shell hand focus to the other copy when a resize moves the button (see Layout).
      data-nav-toggle=""
      aria-expanded={expanded}
      aria-label={t('Toggle sidebar')}
      title={t('Toggle sidebar')}
      onClick={onToggle}
    >
      <IcMenu size={20} />
    </button>
  );
}
