import { IcBraces, IcHelpCircle, IcLayoutGrid, IcPencil } from '../icons';
import { AppModal } from './AppModal';

export type StructuredTextHelpDialogProps = {
  onClose: () => void;
};

export function StructuredTextHelpDialog({ onClose }: StructuredTextHelpDialogProps) {
  return (
    <AppModal
      title="JSON / YAML editor guide"
      icon={<IcHelpCircle size={18} />}
      onClose={onClose}
      size="xl"
      layout="flex"
      showCloseButton
      bodyClassName="ai-dialog__scroll structured-text-help"
      footer={
        <div className="app-modal__actions">
          <button type="button" className="app-modal__btn-confirm" onClick={onClose}>
            Got it
          </button>
        </div>
      }
    >
      <section className="structured-text-help__section">
        <h3 className="structured-text-help__heading">What this is</h3>
        <p>
          A workspace scratch pad for structured data — not a note or todo. Everything auto-saves
          to your workspace as you type.
        </p>
      </section>

      <section className="structured-text-help__section">
        <h3 className="structured-text-help__heading">
          <IcPencil size={14} aria-hidden />
          Edit mode
        </h3>
        <ul>
          <li>
            Open multiple documents as tabs — <strong>＋</strong> adds a tab, double-click a tab to
            rename it, and each tab keeps its own content, language, and mode.
          </li>
          <li>
            <strong>JSON</strong> / <strong>YAML</strong> show what the text is; click the other one to
            convert the whole document. You are asked first when something cannot be carried over (YAML
            comments, repeated keys, very long numbers), and undo brings back the text and its language.
          </li>
          <li>
            If the text already is the other language (YAML pasted into a JSON tab), only the label
            changes. Text with a syntax error is not converted: the message names the line to fix.
          </li>
          <li>
            Toolbar: <strong>Format</strong>, <strong>Compact</strong>, <strong>Stringify</strong>{' '}
            (JSON), fold/unfold blocks, copy, and in-document search.
          </li>
          <li>
            <strong>Format</strong> changes layout only, so comments, numbers and repeated keys stay as
            written. It also applies high-confidence paste cleanup
            (stringified JSON, single-quoted / Kibana doubled quotes, assignment wrappers,
            markdown fences). If the document is structurally broken (missing commas, unclosed
            strings, mismatched brackets), Format leaves it unchanged and the gutter lists each
            issue — it never invents missing syntax.
          </li>
          <li>Invalid syntax is flagged inline — status shows the first error line.</li>
        </ul>
      </section>

      <section className="structured-text-help__section">
        <h3 className="structured-text-help__heading">
          <IcLayoutGrid size={14} aria-hidden />
          Diff mode
        </h3>
        <p>
          Compare two versions side by side. <strong>Edit, Left, and Right are three separate
          buffers</strong> — changing one does not change the others.
        </p>
        <ul>
          <li>
            First time you open Diff, Left and Right are seeded from Edit once. After that they
            stay independent, with their own JSON / YAML choice for both sides.
          </li>
          <li>Both panes are fully editable — paste, delete lines, and type as in Edit mode.</li>
          <li>
            <strong>Line + summary</strong> — line diff plus a structural summary (renames,
            added/removed keys, value changes).
          </li>
          <li>
            <strong>Line only</strong> / <strong>Summary only</strong> — focus on one view.
          </li>
          <li>
            Click a summary row to jump to that field in the matching pane (opens search if the
            path cannot be located).
          </li>
        </ul>
      </section>

      <section className="structured-text-help__section">
        <h3 className="structured-text-help__heading">
          <IcBraces size={14} aria-hidden />
          Align keys (Diff)
        </h3>
        <p>
          Off by default so editing feels like Edit mode. Turn on when you want to{' '}
          <em>read</em> line diffs more easily — keys are sorted visually on both sides so
          matching fields line up.
        </p>
        <ul>
          <li>
            Only changes what you see: both sides are read-only while it is on, and your own text comes
            back when you turn it off.
          </li>
          <li>Reduces false highlights when key order differs but values match.</li>
        </ul>
      </section>

      <section className="structured-text-help__section">
        <h3 className="structured-text-help__heading">Summary panel</h3>
        <ul>
          <li>
            <strong>Possible renames</strong> — same value, different field name on Left vs
            Right.
          </li>
          <li>
            <strong>Only on Left / Right</strong> — keys that exist on one side only.
          </li>
          <li>
            <strong>Changed values</strong> — same path, different leaf value.
          </li>
          <li>Filter chips: <strong>All</strong>, <strong>Keys</strong>, <strong>Values</strong>.</li>
        </ul>
      </section>

      <section className="structured-text-help__section structured-text-help__section--shortcuts">
        <h3 className="structured-text-help__heading">Shortcuts</h3>
        <dl className="structured-text-help__shortcuts">
          <div>
            <dt>
              <kbd>⌘</kbd> <kbd>F</kbd>
            </dt>
            <dd>Find in document (Edit) or focused Diff pane</dd>
          </div>
          <div>
            <dt>
              <kbd>⌘</kbd> <kbd>G</kbd>
            </dt>
            <dd>Find next match</dd>
          </div>
          <div>
            <dt>
              <kbd>Tab</kbd>
            </dt>
            <dd>Indent selection</dd>
          </div>
          <div>
            <dt>Gutter ▸ / ▾</dt>
            <dd>Collapse or expand nested blocks</dd>
          </div>
        </dl>
      </section>
    </AppModal>
  );
}
