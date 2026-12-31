import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Duplex } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { toolList, registerTools } = require('./tools.cjs') as { toolList: () => { name: string }[]; registerTools: (s: unknown, h: () => unknown) => void };
const { serveMcp } = require('./mcpSession.cjs') as { serveMcp: (d: object) => void };
const { writeToolList } = require('./clientFile.cjs') as { writeToolList: (dir: string, tools: unknown[]) => void };

describe('the list of tools the helper names while Cadence is closed', () => {
  let dir: string;
  beforeEach(() => (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ctl-'))));
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('is the one the app gives', async () => {
    let out = '';
    const stream = new Duplex({ read() {}, write: (chunk, _e, done) => ((out += chunk), done()) });
    serveMcp({ stream, version: 'test', registerTools: (server: unknown) => registerTools(server, () => ({})) });
    stream.push('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
    await expect.poll(() => out.endsWith('\n')).toBe(true);
    expect(toolList()).toEqual(JSON.parse(out).result.tools);
    stream.destroy();
  });

  it('is written for this user only, again after an update, and never over a planted link', () => {
    const file = path.join(dir, 'tools.json');
    const elsewhere = path.join(dir, 'elsewhere');
    fs.writeFileSync(elsewhere, 'mine');
    fs.symlinkSync(elsewhere, `${file}.tmp`);
    writeToolList(dir, [{ name: 'a' }]);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ v: 1, tools: [{ name: 'a' }] });
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    const before = fs.statSync(file).ino;
    writeToolList(dir, [{ name: 'a' }]);
    expect(fs.statSync(file).ino).toBe(before);
    writeToolList(dir, toolList());
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).tools).toHaveLength(toolList().length);
    expect(fs.readFileSync(elsewhere, 'utf8')).toBe('mine');
  });
});
