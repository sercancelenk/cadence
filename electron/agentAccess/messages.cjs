'use strict';

/** What an agent, or a person at a terminal, reads when a request is refused. None of them says what is closed. */
const REFUSALS = Object.freeze({
  off: 'Agent access is turned off in Cadence. The user can turn it on in Settings > Integrations > Agent access.',
  paused: 'Agent access is paused in Cadence. The user can resume it in Settings > Integrations > Agent access.',
  client_paused:
    'Cadence paused this client because the user said no twice. The user can resume it in Settings > Integrations > Agent access.',
  pin_missing: 'Agent access needs a PIN in Cadence. The user can set one in Settings > Account & security.',
  locked: 'Cadence is locked, so nothing was read or changed. Ask the user to enter their PIN in Cadence, then try again. Do not ask for the PIN yourself.',
  denied: 'The user said no in Cadence. Do not try again unless they ask you to.',
  waiting: 'Cadence is asking the user for permission. Ask them to answer in the Cadence window, then try again.',
  no_answer: 'Nobody answered the question in Cadence. Ask the user to watch for it, then try again.',
  confirm_again:
    'The agent access settings in Cadence need to be confirmed again. The user can do it in Settings > Integrations > Agent access.',
  not_ready:
    'Cadence is not ready to answer, so nothing was read or changed. Try again in a moment. If this stays, ask the user to look at the Cadence window.',
  too_many: 'Too many requests in a short time, so nothing was read or changed. Wait a minute, then go on with fewer at a time.',
  not_found: 'Not found.',
  read_only:
    'You may read this, not change it. The user can allow changes for a list in Settings > Integrations > Agent access. Ask them; do not try another list instead.',
  has_mask: 'The text contains a hidden value (⟦hidden:…⟧). Leave it out or ask the user to write that part. Nothing was changed.',
  task_closed: 'Only an open task can be put into Planning. Nothing was changed.',
  changed_since: 'The task changed since you read it. Read it again and use its new updated_at. Nothing was changed.',
  in_use: 'The user has this task open for editing in Cadence right now. Nothing was changed. Try again later.',
  hidden_value:
    'This text, or a title or line above a hidden value (⟦hidden:…⟧), cannot be changed by an assistant. Nothing was changed. You can add at the end; ask the user to make other changes in Cadence.',
  not_unique: 'That text occurs more than once. Use a longer phrase that occurs once. Nothing was changed.',
  unreadable: 'The details of this task cannot be changed by an assistant. The user can edit them in Cadence. Nothing was changed.',
  note_changed_since: 'The note changed since you read it. Read it again and use its new updated_at. Nothing was changed.',
  note_in_use:
    'The user has this note open in Cadence, in the editor or on the desktop, so it cannot be changed from outside. Nothing was changed. Ask them to open another page (or take it off the desktop), then try again.',
  note_unreadable: 'This note cannot be changed by an assistant. The user can edit it in Cadence. Nothing was changed.',
  no_history: 'Cadence could not keep the earlier version of this note, so nothing was changed. Tell the user; they can edit it in Cadence.',
  title_not_plain:
    'The title of this note is not plain text on its first line, so an assistant cannot change it. The user can do it in Cadence. Nothing was changed.',
  task_open: 'Only a finished task (done or cancelled) without open sub-tasks can go to the archive. Nothing was changed.',
  one_level:
    'There is one level of sub-tasks only: a sub-task cannot have sub-tasks, and a task with sub-tasks cannot become one. Nothing was changed.',
  too_many_subtasks: 'This task has too many sub-tasks to move at once. The user can move it in Cadence. Nothing was changed.',
  cannot_create_lists:
    'The user has not let assistants create task lists. They can allow it in Settings > Integrations > Agent access. Ask them; do not use another list instead.',
  not_possible: 'This cannot be done. Nothing was changed.',
  not_writable: 'Cadence cannot save right now, so nothing was changed. The user can see why in the Cadence window.',
  unconfirmed:
    'Cadence did not confirm this change, so it may or may not have been made. Read the list again before you try once more, and tell the user.',
  bad_request: 'The request is not valid.',
  log_failed: 'Cadence could not write its activity record, so it did not answer.',
  failed: 'Cadence could not answer.',
});

const refusalText = (error) => (Object.hasOwn(REFUSALS, error) ? REFUSALS[error] : REFUSALS.failed);

module.exports = { REFUSALS, refusalText };
