# Cadence — User Guide

A practical guide to daily use, backups, recovery, and storage. For install and developer docs, see the [README](../README.md).

**In the app:** open **Settings → About → User guide**, press **⌘K** and choose *Open user guide*, or visit `/guide`.

---

## Quick start

1. **Create an account** on first launch (desktop) or sign in on the web app. Your password encrypts the workspace file on disk.
2. **Use the sidebar** for the places you use every day: Home, Agenda, Planning, To-dos, Notes, Labels, Sketch, Document, JSON / YAML and Teams. The page you are on is the filled row. The buttons at the right of the top bar open the rest: **Utilities** (time, ER diagram, encode, hash, text and code generation), **Analytics**, **Games** (when it is switched on) and the **AI** menu (when AI is switched on). Account, theme, Archive and Settings are in the sidebar footer. On a narrower window the sidebar shrinks to icons; hover an icon for its name. You choose which places the sidebar lists in **Settings → Sidebar** (see [Customizing the sidebar](#customizing-the-sidebar)).
3. Press **⌘K** (Mac) or **Ctrl+K** (Windows/Linux) anywhere to open the command palette — search titles and bodies across notes, tasks, and team items.
4. **Settings → Data & backup → Backup & recovery** is your safety net: export, import, and (on desktop) restore automatic snapshots.
5. **Recovery codes** (optional but recommended on desktop): generate them in **Settings → Account & security → Recovery codes** so you can reset your account password on this device without losing data.

---

## Daily workflow

### To-dos

- Tasks live in **lists** (groups). Each list has its own priority and can be pinned.
- Each task has a **status**: To do, In progress, Done, or Cancelled.
- **Add** with **+** in the list: Enter adds a task and the field stays open for the next one, ⇧ Enter adds it and opens its description, Esc closes the field.
- **Edit** a task in its row: the pencil, a double-click, or **E**. The description is the same editor as in Notes. Enter in the title or ⌘/Ctrl+Enter saves, Esc cancels and offers **Undo**. Leaving the page or quitting saves what you typed.
- **The actions of a task** show next to its date when you point at it. On a narrow window or a touch screen they are in the ⋯ menu.
- **Keys on a selected task:** ↑ ↓ go from task to task, → to its actions. **E** edits, **P** sets the priority, **S** the status, **D** the date, **A** adds a sub-task, **L** links a note, **T** opens its labels, **Delete** deletes (press twice).
- **Sub-tasks:** use **Add sub-task** on a task, or drag a task onto the middle of another. The arrow before the task opens and closes them. Each sub-task has its own status, date and description. Moving or archiving the parent takes them along; deleting it asks first, and **Undo** brings everything back.
- **Quick add** (floating + button) creates a task or note from any page.
- **Recurring reminders** (daily / weekly / monthly) fire as desktop notifications when the app is in the background.

### Notes

- Two-pane layout: sidebar list + editor. Drag the divider to resize (220–560 px).
- On desktop, use **←** in the list header to hide the sidebar for a full-width editor; **☰** in the note header brings it back.
- **Preview** is default; switch to **Write** for the formatting toolbar.
- **Pin** important notes; use **Manual** sort mode to drag-reorder within the pinned tier.
- **In a note**: type `/` for blocks, select text for the format bubble, double-click an image to enlarge it, **⌘-click** (**Ctrl+click** on Windows) a link to open it.
- **Drag a note** to reorder it in its list (this switches the sort to **Manual**), or onto another list to move it there.
- **Order your lists**: drag a list, right-click it and choose **Move up** / **Move down**, or focus it and press **⌥↑** / **⌥↓** (**Alt+↑** / **Alt+↓** on Windows). A list moves among the lists next to it, with its sub-lists and notes; to put it inside another list use **Move to**. New lists still start at the top.
- **Title**: a note's first line is its title. A note that came with a title of its own (an imported file, a tab moved from Tools, a text an AI feature saved) shows that one above the text, and keeps it while you edit. Change it there; empty it, and the first line is the title again.
- **Lock** sensitive notes with a workspace passphrase (PBKDF2 → AES-256-GCM). It covers the text, not the title, labels or attached files. If you leave **Enable recovery using my account password** on, your account password opens locked notes too: use **Forgot passphrase?** when Cadence asks for the passphrase. With it off, notes under a forgotten passphrase cannot be opened again.
- **Version history** (desktop): open the clock icon on a note to browse and restore earlier revisions.
- **Sticky notes** (macOS desktop app): **Pin to desktop** (the sticky-note icon in the note header, or right-click a note in the list) shows the note as a small window on your desktop, on every Space. A sticky shows the note read-only; you can tick its task boxes, and double-click or **Open in Cadence** opens the note here. Up to 8 notes can be pinned; locked notes can't be. Where a sticky sits, its size and color are remembered on this Mac only and are not part of your workspace. While Cadence is locked, every sticky is hidden and emptied. A note that was last saved in the older markdown format shows its task boxes read-only until you edit it once in Cadence. **⌘H** (Hide Cadence) and **Hide Others** also hide the sticky notes.

### Labels

Labels group notes and tasks across lists. One set of colored labels serves both, and a note or task can have several.

- **Add or remove:** on an open note with **Add label** above the text, on one or more selected notes with a right-click and **Labels…**, on a task with **T** or ⋯ → **Labels…**. Type to find a label; a name that is not there yet becomes a new one.
- **See everything with a label:** choose it on the **Labels** page (sidebar), on a task, on an open note or with ⌘K. Its notes and tasks stand together there; **Show archived** adds those in the archive.
- **Filter a list:** the label button above the notes, or **Labels** next to the search in To-dos. With several labels, only what has all of them is shown; choose **Any of them** in the picker to show what has at least one. The eye on a label (or ⇧ Enter) hides what has it. The line under the search reads what is shown, for example *Only: Website or Print · Without: Idea*; × takes a label out. What you add meanwhile gets the labels when the filter asks for exactly those; with *any of* several it gets none and stays in sight until you change the filter. An excluded label is never added. *Mark all complete* and *Clear closed* wait while a search or a filter hides a task they would change, because they act on the whole list. The filter is not remembered, and making a new list clears it. Search in To-dos and ⌘K also find label names.
- **Filter by priority (To-dos):** **Filters** → *Priority*: pick one or more of Urgent, High, Normal, Low. A task without a priority counts as Normal. The chosen ones stay in sight under the search, each with its ×. A task added while one priority is picked gets it; with several, it gets none and stays in sight until you change the filter. Like the label filter it is not remembered.
- **Rename, recolor, delete:** on the Labels page. Deleting a label takes it off its notes and tasks and deletes none of them; **Undo** puts it back.
- A locked note's labels can be read without unlocking it, like its title. Quick note and quick add have no label field; add labels afterwards.

### Files in notes

- **Add a file** with the **paperclip button** in the note's toolbar, paste it, or drop it on the note. A file can be up to 25 MB, all attached files together 500 MB. Dropping a `.md`, `.txt` or `.html` file opens it as a new note instead; use the button to attach one.
- **Open** (desktop) shows documents, pictures, audio and video in the program your computer uses for them. It is a **read-only copy**: changes made there are not saved in the note. The copy is not encrypted; Cadence removes it when it locks, when you sign out and when you quit.
- **Save a copy** puts the file where you choose. Programs, scripts, web pages, archives and Office files that can hold macros can only be saved, not opened from the note: be sure where such a file came from.
- **Delete** the file from the note like any other text. Undo brings it back; the file itself (an image too) is deleted once no note or saved version has used it for at least 7 days.
- Files are included in snapshots, daily backups and **Export backup**, so large files make each of those backups larger (snapshots share them). A browser cannot import a backup over 250 MB; the desktop app can. Google Drive sync does not upload images or files.
- An older Cadence shows only the file's name. The file is kept.

### Open files from Finder (File mode, desktop app)

Double-click a `.md`, `.markdown` or `.txt` file and choose Cadence (**Open With → Cadence**), drag it onto the Cadence icon, or use **File → Open File…** (**⌘O**). The file opens in **File mode**: you edit the file itself, as plain text, next to a live preview for Markdown (**Preview** turns it off). Nothing goes into your workspace.

- **Save with ⌘S** (or **Save**). Cadence never saves the file on its own. The dot next to the name means unsaved changes. Line endings, byte order mark and encoding stay as they were.
- Before it writes, Cadence keeps a copy of the file's previous version in its own data folder (the last 5 per file, and always the first one: the file as it was before Cadence first changed it). If that copy can't be made, the file is not saved.
- These copies exist only while the file is open. They are deleted when you close the file, close the Cadence window, sign out, another account signs in, or you quit Cadence; anything left by a crash is deleted the next time Cadence starts. If the window reloads or its page crashes, the copies stay until you close that file again, sign out or quit.
- One exception: if a save stopped part way (or Cadence quit in the middle of one) and the file may not be what you had, its copies are kept, even after later saves, until you discard them. Open the same file again with the same account: Cadence says a save was interrupted, and **Backups** has the version from before; **Discard recovery copy** lets them go.
- **Backups** (top bar) lists these copies with their time: *the file before a save*, and *your text* kept when you loaded the disk version (the file's versions: the last 5 and the first; your text: every copy, until you close the file). After **Save mine as a new file…** the copies from the original file stay listed. Pick one to read it; **Copy** puts its text on the clipboard and **Save as new file…** writes it to a new file. The open file is not changed.
- If the file **changed on disk** since you opened it (another app saved it), Cadence does not overwrite it. Choose **Save mine as a new file…**, **Show differences**, or **Load the disk version** (your text goes to **Backups** first, where it stays until you close this file, close the window, sign out or quit Cadence).
- Saving replaces the file with a new copy. The permission bits are kept, and on macOS also Finder tags, other extended attributes and access control lists (ACLs); if those can't be copied, the file is still saved, without them. The owner and the creation date may not be kept. When the folder doesn't allow a new file, Cadence writes into the file itself instead, and if that stops part way it puts the previous version back at once (and tells you if it couldn't: the previous version is then in **Backups**).
- Cadence checks the file right before it writes, but if another app saves the same file in that very instant, its change can be overwritten. The version Cadence replaced is in **Backups**.
- Some files open **read-only**, with the reason shown: a file you can't write, a file with more than one name on disk (hard link), a file that mixes line endings, or text Cadence can't write back exactly.
- **Import as note** makes a new note from what is on screen. The file is not changed.
- File mode is temporary: a file is open only while its page is showing. Leaving it in any way (**Close**, another page, **Back**, opening another file) closes it; when it has unsaved changes, Cadence first asks **Save / Don't save / Cancel**. **Cancel**, or a save that doesn't go through, takes you back to the file with your text (a file you had just opened instead waits under **Also opened**). Quitting Cadence, closing the window and **signing out** ask the same; if the sign-out then doesn't go through, nothing you let go is deleted and your files stay open as they were. While Cadence is locked you can't save: unlock first, or choose **Don't save** / **Cancel**.
- After **Load the disk version**, your earlier text is only in **Backups**, and it is deleted when the file closes. So leaving the file, quitting, closing the window or signing out asks about it first, even when nothing is unsaved: **Open Backups** (you stay on the file), **Delete it and close**, or **Cancel**. When there are unsaved changes too, **Save / Don't save / Cancel** comes first; **Don't save** does not delete the earlier text, its own question follows.
- If a save of a file with an interrupted save also does not finish, the notice on the file says so, and **Discard recovery copy** stays off until a save of that file goes through.
- When you open several files at once, the first one opens and the others wait under **Also opened** (bottom right); click one to open it.
- **Back**, or a link, to a file you already closed takes you to the page you were on before, with a short notice: open the file again from Finder.
- Files you open belong to the account that opened them; another account signed in on this Mac never sees them.
- While Cadence is locked, a file you open waits until you unlock; it is not read before.
- The Markdown preview loads nothing from the internet or your disk: pictures show only when they are embedded in the file (`data:` images); otherwise their description is shown.

### Tools: Document and JSON / YAML

Scratch pads under **Tools**. They are not notes or to-dos, but they are saved with your workspace like everything else.

- **Document** and **JSON / YAML** both work in tabs: **＋** adds one, double-click (or **F2**) renames it, **←/→** moves between tabs. Closing a tab that has content asks first.
- **JSON / YAML** buttons show what the text is, and clicking the other one converts it. Cadence asks first when something cannot be carried over (YAML comments, for example); *Cancel* leaves the text and the language as they were, and **⌘Z** takes a conversion back. YAML pasted into a JSON tab only gets its label corrected, and text with a syntax error is not converted. **Diff** has its own language for both sides.
- **Move to Notes** turns the open tab into a note and removes it from Tools. Pick a list or no list. A JSON / YAML tab becomes a note with a code block.
- **⌘S** saves right now. **⇧⌘S** saves the open tab as a file: type the extension you want in the save window (Document: `.md`, `.txt` or `.html`; JSON / YAML: any).
- Notes lists are shown with a yellow folder.

### Agenda

- Read-only calendar of reminders, due dates, and recurring tasks for the next seven days, plus **Overdue**.
- Click a day or item to jump to the underlying note or task.

### Planning

- **Planning** (sidebar) is your personal Eisenhower matrix: drag tasks into **Do first**, **Schedule**, **Delegate**, or **Eliminate** based on urgency and importance.
- Tasks come from your personal to-do lists; the matrix is a view, not a separate copy.
- There is no limit on how many tasks you plan. **Today focus** holds up to 10. A sub-task is a card of its own and names its parent.

### People & teams

- Group colleagues into **teams**. Each team has a scratchpad and running agenda.
- **1:1 mode** keeps a shared meeting agenda on each person workspace (Me, leader, skip-level, and roster). **Apply template** inserts a bilingual (EN/TR) outline; **Guide** opens a peer-neutral way-of-working note (balance airtime, keep status elsewhere, prepare ahead, speak candidly, leave with owners). Unchecked `- [ ]` items carry over when you archive.
- **Person Timeline** helps you prep for reviews.

### Analytics

- **Analytics → Overview**: completion rate, created-vs-completed chart, per-team performance.
- **Analytics → Activity**: a chronological activity report — what changed and when, fully local. Finished and cancelled tasks stay in it after you archive them, at the date you finished them, marked *Archived*.

---

## Active vs archived

Notes and to-dos support **Active | Archived** in the sidebar:

| Action | What happens |
|--------|----------------|
| **Archive** | Hides the item from Active views and from ⌘K search (notes). Data stays in your workspace file. |
| **Show archived** | Switch the segment to Archived to browse or restore. |
| **Delete** | Permanent removal (with confirmation). |

Archived items still count toward **Settings → Storage & cache → Workspace content** until you delete them. Use archive to declutter without losing history.

---

## Account recovery codes

Recovery codes are **optional** and **local to this device** — like a crypto wallet seed phrase.

| Topic | Detail |
|-------|--------|
| **When to set up** | At first sign-up (welcome tour) or anytime in **Settings → Recovery codes**. |
| **What they do** | Let you reset your **account password** on this machine if you forget it, without wiping encrypted data. |
| **What they don't do** | They do not sync to other devices or to Cadence servers. |
| **After password change** | Old codes are cleared — generate a new set in Settings. |
| **Forgot password** | Sign-in screen → **Recover account** → enter email, all 8 codes, and a new password. |

**Keep on this Mac (optional, macOS app):** when codes are shown, *Keep on this Mac* also stores them here, locked by the Mac's Secure Enclave. If you lose both the password and the codes, the recovery page can use them after Touch ID or your Mac password. Already have an account? Make a new set in **Settings → Recovery codes** and choose it there; the old codes stop working once you confirm the new ones. Anyone who can confirm with Touch ID or the Mac password can use this copy, even with a PIN set, and it is lost with the Mac, so save the codes elsewhere too. It needs a Mac with Apple silicon or a T2 chip.

**The reminder:** if you have anything in Cadence but no saved codes and no backup outside Cadence from the last 30 days, a banner says so. *Later* hides it for two weeks. Signing out asks first, because after that only the password opens your notes.

**Cadence asks for your earlier password?** You changed or reset it while you were back in version 2026.10.82, 2026.10.83 or 2026.10.84, which left images, attached files and note versions closed under the one before. Press **Open them** and enter the password (or the recovery codes) you had before that change. If you know neither, choose **Later**: nothing is deleted.

**Lost the password and the codes?** See *I forgot my account password* in the README. If Cadence is still signed in, export a backup before you sign out.

**Important:** Save codes somewhere safe (password manager or printout). Cadence never stores the plain codes — only an encrypted envelope. When you regenerate codes, the previous set stays active until you confirm you saved the new set.

---

## Backups & recovery

Everything lives under **Settings → Data & backup → Backup & recovery**. The buttons you see depend on your platform (desktop vs browser vs phone).

### Automatic snapshots (desktop only)

Cadence keeps up to **50 rolling snapshots** (default) at launch, sign-in and before saves. Safety copies taken before an import, restore, password change or account recovery are kept **separately** (the newest 50), so routine snapshots never push them out. Each snapshot shows team / task / note counts so you can pick the right one.

- **How many to keep:** under **How many backups to keep** you can choose 10 / 20 / 30 / 50 routine snapshots and 3 / 7 / 14 / 30 daily backup folders. Images and files are shared between snapshots and cost little disk space; each daily folder holds a full copy of them, so that is the setting that decides disk use.
- **Lowering a value deletes older backups.** Cadence tells you how many will go and waits for your confirmation; Cancel changes nothing. The newest backup is always kept, and raising a value deletes nothing.

- **Restore** always snapshots your *current* state first — you can undo a bad restore.
- **Open data folder** opens the Cadence data directory in Finder / Explorer.
- **Reveal** on a snapshot row shows that file in the OS file manager.

### Manual export & import

**Settings → Data & backup → Backup & recovery** has one **Export backup** and one **Import backup**.

- **Export backup** saves a single `.zip` file. On the desktop app it holds everything: notes, tasks, teams, settings, **all images and attached files** and **note version history**. In a browser it holds notes, tasks, settings, images and files (version history only exists in the desktop app). AI keys are never included, and the file is **not encrypted**, so keep it private.
- **Import backup** opens the file and **shows what is inside first** (how many notes, tasks, images, versions of history, and when it was made). Then you choose:
  - **Add to what's here** (the default): keeps everything you have now and adds what is missing. Nothing is overwritten or deleted. Importing the same file twice changes nothing.
  - **Replace what's here**: your notes, tasks and settings become exactly this backup. A safety copy of your current data is saved first and can be restored from *Automatic snapshots*.
- If Cadence is closed or the computer stops during an import, the next start says so and offers **Finish the import** (desktop). What you wrote since stays as it is.
- After an import Cadence says what came back. If some images or history could not be brought back, it says so and tells you that your notes and tasks were restored.

Under **Advanced** (desktop): *Export as a folder* and *Import a backup folder* for very large libraries or for folders made by older versions, and *Export JSON* (text only: no images, no history).

Backups made by older versions (portable ZIP, full backup folder, JSON) import exactly as before. You can also zip a backup folder with your computer's own "Compress" command and import that.

**Cross-account tip:** to move your data to a second account, export a backup from the first account and import it on the second.

### Browser (PWA)

- Backup export and import (a `.zip`, or text-only JSON) work in the browser.
- No automatic on-disk snapshots — export regularly. Clearing site data erases your workspace.
- Note version history is only kept (and backed up) in the desktop app.

### If data looks wrong after an update

1. Check the amber **integrity banner** on boot (if shown) — it links to recovery.
2. Open **Backup & recovery** and compare snapshot counts (desktop).
3. Restore the newest snapshot that shows the counts you expect.
4. For to-dos that look empty: toggle **Show archived** — all lists may have been archived in that snapshot.

---

## Upgrading safely (no data loss)

Cadence is designed so **existing users are never forced to migrate**:

- New fields (`recoveryEnvelope`, attachments, note revisions) are **optional** — older workspace files load unchanged.
- **No schema version bump** is required for recovery codes or portable backups.
- **Tools → Document** tabs are new optional fields; your existing single document becomes the first tab and the old field is kept untouched, so going back to an older version still finds it.
- Import always runs through `normalizeData()` and snapshots your current state before replacing (desktop).
- If something looks wrong after an update, use **Backup & recovery** — do not delete files manually.

### Betas (desktop)

**Settings → About → Auto updates** offers two choices: **Stable versions only** (the default) and **Stable and beta
versions**. A beta comes before a stable release and can have faults, so export a backup before you install one.

- A beta install starts with betas ticked. Once it updates to a stable version it gets stable versions only, unless you
  ticked betas yourself.
- With betas ticked you may also be offered a stable version before it is opened to everyone.
- Going back to **Stable versions only** never installs an older version: you stay on your version until a newer stable
  one comes out. To return to an older stable version, install its `.dmg` by hand after exporting a backup.
- A beta that is already downloaded is still installed when Cadence quits; the screen says so. One that is still
  downloading is stopped.

### What's new

After an update, the desktop app shows once what changed since the version you had, newest first, when you are signed in
and not busy. It does not come back for that version. Open it again any time under **Settings → About → Application
version → What's new** (in the web app: **Web app version**). The notes are in English and work offline; the full list is
on the website's What's new page. A stable install shows stable versions; a beta install shows betas too.

---

## Storage (desktop)

**Settings → Storage & cache** shows:

- **Workspace content** — estimated JSON size by area (notes, tasks, teams, settings).
- **Encrypted workspace files** — total on-disk size (managed automatically).
- **Backups** — rolling snapshot folder size.
- **Clear browser caches** — reclaims Chromium cache only; never touches tasks, notes, keys, or backups.

---

## Moving data between devices

Cadence has no sync service. Live LAN pairing and Google Drive sync were retired.

- **Offline device transfer** — export a portable backup file (a plain ZIP, **not encrypted**, so keep it private), carry it across (AirDrop / Files / USB), and import it on the other device (*Settings → Data & backup → Import backup → Add to what's here*). Additive and lossless; no cloud, no network link between devices.
- Merge keeps what is on the target device. If the same item was edited on both devices, the copy already on the target stays. Deletions do not travel.

---

## AI (optional)

**Settings → Integrations → AI assistant**

- **Connect your own AI gateway** (a router, a proxy or a model server, including one your company runs). Enter three things from whoever runs it: the **gateway address** (it usually ends in `/v1`, for example `https://gateway.example.com/v1`), an **API key** if it needs one, and the **model** name exactly as the gateway lists it. Press *Save*, then *Test connection*.
- **If you used Anthropic, OpenAI or Gemini directly before:** those choices are turned off. The screen says so, your key stays on this device unused, and Cadence sends nothing to another connection in its place. Set up a gateway to use AI again, or press *Remove saved key*.
- **1:1 notes and feedback stay out unless you allow them.** The switch *AI may read 1:1 notes and feedback* covers them, Ask AI on a person's own tasks and goals, and the feedback rewrite. A model running on this computer is allowed by default (if that address is a router that forwards to a cloud provider, switch it off).
- **If the test says structured answers will not work well**, tools that need them (Extract tasks, Challenge, Break down, the feedback rewrite) are blocked on that connection. If you know the model handles it, switch on *Use it for tools such as Extract tasks although the test failed*.
- **More options** is for gateways that need more. Leave it closed unless whoever runs yours tells you otherwise.
  - **API format** — *OpenAI Chat Completions* (the default and most common), *OpenAI Responses*, *Anthropic Messages* or *Google Gemini*. Tools you already use against the gateway (Codex, OpenCode, …) usually tell you which provider type they use.
  - The header the key goes in (for example `api-key` or `x-api-key`), whether it is sent as `Bearer <key>`, on its own, or not as a header at all, extra headers such as a tenant id (one `Name: value` per line), and the request path if your gateway does not use the standard one. The path may end in a `?query` (for example `?api-version=2024-02-01`), and `{model}` and `{apiKey}` are replaced by the model name and your key. A line there shows the exact address requests go to.
  - Checks for reading images and for live replies, and the optional model for search by meaning.
- **Use more than one gateway** adds more connections (for example a company gateway and a local Ollama) and lets you choose which one serves *Notes and tasks* and which serves *1:1 notes, feedback and tasks of a person*.
- **When Test connection fails**, open **Diagnostic details**: it lists the address, header names (values hidden), the HTTP status and the start of the answer, with your key masked, so it is safe to paste into a bug report or send to your gateway's administrator.
- Plain `http://` is accepted only for localhost and private-network addresses; use `https://` for anything remote. On the desktop app the request is made by Cadence itself, so the gateway does not need to allow browser (CORS) requests; in the web app it does. See [AI integration](./AI-INTEGRATION.md) for the full list of formats and limits.
- **Where AI starts:** type `/extract`, `/visualize` or `/challenge` in a note, select text and use the ✨ menu, press ⌘K and choose *AI: Extract tasks from notes*, *AI: Weekly digest*, *AI: Ask your workspace* or *AI: Diagram from a screenshot*, or use *Ask AI* and *Break down* on a task. In Ask AI, *Focus* switches between a plan, a risk check and a first-15-minutes list. Every result shows what was read; click it to see exactly what was sent.
- **Task extractor** turns meeting notes into an ordered task list.
- **Coaching** gives next actions on a single stuck task.
- **Visualize** — select text in a note (or use `/visualize`) to turn it into a Mermaid flowchart, sequence or state diagram. You see the picture first; *Insert diagram* adds it as a new block after your selection.
- **Challenge my idea** — `/challenge` or the ✨ menu: assumptions, risks, alternatives and open questions about the text. *Add to note* puts them in a separate block at the end of the note.
- **Break down** — the list button on a task splits it into steps you can edit. Add them as a checklist in the task's details, or create them as separate tasks in the same list.
- **Rewrite as SBI** — select feedback text in a person's *Feedback log* item and use the ✨ menu: the text is restated as Situation, Behavior and Impact, using only what you wrote (an element you did not state is left out). The dialog also offers *Radical Candor* (care and challenge) and *Review draft* (summary, strengths and growth areas from rough notes). It is people data, so it only goes to a connection you allowed for it. You can untick an element you do not want, then *Replace selection* swaps in the rest; ⌘Z brings your text back. A text longer than 8,000 characters can be read and copied but not replaced, because only the first 8,000 characters are sent.
- **Classify with AI** — on the Planning matrix, while some tasks are unsorted: suggests whether each is important and urgent (up to 40 tasks at a time). For a task that lands in *Delegate* you can choose a team member and add it to them as a new task; your original task stays as it is. Only those two settings change, only for the rows you keep ticked, and an **Undo** button restores them.
- **Draw from a description** — ⌘K, the **AI** group in the left menu, *Draw with AI* on Tools → Sketch or the card on Tools: describe a system or a flow in words, pick Mermaid (flowchart, sequence or state) or Sketch (simple boxes and arrows), and preview the result. *Add as a new note* or *Add as a new board* keeps it; your open sketch and your notes are never changed. Use *Change it* to ask for follow-ups ("add a cache after the gateway"); the current diagram is sent with the request.
- **Structure this document** — *Structure with AI* on Tools → Document makes a copy as a new tab, in the format you choose: Outline (title, sections, lists), RFC, Meeting summary (with decisions and action items) or a Table. Your document is not changed. Afterwards *Draw as Mermaid* adds a diagram of the structured copy as a new note, and *Draw as Sketch* adds simple boxes and arrows as a new board in Tools → Sketch (nothing existing is replaced).
- **Mock data** — *Mock data with AI* on Tools → JSON / YAML (a JSON tab with content) invents up to 50 more records shaped like your sample, as a new JSON tab.
- **Design with AI** — on Tools → ER diagram: describe tables in words; you tick what to add. It only adds; existing tables, columns and relations are never changed or removed.
- **Convert to Mermaid** — on Tools → Sketch: the labels of your shapes and the arrows between them are read on your computer and turned into a Mermaid diagram, added as a new note. The sketch itself is not sent or changed.
- **Diagram from a screenshot** — ⌘K or Tools: pick or paste a picture (PNG, JPEG, WebP or GIF, up to 5 MB) and see it before sending. The result is Mermaid or an HTML mock-up (shown in a frame without scripts), added as a new note. Needs a connection confirmed with *Check images*.
- **Weekly digest** — ⌘K, the **AI** menu in the top bar, or the tile on Home (at the end of the week the tile suggests it). On a manager's or skip-level leader's page, *Prepare an update* opens it as a status update. When nothing changed in the period it says so instead of writing: a retrospective or a status update to send upward, written from the titles and counts of your tasks and notes over 7, 14 or 30 days. Note text is sent only for notes you tick. Locked notes and people records are never read. The text appears as it is written; *Save as a note* keeps it.
- **Prepare a 1:1** — *Prepare with AI* in a person's 1:1 area: follow-ups, open goals, feedback to give and questions, from that person's recorded items (their name is not sent). It is people data. *Add as a note* adds one note item to the person.
- **Ask your workspace** — ⌘K: ask a question and get an answer that cites your own notes and tasks as [1], [2], each a link. The best matches are found on your computer and only short excerpts are sent. Tick *Include people records* to search 1:1 items too (this sends them as people data). If you set an *Embedding model* on the connection, matches are also re-ordered by meaning.
- On a connection, **Check images** and **Check live replies** test those abilities; **Embedding model** (optional) is used only by Ask your workspace.
- Nothing from these features is written until you press the button. A change to a note or to feedback text is a single undo step (⌘Z), and for a note Cadence first saves a restore point named *Before AI change* in its version history. On the To-dos page, *Break down* (checklist) and *Save to task* show an **Undo** button (it waits while you hover or focus it) that only undoes while the task has not been edited since; on a person's page *Save to task* has no Undo button. Created tasks are ordinary tasks you can delete. Every result also has **Copy**.
- **Exports do not contain your AI keys.** Backup files (the `.zip`, JSON and folders) leave out API keys and extra connection headers; restoring on this device keeps the keys it already has (for the same address), and on a new device you enter them again.
- Leave the key blank — the rest of Cadence works identically.

---

## AI agents on your Mac (optional)

An AI assistant on your Mac, such as the ChatGPT app, Codex, Claude Code, Cursor or OpenCode, can read the notes and tasks you choose, see them in Planning, and add to the lists where you allow it. It can never delete anything. This is off until you turn it on, and it needs a PIN.

1. Open **Settings → Integrations → Agent access**, press **Connect an assistant** and pick yours.
2. Tick the note and task lists it may read, and next to a list whether it may also add or change things there, and enter your PIN. If you have no PIN yet, you set one here with your account password.
3. Cadence shows the one entry it adds to the agent's own settings. Press **Connect**. Cursor asks you once more in its own window. For OpenCode and other agents, or if you prefer, Cadence shows what to add yourself.
4. Quit the ChatGPT app and open it again, or start a new session of your agent. Then ask something, for example "make me a plan for today from my Cadence notes and tasks". Cadence does not ask again: your PIN was the permission, until you disconnect the assistant. One you connected with an earlier version is asked about once more.

| Choose | And use Cadence in |
|---|---|
| Claude Code | the terminal, and the Code tab of the Claude app (a new local session) |
| ChatGPT and Codex | the ChatGPT app on this Mac (Work with this computer selected, and Codex), the terminal and your editor. Ordinary Chat, work that runs in the cloud and ChatGPT on the web may not offer Cadence |
| Cursor | the Cursor app and its terminal agent |

**Start from the chat instead.** An assistant that can run commands on your Mac can open the same window for you. Paste this into ChatGPT (Work on this computer, or Codex): *Connect Cadence: run `open "cadence://connect?agent=chatgpt"`*. In Claude Code: *Connect Cadence: run `open "cadence://connect?agent=claude-code"`*. Cadence must be open and unlocked. The command only opens the window; you choose the lists and enter the PIN yourself.

Good to know:

- All connected agents share the same open lists. **Change**, under *What they can see*, opens them; **Preview** next to a list shows it exactly as an agent sees it, and lets you hide single notes and tasks.
- **What an assistant may change:** in a note list with *Can add and label notes*, add new notes, and put labels on the notes there or take them off. In a note list with *Can edit notes* (off at first, and separate from adding), change a note's title, add text at the end, or change one phrase; it can never replace a whole note, and tables, pictures and files stay as they are. In a task list with *Can add and change tasks*, add tasks, add sub-tasks, change a title, due date or priority, add to a description or change one phrase in it, mark tasks to do, in progress, done or cancelled, and move them between lists, under another task and between the boxes of Planning, and archive a finished task. It can also link a task there to a note it can read; the link shows on the note too, whose text does not change. It labels tasks there as well, also with new labels. Text next to a hidden password or key stays as it is. With *May create task lists* on (it is off at first), it can also make task lists, which it can then write to; they are marked *Assistant can write*. You open this per list, with your PIN; every connected assistant gets it.
- **Undo:** *Show what assistants did*, under *More*, lists every change for 30 days. Before an assistant changes a note, the old version goes into the note's version history; if that is not possible, the note is not changed. A note you have open, or pinned to the desktop, is not changed. **Undo** moves an added note or task to the archive, puts a text, date, status or place back as long as you have not changed it since, and takes away a link the assistant made. A finished task it archived comes back.
- **What did I finish?** An assistant can list the tasks you finished or cancelled between two dates, from the task lists you opened. Tasks you archived since are included, with their titles; **Preview** next to a list shows them and lets you hide single ones. Everything else in the archive stays closed.
- The assistant's own app may still ask you before it changes something; that question comes from the app, not from Cadence.
- **Disconnect**, in the ⋯ menu next to an assistant, deletes the agent's key and takes only Cadence's own entry out of its settings. Entries you or other programs made are never changed. Before it changes a settings file itself, Cadence keeps a copy of it in its own data folder.
- What an agent reads goes to the AI provider that agent uses. Open only the lists it needs.
- Values that look like passwords, keys, card numbers, IBANs or Turkish ID numbers are replaced with `⟦hidden:…⟧`. Cadence cannot recognize every secret, so look at the preview first.
- Locked notes, archived notes, archived tasks that are not finished, people, teams, images and version history are never given. Agents get nothing while Cadence is locked.
- A note or task you move into an open list becomes readable. A list you make inside an open one starts closed.
- **When Cadence is closed:** closing its window changes nothing, it goes on in the menu bar. After you quit it, a question from an assistant opens it again in the background, without a window. It is locked then: a notification says so, and once you enter your PIN the assistant goes on. In the first half minute after you quit it stays closed; for an hour if you quit the one that was opened for an assistant without looking at it. To keep it closed until you open it yourself, turn off *Open Cadence when an assistant asks* in **Settings → Background & menu bar**.
- **After an update or a restart** Cadence asks for your PIN first, and assistants get nothing until you enter it; a chat that asks meanwhile hears that Cadence is locked. If an assistant asked while Cadence was locked, the lock screen and the menu bar menu say so, in one line, without what it asked.
- **Refresh connection**, under *Assistants*, lets go of unused connections, checks the way to Cadence with the helper program, and says in one line whether assistants can reach Cadence or what to do. It changes no setting and stops no question at work. If a chat still cannot reach Cadence afterwards, start a new chat in that assistant.
- If you say no twice, that agent is paused until you resume it. After very many notes or changes in a short time, Cadence asks before it goes on.
- **Pause all** and **Turn off agent access**, under *More*, work at once, and **Pause** is in the menu bar menu too. What an agent already read stays with it.
- After restoring a backup, agents get nothing until you confirm the lists again.

**From a terminal:** *Install the cadence command*, under *More* on the same screen, adds `cadence`. `cadence today`, `cadence search kafka`, `cadence tasks --due 7` and `cadence read <id>` show the same open lists, masked the same way. Cadence asks before each command; `eval "$(cadence session)"` stops the questions in that terminal for 15 minutes, except for commands whose output goes into a pipe or a file.

On a company-managed install this appears only if your IT administrator has switched it on.

---

## Games

The **Games** button in the top bar opens a small break room with three games: 2048, Pathway and Sudoku. Games run offline on this device. Your best score, solved puzzles, best times and the game in progress are saved per account on this device only; they are not part of your workspace, backups or sync, and a backup does not carry them. Leave a game at any time and it is waiting where you left it. On a company-managed install the Games button appears only if your IT administrator has switched it on.

2048: use the arrow keys or W, A, S, D while the board is selected, or swipe on a touch screen. Equal tiles merge; reach 2048 and keep going. **New game** replaces the current board and keeps your best score.

Pathway: draw one path through every cell, starting at 1 and passing the numbers in order. Click or drag across neighbouring cells, or use the arrow keys while the board is selected; Backspace (or clicking an earlier cell) shortens the path. Choose 5×5, 6×6 or 7×7; each size keeps its own puzzle in progress. The timer starts with your first move and runs while the page is open and the puzzle is unsolved. The page opens on the first size that has a puzzle you have started.

Sudoku: fill the grid so every row, column and box holds each digit once. Choose Mini (6×6), Easy, Medium or Hard; each keeps its own puzzle in progress. Select a cell and type a digit (or use the digit keys under the grid); Backspace clears. **Notes** switches to small pencil marks. Digits that clash in a row, column or box are marked with a red wavy underline and an exclamation mark. The solution is never shown. The timer starts with your first digit or note, and the page opens on the first difficulty that has a puzzle you have started.

**New game** in Pathway and Sudoku replaces only the size or difficulty you are on. The **i** button next to each game's title explains how to play. **End game** abandons the game you are on and returns to Games: if you have already made moves it asks "End this game?" first (Escape or **Keep playing** cancels). In Pathway and Sudoku only the current size or difficulty is cleared, and your solved count and best time stay; in 2048 the game is cleared and your best score stays.

### Break reminder (optional)

Cadence can suggest a short break after a long stretch of work. It is **off** until you switch it on, in **Settings → Appearance** or on the Games page, where you also choose 45, 60 or 90 minutes. It counts only time you are actively typing or clicking in a visible window; a pause of five minutes or more starts the count again. A small card then appears in the bottom-right corner with **Play a game**, **Not now** and **Turn off reminders**. It waits until you have stopped typing for about ten seconds, never appears over a dialog or on the Games pages, never takes keyboard focus, shows at most three times a day and disappears by itself after 30 seconds (Escape closes it when focus is inside it). There is no sound and no system notification. The choice is saved per account on this device only, and it is not part of your workspace, backups or sync. Where Games is off, the reminder and its controls are not there.

## Customizing the sidebar

Open **Settings → Sidebar** to choose which places the left sidebar lists. **Home**, **Planning**, **To-dos** and **Notes** are always there and cannot be removed. **Agenda**, **Sketch**, **Document**, **JSON / YAML** and **Teams** are shown until you switch them off; **Time** and **ER diagram** are not shown until you switch them on. The sidebar changes as soon as you flip a switch, and **Reset to default** puts the original list back. The order stays fixed.

Hiding a place only removes its row: the page still opens everywhere else it did before (the command palette's *Go to* commands, its keyboard shortcut if it has one, the quick-access strip in the top bar, the Utilities page for the tools, and links), and the breadcrumb still names it. When Sketch's row is hidden, its page highlights the **Utilities** button instead; when you add Time or ER diagram, their own row is highlighted rather than Utilities. Hiding **Teams** also hides the team links under it; a team's own pages keep their links. The toolbar at the bottom of the sidebar (account, theme, Archive, Settings) and the top-bar buttons (Utilities, Analytics, Games, AI) are not part of this choice. In the web app on a phone, the menu always lists every place.

The choice is saved per account on this device only; it is not part of your workspace, backups or sync.

## Keyboard shortcuts

Press **⌘/** (Ctrl+/ on Windows and Linux), choose **Help → Keyboard Shortcuts**, or pick *Keyboard shortcuts* in the command palette (⌘K) to see every shortcut in one card. On Windows and Linux, read ⌘ as Ctrl.

**Anywhere (macOS desktop app, while Cadence runs in the background).** These work from any app, also with the Cadence window closed.

| Shortcut | Action |
|----------|--------|
| ⌃⌥⌘N | Quick note |
| ⌃⌥⌘T | New task |
| ⌃⌥⌘C | Show Cadence, or hide it when it is already in front |
| ⌃⌥⌘F | Open Today focus on the Planning page (off until you switch it on) |
| ⌃⌥⌘S | Show or hide sticky notes on the desktop |

While Cadence is locked with a PIN, Quick note, New task, Today focus and sticky notes bring up the Cadence window instead, so nothing is shown or created until you unlock.

**App (desktop app menus).**

| Shortcut | Action |
|----------|--------|
| ⌘N | New note |
| ⇧⌘N | New task |
| ⌘O | Open a file in File mode |
| ⌘1 / ⌘2 / ⌘3 / ⌘4 | Go to To-dos / Agenda / Planning / Notes |
| ⌘, | Settings |
| ⌘/ | Keyboard shortcuts |
| ⌘K | Command palette (includes *Open user guide*) |
| ⌘S | Save now (every page); in File mode, save the file |
| ⇧⌘S | Save the open note or Tools tab as a file |

**Editor (rich-text notes).**

| Shortcut | Action |
|----------|--------|
| ⌘F | Find and replace |
| ⌘B | Bold |
| ⌘I | Italic |
| ⇧⌘X | Strikethrough |

To add a link, select text and use **Link** in the formatting bar that appears above the selection.

**Planning (on a focused card).**

| Shortcut | Action |
|----------|--------|
| 1–4 | Move the card to that box |
| 0 | Move the card to Unsorted |

**Changing shortcuts.** In the desktop app, open **Settings → Keyboard shortcuts**. Click a shortcut and press the keys you want; Esc cancels and Backspace puts the default back. A shortcut must use ⌘ or ⌃ (Ctrl); an App shortcut may also be a function key on its own (such as F5). Keys the system needs (such as ⌘Q, ⌘Tab or ⌘Space), keys of the standard menus (such as ⌘C or ⌘Z) and keys another Cadence shortcut already uses are refused. Each background shortcut has its own **On** switch, and **Reset all** puts every shortcut back. If another app already uses a background shortcut, its row says *In use by another app*; choose different keys. The command palette, save, editor and Planning keys are fixed for now. Your shortcuts are a setting of this computer: they are not part of your workspace, backups or sync.

---

## Privacy in one paragraph

Your workspace data file, images, attached files and note version history are encrypted on disk (desktop). Everything is stored locally, and never sent to Cadence servers. Network use is limited to: GitHub Releases (auto-update) and the AI gateway you set up (if any). An AI agent you connect passes what it reads to its own provider. No telemetry.

---

## Getting help

- **In-app:** Settings → About → User guide, or ⌘K → *Open user guide*
- [README](../README.md) — install, build, troubleshooting
- [Health check & roadmap](./HEALTH-CHECK-AND-ROADMAP.md) — living product roadmap
- [GitHub Issues](https://github.com/sercancelenk/cadence/issues) — bugs and feature requests
- [Marketing site](https://sercancelenk.github.io/cadence/) — feature overview
