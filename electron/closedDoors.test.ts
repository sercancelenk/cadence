import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { closeDoors, foreignSwitches } from './closedDoors.cjs';

const run = ({ isPackaged = true, argv = [] as string[], open = false } = {}) => {
  const removeSwitch = vi.fn();
  const env: NodeJS.ProcessEnv = { VITE_DEV_SERVER_URL: 'http://localhost:5173', HOME: '/home' };
  closeDoors({ app: { isPackaged, commandLine: { removeSwitch } }, argv, env, debuggerOpen: () => open });
  return { removed: removeSwitch.mock.calls.map(([name]) => name), env };
};

describe('switches another program could start Cadence with', () => {
  it('knows every way Chromium reads one, and leaves files, links and our own alone', () => {
    const argv = ['--remote-debugging-port=9', '-remote-debugging-pipe', '--Proxy-Server=x=y', '--opened-for-agent', '--disable-gpu', 'cadence://note/1', '/tmp/a--b.md', '--remote-debugging-port=10', '--', '--not-a-switch'];
    expect(foreignSwitches(argv, 'darwin')).toEqual(['remote-debugging-port', 'remote-debugging-pipe', 'proxy-server']);
    expect(foreignSwitches(['/remote-debugging-port=9', '/tmp'], 'win32')).toEqual(['remote-debugging-port', 'tmp']);
    expect(foreignSwitches([], 'darwin')).toEqual([]);
  });

  it('takes them away in the packaged app only, with the address of the development page', () => {
    const argv = ['--remote-debugging-port=9'];
    expect(run({ argv })).toEqual({ removed: ['remote-debugging-port'], env: { HOME: '/home' } });
    const dev = run({ argv, isPackaged: false });
    expect(dev.removed).toEqual([]);
    expect(dev.env.VITE_DEV_SERVER_URL).toBeDefined();
  });

  it('lets the checks drive a copy whose debugger is switched on, never with a foreign page', () => {
    expect(run({ argv: ['--remote-debugging-port=0'], open: true })).toEqual({ removed: [], env: { HOME: '/home' } });
  });

  it('is the first thing the main process does', () => {
    const main = readFileSync('electron/main.cjs', 'utf8');
    const requires = [...main.matchAll(/require\('([^']+)'\)/g)].map((m) => m[1]);
    expect(requires.slice(0, 2)).toEqual(['electron', './closedDoors.cjs']);
    expect(main.indexOf('closeDoors({ app })')).toBeLessThan(main.indexOf('process.env.'));
  });
});
