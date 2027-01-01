# Changelog

All notable changes to Cadence are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
adheres loosely to [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
(loose, because data-format changes that break older installs always
ship with a migration, not a major version bump).

The CI release workflow auto-bumps the version to `0.2.<run_number>` on every
manual GitHub Actions run, so the entries below collect changes by theme
rather than per build number.

## Unreleased

### Filters, What's new in the app, and fixes

- **Filter To-dos by priority** (Urgent, High, Normal, Low, one or more), together with labels, status and search. **Filter by label, in To-dos and Notes, also with *any of them* and *without***; *all of them* stays the default. A new record gets what the filter clearly asks for, otherwise nothing, and stays in sight until the filter changes.
- **What's new inside the app**, once after an update and any time under Settings → About, from the same `docs/release-notes/` files as the website and GitHub.
- **The window itself never scrolls.** Text for screen readers far down a long page counted as part of the document, so the whole window could be scrolled away with the top bar and the sidebar.
- **A note keeps the title it was given** (an import, a tab moved from Tools, an AI text, a note from an old version) when its text is edited. The list shows it, and it can be changed above the text. Assistants can change it too, without touching the text.
- **Assistants after an update:** a question in the first half minute waits for the unlock; a helper that finds Cadence locked since its start tells it with an empty file, and the lock screen, the menu bar and one notification say that an assistant waits. New: **Refresh connection** in Agent access.
- *Mark all complete* and *Clear closed* wait under every search or filter that hides a task they would change, not only under the label filter.
- The menu bar icon is the dial of the app icon.

### A newer engine, and closed doors

- **Cadence now needs macOS 13 or later.** It runs on Electron 44, which gets security fixes again; the version before no longer did. A Mac with macOS 12 is not offered this version and keeps the one it has, with everything in it.
- **Another program on your Mac can no longer attach to Cadence** and read along once you unlock it. The debugging doors Electron leaves open are switched off, and macOS loads no foreign code into Cadence or its helpers. What an app cannot keep out is listed in `docs/DATA-AND-STORAGE.md`.
- Known weaknesses in three libraries (react-router, nanoid, es-toolkit) are gone. None was known to be reachable in Cadence.
- **"Open" dialogs** go back to the folder you used last while Cadence runs; after a restart they begin in Downloads.
- **Every release on GitHub now says what is new in it.**

### Betas, if you want them

- **Settings → About → Auto updates has a new choice: *Stable versions only* or *Stable and beta versions*.** Stable only is the default. A beta install starts with betas ticked, so nothing changes for it. With betas ticked a stable install is also offered a stable version before it is opened to everyone.
- **Going back to stable only never installs an older version.** You stay on the version you have until a newer stable one comes out. A beta that is already downloaded is still installed when Cadence quits, and the screen says so; a beta that is still downloading is stopped.
- The choice is kept in its own small file, so it survives updates and going back to an older version. Your notes and tasks are not touched.

### Assistants also work when Cadence is closed

- **An assistant's question opens Cadence by itself after you quit it**, in the background: no window, and you stay in the app you are in. Cadence is locked then, as after every start, and reads nothing out. It tells you with a notification; enter your PIN once and the assistant goes on, with the same question if you do it within half a minute.
- It happens only for an assistant you connected and did not pause, and not in the first half minute after you quit (an hour, if you quit it again without a look at it). **Settings → Background & menu bar → *Open Cadence when an assistant asks*** turns it off.
- **If the Cadence window crashes, it comes back by itself** with everything that was saved. Only the last few seconds of typing can be missing.
- Starting and quitting Cadence no longer makes a snapshot when nothing changed since the last one, so starts alone do not push older versions out of **Backups**.

### Finished work stays in your records

- **Tasks you finished stay in Analytics → Activity after you archive them**, at the date you finished them, marked *Archived*. They used to disappear from the report. Cancelled tasks now keep the date you cancelled them, so a later edit does not move them. For tasks cancelled and archived in an earlier version that date was not recorded; they show at their last change.
- **An assistant can tell you what you finished** between two dates, also the tasks you archived since, only from the task lists you opened. So the titles of finished, archived tasks in those lists can now be read by the assistants you connected; **Preview** next to a list shows them, and you can hide single ones. Everything else in the archive stays closed.
- **An assistant can archive a finished task** in a list it may change. *Undo* brings it back.

### Assistants can edit notes, where you allow it

- **A new permission, *Can edit notes*, off for every list until you turn it on** under *What they can see*, once, with your PIN. The permission to add (and label) notes does not include it. In those lists an assistant can change a note's title, add text at the end, or change one phrase. It cannot delete a note or replace it as a whole; tables, pictures and files stay as they are.
- **The old version goes into the version history first** (*Before an assistant’s change*); if that fails, nothing is changed. *Undo* puts the text back as long as you have not changed the note since. A note you have open or pinned to the desktop is left alone.

### Labels for notes and tasks

- **One set of colored labels for notes and tasks**, several on each. Add them on an open note, on selected notes, or on a task (**T**); the new **Labels** page shows the notes and tasks of a label together, and renames, recolors or deletes it. Deleting a label deletes no note or task, and *Undo* puts it back.
- **Filter Notes and To-dos by label**; search and ⌘K find label names. While a filter hides part of a list, *Mark all complete* and *Clear closed* wait.
- **Assistants find by label and label for you**, in the lists you let them change, with *Undo* for each change. They see only the labels on what they may read. A note list's permission is now called *Can add and label notes*.
- Notes and tasks you do not label are stored exactly as before. An older version shows no labels and keeps them.

### Website, README and privacy policy

- **The website has a *What's new* page**, made from `docs/release-notes/`, one file per version. The same files are the text for a version's page on GitHub.
- **The website and the README are shorter and up to date**, with new pictures in the light and the dark theme. The page follows the system theme and loads nothing from Google any more: its font comes with it.
- **A plain table says what is encrypted, what is not, and what leaves the computer.** The privacy policy no longer describes Google Drive sync, which was removed, and names two files it left out (account list, sign-in key). All of them, and the user guide, now say that with recovery on your account password opens locked notes too.
- The long parts of the README moved to `docs/DATA-AND-STORAGE.md`, `docs/DEVELOPMENT.md` and `docs/ROADMAP.md`. `npm run screenshots` retakes every picture.

### Assistants link notes to tasks

- **"Make a task from this note" now keeps the two together.** An assistant you connected can link a note it can read to a task in a list it may change, for a new task or one you have. Reading a task names its linked notes, and reading a note its linked tasks, only from the lists you opened. *Undo* takes away exactly the link the assistant made; assistants cannot remove links.

### Fixed

- **An assistant no longer connects and then gets nothing.** Its app starts a helper for every chat and keeps the old ones. After 16 of them Cadence turned each new one away, and a chat that began while Cadence was closed had no tools for good. Now Cadence lets connections go that nobody uses, and they come back by themselves with the next question: no PIN, no new permission. Many requests at once wait their turn instead of being refused, and when Cadence cannot answer, the assistant hears why. Chats that were open before this update keep the old helper; a new chat has the new one.
- **What stands after “PİN” is hidden from assistants too.** Written with the Turkish capital İ, the word was not recognized, so the number after it was readable in lists you opened.
- **Quick Add shows what it made**, also when a filter on the page would hide it.
- **Deleting your only note no longer freezes Cadence.** With nothing else in the workspace, the delete was taken for lost data: saving stopped, new notes did not open, and the note was back after a restart. The same happened with the only task. The protection against an empty file replacing your data stays.
- **A workspace that did not open once is never saved over.** If the disk was busy at start, Cadence showed an empty workspace and a "data may be missing" message; closing it and typing one note wrote that single note over everything else. Now Cadence says that the workspace could not be opened, saves nothing until it opens, and offers **Try again**.
- **A note's version history is erased only after its delete is saved**, so a note that comes back after a failed save has its history with it.
- **An account list that could not be read is no longer taken for "no accounts".** On a busy disk Cadence signed you out, and an account created at that moment replaced the ones you had. Now nobody is signed out, nothing is written, and the sign-in page offers **Try again**. Note versions, keys of earlier passwords and the daily backup folder are protected the same way.
- **Very old accounts no longer open empty after signing in again.** An account made before Cadence encrypted its data could be stored in a form the app did not find the notes in. They open again, also where that already happened and nothing new was saved.
- **"Delete locked notes & reset" offers recovery first** when your account password can still open the notes, instead of saying that there is no way back.
- **Checkboxes in a 1:1 agenda, a task's description and other text inside a card look like checkboxes again**, not like white
  circles over the words.

### To-dos: a calmer row

- **One line for everything.** The list's icon, all circles and the line to the sub-tasks share one centre; the list's name and all titles start at the same place. Sub-tasks stand one step in, tied to their task by a line with round corners.
- **Actions where the pointer is.** Edit, priority, status, add sub-task, link a note, ⋯ and delete show next to the date while you point at a task. They never move the row, cover the title or leave an empty line. On a narrow window what does not fit is in ⋯, one click each.
- **No more upright bar beside the circle** of urgent and high tasks. The flag and the word under the title say the priority.
- **Edit in place** with the pencil, a double-click or E. Enter or ⌘/Ctrl+Enter saves. **What you type is not lost:** Esc offers *Undo*; another window, a lock, quitting, leaving the page or folding the list saves the words; a save that is refused keeps the editor open. A task that was changed somewhere else meanwhile keeps the newer words until you press Save.
- **Undo after a delete**, also for a single task.
- **Add several tasks in a row:** the field under **+** stays open after Enter and keeps the order you type in. ⇧ Enter opens the new task on its description.
- **Keyboard:** ↑ ↓ between tasks, E, P, S, D, A, L and Delete on the selected one.
- **The calendar is whole in every window**, on To-dos and in a team member's workspace: its last row (*Done*) stays in sight, and it no longer opens under the sidebar.
- **Menus stand out from the list** in both themes: the menus of a task and of a list and the calendar have a background, border and shadow of their own.

### Platforms

- **Downloads are for macOS only for now.** No Windows installer is published any more; on Windows and Linux Cadence runs in the
  browser. The Windows code stays, so it can come back (docs/RELEASING.md).

### Sub-tasks

- **A task can have sub-tasks**, one level deep. They stand under their task, one step in, and the arrow before the task opens and closes them; Cadence remembers which are closed. A sub-task is a full task with its own status, date, reminder and description. The parent shows how many are done, and nothing closes by itself: when all are done, Cadence offers to finish the parent.
- **Add them** with *Add sub-task*, bring tasks you already have with *Add existing tasks…* or *Move under…*, or drag a task onto the middle of another. A task from another list moves to that list. Every move has *Undo*.
- **Deleting a task that has sub-tasks always asks first.** It says how many there are and how many are still open. *Undo* brings all of them back, with their descriptions, links and files.
- **What you do to the parent:** moving it to another list or archiving it takes its sub-tasks along; finishing it asks whether the open ones are finished too. *Clear closed* keeps a finished task whose sub-tasks are still open.
- **In Planning** a sub-task is a card of its own that names its parent, so each one can be in a different box.
- **Fixed on the way:** choosing *No priority* did nothing. Saving a task's title could put back an older version of a description that had changed in the meantime. The tasks of a deleted list were mixed in between those of the other list; they now follow them in their old order, and never go to an archived list while another is in use.
- **Data format:** one new optional field on a task, `parentId`. Every supported earlier version keeps it and shows sub-tasks as ordinary tasks. See *Known gaps* in `docs/COMPATIBILITY.md` for adding (not replacing) from a backup there.

### Planning: no limit on tasks

- **Any number of tasks fits in Planning.** The limit of 20 is gone; a long box shows its first cards and a button for the rest. *Today focus* stays at 10.

### Agent access: sub-tasks, editing, and lists of its own

- **Assistants can change a task** in lists where you allow it: its title, due date and priority, add to its description or change one phrase in it, move it under another task or to another list, and add sub-tasks. They never see or overwrite a whole description, and never change text next to a hidden password or key.
- **Assistants can make a task list** if you turn on *May create task lists*, with your PIN. It is off at first. Such a list is marked *Assistant can write*.
- **Undo for each of these**, as before. What a change replaced is kept encrypted on this computer for 30 days. Nothing can be deleted.
- **Data format:** unchanged. An earlier version drops the new permission.

### Your earlier password opens what an older version left behind (desktop)

- **If you go back to 2026.10.82, 2026.10.83 or 2026.10.84 and change or reset your password there,** those versions leave your images, attached files and note versions under the earlier password. Back in this version, Cadence asks once for that password, or for the recovery codes you had then, and opens all of it for good. Automatic snapshots from that time open again too. Your current password stays as it is.
- **A wrong password changes nothing,** and *Later* puts it off; the same question stays in *Settings → Account*. Nobody else sees it.
- **Data format:** unchanged.

### Notes and To-dos: list rows, one font, easier to read

- **Lists stand out from what is in them.** In Notes a list row is a little taller and its name a little larger. To-dos shows its lists the same way: with the coloured icon, and the name as you typed it instead of in capitals.
- **The colour of a selected or hovered row starts at its list's icon**, also in sub-lists, and the drag grip stands before it. The selected note is a shade lighter in both themes.
- **To-dos: the date is at the right end of the row**, level with the title, so all dates stand in one column. On a phone it opens the line under the title.
- **One font everywhere.** About 140 buttons and fields, the sticky notes and the quick note window used the system font. Code, JSON and YAML stay fixed-width.
- **Easier to read:** priority, status and warning colours are deeper in the light theme, white text on red buttons in the dark theme has enough contrast, and no label is smaller than 11 px.
- **Data format:** unchanged.

### Quitting, and imports that were cut off (desktop)

- **Quitting waits for an import.** Images, files and version history of a backup or snapshot could be left out when Cadence was closed while they were still coming in. Now it finishes first and says so; *Quit anyway* is there if you cannot wait. An update is not installed in the middle either.
- **An import that was cut off anyway** (a crash, a power cut) is noticed at the next start. *Finish the import* brings in what is missing and leaves everything you wrote since as it is. If the backup was moved, Cadence asks where it is.
- **Text in the quick note window or in an open file** that you typed while Cadence was taking long to quit is asked about, like before a normal quit.
- **Cadence quits with notes pinned to the desktop** (macOS). Without a PIN, the main window closed but a pinned note opened again and Cadence kept running, and an update was not installed. The pinned notes are back at the next start.
- **Quitting never drops a change it could not save.** It asks, and waits as long as you want. The sign-in and lock screens quit at once instead of after 8 seconds.
- **Signing out during an import** no longer lets the remaining images be stored unencrypted.
- **Data format:** unchanged. New small file next to the workspace while an import runs, `cadence-import-<account>.json`, without content; earlier versions ignore it.

### Agent access: one permission, Planning, and changes you allow

- **No more questions for each chat.** Connecting an assistant with your PIN is the permission, until you disconnect it. One connected with an earlier version is asked about once more. Pause, lock and disconnect stop it at once, as before.
- **Assistants can see Planning**, all five boxes, for the task lists you opened.
- **Assistants can add notes and tasks, set a task's status and move it between the boxes of Planning**, only in lists where you allow it with your PIN. All lists start read-only. Nothing can be deleted and your text cannot be rewritten.
- **Undo for every change**, for 30 days, under *More* → *What assistants did*. Undoing an added task asks first only when you changed it since.
- **Data format:** unchanged. What an assistant adds is an ordinary note or task; it carries the optional `quickCaptureId` that quick capture already uses. Going back to an earlier version drops the write permission and asks for each session again.

### AI Assistant: your own gateway, and a simpler screen

- **Settings → AI Assistant asks for three things:** gateway address, API key and model. Everything else is folded under *More options* and *Use more than one gateway*; both start open when something saved there is in effect.
- **Anthropic, OpenAI and Gemini as direct choices are turned off**, also for people who already use them. Their saved connections and keys are not deleted or changed: the screen says why AI stopped, and offers *Remove saved key*. Saving a gateway keeps the old connection next to it.
- **Nothing is sent somewhere you did not choose.** If the connection chosen for a task is turned off, the task stops and names it; Cadence does not fall back to another connection.
- **Profiles say what they do with AI:** *Work — Standard* uses AI Assistant only through your own or your company's gateway; *Work — Strict* turns AI off, the gateway included. Only the descriptions changed.
- **Policy:** new `features.aiHostedProviders`. Every install starts with the value in `electron/defaultPolicy.json` (`false`); an organization's `policy.json` can set it. **Changed for existing policies:** one that allows AI but does not have the new key no longer offers the hosted providers; add `"aiHostedProviders": true` to keep them. Enforced in the desktop main process.
- **Data format:** unchanged. Older releases read and keep the same settings.
- **AI compatibility:** the hosted providers are off as shipped; formats and limits of the custom gateway are unchanged.

### Notes: a clearer page

- **Note content reads better.** The first line stands out as the title, headings step down evenly, and tables, code, quotes, checkboxes and links have a calmer look. Ticked items are struck through. The same in version history and archived notes.
- **The formatting toolbar uses icons**. The tips above the text are gone; `/` for blocks is in the placeholder of an empty note.
- **Every list has its own colour** on its folder tile, and sub-lists take their parent's. Colours are worked out from the lists, nothing is stored.
- **Notes take two lines in the sidebar** instead of three: the time sits next to the title (the hour today, *Yesterday*, then the date), with the full date on hover.

### Notes: dragging like Planning, and markdown that keeps its marks

- **Lists and notes in the sidebar drag like Planning cards**: press anywhere on the row, the row lifts off under the pointer and the others make room. Letting go outside the sidebar changes nothing. What a drag can do is the same as before: a list moves among the lists next to it, a note moves inside its list or to another list. **Alt+↑** / **Alt+↓** and the menus still work.
- **Fixed: checkboxes in markdown.** `- [ ]` and `- [x]` lines in an opened or pasted `.md` text, or in a note from an old release, became plain bullets and lost their mark. They are checkboxes now, ticked where they were ticked.
- **Fixed: small headings.** `####`, `#####` and `######` were shown as plain text; they are headings now, and stay headings in an export.
- **Fixed: exports.** A numbered list that starts at another number keeps it, and nested checkboxes stay nested.
- **Data format:** unchanged. Opening a note does not rewrite it. Older releases show the small headings as large ones and keep them.

### Images: only the encrypted copy (desktop)

- **The desktop app no longer keeps a second, unencrypted copy of images.** Until now every image was also stored in the window's own database, which is not encrypted. New images go only to the encrypted store.
- **Existing copies are removed in the background**, each one only after its encrypted image was read back and holds the same picture. A missing or damaged encrypted image is first put back from the copy. When that cannot be shown, the copy stays and Cadence tries again later. Nothing changes in your notes. The browser version is not affected.
- **If you changed your password in 2026.10.82, 2026.10.83 or 2026.10.84 before this update,** your images were left under the old password. Cadence now encrypts them again under your current one. If you go back to one of those three versions and change the password there, see *Your earlier password* above.
- **A removed image now waits at least 7 days** before it is deleted, like attached files, so an undo or a cut and paste between notes keeps it.

### Notes: attach files

- **Attach any file to a note** with the **paperclip** button, by pasting it, or by dropping it on the note. It shows with its name, type and size, and has **Open** and **Save a copy**. Up to 25 MB a file and 500 MB together.
- **Files are kept like images:** encrypted on the desktop, part of every snapshot, daily backup and exported backup, carried through a password change.
- **Open is for documents and media only** and shows a read-only copy. Programs, scripts, web pages, archives and Office files that can hold macros can only be saved as a copy. On macOS and Windows copies carry the system's "came from elsewhere" mark.
- **A removed file waits at least 7 days** before it is deleted, so an undo brings it back.
- **Dropping a text document** (`.md`, `.txt`, `.html`) on a note still opens it as a new note; use the **paperclip** button to attach one.
- **Data format:** unchanged. An attached file is stored as an image element whose id marks it as a file, which every supported release keeps. An older release shows the file's name in place of a picture and cannot open it; the file stays. `docs/COMPATIBILITY.md` lists two limits.

### Forgotten password

- **A reminder before it is too late (desktop).** With no saved recovery codes and no backup outside Cadence from the last 30 days, a banner says that a forgotten password would lock your notes for good, and leads to both fixes. *Later* hides it for two weeks. Signing out in that state asks first.
- **Keep recovery codes on this Mac (optional).** When codes are shown, at sign-up or in Settings, *Keep on this Mac* locks a copy with the Secure Enclave. The recovery page can use it after Touch ID or the Mac password, which macOS asks for every time. Needs Apple silicon or a T2 chip.
- **Codes from sign-up count as saved only once you confirmed them**, for accounts created from this version on.
- **Fixed documentation:** the README's advice for a forgotten password could not work and is replaced; the privacy policy now says that exported backups are not encrypted.
- **Fixed: new recovery codes that did not work.** Codes made before a password change and confirmed after it were saved as if they were good. Cadence now says that they are out of date and asks for a new set.
- **Data format:** the workspace and the account record are unchanged. Two new small files per account (`cadence-wayback-*`, `cadence-codesafe-*`); older releases ignore them.
- New native helper `cadence-keysafe` in the macOS app.

### Notes: put lists in your own order

- **Drag a list** to place it before or after its neighbours, or use **Move up** / **Move down** in its right-click menu, or **Alt+↑** / **Alt+↓** on a focused list. Sub-lists are ordered inside their own list, and a list always moves with everything in it. Dragging never puts a list inside another one; **Move to** still does that.
- **Move to list** on a note now shows the lists in the same order as the sidebar.
- **Data format:** unchanged. The order is stored in the `sortOrder` every list already has, so older releases show the same order. Archived lists keep their place for when they are restored.

### JSON / YAML

- **The JSON and YAML buttons convert the text**, and the separate *Convert* button is gone. Text that already is the other language only gets its label corrected; text with a syntax error is not converted and the message says why. One undo takes a conversion back, text and language together.
- **Diff has its own language**, so converting in *Edit* no longer leaves the *Diff* sides mislabelled. Saved as an optional field; older releases ignore and keep it.
- **An empty document follows the language.** Switching a new document to YAML no longer leaves `{ }` behind; switching back brings the empty JSON object back. Empty *Diff* sides do the same.
- **Format, Compact and Stringify are saved.** Their result was only on screen until the next keystroke, so switching tabs, *Move to Notes* or saving to a file used the old text. The same in *Diff*.
- **Format changes layout only.** YAML comments, tags, quotes and numbers such as `0644`, and in JSON long ids and repeated keys, stay exactly as written.
- **Converting asks first** when something cannot be carried over (comments, tags, repeated keys, long or specially written numbers), and says what.
- **Align keys is display only.** It no longer rewrites the saved text (it removed YAML comments and rounded long numbers). Both sides are read-only while it is on; turning it off brings back your own text with its undo history.
- **Fixed:** in *Diff*, text typed just before the JSON / YAML toggle was clicked could be dropped.

### Agent access (macOS)

- **AI agents on your Mac can read the lists you open.** Settings → Integrations → Agent access: choose note and task lists, connect ChatGPT, Codex, Claude Code, Cursor, OpenCode or another MCP client, and Cadence asks you for each new session. Read only. Off by default; needs a PIN; closed while Cadence is locked. Passwords, keys, card numbers, IBANs and Turkish ID numbers are hidden where Cadence recognizes them. Locked and archived notes, people data and images are never given.
- **Works with the ChatGPT app.** The Codex connection also serves the ChatGPT app (Work on this computer, and Codex). The connection survives closing and reopening Cadence. ChatGPT and Claude Code can open the connect window themselves with `cadence://connect`.
- **Connecting needs no terminal.** For Claude Code, Codex and Cursor, Cadence shows the entry it adds to the agent's settings and adds it on your click; disconnecting takes only that entry out. For other agents it shows what to add.
- **`cadence` command** for the same lists in a terminal (`cadence today`, `cadence search`, `cadence read`, `cadence tasks`), installed with a button.
- **Policy:** `features.agentAccess`, off on managed installs unless the policy sets `true`, and never on without `features.ai`.
- **Data format:** the workspace gets one optional text field, `agentAccessStamp` (a random value). Notes and tasks are unchanged, older releases keep the field, no migration.
- New dependency: `@modelcontextprotocol/server` (Apache-2.0), loaded only when an agent connects. New native helper `cadence-agent` in the macOS app.

### PIN lock

- **The lock no longer depends on one file.** If the PIN file is missing, damaged or different, Cadence still asks for your PIN, and if it cannot check it, for your account password. Your PIN, notes and "stay signed in" carry over; nothing to set up again.
- **Setting a first PIN asks for your account password**, because the PIN also decides what AI agents may read. Changing or removing a PIN works as before.
- **A way back in without PIN and password.** The lock screen links to account recovery, so recovery codes work from there too.
- **Going back to an older version** with a PIN set asks for your account password once. See `docs/COMPATIBILITY.md`.

### Security: dependency updates

- **Shipped dependencies updated for known advisories, without major version bumps.** `npm audit --omit=dev` goes from 28 findings (1 critical, 18 high) to 10 (0 critical, 2 high). Tiptap 2.27.2 → 2.27.3 (the code block extensions from 2.11.5), electron-updater 6.8.3 → 6.8.12, markdown-it 14.2.0 → 14.3.4, mermaid 11.16.0 → 11.16.1, react-router-dom 6.30.4 → 6.30.6, plus in-range transitive updates (prosemirror-view 1.42.9, dompurify 3.5.1 and others).
- **Overrides** pin four transitive packages to fixed versions: prosemirror-view `~1.42.9`, electron-updater's semver 7.8.6, lodash-es 4.18.1 under chevrotain and nanoid 3.3.20 under Excalidraw. Why each exists, when it can go, and the upgrades left for later (react-router 7, Tiptap 3, Mermaid 13, the Electron runtime) are in `docs/DEPENDENCIES.md`.
- **Notes are unchanged.** A frozen round-trip corpus (`src/lib/richTextRoundTrip.golden.test.ts`), generated on the versions the support floor shipped with, proves that legacy markdown and rich text notes open, save, export and re-import byte-identically on the new versions, including code block language and collapsed state, table spans and column widths, image titles and link attributes. No data format change; no migration.

### Planning board

- **Drag and drop rebuilt.** Cards move between boxes and keep the order you give them inside each box. A card can be dragged from anywhere on it (5px before a drag starts, so its buttons still click; long press on touch). Keyboard: 1–4 and 0 move a focused card, the grip moves it with the arrow keys.
- **Add from to-dos.** Select all, Shift to select a range, a filter that keeps hidden selections, and a target box.
- **Edit in place.** Double-click a title to rename it, or open the edit dialog. Clearing the due date or priority there now clears it. The dialog asks before discarding unsaved changes and only writes the fields you changed.
- **Undo** after moving, clearing or removing tasks. Per-box **Clear**, **Delegate** assignment (no duplicate task for the same person), and a foldable **Eliminate** box.
- **Unsorted cards** have one select box (the same as *Select all*); a task is marked done from its status menu there.
- **Free layout.** Each box can be moved by its header and resized from its edges on a 12-column grid; the Layout menu has *Classic*, *2 per row*, *3 per row* and *Reset*. Saved per user on this device (`cadence.planning.boardLayout.v2:<userId>` in local storage). Windows 1100px or narrower stack the boxes.
- **Today focus** is a single row of compact cards (title, status you can change, box, star) that scrolls sideways with arrows, the mouse wheel or the keyboard.
- **Data format:** to-dos get an optional `planOrder` number for the order inside a Planning box. It is additive: older releases (back to 2026.10.82, checked with `npm run compat:downgrade:all`) keep it untouched; a missing or invalid value falls back to the previous order. No migration needed.
- New dependency: `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities` (MIT).

### Release process

- **Beta channel.** *Actions → Release* now asks for a channel. **beta** (the default) publishes a GitHub *pre-release* (version `YYYY.M.<run>-beta.1`, update files `beta-mac.yml` / `beta.yml`) that only installs which are themselves a beta are offered; stable installs never see it, and a beta install moves on to the next stable release automatically. **stable** publishes a normal release as before. Settings → About shows a beta build as e.g. "October 2026 (beta)". See `docs/RELEASING.md`.
- **Support floor (2026-12-03).** The window is no longer "the last two releases": every release from 2026.10.82 onward stays supported until the owner decides otherwise (`electron/compat/releases.json`, `npm run compat:downgrade:all`).
- **Support window.** Every change must keep working for data written by the current and the two previous releases: `docs/COMPATIBILITY.md`, frozen data folders made by those releases' own code (`electron/compat/`) opened by the current build in CI, and `npm run compat:downgrade -- <ref>` to see what an older build makes of newer data before a release.
- `scripts/smoke-packaged.mjs` starts a packaged build against a throwaway data folder (`CADENCE_USER_DATA_DIR`) and checks it comes up.

### Fixed (round after review)

- **A workspace that could not be opened is never exported or backed up as an empty one.** Export backup, Export as a folder and Export JSON are refused with "Nothing was exported" (your data file on disk is not changed; restore from Settings → Backup & recovery) when the screen could not open the workspace, and the main process also refuses to use the screen's copy when the file on disk cannot be read or was written by a newer version of Cadence. "Backup now" is decided by the main process: it backs up the file on disk when it can read it, and refuses (with the same explanation) when it cannot, or when the file holds something that is not a workspace; it never uses the screen's copy when a file exists. A new account (no file yet) and a workspace that opened fine but is empty still export and back up.
- **Empty daily backup folders no longer push folders with data out of the daily backup folder.** Folders with no notes, tasks or items are counted apart from the others when old daily folders are pruned, so up to N folders with data and N empty ones are kept; nothing that was kept before is deleted now.
- **Opening a note no longer rewrites it.** Selecting a note (any body format, locked or not, with images) used to be able to replace its title with the first line of its text and bump its modified time without an edit; it now writes nothing until you type.
- **Import of a backup folder saves your latest typing first**, like the other imports and restores, so the safety copy taken before it includes it.
- **A restore or import no longer lets a save that was already queued write the old workspace over it.**
- A flush (sign-out, password change) that finds the workspace blocked while the editor hands over its text now reports that the text was not saved instead of carrying on.

### Changed (backup)

- **One export and one import.** Settings → Backup & recovery now has a single **Export backup** (one `.zip` with notes, tasks, settings, all images and, on desktop, note version history) and a single **Import backup**. Import first shows what is inside the file (counts, images, history, when it was made), then asks whether to **add it to what is here** (nothing overwritten or deleted, the default) or **replace what is here** (a safety copy is saved first). The old Full backup, Portable ZIP and Merge buttons are gone from the main view; the folder formats and text-only JSON stay under **Advanced**, and every backup made by older versions imports as before.
- **Backups compressed by the operating system can be imported.** A backup folder zipped with Finder's or Explorer's "Compress" was refused before (only uncompressed ZIPs were read); it now opens, including when the files sit inside a top-level folder.
- **A backup file is read as untrusted input**: names that could leave the folder, duplicate names, wrong checksums, files that claim a smaller size than they have, password-protected entries and ZIP64 are refused with a plain message.
- **Export no longer builds the whole file in memory** on the desktop app: it streams to disk one file at a time, so large image libraries are fine. A library too big for a plain ZIP (65,534 files or 4 GiB) is told to use *Export as a folder* under Advanced.
- **Import cannot overwrite newer data or unreadable data.** "Add" is built from the workspace on disk (after your latest edits are saved), not from a view in memory, and the import is refused, changing nothing, if the workspace changed in the meantime or the current data cannot be read. If saving your latest edits fails first, the import does not start.
- **Backup hardening.** A doctored backup can no longer write into or delete another note's version history through crafted revision ids; ZIP entries that overlap, or claim more than compression can produce, are refused (a 69 KB file could otherwise expand to gigabytes); the file is checked again before its images are read; folder names that differ only by case no longer overwrite each other; an oversized `data.json` is refused.
- **A password change or a reset with recovery codes can no longer leave the workspace unreadable.** Both now require a safety copy of the current data first (and stop without changing anything if it cannot be made), and if the new password then cannot be saved, the workspace is put back from the safety copy or, if that cannot be read, from memory. Before, a full disk could make both fail together.
- **Older-backup keys and re-keyed images survive two password changes in a row** even if the first one was cut short before its files were swapped in.
- **Brute-force limits are harder to wipe.** A flood of made-up emails no longer evicts the failure count of the account being guessed at, and asking whether an email has recovery set up is rate-limited like guessing the codes.
- **Recovering Notes from a backup of another account no longer counts against this account's password.** The password that opens such a recovery belongs to the other account, so it is not tested here (it used to count as wrong guesses and could lock the password change for a while).
- **Version-history snapshots no longer carry staged `.rekey`/`.tmp` files.**
- **The import dialog is honest in a browser** (no "safety copy" is made there, so it says to export first), an incomplete *Add* no longer talks about a restored snapshot, a browser tells which encrypted images need the desktop app, the snapshot size text updates when the setting changes, and a second click in the same instant cannot start two imports.
- **Signing in after an update no longer freezes the app for large histories.** Sealing old plaintext note history (about 12 ms per file, measured: 2,000 revisions took 25 s) used to run in one block right after sign-in; it now runs in the background one file at a time, so a revision written meanwhile is neither lost nor sealed twice. The password-change screen also says it can take a minute with a large library.
- **Windows hardening (reviewed, not run on Windows).** The list of earlier keys is flushed to disk before it replaces the old one; a backup folder swap no longer reports failure when the new backup is in place but an old leftover is held open by another program; scratch folders with readable note history are removed with retries and all swept at start; JSON saved with a byte-order mark (Notepad, PowerShell) imports; image names that differ only in case, and history file names Windows reserves for devices, cannot overwrite or break an import.
- **Browser export now warns instead of reporting success** when referenced images could not be found.

### Fixed

- **Backups made before a password change can be restored.** Automatic snapshots keep the key of their time, so after a password change or a reset with recovery codes they could not be opened ("belongs to a different account"). The earlier keys are now kept (sealed under the current one), and restoring such a snapshot brings back its workspace, images and note history under the current key.
- **Older-backup keys survive a stop in the middle of a password change.** The replaced key is prepared before the account is saved and finished after, a damaged key list is set aside instead of blocking, and a restore never swaps a working image for a snapshot copy nobody can open.
- **A restore or import no longer proceeds without its safety copy.** If the "undo" copy of your current data cannot be written (disk full, read-only), the restore or import stops and changes nothing.
- **Full backup says when images are missing.** If some images cannot be read, the backup is still written, the warning names how many were left out, and the folder's manifest records it.
- **Choosing a daily backup folder starts the first backup right away** instead of waiting for the next window focus or timer.
- **Snapshot size text follows your setting** instead of always saying 50.
- **A restore says exactly what came back.** Restoring a snapshot or importing a backup folder now reports how many images were restored, how many could not be copied and whether note history is complete. One bad image no longer stops the rest, and the message states that your notes and tasks were restored.
- **The "last daily backup" line updates by itself** while Settings is open, instead of showing the value from when the page loaded.
- **Opening Backup & recovery is faster.** What was learned about each snapshot (counts of notes and tasks) is remembered while the file is unchanged, instead of decrypting up to 50 files each time (measured 0.1–0.5 s on 1–5 MB workspaces, about 1.8 s at 15 MB).

### Added

- **A livelier AI icon.** The sparkle icon that marks every AI entry point (menus, buttons, dialog headers, the left menu, ⌘K) is now drawn with a warm amber-to-orange-to-pink gradient and a soft glow in both themes, so AI stands out. On filled primary buttons it keeps the button's text colour.
- **Draw from a description.** Describe a diagram in words and get a Mermaid note or a Sketch board (simple boxes and arrows), then ask for changes ("add a cache"). Open it from ⌘K, the AI group in the left menu, *Draw with AI* on Utilities → Sketch, or the Utilities → Tools card. Results are added as a new note or a new board; nothing existing is touched. Visualize and the boxes task also accept a current diagram plus a change request.
- **Sketch arrows are drawn between the boxes.** Arrows made from AI results now run from one box to the next (they were short stubs that did not reach their target).
- **Library row menu is always reachable.** In Utilities → Sketch and ERD, the ⋮ menu (Rename / Delete) of a saved diagram is no longer clipped or covered by the list; it opens below the button, or above it near the bottom of the screen, and works with the keyboard (arrow keys, Escape).
- **Planning: AI is easy to find; the add dialog is compact.** *Classify with AI* is always shown on the matrix when AI is on (greyed out, with the reason, when nothing needs sorting), or *Set up AI* leads to Settings when no connection exists. *Add from to-dos* now lists just the titles in tight rows, and its search looks at titles and details.
- **Better *Classify with AI* on Planning.** The assistant now reads the full task (title, more of the details, and the start of up to two linked notes), is told exactly what Do first / Schedule / Delegate / Eliminate mean, gets the days left or overdue worked out for it, and explains each choice before deciding. Locked and archived notes are never read.
- **Colourful menu and Home icons.** Each destination has its own colour (Notes blue, To-dos green, Planning orange, Agenda coral, Teams violet, Analytics pink, and so on) on a soft tinted tile, in both the dark and light theme. The same colours are used for the Home quick-access tiles.
- **Logo row lines up with the menu.** The Cadence logo at the top of the left menu now starts at the same left edge as the items below it.
- **Website brought up to date.** The landing page now lists Draw from a description, the improved Classify and the feedback frameworks, and no longer says Tools never write to your workspace (saved Library diagrams, Document and JSON / YAML tabs do). It now has a product shot under the hero, an AI showcase with real screenshots, refreshed screenshots of every main page, and a footer that no longer scrolls sideways on phones.
- **Notes: no file-format dropdown.** *Save to file* (⇧⌘S) on a note now works like the Tools documents: type `.md`, `.txt` or `.html` in the save window and that format is written (no extension: Markdown). The extra dropdown in the note toolbar is gone.
- **Each AI shortcut has its own icon.** In the left menu's AI group, *Ask your workspace*, *Weekly digest*, *Diagram from a screenshot* and *Draw from a description* now show a search, document, diagram and pencil icon, each with a cyan sparkle in the corner (cool against the warm tile) so they still read as AI.
- **AI follow-ups.** *Structure with AI* now offers Outline, RFC, Meeting summary and Table, and can then draw the result as a Mermaid note or as a new Sketch board (simple boxes and arrows). *Rewrite as SBI* also offers Radical Candor and a Review draft. *Prepare an update* on My leader and Skip-level pages opens the weekly digest as a status update; the digest refuses to write when the period has no activity, adds an optional *Next week's opportunities* section, and the Home tile suggests it at the end of the week. In *Classify with AI*, a task that lands in Delegate can be added as a new task for a team member of your choice (names are never sent to the model). The left menu has an **AI** group with Ask your workspace, Weekly digest and Diagram from a screenshot, or a *Set up AI* link until a provider is connected. Nothing is replaced: every result is previewed and added as something new.
- **Grouped, collapsible sidebar.** The left menu is now Home, then *Workspace* (Agenda, Planning, To-dos, Notes), *AI* (shortcuts, shown when AI is on), *Insights* (Analytics), *Utilities* (Document, Sketch, Time, ER diagram, JSON / YAML, Others), *People* (Teams, and the open team's pages) and *Account* (Profile, Settings). People and Account start folded. Click a group title to fold or open it; the choice is remembered on this device, and the group holding the current page always stays open. *Others* opens the remaining developer tools (encode, hash, text, codegen). Routes and data are unchanged.
- **Custom AI gateway and one request engine for every AI provider.** Settings → AI Assistant has a new provider, *Custom gateway*, for routers and proxies such as OmniRoute, LiteLLM, Ollama or a company gateway. You set the address, model and (optional) key, choose the **API format** it speaks (OpenAI Chat Completions, OpenAI Responses, Anthropic Messages or Google Gemini) and, under *Advanced*, the auth header, how the key is written (or no header), extra headers and the request path. The path may carry a `?query` and the placeholders `{model}` and `{apiKey}`, so gateways that need an API version in the address work. A *Start from a template* list, by API format (OpenAI-compatible, OpenAI Responses, Anthropic, OpenAI, Gemini), fills the form, and every provider choice now shows an info box: address, format, authentication, what is sent and the limits. Anthropic, OpenAI and Gemini now run through the same engine as presets, so they gain the desktop request path, diagnostics and policy checks. *Test connection* offers copyable **diagnostic details** with the API key masked everywhere. Existing provider settings load exactly as before; every new field is optional and older settings are never rewritten. A build that predates the gateway keeps the gateway's URL, model and key but does not recognise the provider choice, so after opening the workspace in an older version you re-select *Custom gateway* once; notes and tasks are never affected. The *No auth header* choice is likewise not known to an older build, which would send the key as a header instead.
- **AI compatibility (this version).** Formats: OpenAI Chat Completions, OpenAI Responses, Anthropic Messages, Google Gemini. Abilities: text in, text out for Ask AI, Extract tasks, Visualize, Challenge my idea, Break down and the feedback rewrite. Limits: images only for Diagram from a screenshot, streaming only for Weekly digest and Ask your workspace, no files or tool calls; replies capped at 4,000 tokens; 120-second timeout and about 4 MB reply cap on desktop; redirects refused; plain `http://` only for localhost and private networks. Full reference: [docs/AI-INTEGRATION.md](docs/AI-INTEGRATION.md).
- **AI foundation.** Several connections with *Feature routing* (Settings → AI Assistant): choose which connection serves notes and tasks and which serves people data (1:1, feedback, a person's own tasks and goals), with a *JSON replies* check in Test connection. People data only goes to connections you allow (a model on this computer is allowed by default); Ask AI on a person's task or goal counts as people data. Prompts are now internal, versioned and tested; they are never shown, and the old free-text boxes are gone (stored instructions are kept under *Previous instructions* and still applied as a short, constrained focus note). A shared result panel (Extract tasks) and *what was read / what was sent* chips (Extract tasks and Ask AI). **Ask AI** no longer shows a machine-written "You" message; it has a *Focus* choice (Plan / Risks / First 15 minutes) and also receives the task's list, due date and priority. **Extract tasks** now knows today's date and your lists, suggests a list and a due date per task, and is reachable from the slash menu (`/extract`), the ✨ menu on a selection, and ⌘K. New policy flags `features.aiPeople` and `features.aiFocusNote`. Existing settings load unchanged; nothing is rewritten or removed. Going back to an older version: extra connections, routing and the default's metadata are kept (Cadence stores a default API format as a marker when no other setting exists); notes and tasks are never affected. Changing a connection's provider or address clears its people-data permission, and re-running *Extract tasks* never offers tasks you already added.
- **Four new AI features.** *Visualize* turns the selected text (or the note) into a Mermaid flowchart, sequence or state diagram: it is drawn for you to review, its syntax is checked with Mermaid's own parser (one repair attempt), and *Insert diagram* adds it as a new block after your selection. *Challenge my idea* lists assumptions, risks, alternatives and open questions and adds them as a separate block at the end of the note. *Break down* (list button on a task) splits a task into steps you can edit and adds them as a checklist in the task's details or as new tasks in the same list. *Rewrite as SBI* (✨ menu on selected text in a person's feedback item) restates feedback as Situation, Behavior and Impact using only what you wrote; it is people data, so it only goes to connections you allowed and is off when `features.aiPeople` is off. Nothing is written until you press the button; each change is one undo step (⌘Z), and if the note changed while a dialog was open, nothing is overwritten (a diagram or challenge goes to the end of the note, an SBI rewrite replaces nothing and can be copied). A reply cut off at the token limit is never applied. Before an AI result changes a note, a restore point (*Before AI change*) is saved in its version history; on the To-dos page *Break down* (checklist) and *Save to task* show an **Undo** button; every result has **Copy**. The feedback rewrite lets you untick elements, refuses a selection longer than what was sent, and refuses a selection that contains images, lists or tables. No data-format change.
- **Nine more AI features, plus streaming, images and search by meaning.** *Classify with AI* (Planning matrix) suggests important / urgent for unsorted tasks; you keep the rows you want and can **Undo**. *Structure with AI* (Tools → Document) makes a tidy copy as a new tab; *Mock data with AI* (Tools → JSON / YAML) invents up to 50 records shaped like your sample as a new tab; *Design with AI* (Tools → ER diagram) only adds tables, columns and relations you tick. *Convert to Mermaid* (Tools → Sketch) reads the labels and arrows of a sketch on your computer and adds a Mermaid diagram as a new note. *Diagram from a screenshot* (⌘K, Tools) turns a picture into Mermaid or an HTML mock-up (cleaned, shown in a frame without scripts) as a new note; it needs a connection confirmed with *Check images*. *Weekly digest* (⌘K, Home) writes a retrospective or a status update from titles and counts and streams in as it is written; note text is sent only for notes you tick; locked notes and people records are never read. *Prepare a 1:1* (a person's 1:1 area) suggests follow-ups, open goals, feedback and questions from that person's records without their name, as one new note item; it is people data. *Ask your workspace* (⌘K) answers from the best-matching excerpts of your notes and tasks (found on your computer) with [n] citations that link to the sources; *Include people records* is opt-in and sends them as people data. Connections gained *Check images*, *Check live replies* and an optional *Embedding model* (re-orders matches by meaning in Ask your workspace; the question and up to 24 excerpts go to that connection's embeddings endpoint; Anthropic has none). The engine streams replies on all four API formats (a connection that cannot stream still works). Nothing is written until you press the button; created content is a new note, tab or item, never a replacement. No data-format change: the new optional field `embeddingModel` is read and written only where present.
- **AI review hardening.** *Exports no longer contain AI keys:* JSON, portable ZIP and full backup folders leave out API keys and extra connection headers, and restoring keeps the keys already on this device (only for the same provider and address). Connection entries a version cannot read (an unknown provider, more than 20, a duplicate id) are kept aside and written back instead of being dropped on the next save. Replies are read more strictly: a reply that starts like JSON but is cut off is rejected instead of being half-used; impossible due dates (such as 31 February) are dropped instead of saved as another day; a list of tasks is capped at 50; invisible characters no longer count as text; refusals and blocked prompts are explained ("declined to answer", "blocked (SAFETY)") instead of "empty response"; header values must be plain visible ASCII; the desktop gateway rejects a reused request id, bodies over 8 million characters and cancels running requests when the window closes; the web build stops reading a reply over 4 million characters. Ask AI on a person's task or goal is offered only when the organization allows AI on people data, shows a *People data* chip, offers *Open AI settings* when blocked, and has a Stop button from the first request. *Save to task* and *Break down* use the task as it is now (not as it was when the dialog opened) and tell you when saving did not happen instead of reporting success; Extract tasks does the same, falls back to the first list that is not archived, and does not add from a cut-off reply. A connection the JSON check found unreliable can be allowed for JSON tasks with *Use for JSON tasks anyway*. *Test connection* results disappear when the form is edited; light-theme colors, reduced motion, copy feedback and several labels were fixed; *Open AI settings* now expands the AI card in the desktop app.
- **AI compatibility (foundation).** Structured (JSON) replies are requested with OpenAI Chat `response_format`, OpenAI Responses `text.format` and Gemini `responseMimeType`; Anthropic has no schema-less JSON mode, so its replies are validated by Cadence. Streaming and image input are not part of this version. Reference: [docs/AI-INTEGRATION.md](docs/AI-INTEGRATION.md).
- **Hardening after an independent code review.** Desktop AI requests use Electron's network stack (`net.fetch`), so the system proxy and the OS certificate store apply on corporate networks (checked in Electron 41: abort and `redirect: 'error'` work). The window's content-security policy no longer lists the AI hosts, so a request cannot bypass the main-process policy checks. The web path now also refuses redirects and times out after 120 seconds. Changing the provider in Settings no longer carries the previous provider's key and model to the new one (it used to be possible to send an OpenAI key to a gateway). *— Disabled —* can now actually be saved. *Remove* also clears gateway settings left over after switching to a hosted provider (they can hold tokens in headers). A reply that is valid JSON but not what was expected (`null`, a list, parts-style `content`) is reported as an AI error with diagnostics instead of a raw script error. Header names that differ only in case are flagged. Short flag values such as `true` are no longer masked in diagnostics, while tokens in extra headers are masked in the visible message too.
- **Updated default models after checking each provider's published information.** Anthropic: `claude-sonnet-5-5` (was `claude-3-5-sonnet-latest`). OpenAI: `gpt-5.4-mini` (was `gpt-4o-mini`, which OpenAI has announced it will shut down on 2027-01-14). Gemini: `gemini-3.8-flash` (was `gemini-2.0-flash`, which Google shut down on 2026-06-01). A model you already chose is never changed. OpenAI requests now send `max_completion_tokens`, because OpenAI deprecated `max_tokens` and its reasoning models reject it; a custom gateway can pick either under *Advanced → Token limit field*. The Gemini system instruction no longer carries a role, matching Google's examples, and a reply that ran out of tokens before writing anything now says so instead of "empty response".
- **Organization policy: `features.aiAllowedHosts`.** An optional list of hosts AI requests may go to (`*.suffix` matches subdomains; bare host names only, the port is ignored). When the key is present it always restricts: a list with no valid entry allows nothing, so a typo cannot switch the restriction off. Enforced in the desktop main process for every AI request. See [docs/ENTERPRISE.md](docs/ENTERPRISE.md).
- **Fixed:** *Remove* and *— Disabled —* in the AI settings now actually clear the selected provider (it used to stay selected after its key was removed).
- **Renamed** the AI assistant's *Save to notes* button to *Save to task*, which is what it does.
- **Tools → Document is now multi-document.** Tabs like JSON / YAML: add, rename (double-click or F2), switch with the arrow keys, close with a confirmation when there is content. Your existing single document becomes the first tab; the old field is never rewritten or removed, and a document an older version edited afterwards comes back as a "Document (from older version)" tab.
- **Move to Notes** for any Tools tab (Document and JSON / YAML). Choose a list or no list; the note is created and the tab removed in one step. JSON / YAML content becomes a code block.
- **Save to a file with ⇧⌘S** on both Tools pages, like Notes. The extension you type in the save window decides the format (Document: md / txt / html).
- **Notes ⇄ files.** Open `.md`, `.txt` or `.html` files (or drop them on the Notes page) as new notes, and save a note as `.md`, `.txt` or `.html`.
- **Nested note lists** with sub-lists, derived archive, safe delete and a yellow gradient folder icon for lists.
- **Notes ⌘S saves now; ⇧⌘S saves to a file.** Typing is written every 30 seconds, structural changes within ~300 ms, and note switches, blur, lock and quit write immediately.
- **Strikethrough moved to ⇧⌘X** in rich-text editors so ⇧⌘S can save to a file.
- **Choose how many backups to keep** (Settings → Data & backup, desktop). Daily backup folders: newest 3 / 7 / 14 / 30 (default 30). In-app snapshots: newest 10 / 20 / 30 / 50 (default 50). Lowering a value shows exactly how many older backups will be deleted and does nothing until you confirm; cancelling changes nothing. Raising a value deletes nothing. The newest backup is always kept. The choice is stored per account on this computer, so existing installs behave exactly as before until you change it.

- **Account recovery codes.** Optional MetaMask-style codes for resetting your account password on this device without losing encrypted data. Generate at sign-up (welcome tour) or in Settings; envelope is saved only after you confirm you stored the codes. `/recover` for forgotten passwords. Existing accounts without codes are unchanged.
- **Portable ZIP backup.** Cross-platform export/import with workspace JSON and image sidecars. Primary backup on web/mobile; desktop also offers full backup folders (with note version history). Legacy JSON and folder imports still work.
- **In-app user guide.** New `/guide` route (Settings → About, ⌘K, Welcome tour, Electron Help menu) renders `docs/USER-GUIDE.md`.
- **Notes sidebar collapse.** Hide the note list on desktop for a full-width editor; preference saved per account.
- **Note version history** (desktop). Browse and restore prior revisions; stored in full backup folders.

- **Stay signed in.** New per-user setting wraps the data-encryption key with
  Electron's `safeStorage` (macOS Keychain / Windows DPAPI / Linux libsecret)
  so the app no longer asks for the account password on every launch. PIN
  protection still gates the workspace as before. Logout always purges the
  cached key. Linux without libsecret refuses to cache rather than fall back
  to a hardcoded-obfuscation key — same security promise on every platform.
- **Quick-add FAB.** Floating "+" action in the bottom-right opens a small
  menu for adding a task or a note from anywhere in the app, with dialogs
  that respect the active list / note encryption settings.
- **`+` next to each Todo list title** as the primary "add task" affordance,
  in addition to the global FAB.
- **In-app toast notifications** (`src/components/ui/Toast.tsx`) replacing the
  old `window.alert()` modals. Non-blocking, theme-aware, with auto-dismiss
  + manual close + `aria-live` for screen readers.
- **CHANGELOG.md** (this file) and a top-level **LICENSE** file (MIT) to make
  the license grant explicit alongside the README badge.

### Fixed (data safety)

- **Last keystrokes in JSON / YAML.** The editor's 150 ms buffer was only drained when a tab closed; ⌘S, switching windows and quitting could miss the last characters. It now drains on every flush.
- **Saving the very last edit.** A flush right after typing (quit, lock, ⌘S) could write a stale snapshot and leave the edit unsaved for up to 30 s. The workspace now updates synchronously.
- **Images in Document tabs** are protected from attachment cleanup, in the app and in the desktop main process.
- **Older versions on the same machine.** Notes, todos and items an older version wrote to the main data file are no longer replaced by older copies kept in the monthly files, in normal reads, backup restores and rollback.
- **Older versions that do not know notes** can no longer wipe notes silently: a note count dropping to zero blocks saving and offers a restore, and sync refuses a remote copy without a notes list.
- **Deleting an archived list** keeps its notes and sub-lists archived instead of bringing them back to the active view.
- **Importing a file** reports an error instead of "Note imported" when the workspace is write-protected.
- **Saving a note to a file** refuses instead of overwriting a file named `<your file>.tmp` next to it.
- **Shift+⌘S no longer strikes through the selection** in the editor before saving.

### Changed

- **Backup & recovery standard.** `docs/BACKUP-RECOVERY-STANDARD.md` now defines ten rules (safety copy before any replace, earlier keys stay usable, incomplete backups say so and never prune, and more). Static guards in `electron/backupRecoveryStandard.test.ts` fail when a future change removes one.
- **Safety copies are no longer pushed out by routine snapshots.** The copies taken right before an import, restore, password change or account recovery now have their own quota (newest 50) instead of sharing the rolling snapshot list with the constant pre-save snapshots, which used to evict them after a few hours of editing. Nothing is deleted by this change.
- **Every page in the left menu now fills the window**, like Notes, instead of sitting in a centred column on maximised or wide windows.
- **Daily backup folders are counted, not dated.** The folder keeps the newest N *complete* daily folders instead of everything from the last 30 calendar days, so a computer that was off for a week never ends up with a single backup. Damaged or half-written folders, and folders dated in the future (a wrong clock), are neither counted nor deleted, and other accounts' folders in the same directory are never touched. Restoring a snapshot can no longer lose its own images because the safety copy taken first pruned it.
- **Settings reorganised.** Cards are now grouped into five named sections:
  Account & security · Data & backup · Sync · Integrations · About. The
  "Appearance" card was removed (theme toggle already lives in the top bar).
  Each group has a small eyebrow heading + short description.
- **Notes pane fills the route shell.** Replaces `min-height: calc(100vh − 120px)`
  with a proper `height: 100%` chain so the panel sits flush top-to-bottom
  instead of floating above empty canvas.
- **Todo row redesign.** Chips reordered (Group · Priority · Status · Schedule),
  title clamps to 2 lines and expands on click, edit mode is now a single
  Markdown editor on double-click instead of an "Add details" detour.
- **Help menu links** in the desktop app now point at
  `github.com/sercancelenk/cadence` instead of the stale pre-rename URL.
- **App ID** is now `com.cadence.app` (matches the new product name). Users
  of the pre-rename `com.leeadman.app` build need a one-time manual download
  of the new DMG; the data-migration code copies their workspace across
  automatically on first launch.

### Fixed

- **Display name no longer reset on restart.** `normalizeData()` now reads
  the `profile` object back from disk via `parseProfile()` — regression
  introduced when the profile model was added in a previous build.

### Security

- The OS-keychain key cache validates the loaded key against the actual
  data file on resume; a stale cache (e.g. password rotated on another
  device) silently deletes itself and the user falls back to re-auth
  rather than seeing a corrupt-looking workspace.
- Toast and dialog content uses theme variables only — no `dangerouslySetInnerHTML`
  added beyond the existing QR-SVG render.

---

Older changes (pre-public release) live in the Git history and were not
backfilled into a changelog file. See `git log --oneline` if you need
the full audit trail.
