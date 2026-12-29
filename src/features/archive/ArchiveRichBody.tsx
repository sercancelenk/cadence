import { lazy, Suspense } from 'react';
import { useAccount } from '../../providers/AccountContext';
import type { RichTextBodyFormat } from '../../lib/richText';
import type { RichTextAttachmentScope } from '../../lib/richTextAttachmentUri';
import { t } from '../../lib/i18n';

// Loaded only when an entry with a body is selected, so the editor stack stays out of the Archive chunk.
const RichTextDocumentPane = lazy(() =>
  import('../../components/ui/RichTextDocumentPane').then((m) => ({ default: m.RichTextDocumentPane })),
);

type Props = {
  recordId: string;
  body: string;
  format: RichTextBodyFormat | undefined;
  documentKind: RichTextAttachmentScope['documentKind'];
};

/** Read-only rendering of one selected record's body (same pane the version history uses). */
export function ArchiveRichBody({ recordId, body, format, documentKind }: Props) {
  const { user } = useAccount();
  if (!body.trim()) return <p className="muted small">{t('No content.')}</p>;
  return (
    <Suspense fallback={<p className="muted small">{t('Loading…')}</p>}>
      <RichTextDocumentPane
        editorKey={`archive-${documentKind}-${recordId}`}
        value={body}
        valueFormat={format ?? 'markdown'}
        editable={false}
        minHeight={160}
        attachmentScope={{ documentKind, documentId: recordId }}
        attachmentUserId={user?.id ?? 'anonymous'}
        chromeHint={t('Read-only preview')}
        noteLook={documentKind === 'note'}
      />
    </Suspense>
  );
}
