import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { createHelperLink } = require('./helperLink.cjs');

describe.skipIf(process.platform === 'win32')('helper link', () => {
  let dir: string;
  let helper: string;
  let file: string;
  const make = () => createHelperLink({ file, helperPath: () => helper });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cad-link-'));
    helper = path.join(dir, 'one');
    file = path.join(dir, 'agent-access', 'cadence-agent');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('follows the app when it moves', () => {
    expect(make().refresh()).toBe(true);
    helper = path.join(dir, 'two');
    expect(make().refresh()).toBe(true);
    expect(fs.readlinkSync(file)).toBe(helper);
    expect(fs.readdirSync(path.dirname(file))).toEqual(['cadence-agent']);
  });

  it('replaces a file or a foreign link without writing through it', () => {
    const other = path.join(dir, 'other');
    fs.writeFileSync(other, 'keep');
    fs.mkdirSync(path.dirname(file));
    fs.symlinkSync(other, file);
    expect(make().refresh()).toBe(true);
    expect(fs.readFileSync(other, 'utf8')).toBe('keep');
    fs.rmSync(file);
    fs.writeFileSync(file, 'x');
    expect(make().refresh()).toBe(true);
    expect(fs.readlinkSync(file)).toBe(helper);
  });

  it('never points at a disk image or a temporary copy, and keeps the link it had', () => {
    expect(make().refresh()).toBe(true);
    const before = helper;
    for (const place of ['/Volumes/Cadence/Cadence.app/x', '/private/var/folders/a/AppTranslocation/b/Cadence.app/x']) {
      helper = place;
      expect(make().refresh()).toBe(false);
      expect(fs.readlinkSync(file)).toBe(before);
    }
  });

  it('says no when something it cannot replace is there', () => {
    fs.mkdirSync(path.join(file, 'folder'), { recursive: true });
    expect(make().refresh()).toBe(false);
    expect(fs.existsSync(path.join(file, 'folder'))).toBe(true);
  });
});
