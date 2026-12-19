import { IcHelpCircle } from '../../components/icons';
import { AppModal } from '../../components/ui/AppModal';
import {
  PLANNING_FOCUS_MAX,
  PLANNING_QUADRANT_META,
  PLANNING_UNSORTED_META,
  type PlanningQuadrant,
} from '../../lib/planningMatrix';

/** What each quadrant asks of you, in the order the 2×2 diagram reads (row by row). */
const QUADRANT_ADVICE: Record<PlanningQuadrant, string> = {
  do: 'Do it now. These are deadlines and real problems: keep this box short and clear it first.',
  schedule: 'Plan a time for it. Most meaningful work lives here, so give it a slot before it turns urgent.',
  delegate: 'Hand it to someone. It needs doing soon, but not necessarily by you.',
  eliminate: 'Drop it, or park it for later. Clearing this box frees time for the rest.',
  unsorted: 'holds tasks you have not classified yet. Sort them when you have a minute.',
};

export type PlanningHowToDialogProps = {
  onClose: () => void;
};

/** "How to" guide for the Planning page: the Eisenhower matrix and how to use the board. */
export function PlanningHowToDialog({ onClose }: PlanningHowToDialogProps) {
  return (
    <AppModal
      title="How the Eisenhower matrix works"
      icon={<IcHelpCircle size={18} />}
      onClose={onClose}
      size="lg"
      layout="flex"
      showCloseButton
      panelClassName="planning-howto-dialog"
      bodyClassName="planning-howto"
      footer={
        <div className="app-modal__actions">
          <button type="button" className="app-modal__btn-confirm" onClick={onClose}>
            Got it
          </button>
        </div>
      }
    >
      <p className="planning-howto__intro">
        Sort every task by two questions: <strong>is it important?</strong> and <strong>is it urgent?</strong> The
        answers put it in one of four boxes, and each box tells you what to do next.
      </p>

      <div className="planning-howto__matrix">
        <span className="planning-howto__axis planning-howto__axis--urgent" aria-hidden="true">
          Urgent
        </span>
        <span className="planning-howto__axis planning-howto__axis--not-urgent" aria-hidden="true">
          Not urgent
        </span>
        <span className="planning-howto__axis planning-howto__axis--important" aria-hidden="true">
          Important
        </span>
        <span className="planning-howto__axis planning-howto__axis--not-important" aria-hidden="true">
          Not important
        </span>
        {PLANNING_QUADRANT_META.map((m) => (
          <section
            key={m.id}
            className={`planning-howto__cell planning-howto__cell--${m.id}`}
            aria-labelledby={`planning-howto-${m.id}`}
          >
            <h3 id={`planning-howto-${m.id}`} className="planning-howto__cell-title">
              {m.title}
            </h3>
            <p className="planning-howto__cell-tag">{m.hint}</p>
            <p className="planning-howto__cell-text">{QUADRANT_ADVICE[m.id]}</p>
          </section>
        ))}
      </div>
      <p className="planning-howto__unsorted">
        <span className="planning-howto__dot" aria-hidden="true" />
        <span>
          <strong>{PLANNING_UNSORTED_META.title}</strong> {QUADRANT_ADVICE.unsorted}
        </span>
      </p>

      <section className="planning-howto__section" aria-labelledby="planning-howto-tips">
        <h3 id="planning-howto-tips" className="planning-howto__heading">
          Using this page
        </h3>
        <ul className="planning-howto__tips">
          <li>
            <strong>Drag a card</strong> (grab it anywhere) into a box to sort it, or between boxes to move it.
          </li>
          <li>
            On a focused card, press <kbd>1</kbd>–<kbd>4</kbd> to send it to a quadrant, or <kbd>0</kbd> for{' '}
            {PLANNING_UNSORTED_META.title}.
          </li>
          <li>
            <strong>Star</strong> a task to pin it to Today focus (up to {PLANNING_FOCUS_MAX} tasks).
          </li>
          <li>
            On wide windows, drag a box by its <strong>header</strong> to move it, or by its <strong>edge</strong> to
            resize it.
          </li>
          <li>
            On wide windows, the <strong>Layout</strong> menu has ready-made arrangements and a reset.
          </li>
          <li>
            Moved a card to the wrong box, or pressed <strong>Remove</strong> or <strong>Clear</strong> by mistake?
            Press <strong>Undo</strong> in the message that appears right after. Moving or resizing a box and the
            Layout menu have no Undo.
          </li>
          <li>
            With an AI provider connected, <strong>Classify with AI</strong> suggests a box for unsorted tasks;
            otherwise <strong>Set up AI</strong> takes you to Settings.
          </li>
        </ul>
      </section>
    </AppModal>
  );
}
