import { useEffect, useState } from 'react';
import { Button } from './ui/Button';
import { RECOVERY_CODE_COUNT } from '../lib/accountRecovery';
import { t, tx } from '../lib/i18n';

type Props = {
  codes: string[];
  title?: string;
  /** Standalone screen — fires when the user clicks Continue. */
  onConfirmed?: () => void;
  /** Wizard embed — hide title/continue; parent drives Next via `onAcknowledgedChange`. */
  embedded?: boolean;
  onAcknowledgedChange?: (acknowledged: boolean) => void;
};

/** One-time display of recovery codes — user must confirm they saved them. */
export function RecoveryCodesPanel({
  codes,
  title = t('Save your recovery codes'),
  onConfirmed,
  embedded = false,
  onAcknowledgedChange,
}: Props) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const copyAll = async () => {
    const text = codes.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setCopyError(false);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError(true);
    }
  };

  return (
    <div className={`recovery-codes${embedded ? ' recovery-codes--embedded' : ''}`} role="region" aria-label={t('Recovery codes')}>
      {!embedded ? <h2 className="recovery-codes__title">{title}</h2> : null}
      <p className="muted small recovery-codes__lead">
        {tx(
          'These {count} codes are the only way to reset your password on <b>this device</b> without a backup. Cadence does not keep a readable copy, so save them somewhere safe (password manager, printout).',
          { count: RECOVERY_CODE_COUNT, b: (c) => <strong>{c}</strong> },
        )}
      </p>
      <ol className="recovery-codes__list">
        {codes.map((code, i) => (
          <li key={code}>
            <span className="recovery-codes__idx">{i + 1}.</span>
            <code className="recovery-codes__code">{code}</code>
          </li>
        ))}
      </ol>
      <div className="recovery-codes__actions">
        <Button type="button" variant="secondary" onClick={() => void copyAll()}>
          {copied ? t('Copied') : t('Copy all')}
        </Button>
      </div>
      {copyError ? (
        <p className="text-error small" style={{ marginTop: 8 }}>
          {t('Clipboard is blocked — select and copy the codes manually.')}
        </p>
      ) : null}
      <KeepOnThisMac codes={codes} />
      <label className="recovery-codes__confirm row" style={{ gap: 8, marginTop: 12 }}>
        <input
          type="checkbox"
          checked={saved}
          onChange={(e) => {
            setSaved(e.target.checked);
            onAcknowledgedChange?.(e.target.checked);
          }}
        />
        <span className="small">{t('I saved these codes in a safe place')}</span>
      </label>
      {!embedded && onConfirmed ? (
        <Button
          type="button"
          variant="primary"
          className="recovery-codes__continue"
          disabled={!saved}
          onClick={onConfirmed}
        >
          {t('Continue')}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Offered next to saving the codes elsewhere, never instead of it, and only where the Mac itself asks for Touch ID
 * or its password before giving them back (electron/codeSafe). Shows nothing anywhere else.
 */
function KeepOnThisMac({ codes }: { codes: string[] }) {
  const [offered, setOffered] = useState(false);
  const [state, setState] = useState<'idle' | 'busy' | 'kept'>('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!window.cadence?.accountKeepCodes) return undefined;
    let gone = false;
    window.cadence.accountGetRecoveryStatus().then(
      (r) => {
        if (!gone) setOffered(r?.canKeep === true);
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, []);

  if (!offered) return null;

  const keep = async () => {
    setState('busy');
    setError('');
    try {
      const r = await window.cadence!.accountKeepCodes!({ codes });
      if (r?.ok) {
        setState('kept');
        return;
      }
      setError(r?.error ?? t('The codes were not kept on this Mac.'));
    } catch {
      setError(t('The codes were not kept on this Mac.'));
    }
    setState('idle');
  };

  return (
    <div className="recovery-codes__keep" style={{ marginTop: 12 }}>
      <p className="small">
        {tx(
          '<b>Also keep them on this Mac?</b> If you lose both your password and these codes, you can still reset your password here with Touch ID or your Mac password.',
          { b: (c) => <strong>{c}</strong> },
        )}
      </p>
      <p className="muted small">
        {t(
          'Anyone who can confirm with those can then open Cadence on this Mac, even with a PIN set. If the Mac breaks or is lost, this copy is lost too, so save the codes somewhere else as well.',
        )}
      </p>
      {state === 'kept' ? (
        <p className="small" role="status">
          {t('Kept on this Mac, behind Touch ID or your Mac password.')}
        </p>
      ) : (
        <Button type="button" variant="secondary" disabled={state === 'busy'} onClick={() => void keep()}>
          {state === 'busy' ? t('Waiting for macOS…') : t('Keep on this Mac')}
        </Button>
      )}
      {error ? (
        <p className="text-error small" role="alert" style={{ marginTop: 8 }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
