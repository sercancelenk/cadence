import { useState } from 'react';
import { useCopy } from '../../lib/clipboard';
import { useAppData } from '../../AppDataContext';
import { useFeatures } from '../../lib/features';
import { listConnections, providerLabel, resolveConnection, type ConnectionView } from '../../lib/ai/connections';
import { DEFAULT_CONNECTION_ID, MAX_AI_CONNECTIONS } from '../../model';
import type { AIConnection } from '../../model';
import type { AISettingsPatch } from '../../core/actions';
import { Button } from '../ui/Button';
import { IcTrash } from '../icons';
import { useConfirm } from '../ui/ConfirmProvider';
import { ConnectionForm } from './ConnectionForm';

function hostOf(baseUrl: string | undefined): string {
  try {
    return baseUrl ? new URL(baseUrl).host : '';
  } catch {
    return '';
  }
}

const GATEWAY_KEYS = ['baseUrl', 'gatewayFormat', 'authHeader', 'authScheme', 'requestPath', 'maxTokensField'] as const;

/** Applies what ConnectionForm saves (the `updateAISettings` patch shape) to an extra connection. */
function connectionFromPatch(
  existing: AIConnection | undefined,
  id: string,
  name: string,
  patch: AISettingsPatch,
): AIConnection {
  const next: AIConnection = {
    ...(existing ?? { id, name, provider: 'gateway' }),
    id,
    name,
    provider: patch.provider || existing?.provider || 'gateway',
    apiKey: patch.apiKey?.trim() || undefined,
    model: patch.model?.trim() || undefined,
    embeddingModel: patch.embeddingModel?.trim() || undefined,
  };
  // Gateway fields are only in the patch when a gateway is selected; otherwise they stay as they were.
  for (const key of GATEWAY_KEYS) {
    if (key in patch) (next as unknown as Record<string, unknown>)[key] = (patch as Record<string, unknown>)[key] || undefined;
  }
  if ('extraHeaders' in patch) next.extraHeaders = patch.extraHeaders?.length ? patch.extraHeaders : undefined;
  // A hosted provider has no address, headers or path of its own; leftovers from a gateway would
  // only show up as a misleading host in the list and keep tokens that nothing uses.
  if (next.provider !== 'gateway') {
    for (const key of GATEWAY_KEYS) delete (next as unknown as Record<string, unknown>)[key];
    delete next.extraHeaders;
  }
  // A probe describes the connection as it was; if what it talks to changed, it is stale.
  const changed =
    !existing ||
    existing.provider !== next.provider ||
    existing.model !== next.model ||
    existing.baseUrl !== next.baseUrl ||
    existing.gatewayFormat !== next.gatewayFormat;
  if (changed) {
    next.capabilities = undefined;
    next.probedAt = undefined;
    // The user vouched for the connection as it was; a different model or address is a new question.
    next.jsonOverride = undefined;
  }
  // Permission to receive people data was given to a specific destination. If the provider or
  // the address changes, it is a different destination and the user is asked again (the switch).
  if (existing && (existing.provider !== next.provider || existing.baseUrl !== next.baseUrl)) {
    next.allowPeopleData = undefined;
  }
  return next;
}

/** What the last Test connection found, in the user's words. */
function testedChip(view: ConnectionView): string {
  if (!view.probed) return 'Not tested';
  if (view.capabilities.includes('json')) return 'Tested';
  return view.jsonOverride ? 'Allowed by you' : 'Some tools may fail';
}

/**
 * What AI may see, and (folded away until it is used) extra connections and which one each kind of
 * task uses. The default connection itself is edited in the form above this component. Hosted
 * providers that are turned off are not listed here; `HostedProvidersOff` shows them.
 */
