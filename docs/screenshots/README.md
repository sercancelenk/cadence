# Marketing screenshots

PNG files here are copied to `dist/screenshots/` when you run `npm run build:pages` and appear on the GitHub Pages landing page.

## Before you capture

1. Use the demo workspace (optional but recommended):
   ```bash
   node scripts/generate-screenshot-demo.mjs
   ```
2. **Settings → Data & backup → Import backup** → choose `docs/demo/cadence-screenshot-demo.json`, then **Replace what's here**
3. Use a **throwaway test account** — import replaces the whole workspace.
4. **Dark theme** (`data-theme="dark"`) matches the landing page.
5. Desktop window ~1280×800 or wider; avoid devtools in frame.

## Required — landing page (replace these six)

| File | Route / view | What to show |
|------|----------------|--------------|
| `home.png` | `/` | Stat cards, today schedule, quick access |
| `notes.png` | `/notes` | Two-pane notes; one note selected; optional version-history button visible |
| `todos.png` | `/todos` | Mixed statuses; one task with details open |
| `agenda.png` | `/agenda` | Overdue + today + upcoming |
| `planning.png` | `/planning` | Eisenhower matrix + today focus strip |
| `settings.png` | `/settings` | Scroll to show **Account & security** + **Data & backup** (Export backup / Import backup) |

## Recommended — docs & future landing sections

| File | Route | What to show |
|------|--------|--------------|
| `settings-backup.png` | `/settings` → Backup & recovery expanded | Platform-aware export/import (ZIP + folder on desktop) |
| `settings-recovery.png` | `/settings` → Recovery codes | Active status or “Generate codes” form |
| `analytics.png` | `/analytics` | Overview charts |
| `profile.png` | `/profile` | Avatar + profile fields |
| `recover.png` | `/recover` | Recovery codes + new password form (no real codes in frame) |

## Added with the AI release (used on the landing page)

| File | What it shows |
|------|----------------|
| `analytics.png` | Overview charts (window, 1440×1100) |
| `ai-classify.png` | *Classify with AI* dialog on Planning (cropped to the dialog) |
| `ai-ask.png` | *Ask your workspace* answer with its numbered, clickable sources (cropped) |
| `sketch-ai.png` | A board made by *Draw from a description* (cropped to the canvas) |

These were captured from the web build in a headless browser with the demo workspace; the AI replies were canned, so the pictures show the real interface, not live model output.

## Refreshed 2026-12-06 from the 2026.12.93 desktop build

`home`, `notes`, `todos`, `agenda`, `planning`, `settings` and `analytics` were retaken, and these were added:

| File | What it shows | On the landing page |
|------|----------------|---------------------|
| `team.png` | A team overview (`/teams/<id>`) | Teams |
| `games-sudoku.png` | Sudoku, Mini grid | Games |
| `games.png` | Games hub with the break reminder | not yet |
| `games-2048.png` | 2048 after a few moves | not yet |
| `archive.png` | The Archive page | not yet |

How: the released macOS build was started with Playwright (`_electron`) in a throwaway data folder
(`CADENCE_USER_DATA_DIR`), a new account imported the demo workspace with **Replace what's here**, window 1360×1040
(pictures are 2720×2080), dark theme. They show the page content only: the macOS window buttons are not in the
picture, so the top-left corner has an empty gap where they sit. The three AI pictures were not retaken.

## After adding files

```bash
npm run preview:landing   # optional local check at http://localhost:3000
```

When files are in place, tell the agent to refresh `landing/index.html` alt text and README screenshot captions if needed.
