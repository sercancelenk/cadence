# Cadence — Privacy Policy

**Effective date:** 2026-05-20
**Last updated:** 2026-12-31

This document explains exactly what data Cadence collects, where it lives, and who can read it. We err on the side of "explain plainly", not "lawyer-tight". If anything is unclear, open an issue at <https://github.com/sercancelenk/cadence/issues>.

## Summary in one paragraph

Cadence is a **local-first** app: every note, todo, team, person, goal and reminder you create is stored on the devices you use Cadence on, and never sent to any server we run. The desktop app encrypts it at rest; the web app does not (see the table below). The only times your data leaves your device are:

1. **When you move a backup file yourself** — you can export a backup and carry it to another device (AirDrop, Files, USB). This is a file *you* move; Cadence sends nothing over any network for it. **The file is not encrypted**, so keep it somewhere private.
2. **When you opt in to the AI assistant** — Cadence sends only the text you explicitly ask the assistant about (e.g. the contents of one task) to the AI gateway you set up, using **your own API key**. We never see this traffic.
3. **When you connect an AI agent (macOS app, opt-in)** — an agent you run on this computer, such as Claude Code, can read the note and task lists you opened for it, and add to or edit the ones where you allowed that. Cadence sends nothing over the network itself, but the agent passes what it reads to the AI provider it uses, under that provider's terms. Cadence hides values that look like passwords or keys, but cannot recognize every one. Locked notes, people data and closed lists are never given to an agent; of the archive it sees only the titles of finished tasks in lists you opened.

Cadence does not collect telemetry and does not run any analytics. There is no "Cadence server" to leak. The app itself makes no network request apart from case 2 above and the update check below: its fonts (the UI font and the Sketch hand-drawn fonts) ship inside the app, and the web app is served under a Content-Security-Policy that blocks scripts, fonts and images from other sites. What still reaches a third party:

- **The web app's host.** The web app is served by GitHub Pages, which sees your IP address and the files your browser downloads (the app, and later its updates), like any web host.
- **The landing page** (`sercancelenk.github.io/cadence/`, not the app) is served by GitHub Pages too, and asks GitHub's API for the latest version, to point the download button at it.
- **The desktop app's update check** (a periodic background check, which a policy file can turn off) asks GitHub Releases for a newer version and downloads it from there.
- **Spell checking** uses the system's own checker on macOS. A build you make yourself for Windows or Linux downloads its spelling dictionary from Google's servers instead (that is how Electron does it).

Versions before December 2026 could sync through your own Google Drive. That was removed: the app no longer contacts Google, and clears the tokens an earlier version stored. A snapshot uploaded back then is still in your Drive, encrypted with your sync passphrase, until you delete it at <https://drive.google.com> → Settings → Manage apps.

## Data Cadence stores locally

