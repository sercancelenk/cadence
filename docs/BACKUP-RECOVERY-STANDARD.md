# Backup & recovery standard

The rules every change to backups, restores, imports, exports and key changes must follow. They come from real
defects found in review; each rule names the test that enforces it. A change that breaks a rule does not ship.
This builds on `docs/rules/zero-data-loss.md` (the trust invariant) and does not replace it.

## Vocabulary

- **Workspace**: the notes/tasks data file (and its monthly shards).
- **Sidecars**: files that belong to the workspace but live beside it: images and files attached to notes (`attachments/`) and note history
  (`note-history/`).
- **Sealed**: encrypted under the account's data key, which is derived from the account password.
- **Snapshot**: an automatic copy under `backups/<userId>/` (workspace + hardlinked sidecars).
- **Export**: a readable (not encrypted) copy the user keeps: full backup folder, portable ZIP, JSON, daily folder.
- **Replace**: any operation that overwrites the live workspace from another source (restore, import).

## The rules

**B1. A replace needs a safety copy first, and stops without one.**
Restore and import call `snapshotBeforeReplace` and return its error untouched when the copy cannot be written.
Never call `snapshotCurrentDataFile` and ignore the result before a replace. The "you can undo this" text is a promise.
Enforced by: `electron/backupRecoveryStandard.test.ts` (static) and `mainSavePath.test.ts` › "replacing the workspace needs a safety copy first".

**B2. Every backup stays openable after the key changes.**
A password change or a reset with recovery codes stages the key it replaces (`stageKeyHistory`) *before* the account record
is saved, commits it after, and drops it if the change is abandoned, so no stop point loses the key. A damaged key list is set
aside, never deleted, and does not stop the new key from being recorded. Anything that reads a backup
(workspace, images, note history) must fall back to the earlier keys (`previousKeysFor`) and re-seal what it brings
under the current key. Do not add a sealed artifact kind without teaching its reader this fallback.
A restore never replaces an image that opens today with a snapshot copy that opens under no key; it keeps the good one and counts it.
Enforced by: `persistence/keyHistory.test.ts`, `mainSavePath.test.ts` › "snapshots across a key change".

**B3. Order: workspace first, sidecars after, and say what is missing.**
The workspace is committed (version-preflighted, atomic) before sidecars are swapped. After that point nothing
throws to the caller: each sidecar step reports a count (`attachmentsRestored`, `attachmentsFailed`,
`attachmentsSkipped`, `historyIncomplete`) and the UI says "incomplete" while confirming what did come back.
One bad image never stops the others.
Enforced by: `mainSavePath.test.ts` › "what a restore reports…", `src/lib/backupOutcome.test.ts`.

**B4. A backup that is missing something says so, and never prunes older ones because of it.**
Writers return `{ count, skipped }`. A non-zero `skipped` is recorded in the manifest, shown to the user, and blocks
pruning of older backups (daily mirror). Success text is never shown for an incomplete backup.
Enforced by: `mainSavePath.test.ts` › "data:exportBundle", `dailyBackupMirror.test.ts`.

**B5. Prefs are re-read before they are written back.**
A background task that outlives a user action (daily backup) re-reads settings right before its final write, so it
cannot undo a folder or retention change made meanwhile.
Enforced by: `dailyBackupMirror.test.ts`.

**B6. Background work never blocks the main thread for long.**
Long copies hand the event loop back (`setImmediate`) and run from several triggers (start, resume, focus, wake, timer)
so a missed day is made up on first use. A trigger is cheap when nothing is due. After a failure, wait before retrying.
Known exception: password change and the first-login history upgrade are synchronous (see "Known limits").

**B7. Exports carry no secrets and no half-written files.**
No AI keys, no `*.rekey`/`*.tmp` leftovers. The UI says an export is not encrypted wherever it offers one.
Enforced by: `backupPrivacyCopy.test.ts`, `noteHistoryEncryption.test.ts`.

**B8. Retention is the user's choice and never deletes silently.**
Lowering a number asks first with exact counts. Defaults for new setups may be small; existing setups keep their size.
Copy shows the user's current setting, not a constant (`snapshotSafetyNetText`).
Enforced by: `backupRetention.test.ts`, `backupRetentionText.test.ts`.

**B9. Formats grow, they do not change.**
Backup folders carry `manifest.json` with a `format` string. Add fields; never rename or remove one. Readers accept
older manifests that lack new fields. Files an older build cannot read must be ignored by it, not break it (as the key
history file is).

**B10. Honest copy.**
Words like "encrypted", "safe", "restored" and "complete" are used only when true for that exact artifact.
Errors say what happened to the user's data ("nothing was changed") before what to do.

