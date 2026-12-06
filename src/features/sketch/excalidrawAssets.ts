/**
 * Points Excalidraw at the fonts the build copies into `<app>/excalidraw-assets/`
 * (scripts/vite/webBuild.ts, `excalidrawFontsPlugin`), so Sketch text gets its
 * hand-drawn font without a request to esm.sh, which both CSPs block (K11).
 *
 * Import this module before `@excalidraw/excalidraw`: the library reads
 * `window.EXCALIDRAW_ASSET_PATH` when it builds its font URLs.
 *
 * The URL is absolute on purpose: Excalidraw resolves a `./` or `/` path
 * against `location.origin`, which is wrong under `file://` (desktop) and for
 * a sub-path deploy (`/cadence/app/`).
 */

export const EXCALIDRAW_ASSET_DIR = 'excalidraw-assets';

declare global {
  interface Window {
    EXCALIDRAW_ASSET_PATH?: string | string[];
  }
}

export function excalidrawAssetPath(baseUrl: string, documentUrl: string): string {
  return new URL(`${baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`}${EXCALIDRAW_ASSET_DIR}/`, documentUrl).href;
}

export function configureExcalidrawAssets(): void {
  if (typeof window === 'undefined') return;
  window.EXCALIDRAW_ASSET_PATH = excalidrawAssetPath(import.meta.env.BASE_URL, window.location.href);
}

configureExcalidrawAssets();
