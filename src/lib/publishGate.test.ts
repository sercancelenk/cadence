import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';

type Job = { name: string; status: string; conclusion: string | null };
const { decide, waitForGate } = createRequire(import.meta.url)('../../scripts/ci/publish-gate.cjs') as {
  decide: (jobs: Job[]) => 'publish' | 'wait';
  waitForGate: (options: {
    env: Record<string, string | undefined>;
    fetchJobs: () => Promise<Job[]>;
    sleep?: (ms: number) => Promise<void>;
    log?: (line: string) => void;
    limitMs?: number;
  }) => Promise<void>;
};

const done = (name: string, conclusion = 'success'): Job => ({ name, status: 'completed', conclusion });
const running = (name: string): Job => ({ name, status: 'in_progress', conclusion: null });
const green = [done('ci / test'), done('ci / e2e'), done('ci / desktop', 'skipped'), done('CI gate passed')];

const setup = () => ({
  env: { CADENCE_RELEASE_TOKEN: 'token', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '1' } as Record<string, string | undefined>,
  sleep: vi.fn(async () => {}),
  log: vi.fn(),
});

describe('decide', () => {
  it('publishes only when the gate is green', () => {
    expect(decide(green)).toBe('publish');
    expect(decide(green.slice(0, 3))).toBe('wait');
  });

  it('waits while the gate is missing or running', () => {
    expect(decide([])).toBe('wait');
    expect(decide([done('ci / test'), running('ci / e2e')])).toBe('wait');
    expect(decide([done('ci / test'), running('CI gate passed')])).toBe('wait');
  });

  it.each(['failure', 'cancelled', 'timed_out', 'action_required'])('stops as soon as a CI job ends with %s', (end) => {
    expect(() => decide([done('ci / test', end), running('ci / e2e')])).toThrow(/Nothing was uploaded/);
  });

  it.each(['failure', 'cancelled', 'skipped', 'neutral'])('stops when the gate itself ends with %s', (end) => {
    expect(() => decide([done('CI gate passed', end)])).toThrow(/Nothing was uploaded/);
  });
});

describe('waitForGate', () => {
  it('hands over the upload token only after the gate', async () => {
    const o = setup();
    const answers = [[running('ci / test')], [done('ci / test'), running('CI gate passed')], green];
    const fetchJobs = vi.fn(async () => {
      expect(o.env.GH_TOKEN).toBeUndefined();
      return answers.shift()!;
    });
    await waitForGate({ ...o, fetchJobs });
    expect(fetchJobs).toHaveBeenCalledTimes(3);
    expect(o.env.GH_TOKEN).toBe('token');
  });

  it('keeps the token back when a CI job failed', async () => {
    const o = setup();
    await expect(waitForGate({ ...o, fetchJobs: async () => [done('ci / test', 'failure')] })).rejects.toThrow('ci / test');
    expect(o.env.GH_TOKEN).toBeUndefined();
  });

  it('asks again when GitHub does not answer, and gives up without publishing', async () => {
    const o = setup();
    const fetchJobs = vi.fn<() => Promise<Job[]>>().mockRejectedValueOnce(new Error('502')).mockResolvedValue(green);
    await waitForGate({ ...o, fetchJobs });
    expect(o.env.GH_TOKEN).toBe('token');

    const down = setup();
    const never = async () => Promise.reject(new Error('502'));
    await expect(waitForGate({ ...down, fetchJobs: never, limitMs: 60_000 })).rejects.toThrow(/no green gate/);
    expect(down.env.GH_TOKEN).toBeUndefined();
  });

  it('refuses to run outside the release workflow', async () => {
    await expect(waitForGate({ ...setup(), env: {}, fetchJobs: async () => green })).rejects.toThrow(/only runs inside/);
  });
});

describe('release.yml', () => {
  const workflow = readFileSync('.github/workflows/release.yml', 'utf8').replace(/^\s*#.*$/gm, '');
  const job = (name: string) => workflow.split(new RegExp(`^  ${name}:$`, 'm'))[1].split(/^ {2}\w+:$/m)[0];

  it('the gate the hook looks for needs the whole CI workflow', () => {
    expect(job('ci')).toContain('uses: ./.github/workflows/ci.yml');
    expect(job('gate')).toMatch(/name: CI gate passed\n\s+needs: ci\n/);
    expect(job('gate')).not.toContain('if:');
  });

  it('ships macOS only, and the Apple certificate goes to the Mac job alone', () => {
    expect(workflow).not.toMatch(/windows-|electron-builder --win/);
    expect(workflow.split('secrets.CSC_LINK')).toHaveLength(2);
    expect(job('mac')).toContain('secrets.CSC_LINK');
  });

  it('builds first, uploads nothing, and publishes only what was checked, after the gate, with no token of its own', () => {
    const steps = job('mac').split('- name: ').slice(1);
    const at = (text: string) => steps.findIndex((step) => step.includes(text));
    const order = [at('release.mjs notes'), at('electron-builder --publish never'), at('release.mjs check release'), at('closed-doors.mjs'), at('release.mjs publish release')];
    expect(order.every((n, i) => n >= 0 && (i === 0 || n > order[i - 1]))).toBe(true);
    expect(workflow).not.toContain('--publish always');
    const publish = steps[order[4]];
    expect(publish).toContain('CADENCE_RELEASE_TOKEN:');
    expect(publish).not.toMatch(/\b(GH_TOKEN|GITHUB_TOKEN|GITHUB_RELEASE_TOKEN):/);
    // The channel is data for the shell too.
    expect(publish).not.toMatch(/run:.*\$\{\{/);
    expect(readFileSync('scripts/ci/release.mjs', 'utf8')).toMatch(/waitForGate\(\);\n\s+execFileSync\('gh'/);
  });
});
