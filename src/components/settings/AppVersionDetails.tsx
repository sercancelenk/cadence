import { formatAppVersion } from '../../lib/appVersionLabel';
import { t, tx } from '../../lib/i18n';

/** The body of Settings → About → Application version. A beta build says so and what its updates mean. */
export function AppVersionDetails({ appVersion, schemaVersion }: { appVersion: string; schemaVersion: number }) {
  const v = formatAppVersion(appVersion);
  return (
    <>
      <p>
        {tx('Installed release: <b>{label}</b>', { b: (c) => <strong>{c}</strong>, label: v.label })}
      </p>
      <p className="muted small">
        {v.build !== null ? <>{t('Build {build}', { build: v.build })} · </> : null}
        {v.raw ? <>{t('Version {version}', { version: v.raw })} · </> : null}
        {t('Data schema v{version}', { version: schemaVersion })}
      </p>
      {v.channel ? (
        <p className="small">
          {tx(
            'This is a <b>{channel}</b> build for testing. Updates offer you the next {channel} build and the next stable release. Export a backup before trying new things.',
            { b: (c) => <strong>{c}</strong>, channel: v.channel },
          )}
        </p>
      ) : null}
    </>
  );
}
