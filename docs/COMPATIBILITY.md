# Compatibility: every release since 2026.10.82

**Rule: every change must keep working for data written by the release being built and by every release from
2026.10.82 (the support floor) onward.** The floor does not move forward on its own: a release leaves the window only
by an explicit decision of the owner.
Users update when they update (or not for weeks), restore backups from a month ago, and sometimes install an older
build by hand. None of that may cost them notes, tasks or the images their notes use.

## What "supported" means

| | Promise | Checked by |
|---|---|---|
| **C1 Upgrade** | Data written by any supported release opens in this build with every note, task, team, image and note-history revision, its PIN and recovery codes still work, and a password change, a reset and a restore of its old snapshots lose nothing. | `electron/compat/compat.test.ts` (runs in CI with every other test) against frozen data folders made by those releases' own code |
| **C2 Rollback** | If someone opens this build's data with any supported release, notes, tasks, teams and the images notes use are intact. What the older build cannot understand (new files, sealed history) may be invisible to it; our code never deletes it. Anything an older build would actively destroy is written down under "Known gaps" and weighed before shipping. | `npm run compat:downgrade:all` before each release (runs `downgrade-check.mjs` for every listed release) |
| **C3 Backups** | Backup files written by this build open in every supported release where they can (a `.zip` is read by the older reader; extra folders are ignored), and this build opens every backup format those releases wrote (folder, JSON, ZIP). | `compat.test.ts` (folder and JSON of each release), `src/lib/backupBundle/*.test.ts` |
| **C4 Formats grow** | New data is a new file or a new optional field; nothing is renamed or removed; unknown files and fields are left alone. | review + `docs/BACKUP-RECOVERY-STANDARD.md` B9 |

Breaking any of these needs a tested migration, a note in `CHANGELOG.md` and **an explicit decision by the owner**.
"Nobody uses that" is not a reason.

**Known, weighed (2027.1.110):** a note's title of its own (an import, a moved tab) is kept and shown since this version.
An older release shows the first line instead and replaces the title with it at the first edit, as it always did. The text
is not touched.

## The window is a list

`electron/compat/releases.json` names the releases in the window and `electron/compat/fixtures/<label>/` holds the
data folder each one wrote (an account with notes in two months, tasks, two images, note history, a PIN, recovery
codes, two snapshots, a full backup folder and a JSON export), plus what it must contain after opening.

### When you cut a release

1. Add the release you just shipped to `releases.json`. Do not drop older entries or their fixture folders.
2. Build its fixture **from the commit that was released**, not from the working tree:
   `node scripts/compat/make-fixture.mjs <label> <git-ref-or-sha>`
3. Run `node scripts/compat/downgrade-check.mjs <ref>` for every entry in `releases.json` and read the output: notes, tasks, teams and
   images must be identical; the history line is information.
   `electron/compat/password-change-fixtures/` and `went-back-fixtures/` are separate: people who changed the password in 2026.10.82 to 2026.10.84. Only
   those releases have that defect, so it needs nothing for a new release.
