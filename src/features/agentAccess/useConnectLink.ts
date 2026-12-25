import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../../components/ui/Toast';
import { useFeatures } from '../../lib/features';
import { agentAccessAvailable } from './AgentAccessSettings';
import { askToConnect } from './connectRequest';

/** Opens the connect wizard when an agent's link asks for it. Any program can send that link, so an open window or dialog always wins. */
export function useConnectLink() {
  const navigate = useNavigate();
  const toast = useToast();
  const { features } = useFeatures();
  const allowed = features.agentAccess;

  useEffect(
    () =>
      window.cadence?.agentAccess?.onConnectAsked?.((agent) => {
        if (!allowed || !agentAccessAvailable()) return;
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) {
          toast.showInfo('An agent asked to connect', 'Close the open window first, then ask the agent again.');
          return;
        }
        askToConnect(agent);
        navigate('/settings#agent-access');
      }),
    [allowed, navigate, toast],
  );
}
