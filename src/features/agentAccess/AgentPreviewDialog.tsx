import { useMemo } from 'react';
import { AppModal } from '../../components/ui/AppModal';
import { useAppDataActions } from '../../providers/AppDataContext';
import { previewForAgent } from '../../lib/agentAccess/view';
import type { AgentGrants } from '../../lib/agentAccess/scope';
import { t, tn } from '../../lib/i18n';

export type PreviewTarget = {
  name: string;
  list: { noteList: string } | { taskList: string } | 'unlistedNotes';
};

const SHOWN = 100;
const TEXT_CHARS = 4_000;

/** One list as an assistant reads it, before it is opened as well, with a way to hide single records. */
export function AgentPreviewDialog({ target, grants, onHide, onClose }: {
  target: PreviewTarget;
  grants: AgentGrants;
  onHide: (kind: 'note' | 'task', id: string, hide: boolean) => void;
  onClose: () => void;
}) {
  const { getLatestSnapshot } = useAppDataActions();
  const rows = useMemo(() => previewForAgent(getLatestSnapshot(), grants, target.list), [getLatestSnapshot, grants, target.list]);
  const kind = typeof target.list === 'object' && 'taskList' in target.list ? 'task' : 'note';
  const visible = rows.filter((r) => !r.hiddenFromAgents);
  const masked = visible.reduce((sum, r) => sum + r.hidden, 0);
  const noun = (n: number) => (kind === 'task' ? tn(n, '{n} task', '{n} tasks') : tn(n, '{n} note', '{n} notes'));

  return (
    <AppModal title={t('{list}, as an assistant sees it', { list: target.name })} onClose={onClose} size="lg" showCloseButton>
      <div className="stack agent-access">
        <p className="muted">
          {noun(visible.length)}
          {masked > 0 ? `, ${tn(masked, '{n} hidden value', '{n} hidden values')}` : `, ${t('nothing hidden')}`}
          {'. '}
          {t('Look for passwords Cadence missed. Hidden notes and tasks count once you save the lists.')}
        </p>
        {rows.slice(0, SHOWN).map((r) => (
          <details key={r.id} className="agent-access__record">
            <summary>
              <span className={r.hiddenFromAgents ? 'muted' : undefined}>{r.title || t('Untitled')}</span>
              {r.archived ? <span className="muted small"> · {t('archived')}</span> : null}
              {r.labels.length > 0 ? <span className="muted small"> · {t('Labels: {names}', { names: r.labels.join(', ') })}</span> : null}
              {r.hidden > 0 ? <span className="muted small"> · {t('{n} hidden', { n: r.hidden })}</span> : null}
            </summary>
            <label className="row">
              <input type="checkbox" checked={r.hiddenFromAgents} onChange={(e) => onHide(kind, r.id, e.target.checked)} />
              <span>{t('Hide from assistants')}</span>
            </label>
            <pre className="agent-access__code">
              {r.text.slice(0, TEXT_CHARS) || (r.archived ? t('Assistants see only the title and the date it was finished.') : t('No text.'))}
              {r.text.length > TEXT_CHARS ? '…' : ''}
            </pre>
          </details>
        ))}
        {rows.length > SHOWN ? <p className="muted small">{t('Showing the first {n}.', { n: SHOWN })}</p> : null}
      </div>
    </AppModal>
  );
}
