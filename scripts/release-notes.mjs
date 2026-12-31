/**
 * The "What's new" page of the website, made from docs/release-notes/v<version>.md (format: the README there).
 * The same files are the notes on GitHub, so nothing is written twice.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import MarkdownIt from 'markdown-it';

export const RELEASES_PLACEHOLDER = '<!-- cadence:releases -->';

const FILE = /^v(\d{4})\.([1-9]\d?)\.([1-9]\d*)(-beta\.\d+)?\.md$/;
const FIRST_LINE = /^<!-- released: (\d{4}-\d{2}-\d{2}|not yet) -->$/;

function markdown() {
  // `html: false` turns every tag in the notes into text.
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  md.validateLink = (url) => /^https:\/\//i.test(url);
  md.disable('image');
  // The page has its own h1, and an h2 for each version.
  for (const rule of ['heading_open', 'heading_close']) {
    md.renderer.rules[rule] = (tokens, i, options, _env, self) => {
      tokens[i].tag = `h${Math.min(6, Number(tokens[i].tag.slice(1)) + 1)}`;
      return self.renderToken(tokens, i, options);
    };
  }
  return md;
}

/** One file, checked. Throws with the file's name when it does not have the format. */
export function parseReleaseNote(fileName, text) {
  const name = FILE.exec(fileName);
  if (!name) throw new Error(`docs/release-notes/${fileName}: the name must be v<version>.md`);
  const [first, ...rest] = text.replace(/\r\n/g, '\n').split('\n');
  const line = FIRST_LINE.exec(first.trim());
  if (!line) throw new Error(`docs/release-notes/${fileName}: the first line must be <!-- released: YYYY-MM-DD --> (or: not yet)`);
  const released = line[1] === 'not yet' ? null : line[1];
  if (released && new Date(`${released}T00:00:00Z`).toJSON()?.slice(0, 10) !== released) {
    throw new Error(`docs/release-notes/${fileName}: ${released} is not a day`);
  }
  const body = rest.join('\n').trim();
  if (!body) throw new Error(`docs/release-notes/${fileName}: there is no text`);
  if (/^# /m.test(body)) throw new Error(`docs/release-notes/${fileName}: no "# " title, both places show the version`);
  const order = name.slice(1, 4).map(Number);
  return { version: order.join('.') + (name[4] ?? ''), beta: !!name[4], order, released, body };
}

/** The versions for everyone, newest first: no betas, nothing that is not out yet. */
export function readReleaseNotes(dir) {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.md') && f !== 'README.md')
    .map((f) => parseReleaseNote(f, readFileSync(join(dir, f), 'utf8')))
    .filter((note) => note.released && !note.beta)
    .sort((a, b) => b.order[0] - a.order[0] || b.order[1] - a.order[1] || b.order[2] - a.order[2]);
}

export function renderReleaseNotes(notes) {
  const md = markdown();
  const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return notes
    .map(
      (note, i) => `<article class="release" id="v${note.version}">
<header>
<h2>${note.version}</h2>
<p class="quiet"><time datetime="${note.released}">${day.format(new Date(`${note.released}T00:00:00Z`))}</time>${i === 0 ? ', the newest version' : ''}</p>
</header>
<div class="release__text">
${md.render(note.body).trim()}
</div>
</article>`,
    )
    .join('\n');
}

/** The finished page. Throws rather than publish one without versions. */
export function buildWhatsNew(template, notes) {
  if (template.split(RELEASES_PLACEHOLDER).length !== 2) throw new Error(`landing/whats-new/index.html must hold ${RELEASES_PLACEHOLDER} once.`);
  if (!notes.length) throw new Error('docs/release-notes has no released version.');
  const html = renderReleaseNotes(notes);
  return template.replace(RELEASES_PLACEHOLDER, () => html);
}
