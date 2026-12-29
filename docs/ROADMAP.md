# Roadmap

The feature list and ideas that used to be in the README, kept as they were written. It is a history, not a promise: LAN
sync (1.15, 1.31 to 1.33) and Google Drive sync (1.34, 1.35) have been removed since. Current plans are in the issues and the
[changelog](../CHANGELOG.md).

### ✅ Tier 1 — shipped

| # | Feature |
|---|---|
| 1.1 | Markdown editor for notes, scratchpads, item bodies and 1:1 agendas |
| 1.2 | Feedback log (praise / coaching / concern item kind) |
| 1.3 | Recurring reminders (daily / weekly / monthly cadence) |
| 1.4 | Person Timeline — chronological feed per person, filterable by kind |
| 1.5 | Today / This-week unified Agenda page |
| 1.6 | 1:1 Mode — persistent agenda + archive + carry-over |
| 1.7 | ⌘K command palette + global search |
| 1.8 | Smart to-do list management (pin, archive, move, bulk ops, search) |
| 1.9 | Mobile PWA build + GitHub Pages deploy |
| 1.10 | **AES-256-GCM encryption of the data file** with key derived from password |
| 1.11 | **Profile redesign** — avatar upload, view/edit toggle, change-password with old-password verification |
| 1.12 | **Drag-and-drop reordering** for to-do lists (handle + drop targets) |
| 1.13 | **Quick-schedule presets** for tasks (Today / Tomorrow / +3h / Next Mon) |
| 1.14 | **Analytics dashboard** with SVG bar chart, per-team and per-person stats |
| 1.15 | **LAN sync** — Electron HTTP server with token auth + pair UI in Settings |
| 1.16 | **Mobile drawer sidebar** + iOS-safe input sizing |
| 1.17 | **AI Assistant** with BYO API key for Claude / ChatGPT / Gemini, per-task button, Markdown chat dialog, append-to-task |
| 1.18 | **Backups & recovery** — rolling 50-snapshot backups, refuse-to-overwrite guard, in-app recovery UI with one-click restore |
| 1.19 | **Universal macOS DMG** — single Apple-Silicon + Intel build, simpler distribution |
| 1.20 | **Task priorities** on lists and items + sort-by-priority / sort-by-due-date toggle |
| 1.21 | **Item drag-reorder**, **hide / show completed**, **delete confirmation**, multi-line task textarea |
| 1.22 | **Manual CI/CD** — Release & Pages workflows manual-only and CI-gated; automatic version bumps via `run_number` |
| 1.23 | **Polished light & dark themes** — proper input contrast, focus rings, accent-aware hovers everywhere |
| 1.24 | **PIN reset with account password** — in-app, rate-limited recovery so you can never lock yourself out |
| 1.25 | **Notes — resizable sidebar** — drag the divider between list and editor (Pointer Events, 220–560 px, works with mouse / touch / pen) |
| 1.26 | **Markdown formatting toolbar** — Bold / Italic / Strike / H1–H3 dropdown / Bullet / Numbered / Task / Link / Inline code / Code block / Divider, with selection-aware insertions and ⌘B/⌘I/⌘K shortcuts |
| 1.27 | **Notes sort modes + manual drag-reorder** — Last updated / Last opened / Created / Title / Manual; per-row drag handle in Manual mode that respects the pinned/unpinned tier boundary |
| 1.28 | **Notes — preview-by-default reading mode** — each note opens in rendered preview; one click on *Write* flips into the editor and the new toolbar |
| 1.29 | **Notes — strict per-view unlocking** — viewing a locked note always re-prompts for the passphrase; the *Remove notes passphrase* action requires re-auth even with a warm session key (and uses a clearer padlock-with-slash icon) |
| 1.30 | **Top-bar global search pill** — Bootstrap-style search button in the header (with auto-platform `⌘ K` / `Ctrl K` badge) that opens the existing command palette; the palette now indexes **standalone notes** too and deep-links to `/notes?id=<id>` on click |
| 1.31 | **LAN sync — HTTPS by default** — Electron server now runs TLS 1.2+ over a self-signed cert (RSA 2048 / SHA-256) persisted in `cadence-sync-tls.json`; auto-regenerated when the LAN IP list changes or expiry nears, 800-day validity to stay within Apple's hard cap. Fixes mixed-content / HTTPS-Only blockers between the GitHub Pages PWA and the desktop host. |
| 1.32 | **LAN sync — QR-code pairing** — host card renders a scannable QR encoding `https://<lan-ip>:9787/?pair=<token>`; on the phone the camera URL opens the bundled PWA from the host, the `?pair=` handler stores the URL + token in `localStorage` and the device is paired with zero typing |
| 1.33 | **LAN sync — bidirectional auto-sync + ETag conflicts** — paired devices keep both sides in step in the background (push first, pull after) on launch / focus / online / visibilitychange; `If-None-Match` gives a free 304 when nothing changed, `If-Match` triggers a 412 when the host moved on, and a "Connected · synced X ago" badge with a Disconnect button shows live state in Settings |
| 1.34 | **Cloud sync — Google Drive (end-to-end encrypted)** — OAuth 2.0 PKCE sign-in with the `drive.appdata` scope, working on both **PWA (popup flow)** and **Electron (loopback HTTP server flow)**; snapshots wrapped with AES-256-GCM (PBKDF2-SHA-256 KDF, fresh salt + IV per upload) before they ever leave the device; Drive sees opaque ciphertext only; provider-agnostic `SyncBackend` interface lets LAN and Drive coexist with a per-user "Auto-sync provider" toggle; sync passphrase lives in sessionStorage (cleared on tab close); Drive `version` field used as the etag for optimistic concurrency (`If-None-Match`-style short-circuit on pull, conflict detection on push) |
| 1.35 | **Cloud sync — production-ready hardening** — runtime OAuth client ID config (paste your own client ID into Settings, no `.env` or rebuild needed); first-time pull always pulls a baseline (never silently overwrites remote with an empty workspace); `parseRemoteSnapshot` shape guard refuses to apply malformed / empty payloads; `localFingerprint` decouples local dirty-tracking from remote ETag scheme (fixes Drive auto-push loop); retry + full-jitter exponential backoff on 5xx / 429 / network errors; inline conflict resolver with "Pull first / Override remote"; auto-clear passphrase on wrong-password; Settings surfaces the last background sync error so silent failures can't pretend to be "synced N ago" |
| 1.36 | **First-run welcome tour** — three-card onboarding modal explains the workspace, the two sync paths and the optional setup steps; appears only on first authenticated launch per account; suppressed automatically on returning devices (any device with an existing LAN pair or Drive tokens skips it); dismiss persisted to `localStorage["cadence.tour.completed.v1"]` per account |
| 1.37 | **Test suite + CI gating** — Vitest suite under `jsdom` covering snapshot crypto, sync algorithm, Drive backend (fetch-mocked, every path), OAuth token lifecycle, LAN client primitives and the remote-snapshot shape guard; CI workflow runs `npx tsc --noEmit` + `npm test` + `npm run build:web` + `npm run build:pwa` on every push and PR with concurrency cancellation; `npm run check:env` validates the build environment (Node version, required files, `.gitignore` safety, OAuth client-ID shape) as a release gate |
| 1.38 | **To-do Markdown details** — optional `body` per task with the same editor + toolbar as Notes; **Add details** on create, 📝 toggle per row, search matches title + body, AI assistant reads/writes details |
| 1.39 | **Data-loss prevention UX** — boot-time integrity banner (fingerprint vs loaded shape), enriched backup viewer (per-snapshot counts, archived-list / orphan-lock warnings, Reveal in Finder, restore confirmation), sidebar badges when tasks are hidden by archive, explicit "all lists archived" alarm on the To-dos page, orphan `notesLock` auto-cleanup on load |
| 1.40 | **Note ↔ Todo cross-linking** — tasks created by the AI extractor from a specific note keep a `sourceNoteId` back-reference; ✨ *Extract tasks* on a note pre-fills the dialog with that note's body; each linked task shows a tap-able 📝 chip that deep-links to `/notes?focus=<id>`; the note surfaces a *"Tasks from this note"* backlinks panel that deep-links the other way to `/todos?focus=<id>`, with smooth-scroll + 1.6s focus flash (reduced-motion safe); orphaned references (note deleted) render as a muted non-interactive chip so backup-restore can re-attach them |
| 1.41 | **Account recovery codes** — optional MetaMask-style 8 codes for local password reset; `/recover` flow; welcome tour + Settings; envelope only persisted after user confirms they saved codes; changing password clears old codes |
| 1.42 | **Portable ZIP backup** — cross-platform export/import (`data.json` + plaintext attachment sidecars); platform-aware backup UI (desktop: folder + ZIP; web/mobile: ZIP primary); legacy JSON and folder backups unchanged |
| 1.43 | **Note version history** (desktop) — automatic revision capture; browse/restore panel; included in full backup folder |
| 1.44 | **Notes sidebar collapse** — hide list panel on desktop for full-width editing; preference persisted per account |
| 1.45 | **In-app user guide** — `/guide` route; Settings, ⌘K, Welcome tour, and Electron Help menu links |
| 1.46 | **Cross-account attachment import** — portable `.bin` sidecars in ZIP/folder backups; salvage path for same-machine JSON import |

