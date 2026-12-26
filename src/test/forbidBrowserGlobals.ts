/**
 * Setup of the `node` test project (`nodeTestFiles.json`). Those files run without jsdom because nothing in them reads
 * a browser global. Code that asks `typeof window` would quietly take its "no browser" path there, so asking is an
 * error instead: take the file off the list and it runs under jsdom again. A test may still set its own stand-in.
 */
const BROWSER_GLOBALS = [
  'window',
  'self',
  'document',
  'navigator',
  'location',
  'history',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'matchMedia',
  'getComputedStyle',
  'getSelection',
  'DOMParser',
  'XMLSerializer',
  'XMLHttpRequest',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLImageElement',
  'HTMLCanvasElement',
  'SVGElement',
  'Document',
  'DocumentFragment',
  'NodeFilter',
  'Range',
  'Selection',
  'Storage',
  'FileReader',
  'Image',
  'KeyboardEvent',
  'MouseEvent',
  'PointerEvent',
  'MutationObserver',
  'IntersectionObserver',
  'ResizeObserver',
];

/** Vitest itself looks for `Element` and the like when it prints a failed assertion; that is not the code under test. */
const TEST_RUNNER = /node_modules\/(vitest|@vitest|chai|vite)\//;
const readByTestRunner = () => TEST_RUNNER.test((new Error().stack ?? '').split('\n')[3] ?? '');

for (const name of BROWSER_GLOBALS) {
  let standIn: { value: unknown } | null = null;
  Object.defineProperty(globalThis, name, {
    configurable: true,
    get() {
      if (standIn) return standIn.value;
      if (readByTestRunner()) return undefined;
      throw new Error(
        `"${name}" was read in a test that runs without a browser environment. ` +
          'Remove this test file from src/test/nodeTestFiles.json so that it runs under jsdom.',
      );
    },
    set(value: unknown) {
      standIn = { value };
    },
  });
}

export {};
