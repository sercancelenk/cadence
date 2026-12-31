import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { closeDoors, isShippedCode, ownArguments } from './closedDoors.cjs';

const run = ({ shipped = true, isPackaged = true, argv = [] as string[], open = false, env = {} as NodeJS.ProcessEnv } = {}) => {
  const did: unknown[] = [];
  const left: NodeJS.ProcessEnv = { VITE_DEV_SERVER_URL: 'http://localhost:5173', HOME: '/home', ...env };
  closeDoors({
    app: { isPackaged, relaunch: ({ args }) => did.push(['again', args, { ...left }]) },
    shipped, argv, env: left, debuggerOpen: () => open, exit: (code) => did.push(['exit', code]),
  });
  return { did, env: left };
};

describe('switches another program could start Cadence with', () => {
  it('knows every way Chromium reads one, and leaves files, links and our own alone', () => {
    const own = ['--opened-for-agent', '--disable-gpu', 'cadence://note/1', '/tmp/a--b.md', '--', '--not-a-switch'];
    const argv = ['--remote-debugging-port=9', '-remote-debugging-pipe', '--Proxy-Server=x=y', ...own.slice(0, 4), '--js-flags=--x', ...own.slice(4)];
    expect(ownArguments(argv, 'darwin')).toEqual(own);
    expect(ownArguments(['/remote-debugging-port=9', 'C:\\a.md'], 'win32')).toEqual(['C:\\a.md']);
  });

  it('starts anew without them, once, before anything else has happened', () => {
    const first = run({ argv: ['--remote-debugging-port=9', '/tmp/a.md'] });
    expect(first.did).toEqual([['again', ['/tmp/a.md'], { HOME: '/home' }], ['exit', 0]]);
    expect(run({ argv: ['/tmp/a.md'] }).did).toEqual([]);
    const logs = run({ env: { ELECTRON_ENABLE_LOGGING: '1', ELECTRON_DISABLE_SANDBOX: '1' } });
    expect(logs.did).toEqual([['again', [], { HOME: '/home' }], ['exit', 0]]);
  });

  it('goes on as usual when nothing foreign is there: Finder, an update, a login, an assistant', () => {
    expect(run({ env: { SSLKEYLOGFILE: '/tmp/keys' } })).toEqual({ did: [], env: { HOME: '/home' } });
    for (const argv of [[], ['--opened-for-agent'], ['cadence://note/1']]) expect(run({ argv })).toEqual({ did: [], env: { HOME: '/home' } });
  });

  it('ends even when a new start fails: never on with the foreign switches', () => {
    const exits: number[] = [];
    const relaunch = () => {
      throw new Error('no helper');
    };
    expect(() => closeDoors({ app: { isPackaged: true, relaunch }, shipped: true, argv: ['--x'], env: {}, debuggerOpen: () => false, exit: (code) => exits.push(code) })).toThrow();
    expect(exits).toEqual([0]);
  });

  it('does not run under the name that would make it a development copy', () => {
    expect(run({ isPackaged: false }).did[0]).toEqual(['exit', 1]);
    expect(isShippedCode('/Applications/Cadence.app/Contents/Resources/app.asar/electron')).toBe(true);
    expect(isShippedCode('/home/me/cadence/electron')).toBe(false);
  });

  it('leaves development alone', () => {
    const dev = run({ shipped: false, isPackaged: false, argv: ['--remote-debugging-port=9'] });
    expect(dev.did).toEqual([]);
    expect(dev.env.VITE_DEV_SERVER_URL).toBeDefined();
  });

  it('lets the checks drive a copy whose debugger is switched on, never with a foreign page', () => {
    expect(run({ argv: ['--remote-debugging-port=0'], open: true })).toEqual({ did: [], env: { HOME: '/home' } });
  });

  it('is the first thing the main process does', () => {
    const main = readFileSync('electron/main.cjs', 'utf8');
    const requires = [...main.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]);
    expect(requires.slice(0, 2)).toEqual(['electron', './closedDoors.cjs']);
    expect(main.indexOf('closeDoors({ app })')).toBeLessThan(main.indexOf('process.env.'));
  });
});
