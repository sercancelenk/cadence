import { isElectronApp } from '../lib/runtime';

type Variant = 'login' | 'register' | 'recover';

/** Shared copy for sign-in / sign-up — sets expectations for a local-first app. */
export function AuthLocalFirstNotice({ variant }: { variant: Variant }) {
  return isElectronApp() ? <DesktopNotice variant={variant} /> : <WebNotice variant={variant} />;
}

function DesktopNotice({ variant }: { variant: Variant }) {
  return (
    <div className="auth-notice" role="note" aria-label="How Cadence accounts work">
      <p className="auth-notice__title">Local-first on this device</p>
      <ul className="auth-notice__list small">
        <li>
          Your workspace is stored <strong>on this computer or browser</strong>, not on our servers.
        </li>
        <li>
          Email is only a <strong>local sign-in label</strong>. We do not verify it and we never send
          mail.
        </li>
        {variant === 'register' ? (
          <>
            <li>
              Your password <strong>encrypts your data</strong> on desktop. Recovery codes are created
              automatically — you will save them in the setup walkthrough right after sign-up.
            </li>
            <li>
              If you lose the password and the recovery codes and have no backup, your data{' '}
              <strong>cannot be restored</strong> — nobody, including us, can open it. Export a backup now and
              then (backups are readable files, so keep them private).
            </li>
          </>
        ) : variant === 'recover' ? (
          <li>
            Recovery works only on <strong>this device</strong> where you saved recovery codes, and it needs{' '}
            <strong>all 8</strong> of them. No cloud service is involved — same model as a browser wallet.
          </li>
        ) : (
          <li>
            Forgot your password? Use your <strong>recovery codes</strong> (if you saved them) or a{' '}
            <strong>backup export</strong> from Settings. With neither, your data cannot be opened.
          </li>
        )}
      </ul>
    </div>
  );
}

/**
 * The web build keeps the workspace in browser storage without encryption, so the copy says that
 * plainly instead of the desktop promise.
 */
function WebNotice({ variant }: { variant: Variant }) {
  return (
    <div className="auth-notice" role="note" aria-label="How Cadence accounts work">
      <p className="auth-notice__title">Stored in this browser</p>
      <ul className="auth-notice__list small">
        <li>
          Your workspace is stored <strong>in this browser</strong>, not on our servers. It is{' '}
          <strong>not encrypted</strong> here: anyone who can use this browser profile can read it.
        </li>
        <li>
          Clearing this site&apos;s data in the browser <strong>removes your workspace</strong>. Export a backup
          regularly from Settings → Data &amp; backup (backups are readable files, so keep them private).
        </li>
        <li>
          Email is only a <strong>local sign-in label</strong>. We do not verify it and we never send
          mail.
        </li>
        {variant === 'register' ? (
          <>
            <li>
              The desktop app <strong>encrypts your workspace</strong> with your password; this browser
              version does not. Recovery codes are created automatically — you will save them in the setup
              walkthrough right after sign-up.
            </li>
            <li>
              If you lose the password and the recovery codes and have no backup, your workspace{' '}
              <strong>cannot be restored</strong> in Cadence.
            </li>
          </>
        ) : variant === 'recover' ? (
          <li>
            Recovery works only in <strong>this browser</strong> where you created the account, and it needs{' '}
            <strong>all 8</strong> recovery codes. No cloud service is involved.
          </li>
        ) : (
          <li>
            Forgot your password? Use your <strong>recovery codes</strong> (if you saved them) or a{' '}
            <strong>backup export</strong>. With neither, you cannot sign in to this workspace again.
          </li>
        )}
      </ul>
    </div>
  );
}
