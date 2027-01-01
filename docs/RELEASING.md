# Releasing: beta first, then stable

Releases are cut by hand: **Actions → Release → Run workflow**, and the only choice is the **channel**.

| Channel | What it publishes | Who is offered it |
|---|---|---|
| **beta** (default) | GitHub **pre-release** `v2026.10.150-beta.1`, update file `beta-mac.yml` | Installs with betas chosen (see below) |
| **stable-trial** | The stable build `v2026.10.150`, marked as a pre-release | Installs with betas chosen, until it is opened |
| **stable** | Normal GitHub release `v2026.10.150`, update file `latest-mac.yml` | Every install (stable and beta) |

**Who has betas chosen.** *Settings → About → Auto updates* offers *Stable versions only* and *Stable and beta versions*
(`electron/updates/betaChoice.cjs`, stored in `update-prefs.json`). Until someone picks one, a beta install has betas and a
stable install does not, exactly as before the setting existed (also when the file is missing or broken, and for every build up to
v2026.12.105, which has no setting).

## How the updater keeps the two apart (read from `electron-updater`, not assumed)

- Before every check the app sets `allowPrerelease` to the choice and `allowDowngrade` to false. It never sets
  `autoUpdater.channel`: that setter turns `allowDowngrade` on.
- With betas off (a **stable** install by default), `allowPrerelease` is false: it asks GitHub for the
  *latest non-prerelease* release and never sees a beta. A beta build's `app-update.yml` says `channel: beta`, so for a beta
  install that gave betas up the app hands electron-updater the same options with `channel: latest`; otherwise it would look
  for `beta-mac.yml` in the stable release and fail.
- With betas on, a **stable** install takes the newest entry of the release feed, whatever it is: a beta, a stable-trial or
  an opened stable. Only a higher version than its own is ever offered.
- A **beta** install (`...-beta.1`) has `allowPrerelease` on unless betas were given up. It walks the release feed, takes the newest entry and
  reads `beta-mac.yml` for a beta tag, `latest-mac.yml` for a stable tag. So a beta tester is
  offered the next beta, and also the next stable release as soon as one exists, and then continues on stable.
- A beta is the **same build number plus `-beta.1`**: it sorts below its own stable release and above every earlier
  build, so promoting is just running the workflow again with `stable` (a new build number, a higher version).

## Cutting a beta and using it

1. Make sure `main` is what you want to test and that CI is green, and that it has the **release notes** (see below).
2. Run **Release** with channel **beta**. Wait for the macOS job.
   The macOS job starts next to the CI checks and signs and notarizes meanwhile. It publishes only after every check
   passed (`scripts/ci/publish-gate.cjs`); if a check fails, nothing is published.
3. Download the `.dmg` from the **pre-release** on the Releases page and install it over
   your normal Cadence. Your data folder is shared, so **export a backup first** (Settings → Data & backup).
4. Settings → About shows the version as e.g. `October 2026 (beta)`. Use it for a few days.
5. Happy? Go on with "Stable, step by step" below.
6. Found a problem? Fix it and run **beta** again; beta installs get the new beta. Stable users saw nothing.

## Release notes

The text of `docs/release-notes/v<version>.md` becomes the text of the release on GitHub, for every channel, without its first
line, which is for the website ([the format](./release-notes/README.md); `<!-- released: not yet -->` until the version is opened to everyone, and for good in a beta). The version is the
year, the month and the number of the workflow run, which nobody chooses: it is **one more than the last run of Release**,
whatever became of that run. After run 107, a beta needs `v2026.12.108-beta.1.md`, a stable `v2026.12.108.md`,
also when run 107 published nothing.

Without that file, or with one that has no first line or no text, the macOS job stops before it builds anything and names the file the next run needs.
Mind the month: it is the one (UTC) in which the workflow starts.

`scripts/ci/release.mjs` hands the file to `gh`, which makes the release as a draft, uploads everything and only then shows it.
So a release never appears without its notes or its files. If the job breaks off while it uploads, look at **Releases** for a draft of
that version and delete it before you run the job again. A version that is already out is never written over.

