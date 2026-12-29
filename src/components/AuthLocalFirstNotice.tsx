import type { ReactNode } from 'react';
import { isElectronApp } from '../lib/runtime';
import { t, tx } from '../lib/i18n';

type Variant = 'login' | 'register' | 'recover';

const strong = { b: (c: ReactNode) => <strong>{c}</strong> };

/** Shared copy for sign-in / sign-up — sets expectations for a local-first app. */
export function AuthLocalFirstNotice({ variant }: { variant: Variant }) {
  return isElectronApp() ? <DesktopNotice variant={variant} /> : <WebNotice variant={variant} />;
}

function DesktopNotice({ variant }: { variant: Variant }) {
  return (
    <div className="auth-notice" role="note" aria-label={t('How Cadence accounts work')}>
      <p className="auth-notice__title">{t('Local-first on this device')}</p>
      <ul className="auth-notice__list small">
        <li>{tx('Your workspace is stored <b>on this computer or browser</b>, not on our servers.', strong)}</li>
        <li>{tx('Email is only a <b>local sign-in label</b>. We do not verify it and we never send mail.', strong)}</li>
        {variant === 'register' ? (
          <>
            <li>
              {tx(
                'Your password <b>encrypts your data</b> on desktop. Recovery codes are created automatically — you will save them in the setup walkthrough right after sign-up.',
                strong,
              )}
            </li>
            <li>
              {tx(
                'If you lose the password and the recovery codes and have no backup, your data <b>cannot be restored</b> — nobody, including us, can open it. Export a backup now and then (backups are readable files, so keep them private).',
                strong,
              )}
            </li>
          </>
        ) : variant === 'recover' ? (
          <li>
            {tx(
              'Recovery works only on <b>this device</b> where you saved recovery codes, and it needs <b>all 8</b> of them. No cloud service is involved — same model as a browser wallet.',
              strong,
            )}
          </li>
        ) : (
          <li>
            {tx(
              'Forgot your password? Use your <b>recovery codes</b> (if you saved them) or a <b>backup export</b> from Settings. With neither, your data cannot be opened.',
              strong,
            )}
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
    <div className="auth-notice" role="note" aria-label={t('How Cadence accounts work')}>
      <p className="auth-notice__title">{t('Stored in this browser')}</p>
      <ul className="auth-notice__list small">
        <li>
          {tx(
            'Your workspace is stored <b>in this browser</b>, not on our servers. It is <b>not encrypted</b> here: anyone who can use this browser profile can read it.',
            strong,
          )}
        </li>
        <li>
          {tx(
            "Clearing this site's data in the browser <b>removes your workspace</b>. Export a backup regularly from Settings → Data & backup (backups are readable files, so keep them private).",
            strong,
          )}
        </li>
        <li>{tx('Email is only a <b>local sign-in label</b>. We do not verify it and we never send mail.', strong)}</li>
        {variant === 'register' ? (
          <>
            <li>
              {tx(
                'The desktop app <b>encrypts your workspace</b> with your password; this browser version does not. Recovery codes are created automatically — you will save them in the setup walkthrough right after sign-up.',
                strong,
              )}
            </li>
            <li>
              {tx(
                'If you lose the password and the recovery codes and have no backup, your workspace <b>cannot be restored</b> in Cadence.',
                strong,
              )}
            </li>
          </>
        ) : variant === 'recover' ? (
          <li>
            {tx(
              'Recovery works only in <b>this browser</b> where you created the account, and it needs <b>all 8</b> recovery codes. No cloud service is involved.',
              strong,
            )}
          </li>
        ) : (
          <li>
            {tx(
              'Forgot your password? Use your <b>recovery codes</b> (if you saved them) or a <b>backup export</b>. With neither, you cannot sign in to this workspace again.',
              strong,
            )}
          </li>
        )}
      </ul>
    </div>
  );
}
