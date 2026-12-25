import { useEffect, useRef } from 'react';
import { useSession } from '../../providers/AuthContext';
import { useAppDataActions, usePersistStatus } from '../../providers/AppDataContext';
import { useFeatures } from '../../lib/features';
import type { AppData } from '../../model';
import { agentWritesHeld } from '../../lib/agentAccess/hold';
import { AGENT_WRITES, parseAgentGrants } from '../../lib/agentAccess/scope';
import type { AgentRequest } from '../../lib/agentAccess/view';
import type { AgentWriteOutcome, AgentWriteRequest } from '../../lib/agentAccess/write';

const NOT_SAVED =
  'The change is in Cadence but could not be written to disk yet, and Cadence shows the user why. Do not make it again; tell the user.';

/**
 * Answers what AI agents ask, from the live workspace. Main decides whether a request may be asked at all and sends
 * the open lists with it; the filter and the masks are in `lib/agentAccess/view`, the changes in `lib/agentAccess/write`.
 *
 * It listens only while the app is unlocked and the workspace has loaded. Settings whose stamp is not the workspace's
 * own (an older copy of the settings file, a restored backup) open nothing.
 */
export function AgentAccessBridge() {
  const { phase } = useSession();
  const { ready } = usePersistStatus();
  const { features } = useFeatures();
  const { getLatestSnapshot, isWorkspaceUnreadable, isPersistBlocked, setAgentAccessStamp, flushPendingSave, update } = useAppDataActions();
  const active = phase === 'open' && ready && features.agentAccess;
  const live = useRef({ active, getLatestSnapshot, isWorkspaceUnreadable, isPersistBlocked, flushPendingSave, update });
  live.current = { active, getLatestSnapshot, isWorkspaceUnreadable, isPersistBlocked, flushPendingSave, update };

  useEffect(() => {
    const api = window.cadence?.agentAccess;
    if (!active || !api) return;

    const change = async (request: AgentWriteRequest, { grants, stamp, newId }: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const [{ writeForAgent }, { agentNoteBody, agentTaskBody }] = await Promise.all([
        import('../../lib/agentAccess/write'),
        import('../../lib/agentAccess/noteBody'),
      ]);
      const s = live.current;
      if (!s.active) return { ok: false, error: 'locked' };
      if (s.isWorkspaceUnreadable()) return { ok: false, error: 'not_ready' };
      if (s.isPersistBlocked()) return { ok: false, error: 'not_writable' };
      // Nothing below waits before the change is made, so one check is enough.
      if (agentWritesHeld()) return { ok: false, error: 'not_ready' };
      if (typeof stamp !== 'string' || !stamp) return { ok: false, error: 'confirm_again' };
      if (typeof newId !== 'string' || !/^[0-9a-f-]{36}$/.test(newId)) return { ok: false, error: 'bad_request' };
      const open = parseAgentGrants(grants);
      const ctx = { now: new Date(), newId, noteBody: agentNoteBody, taskBody: agentTaskBody };
      const attempt = (data: AppData): AgentWriteOutcome | null => (data.agentAccessStamp === stamp ? writeForAgent(data, open, request, ctx) : null);

      // A first look without writing: what is refused or already there must not cause a save.
      const look = attempt(s.getLatestSnapshot());
      if (!look) return { ok: false, error: 'confirm_again' };
      if (!look.ok) return { ok: false, error: look.error };
      if (!look.undo) return { ok: true, answer: look.answer };
      // Checked again and made in one step, on the workspace as it is at that moment.
      let made: AgentWriteOutcome | null = null;
      const written = s.update((data) => {
        made = attempt(data);
        return made?.ok ? made.data : data;
      });
      const outcome = made as AgentWriteOutcome | null;
      if (!written) return { ok: false, error: 'not_writable' };
      if (!outcome) return { ok: false, error: 'confirm_again' };
      if (!outcome.ok) return { ok: false, error: outcome.error };
      const saved = await s.flushPendingSave().then(
        () => !live.current.isPersistBlocked(),
        () => false,
      );
      const result = { ...outcome.answer.result, ...(saved ? {} : { saved: false, warning: NOT_SAVED }) };
      return { ok: true, answer: { ...outcome.answer, result }, undo: outcome.undo };
    };

    const answer = async (raw: unknown): Promise<Record<string, unknown>> => {
      const body = raw as Record<string, unknown> & { request: AgentWriteRequest };
      if (AGENT_WRITES.includes(body.request?.tool)) return change(body.request, body);
      const { answerAgent } = await import('../../lib/agentAccess/view');
      // The app may have locked while the module loaded.
      const s = live.current;
      if (!s.active) return { ok: false, error: 'locked' };
      if (s.isWorkspaceUnreadable()) return { ok: false, error: 'not_ready' };
      const { request, grants, stamp } = raw as { request: AgentRequest; grants: unknown; stamp: unknown };
      const data = s.getLatestSnapshot();
      if (typeof stamp !== 'string' || !stamp || data.agentAccessStamp !== stamp) return { ok: false, error: 'confirm_again' };
      return { ok: true, answer: answerAgent(data, parseAgentGrants(grants), request) };
    };

    return api.onRequest((raw) => {
      const requestId = (raw as { requestId?: unknown } | null)?.requestId;
      if (typeof requestId !== 'string') return;
      answer(raw).then(
        (outcome) => api.answer({ ...outcome, requestId }),
        () => api.answer({ requestId, ok: false, error: 'failed' }),
      );
    });
  }, [active]);

  // A pause gets a new stamp without the settings screen. Only a workspace that held the one before takes it over.
  useEffect(
    () =>
      window.cadence?.agentAccess?.onRestamped(({ from, to }) => {
        const held = getLatestSnapshot().agentAccessStamp;
        if (!ready || isPersistBlocked() || !held || !from.includes(held)) return;
        setAgentAccessStamp(to);
        // At once: until it is on disk, an older settings file put back would still match. A failure is reported by saving itself.
        void flushPendingSave().catch(() => {});
      }),
    [ready, isPersistBlocked, getLatestSnapshot, setAgentAccessStamp, flushPendingSave],
  );

  return null;
}
