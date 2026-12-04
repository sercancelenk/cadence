import { useAppVersion } from './useAppVersion';
import { formatAppVersion } from '../lib/appVersionLabel';
import { resolveAppProfileLabel } from '../lib/appProfileLabel';
import { useFeatures } from '../lib/features';

/**
 * App profile label and version label shown in the account menu and in the collapsed rail's Settings
 * tooltip. One place, so the two surfaces never disagree.
 */
export function useAppIdentity() {
  const { features, managed, source } = useFeatures();
  const profile = resolveAppProfileLabel(features, managed, source);
  const version = formatAppVersion(useAppVersion());
  // Friendly label up front, with the exact build string in the tooltip.
  const versionTooltip = version.isCalVer ? `${version.label} · build ${version.build} · ${version.raw}` : version.raw;
  return { profile, version, versionTooltip };
}
