# Shell simplification (sidebar + top bar) — design and plan

Status: decisions agreed with the owner in conversation on 2026-12-05; the owner asked for it to be
built while away and will test locally afterwards. Not committed until the owner has tested.

## Intent

The sidebar has grown to five group headings and about fifteen rows; things are hard to find. Make
the sidebar a short flat list of the places used every day, move the rest to top-bar buttons, and give
the sidebar and the Notes list a rounded, floating "widget" look (reference: the WhatsApp desktop app).

## Decisions (owner)

Sidebar — flat list, no group headings, in this order:

1. Home
2. Agenda
3. Planning
4. To-dos (keeps its open-count badge and archived warning)
5. Notes (keeps its count badge)
6. Sketch
7. Document
8. JSON / YAML
9. Teams

Top bar — new icon buttons on the right, before Search and "+":

| Button | Behaviour |
|---|---|
| Utilities | Opens the tools page `/utilities/tools` directly (no dropdown). Time, ER diagram, encode, hash, text, codegen are reached from that page. |
| Analytics | Opens `/analytics` directly. |
| Games | Opens `/games` directly. Only when `features.games` is on. |
| AI | Dropdown menu with the AI tools that the sidebar lists today. Only when `features.ai` is on. When no provider is connected the menu holds the single "Set up AI" link to Settings. |

Look — sidebar as a rounded floating panel on a tinted window background; the selected row is a
filled pill; counts sit right-aligned; the Notes page's inner list uses the same panel language.

## Non-goals

- No route, data-model, persistence or command-palette change.
- No change to what the sidebar footer contains (account, theme, Archive, Settings, save status).
- No change to the lite mobile-web navigation's content (it keeps listing the `mobileWeb: true` items).
- No behaviour change in the Notes list: ordering, drag and drop, resize, collapse, lock icons, sort and
  the header actions stay exactly as they are. Restyle through CSS and class names only.

## Anti-goals

- Moving the clutter from the sidebar into the top bar: the new buttons are icon-only with tooltips
  and must never overflow or push Search / "+" off screen.
- Any edit that changes when or whether a note or to-do is saved.

## Constraints

- Minimum window is 880x560 (`electron/main.cjs:2499`); under 1000px the sidebar is an icon rail.
- `SIDEBAR_DESTINATIONS` in `src/components/sidebarDestinations.ts` is the single list the sidebar,
  the quick-access strip and breadcrumb matching derive from. Keep one list.
- Tooltips come from the global tooltip layer via `title`.
- Trust invariant: `AGENTS.md`, `.cursor/rules/zero-data-loss.mdc`. `TopBarHistoryNav` keeps its
  `flushPendingSave` hook untouched.

## Approaches considered

| Option | Trade-off | Outcome |
|---|---|---|
| Flat nine-row sidebar + four top-bar buttons | Rare tools are two clicks away; top bar gains four icons | **Chosen** by the owner |
| Keep groups, collapse Utilities/AI by default | Smallest change; headings and hidden rows remain | Rejected |
| One "Tools" sidebar row for every utility | Shortest sidebar; Sketch, Document and JSON/YAML (used daily) lose one-click access | Rejected by the owner |

## Design

### Destination registry

Each entry in `SIDEBAR_DESTINATIONS` gains `placement: 'sidebar' | 'topbar' | 'page'`:

- `sidebar`: home, agenda, planning, todos, notes, sketch, document, structured, teams.
- `topbar`: the tools hub (id `others`, shown as "Utilities"), analytics, games.
- `page`: time, erd (reached from the tools page; still matched for breadcrumbs and quick access).

The list order becomes the sidebar order above, followed by the top-bar and page entries.
`visibleDestinations` keeps its `mobileWeb` and `gamesEnabled` filters and gains an optional
`placement` filter.

### Sidebar

- Render the `sidebar` destinations as one flat list. Remove the group headings and their
  expand/collapse buttons. `useSidebarGroups` and its stored key
  `cadence.sidebar.collapsedGroups.v1:<userId>` are no longer read; the key is left in place, never
  deleted. Remove the hook only if nothing else uses it.