## The lowest macOS

Electron decides it: macOS 13 since Electron 44. The update file says so (`minimumSystemVersion`, as the version of the kernel: 22
is macOS 13), and every Cadence since the support floor reads that before it offers an update. A Mac with macOS 12 is told
that it is up to date and keeps the version it has. `scripts/ci/release.mjs` writes the field and stops the release when the built app needs another macOS;
`scripts/compat/update-check.mjs` shows what each published version does with it.

**With the first stable on Electron 44** (see "Stable, step by step"): a Mac with macOS 12 that still has an older version is
offered nothing any more, also not 2026.12.106, the last one it can run. So the website (`landing/index.html`, twice) and the
README say macOS 13 from then on and link to v2026.12.106 for macOS 12. Until then they say macOS 12, which is true for the
version they offer. The same goes for every later release that raises it.

## Stable, step by step

First the beta installs get it, then everyone, with the very same files.

1. On the code to be released, run `node scripts/compat/update-check.mjs` and `node scripts/compat/upgrade-check.mjs`: every
   beta since the last stable finds the next one, and its data opens unchanged.
   The CI checks that run before anything is published must be green too, the two for assistants among them: many chats at
   once (`electron/agentAccess/manyAgents.test.ts`) and the real helper program (job `agent-helper`, or
   `npm run check:agent-helper` on a Mac). **Any red: no release** (`docs/rules/assistant-access.md`).
2. `main` must have a commit **newer** than the last beta's. A beta install takes the first entry of GitHub's release feed;
   two releases on one commit have no order there that we can rely on.
3. Run **Release** with channel **stable-trial**. Beta installs are offered it within hours, or at once with **Check for
   updates**. Stable installs and the download page see nothing.
4. Let a beta install update itself on a real Mac: the version has no "(beta)" any more; notes, tasks, attachments, PIN and
   pinned notes are there.
5. **Does it need a newer macOS than the stable before it?** For the first stable after 2026.12.106 the answer is yes. Then change the
   website and the README first ("The lowest macOS" above); they go live in the last step.
6. **Open it to everyone.** On GitHub: **Releases** > the release > the pencil (**Edit**) > untick **Set as a pre-release** >
   tick **Set as the latest release** > **Update release**. Change nothing else: not the tag, not the files.
