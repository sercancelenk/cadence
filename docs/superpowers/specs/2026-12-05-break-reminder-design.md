# Break reminder — design and plan

Status: accepted by the owner in conversation on 2026-12-05 ("opt-in, default off"); to be built
after the shell simplification. Not committed until the owner has tested.

## Intent

A Cadence user who has been working for a long stretch gets one gentle, in-app suggestion to take a
short break, with a one-click way into the Games page. Only for users who switched it on.

## Decisions (owner)

- Off by default. The user turns it on.
- Framed as a break reminder, not a game advert.
- In-app only: no operating-system notification.
- Not available when games are off (`features.games` false: Work — Strict, managed installs without
  `features.games: true`).

Architect's calls (owner delegated the details):

- Interval choices 45 / 60 / 90 minutes of continuous active use; default 60.
- At most 3 reminders per calendar day.
- Preference stored per user on this device only; never in the workspace file, backups or sync.

## Non-goals

- Guessing good times of day, learning habits, any analytics or telemetry.
- Streaks, badges, "you have not played today", sounds, OS notifications.
- Any Electron main-process change.

## Anti-goals

- Interrupting typing or stealing focus.
- Appearing for anyone who did not switch it on.
- Touching workspace data or the save path.

## Design

### Preference and state

Key `cadence.breakReminder.v1:<userId>` in `localStorage`, one JSON object:
`{ enabled: boolean, intervalMin: 45 | 60 | 90, day: string, shownToday: number }` (`day` is the local
`YYYY-MM-DD` the counter belongs to). Read defensively: anything missing or malformed means
`{ enabled: false, intervalMin: 60, day: '', shownToday: 0 }`; never throw; write failures are
ignored; empty `userId` reads defaults and writes nothing.

### Active time (pure module, clock injected)

- The scheduler is ticked every 30 seconds with: now, whether the document is visible and the window
  focused, and the time of the last user input (keydown or pointerdown anywhere in the app).
- A tick counts as active when the document is visible and focused and the last input was within the
  last 2 minutes. Active ticks add their elapsed time to the continuous-work counter.
- A gap of 5 minutes or more with no active tick (idle, hidden, locked screen, app closed) means the
  user already had a break: the counter resets to zero.
- The counter is in memory only; restarting the app starts from zero.

### When the reminder shows

All must hold: preference enabled; `features.games` on; counter >= interval; fewer than 3 shown
today; no user input in the last 10 seconds; no modal dialog open; current route is not under
`/games`; no reminder currently visible.

When shown: counter resets to zero and `shownToday` increments (resetting first if `day` changed).

### The reminder

- A small non-modal card anchored bottom-right above the page, `role="status"`, announced politely,
  never focused automatically.
- Copy: "You have been at it for a while. Time for a short break?" Buttons: "Play a game" (router
  navigation to `/games`, the same navigation the Games top-bar button uses) and "Not now".
- A quiet "Turn off reminders" text button inside the card sets `enabled: false`.
- Dismisses on either button, on Escape when focus is inside it, or by itself after 30 seconds.
- Theme tokens, light and dark; no animation under `prefers-reduced-motion`.

### Where it is switched on

- Games hub page: a compact "Break reminder" row with an on/off switch and the interval choice.
- Settings: the same control in the existing preferences area (builder finds the fitting section and
  follows its pattern).
- Both read and write the same preference; hidden when `features.games` is off.

### Code layout

`src/features/breakReminder/`: `breakReminderPrefs.ts` (storage), `breakReminderScheduler.ts` (pure),
`useBreakReminder.ts` (wires clock, visibility, input listeners, route), `BreakReminderCard.tsx`,
`BreakReminderSetting.tsx`. Mounted once in the app shell next to the other global layers. Nothing
here imports from `src/core/model`, `src/model.ts`, `AppDataContext` or backup/sync/import/export
modules.

## Plan

Owner: frontend-expert, then code-review-expert. Tests first.

1. Prefs module + tests (defaults, malformed data, per-user separation, empty user, throwing storage,
   day rollover of `shownToday`).
2. Scheduler + tests with a scripted clock: accumulates only on active ticks; 2-minute input window;
   5-minute gap resets; fires at the interval for 45/60/90; respects the daily cap, the 10-second
   quiet window, the modal check and the `/games` route; resets after firing.
3. Card + hook + tests: not rendered when disabled or games off; buttons; auto-dismiss; Escape;
   "Turn off reminders"; never takes focus; listeners removed on unmount; one timer only.
4. Setting control on the Games hub and in Settings + tests.
5. `docs/USER-GUIDE.md`: a short section.
6. Real-browser check with the interval shortened through a test-only hook parameter; screenshots to
   `docs/reviews/2026-12-05-break-reminder/`.

Gates: `npm run typecheck`, `npx vitest run`, `npx vitest run electron/compat`, `npm run build:web`
then `npm run test:e2e`.

## Review focus

1. A user typing a long note at the moment the interval passes: nothing appears until they pause, and
   focus and the caret stay where they were.
2. Laptop lid closed for an hour mid-session: the counter resets instead of firing on wake.
3. Account switch on one device: each account has its own preference and daily count.
4. Games switched off by policy after the user enabled reminders: no reminder, no control.
5. Many windows/tabs of the web build: at most one reminder per window, daily cap still respected
   across reloads.
