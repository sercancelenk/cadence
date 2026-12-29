import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { IcCheck, IcLock, IcPencil, IcTrash, IcX } from '../components/icons';
import { Button } from '../components/ui/Button';
import { useConfirm } from '../components/ui/ConfirmProvider';
import { useAccount } from '../AccountContext';
import { PasswordChangedNextSteps } from '../components/auth/PasswordChangedNextSteps';
import { PasswordChangeProgress } from '../components/auth/PasswordChangeProgress';
import { rewrapNotesRecovery } from '../lib/notesRecovery';
import { withoutAgentWrites } from '../lib/agentAccess/hold';
import { trackUserOperation } from '../lib/pendingSaveFlush';
import { useAppData } from '../AppDataContext';
import { t, tc } from '../lib/i18n';

const MAX_AVATAR_BYTES = 1_500_000; // ~1.5 MB safety limit before downscale.

/**
 * Downscale + JPEG-encode a user-provided image so we can stash it on the
 * profile as a small `data:` URL without bloating the data file.
 */
async function fileToAvatarDataUrl(file: File): Promise<string> {
  const blob = file.size <= MAX_AVATAR_BYTES ? file : file;
  const bitmap = await createImageBitmap(blob);
  const max = 384;
  const ratio = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * ratio));
  const h = Math.max(1, Math.round(bitmap.height * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable.');
  ctx.drawImage(bitmap, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.85);
}

function initialsFor(name: string | undefined): string {
  const v = (name ?? '').trim();
  if (!v) return 'ME';
  const parts = v.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ''}${parts[parts.length - 1]![0] ?? ''}`.toUpperCase();
}

type Tab = 'view' | 'edit' | 'password';

export function ProfilePage() {
  const { confirm } = useConfirm();
  const { user, changePassword, hasElectronAccounts } = useAccount();
  const { data, updateUserProfile, flushPendingSave, lastSaveError, setNotesLock, refreshWriteGeneration } = useAppData();
  const profile = data.profile ?? { displayName: 'Me', favoriteTeamIds: [] };

  const [tab, setTab] = useState<Tab>('view');

  const [displayName, setDisplayName] = useState(profile.displayName);
  const [jobTitle, setJobTitle] = useState(profile.jobTitle ?? '');
  const [department, setDepartment] = useState(profile.department ?? '');
  const [phone, setPhone] = useState(profile.phone ?? '');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);

  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPassword2, setNewPassword2] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState(false);
  const [pwNotesRecoveryNeedsRenewal, setPwNotesRecoveryNeedsRenewal] = useState(false);

  // Detect "user has typed but not saved yet" so:
  //   1. We can warn them if they try to navigate away.
  //   2. We can prevent the sync-from-context effect below from wiping
  //      their in-progress edits when something else in `data` changes
  //      (e.g. the reminder watcher's 45-second tick mutates `data`, which
  //      re-renders this page; without the guard the effect would overwrite
  //      the user's draft display name with the persisted value — the
  //      "display name kaydedilmiyor" symptom).
  const dirty =
    tab === 'edit' &&
    (displayName !== profile.displayName ||
      jobTitle !== (profile.jobTitle ?? '') ||
      department !== (profile.department ?? '') ||
      phone !== (profile.phone ?? '') ||
      bio !== (profile.bio ?? ''));

  // Re-sync the form whenever the profile in context changes (login, import,
  // restore-from-backup, etc.) BUT never while the user is actively editing.
  // Otherwise an unrelated data update mid-edit would silently discard the
  // user's typing.
  useEffect(() => {
    if (tab === 'edit') return;
    setDisplayName(profile.displayName);
    setJobTitle(profile.jobTitle ?? '');
    setDepartment(profile.department ?? '');
    setPhone(profile.phone ?? '');
    setBio(profile.bio ?? '');
  }, [tab, profile.displayName, profile.jobTitle, profile.department, profile.phone, profile.bio]);

  // Native "unsaved changes" warning when the user closes the window /
  // refreshes / quits while there's an unsaved Profile draft. Browsers no
  // longer let us customise the prompt text, but they do honour the
  // preventDefault() to show a generic confirmation dialog.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const initials = useMemo(() => initialsFor(profile.displayName), [profile.displayName]);
  const avatarUrl = profile.avatarDataUrl;

  const onPickAvatar = () => fileRef.current?.click();
  const onAvatarChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    setAvatarError(null);
    const f = event.target.files?.[0];
    event.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) {
      setAvatarError(t('Please choose an image file.'));
      return;
    }
    setAvatarBusy(true);
    // The picture reaches the workspace only after it is read: a sign-out waits for it.
    await trackUserOperation(async () => {
      try {
        const url = await fileToAvatarDataUrl(f);
        updateUserProfile({ avatarDataUrl: url });
      } catch (e) {
        setAvatarError(e instanceof Error ? e.message : t('Could not load that image.'));
      } finally {
        setAvatarBusy(false);
      }
    });
  };

  const apply = async () => {
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      // Defensive: <input required> should already block submission, but
      // belt-and-braces guarantees we never silently fall back to the old
      // name (which is what the reducer does for empty input).
      setSaveError(t('Display name cannot be empty.'));
      return;
    }
    setSaveError(null);
    updateUserProfile({
      displayName: trimmedName,
      jobTitle,
      department,
      phone,
      bio,
    });
    // Reflect the trimmed value locally so the dirty-state check stops
    // flagging the field as modified.
    setDisplayName(trimmedName);
    // The reducer is synchronous (the top bar will already show the new
    // name within this React tick) but the on-disk save is debounced.
    // Flush it now so the user gets either a real "Saved" confirmation
    // or an explicit error — otherwise a `data:save` rejection (e.g.
    // missing session key after a stale resume) would leave the avatar
    // showing the new name in-session but the disk file untouched, so
    // the next launch would silently roll it back. That was the
    // "Profile'da değiştirdim, sağ üstte eski isim" symptom.
    try {
      await flushPendingSave();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t('Could not save profile.'));
      return;
    }
    if (lastSaveError) {
      setSaveError(lastSaveError.error ?? t('Could not save profile changes to disk.'));
      return;
    }
    setSavedAt(Date.now());
    setTab('view');
    window.setTimeout(() => setSavedAt(null), 2200);
  };

  const cancelEdit = async () => {
    if (dirty) {
      const ok = await confirm({
        title: tc('profile', 'Discard changes?'),
        description: t('Your unsaved profile changes will be lost.'),
        confirmLabel: tc('profile', 'Discard'),
        danger: true,
      });
      if (!ok) return;
    }
    setDisplayName(profile.displayName);
    setJobTitle(profile.jobTitle ?? '');
    setDepartment(profile.department ?? '');
    setPhone(profile.phone ?? '');
    setBio(profile.bio ?? '');
    setSaveError(null);
    setTab('view');
  };

  const onSubmitPassword = async (e: FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(false);
    setPwNotesRecoveryNeedsRenewal(false);
    if (newPassword !== newPassword2) {
      setPwError(t('The two new passwords do not match.'));
      return;
    }
    setPwBusy(true);
    try {
      const r = await withoutAgentWrites(async () => {
        const changed = await changePassword({ oldPassword, newPassword });
        // The main process re-encrypted and committed the workspace itself, so our write generation is
        // behind; adopt it or the next edit is refused as a write conflict.
        if (changed.ok) await refreshWriteGeneration().catch(() => undefined); // the next save will say if it was refused
        return changed;
      });
      if (!r.ok) {
        setPwError(r.error ?? t('Could not change password.'));
        return;
      }
      // The Notes recovery envelope was wrapped with the OLD account password. We hold both passwords
      // right now, so move it to the new one. If the old password does not open it, leave it as it is
      // (it may still open with the old password) and point the user to "Renew recovery" in Notes.
      if (data.notesLock?.recovery) {
        // The password is already changed: whatever happens here must not hide that.
        try {
          // The re-wrapped envelope reaches the workspace after the crypto: a sign-out waits for it.
          const notesLock = data.notesLock;
          const rewrapped = await trackUserOperation(async () => {
            const moved = await rewrapNotesRecovery(notesLock, oldPassword, newPassword, user?.id ?? '');
            if (!moved.rewrapped || !moved.lock) return false;
            return setNotesLock(moved.lock);
          });
          if (!rewrapped) setPwNotesRecoveryNeedsRenewal(true);
        } catch {
          setPwNotesRecoveryNeedsRenewal(true);
        }
      }
      setPwSuccess(true);
      setOldPassword('');
      setNewPassword('');
      setNewPassword2('');
    } finally {
      setPwBusy(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head profile-page__head">
        <div>
          <h1>{t('Profile')}</h1>
          <p className="muted">{t('Your account and personal details. Stored encrypted on this device.')}</p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          {tab === 'view' ? (
            <>
              <Button
                type="button"
                variant="secondary"
                icon={<IcLock size={17} />}
                onClick={() => {
                  setPwError(null);
                  setPwSuccess(false);
                  setTab('password');
                }}
              >
                {t('Change password')}
              </Button>
              <Button
                type="button"
                variant="primary"
                icon={<IcPencil size={17} />}
                onClick={() => setTab('edit')}
              >
                {t('Edit')}
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="ghost"
              icon={<IcX size={17} />}
              onClick={() => {
                if (tab === 'edit') cancelEdit();
                else setTab('view');
              }}
            >
              {tab === 'edit' ? (dirty ? t('Cancel (unsaved)') : t('Cancel')) : t('Back')}
            </Button>
          )}
        </div>
      </header>

      <section className="card profile-card">
        <div className="profile-card__top">
          <div className="profile-card__avatar-wrap">
            {avatarUrl ? (
              <img src={avatarUrl} alt="" className="profile-card__avatar" />
            ) : (
              <div className="profile-card__avatar profile-card__avatar--placeholder">{initials}</div>
            )}
            {tab === 'edit' ? (
              <div className="profile-card__avatar-actions">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={onPickAvatar}
                  disabled={avatarBusy}
                >
                  {avatarUrl ? t('Change photo') : t('Add photo')}
                </Button>
                {avatarUrl ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    icon={<IcTrash size={15} />}
                    onClick={() => updateUserProfile({ avatarDataUrl: undefined })}
                  >
                    {t('Remove')}
                  </Button>
                ) : null}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={onAvatarChange}
                />
              </div>
            ) : null}
          </div>
          <div className="profile-card__head">
            <div className="profile-card__name">{profile.displayName || '—'}</div>
            <div className="profile-card__sub muted small">
              {[profile.jobTitle, profile.department].filter(Boolean).join(' · ') ||
                t('No role or department set')}
            </div>
            <div className="profile-card__sub muted small">{user?.email ?? ''}</div>
          </div>
        </div>
        {avatarError ? <p className="form-msg form-msg--err small">{avatarError}</p> : null}

        {tab === 'view' ? (
          <dl className="profile-card__grid">
            <div className="profile-card__field">
              <dt>{t('Display name')}</dt>
              <dd>{profile.displayName || '—'}</dd>
            </div>
            <div className="profile-card__field">
              <dt>{t('Email')}</dt>
              <dd className="profile-card__email">{user?.email ?? '—'}</dd>
            </div>
            <div className="profile-card__field">
              <dt>{t('Job title')}</dt>
              <dd>{profile.jobTitle || <span className="muted">—</span>}</dd>
            </div>
            <div className="profile-card__field">
              <dt>{t('Department')}</dt>
              <dd>{profile.department || <span className="muted">—</span>}</dd>
            </div>
            <div className="profile-card__field">
              <dt>{t('Phone')}</dt>
              <dd>{profile.phone || <span className="muted">—</span>}</dd>
            </div>
            <div className="profile-card__field profile-card__field--wide">
              <dt>{tc('profile', 'About')}</dt>
              <dd>{profile.bio?.trim() ? profile.bio : <span className="muted">{t('No bio yet.')}</span>}</dd>
            </div>
          </dl>
        ) : null}

        {tab === 'edit' ? (
          <form
            className="profile-form"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              void apply();
            }}
          >
            <label className="field">
              <span>{t('Display name')}</span>
              <input
                className="input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>{t('Email')}</span>
              <input className="input" readOnly value={user?.email ?? ''} title={t('Account email cannot be changed')} />
            </label>
            <label className="field">
              <span>{t('Job title')}</span>
              <input
                className="input"
                placeholder={t('e.g. Engineering Manager')}
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
              />
            </label>
            <label className="field">
              <span>{t('Department / team')}</span>
              <input
                className="input"
                placeholder={t('e.g. Platform')}
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
              />
            </label>
            <label className="field">
              <span>{t('Phone')}</span>
              <input
                className="input"
                type="tel"
                placeholder="+1 …"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
            <label className="field">
              <span>{tc('profile', 'About')}</span>
              <textarea
                className="textarea"
                rows={5}
                placeholder={t('Short bio, focus areas, personal notes…')}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
              />
            </label>
            {saveError ? (
              <p className="form-msg form-msg--err small" style={{ marginTop: 8 }}>
                {saveError}
              </p>
            ) : null}
            <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end', alignItems: 'center', gap: 12 }}>
              {dirty ? (
                <span className="muted small" style={{ marginRight: 'auto' }}>
                  {t('Unsaved changes')}
                </span>
              ) : null}
              <Button type="button" variant="ghost" onClick={cancelEdit}>
                {t('Cancel')}
              </Button>
              <Button type="submit" variant="primary" icon={<IcCheck size={17} />}>
                {t('Save changes')}
              </Button>
            </div>
          </form>
        ) : null}

        {tab === 'password' ? (
          <form className="profile-form" onSubmit={onSubmitPassword}>
            <p className="muted small" style={{ marginTop: 0 }}>
              {hasElectronAccounts
                ? t(
                    'Re-encrypts your data file with the new password. This invalidates existing recovery codes — regenerate them in Settings afterward.',
                  )
                : t('Updates the locally stored password hash. Regenerate recovery codes in Settings afterward.')}
            </p>
            <label className="field">
              <span>{t('Current password')}</span>
              <input
                className="input"
                type="password"
                autoComplete="current-password"
                value={oldPassword}
                onChange={(e) => setOldPassword(e.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>{t('New password')}</span>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </label>
            <label className="field">
              <span>{t('Confirm new password')}</span>
              <input
                className="input"
                type="password"
                autoComplete="new-password"
                minLength={8}
                value={newPassword2}
                onChange={(e) => setNewPassword2(e.target.value)}
                required
              />
            </label>
            {pwError ? <p className="form-msg form-msg--err small">{pwError}</p> : null}
            {pwSuccess ? (
              <PasswordChangedNextSteps
                recoveryCodesInvalidated={hasElectronAccounts}
                notesRecoveryNeedsRenewal={pwNotesRecoveryNeedsRenewal}
              />
            ) : null}
            <PasswordChangeProgress busy={pwBusy} />
            <div className="row" style={{ marginTop: 12, justifyContent: 'flex-end' }}>
              <Button type="button" variant="ghost" onClick={() => setTab('view')}>
                {t('Back')}
              </Button>
              <Button type="submit" variant="primary" icon={<IcLock size={17} />} disabled={pwBusy}>
                {pwBusy ? t('Updating…') : t('Update password')}
              </Button>
            </div>
          </form>
        ) : null}

        {savedAt && tab === 'view' ? (
          <p className="form-msg form-msg--ok small" style={{ marginTop: 12 }}>
            {t('Profile saved.')}
          </p>
        ) : null}
      </section>
    </div>
  );
}
