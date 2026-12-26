import { configDefaults, defineConfig } from 'vitest/config';
import nodeTestFiles from './src/test/nodeTestFiles.json';

const allTests = ['src/**/*.test.{ts,tsx}', 'electron/**/*.test.{ts,cjs}'];
const setupFiles = ['src/test/setupHostedProviders.ts'];

export default defineConfig({
  test: {
    // Every test file runs in exactly one of two projects: the `node` list, or `dom` for all the rest.
    // New files land in `dom`, so nothing can fall between them.
    projects: [
      {
        extends: true,
        test: {
          name: 'dom',
          // jsdom gives us Web Crypto + Blob + TextEncoder/Decoder which the
          // snapshot crypto layer relies on. Node's `globalThis.crypto.subtle`
          // is also fine in Node 19+, but jsdom keeps behaviour identical to
          // what we ship in the browser bundle.
          environment: 'jsdom',
          setupFiles,
          include: allTests,
          exclude: [...configDefaults.exclude, ...nodeTestFiles],
        },
      },
      {
        extends: true,
        test: {
          // Files that were measured to read no browser global at all. Building a jsdom window for each
          // of them took about a second per file. `forbidBrowserGlobals` keeps the list honest: the
          // moment one of them, or code it calls, looks for `window` and the like, it fails and says so.
          name: 'node',
          environment: 'node',
          setupFiles: ['src/test/forbidBrowserGlobals.ts', ...setupFiles],
          include: nodeTestFiles,
        },
      },
    ],
    // Vitest defaults already isolate workers; we only need to ensure
    // jsdom is available where snapshot crypto uses CompressionStream
    // (which jsdom polyfills via Node's web streams).
    globals: false,
    coverage: {
      provider: 'v8',
      include: ['src/lib/**', 'src/core/**'],
      exclude: [
        '**/*.test.*',
        // Frozen on-disk workspaces written by past versions; data, not code.
        '**/__fixtures__/**',
        '**/vite-env.d.ts',
        // Type-only modules — no runtime code to instrument.
        'src/lib/reminderDelivery/types.ts',
        'src/lib/syncBackends/types.ts',
        'src/lib/noteRevision/types.ts',
      ],
      thresholds: {
        lines: 95,
        statements: 90,
        functions: 93,
        branches: 80,
      },
    },
  },
});
