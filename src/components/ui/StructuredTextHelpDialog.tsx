import { IcBraces, IcHelpCircle, IcLayoutGrid, IcPencil } from '../icons';
import { AppModal } from './AppModal';
import { t, tx } from '../../lib/i18n';

export type StructuredTextHelpDialogProps = {
  onClose: () => void;
};

export function StructuredTextHelpDialog({ onClose }: StructuredTextHelpDialogProps) {
  return (
    <AppModal
      title={t('JSON / YAML editor guide')}
      icon={<IcHelpCircle size={18} />}
      onClose={onClose}
      size="xl"
      layout="flex"
      showCloseButton
      bodyClassName="ai-dialog__scroll structured-text-help"
      footer={
        <div className="app-modal__actions">
          <button type="button" className="app-modal__btn-confirm" onClick={onClose}>
            {t('Got it')}
          </button>
        </div>
      }
    >
      <section className="structured-text-help__section">
        <h3 className="structured-text-help__heading">{t('What this is')}</h3>
        <p>
          {t('A workspace scratch pad for structured data — not a note or todo. Everything auto-saves to your workspace as you type.')}
        </p>
      </section>

      <section className="structured-text-help__section">
        <h3 className="structured-text-help__heading">
          <IcPencil size={14} aria-hidden />
          {t('Edit mode')}
        </h3>
        <ul>
          <li>
            {tx(
              'Open multiple documents as tabs — <b>＋</b> adds a tab, double-click a tab to rename it, and each tab keeps its own content, language, and mode.',
              { b: (c) => <strong>{c}</strong> },
            )}
          </li>
          <li>
            {tx(
              '<b>JSON</b> / <b>YAML</b> show what the text is; click the other one to convert the whole document. You are asked first when something cannot be carried over (YAML comments, repeated keys, very long numbers), and undo brings back the text and its language.',
              { b: (c) => <strong>{c}</strong> },
            )}
          </li>
          <li>
            {t(
              'If the text already is the other language (YAML pasted into a JSON tab), only the label changes. Text with a syntax error is not converted: the message names the line to fix.',
            )}
          </li>
          <li>
            {tx(
              'Toolbar: <b>Format</b>, <b>Compact</b>, <b>Stringify</b> (JSON), fold/unfold blocks, copy, and in-document search.',
              { b: (c) => <strong>{c}</strong> },
            )}
          </li>
          <li>
            {tx(
              '<b>Format</b> changes layout only, so comments, numbers and repeated keys stay as written. It also applies high-confidence paste cleanup (stringified JSON, single-quoted / Kibana doubled quotes, assignment wrappers, markdown fences). If the document is structurally broken (missing commas, unclosed strings, mismatched brackets), Format leaves it unchanged and the gutter lists each issue — it never invents missing syntax.',
              { b: (c) => <strong>{c}</strong> },
            )}
          </li>
          <li>{t('Invalid syntax is flagged inline — status shows the first error line.')}</li>
        </ul>
      </section>

      <section className="structured-text-help__section">
        <h3 className="structured-text-help__heading">
          <IcLayoutGrid size={14} aria-hidden />
          {t('Diff mode')}
        </h3>
        <p>
          {tx(
            'Compare two versions side by side. <b>Edit, Left, and Right are three separate buffers</b> — changing one does not change the others.',
            { b: (c) => <strong>{c}</strong> },
          )}
        </p>
        <ul>
          <li>
            {t(
              'First time you open Diff, Left and Right are seeded from Edit once. After that they stay independent, with their own JSON / YAML choice for both sides.',
            )}
          </li>
          <li>{t('Both panes are fully editable — paste, delete lines, and type as in Edit mode.')}</li>
          <li>
            {tx(
              '<b>Line + summary</b> — line diff plus a structural summary (renames, added/removed keys, value changes).',
              { b: (c) => <strong>{c}</strong> },
            )}
          </li>
          <li>
            {tx('<b>Line only</b> / <b>Summary only</b> — focus on one view.', { b: (c) => <strong>{c}</strong> })}
          </li>
          <li>
            {t(
              'Click a summary row to jump to that field in the matching pane (opens search if the path cannot be located).',
            )}
          </li>
        </ul>
      </section>

      <section className="structured-text-help__section">
        <h3 className="structured-text-help__heading">
          <IcBraces size={14} aria-hidden />
          {t('Align keys (Diff)')}
        </h3>
        <p>
          {tx(
            'Off by default so editing feels like Edit mode. Turn on when you want to <i>read</i> line diffs more easily — keys are sorted visually on both sides so matching fields line up.',
            { i: (c) => <em>{c}</em> },
          )}
        </p>
        <ul>
          <li>
            {t(
              'Only changes what you see: both sides are read-only while it is on, and your own text comes back when you turn it off.',
            )}
          </li>
          <li>{t('Reduces false highlights when key order differs but values match.')}</li>
        </ul>
      </section>

      <section className="structured-text-help__section">
        <h3 className="structured-text-help__heading">{t('Summary panel')}</h3>
        <ul>
          <li>
            {tx('<b>Possible renames</b> — same value, different field name on Left vs Right.', { b: (c) => <strong>{c}</strong> })}
          </li>
          <li>
            {tx('<b>Only on Left / Right</b> — keys that exist on one side only.', { b: (c) => <strong>{c}</strong> })}
          </li>
          <li>
            {tx('<b>Changed values</b> — same path, different leaf value.', { b: (c) => <strong>{c}</strong> })}
          </li>
          <li>{tx('Filter chips: <b>All</b>, <b>Keys</b>, <b>Values</b>.', { b: (c) => <strong>{c}</strong> })}</li>
        </ul>
      </section>

      <section className="structured-text-help__section structured-text-help__section--shortcuts">
        <h3 className="structured-text-help__heading">{t('Shortcuts')}</h3>
        <dl className="structured-text-help__shortcuts">
          <div>
            <dt>
              <kbd>⌘</kbd> <kbd>F</kbd>
            </dt>
            <dd>{t('Find in document (Edit) or focused Diff pane')}</dd>
          </div>
          <div>
            <dt>
              <kbd>⌘</kbd> <kbd>G</kbd>
            </dt>
            <dd>{t('Find next match')}</dd>
          </div>
          <div>
            <dt>
              <kbd>Tab</kbd>
            </dt>
            <dd>{t('Indent selection')}</dd>
          </div>
          <div>
            <dt>{t('Gutter ▸ / ▾')}</dt>
            <dd>{t('Collapse or expand nested blocks')}</dd>
          </div>
        </dl>
      </section>
    </AppModal>
  );
}
