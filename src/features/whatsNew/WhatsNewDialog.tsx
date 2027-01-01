import MarkdownIt from 'markdown-it';
import { useMemo } from 'react';
import { AppModal } from '../../components/ui/AppModal';
import { IcSparkles } from '../../components/icons';
import { displayLocale, t, uiLanguage } from '../../lib/i18n';
import { WHATS_NEW_URL } from '../../lib/webEdition';
import type { ReleaseNote } from './releaseNotes';

/**
 * The notes as the website shows them (scripts/release-notes.mjs): no HTML (`html: false` turns every tag into text),
 * no images, only https links, opened in the user's browser (target=_blank reaches the desktop app's window-open
 * handler, which hands http(s) to the system). The dialog title is an h2 and each version an h3, so a note's `##`
 * becomes an h4.
 */
function markdown(): MarkdownIt {
  const md = new MarkdownIt({ html: false, linkify: false, typographer: false });
  md.validateLink = (url) => /^https:\/\//i.test(url);
  md.disable('image');
  for (const rule of ['heading_open', 'heading_close'] as const) {
    md.renderer.rules[rule] = (tokens, i, options, _env, self) => {
      tokens[i]!.tag = `h${Math.min(6, Number(tokens[i]!.tag.slice(1)) + 2)}`;
      return self.renderToken(tokens, i, options);
    };
  }
  md.renderer.rules.link_open = (tokens, i, options, _env, self) => {
    tokens[i]!.attrSet('target', '_blank');
    tokens[i]!.attrSet('rel', 'noopener noreferrer');
    return self.renderToken(tokens, i, options);
  };
  return md;
}

let shared: MarkdownIt | null = null;
/** HTML of a note's text. Exported for the tests. */
export function renderNote(body: string): string {
  shared ??= markdown();
  return shared.render(body);
}

function releasedOn(day: string | null): string | null {
  if (!day) return null;
  const date = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(displayLocale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date);
}

function NoteText({ note }: { note: ReleaseNote }) {
  const html = useMemo(() => renderNote(note.body), [note.body]);
  // The text is English whatever the interface language; markdown-it escaped every tag in it.
  return <div className="whats-new__text" lang="en" dangerouslySetInnerHTML={{ __html: html }} />;
}

function NoteMeta({ note }: { note: ReleaseNote }) {
  const day = releasedOn(note.released);
  if (note.beta) return <p className="whats-new__meta">{t('Beta')}</p>;
  return day ? <p className="whats-new__meta">{t('Released on {date}', { date: day })}</p> : null;
}

export type WhatsNewDialogProps = {
  notes: readonly ReleaseNote[];
  onClose: () => void;
};

/** What changed, newest first: the newest version open, the older ones folded under their version. */
export function WhatsNewDialog({ notes, onClose }: WhatsNewDialogProps) {
  const [newest, ...older] = notes;
  return (
    <AppModal
      title={t("What's new in Cadence")}
      icon={<IcSparkles size={18} />}
      onClose={onClose}
      size="lg"
      layout="flex"
      showCloseButton
      panelClassName="whats-new-dialog"
      bodyClassName="whats-new"
      footer={
        <div className="app-modal__actions whats-new__actions">
          <a className="whats-new__all" href={WHATS_NEW_URL} target="_blank" rel="noopener noreferrer">
            {t('All versions on the website')}
          </a>
          <button type="button" className="app-modal__btn-confirm" onClick={onClose}>
            {t('Close')}
          </button>
        </div>
      }
    >
      {uiLanguage !== 'en' ? <p className="whats-new__language">{t('Release notes are written in English.')}</p> : null}
      {newest ? (
        <section className="whats-new__version" aria-labelledby="whats-new-newest">
          <h3 id="whats-new-newest" className="whats-new__heading">
            {newest.version}
          </h3>
          <NoteMeta note={newest} />
          <NoteText note={newest} />
        </section>
      ) : (
        <p className="whats-new__empty">{t('There are no release notes in this version of Cadence.')}</p>
      )}
      {older.length > 0 ? (
        <div className="whats-new__older">
          <h3 className="whats-new__older-title">{t('Earlier versions')}</h3>
          {older.map((note) => (
            <details key={note.version} className="whats-new__fold">
              <summary className="whats-new__summary">{note.version}</summary>
              <NoteMeta note={note} />
              <NoteText note={note} />
            </details>
          ))}
        </div>
      ) : null}
    </AppModal>
  );
}
