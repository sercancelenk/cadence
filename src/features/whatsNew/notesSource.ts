import { candidateVersions, readReleaseNote, versionOfFileName, type ReleaseNote } from './releaseNotes';

/**
 * The release notes, bundled at build time from docs/release-notes, so they are there offline. Each file is its own
 * small chunk, loaded only when it is shown: the app's start does not grow with the number of releases, and a window
 * reads a few files at most (`candidateVersions`). README.md is not matched (`v*`).
 */
const FILES = import.meta.glob<string>('../../../docs/release-notes/v*.md', { query: '?raw', import: 'default' });

/** File name → loader, for the tests. */
export const RELEASE_NOTE_FILES: Readonly<Record<string, () => Promise<string>>> = Object.fromEntries(
  Object.entries(FILES).map(([path, load]) => [path.slice(path.lastIndexOf('/') + 1), load]),
);

const BY_VERSION = new Map<string, string>();
for (const name of Object.keys(RELEASE_NOTE_FILES)) {
  const version = versionOfFileName(name);
  if (version) BY_VERSION.set(version, name);
}

/** Every bundled version, from the file names. */
export function bundledVersions(): string[] {
  return [...BY_VERSION.keys()];
}

/** Reads these versions' notes. A file that cannot be loaded or has no format is left out, never an error. */
export async function loadNotes(versions: readonly string[]): Promise<ReleaseNote[]> {
  const loaded = await Promise.all(
    versions.map(async (version) => {
      const name = BY_VERSION.get(version);
      const load = name ? RELEASE_NOTE_FILES[name] : undefined;
      if (!name || !load) return null;
      try {
        return readReleaseNote(name, await load());
      } catch {
        return null;
      }
    }),
  );
  return loaded.filter((n): n is ReleaseNote => n !== null);
}

/** The notes worth reading for the window after an update, or for Settings > About. */
export function loadCandidates(running: string | null | undefined, seen: string | null, mode: 'update' | 'about') {
  return loadNotes(candidateVersions(running, seen, bundledVersions(), mode));
}
