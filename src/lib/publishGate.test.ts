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
const green = [done('ci / test'), done('ci / e2e'), done('ci / desktop', 'skipped'), done('CI gate passed'), done('win')];

const setup = () => ({
  env: { CADENCE_RELEASE_TOKEN: 'token', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '1' } as Record<string, string | undefined>,
  sleep: vi.fn(async () => {}),
  log: vi.fn(),
});

describe('decide', () => {
  it('publishes only when the gate is green and Windows is through', () => {
    expect(decide(green)).toBe('publish');
    expect(decide([...green.slice(0, 4), running('win')])).toBe('wait');
    expect(decide(green.slice(0, 4))).toBe('wait');
  });

  it('waits while the gate is missing or running', () => {
    expect(decide([])).toBe('wait');
    expect(decide([done('ci / test'), running('ci / e2e')])).toBe('wait');
    expect(decide([done('ci / test'), done('win'), running('CI gate passed')])).toBe('wait');
  });

  it('a Windows job that failed does not hold the Mac release back', () => {
    expect(decide([...green.slice(0, 4), done('win', 'failure')])).toBe('publish');
  });

  it.each(['failure', 'cancelled', 'timed_out', 'action_required'])('stops as soon as a CI job ends with %s', (end) => {
    expect(() => decide([done('ci / test', end), running('ci / e2e')])).toThrow(/Nothing was uploaded/);
  });

  it.each(['failure', 'cancelled', 'skipped', 'neutral'])('stops when the gate itself ends with %s', (end) => {
    expect(() => decide([done('CI gate passed', end), done('win')])).toThrow(/Nothing was uploaded/);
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

  it('the gate the hook looks for needs the whole CI workflow, and Windows needs the gate', () => {
    expect(job('ci')).toContain('uses: ./.github/workflows/ci.yml');
    expect(job('gate')).toMatch(/name: CI gate passed\n\s+needs: ci\n/);
    expect(job('gate')).not.toContain('if:');
    expect(job('win')).toContain('needs: gate');
  });

  it('the Mac upload goes through the hook and gets no upload token of its own', () => {
    const upload = job('mac').split('- name: ').find((step) => step.includes('electron-builder --publish'))!;
    expect(upload).toContain('-c.afterSign=./scripts/ci/publish-gate.cjs');
    expect(upload).toContain('CADENCE_RELEASE_TOKEN:');
    expect(upload).not.toMatch(/\b(GH_TOKEN|GITHUB_TOKEN|GITHUB_RELEASE_TOKEN):/);
  });
});