export function AiConnectionsSettings() {
  const { data, updateAISettings, upsertAIConnection, patchAIConnection, removeAIConnection, setAIRoute } = useAppData();
  const { features } = useFeatures();
  const { confirm } = useConfirm();
  const { copy, statusOf } = useCopy();
  const ai = data.aiSettings;
  const saved = listConnections(ai);
  const views = saved.filter((v) => !v.turnedOff);
  const extras = ai?.connections ?? [];
  const defaultView = saved.find((v) => v.isDefault);
  const single = views.length === 1 && views[0]!.isDefault ? views[0]! : null;
  const hasExtras = views.some((v) => !v.isDefault);
  const hasRoute = !!(ai?.routing?.content || ai?.routing?.people);

  /** `null` = closed, `'new'` = adding, otherwise the id being edited. */
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [name, setName] = useState('');

  const startEdit = (id: string | 'new') => {
    setEditing(id);
    setName(id === 'new' ? '' : (extras.find((c) => c.id === id)?.name ?? ''));
  };
  const editingConnection = editing && editing !== 'new' ? extras.find((c) => c.id === editing) : undefined;

  const saveConnection = (patch: AISettingsPatch) => {
    const id = editingConnection?.id ?? globalThis.crypto.randomUUID();
    const next = connectionFromPatch(editingConnection, id, name.trim(), patch);
    upsertAIConnection(next);
    setEditing(null);
  };

  const setPeopleAllowed = (view: ConnectionView, allowed: boolean) => {
    if (view.isDefault) updateAISettings({ defaultMeta: { allowPeopleData: allowed } });
    else patchAIConnection(view.id, { allowPeopleData: allowed });
  };

  const setJsonOverride = (view: ConnectionView, allowed: boolean) => {
    if (view.isDefault) updateAISettings({ defaultMeta: { jsonOverride: allowed || undefined } });
    else patchAIConnection(view.id, { jsonOverride: allowed || undefined });
  };

  const removeInstructions = async (key: 'systemPrompt' | 'extractionGuidance', label: string) => {
    const ok = await confirm({
      title: 'Remove these instructions?',
      description: `Your ${label.toLowerCase()} will be deleted from this device. Copy them first if you want to keep them.`,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (ok) updateAISettings({ [key]: '' });
  };

  const removeConnection = async (view: ConnectionView) => {
    const ok = await confirm({
      title: 'Remove connection?',
      description: `“${view.name}” and its saved key will be removed from this device. What used it goes back to the main connection.`,
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!ok) return;
    // The action works on the latest data and also removes any routing that pointed here.
    removeAIConnection(view.id);
    if (editing === view.id) setEditing(null);
  };

  const setRoute = (key: 'content' | 'people', id: string) => setAIRoute(key, id);

  const routeSelect = (key: 'content' | 'people', label: string, disabled: boolean) => {
    const routed = ai?.routing?.[key];
    const target = routed ? saved.find((v) => v.id === routed) : undefined;
    const exists = !routed || !!target;
    const resolved = resolveConnection(ai, key, '');
    const off = !resolved.ok && resolved.reason === 'provider-off' ? resolved.name : '';
    return (
      <div className="field">
        <label>
          <span>{label}</span>
          <select
            className="input"
            value={routed && exists ? routed : DEFAULT_CONNECTION_ID}
            disabled={disabled}
            onChange={(e) => setRoute(key, e.target.value)}
          >
            <option value={DEFAULT_CONNECTION_ID}>
              {defaultView ? `Main connection (${defaultView.name}${defaultView.turnedOff ? ', turned off' : ''})` : 'Main connection'}
            </option>
            {views
              .filter((v) => !v.isDefault)
              .map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            {target?.turnedOff && !target.isDefault ? <option value={target.id}>{target.name} (turned off)</option> : null}
          </select>
        </label>
        {!exists ? (
          <span className="muted small" style={{ display: 'block', marginTop: 4 }}>
            The connection selected here no longer exists; the main connection is used.
          </span>
        ) : null}
        {off ? (
          <span className="small" style={{ display: 'block', marginTop: 4 }}>
            {off} is turned off, so nothing is sent until you choose another connection.
          </span>
        ) : null}
      </div>
    );
  };

  const legacy = [
    { key: 'systemPrompt' as const, label: 'System instructions', copy: 'Copy system instructions', remove: 'Remove system instructions', text: ai?.systemPrompt?.trim() },
    { key: 'extractionGuidance' as const, label: 'Extraction instructions', copy: 'Copy extraction instructions', remove: 'Remove extraction instructions', text: ai?.extractionGuidance?.trim() },
  ].filter((l) => l.text);

  const permissions = (view: ConnectionView, alone: boolean) => (
    <>
      <label className="ai-conn__switch">
        <input
          type="checkbox"
          aria-label={`Allow people data on ${view.name}`}
          checked={view.allowsPeopleData}
          disabled={!features.aiPeople}
          onChange={(e) => setPeopleAllowed(view, e.target.checked)}
        />
        <span className="small">{alone ? 'AI may read 1:1 notes and feedback' : '1:1 notes and feedback'}</span>
      </label>
      {view.probed && !view.capabilities.includes('json') ? (
        <label className="ai-conn__switch">
          <input
            type="checkbox"
            aria-label={`Use ${view.name} for JSON tasks anyway`}
            checked={view.jsonOverride}
            onChange={(e) => setJsonOverride(view, e.target.checked)}
          />
          <span className="small">Use it for tools such as Extract tasks although the test failed</span>
        </label>
      ) : null}
    </>
  );

  return (
    <div className="ai-connections">
      {single ? <div className="ai-permissions">{permissions(single, true)}</div> : null}
      {views.length > 0 ? (
        <p className="muted small">
          Off means AI never gets your 1:1 notes and feedback. A model on this computer is allowed from the start; if it
          passes requests on to another service, switch this off.
        </p>
      ) : null}
      {!features.aiPeople ? (
        <p className="small">Your organization turned off AI for 1:1 notes and feedback.</p>
      ) : null}

      <details className="ai-more" open={hasExtras || hasRoute}>
        <summary>Use more than one gateway</summary>
        {hasExtras ? (
          <ul className="ai-conn-list" aria-label="Connections">
            {views.map((view) => (
              <li key={view.id} className="ai-conn" aria-label={view.name}>
                <div className="ai-conn__main">
                  <strong>{view.name}</strong>
                  <span className="muted small">
                    {[hostOf(view.settings.baseUrl) || providerLabel(view.settings.provider!), view.isDefault ? 'main connection, edited above' : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </div>
                <span className="ai-conn__chip">{testedChip(view)}</span>
                {view.capabilities.includes('vision') ? <span className="ai-conn__chip">Reads images</span> : null}
                {view.capabilities.includes('streaming') ? <span className="ai-conn__chip">Live replies</span> : null}
                {permissions(view, false)}
                {!view.isDefault ? (
                  <div className="ai-conn__actions">
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={`Edit ${view.name}`}
                      disabled={!!editing}
                      onClick={() => startEdit(view.id)}
                    >
                      Edit
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      icon={<IcTrash size={16} />}
                      aria-label={`Remove ${view.name}`}
                      onClick={() => void removeConnection(view)}
                    >
                      Remove
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        {editing ? (
          <div className="ai-conn-editor">
            <label className="field">
              <span>Connection name</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Company gateway" />
            </label>
            <ConnectionForm
              key={editing}
              saved={editingConnection}
              savedCapabilities={editingConnection?.capabilities}
              allowDisabled={false}
              canRemove={false}
              saveBlocked={!name.trim()}
              extraDirty={!!editingConnection && name.trim() !== editingConnection.name}
              onSave={saveConnection}
              onRemove={() => {}}
              onProbed={(meta) => {
                // A probe finishes seconds after it started; patching by id on the latest data means
                // it can never bring back a connection that was removed meanwhile.
                if (editingConnection) patchAIConnection(editingConnection.id, meta);
              }}
            />
            <Button type="button" variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
          </div>
        ) : (
          <>
            <Button
              type="button"
              variant="secondary"
              disabled={extras.length >= MAX_AI_CONNECTIONS}
              onClick={() => startEdit('new')}
            >
              Add connection
            </Button>
            {extras.length >= MAX_AI_CONNECTIONS ? (
              <span className="muted small"> You can keep up to {MAX_AI_CONNECTIONS} connections.</span>
            ) : null}
          </>
        )}

        {hasExtras || hasRoute ? (
          <>
            <h4 className="ai-section-title">Which one to use</h4>
            {routeSelect('content', 'Notes and tasks', false)}
            {routeSelect('people', '1:1 notes, feedback and tasks of a person', !features.aiPeople)}
          </>
        ) : null}
      </details>

      {legacy.length > 0 ? (
        <div className="ai-legacy">
          <h5 className="ai-legacy__title">Previous instructions</h5>
          <p className="muted small">
            {features.aiFocusNote
              ? 'Older versions let you type your own instructions. They are kept and still applied as a short focus note (plain text, up to 200 characters) for Ask AI and Extract tasks. Remove them if you no longer want that.'
              : 'Older versions let you type your own instructions. They are kept, but focus notes are turned off by your organization, so they are not applied.'}
          </p>
          {legacy.map((l) => (
            <div key={l.key} className="ai-legacy__item">
              <div className="small">{l.label}</div>
              <pre className="ai-legacy__text">{l.text}</pre>
              <Button
                type="button"
                variant="ghost"
                aria-label={l.copy}
                onClick={() => void copy(l.key, l.text ?? '')}
              >
                {statusOf(l.key) === 'copied' ? 'Copied' : statusOf(l.key) === 'failed' ? 'Could not copy' : 'Copy'}
              </Button>
              <Button type="button" variant="ghost" aria-label={l.remove} onClick={() => void removeInstructions(l.key, l.label)}>
                Remove
              </Button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