7. Check it: <https://github.com/sercancelenk/cadence/releases/latest> leads to the new version, with the text of its file in
   [release-notes](./release-notes/README.md) as its description. Put the day into the first line of that file, and run
   **Deploy site to GitHub Pages**: the website (its *What's new* page too) and the web app follow.

If the trial finds a problem, do not open it. Fix it and run **stable-trial** again (a higher version). An install that already
took the first trial is a stable install now: unless betas were ticked in Settings, it is offered no further beta or trial,
only the next release that is opened. Whoever wants to go on testing betas after a stable ticks *Stable and beta versions*.
A Mac on v2026.12.105 or older has no such setting: it goes back to betas only with one manual install of a beta (or once it
has a stable with the setting).

**Giving betas up never moves anyone back.** An install that switches to *Stable versions only* stays on its version until a
newer stable is opened; going back to an older version needs a manual install of that `.dmg`. A beta still downloading is
stopped. One already downloaded has been handed to macOS (Squirrel.Mac): Electron applies it at the next start whatever the app
does (its `autoUpdater.quitAndInstall` docs) and has no call to take it back, so Settings says that it will still be
installed.

Do not publish the next beta before the stable is opened and picked up: a beta install that has not updated yet would be
offered that beta instead. The same holds for a stable install with betas ticked: it, too, reads only the newest entry of the feed.

## Rules this relies on

- The version guard (`scripts/validate-release-config.mjs --check-version`) compares the numeric part against the
  latest **stable** release, so a beta can only be cut with a build number above it. A beta can never lower the
  version stable users are offered.
- Never use `electron-builder --publish always`, anywhere: it uploads files before they are checked and without the lowest macOS. For a local test package see "Local package"
  below.

## Local package (nothing is uploaded)

```bash
npm run build:reminder-helper && npm run build:web
npx electron-builder --mac dmg --arm64 --publish never \
  -c.extraMetadata.version=2026.10.900-beta.1 -c.mac.notarize=false
```

The result is in `release/`. Use a version above the latest published one so the app does not try to "update"
itself to an older number.

To check that a packaged build starts without touching your data (it uses a throwaway data folder through
`CADENCE_USER_DATA_DIR`), build an unpacked copy and run the smoke script:

```bash
npx electron-builder --mac dir --arm64 --publish never -c.mac.identity=null -c.mac.notarize=false \
  -c.directories.output=/tmp/cadence-pack
codesign --force --deep -s - /tmp/cadence-pack/mac-arm64/Cadence.app   # Apple Silicon will not start an unsigned copy
node scripts/smoke/closed-doors.mjs /tmp/cadence-pack/mac-arm64/Cadence.app/Contents/MacOS/Cadence      # as it is
node scripts/smoke/open-for-checks.mjs /tmp/cadence-pack/mac-arm64/Cadence.app/Contents/MacOS/Cadence   # lets Playwright in
node scripts/smoke-packaged.mjs /tmp/cadence-pack/mac-arm64/Cadence.app/Contents/MacOS/Cadence
```

Before a release, also run **Actions > CI > Run workflow** with the profile `desktop` on the branch or on `main`: it packages
the app like a release, only without a certificate, on a macOS machine, checks that it starts and that no other program gets into it
(`scripts/smoke/closed-doors.mjs`), opens that copy for the checks and clicks through it (`scripts/smoke-desktop.mjs`): list order, JSON / YAML, the
PIN lock, agent access and quitting with notes pinned to the desktop on macOS, a crash of the window, and data of the oldest
supported release. It then puts the app into `/Applications`, quits it and lets the real helper open it again
(`scripts/smoke/agentStart.mjs`): one question, 64 at once, a quit in the middle of work, menu bar only. **After a release is
published, run it again with its tag in `release`**: it then takes the published, signed `.dmg`, checks signature and
notarization, and does all of the above with it (signed again without an identity before the clicking starts: what users get
cannot be driven from outside). **Then a third time, with the tag of the latest stable in `update_from` as well**: that version,
as users have it, finds the new one, installs it and starts again, and the note, the PIN and the kept sign-in are still there. With the tag of the latest beta it does the same from
that one (2026.12.106 makes the data, because later versions cannot be driven). The runs do not cover Touch ID, the native question sheet, a notification on screen or a real
AI agent.

## Windows is switched off

Since December 2026 no Windows build is made or offered: it had no users, nobody could test it, and its updates very
likely never worked. Nothing was deleted: the Windows code, the reminder helper (`electron/reminder/native-windows`), the
`win` target in `package.json` and the smoke scripts stay.

**Why the updates failed.** The Windows job got the Apple Developer ID certificate (`CSC_LINK`) and signed the installer
with it. electron-builder then wrote that name into `app-update.yml` as `publisherName`, and electron-updater refuses an
update unless Windows itself calls the signature valid. Windows is not known to trust Apple's certificates. Copies already
installed (up to v2026.12.103-beta.1) carry that rule, so they need one manual install.

**To switch it on again:**

1. Get a Windows code signing certificate (or a signing service). **Never give a Windows job the Apple certificate or its
   secrets again.** Without a certificate, set `build.win.verifyUpdateCodeSignature` to `false`; updates then rest on HTTPS
   and the SHA-512 in the release only.
2. Bring back what the commit "build(release): ship macOS only" took out: the `win` job in `release.yml`, the Windows row
   and .NET step of the `desktop` profile in `ci.yml`, `FIRST_PUBLISHER` in `publish-gate.cjs` (two jobs must not create
   the same release at the same moment), and the download card. Give the job the new certificate.
3. Pass `--windows` to `scripts/validate-release-config.mjs` and to `scripts/compat/update-check.mjs`.
4. Install a build on a real Windows machine and let it update itself once before anyone is offered it.

## Support window

Every change must keep working for data written by the **current release and every release from 2026.10.82 onward**. See
`docs/COMPATIBILITY.md`.
