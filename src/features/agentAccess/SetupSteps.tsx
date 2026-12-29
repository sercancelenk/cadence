import { Button } from '../../components/ui/Button';
import { useCopy } from '../../lib/clipboard';
import { t } from '../../lib/i18n';

export type SetupStep = { label: string; text: string };

/** What the user copies into an agent's settings, or deletes from them. */
export function SetupSteps({ steps }: { steps: SetupStep[] }) {
  const { copy, statusOf } = useCopy();
  return (
    <div className="stack">
      {steps.map((step) => (
        <div key={step.label} className="stack" style={{ gap: 6 }}>
          <strong>{step.label}</strong>
          <pre className="agent-access__code">{step.text}</pre>
          <div>
            <Button type="button" variant="secondary" onClick={() => void copy(step.label, step.text)}>
              {statusOf(step.label) === 'copied' ? t('Copied') : statusOf(step.label) === 'failed' ? t('Copy failed') : t('Copy')}
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
