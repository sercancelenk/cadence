# Known minor issues

Accepted, low-severity findings that are not scheduled. None of them loses saved data. Add the date and where it was
found; remove an entry when it is fixed.

| # | Area | Issue | Since | Notes |
|---|---|---|---|---|
| K1 | Sketch | Unsaved edits are dropped without a warning when you move to another page inside the app. Switching to another sketch does warn. Closing the window does not warn in Electron: see K13. | before 2026.12 | The app uses `BrowserRouter` / `HashRouter`, which cannot block navigation (`useBlocker` needs a data router). A fix means either intercepting in-app navigation or keeping an unsaved draft across navigation. |
| K2 | Notes / Document | The hover "Copy content" button can cover the far right end of a very long first line. It disappears when the pointer leaves the content. | 2026-12-04 | Accepted by the owner. |
| K3 | Phone width (web/PWA) | Page titles are 28px (were 22px) since the page title has a single definition. | 2026-12-03 | Phone layout is out of scope for now. |
| K4 | Phone width (web/PWA) | Two save-status indicators with `role="status"` exist (top bar and closed drawer); a screen reader may announce a save twice. | 2026-12-03 | Proposed fix: render the drawer copy without `role="status"` on phone. |
| K5 | Account menu | In Safari (web only), clicking the avatar while focus is inside the open menu closes and reopens it. Electron (Chromium) is not affected. | 2026-12-03 | |
| K6 | Account menu / command palette | With the command palette open over an open account menu, one Escape closes both. | 2026-12-03 | |
| K7 | Tests (`electron/mainSavePath.test.ts`) | The file depends on test order: with `--sequence.shuffle` some seeds fail 1-4 tests (`still throttles a burst of ordinary edits` and three worker tests that expect a held request). Default order passes. | 2026-12-05 | `electron/main.cjs` is loaded once per file, so module state persists across tests (snapshot throttle maps, the persist-bridge singleton and its respawn cooldown). Read, not proven per failure. A fix needs a test-only reset hook in production code. Not a product defect. |
| K8 | Games | Touch input, a real screen reader and the felt difficulty of "Hard" Sudoku have not been tried. Pathway has no on-screen undo button for touch (Backspace or clicking an earlier cell undoes). | 2026-12-05 | |
| K9 | Games (minimum window 880x560) | The 2048 board and the Sudoku grid do not fit above the fold; the page scrolls to show the whole board. | 2026-12-05 | Seen in a real Electron window. |
| K10 | Welcome tour (minimum window 880x560) | In the recovery-codes step the codes list scrolls inside the scrolling card; the eighth code is visible only after scrolling the list. The continue button stays reachable. | 2026-12-05 | |
| K11 | Sketch | The console logs about 40 Content-Security-Policy errors: Excalidraw fonts from esm.sh are blocked by `font-src`. | before 2026-12-05 | **Planned for the next version.** Confirmed in the installed 2026.12.92-beta.1 (2026-12-06): 230 console errors in one pass; after typing text on the board all 7 `Excalifont` faces have status `error`, so hand-drawn text is drawn with a fallback font. The fonts are requested from the network (`esm.sh`), which a local-first app should not need. Fix direction (not designed yet): serve the Excalidraw fonts from the app bundle. |
| K12 | Break reminder | The card's `role="status"` element is inserted with its content already inside, which some screen readers do not announce. The card has only been exercised with a shortened test interval in a browser, never at the real 45-90 minute interval or in Electron. | 2026-12-05 | |
| K13 | Sketch / ER diagram / Profile (Electron) | With unsaved edits, closing the window is cancelled and nothing is shown: the window stays open with no question. Nothing is lost, but the close button looks broken. | v2026.7.75 (commit 6dccd2a) | **Planned for the next version.** The pages cancel `beforeunload` while dirty (`src/views/utilities/UtilitiesToolsSketchPage.tsx`, `UtilitiesToolsErdPage.tsx`, `src/views/ProfilePage.tsx`); `electron/main.cjs` has no `will-prevent-unload` handler, so Electron cancels the close silently instead of asking as a browser does. Measured 2026-12-06 in the installed 2026.12.92-beta.1 with automation attached, Sketch only: after `BrowserWindow.close()` the window was still open and visible 2.5 s later. Not checked: by hand without automation, the Cmd+Q path (it goes through the `before-quit` flush), ER diagram and Profile. Fix direction (not designed yet): ask "Discard unsaved changes?" from the main process and close only on confirm. |
| K14 | Sidebar (minimum window 880x560) | With the sidebar expanded, the ninth row (Teams) is below the fold; the list scrolls. The icon rail does not scroll at this size (scale 100%). | 2026-12-06 | Seen in the installed 2026.12.92-beta.1. Whether older versions behave the same was not checked. Minor. |

## Not verified yet

- The compact shell, top bar, sidebar footer and copy button in a packaged Electron window and on Windows.
- A real autosave failure while the Sketch board is fullscreen (checked with an injected banner only).
- Screen readers.
