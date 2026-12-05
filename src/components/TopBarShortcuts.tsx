import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { IcFileText, IcLayoutGrid, IcPencil, IcSearch, IcSparkles } from './icons';
import { useAppDataSelector } from '../AppDataContext';
import { hasUsableConnection } from '../lib/ai/connections';
import { openAiTool, type AiToolId } from '../lib/ai/launcher';
import { useFeatures } from '../lib/features';
import { PATH_SETTINGS } from '../lib/routes';
import { useMobileWeb } from '../lib/runtime';
import { destinationForPath, visibleDestinations } from './sidebarDestinations';

type AiTool = { tool: AiToolId; label: string; icon: ReactNode };

/** The AI tools that need no selection; labels are the ones the sidebar used to show. */
const AI_TOOLS: readonly AiTool[] = [
  { tool: 'ask-workspace', icon: <IcSearch size={16} />, label: 'Ask your workspace' },
  { tool: 'weekly-digest', icon: <IcFileText size={16} />, label: 'Weekly digest' },
  { tool: 'screenshot-to-diagram', icon: <IcLayoutGrid size={16} />, label: 'Diagram from a screenshot' },
  { tool: 'draw-from-description', icon: <IcPencil size={16} />, label: 'Draw from a description' },
];

/**
 * The AI menu: a menu button in the top bar. Enter, Space or ArrowDown opens it and puts focus on the
 * first item; the arrow keys, Home and End move between items; Escape closes it and hands focus back to
 * the button; Tab or a click outside closes it. Closes on every route change.
 */
function AiMenu({ connected }: { connected: boolean }) {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);

  const onMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    if (e.key === 'ArrowDown') next = (at + 1) % list.length;
    else if (e.key === 'ArrowUp') next = (at - 1 + list.length) % list.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = list.length - 1;
    if (next !== null) {
      e.preventDefault();
      list[next]?.focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    }
  };

  return (
    <div
      ref={rootRef}
      className="quick-fab topbar__ai"
      onBlur={(e) => {
        // Tabbing out closes the menu; focus moving inside it keeps it open.
        if (open && !rootRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        type="button"
        ref={triggerRef}
        className="icon-btn topbar__shortcut topbar__ai-btn"
        data-tone="ai"
        aria-label="AI"
        title="AI"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <IcSparkles size={18} />
      </button>
      {open ? (
        <div ref={menuRef} id={menuId} className="quick-fab__menu topbar__ai-menu" role="menu" aria-label="AI" onKeyDown={onMenuKeyDown}>
          {connected ? (
            AI_TOOLS.map(({ tool, label, icon }) => (
              <button
                key={tool}
                type="button"
                role="menuitem"
                className="quick-fab__menu-item"
                aria-label={label}
                onClick={() => {
                  setOpen(false);
                  openAiTool(tool);
                }}
              >
                <span className="quick-fab__menu-ic" aria-hidden>
                  {icon}
                </span>
                <span>{label}</span>
              </button>
            ))
          ) : (
            <Link
              to={`${PATH_SETTINGS}#ai`}
              role="menuitem"
              className="quick-fab__menu-item"
              onClick={() => setOpen(false)}
            >
              <span className="quick-fab__menu-ic" aria-hidden>
                <IcSparkles size={16} />
              </span>
              <span>Set up AI</span>
            </Link>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Icon-only shortcuts at the right of the top bar: the Utilities hub, Analytics and Games (plain router
 * links, the same navigation as a sidebar row) and the AI menu. Which ones show follows the feature flags
 * and the lite mobile-web layout, exactly as the sidebar rows they replace did.
 */
export function TopBarShortcuts() {
  const { pathname } = useLocation();
  const mobileWeb = useMobileWeb();
  const { features } = useFeatures();
  const aiSettings = useAppDataSelector((d) => d.aiSettings);
  const links = useMemo(
    () => visibleDestinations({ mobileWeb, gamesEnabled: features.games, placement: 'topbar' }),
    [mobileWeb, features.games],
  );
  // Time and ER diagram are reached from the Utilities page, so that button stays current on them too.
  const current = destinationForPath(pathname);
  const isCurrent = (id: string, matches: boolean) => matches || (id === 'others' && current?.placement === 'page');

  return (
    <div className="topbar__shortcuts" role="group" aria-label="Shortcuts">
      {links.map((d) => {
        const active = isCurrent(d.id, d.matches(pathname));
        return (
          <Link
            key={d.id}
            to={d.to}
            className={`icon-btn topbar__shortcut${active ? ' topbar__shortcut--active' : ''}`}
            data-tone={d.tone}
            aria-label={d.label}
            aria-current={active ? 'page' : undefined}
            title={d.label}
          >
            <d.Icon size={18} />
          </Link>
        );
      })}
      {features.ai ? <AiMenu connected={hasUsableConnection(aiSettings)} /> : null}
    </div>
  );
}
