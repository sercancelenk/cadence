import { useEffect, useRef } from 'react';
import { useSession } from '../../providers/AuthContext';
import { useAppDataActions, usePersistStatus } from '../../providers/AppDataContext';
import { useFeatures } from '../../lib/features';
import { parseAgentGrants } from '../../lib/agentAccess/scope';
import type { AgentRequest } from '../../lib/agentAccess/view';

/**
 * Answers what AI agents ask, from the live workspace. Main decides whether a request may be asked at all and sends
 * the open lists with it; the filter and the masks are in `lib/agentAccess/view`. Reads only.
 *
 * It listens only while the app is unlocked and the workspace has loaded. Settings whose stamp is not the workspace's
 * own (an older copy of the settings file, a restored backup) open nothing.
 */
export function AgentAccessBridge() {
  const { phase } = useSession();
  const { ready } = usePersistStatus();
  const { features } = useFeatures();
  const { getLatestSnapshot, isWorkspaceUnreadable, isPersistBlocked, setAgentAccessStamp, flushPendingSave } = useAppDataActions();
  const active = phase === 'open' && ready && features.agentAccess;
  const live = useRef({ active, getLatestSnapshot, isWorkspaceUnreadable });
  live.current = { active, getLatestSnapshot, isWorkspaceUnreadable };

  useEffect(() => {
    const api = window.cadence?.agentAccess;
    if (!active || !api) return;

    const answer = async (raw: unknown): Promise<Record<string, unknown>> => {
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
