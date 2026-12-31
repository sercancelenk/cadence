<!-- markdownlint-disable MD033 MD041 -->
<div align="center">

<img src="public/icon.svg" alt="" width="96" height="96" />

# Cadence

**Notes, to-dos and a plan for the day, kept on your Mac.**

[**Download for Mac**](https://github.com/sercancelenk/cadence/releases/latest) ·
[Open the web app](https://sercancelenk.github.io/cadence/app/) ·
[Website](https://sercancelenk.github.io/cadence/) ·
[What's new](https://sercancelenk.github.io/cadence/whats-new/) ·
[User guide](docs/USER-GUIDE.md)

[![Latest release](https://img.shields.io/github/v/release/sercancelenk/cadence?display_name=tag&sort=semver)](https://github.com/sercancelenk/cadence/releases/latest)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

</div>

Write things down, turn them into tasks, and decide what today is for. The Mac app encrypts your workspace on your own computer.
There is no cloud account, no sync service and no telemetry. It speaks English and Turkish.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/notes-dark.webp" />
  <img src="docs/screenshots/notes-light.webp" alt="Notes in Cadence: lists on the left, and a launch plan with an attached file, checkboxes and a table" />
</picture>

## Install

**On a Mac** (macOS 12 or later, Apple silicon and Intel): download the `.dmg` from the
[latest release](https://github.com/sercancelenk/cadence/releases/latest), open it and drag Cadence into Applications. It is
signed and notarized, and it updates itself. On first launch you make an account that exists only on that Mac.
It is offered stable versions only, unless you choose betas too in *Settings → About → Auto updates*.

**On a phone or any other computer**: open the [web app](https://sercancelenk.github.io/cadence/app/). To keep it on a phone,
use *Share → Add to Home Screen* on an iPhone, or *⋮ → Install app* on Android. The web app keeps its own data in that browser,
**not encrypted**.

## What it does

| | |
|---|---|
| **Notes** | Rich text, tables, checkboxes, pictures, attached files, code and Mermaid diagrams, in lists inside lists. Earlier versions of each note on the Mac. A passphrase of its own for the text of the ones you lock; with recovery on, your account password opens them too. |
| **Labels** | One set for notes and tasks. Filter by them, or see everything with a label on one page. |
| **To-dos** | Lists, sub-tasks, dates, reminders that repeat, and links to the notes behind a task. Undo right after a delete. |
| **Planning** | Your tasks by what is important and urgent, and up to ten as today's focus. |
| **On the Mac** | Notes pinned to the desktop, a quick note from any app, today's focus in the menu bar. |
| **Agenda, teams, 1:1s** | The next seven days in one list. Goals, feedback and a running agenda for the people you work with. |
| **Your AI assistant** | Connect one on your Mac, such as Claude Code or Codex, to the lists you open. Where you allow it, it adds and changes tasks, writes and edits notes, and sets labels, and it can tell you what you finished. It cannot delete, and you can undo its changes for 30 days. If you quit Cadence, a question from an assistant you connected opens it again in the background, locked until you enter your PIN; you can switch that off. Others that support MCP can be added by hand. |
| **AI inside Cadence** | Through a gateway you or your company run. Off until you set one up. |
| **Tools** | Sketches, ER diagrams, JSON and YAML, encoders, hashes, cron, code from curl. And three small games. |

<table>
<tr>
<td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/todos-dark.webp" /><img src="docs/screenshots/todos-light.webp" alt="A to-do list with a task, its four sub-tasks and their dates" /></picture></td>
<td width="50%"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/planning-dark.webp" /><img src="docs/screenshots/planning-light.webp" alt="Planning: Today focus, and boxes for Do first, Schedule, Delegate, Eliminate and Unsorted" /></picture></td>
</tr>
</table>

## Data, privacy and backups

| | |
|---|---|
| Notes, tasks, people, pictures, files and note versions in the Mac app | **Encrypted** with AES-256-GCM, under a key made from your account password. You stay signed in, so set a PIN if others use your Mac account. |
| Reminders, and files you open from a note | Readable for a while: macOS shows a reminder's text and may keep it in its notification list, and an opened file is copied until Cadence locks or quits. |
| Your name, email and settings in the Mac app | Not encrypted, and they stay on the Mac. So do crash reports. |
| Everything in the web app | **Not encrypted**, except the text of notes you lock. It stays in that browser. |
| Backups you export, and the daily backup folder | **Not encrypted.** AI keys are left out. |
| What goes over the network | The Mac app asks GitHub for new versions. If you set them up: what you send to your AI gateway, and what a connected assistant reads. |

- **Snapshots.** The Mac app keeps the last 50, and saves what you have before it restores one.
- **Another device.** Export a backup and add it there. [Moving data](docs/LAN-SYNC.md)
- **A forgotten password.** Save your recovery codes. Without the password, the codes, a backup or a
  Mac that is still signed in, nobody can open your notes.
  [What to do](docs/DATA-AND-STORAGE.md#troubleshooting)

The full list of files is in [PRIVACY.md](PRIVACY.md), the details in [Data and storage](docs/DATA-AND-STORAGE.md).

## Building from source

You need Node.js 22.12 or newer.

```bash
git clone https://github.com/sercancelenk/cadence.git
cd cadence
npm install
npm run dev      # the app, with its own data folder
npm run check    # types and unit tests
```

Cadence is Electron, React and TypeScript. Start with [Developing Cadence](docs/DEVELOPMENT.md) and the
[Electron guide](docs/electron-guide.md). The rule above all others is in [zero data loss](docs/rules/zero-data-loss.md): no
change may lose anything a user wrote.

## Documentation

| For everyone | For developers | For companies |
|---|---|---|
| [User guide](docs/USER-GUIDE.md) ([Türkçe](docs/USER-GUIDE.tr.md)) | [Developing](docs/DEVELOPMENT.md) | [Cadence at work](docs/ENTERPRISE.md) |
| [Data and storage](docs/DATA-AND-STORAGE.md) | [Releasing](docs/RELEASING.md) | [Deployment and policy](docs/DEPLOYMENT-AND-POLICY.md) |
| [AI and gateways](docs/AI-INTEGRATION.md) | [Compatibility](docs/COMPATIBILITY.md) | |
| [Changelog](CHANGELOG.md) | [Roadmap history](docs/ROADMAP.md) | |

### Troubleshooting

*I forgot my account password*, *I forgot my PIN*, *my data looks empty after an update*: see
[Troubleshooting](docs/DATA-AND-STORAGE.md#troubleshooting).

### Contributing

[Issues](https://github.com/sercancelenk/cadence/issues) and pull requests are welcome.
[Before a pull request](docs/DEVELOPMENT.md#before-a-pull-request) says what to run.

## License

MIT © Sercan Çelenk. See [LICENSE](LICENSE), the [privacy policy](PRIVACY.md) and the [terms](TERMS.md). Cadence is not
affiliated with or endorsed by Anthropic, Apple, GitHub or OpenAI.
