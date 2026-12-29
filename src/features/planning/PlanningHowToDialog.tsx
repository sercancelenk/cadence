import { IcHelpCircle } from '../../components/icons';
import { AppModal } from '../../components/ui/AppModal';
import type { ReactNode } from 'react';
import { t, tx } from '../../lib/i18n';
import {
  PLANNING_FOCUS_MAX,
  PLANNING_QUADRANT_META,
  PLANNING_UNSORTED_META,
  type PlanningQuadrant,
} from '../../lib/planningMatrix';

/** What each quadrant asks of you, in the order the 2×2 diagram reads (row by row). */
const QUADRANT_ADVICE: Record<Exclude<PlanningQuadrant, 'unsorted'>, string> = {
  do: t('Do it now. These are deadlines and real problems: keep this box short and clear it first.'),
  schedule: t('Plan a time for it. Most meaningful work lives here, so give it a slot before it turns urgent.'),
  delegate: t('Hand it to someone. It needs doing soon, but not necessarily by you.'),
  eliminate: t('Drop it, or park it for later. Clearing this box frees time for the rest.'),
};

const strong = (c: ReactNode) => <strong>{c}</strong>;
const key = (c: ReactNode) => <kbd>{c}</kbd>;

export type PlanningHowToDialogProps = {
  onClose: () => void;
};

/** "How to" guide for the Planning page: the Eisenhower matrix and how to use the board. */
export function PlanningHowToDialog({ onClose }: PlanningHowToDialogProps) {
  return (
    <AppModal
      title={t('How the Eisenhower matrix works')}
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
            {t('Got it')}
          </button>
        </div>
      }
    >
      <p className="planning-howto__intro">
        {tx(
          'Sort every task by two questions: <b>is it important?</b> and <b>is it urgent?</b> The answers put it in one of four boxes, and each box tells you what to do next.',
          { b: strong },
        )}
      </p>

      <div className="planning-howto__matrix">
        <span className="planning-howto__axis planning-howto__axis--urgent" aria-hidden="true">
          {t('Urgent')}
        </span>
        <span className="planning-howto__axis planning-howto__axis--not-urgent" aria-hidden="true">
          {t('Not urgent')}
        </span>
        <span className="planning-howto__axis planning-howto__axis--important" aria-hidden="true">
          {t('Important')}
        </span>
        <span className="planning-howto__axis planning-howto__axis--not-important" aria-hidden="true">
          {t('Not important')}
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
            <p className="planning-howto__cell-text">{QUADRANT_ADVICE[m.id as Exclude<PlanningQuadrant, 'unsorted'>]}</p>
          </section>
        ))}
      </div>
      <p className="planning-howto__unsorted">
        <span className="planning-howto__dot" aria-hidden="true" />
        <span>
          {tx('<b>{box}</b> holds tasks you have not classified yet. Sort them when you have a minute.', {
            b: strong,
            box: PLANNING_UNSORTED_META.title,
          })}
        </span>
      </p>

      <section className="planning-howto__section" aria-labelledby="planning-howto-tips">
        <h3 id="planning-howto-tips" className="planning-howto__heading">
          {t('Using this page')}
        </h3>
        <ul className="planning-howto__tips">
          <li>
            {tx('<b>Drag a card</b> (grab it anywhere) into a box to sort it, or between boxes to move it.', { b: strong })}
          </li>
          <li>
            {tx('On a focused card, press <k>1</k>–<k>4</k> to send it to a quadrant, or <k>0</k> for {box}.', {
              k: key,
              box: PLANNING_UNSORTED_META.title,
            })}
          </li>
          <li>
            {tx('<b>Star</b> a task to pin it to Today focus (up to {n} tasks).', { b: strong, n: PLANNING_FOCUS_MAX })}
          </li>
          <li>
            {tx('On wide windows, drag a box by its <b>header</b> to move it, or by its <b>edge</b> to resize it.', {
              b: strong,
            })}
          </li>
          <li>
            {tx('On wide windows, the <b>Layout</b> menu has ready-made arrangements and a reset.', { b: strong })}
          </li>
          <li>
            {tx(
              'Moved a card to the wrong box, or pressed <b>Remove</b> or <b>Clear</b> by mistake? Press <b>Undo</b> in the message that appears right after. Moving or resizing a box and the Layout menu have no Undo.',
              { b: strong },
            )}
          </li>
          <li>
            {tx(
              'With an AI provider connected, <b>Classify with AI</b> suggests a box for unsorted tasks; otherwise <b>Set up AI</b> takes you to Settings.',
              { b: strong },
            )}
          </li>
        </ul>
      </section>
    </AppModal>
  );
}
