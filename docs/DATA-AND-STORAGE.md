# Data, storage and updates in detail

How Cadence keeps your data on disk, what protects it, and what to do when something looks wrong. Moved here from the
README in December 2026. What leaves the device is in [PRIVACY.md](../PRIVACY.md); daily use is in the
[user guide](./USER-GUIDE.md).

## Files on the Mac

- **Where data lives** (macOS): `~/Library/Application Support/Cadence/`. (Pre-rename installs originally wrote to `~/Library/Application Support/Leeadman/`; that folder is consumed and converted on first launch — see [Dev vs installed app data isolation](./DEVELOPMENT.md#dev-vs-installed-app-data-isolation).)
  - `cadence-accounts.json` — user list (email, display name, salted **scrypt** password hash, per-user `encSalt`). Not encrypted.
  - `cadence-session.json` — id of the signed-in user.
  - `cadence-data-<userId>.json` — your workspace data, per account, **encrypted at rest** (AI key, tasks + optional Markdown details per task, lists, people, notes, preferences — everything).
  - `leeadman-data.json` — legacy single-user file from pre-accounts versions (only present if you upgraded from an old install). Auto-imported on first login.
  - `backups/<userId>/data-<label>-<timestamp>.json` — rolling auto-snapshots (the newest 50 of `launch`, `post-login` and `pre-save`, and separately the newest 50 safety copies, such as `pre-pwchange` and `pre-restore`).
  - `auth-lock.json` — optional PIN hash.
  - `update-prefs.json` — whether betas are offered too (*Settings → About → Auto updates*). Settings only; when it is
    missing or unreadable, a stable install gets stable versions and a beta install gets betas.
  - `whats-new.json` — the newest version whose *What's new* this device has shown. Device state only, no user content;
    when it cannot be read, nothing opens by itself.
  - `cadence-keycache-<userId>.bin` — the "stay signed in" key, wrapped by the OS keychain. While a PIN is set, `cadence-pinseal-<userId>.bin` takes its place and holds the key and the PIN hash together, so the lock does not depend on `auth-lock.json` alone.
- **Encryption-at-rest** (Electron): your data file is wrapped in **AES-256-GCM**. The 256-bit key is derived from your password with `scrypt(password, encSalt)` at login and is held in main-process memory. With *Stay signed in* (on by default) it is also kept on disk, wrapped by the OS keychain, until you sign out. Changing your password atomically decrypts with the old key, derives a fresh `encSalt`, and re-encrypts under the new key. Legacy plaintext files from older versions are upgraded silently on the first save after login.
- **Refuse-to-overwrite guard**: when the data writer finds an existing file it can't decrypt with the in-memory key, it refuses to write — your data stays safe and the UI surfaces a banner pointing at *Settings → Backups & recovery*.
- **PIN protection** is an additional launch-time UI barrier (not the encryption key). It can be enabled/disabled independently in Settings. If you forget it, the lock screen has a "Forgot PIN? Reset with account password" flow (rate-limited). A PIN file that is lost or damaged does not turn the lock off: your PIN keeps working, or Cadence asks for your account password. It is still a screen lock, not a defence against software running under your own user account.
- **Mobile PWA**: data lives in the browser's storage (`localStorage`, and IndexedDB for images and files) for the Pages origin and is **not** encrypted by the app.
- **No telemetry, no analytics, no sync service.** What does go over the network is listed in [PRIVACY.md](../PRIVACY.md).
- **Backups**: see the [user guide](./USER-GUIDE.md#backups--recovery). An exported backup and the daily backup folder are **not encrypted**: treat them like a sensitive file.

### Another program on the same computer

A program that runs under your own account can do a lot of what you can. What Cadence does about it, on macOS:

| Way in | Since the first version on Electron 44 |
|---|---|
| Attaching a debugger to a running, locked Cadence and reading it once you unlock it | Closed: Electron's debugging doors are switched off in the program itself, and started with a debugging or logging switch or variable Cadence starts anew without it (`electron/closedDoors.cjs`) |
| Starting Cadence's program with other code (`ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS`, a foreign page, a changed `app.asar`) | Closed: it runs only its own code, and checks it |
| Loading a library into Cadence or its helpers | Closed: macOS loads only parts signed by the same developer |
| Starting an **older Cadence**, whose doors are open, with your data | **Open.** The keychain gives the "stay signed in" key to every Cadence signed by the same developer. *Stay signed in* off, or signing out, leaves nothing for it to open |
| Starting Cadence with another data folder (`CADENCE_USER_DATA_DIR`, for tests) | Possible, but it opens nothing: that folder asks for its own password or PIN |
| Showing you **a copy or an imitation of Cadence** and waiting for your password | **Open**, as for every app. Start Cadence from where you installed it |
| Reading the screen or the keys you press, with a permission you gave that program in macOS | Open; macOS asks you before |
| Reading exported backups, or a folder with daily backups | Open: these files are not encrypted |
| Deleting or replacing Cadence's files | Open; keep a backup somewhere else |

An administrator, or malware that macOS itself does not stop, is beyond what an app can keep out. The assistants you connect are a door you open yourself, with
the lists you choose ([user guide](./USER-GUIDE.md)).

### Durability guarantees (won't I lose data on a crash?)

The desktop build is engineered so a kernel panic, power loss or kill-9 cannot silently lose acknowledged writes:

- **Atomic, fsync'ed writes.** Every save opens a sibling `.tmp` file with an explicit `open → write → fsync → close` cycle, then atomically `rename()`s it over the live file, then fsyncs the containing directory. The bytes are on durable storage before `saveData()` returns. A crash mid-write leaves either the old file or the new file — never a torn half-write.
- **Debounced + flushed-on-exit.** Edits coalesce for 400 ms to avoid hammering the disk, but `beforeunload` / `pagehide` flush the pending payload synchronously. The worst case (an instant SIGKILL with a partial debounce timer) loses ≤ 400 ms of typing, never a committed save.
- **Pre-save snapshots.** While you work, the *current* file is copied into `backups/<userId>/data-pre-save-<timestamp>.json` before it is replaced. A burst of ordinary edits shares one snapshot (at most one every five minutes); a save that would make the workspace much smaller always gets its own.
- **Refuse-to-overwrite undecipherable data.** If the live file exists but cannot be decrypted with the current session key (e.g. you signed in with the wrong password and somehow bypassed the prompt), the writer aborts and the UI shows a banner. You can't accidentally overwrite locked data with one character's worth of state.
- **Global "autosave failed" banner.** Any save failure — IPC error, refuse-to-overwrite, disk full — is surfaced as a red banner above every page, with a one-click link to *Backups & recovery*. There is no silent failure path.
- **Boot-time integrity banner.** After each successful save, a coarse fingerprint (teams / tasks / notes counts) is stored in `localStorage`. If the next launch loads a meaningfully smaller workspace, an amber banner spells out the before/after numbers and links to *Backups & recovery* — catching "everything disappeared" before you assume the worst (common when every todo list was archived, or after a bad session resume).
- **Anonymous `userData` directory, not inside the app bundle.** On macOS your data lives in `~/Library/Application Support/Cadence/`, which is **outside** `Cadence.app`. **Trashing the app does not delete your data.** Reinstalling later picks the data right back up. The same is true on Linux (`~/.config/cadence`) and Windows (`%APPDATA%\Cadence`).
- **Uninstall-safe backups.** The rolling 50-snapshot history lives next to the live file inside `userData/backups/<userId>/`. As long as you don't manually delete `userData`, the snapshots are there.

### Belt-and-braces: keep an off-device copy

Atomic writes + 50 rolling snapshots survive crashes, bad updates and accidental in-app deletes. They do **not** survive a `rm -rf ~/Library/Application Support/Cadence`, a wiped SSD, a stolen laptop, or a misconfigured Time Machine.

For total peace of mind, choose a daily backup folder, or run *Settings → Data & backup → Export backup* now and then and keep the `.zip` on a USB stick or another machine. The file is not encrypted, so think about where it goes. Importing it later shows what is inside, and *Replace* saves a snapshot of what you have first.

A monthly export is plenty for typical use; weekly if you treat the app as a primary system of record.

### Importing a big batch of notes (or todos) safely

If you're moving everything from another app into Cadence in one sitting,
the engine handles you (atomic writes, 50 pre-save snapshots, refuse-to-
overwrite, autosave-failed banner) — but a few habits make the import
itself more forgiving:

1. **Take a "before" export first.** *Settings → Data & backup → Export backup*
   even on an empty workspace. That single file is your "I started here"
   anchor — if anything goes weird later you can diff against it.
2. **Paste in moderate batches.** Multi-line content pasted into the
   *title* field is auto-rescued (the first non-empty line becomes the
   title, the rest moves to the body), and checking as you go is easier
   with fifty notes than with a thousand.
3. **Don't lock notes until you've verified the passphrase.** If you
   plan to enable the notes passphrase, write the passphrase down
   *first*, and keep *Enable recovery using my account password* ticked.
   Without it, notes under a forgotten passphrase cannot be opened again.
4. **Take an "after" export when you're done.** A second
   backup after the migration gives you a clean "known good" reference.
5. **Watch the banners.** Any save failure surfaces as a red autosave
   banner above every page, and a meaningful drop in totals between
   launches surfaces as an amber data-loss banner. Both link straight
   to *Settings → Backups & recovery*. Don't dismiss them without
   resolving — they are the single source of truth that something went
   wrong.

If you're migrating from a previous Leeadman install, see also
[Migration notes (from Leeadman)](./DEVELOPMENT.md#migration-notes-from-leeadman) — the
data-folder rename is consumed automatically on first launch.

## Locked notes

**Per-note lock with workspace master key.** Click the lock button on any note and you'll be prompted, once, to set a **Notes passphrase** (≥ 6 chars). From then on:

1. **One-time key derivation.** When you enter the passphrase, Cadence runs **PBKDF2-SHA-256 (200,000 iterations)** against a workspace salt (stored in `AppData.notesLock`) to derive a **256-bit master AES-GCM key**. The key is created with `extractable: false`, so its raw bytes can't be retrieved even from JavaScript — only `encrypt` and `decrypt` calls work.
2. **The passphrase string is discarded.** Only the `CryptoKey` lives in renderer memory for the rest of the session. The pending-input fields in the dialog are cleared as soon as derivation succeeds.
3. **Locking a note** encrypts its body with the cached master key and a **fresh random 12-byte IV per save**. Re-encryption is a single AES-GCM block (sub-millisecond) so we can safely re-encrypt **on every keystroke** while you're editing a locked note — the cipher blob on disk is always current.
4. **Unlocking a note** decrypts the same way. The unlock dialog checks the **verifier blob** first (it tries to decrypt a known constant `"cadence-notes-v1"`) — so a wrong passphrase is rejected *before* we touch a real note.
5. **Out-of-order encrypt protection.** A monotonic generation counter discards any encrypt result whose keystroke has already been superseded, so two near-simultaneous typings can't cause the older text to overwrite the newer ciphertext.
6. **Session lifetime.** The master key is wiped automatically by logging out, locking the app with PIN, or restarting — the `NotesUnlockProvider` lives below `AuthGate` and unmounts in any of those cases.

**Remove the passphrase.** *Remove notes passphrase*, in the ⋯ menu above the note list, **always** prompts you to re-enter the Notes passphrase before showing the destructive confirm dialog — even if the session master key is still cached in memory from an earlier unlock this session. Once you've re-authenticated and confirmed, Cadence decrypts every locked note up-front with the current master key; if any note fails (master key mismatch) it aborts the whole operation and leaves your data untouched. On success it converts every locked note back to plaintext and clears `AppData.notesLock` in one atomic save.

**Strict per-view unlocking.** Clicking *Unlock to view* on a locked note **always** opens the passphrase prompt, even if you unlocked the same note (or another locked note) a minute ago in the same session. Navigating away from a viewed locked note clears its in-memory plaintext, and the next view request drops the cached session key and re-prompts — so locking a note actually keeps it hidden every time you come back to it, not just until you next clicked the unlock button. Editing a note that's currently visible still uses the in-memory key (so each keystroke isn't gated on a prompt), but the moment you leave the note the strict-prompt rule re-engages.

**What's stored where:**

| Thing | Plain on disk? |
|---|---|
| Locked note's body | No — only `{ ivB64, cipherB64 }` |
| Locked note's title, labels, pin, timestamps | Yes (intentional — you can still find notes without unlocking) |
| Workspace verifier | Yes (`{ saltB64, verifierIvB64, verifierCipherB64 }`, no key material) |
| Notes passphrase | **Never** in plain text. With recovery on, it is kept sealed with a key made from your account password (PBKDF2, AES-256-GCM) |
| Workspace master key | Renderer memory only, non-extractable, dropped on logout/lock/restart |

> **If you forget the passphrase.** *Enable recovery using my account password* is ticked when you set it. With it on, press
> *Forgot passphrase?* and enter your account password: it opens the locked notes, and the passphrase stays the same. To
> have a new one, choose *Remove notes passphrase*, where *Forgot passphrase?* works too, and set another. With recovery
> off there is no way back: nobody can open those notes again.
>
> **Recovery makes either password enough.** Whoever knows your account password can open the locked notes, so they are
> only as well protected as the weaker of the two.
>
> **After a new account password.** Changing it in the app moves the recovery to the new one. Resetting it with recovery codes
> does not, and neither does a backup from another account: the recovery still opens with the password it was made with.
> Choose *Renew recovery* in the ⋯ menu of the Notes page while you know the Notes passphrase. *Add recovery* is there too, if
> you left it off.

## Move data between devices (offline, no cloud)

> **Companion guide:** [docs/LAN-SYNC.md](./LAN-SYNC.md)

When you don't want any cloud service involved, Cadence moves a workspace between devices with a **portable backup file** (plain ZIP, not encrypted — keep it private) — no network connection between the devices is ever required:

1. On the source device, open **Settings → Data & backup** and choose **Export backup** (a `.zip` that bundles the workspace, image attachments and, on desktop, note version history; unencrypted).
2. Carry the file across by whatever means you already trust — AirDrop, Files, a USB stick, a private chat to yourself.
3. On the target device, open **Settings → Data & backup**, choose **Import backup**, look at what is inside, and pick **Add to what's here** (merge) or **Replace what's here**.

There are two distinct import modes, and the difference matters for data safety:

- **Replace (restore a backup)** overwrites the target workspace with the file's contents. Use this to restore a device from a known-good backup.
- **Merge items from another device** is **additive and lossless**: every item already on the target is kept verbatim, and only entities the target doesn't already have are appended. Re-importing the same file is a no-op (idempotent), and your local config — profile, AI settings, notes passphrase, active team — is never touched. This is the safe choice for "I made notes on my phone, fold them into my desktop."

The merge is implemented by `mergeAppendWorkspace` (`src/core/model/mergeWorkspace.ts`) and deduplicates by entity `id` first, then by a stable content signature, so the same logical note created independently on both devices doesn't import as a near-duplicate. Because there are no tombstones in the model, a merge can never delete anything — the documented trade-off is that re-importing an old file can resurrect an item you had deleted locally.

There is no sync service: Cadence is local-first, so a second device gets your data only when you carry a file across. Live LAN pairing and Google Drive sync were retired.

## Storage & cache

`Settings → Storage & cache` is the honest, read-only picture of what Cadence occupies on this device — plus a safe way to reclaim disk when the browser engine has cached a lot of HTTP responses, V8 code or GPU shaders over months of use.

- **Per-bucket sizes**: encrypted data file, legacy file, your backups, backups belonging to other accounts on the same machine, Chromium-managed caches (HTTP / code / GPU / shader, with a per-folder breakdown), total `userData` size.
- **Clear browser caches** (Electron) — wipes only Chromium-managed caches via the documented `session.clearCache()` / `clearCodeCaches()` / `clearStorageData({ storages: ['cachestorage', 'shadercache'] })` APIs. **Tasks, notes, AI keys, backups and account list are never touched.** Caches repopulate naturally; you may see a one-time slower first request or a shader recompile on next launch.
- **Reload web assets** (PWA) — unregisters the service worker and clears the `caches` API entries on this origin, then hard-reloads. Use this if the PWA feels stuck on an older version; your localStorage (AI key, UI prefs, hashed account credentials) is preserved.

This panel is purely diagnostic — you can ignore it forever and nothing degrades. The auto-prune logic already keeps backups at 50 slots and Chromium self-manages its caches; the buttons exist so you have the option, not as a maintenance chore.

## The web app offline

- The app shell (HTML / CSS / JS / icons) is cached on first visit.
- All your data lives in the browser's storage, not encrypted, so reads and edits work fully offline.
- New deploys are picked up silently the next time the device is online (service worker uses *network-first* for navigation, *stale-while-revalidate* for hashed assets).

## Auto-updates

The packaged desktop app checks GitHub Releases shortly after launch, every six hours while it is open, and when its window comes back after two hours or more, via [`electron-updater`](https://www.electron.build/auto-update):

1. Reads `latest-mac.yml` from the latest release.
2. If the published version is higher than the installed one, downloads the new build in the background.
   A version that needs a newer macOS than yours is not offered (`minimumSystemVersion` in the update file). Versions after
   2026.12.106 need macOS 13; a Mac with macOS 12 keeps the version it has, which goes on working.
3. Shows an OS notification when the download is ready, and installs it the next time you quit Cadence.

You can also force an interactive check from *Settings → Auto updates → Check for updates*. A dialog walks you through the full flow:

- *Checking…* spinner.
- If you're current: *"You're on the latest version (July 2026)."* with an OK button.
- If a newer release exists: progress bar with percent and MB transferred.
- When the download finishes: an *Install & restart* button — clicking it runs `quitAndInstall` so the app closes, swaps in the new binary, and relaunches without you having to manually quit. *Later* leaves it for the next time you quit.
- On a network error the check **auto-retries a few times** with backoff, then shows a friendly *"We couldn't reach the update server"* message (technical details are tucked behind a disclosure) with a **Try again** button. The app keeps working normally and re-checks on the next launch.

You can also trigger the same check from the menu bar via *Cadence → Check for Updates…*. Development builds (`npm run dev`) short-circuit the check and the dialog shows a "disabled in development mode" notice.

### Versioning

Releases use **CalVer**: the build carries a `YYYY.M.<build>` version (e.g. `2026.7.72`) where the year is the semver major, the month (1–12) is the minor, and the CI run number is the patch. This is still valid, strictly-increasing semver, so `electron-updater`'s comparison stays trivially correct — every new release is greater than any previous one (including the legacy `0.3.x` line, since `2026 > 0`), meaning clients on older versions always see it as an upgrade.

In the UI you just see the friendly label — **"July 2026"** — with the exact build string available in the tooltip and under *Settings → Application version*. The version is produced in CI by [`scripts/compute-version.mjs`](../scripts/compute-version.mjs) and formatted for display by [`src/lib/appVersionLabel.ts`](../src/lib/appVersionLabel.ts). Before publishing, [`scripts/validate-release-config.mjs --check-version`](../scripts/validate-release-config.mjs) checks the new version against the latest published release and **aborts the release** if it isn't strictly greater — a guard that makes it impossible to ship a build that would freeze auto-updates for existing users. If GitHub can't be reached the guard retries and then fails open (never blocking a legitimate release for a transient network blip).

The PWA "updates" itself silently via the service worker — the next time the device is online and you reopen the app, the new build is fetched and applied on the following navigation. Bumping `CACHE_VERSION` in `public/sw.js` invalidates every old cache.

## Troubleshooting

<details>
<summary><strong>macOS says "Cadence.app is damaged and can't be opened"</strong></summary>

For official releases this should not happen — they are signed + notarized. If it does, the file was likely tampered with in transit; download again from the [releases page](https://github.com/sercancelenk/cadence/releases). For DIY (unsigned) builds, run:

```bash
xattr -dr com.apple.quarantine /Applications/Cadence.app
```

</details>

<details>
<summary><strong>The app opens but the window is blank</strong></summary>

That usually means the renderer crashed before painting. The ErrorBoundary should display the stack trace; please file an issue with that text. In development you can open DevTools with <kbd>⌘ ⌥ I</kbd>.

</details>

<details>
<summary><strong>"Update check failed: net::ERR_NAME_NOT_RESOLVED"</strong></summary>

You're offline or behind a captive portal. Auto-update will retry on next launch; nothing to fix.

</details>

<details>
<summary><strong>The PWA shows a stale build after I deployed a new one</strong></summary>

The service worker uses network-first for navigation, so a second visit when online should fetch the new shell. If you want to force-refresh: from the installed PWA, pull-to-refresh or close-and-reopen the app. From a browser, hard-refresh and clear site data once.

</details>

<details>
<summary><strong>I forgot my account password</strong></summary>

Nobody can reset it for you: your notes are encrypted with a key made from your password, and that key never leaves your device. In the desktop app, use the first of these that fits:

1. **You have your recovery codes.** On the sign-in screen (or the PIN lock screen) open *Recover with codes* and set a new password. Your notes stay as they are. If you chose to keep the codes on this Mac, the same page can use them after Touch ID or your Mac password.
2. **Cadence is still open or signed in.** Do not sign out: signing out deletes the key this computer remembers. Go to *Settings → Data & backup → Export backup*, which does not ask for the password. Go on only if Cadence says *Backup saved*; if it says *incomplete*, something is missing from the file, so stay signed in. Then sign out, create a new account with a different email, and import the file. Keep the `.zip` until you have checked your notes there. Locked notes still need their own Notes passphrase.
3. **You have an exported backup or a daily backup folder.** Create a new account with a different email and import it: a `.zip` with *Import backup*, a daily folder with *Advanced → Import a backup folder*. They are not encrypted, so no password is needed.

Without any of these the notes cannot be opened again, by you or by us. The automatic snapshots inside the app do not help, because they are encrypted with the same password. Do not delete or edit `cadence-accounts.json` or `cadence-data-<userId>.json`: a data file imported into a new account cannot be opened, and recovery codes need the account record.

</details>

<details>
<summary><strong>I forgot my PIN</strong></summary>

The lock screen has a *Forgot PIN? Reset with account password* link. It asks for your account password (the one you sign in with), rate-limits attempts, and on success clears the PIN so you can set a new one. No terminal commands required.

Forgot the password too? The same screen links to account recovery: your recovery codes set a new password, and that password removes the PIN.

</details>

<details>
<summary><strong>I updated and my data looks empty / I see a "refusing to overwrite" banner</strong></summary>

Don't panic — your data is still on disk. Open *Settings → Backups & recovery*. The page lists every candidate source: the current file, the legacy single-user file (`leeadman-data.json`, from pre-accounts builds), every automatic snapshot (50 rolling slots labelled `launch` / `post-login` / `pre-save` / `pre-pwchange` / `pre-restore`), and any orphaned per-user file from a previous account UUID. Pick the one with the right item counts → **Restore**. The current state is itself snapshotted as `pre-restore` first, so the operation is reversible.

</details>
