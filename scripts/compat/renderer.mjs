/**
 * The renderer half of a build, for the compatibility scripts.
 *
 * The main process (electron/main.cjs, driven by electron/testing/mainHarness.cjs) stores whatever the renderer
 * sends. What an old build does to unknown fields is decided by ITS renderer code: `normalizeData` on load,
 * `compactAppDataForPersist` on save, and the actions the user triggers. So a faithful "older build opens and saves"
 * needs that code, bundled from the build's own checkout (a git worktree for older releases).
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { buildSync } from 'esbuild';

const require = createRequire(import.meta.url);

/** Bundle `<buildRoot>/src/core/{model,actions}/index.ts` into `outDir` and load them (actions only when asked). */
export function loadRenderer(buildRoot, outDir, tag, { actions = false } = {}) {
  const load = (name) => {
    const outfile = path.join(outDir, `${tag}-${name}.cjs`);
    buildSync({
      entryPoints: [path.join(buildRoot, 'src', 'core', name, 'index.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      outfile,
      logLevel: 'error',
    });
    return require(outfile);
  };
  return { model: load('model'), actions: actions ? load('actions') : undefined };
}

/**
 * One renderer round trip against a signed-in harness: load through the build's own parser, apply `edit`
 * (an AppData -> AppData function built from that build's actions), persist through the build's own serialiser
 * and the same `data:save` IPC the app uses.
 */
export async function rendererSave(h, renderer, uid, edit) {
  const loaded = await h.invoke('data:loadResult');
  if (!loaded.ok || !loaded.data) throw new Error(`load failed: ${loaded.reason ?? loaded.error}`);
  const next = edit(renderer.model.normalizeData(loaded.data));
  const saved = await h.invoke('data:save', renderer.model.compactAppDataForPersist(next), uid, loaded.writeGeneration);
  if (!saved.ok) throw new Error(`save failed: ${saved.reason ?? saved.error}`);
  return saved;
}
