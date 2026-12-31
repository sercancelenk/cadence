# Release notes

One file per version, `v<version>.md`, in plain words for the people who use Cadence. It is the one source for two places:

- the **What's new** page of the website (`npm run build:pages`, through `scripts/release-notes.mjs`), newest on top;
- the description of the version's release on GitHub, without the first line.

The format:

- **The first line is `<!-- released: YYYY-MM-DD -->`**: the day the version was opened to everyone. GitHub does not show it. As long as
  it says `<!-- released: not yet -->`, the website leaves the version out.
- After it: Markdown. Short sections with `##`, lists, bold, and links to `https://` addresses. No `#` title (both places show the
  version) and no HTML (the website shows it as text).
- A beta may have a file too (`v2027.1.110-beta.1.md`), for its page on GitHub. The website never shows it.
- Everything for developers is in [CHANGELOG.md](../../CHANGELOG.md).

`src/releaseNotes.test.ts` checks every file.
