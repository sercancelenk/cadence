import { useAppData } from '../../AppDataContext';
import type { AISettingsPatch } from '../../core/actions';
import { listConnections, type ConnectionView } from '../../lib/ai/connections';
import { Button } from '../ui/Button';
import { IcTrash } from '../icons';
import { useConfirm } from '../ui/ConfirmProvider';

/** The default connection's own metadata, cleared when the connection is removed or replaced. */
export const NO_DEFAULT_META: AISettingsPatch['defaultMeta'] = {
  name: undefined,
  capabilities: [],
  probedAt: undefined,
  allowPeopleData: undefined,
  jsonOverride: undefined,
};

/**
 * Tells someone who used a hosted provider (Anthropic, OpenAI, Gemini) why AI stopped, that the key is still theirs,
 * and lets them delete it. Nothing here runs by itself: a saved connection changes only when they press Remove.
 */
export function HostedProvidersOff() {
  const { data, updateAISettings, removeAIConnection } = useAppData();
  const { confirm } = useConfirm();
  const ai = data.aiSettings;
  const off = listConnections(ai).filter((c) => c.turnedOff);
  if (off.length === 0) return null;

  const remove = async (view: ConnectionView) => {
    const ok = await confirm({
      title: 'Remove the saved key?',
      description: `“${view.name}” and its key will be removed from this device.${view.isDefault ? '' : ' What used it goes to the main connection.'}`,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!ok) return;
    if (!view.isDefault) removeAIConnection(view.id);
    // Gateway fields that were saved next to it belong to the form below and stay.
    else updateAISettings({ provider: '', apiKey: '', model: '', embeddingModel: '', defaultMeta: NO_DEFAULT_META });
  };

  const names = off.map((c) => c.name);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return (
    <aside className="ai-off" aria-label="Turned-off connections">
      <strong>
        {list} {off.length > 1 ? 'are' : 'is'} turned off
      </strong>
      <p className="small">
        Cadence now connects only to your own AI gateway. What you saved is kept on this device, and Cadence does not use
        it. If a later version turns {off.length > 1 ? 'them' : 'it'} back on, it works again.
      </p>
      <div className="ai-off__actions">
        {off.map((view) => (
          <Button
            key={view.id}
            type="button"
            variant="ghost"
            icon={<IcTrash size={16} />}
            aria-label={`Remove ${view.name}`}
            onClick={() => void remove(view)}
          >
            {off.length > 1 ? `Remove ${view.name}` : 'Remove saved key'}
          </Button>
        ))}
      </div>
    </aside>
  );
}
