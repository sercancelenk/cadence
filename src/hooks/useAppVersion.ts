import { useEffect, useState } from 'react';
import pkg from '../../package.json';
import { isElectronApp } from '../lib/runtime';

/** The release version the web build was stamped with (`''` outside the web build and in the desktop app). */
export function webBuildVersion(): string {
  if (isElectronApp()) return '';
  return (import.meta.env.CADENCE_WEB_VERSION ?? '').trim();
}

/**
 * Installed app version — Electron IPC when available; on the web the version the build was stamped with;
 * otherwise package.json (dev server, unstamped builds).
 */
export function useAppVersion(): string {
  const [webVersion] = useState(webBuildVersion);
  const [version, setVersion] = useState(() => webVersion || pkg.version);

  useEffect(() => {
    if (webVersion) return;
    void (async () => {
      const v = await window.cadence?.getAppVersion?.();
      if (v) setVersion(v);
    })();
  }, [webVersion]);

  return version;
}
