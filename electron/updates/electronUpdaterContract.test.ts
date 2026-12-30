import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * betaChoice.cjs leans on how electron-updater reads its settings. Read from its source, so an upgrade that changes
 * any of it fails here before it reaches anyone (and `scripts/compat/update-check.mjs` runs the real thing).
 */
const require = createRequire(import.meta.url);
const out = path.dirname(require.resolve('electron-updater'));
const read = (f: string) => fs.readFileSync(path.join(out, f), 'utf8');
const oneLine = (s: string) => s.replace(/\s+/g, ' ');

describe('what electron-updater does that the beta choice relies on', () => {
  const updater = oneLine(read('AppUpdater.js'));
  const github = oneLine(read('providers/GitHubProvider.js'));

  it('never offers an older version unless allowDowngrade is on, and setting `channel` turns it on', () => {
    expect(updater).toContain('return this.allowDowngrade && isLatestVersionOlder;');
    expect(updater).toMatch(/set channel\(value\) \{.*this\._channel = value; this\.allowDowngrade = true;/);
  });

  it('starts with prereleases allowed only for a prerelease version', () => {
    expect(updater).toContain('this.allowPrerelease = hasPrereleaseComponents(currentVersion);');
  });

  it('keeps the parsed app-update.yml where the beta choice reads it, and takes new feed options', () => {
    expect(updater).toContain('this.configOnDisk = new lazy_val_1.Lazy(() => this.loadUpdateConfig());');
    expect(updater).toMatch(/setFeedURL\(options\) \{.*this\.clientPromise = Promise\.resolve\(provider\);/);
  });

  it('reads the channel file named by the feed options when prereleases are off', () => {
    expect(github).toContain('const result = this.updater.channel || this.options.channel;');
    expect(github).toContain('if (this.updater.allowPrerelease) {');
    expect(github).toContain('tag = await this.getLatestTagName(cancellationToken);');
  });
});
