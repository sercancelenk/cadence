import { vi } from 'vitest';

/**
 * How long a test waits for something that comes by itself. The suite uses every core, and beside a build or another
 * app a step that takes 50 ms alone can take seconds. A wait ends as soon as its condition holds, so a green run is no
 * slower; what never comes still fails, only later. `testTimeout` in vitest.config.ts is the same rule for a whole test.
 */
export const PATIENCE_MS = 15_000;

const waitFor = vi.waitFor;
vi.waitFor = (callback, options) =>
  waitFor(callback, typeof options === 'number' ? options : { timeout: PATIENCE_MS, ...options });
