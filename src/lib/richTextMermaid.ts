import { t } from './i18n';

let initializedTheme: 'dark' | 'neutral' | null = null;
let renderSeq = 0;
type MermaidApi = typeof import('mermaid').default;
let mermaidApi: MermaidApi | null = null;

function resolveMermaidTheme(): 'dark' | 'neutral' {
  if (typeof document === 'undefined') return 'neutral';
  const theme = document.documentElement.getAttribute('data-theme');
  return theme === 'light' ? 'neutral' : 'dark';
}

async function loadMermaid(): Promise<MermaidApi> {
  if (mermaidApi) return mermaidApi;
  const mod = await import('mermaid');
  mermaidApi = mod.default;
  return mermaidApi;
}

/** Mermaid bootstrap; runs again when the app theme changed so previews match light and dark. */
async function ensureMermaidInitialized(): Promise<MermaidApi> {
  const mermaid = await loadMermaid();
  const theme = resolveMermaidTheme();
  if (initializedTheme !== theme) {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme,
      fontFamily: 'inherit',
    });
    initializedTheme = theme;
  }
  return mermaid;
}

/**
 * Render Mermaid source to SVG. Returns SVG markup or an error message.
 * Source text is never executed as HTML — Mermaid parses it as diagram DSL.
 * The mermaid package is loaded on first preview only (not on editor mount).
 */
export async function renderMermaidSvg(
  source: string,
): Promise<{ ok: true; svg: string } | { ok: false; error: string }> {
  const trimmed = source.trim();
  if (!trimmed) {
    return { ok: false, error: t('Empty diagram') };
  }
  const id = `cadence-mermaid-${++renderSeq}-${Date.now()}`;
  try {
    const mermaid = await ensureMermaidInitialized();
    const { svg } = await mermaid.render(id, trimmed);
    // Belt-and-suspenders: Mermaid 11 cleans temp nodes, but remove any leftover.
    if (typeof document !== 'undefined') {
      document.getElementById(`d${id}`)?.remove();
    }
    return { ok: true, svg };
  } catch (err) {
    if (typeof document !== 'undefined') {
      document.getElementById(`d${id}`)?.remove();
    }
    const message = err instanceof Error ? err.message : t('Invalid Mermaid diagram');
    return { ok: false, error: message };
  }
}

/**
 * Checks Mermaid source with Mermaid's own parser, without drawing it. Used before AI-written
 * diagrams are offered, so a diagram that cannot render is never inserted into a note.
 */
export async function validateMermaid(source: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const trimmed = source.trim();
  if (!trimmed) return { ok: false, error: 'Empty diagram' };
  try {
    const mermaid = await ensureMermaidInitialized();
    // Without `suppressErrors` Mermaid throws on bad syntax; `false` is also handled in case it does not.
    const parsed: unknown = await mermaid.parse(trimmed);
    return parsed === false ? { ok: false, error: 'Invalid Mermaid diagram' } : { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error && err.message ? err.message : 'Invalid Mermaid diagram' };
  }
}