| Where | What | Encryption |
|---|---|---|
| Desktop (Electron) — `app.getPath('userData')` | The full AppData JSON (teams, people, items, todos, notes, settings) | AES-256-GCM with a key derived from your account password (scrypt) |
| Desktop — same path | Backups: rolling 50-snapshot history, images, attached files and note versions | Same as above |
| Desktop — `cadence-accounts.json`, `cadence-session.json` | Your email and display name, a salted scrypt hash of your password, who is signed in, and the sealed envelope of your recovery codes if you made any | **Not encrypted**; the hash and the envelope do not contain your password or codes |
| Desktop — `cadence-keycache-*` / `cadence-pinseal-*` | The key that keeps you signed in | Wrapped by the system's keychain, for your user account on this computer. Turn it off with *Stay signed in* in Settings. A PIN locks the screen, but keeps the key on disk too |
| Desktop — the system's notifications | The titles of reminders, which Cadence hands to the system to show | **Not encrypted by Cadence.** The system may keep them in its notification list |
| Desktop — settings files and the window's `localStorage` | Theme, window and sidebar choices, which notes are pinned to the desktop, game scores, and how many notes and tasks you had (to notice lost data) | **Not encrypted**; no text of notes or tasks |
| Desktop — `key-salts/` | What an earlier password or earlier recovery codes need to open images again, if an old version was used in between: a random salt and the codes' sealed envelope | No password, key or content in it. It opens nothing without that password or those codes |
| Desktop — same path, only while a backup is being imported or after that was cut off | Where the backup file is, its size and time, and when the import started, so it can be finished | No password, key or content in it |
| Desktop — the daily backup folder, if you choose one | One full copy per day | **Not encrypted**, like an exported backup |
| macOS app — same path | Recovery codes, only if you choose *Keep on this Mac* | Encrypted to a key inside this Mac's Secure Enclave. macOS asks for Touch ID or your Mac password each time they are used |
| macOS app — same path | Agent access, when you turn it on: which lists are open, which agents are connected, and a 30-day record of what they asked for and changed, with what is needed to undo a change (no titles, text or search words) | Same as above |
| macOS app — `agent-access/backups/` | A copy of an agent's settings file from before Cadence changed it. Such a file can hold keys you keep there for other tools | **Not encrypted**, like the original; readable only by your user account; deleted after a week, the next time Cadence runs |
| macOS app — `agent-access/clients/` | One connection key per connected agent, which the agent's helper program reads | **Not encrypted**; readable only by your user account. A key alone opens nothing: it works only while Cadence is unlocked, for the lists you opened, until you disconnect that agent |
| macOS app — `agent-access/tools.json` | The names and descriptions of what agents can ask Cadence, the same for everybody | Not encrypted; nothing of yours is in it |
| macOS app — `agent-access/start.json`, `start.lock` | Which connected agents may open Cadence while it is closed (made-up ids), where the app is, and when it was last opened that way | Not encrypted; readable only by your user account. Opening is all it allows: Cadence is locked then |
| Desktop — `Crashpad/` | Crash reports: a small copy of the crashed part's memory, for finding the cause | **Not encrypted.** Never sent anywhere. One can hold pieces of what was in use at that moment, such as a reminder's text. Kept for up to a year or 128 MB; you can delete them whenever Cadence is closed |
| Browser PWA — `localStorage` | The same AppData JSON, **including your AI provider keys** (they are part of the workspace settings) | **Not encrypted.** The browser keeps it per origin, and the origin `https://sercancelenk.github.io` is shared with every other site published under that GitHub account, so any page served there can read it. Anyone using the same browser profile can read it too. |
| Desktop — `IndexedDB` of the app window | Copies of images from notes and tasks, left by versions up to 2026.12.97 | **Not encrypted.** Newer versions write none and remove these in the background, each one after its encrypted image was checked |
| Desktop — `opened-files/` | A readable copy of a file attached to a note, made when you press **Open** | **Not encrypted**; readable only by your user account; removed when Cadence locks, when you sign out or quit, or at the next start |
| Browser PWA — `IndexedDB` | Images and files you paste or attach to notes | **Not encrypted**; same shared origin as above |
| Browser PWA — `IndexedDB`/`localStorage` (notes lock) | What is needed to check your Notes passphrase (when you locked a note) and, with recovery on, the passphrase itself, sealed with your account password | AES-256-GCM with a key derived from your Notes passphrase (PBKDF2). The same key encrypts the text of a locked note, here and in the desktop app; its title, labels and attached files are not under it. With recovery on, either password opens locked notes, so they are only as well protected as the weaker one |

## Data Cadence sends over the network

### Offline backup transfer (you, no network)

When you move data between your own devices with an exported backup, Cadence:

- Writes a backup file (portable ZIP, folder or JSON) to a location you choose. **It is not encrypted**: anyone who can open the file can read it. AI keys are not in it.
- Does nothing else — moving that file to another device (AirDrop, Files, USB) and importing it there is entirely under your control.

No server, no pairing, and no network connection between the devices is involved.

### AI assistant (you, opt-in, BYOK)

When you ask the AI assistant something, Cadence sends:

- The text you typed,
- The selected task / note / agenda body if any,
- Your model preference,

directly to the AI gateway you set up, using **your own API key**. The traffic flows from your device to that address, not through any Cadence server. Whoever runs the gateway can read what you send, and decides which AI model or company receives it. Cadence stores your API key locally; it is sent only with those direct calls.

Versions whose Settings → AI Assistant lets you choose Anthropic, OpenAI or Google send the same text straight to the one you chose, with your key for it. Newer versions have those choices turned off, and only an organization's policy file can turn them on. A key you saved for one of them earlier then stays on your device, is not used, and can be removed in Settings → AI Assistant.

### AI agents on your computer (you, opt-in, macOS app)

You choose which note and task lists agents can read, connect each agent yourself (on your click, Cadence adds one entry to that agent's settings and removes only that entry when you disconnect). Connecting needs your PIN and is the permission: Cadence does not ask again until you disconnect the agent. Agents can only read, except in lists where you also allow them to add and label notes, to edit notes, or to add and change tasks (which includes labels, links to notes and archiving finished ones); with a permission of its own they can make task lists. They can list the tasks you finished in a period, also after you archived them. They can never delete anything, and you can undo each change for 30 days. The connection is a local, encrypted one between programs of your own user account; no network port is opened. After you quit Cadence, a question from an agent you connected opens it again in the background, locked; nothing is read until you enter your PIN, and *Settings → Background & menu bar* turns this off. What an agent has already read cannot be taken back, and text in your notes can influence an agent that reads it, so open only the lists an agent needs.

## Children's privacy

Cadence is not directed at children under 13 and we do not knowingly collect any personal information from children.

## Changes to this policy

Any material change will be reflected in the **Last updated** date above and called out in the release notes. Because Cadence is open source, every word of this policy is in the same Git history as the code; you can verify exactly what changed when.

## Contact

Open an issue or discussion at <https://github.com/sercancelenk/cadence/issues>.