**B11. The single-file backup is two steps, and the renderer never names a path.**
`backupArchive:open` shows a native file dialog, looks inside the file and changes nothing; it returns a token.
`backupArchive:apply` replaces the workspace with the workspace the renderer built (the backup as it is, or merged
with what is here) and imports the file's images and history. A token works once, for the account that opened it,
while the file is unchanged (checked again before its images are read). Both follow B1 (safety copy) and B3 (counts, no throwing after the commit).
"Add" is built from the workspace as it is on disk after a flush, never from a view held in memory, and `apply` refuses (changing nothing) if the workspace generation moved since, or if the current data cannot be read. The workspace content itself is the renderer's responsibility; main checks its shape, size and generation.
Enforced by: `backupRecoveryStandard.test.ts`, `mainSavePath.test.ts` › "backupArchive:open and backupArchive:apply".

**B12. A backup file is untrusted input.**
Names that could leave the folder or are system metadata are ignored; a duplicate name, a wrong checksum, a size that
lies, a compression method or encryption we do not handle, and ZIP64 are refused with a plain message; an entry is
never inflated past the size it declares. Image ids, note ids and revision ids are checked before they become file names. Entries must not overlap or claim more than compression can produce, and the total is capped.
Enforced by: `persistence/zipReader.test.ts`, `mainSavePath.test.ts` › "never writes outside its own folders".

**B13. An unreadable workspace is never exported or backed up as an empty one.**
When the workspace could not be opened, the renderer holds an empty scaffold while the user's real file is still on disk.
Each layer refuses what it can know:
- Renderer: `isWorkspaceUnreadable()` is true after a failed load (unsupported version, wrong or missing key, damaged or
  unreadable file) until a reload, restore, import or account change replaces it. "Export backup", "Export as a folder" and
  "Export JSON" refuse while it is true ("Nothing was exported"; the file on disk is untouched; restore under Settings ->
  Backup & recovery). "Backup now" does not refuse in the renderer: the main process decides.
- Main, payload-writing exports (`data:exportBundle`, `backupArchive:export`): refuse the renderer's payload when the file
  on disk cannot be read (`readUserDataResult` not ok: bad key, no key, damaged, unreadable month) or was written by a newer
  build (`isFutureDataVersion`). No file yet, and a file that read fine and is empty, still export.
- Main, `backupMirror:runNow`: refuses when the file cannot be read, and also when a data file (or monthly shard)
  exists but decodes to something that is not a workspace (null, a string, a commit envelope with no workspace). When the
  file reads as a workspace (including a newer-version one) it backs up the disk data and never the renderer's payload.
  The payload is used only when there is no data file at all (a new account). `data:save` is more permissive about such a
  file (it would replace it); the backup refuses because no release in the support window is known to write one and a
  backup must not guess.
- Daily-folder retention ranks complete folders in two groups, newest first, N each: folders with data, and materially
  empty ones (a `data.json` with no `notes`, `todoItems` or `items`; a folder that holds only people, teams or groups counts
  as empty). So at most 2N complete folders stay (N holding data and N empty), and empty folders cannot evict folders with data;
  everything the old single ranking kept is still kept.
Enforced by: `backupRecoveryStandard.test.ts`, `mainSavePath.test.ts` › "an unreadable workspace is never exported", `retentionPolicy.test.ts`, `dailyBackupMirror.test.ts`, `SettingsBackups.test.tsx`, `SettingsWorkspaceFiles.test.tsx`.

**B14. File mode backups live only while the file is open (owner decision, 2026-12-20).**
File mode edits the user's own `.md` / `.txt` file in place. Its safety copies sit under
`external-file-backups/<account>/<sha1(real path)>/`, never under `backups/<userId>/`, and they never hold notes or tasks.
- B1 holds for every save of such a file: the copy is written and read back, then a write marker (`write-in-progress`,
  fsynced with its folder) is written; without both, the file is not written. An encrypted account's copies are sealed,
  and with no key in memory the save is refused.
- While the file is open: 'original' copies, the newest 5 and the first one taken (the file before Cadence first changed
  it); 'recovered' copies (text the user typed, kept by "Load the disk version") are never pruned; no age limit. Backups
  lists, reads and saves copies from every folder the open file has used (`backupPaths`: the file read, a Save as source,
  a Save as target), newest first, so a Save as to another file never hides the old file's copies; close applies the
  rules below to each of those folders.