- The AI group and the Utilities group's remaining rows (Time, ER diagram, Others, Games) and the
  Insights group leave the sidebar.
- The collapsed icon rail and the phone drawer keep working with the shorter list.

### Top bar

- New `TopBarShortcuts` group inside `topbar__right`, before Search: Utilities, Analytics, Games, AI.
  Icon-only buttons using the existing `icon-btn` style, each with `title` and `aria-label`, and
  `aria-current="page"` when the current path belongs to it. They are router links (same navigation
  as the sidebar links), not custom navigation.
- AI is a menu button (`aria-haspopup="menu"`, `aria-expanded`), built on the same menu pattern the
  "+" quick-add menu or the account menu already uses. Items call `openAiTool(...)` exactly as the
  sidebar's `ToolItem` does today; labels and titles are reused verbatim.
- Hidden on the lite mobile-web layout: Utilities and Analytics (as their sidebar rows are today).
- Quick-access strip candidates: every destination except those with a permanent top-bar button
  (tools hub, analytics, games), so Time and ER diagram can still surface there when used often.
- Narrow widths: the quick-access strip gives up space first (fewer items, then none). The four
  buttons, Search and "+" stay visible with no horizontal overflow down to 880px.

### Look

- Window background takes a soft tint; the sidebar becomes an inset panel (about 8px margin,
  16-20px radius, subtle border/shadow) in both themes. The icon rail gets the same treatment.
- Rows: comfortable height, icon + label, right-aligned count; the active row is a filled accent pill
  with readable text (WCAG AA); hover and focus-visible states.
- Notes page inner list: same rounded panel, rows as rounded items, same active treatment. CSS and
  class names only.
- All colours through theme tokens with light and dark values; motion off under
  `prefers-reduced-motion`.

## Plan

Owner: frontend-expert, then code-review-expert. Tests first where behaviour changes.

1. Registry: add `placement`, reorder, extend `visibleDestinations`; update its tests.
2. Sidebar: flat list; remove groups, AI and moved rows; update `AppSidebar.test.tsx` (order of the
   nine rows; no group headings; no AI, Time, ER diagram, Others, Games, Analytics rows; badges kept;
   rail and drawer still render).
3. Top bar: `TopBarShortcuts` with tests — each button's target and `aria-current`; Games hidden when
   `features.games` is off; AI hidden when `features.ai` is off; AI menu items call `openAiTool` with
   the same ids as before; "Set up AI" when not connected; keyboard (Enter/Space opens, arrows move,
   Escape closes and returns focus); mobile-web hides Utilities and Analytics.
4. Quick access: candidates exclude the top-bar destinations; update `useQuickAccess.test.tsx`.
5. Look: sidebar panel, rows, Notes inner list (CSS/class names only).
6. E2E: at 1280 and 880 widths the top bar has no horizontal overflow and all buttons are visible;
   the nine sidebar links exist in order; `/utilities/tools`, `/analytics`, `/games` open from the
   top bar. Screenshots light and dark to `docs/reviews/2026-12-05-shell/`.
7. Docs: `docs/USER-GUIDE.md` navigation section.

Gates: `npm run typecheck`, `npx vitest run`, `npx vitest run electron/compat`, `npm run build:web`
then `npm run test:e2e`. The Notes flush-ordering tests (`NotesPage.flushOrdering.test.tsx`) must stay
green and unmodified.

## Review focus

1. A user who had a sidebar group collapsed, or a stale quick-access log naming a moved destination:
   nothing crashes, nothing is deleted, the strip shows only valid entries.
2. Deep links and breadcrumbs for Time, ER diagram and the tools pages still resolve.
3. The top bar at 880px with a long breadcrumb: buttons stay reachable, breadcrumb truncates.
4. Keyboard: Tab order through the top bar is sensible; the AI menu traps nothing and restores focus.
5. Notes list behaviour is byte-for-byte the same; only its look changed.