### Tier 2 — next

| # | Feature | Why it matters |
|---|---|---|
| 2.1 | Cycle / Quarter scope for goals + progress % | OKR support: parent/child (Objective → Key Result), quarter tagging, progress with history. |
| 2.2 | Templates (1:1, skip-level, perf review, onboarding) | Apply a template to a new note/meeting and get a structured outline instantly. |
| 2.3 | Person attributes | Start date, timezone, location, level, manager (dotted-line), pronouns, skills. Auto-computed tenure. |
| 2.4 | iCal (`.ics`) export | Read-only feed so macOS Calendar / Google Calendar can subscribe. |
| 2.5 | Field-level merge in sync (last-write-wins per item) | Today's `Pull` / `Push` replace the whole snapshot; per-item merge would let two devices edit in parallel — the ETag conflict guard already prevents data loss, this would prevent the conflict in the first place. |

### Tier 3 — nice to have

| # | Feature |
|---|---|
| 3.1 | Cadence heatmap (1:1 / feedback frequency per person, 12-week strip) |
| 3.2 | Tags + saved filter views (`#growth`, `#blocker`, "All overdue tasks") |
| 3.3 | Decisions log (team-level ADRs) |
| 3.4 | Kanban view for tasks (Today / This week / Later / Done) |
| 3.5 | Watch-folder mode — write notes as real `.md` files for Obsidian compatibility |
| 3.6 | Bulk operations on items (multi-select → mass reschedule / move / delete) |
| 3.7 | Per-team / per-person filter on the Analytics page |

