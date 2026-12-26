import { useState } from 'react';
import { RECOVERY_CODE_COUNT, splitPastedRecoveryCodes } from '../lib/accountRecovery';

/** One field per recovery code; the whole list pasted into any of them fills them all. */
export function RecoveryCodesFields({ codes, onChange }: { codes: string[]; onChange: (codes: string[]) => void }) {
  const [pasted, setPasted] = useState(false);
  return (
    <fieldset className="recovery-codes__fieldset">
      <legend className="small muted">Recovery codes (all {RECOVERY_CODE_COUNT})</legend>
      <p className="small muted" style={{ gridColumn: '1 / -1', margin: '0 0 6px' }}>
        Tip: paste the whole list into any field and it fills all {RECOVERY_CODE_COUNT}.
      </p>
      <p className="sr-only" role="status">
        {pasted ? `Filled in all ${RECOVERY_CODE_COUNT} recovery codes.` : ''}
      </p>
      {codes.map((code, i) => (
        <label key={i} className="field recovery-codes__field">
          <span className="sr-only">Recovery code {i + 1}</span>
          <input
            className="input recovery-codes__input"
            type="text"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder={`Code ${i + 1}`}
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
