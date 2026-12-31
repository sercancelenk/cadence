# Developing Cadence

Building, testing, releasing and signing. Moved here from the README in December 2026. How the desktop side works, step by
step: [electron-guide.md](./electron-guide.md).

## Building from source

### Requirements

- Node.js 22.12+ (Electron's install script needs it)
- npm 10+
- macOS 13+ (only for producing a macOS DMG)

### Install

```bash
git clone https://github.com/sercancelenk/cadence.git
cd cadence
npm install
```

### Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Starts Vite at `http://localhost:5173` and launches Electron pointed at it with hot reload. Runs in an **isolated `userData` directory** (`~/Library/Application Support/Cadence (Dev)/` on macOS), so a dev session can never read, write or corrupt the data of the installed app — see [Dev vs installed app data isolation](#dev-vs-installed-app-data-isolation). |
| `npm run build:web` | Builds the Electron-targeted React bundle (`base: ./`) into `dist/`. |
| `npm run build:pwa` | Builds the GitHub-Pages-targeted PWA bundle (`base: /cadence/app/`) into `dist/app/`. `npm run build:pages` adds the landing page around it. |
| `npm run screenshots` | Retakes every picture of the landing page and the README from the real app ([docs/screenshots](./screenshots/README.md)). |
| `npm run build` | `build:web` + `electron-builder` (local desktop bundle). |
| `npm run build:release` | The helpers + `build:web` + `electron-builder`, uploading nothing. The release workflow publishes with `scripts/ci/release.mjs`. |
| `npm run icons` | Regenerates PWA icons from `public/icon.svg` (uses `sharp`). |
| `npm run preview` | Vite preview server for the last build. |
| `npm test` | Runs the [Vitest](https://vitest.dev) unit + integration suite . Fast, no network, runs under `jsdom`. |
| `npm run test:watch` | Same suite in watch mode, for TDD-style iteration. |
| `npm run check:env` | Pre-deploy sanity check: Node version, required source files (`README.md`, `PRIVACY.md`, `TERMS.md`, `.env.example`), `.gitignore` safety (no `.env` leaks), and the shape of `VITE_GOOGLE_OAUTH_CLIENT_ID`. Returns non-zero if anything critical is wrong, useful as a release-pipeline gate. |

### Testing

```bash
# One-shot
npm test

# Watch (re-runs on file change)
npm run test:watch
```

The suite covers the parts of the codebase that have the highest blast radius if they regress:

- **`src/lib/snapshotCrypto.test.ts`** — round-trip encrypt/decrypt, wrong passphrase, tampering detection, unsupported-version branch.
- **`src/lib/syncSnapshotGuard.test.ts`** — `parseRemoteSnapshot` accepts every valid shape and refuses every invalid one (defends against an empty/garbled remote overwriting your local data).
- **`src/core/model/mergeWorkspace.test.ts`** — the additive "import items from another device" merge: additive-only, no overwrite, content dedupe, idempotency, singleton protection.
- **`src/lib/useSyncAutoSync.test.ts`** — the full sync state machine (first-time pull, first-time seed, dirty push, clean pull, not-modified, conflict, auth-required, corrupt-remote) against a scripted `FakeBackend`.
- **`src/lib/syncBackends/gdrive.test.ts`** — 19 integration scenarios against a `fetch`-mocked Drive (auth, pull-ok, no-snapshot, wrong-password, not-modified, file-create, file-update, conflict, 401, network-error, 5xx retry-loop, 413 too-large, status, disconnect).
- **`src/lib/syncBackends/gdriveAuth.test.ts`** — OAuth token persistence, silent refresh-on-expiry, `signOut` revoke, redirect broker handling, runtime client-ID override priority.

No real network and no Drive credentials are needed — CI runs the same suite on every push, split over three machines. Test files run under `jsdom`, except the ones in `src/test/nodeTestFiles.json`: they read no browser global, so they skip building a browser window (much faster). If one of them starts to need one it fails and says so; take it off the list.

### Local DMG without Apple credentials

```bash
CSC_IDENTITY_AUTO_DISCOVERY=false npm run build
```

### Windows / Linux builds (experimental, not in CI)

Releases are for macOS only; on Windows and Linux people use the web app. The code runs on all three, so you can build the
desktop app yourself. Nobody tests these builds. What it takes to
publish them again: [RELEASING.md](./RELEASING.md#windows-is-switched-off).

**Windows (portable .exe, unsigned)** — fastest path; no installer, no SmartScreen reputation needed (still shows a "Windows protected your PC" warning the first time; click *More info → Run anyway*).

```bash
# Run on a Windows machine (or via Wine on macOS/Linux with electron-builder docs)
npm pkg set "build.win.target=portable"
npm run build
# Output: release/Cadence-<version>-portable.exe
```

**Windows (NSIS installer, unsigned)** — full Start-menu + uninstall integration.

```bash
npm pkg set "build.win.target=nsis"
npm pkg set "build.nsis.oneClick=false"
npm pkg set "build.nsis.allowToChangeInstallationDirectory=true"
npm run build
# Output: release/Cadence Setup <version>.exe
```

**Linux (AppImage)** — single executable file; works on most distros without root.

```bash
# Run on Linux (or macOS with Docker for cross-compile)
npm pkg set "build.linux.target=AppImage"
npm pkg set "build.linux.category=Office"
npm run build
# Output: release/Cadence-<version>.AppImage
```

Data lives in `%APPDATA%\Cadence\` on Windows and `~/.config/cadence/` on Linux — `app.getPath('userData')` resolves per-OS automatically and the same encryption + backup rules apply.

### Dev vs installed app data isolation

If you've already installed Cadence from a DMG **and** you want to run the
local checkout side-by-side to try out new features, the two builds could
otherwise share the same on-disk data — Electron derives `userData` from
`app.getName()`, and macOS APFS is case-insensitive, so two builds with
the same display name resolve to the same directory. Running a dev build
on prod data is risky because a dev build typically writes a newer
on-disk schema than the installed version understands, which can silently
strip new fields on the next save.

To prevent this, `electron/main.cjs` detects dev mode (the
`VITE_DEV_SERVER_URL` env var that `npm run dev` sets) and routes everything
through a separate folder:

| Build | macOS `userData` |
|---|---|
| Installed DMG (production) | `~/Library/Application Support/Cadence/` |
| `npm run dev` | `~/Library/Application Support/Cadence (Dev)/` |

#### One-shot migration from the pre-rename name

This project used to be called *Leeadman*. The very first launch after the
rename detects a `~/Library/Application Support/Leeadman/` (or `Leeadman
(Dev)/` for dev) folder, copies its contents into the new `Cadence/` (or
`Cadence (Dev)/`) folder, and **renames every `leeadman-*.json` to
`cadence-*.json` on the way**. The legacy folder is left in place untouched
as a safety net — feel free to delete it manually once you've confirmed
your data made it across. The migration is guarded by the presence of
`cadence-accounts.json` in the new folder, so it never runs twice and
never overwrites a workspace you've already started using under the new
name.

Side effects you should know about:

- A brand-new dev session starts with **no accounts, no tasks, no notes** —
  you'll see the same "register an account" screen as a brand-new user.
- The single-instance lock keys off `app.getName()` too, so the installed
  app and a dev session can **run at the same time**. They'll appear as two
  separate apps in the Dock; both windows are functional.
- Auto-update is already gated by `app.isPackaged`, so the dev session
  never tries to update itself.
- To **test on a copy of your real data**, quit the installed app first
  (it writes on quit), then copy the file you care about:
  ```bash
  cp -R "~/Library/Application Support/Cadence/"* \
        "~/Library/Application Support/Cadence (Dev)/"
  ```
  This includes accounts, encrypted data files, backups and sync config.
  The dev session opens the next time you `npm run dev`.

> New to Electron? Have a look at the [**Electron deep dive**](./electron-guide.md)
> guide — it explains the main / renderer / preload split, the IPC patterns
> we use and the build pipeline this command actually runs.

## The data model

```
Account
└── App data file (JSON)
    ├── Utilities (Document scratch pad, JSON/YAML editor)
    └── Teams[]
        ├── Me              (auto-created per team)
        ├── My leader       (auto-created per team)
        └── People[]
            ├── Profile + scratchpad (markdown)
            ├── 1:1 agenda (markdown, archivable)
            └── Items[]
                ├── Task          (due date, reminders)
                ├── Goal          (status, start, deadline)
                ├── Note          (markdown body)
                ├── Feedback      (praise / coaching / concern)
                └── Document      (URL)

Personal
├── Note lists[] (lists inside lists) → Notes[]
├── To-do lists[] → Tasks[] → Sub-tasks[] (one level)
└── Links between notes and tasks
```

- **Account** — local user; password is stored as a salted scrypt hash.
- **Team** — a workspace boundary. Mark teams as Active / Paused / Archived and pin favourites.
- **Me** — your personal space inside a team.
- **My leader** — a dedicated workspace for the relationship with your manager.
- **People** — direct reports / peers; each one has a profile, scratchpad, 1:1 agenda and items.
- **Items** — task, goal, note, feedback, document. All can carry markdown body and reminders.
- **To-dos** — personal lists, fully decoupled from teams.

The complete data model is in [`src/core/model`](../src/core/model/index.ts).

## Project structure

- `electron/`: the main process. `main.cjs` (window, IPC, auth, saving, updates), `preload.cjs` (what the window may call),
  `persistence/` (encryption and durable writes), and one folder per desktop feature: `agentAccess`, `stickies`,
  `quickCapture`, `reminder`, `shortcuts`, `background`, `externalFiles`, `codeSafe`.
- `src/`: the React app. `core/model/` (data types, migrations, merging), `providers/` (loading, saving, accounts),
  `features/` (one folder per area), `views/` (pages), `lib/` (AI, rich text, crypto), `styles/`.
- `landing/`: the site at `/cadence/`; the web app is published next to it at `/cadence/app/`.
- `scripts/`: builds, releases, compatibility checks, demo data and screenshots.
- `e2e/`, `e2e-pages/`: Playwright suites. Unit tests lie next to the code they test.
- `docs/`: guides and rules; `docs/rules/` applies to every change.

## Building the PWA locally

```bash
# Regenerate icons after editing public/icon.svg
npm run icons

# Build for GitHub Pages (base path /cadence/app/)
npm run build:pwa
```

### Files added for PWA support

```
public/
  manifest.webmanifest      # PWA metadata
  sw.js                     # Service worker (offline cache, auto-update)
  icon.svg                  # Source vector logo
  icon-192.png              # Manifest icon (any)
  icon-512.png              # Manifest icon (any) + splash
  icon-maskable-512.png     # Adaptive icon for Android (safe-zone padded)
  apple-touch-icon.png      # 180×180 iOS home-screen icon
  favicon-32.png            # Browser tab icon
scripts/
  generate-pwa-icons.mjs    # sharp-powered icon rasteriser
src/pwa.ts                  # SW registration (skipped under Electron/file://)
.github/workflows/pages.yml # Automated Pages deploy
```

## Releasing

Channels, versions and the steps before a release: [RELEASING.md](./RELEASING.md).

Both the desktop release and the PWA deploy are **manual**, and **nothing
runs automatically on push or pull request**. To publish, open the *Actions*
tab and pick the workflow you want; CI runs first as a gate inside it.

### Workflows at a glance

| Workflow | Trigger | What it does |
|---|---|---|
| [`ci.yml`](../.github/workflows/ci.yml) | reusable (`workflow_call`) + manual (`Run workflow`) | `npm run typecheck` + `npm test` + `npm run build:web`. Invoked as the green-light gate by Release & Pages; you can also fire it on demand to sanity-check a branch. |
| [`pages.yml`](../.github/workflows/pages.yml) | manual (`Run workflow`) | Calls CI → `npm run build:pwa` → publishes to GitHub Pages. |
| [`release.yml`](../.github/workflows/release.yml) | manual (`Run workflow`) | Calls CI → computes a CalVer version `YYYY.M.<run_number>` and guards it against the latest release (updater-safety) → builds, signs and notarizes → checks the files and starts the signed app → makes the GitHub Release with DMG, ZIP, `latest-mac.yml` and the text of `docs/release-notes/v<version>.md`. |

### Cutting a desktop release

1. **Actions** tab → **Release** → **Run workflow** (on `main`).
2. The reusable CI job runs first; if it goes red the macOS job is skipped, no DMG built, no Apple minutes burned.
3. On green, the macOS runner signs + notarizes + publishes. Once the release shows up on GitHub, every installed Cadence picks it up via [`electron-updater`](./DATA-AND-STORAGE.md#auto-updates).

### Updating the mobile PWA

1. **Actions** tab → **Deploy site to GitHub Pages** → **Run workflow**.
2. Same CI gate, then the PWA bundle is rebuilt and Pages is updated. The service worker `CACHE_VERSION` invalidation makes existing installs pull the new shell on next visit.

Required repository permissions: **Settings → Actions → General → Workflow permissions = Read and write**.

## macOS code signing & notarization

For DMGs to open without the "… is damaged and can't be opened" Gatekeeper error on someone else's Mac, the build **must** be:

1. Signed with a **Developer ID Application** certificate from a paid Apple Developer Program account, and
2. Notarized by Apple's `notarytool` service.

This repo's release workflow does both automatically. You only need to set up the secrets once.

### 1. Create a Developer ID Application certificate

1. In **Keychain Access**, open *Certificate Assistant → Request a Certificate From a Certificate Authority…*. Save the CSR to disk.
2. In [developer.apple.com → Certificates](https://developer.apple.com/account/resources/certificates/list), click **+**, choose **Developer ID Application** under *Software*, then *G2 Sub-CA (Xcode 11.4.1 or later)*.
3. Upload the CSR, download the resulting `.cer`, and double-click to install it into the **login** keychain.
4. In *Keychain Access → My Certificates*, verify that "Developer ID Application: \<Your Name\> (\<TEAM\_ID\>)" appears with a private key under it.

### 2. Export the certificate as `.p12`

1. Right-click the certificate → **Export…** → format **Personal Information Exchange (.p12)**.
2. Set a strong export password (this becomes `CSC_KEY_PASSWORD` below).
3. Save as `developer-id.p12`.

### 3. Create an App-Specific Password

1. Go to <https://appleid.apple.com>.
2. *Sign-In and Security → App-Specific Passwords → +*.
3. Save the generated `xxxx-xxxx-xxxx-xxxx` password.

### 4. Add GitHub repository secrets

In **Settings → Secrets and variables → Actions**, add:

| Secret name                   | Value                                                                 |
| ----------------------------- | --------------------------------------------------------------------- |
| `CSC_LINK`                    | base64 of `developer-id.p12` — `base64 -i developer-id.p12 \| pbcopy` |
| `CSC_KEY_PASSWORD`            | `.p12` export password                                                |
| `APPLE_ID`                    | Apple Developer account email                                         |
| `APPLE_APP_SPECIFIC_PASSWORD` | the `xxxx-xxxx-xxxx-xxxx` password                                    |
| `APPLE_TEAM_ID`               | 10-character Team ID (e.g. `ME5ER9CA9Q`)                              |

The Team ID is also configured in `package.json` under `build.mac.notarize.teamId` — update it there if you fork this project.

### 5. Verify locally

After installing a signed build:

```bash
codesign -dv --verbose=4 /Applications/Cadence.app
spctl -a -t exec -vv /Applications/Cadence.app
xcrun stapler validate /Applications/Cadence.app
```

`spctl` should respond with `accepted source=Notarized Developer ID`. If it does, every user can install your DMG without any warning.

### Entitlements

The signed binary uses the entitlements at [`build/entitlements.mac.plist`](../build/entitlements.mac.plist):

- `com.apple.security.cs.allow-jit` — required by V8 in Electron.
- `com.apple.security.cs.allow-unsigned-executable-memory` — JIT support.
- `com.apple.security.network.client` / `server` — outbound update checks and IPC.

Two that many Electron apps have are left out on purpose, and `scripts/validate-release-config.mjs` refuses them:
`disable-library-validation` and `allow-dyld-environment-variables` let any program of the user load its own code into Cadence.
`build.mac.additionalArguments` also writes `library` into the signature of every part. The hardened runtime asks for the same, but
only while System Integrity Protection is on; GitHub's Macs run without it.
An app signed with no identity (`--sign -`) therefore only starts without the hardened runtime and without that argument
(`npm pkg delete build.mac.additionalArguments`, as the `desktop` profile in `ci.yml` does).

### Fuses

`build.electronFuses` in `package.json` switches Electron's debugging doors off in the packaged program. What they do not cover
is closed by `electron/closedDoors.cjs`; what stays open is listed in [Data and storage](./DATA-AND-STORAGE.md#another-program-on-the-same-computer).
`node scripts/smoke/closed-doors.mjs <executable>` tries each door on a packaged app. Playwright needs one of them, so
`scripts/smoke/open-for-checks.mjs` opens it in a throwaway copy first.

## Before a pull request

Issues and pull requests are welcome. Please:

1. Use Node 22.12+, install with `npm install`, and run `npm run dev`.
2. Write code and commit messages in English. UI text is written in English too, through `t()`, with its Turkish in the
   catalog: see [interface languages](./I18N.md).
3. Before sending a PR, run:
   - `npm run typecheck` — strict type-check (same gate as CI).
   - `npm run check` — typecheck + unit tests in one shot.
   - `npm run build:web` — Electron-targeted Vite build.
   - `npm run build:pwa` — Pages-targeted Vite build.

### AI coding agents

This repo ships agent context for Claude Code: `AGENTS.md` (project map and owner rules) and
`docs/rules/` (`zero-data-loss`, `no-speculation`), plus a read-only data-safety reviewer agent in
`.claude/agents/data-safety-reviewer.md`. They steer AI agents toward verified, zero-data-loss work.

## Migration notes (from Leeadman)

<details>
<summary>Click to expand — only relevant if you used the pre-rename build.</summary>

The project was previously called *Leeadman*. The rename to *Cadence* touches every user-visible surface: window title, Dock, menus, manifest, on-disk file names (`cadence-data-<userId>.json`, `cadence-accounts.json`, …), localStorage keys and macOS `appId` (`com.cadence.app`).

If you have data from a pre-rename build on the same machine:

- **The desktop app auto-migrates it once on first launch.** It copies the contents of `~/Library/Application Support/Leeadman/` (or the equivalent on Windows / Linux) into the new `Cadence/` userData folder, renaming every `leeadman-*` file to `cadence-*`. The legacy folder stays in place as a safety net — feel free to delete it after confirming the migration worked.
- **PWA path migration.** Older PWA installs registered against `/cadence/?source=pwa`. The marketing landing now lives at `/cadence/` and the app moved to `/cadence/app/`; an inline redirect in the landing's `<head>` bounces `?source=pwa` traffic so existing PWA installs keep working without manual reinstall.
- **JSON backups still work.** If you only have a JSON backup (`leeadman-backup-*.json` exported from the old build), use *Settings → Backup → Import JSON* in the new app — the importer reads the file contents, not the filename.
- **Vite env variables.** `CADENCE_PWA=1` is the canonical flag now, but `LEEADMAN_PWA=1` is still accepted for one more release so old CI workflows don't break.

</details>
