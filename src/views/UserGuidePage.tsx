// docs/USER-GUIDE.md and docs/USER-GUIDE.tr.md are one guide in two languages: change both together.
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import guideEn from '../../docs/USER-GUIDE.md?raw';
import guideTr from '../../docs/USER-GUIDE.tr.md?raw';
import { isElectronApp } from '../lib/runtime';
import { README_URL, webGuideHref } from '../lib/webEdition';
import { t, uiLanguage } from '../lib/i18n';

const guideMd = uiLanguage === 'tr' ? guideTr : guideEn;

/** The guide links the README relatively (`../README.md`); the web app does not serve it, so point at GitHub. */
const WEB_LINKS: Components = {
  a: ({ href, children, node: _node, ...rest }) => {
    const target = webGuideHref(href);
    if (target && target.startsWith(README_URL)) {
      return (
        <a {...rest} href={target} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      );
    }
    return (
      <a {...rest} href={href}>
        {children}
      </a>
    );
  },
};

/** In-app user guide — docs/USER-GUIDE.md, or docs/USER-GUIDE.tr.md when the interface is Turkish. */
export function UserGuidePage() {
  return (
    <div className="page guide-page">
      <header className="page-head guide-page__head">
        <h1>{t('User guide')}</h1>
        <p className="muted">
          {t('Daily workflow, backups, and recovery codes — everything stays on your device unless you export a backup.')}
        </p>
      </header>
      <article className="guide-page__body markdown-body">
        <ReactMarkdown remarkPlugins={[remarkGfm]} components={isElectronApp() ? undefined : WEB_LINKS}>
          {guideMd}
        </ReactMarkdown>
      </article>
    </div>
  );
}
