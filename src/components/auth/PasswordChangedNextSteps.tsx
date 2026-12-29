import { Link } from 'react-router-dom';
import { tx, t } from '../../lib/i18n';

type Props = {
  /** The password change made the old recovery codes useless. */
  recoveryCodesInvalidated: boolean;
  /** Notes passphrase recovery could not be moved to the new password and still needs the old one. */
  notesRecoveryNeedsRenewal: boolean;
};

/** What to do after a password change, as links rather than a sentence to remember. */
export function PasswordChangedNextSteps({ recoveryCodesInvalidated, notesRecoveryNeedsRenewal }: Props) {
  return (
    <div className="form-msg form-msg--ok small" role="status">
      <p style={{ margin: 0 }}>{t('Password updated.')}</p>
      {recoveryCodesInvalidated || notesRecoveryNeedsRenewal ? (
        <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
          {recoveryCodesInvalidated ? (
            <li>
              {tx(
                'Your previous recovery codes no longer work. <link>Create new recovery codes</link> so you can still get in if you forget this password.',
                { link: (c) => <Link to="/settings#recovery-codes">{c}</Link> },
              )}
            </li>
          ) : null}
          {notesRecoveryNeedsRenewal ? (
            <li>
              {tx(
                'Notes passphrase recovery still needs your previous account password. <link>Renew Notes recovery</link> to use the new one.',
                { link: (c) => <Link to="/notes">{c}</Link> },
              )}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
