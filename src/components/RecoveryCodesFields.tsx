import { useState } from 'react';
import { RECOVERY_CODE_COUNT, splitPastedRecoveryCodes } from '../lib/accountRecovery';
import { t } from '../lib/i18n';

/** One field per recovery code; the whole list pasted into any of them fills them all. */
export function RecoveryCodesFields({ codes, onChange }: { codes: string[]; onChange: (codes: string[]) => void }) {
  const [pasted, setPasted] = useState(false);
  return (
    <fieldset className="recovery-codes__fieldset">
      <legend className="small muted">{t('Recovery codes (all {count})', { count: RECOVERY_CODE_COUNT })}</legend>
      <p className="small muted" style={{ gridColumn: '1 / -1', margin: '0 0 6px' }}>
        {t('Tip: paste the whole list into any field and it fills all {count}.', { count: RECOVERY_CODE_COUNT })}
      </p>
      <p className="sr-only" role="status">
        {pasted ? t('Filled in all {count} recovery codes.', { count: RECOVERY_CODE_COUNT }) : ''}
      </p>
      {codes.map((code, i) => (
        <label key={i} className="field recovery-codes__field">
          <span className="sr-only">{t('Recovery code {number}', { number: i + 1 })}</span>
          <input
            className="input recovery-codes__input"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder={t('Code {number}', { number: i + 1 })}
            value={code}
            onChange={(e) => onChange(codes.map((c, k) => (k === i ? e.target.value : c)))}
            onPaste={(e) => {
              const all = splitPastedRecoveryCodes(e.clipboardData.getData('text'));
              if (!all) return;
              e.preventDefault();
              onChange(Array.from({ length: RECOVERY_CODE_COUNT }, (_, k) => all[k] ?? ''));
              setPasted(true);
            }}
          />
        </label>
      ))}
    </fieldset>
  );
}
