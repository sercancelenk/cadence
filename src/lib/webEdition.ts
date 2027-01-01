/** Links the web build shows in place of desktop-only features. */

const REPO_BLOB = 'https://github.com/sercancelenk/cadence/blob/main';

export const PRIVACY_URL = `${REPO_BLOB}/PRIVACY.md`;
export const TERMS_URL = `${REPO_BLOB}/TERMS.md`;
export const README_URL = `${REPO_BLOB}/README.md`;
/** The website's list of every version, made from the same docs/release-notes files as the app's What's new. */
export const WHATS_NEW_URL = 'https://sercancelenk.github.io/cadence/whats-new/';

/**
 * The landing page's download section. The app is served one level below the landing page
 * (`/cadence/app/` under `/cadence/`), so it is derived from the app base instead of a fixed origin.
 */
export function desktopDownloadUrl(
  base: string = import.meta.env.BASE_URL || '/',
  location: string = typeof window !== 'undefined' ? window.location.href : 'http://localhost/',
): string {
  const appBase = new URL(base.endsWith('/') ? base : `${base}/`, location);
  return new URL('../#download', appBase).href;
}

/** Markdown in the repo links the README as `../README.md`, which is not served next to the web app. */
export function webGuideHref(href: string | undefined): string | undefined {
  if (!href) return href;
  if (/^(\.\.\/|\.\/|\/)?README\.md(#.*)?$/.test(href)) return href.replace(/^.*README\.md/, README_URL);
  return href;
}
