import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../../components/ui/Toast';
import { useFeatures } from '../../lib/features';
import { agentAccessAvailable } from './AgentAccessSettings';
import { askToConnect } from './connectRequest';
import { t, tc } from '../../lib/i18n';

/** The user is in a text field that holds something. Notes are saved as they are typed; a new list's name is not. */
function typing(): boolean {
  const at = document.activeElement;
  return (at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement) && at.type !== 'checkbox' && at.value.trim() !== '';
}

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
          toast.showInfo(t('An assistant asked to connect'), t('Close the open window first, then ask it again.'));
          return;
        }
        const open = () => {
          askToConnect(agent);
          navigate('/settings#agent-access');
        };
        // Leaving a page can drop what is typed there and not saved yet, so then the user decides.
        if (typing()) toast.show({ kind: 'info', title: t('An assistant asked to connect'), durationMs: 20_000, action: { label: tc('action', 'Open'), onClick: open } });
        else open();
      }),
    [allowed, navigate, toast],
  );
}