4. If the new fixture adds a legacy (markdown) note or task body that the rich text round-trip corpus does not have
   yet, `src/lib/richTextRoundTrip.golden.test.ts` fails with "compat fixture body missing from corpus". Add it by
   re-running the corpus writer on the floor versions (the corpus's `generatedWith`), following the steps at the top of
   that file. Never write it on the current versions; the writer refuses to.
5. Run the whole suite. If a fixture test fails, the change is wrong, not the fixture.

### When you change persistence, backup, auth or a file format

Run `npx vitest run electron/compat` first. Add a case to `compat.test.ts` (and to `scripts/compat/seed.mjs` if the
new thing must exist in every fixture from now on) for anything new that older data can meet.

## Known gaps (accepted, with the reason)

- **Note history after a password change.** From the release that sealed note history, an older build cannot read it.
  It sees no history, replaces a sealed history index with a new one on its next history write, and its image clean-up
  deletes images only that history used. Notes, tasks and the images notes use are unaffected. History was judged
  expendable. (Verified with `downgrade-check.mjs` and a throwaway harness against the previous release.)
- **An older build asks for the account password once when a PIN is set.** While a PIN is set, the "stay signed in" key
  is kept together with the PIN in a file older builds do not know (`electron/pinGuard.cjs`), so the lock does not
  rest on the PIN file alone. Nothing is lost: after the password it has every note and the same
  PIN, and coming back to this build needs no password. Accounts without a PIN are not affected.
- **A file attached to a note, in an older build.** The file is an `image` node with an id ending in `-file-<random>`, the name
  in `alt` and a short description in `title`: every release in the window keeps those fields and counts the id as used
  (checked by `downgrade-check.mjs` with the older build's own editor schema and a 4 MB file). The older build shows the name where the picture would be and
  cannot open or save the file. Two limits: when the user deletes the file from the note there, it is deleted at once
  instead of after 7 days; and 2026.10.82 to 2026.10.84 skip files larger than 3 MB when they **import** a `.zip`
  (they say how many could not be read; the `.zip` keeps them, and a folder import takes them).
- **Sub-tasks, in an older build.** A sub-task is an ordinary task with an optional `parentId`. Every release in the window
  keeps the field through load, edit, move, archive and save, and shows sub-tasks as ordinary tasks next to their parent;
  deleting, moving or archiving the parent there leaves them where they are (`downgrade-check.mjs` does all of it with each
  release's own actions). One limit: *Add* (not *Replace*) from a backup there skips a task that looks the same as one
  already present, and it does not look at the parent. Two sub-tasks with the same title, dates and text under different
  parents of one list then count as one. The backup keeps both, and this build adds both.
- **The day a task was cancelled, in an older build.** `cancelledAt` is kept there but not updated: a task cancelled here, then
  reopened and cancelled again in an older build before this one opens it shows in Activity at the first of the two days. Nothing else depends on it.
- **Versions of a note an assistant changed, in an older build.** This build counts texts an assistant wrote (at most 5) apart from
  the user's 40 versions. An older build counts all of them together, so its next saved version can drop up to that many of the oldest.
- **Labels, in an older build.** `labels` in the workspace and `labelIds` on notes and tasks are optional and absent until the
  first label is made. Every release in the window keeps both through load, edit, move, archive, lock and save, and shows
  neither (`downgrade-check.mjs` labels notes and tasks of every kind and compares them after each release's own changes).
  One limit: *Add* (not *Replace*) from a backup there brings notes and tasks with their `labelIds` but not the labels
  themselves, so such an id has no label; this build keeps the id and shows nothing for it. Adding the backup again here
  brings the labels, unless this device has another label of the same name; then *Replace* or labelling by hand is the way.
- **Images after a downgrade, without the second copy.** This build removes the unencrypted IndexedDB copy older desktop
  versions kept of every image, once the encrypted one is proven. Every release in the window reads the encrypted image
  first, so images that notes and tasks use show there as before (`downgrade-check.mjs` reads them without any IndexedDB). What is
  gone is an accident the copy used to hide: an older build deletes an image the moment no note uses it, so an
  image removed and brought back with undo **there** is missing after the next start, as is one only its unreadable note
  history used.
- **The browser storage after going back from Electron 44.** Chromium deletes an IndexedDB store that a newer Chromium has opened. On
  the Mac that store holds only the old unencrypted copies described above, those not proven yet; the encrypted images are files and
  stay. Settings of the look (`localStorage`) survive, seen with the real Electron 41 and 44 on one folder.
- **Changing the password in 2026.10.82, 2026.10.83 or 2026.10.84 after a downgrade.** Those releases encrypt only the notes
  and tasks again and leave images, attached files and versions under the old password, whose key they do not keep.
  Their own images still showed because of the unencrypted copy. After this build removed it, the images and files stay on
  disk but no longer open, there or here. Every later release carries them along. Notes and tasks are unaffected.
  Back in this build a banner and a card in Settings ask once for the earlier password, or for the recovery codes of that time,
  and seal all of it again under the current one (`electron/earlierPassword.cjs`; `downgrade-check.mjs` does both with each
  release, `electron/compat/earlierPassword.test.ts` with data those releases wrote). What it cannot help: someone who knows neither; an
  image that only a version used, which those releases delete at their next save (see above); and going back in two steps, with a
  password change in a release between 2026.10.86 and 2026.12.97 and another one in 2026.10.82 to 2026.10.84. Nobody recorded the key in between.
- **People who changed the password in those three releases before they update are not affected**: their images are written
  again under the new key from the unencrypted copy, then the copy goes (`electron/compat/passwordChange.test.ts`). Two things were
  already lost there and stay so: images restored from a **folder** backup, which never had a second copy, and automatic
  snapshots from before the change. 2026.12.96 shows the same.
- **The fixtures were made with a stubbed Electron**, so they prove the data layer, not the window, menus or packaging.
  Packaging is checked by the beta release (`docs/RELEASING.md`).

## What the permanent floor costs, and what to do when it grows

Decided 2026-12-03 by the owner: the floor stays at 2026.10.82 and every later release stays in the window.

Measured that day with four releases in the list:

- Repository: one fixture is about 160 KB and 40 files. Fifty releases a year is about 8 MB.
- Time: `npx vitest run electron/compat` takes seconds. `npm run compat:downgrade:all` takes about a minute per
  release, so it is the part that grows.

How to keep it cheap, in this order. Steps 1 and 2 are how we work today; steps 3 and 4 loosen the promise and need an
explicit decision by the owner each time.

1. **List stable releases only.** A beta and the stable built from the same commit are one entry (2026.10.85-beta.1
   and 2026.10.86). Betas that never became stable are not added.
2. **Run the slow check before a release, not on every change.** The fixture tests run with every test run;
   `npm run compat:downgrade:all` is a release step.
3. **When the list passes about 15 releases, narrow the rollback check, never the upgrade check.** The two directions
   are not worth the same:
   - Upgrade (old data opened by the new build) is the path every user takes. Every listed release keeps its fixture
     and its test for good.
   - Rollback (new data opened by an old build) is rare. It can be limited to the floor, the newest two or three
     releases and every release that changed a stored format; the releases in between carry the same code and add no
     information.
4. **Moving the floor is the last resort**, only if supporting an old release blocks a feature. It needs its own
   design: the app must refuse a direct upgrade from below the new floor and send the user through an intermediate
   release.

When the list reaches 15 entries, raise step 3 with the owner.

## Releases in the window now

`electron/compat/releases.json` is the list. Checked against the published GitHub releases on 2026-12-03:

| Release | Commit |
|---|---|
| 2026.10.86 (and 2026.10.85-beta.1) | `bfd6205` |
| 2026.10.84 | `c193aec` |
| 2026.10.83 | `a1782f5` |
| 2026.10.82 (support floor) | `00156ac` |

Releases before 2026.10.82 (the `v0.2.x` series) are outside the window.