### Tier 4 — engineering polish (post-v1)

Small, well-scoped follow-ups surfaced by the v1 production-readiness
review. None block the MVP — they're listed here so the audit trail
doesn't get lost between releases.

| # | Item | Why it matters |
|---|---|---|
| 4.1 | **Toast action button support** (e.g. "Undo" after a destructive action) | The `Toast` provider in `src/components/ui/Toast.tsx` already owns the lifecycle, an `action?: { label, onClick }` slot would let destructive flows replace `window.confirm` while still being safely reversible. |
| 4.2 | **Settings bundle split** | `dist/assets/Settings-*.js` is ~68 kB / 20 kB gzip — Sync, Cloud Sync and AI sub-sections could be lazy-loaded as siblings of the main page, dropping the initial Settings chunk by roughly half. |
| 4.3 | **Cloud sync "remember passphrase on this device" toggle** | Cleans up the `TODO` in `src/lib/syncSession.ts` (line 45). The passphrase already lives in `sessionStorage` — exposing the policy as a Settings toggle just makes it discoverable. |
| 4.4 | **Auto-updater TLS pinning (defence-in-depth)** | `electron-updater` already verifies the Apple-signed binary; pinning a GitHub Releases certificate fingerprint at the IPC boundary would catch a hypothetical MITM at the download step even if the signature check were ever bypassed. |
| 4.5 | **Toast queue position preference** | Bottom-right is sensible default, but power users might want top-right (closer to where they typically focus). One-line addition to the toast container. |
| 4.6 | **`window.alert` → toast migration sweep** | Done for v1 in Settings + RegisterPage; spot-check other route surfaces (TodosPage, NotesPage, dialogs) for any remaining native dialogs that should be toasts. |
| 4.7 | **Manual note ↔ task linking (picker)** | v1.40 auto-links via AI extraction; a *"🔗 Link to a note"* button in todo edit mode (with a small note picker, fuzzy by title) would let users connect tasks they typed by hand to a relevant note. The data model already supports it — only the UI is missing. |
| 4.8 | **Note checklist → inline task conversion** | When a Markdown checklist line (`- [ ] …`) is detected in a note, surface a hover-only "Convert to task" affordance on that line. Creates a single todo (in the user's default or last-used list) with `sourceNoteId` set and replaces the checklist line with a `[task ↗](…)` reference. Faster than running the full extractor for one-off items. |
| 4.9 | **Cross-link integrity audit + duplicate-extraction guard** | (a) On startup, re-validate every `sourceNoteId` against the notes list and flag (not delete) orphans in a Settings → Diagnostics panel — useful when a sync conflict drops a note. (b) When re-running the extractor on a note that already produced tasks, surface them as "Already extracted" rows instead of re-suggesting near-duplicates. Both are quality-of-life polish; current behaviour is safe (orphans render muted; duplicates are user-rejectable). |

### Long-term

- Per-person reminders with timezone-aware scheduling
- i18n framework (English is the primary language; community translations welcome)
- Per-field merge in sync (overlaps with Tier 2.5; full CRDT or operational-transform layer would let two phones edit the same note offline and reconcile cleanly)
