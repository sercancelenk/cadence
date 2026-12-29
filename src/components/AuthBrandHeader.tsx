import { APP_NAME, brandIconUrl } from '../lib/appBranding';
import { isElectronApp } from '../lib/runtime';
import { t } from '../lib/i18n';

/**
 * The site's landing page, one folder above the app base ("/cadence/app/" -> "/cadence/"). Derived
 * from the base the bundle was built with, so no origin is hard-coded. Null when the app is served
 * at a site root or from a relative base (desktop), where there is no separate landing page.
 */
export function landingPageHref(appBase: string = import.meta.env.BASE_URL || '/'): string | null {
  if (!appBase.startsWith('/')) return null;
  const base = appBase.endsWith('/') ? appBase : `${appBase}/`;
  const parent = base.replace(/[^/]+\/$/, '');
  return parent && parent !== base ? parent : null;
}

/** Web only: the product name and logo above the sign-in card, with a way back to the landing page. */
export function AuthBrandHeader() {
  if (isElectronApp()) return null;
  const landing = landingPageHref();
  return (
    <header className="auth-brand">
      <img className="auth-brand__logo" src={brandIconUrl()} alt="" aria-hidden width={32} height={32} />
      <span className="auth-brand__name">{APP_NAME}</span>
      {landing ? (
        <a className="auth-brand__home" href={landing}>
          {t('{name} home page', { name: APP_NAME })}
        </a>
      ) : null}
    </header>
  );
}
