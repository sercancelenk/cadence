import { useCopy } from '../../lib/clipboard';
import { IcAlertTriangle, IcCheck, IcCopy } from '../icons';
import { Tooltip } from './Tooltip';
import { t } from '../../lib/i18n';

export type CopyContentPayload = {
  text: string;
  /** When set, written as `text/html` next to `text/plain`. */
  html?: string;
};

export type CopyContentButtonProps = {
  /** False renders nothing at all (empty or hidden content). */
  hasContent: boolean;
  /** Read-only snapshot of the content, taken at click time. */
  getPayload: () => CopyContentPayload | null;
};

const COPY_KEY = 'content';

/**
 * Overlay "copy content" button pinned to the top right of its positioned parent (`.copy-surface`).
 * Revealed on hover / focus-within of that surface (always on touch). It only reads: it never edits the
 * document, and `mousedown` is cancelled so the editor keeps its caret and selection.
 */
export function CopyContentButton({ hasContent, getPayload }: CopyContentButtonProps) {
  const { copy, statusOf } = useCopy();
  const status = statusOf(COPY_KEY);
  if (!hasContent) return null;

  const onClick = () => {
    const payload = getPayload();
    if (!payload) return;
    void copy(COPY_KEY, payload.text, payload.html);
  };

  const label = status === 'copied' ? t('Copied') : status === 'failed' ? t('Copy failed') : t('Copy content');

  return (
    <div className="copy-content">
      <Tooltip label={label} placement="bottom">
        <button
          type="button"
          className={`copy-content__btn${status !== 'idle' ? ` copy-content__btn--${status}` : ''}`}
          aria-label={t('Copy content')}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onClick}
        >
          {status === 'copied' ? (
            <IcCheck size={15} />
          ) : status === 'failed' ? (
            <IcAlertTriangle size={15} />
          ) : (
            <IcCopy size={15} />
          )}
        </button>
      </Tooltip>
      <span className="sr-only" role="status">
        {status === 'copied' ? t('Copied') : status === 'failed' ? t('Copy failed') : ''}
      </span>
    </div>
  );
}
