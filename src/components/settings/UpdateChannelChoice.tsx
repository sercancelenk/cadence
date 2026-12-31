import { useEffect, useRef, useState } from 'react';
import { useToast } from '../ui/Toast';
import { formatAppVersion } from '../../lib/appVersionLabel';
import { t } from '../../lib/i18n';

type ChoiceState = { wantsBetas: boolean; stagedBeta: string | null };

/**
 * Stable versions only, or betas too. The main process keeps the choice and checks again right after a change;
 * this only shows it. Nothing renders where the desktop bridge does not offer it.
 */
export function UpdateChannelChoice() {
  const toast = useToast();
  const [state, setState] = useState<ChoiceState | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    const api = window.cadence;
    if (!api?.getBetaChoice) return undefined;
    const read = () => {
      void api
        .getBetaChoice?.()
        .then((r) => {
          if (alive.current && r?.ok) setState({ wantsBetas: r.wantsBetas, stagedBeta: r.stagedBeta ?? null });
        })
        .catch(() => undefined);
    };
    read();
    // A download that reaches macOS after the change is only known then.
    const off = api.onUpdaterEvent?.((e) => {
      if (e.status === 'downloaded' || e.status === 'not-available') read();
    });
    return () => {
      alive.current = false;
      off?.();
    };
  }, []);

  if (!state) return null;

  const choose = async (wantsBetas: boolean) => {
    if (busy || wantsBetas === state.wantsBetas) return;
    setBusy(true);
    try {
      const r = await window.cadence?.setBetaChoice?.(wantsBetas);
      if (!alive.current) return;
      if (r) setState({ wantsBetas: r.wantsBetas, stagedBeta: r.stagedBeta ?? null });
      if (!r?.ok) toast.showError(t('Could not update this setting.'), r?.reason === 'policy-disabled' ? r.error : undefined);
    } catch {
      if (alive.current) toast.showError(t('Could not update this setting.'));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  return (
    <fieldset className="update-channel" aria-busy={busy}>
      <legend className="update-channel__legend">{t('Which updates to get')}</legend>
      <label className="update-channel__option">
        <input
          type="radio"
          name="update-channel"
          value="stable"
          checked={!state.wantsBetas}
          onChange={() => void choose(false)}
        />
        <span>{t('Stable versions only')}</span>
      </label>
      <label className="update-channel__option">
        <input
          type="radio"
          name="update-channel"
          value="beta"
          checked={state.wantsBetas}
          onChange={() => void choose(true)}
        />
        <span>{t('Stable and beta versions')}</span>
      </label>
      <p className="muted small update-channel__hint">
        {t('A beta can have faults. Back up your data before you install one.')}
      </p>
      {state.stagedBeta ? (
        <p className="small update-channel__staged" role="status">
          {t(
            '{version} is already downloaded and will be installed when Cadence quits. This cannot be undone here; after it, only stable versions newer than it are offered.',
            { version: formatAppVersion(state.stagedBeta).label },
          )}
        </p>
      ) : null}
    </fieldset>
  );
}
