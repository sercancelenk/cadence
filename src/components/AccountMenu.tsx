import { useEffect, useId, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { PATH_SETTINGS } from '../lib/routes';
import { useAppIdentity } from '../hooks/useAppIdentity';
import { IcLock, IcLogOut, IcUser } from './icons';
import { useToast } from './ui/Toast';
import { isSignOutSealError } from '../lib/pendingSaveFlush';
import { logoutInProgress, useAccount } from '../AccountContext';
import { useSession } from '../AuthContext';
import { useAppDataActions, useAppDataSelector } from '../AppDataContext';
import { t } from '../lib/i18n';

const DEFAULT_PROFILE = { displayName: t('Me'), avatarDataUrl: undefined as string | undefined };

/**
 * Avatar button and account menu in the sidebar footer. The menu opens upward, closes on Escape, on a
 * click or focus outside and on every route change, and hands focus back to the trigger.
 */
export function AccountMenu() {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const { user, logout } = useAccount();
  const { pinEnabled, lockSession } = useSession();
  const { flushPendingSave } = useAppDataActions();
  const storedProfile = useAppDataSelector((d) => d.profile);
  const profile = storedProfile ?? DEFAULT_PROFILE;
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { profile: appProfile, version, versionTooltip } = useAppIdentity();

  const close = () => setOpen(false);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const initials = profile.displayName.trim().slice(0, 2).toUpperCase() || 'ME';

  const signOut = async () => {
    close();
    // One sign-out at a time: the running one answers (navigation or its error toast) for both clicks.
    if (logoutInProgress()) return;
    // CRITICAL data-loss guard: there may be a debounced save
    // pending for the CURRENT user. If we logout first, the
    // session is cleared, and the in-flight save either
    //   (a) silently drops (uid null → data:save returns false), or
    //   (b) — worse — writes the current user's payload into the
    //       NEXT signed-in user's file if a fast logout→login
    //       happens before the IPC resolves.
    // Flushing here guarantees the user's last keystrokes are
    // persisted under the right account before we tear the
    // session down. The defence-in-depth `expectedUid` guard
    // in the main process backstops this if something else
    // bypasses the flow.
    try { await flushPendingSave(); } catch { /* best effort */ }
    try {
      // `logout` flushes again and rejects when that write fails;
      // then the session stays open so the unsaved edits are kept.
      // false: the user chose Cancel on unsaved File mode text, so stay signed in where they are.
      if (!(await logout())) return;
    } catch (err) {
      console.error('[cadence] sign out did not complete', err);
      toast.showError(
        t('Not signed out'),
        // The sign-out seal says what to do (a note that could not be saved, a save that took too long).
        isSignOutSealError(err)
          ? err.message
          : t('Your latest changes could not be saved, so you are still signed in. Fix the save problem or try again.'),
      );
      return;
    }
    navigate('/login');
  };

  return (
    <div
      className="account-menu"
      ref={rootRef}
      onBlur={(e) => {
        // Tabbing out of the menu closes it; focus moving inside keeps it open.
        if (open && !rootRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        type="button"
        ref={triggerRef}
        className="account-menu__trigger"
        aria-label={t('Account menu')}
        title={t('Account menu · {name}', { name: profile.displayName })}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        // A disclosure panel, not an ARIA menu: opt in to "no tooltip while expanded" so the bubble never sits over it.
        data-tooltip-hide-expanded=""
        onClick={() => setOpen((o) => !o)}
      >
        {profile.avatarDataUrl ? (
          <img src={profile.avatarDataUrl} alt="" className="profile-avatar profile-avatar--image account-menu__avatar" />
        ) : (
          <span className="profile-avatar account-menu__avatar">{initials}</span>
        )}
      </button>
      {open ? (
        <div className="profile-menu__panel account-menu__panel" id={panelId}>
          <div className="profile-menu__head">{profile.displayName}</div>
          {user?.email ? <div className="muted small profile-menu__email">{user.email}</div> : null}
          <NavLink to="/profile" className="profile-menu__link" onClick={close}>
            <IcUser size={16} />
            {t('Profile')}
          </NavLink>
          <button type="button" className="profile-menu__link profile-menu__link--danger" onClick={signOut}>
            <IcLogOut size={16} />
            {t('Sign out')}
          </button>
          {pinEnabled ? (
            <button
              type="button"
              className="profile-menu__link profile-menu__link--muted"
              onClick={() => {
                close();
                lockSession();
              }}
            >
              <IcLock size={16} />
              {t('Lock session (PIN)')}
            </button>
          ) : null}
          {/* Last section: which app profile and build this is. Plain links, so they sit in the tab order. */}
          <div className="account-menu__meta">
            <Link
              to={`${PATH_SETTINGS}#app-profile`}
              className={`account-menu__meta-profile${appProfile.managed ? ' account-menu__meta-profile--managed' : ''}`}
              title={t('Change app profile in Settings')}
              onClick={close}
            >
              {appProfile.label}
            </Link>
            <Link to={`${PATH_SETTINGS}#version`} className="account-menu__meta-version muted small" title={versionTooltip} onClick={close}>
              {version.label}
            </Link>
          </div>
        </div>
      ) : null}
    </div>
  );
}
