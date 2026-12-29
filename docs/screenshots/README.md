# Pictures of the landing page and the README

One command takes them all, from the real desktop app, in the dark and the light theme:

```bash
npm run screenshots                       # on a Mac, or with a screen
xvfb-run -a npm run screenshots           # on a Linux machine without one
```

It builds the app, starts it in a throwaway data folder, imports a made-up workspace and writes `<name>-dark.webp`,
`<name>-light.webp` here and `landing/share.png` (the picture in link previews). It takes about a minute after the build. Look
at every picture before you commit it.

| Picture | What it shows |
|---|---|
| `notes` | Notes, all lists open, a note with an attached file, checkboxes and a table |
| `sticky` | The same note pinned to the desktop |
| `todos` | One list with a task and its sub-tasks |
| `planning` | Today focus and the boxes of Planning |
| `assistant` | Choosing what a connected assistant may see and change |

- **The people and texts are invented** (`scripts/generate-screenshot-demo.mjs`). Never use a real workspace.
- The window's clock stands still, so the dates are the same each time.
- `--only notes,todos` takes a few, `--out <folder>` writes somewhere else, `--no-build` uses the `dist/` that is there.
- When a page changes so much that the script stops, it leaves `cadence-screenshots-failed.png` in the temp folder.
- Taken on Linux, the three window buttons are drawn in, because there macOS does not draw them.
- If a picture changes its size, change `width` and `height` in `landing/index.html` too.

`npm run build:pages` copies this folder into the site.