- The copies are deleted when the file is closed (`externalFile:close`), when the main window really closes, when an
  account signs out or another account signs in (every account but the one now signed in), when the quit goes ahead
  (`will-quit`), and at start-up for whatever a crash or a force quit left. A reload or a crash of the window's page ends
  its files but does not delete their copies (a 'recovered' copy may hold text the user typed and nobody asked about);
  they go at that file's next close, sign-out, quit or start-up.
- Exception, decided from disk and never from memory: a folder holding the marker is never deleted, and its 'original'
  copies are not pruned either. The save that wrote the marker removes it when the file
  was not touched (`touched: false` from the writer) or reads back as the bytes it held before or the bytes the save meant
  to write. A marker found when a save starts (an earlier failure or a crash) is never removed by a save: reading the file
  reports `interruptedSave: true` (read from disk for the file the record points at now, so it follows a Save as to
  another file; the old file's marked folder stays and shows again when that file is reopened), Backups shows the
  copies, and the marker goes only when the user discards the recovery (`externalFile:dismissRecovery`, which deletes no
  copy itself). After that the copies follow the rules above.
- A save made while the marker is already there first sets a second mark (`damaged-under-marker`, fsynced). That save
  removes it when the file verifies as the new bytes, or, if this save set it, when the file was not touched or still
  holds its bytes from before the save; otherwise (and after a crash mid-save) it stays. While it is there the read and
  save results say `damagedSince: true` and the discard is refused (`damaged-since`), so the copy taken just before the
  new damage cannot be released; it goes only after a later save of that file verifies as the new bytes.
- B8 is about the workspace snapshots and daily folders the user sizes; it is unchanged. Deleting file-mode copies when the
  file's session ends is documented product behaviour (`docs/USER-GUIDE.md`, File mode), not a retention change, and the
  copies only exist to undo Cadence's own writes to that file during the session.
- Deletion touches nothing outside `external-file-backups/`: every folder it enters must be a real directory there (lstat,
  no symlink, resolved path as expected; a root that is itself a symlink means nothing is deleted), and it removes only
  backup names this module writes, their temp files, and the folders left empty. The user's file is never touched by it.
Enforced by: `externalFiles/sessionBackups.test.ts`, `externalFiles/mainWiring.static.test.ts`, `backupRecoveryStandard.test.ts`.

**B15. Files attached to notes are attachments, with three rules of their own.**
A file (`electron/fileAttachments.cjs`) is stored, sealed, snapshotted, exported, re-keyed and restored by the same code as
an image; its id ends in `-file-<random>`. "Image" in the rules above and in field names covers both; what the user reads
says "images or files".
- An unused file **or image** is deleted only after 7 days without a reference. `attachments/<userId>/unused-files.json` adds
  the time up, at most a day per gap, so a wrong clock never makes one due at once; a lost or damaged record starts the wait
  over. Until then it is still part of backups.
- What cannot come back whole is refused when it is added: an empty file (backups count it as unreadable) and a file in our own
  sealed format (an import could not tell it from the seal around it).
- `opened-files/` holds readable copies for the program that shows a file. It is emptied at lock, sign-out, quit and start-up, and is
  never part of a backup.
Enforced by: `fileAttachments.test.ts`.

**B16. The unencrypted image copies of older versions go only when the encrypted image is proven.**
Desktop versions up to 2026.12.97 also kept every image in the window's IndexedDB. `electron/plainImageCopies.cjs` and
`src/lib/retirePlainImageCopies.ts` remove those copies one at a time:
- A copy goes only after the encrypted image was read back from disk, opened under the current key and found to hold the same bytes.
- A missing encrypted image that something uses is written from the copy first. A damaged one is set aside as
  `<id>.cadenc.unreadable` and then replaced. Only bytes that are an image repair anything.
- No key, another account, a different image, a failed write or a failed check: the copy stays, and so does the fallback that
  shows it. The next pass tries again.
- A copy that no note, task or version uses, with no encrypted image, is left from a deleted image. It is not written back
  into the attachments (it would reappear in backups); it waits the same 7 days and then goes, unless a snapshot that can
  still be restored mentions it or a locked version does not say which images it uses.
- An image that was put back or repaired is listed in `attachments/<userId>/repaired-images.json`: a snapshot may use it
  without holding it in a form that opens, so the clean-up leaves it alone until no snapshot mentions it.
- No copy goes before the current key is on record (`key-salts/<userId>.json`, `electron/keySalts.cjs`): its salt, the scrypt settings
  and the envelope its recovery codes open, all of which `accounts.json` holds for the current key anyway. No password, no key in the clear.
  2026.10.82 to 2026.10.84 leave images behind under the old key when the password is changed or reset there; with this
  record the earlier password or codes still open them. While an entry is there they also open snapshots of that time, so entries
  do not linger: new codes replace the envelope at once, and a password change made here drops the replaced entry once every
  file was carried over. An entry that is needed goes only after the earlier password or codes were given, the key is on the
  list of earlier keys (B2) and every file such a key opens was sealed again and opened (`electron/earlierPassword.cjs`).
  Never clean this file up on a guess, and never leave it out of a move of the data folder.
The browser version keeps its images in IndexedDB.
Enforced by: `plainImageCopies.test.ts`, `src/lib/retirePlainImageCopies.test.ts`, `keySalts.test.ts`, `compat/passwordChange.test.ts`
(data of people who changed the password in those releases), `downgrade-check.mjs` (a repaired image; a password changed there).

**B17. An import that was cut off is noticed and can be finished.**
The workspace is one atomic write; its images, files and history follow (B3), so a crash in between leaves gaps nobody sees.
- `electron/importJournal.cjs` writes a line to `cadence-import-<uid>.json` *before* the workspace is replaced and takes it out
  after the last file. An import that cannot be noted does not start. Any new way to replace the workspace from a backup
  does the same (`beginImport` … `importJournal.end`).
- A line whose workspace write never happened is dropped at the next load, by its write generation (`settle`): nothing was changed.
- Finishing brings in sidecars only and never touches the workspace. An image that is there and opens is not replaced by one from a
  backup file; from a snapshot the same image is put back, as a restore does. Clean-up keeps a snapshot that is still needed for this.
  It uses the same backup: same size, and same time unless the user pointed to a copy.
- The file holds a path, a size and times, no content. Older builds ignore it. Losing it costs the offer, never data.
- A quit waits for a running import (`quitSave.cjs`), an update install is refused, and after a sign-out in the middle nothing more
  is written: without the key it would be stored unencrypted.
- In the window an import runs inside `replacingWorkspace` (`src/lib/agentAccess/hold.ts`), so nothing is added to a workspace
  that is about to be replaced, and a quit or sign-out waits until the new one is on screen.
Enforced by: `importJournal.test.ts`, `quitSave.test.ts`, `UnfinishedImportBanner.test.tsx`, `useBackupTransfer.test.tsx`.

## Checklist for a new persisted artifact (a new file kind next to the workspace)

1. Is it sealed? If yes: add it to key re-staging (`sidecarRekey`) and give its backup reader the earlier-key fallback (B2).
2. Does a snapshot include it? If it is hardlinked, every writer must be tmp + rename (see `sidecarSnapshot.cjs`).
3. Do exports include it, with `{ count, skipped }` (B4)? Do restore/import report it (B3)?
4. Does a leftover (`.tmp`, `.rekey`) of it stay out of exports (B7)?
5. Does a test cover: password change, restore of an older snapshot, a damaged file?

## Known limits (accepted, documented)

- Running an older build against a data folder a newer build already sealed hides that note history, replaces a sealed
  history index with a new one on its next history write (the sealed revision files stay on disk, unlisted), and its
  cleanup deletes images only that history used. History was judged expendable; notes, tasks and the images they use
  stay recoverable. Verified against the previous release in a throwaway harness.
- The daily backup folder keeps two folders by default for a new setup. If data is lost and two more daily backups run
  before it is noticed, no folder from before the loss is left there; the in-app snapshots (50 by default) still are.
- The attempt limiter depends on the system clock and on `auth-throttle.json`: moving the clock back, or deleting the
  file, resets a lock. The PIN is a screen lock, not encryption (the app says so).
- Password change and the first-login history upgrade block the main process for a moment on very large libraries.
- A user who changed their password on a build before key history existed has older snapshots sealed under a key that
  can no longer be derived; those snapshots cannot be opened.
- Exports are readable files. Encrypted exports are not built.
- A single-file backup is plain ZIP: a library with 65,534 files or more, or 4 GiB or more, cannot be exported as one file; the folder export (Advanced) covers it. Importing reads the whole `data.json` into memory (at most 64 MB) and one image at a time.
- Windows: nothing here has been run on Windows (reviewed from the code and from Node/Windows semantics). Snapshot folders for
  note history use long names (`note-history-<label>-<timestamp>\<note id>\<revision id>.json`, about 237 characters under a
  typical profile path); a user name of roughly 45 characters or more pushes a few of them past the classic 260-character
  limit. Node uses extended-length paths, so the app is expected to cope, but Explorer or an antivirus may not. A password
  change re-encrypts every image and history file one at a time and flushes each to disk (about 13 ms a file measured on a
  Mac, 16 s for 1,200 files); Windows flushes are slower and the screen says it can take a minute.
- While the app is fully closed no backup runs; the first one runs when it is opened (B6).
