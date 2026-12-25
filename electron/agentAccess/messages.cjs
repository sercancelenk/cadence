'use strict';

/** What an agent, or a person at a terminal, reads when a request is refused. None of them says what is closed. */
const REFUSALS = Object.freeze({
  off: 'Agent access is turned off in Cadence. The user can turn it on in Settings > Integrations > Agent access.',
  paused: 'Agent access is paused in Cadence. The user can resume it in Settings > Integrations > Agent access.',
  client_paused:
    'Cadence paused this client because the user said no twice. The user can resume it in Settings > Integrations > Agent access.',
  pin_missing: 'Agent access needs a PIN in Cadence. The user can set one in Settings > Account & security.',
  locked: 'Cadence is locked. Ask the user to unlock it, then try again.',
  denied: 'The user said no in Cadence. Do not try again unless they ask you to.',
  waiting: 'Cadence is asking the user for permission. Ask them to answer in the Cadence window, then try again.',
  no_answer: 'Nobody answered the question in Cadence. Ask the user to watch for it, then try again.',
  confirm_again:
    'The agent access settings in Cadence need to be confirmed again. The user can do it in Settings > Integrations > Agent access.',
  not_ready: 'Cadence is not ready to answer. Try again in a moment.',
  too_many: 'Too many requests in a short time. Wait a minute, then ask for less.',
  not_found: 'Not found.',
  read_only:
    'You may read this, not change it. The user can allow changes for a list in Settings > Integrations > Agent access. Ask them; do not try another list instead.',
  has_mask: 'The text contains a hidden value (⟦hidden:…⟧). Leave it out or ask the user to write that part. Nothing was changed.',
  planning_full: 'Planning is full (20 tasks). The user has to take something out first. Nothing was changed.',
  task_closed: 'Only an open task can be put into Planning. Nothing was changed.',
  not_writable: 'Cadence cannot save right now, so nothing was changed. The user can see why in the Cadence window.',
  unconfirmed:
    'Cadence did not confirm this change, so it may or may not have been made. Read the list again before you try once more, and tell the user.',
  bad_request: 'The request is not valid.',
  log_failed: 'Cadence could not write its activity record, so it did not answer.',
  failed: 'Cadence could not answer.',
});

const refusalText = (error) => (Object.hasOwn(REFUSALS, error) ? REFUSALS[error] : REFUSALS.failed);

module.exports = { REFUSALS, refusalText };
