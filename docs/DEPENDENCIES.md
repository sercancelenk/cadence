# Dependencies

## Dependency overrides and deferred upgrades

The security update of 2026-12-19 (branch `chore/dependency-security-upgrades`) fixed the shipped-dependency
advisories that could be fixed without a semver-major bump. `npm audit --omit=dev` went from 28 findings
(1 critical, 18 high) to 10 (0 critical, 2 high). This section records what it left in place on purpose, so nobody
removes an override or takes a deferred upgrade without the check it needs.

Any upgrade that touches the editor or markdown stack (`@tiptap/*`, `prosemirror-*`, `markdown-it`, `linkify-it`,
`zeed-dom`) must keep `src/lib/richTextRoundTrip.golden.test.ts` green. Its corpus is frozen on the versions the
support floor shipped with; a failing case means existing notes open, save or export differently. Do not edit the
corpus to make it pass.

### Overrides (`package.json` → `overrides`)

| Override | Why | Remove when |
| --- | --- | --- |
| `prosemirror-view: ~1.42.9` | Every range on it is `^1.x` (`@tiptap/pm` asks for `^1.42.3`), so npm would install 1.44.x. 1.42.9 has the paste XSS fix (GHSA-c8x8-7fp4-3x9w, fixed in 1.42.3) and stops before 1.43.0, which moved mouse selection handling from the browser into the library; 1.43.1 to 1.44.4 are mostly fixes for regressions of that change (prosemirror-view CHANGELOG). | Someone takes prosemirror-view 1.43+ on its own branch: round-trip corpus green plus a manual pass over selection in the editor (click, drag, double/triple click, tables, code blocks, Safari). |
| `electron-updater` → `semver: 7.8.6` | electron-updater 6.8.12 declares `semver ~7.7.3`; 7.7.x has the range-parsing ReDoS GHSA-rfgr-cjwv-66j6 (fixed in 7.8.6). electron-updater's `out/` only calls version functions (`parse`, `valid`, `eq`, `gt`, `lt`, `lte`, `rcompare`, `prerelease`), none of the range functions. | An electron-updater release whose own `semver` range admits 7.8.6 or later. |
| `lodash-es@4.17.21 → 4.18.1` | chevrotain 11.0.3 (Mermaid's parser, through `@excalidraw/mermaid-to-excalidraw` → `@mermaid-js/parser` → `langium`) pins `lodash-es` to exactly 4.17.21, which has GHSA-r5fr-rjxr-66jc and GHSA-xxjr-mmjv-4gpg. The rest of the tree already used 4.18.1 before the update (`mermaid` → `dagre-d3-es`). | A chevrotain release (and a langium that takes it) that no longer pins 4.17.x. |
| `nanoid@4.0.2 → 5.1.16` | `@excalidraw/mermaid-to-excalidraw` pins 4.0.2, which has GHSA-mwcw-c2x4-8c55, GHSA-28wg-ghj8-5hjv, GHSA-2v37-7h3g-55p8 and GHSA-xwg4-73v4-xw9w, and there is no fixed 4.x. It calls only `nanoid()`, which 5 has unchanged. | A mermaid-to-excalidraw release that depends on a fixed nanoid. |
| `nanoid@3.3.3 → 3.3.20` | `@excalidraw/excalidraw` 0.18.1 pins `nanoid` to exactly 3.3.3, which has GHSA-mwcw-c2x4-8c55, GHSA-28wg-ghj8-5hjv, GHSA-2v37-7h3g-55p8 and GHSA-xwg4-73v4-xw9w. 3.3.20 stays on the same 3.x line. | An excalidraw release that depends on a fixed nanoid. |

**`npm ls` and the lodash-es override.** chevrotain's manifest still says `"lodash-es": "4.17.21"`, so `npm ls` can
list the 4.18.1 copy it gets as not matching (`invalid`). With npm 10.9.9, `npm ls --all` marks it `deduped` /
`overridden` and exits 0. It is harmless: the override is the reason for the mismatch, the copy is the one the mermaid
tree already ran with, and Mermaid's chevrotain parser gives the same results with it (parsing a valid and an invalid
`pie` diagram and an `info` diagram with `@mermaid-js/parser` produced identical output on the old and the new tree).

### React Router 7

`react-router-dom` 7.18.8 since 2026-12-31: there is no fixed 6. The app uses declarative routing only (`HashRouter` in Electron,
`BrowserRouter` in the PWA, `src/App.tsx`). Version 7 renders a navigation as a React transition; `useTransitions={false}` keeps it
immediate as before, so no page stays up, and can be typed into, after the address has changed.

### Deferred upgrades (need a semver-major bump or a downgrade)

These are the findings `npm audit --omit=dev` still reports, plus two related upgrades. Each needs its own branch.

- **Tiptap 3** (closes the `css-what` findings that come in through `zeed-dom` → `@tiptap/html`; npm offers
  `@tiptap/html@3.35.3`). Gate: the round-trip corpus must pass unchanged, including the prosemirror cases with
  non-default attributes (code block language and collapsed state, table spans and column widths, link attributes).
- **KaTeX through Mermaid 13** (GHSA-238p-pmpm-9mq7; katex 0.16.47 comes in through `mermaid` 11, npm offers
  `mermaid@13.0.0`). Mermaid source is stored as text (`src/lib/richTextCodeBlock.ts`), so a Mermaid major changes
  rendering, not stored data; check the editor's Mermaid preview. `@excalidraw/excalidraw` also depends on Mermaid
  through `@excalidraw/mermaid-to-excalidraw`.
- **`@excalidraw/excalidraw`** itself: reported because of Mermaid.
- **prosemirror-view 1.43+**: see the override above.

### Not covered by `npm audit --omit=dev`: the Electron runtime

`electron` is a devDependency (it is the build tool's runtime, packaged into the app by electron-builder), so
`--omit=dev` does not report it, although it is what users run. Look at it with `npm audit` and at
<https://releases.electronjs.org>: Electron supports its newest majors only, each for about half a year.

The security beta of 2026-12-31 went from 41.7.1 (15 advisories, unsupported since August) to 44. What it changed for us:

- **macOS 13 is the lowest** (docs/RELEASING.md, "The lowest macOS"), and Node 22.12 to install it.
- `npm install` no longer downloads the app; the first `electron` command does. `require('electron')` in plain Node would, too, so
  the unit tests name a folder that is not there (`vitest.config.ts`).
- Notifications go through macOS' newer interface (`UNNotification`), which needs a signed app.
- "Open" dialogs start in Downloads unless told otherwise; `electron/openDialogFolder.cjs` goes back to the last folder.
- The clipboard module changed; Cadence does not use it.
