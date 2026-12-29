// Must stay above the Excalidraw import: sets the font asset path it reads.
import './excalidrawAssets';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Excalidraw,
  convertToExcalidrawElements,
  exportToBlob,
  loadFromBlob,
  serializeAsJSON,
} from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import '@excalidraw/excalidraw/index.css';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import { IcLayoutGrid, IcMaximize, IcMinimize } from '../../components/icons';
import { SketchConnectHandles } from './SketchConnectHandles';
import { buildSketchLibraryItems, mergeSketchLibraryItems } from '../../lib/sketch/sketchLibrary';
import { useTheme } from '../../providers/ThemeContext';
import {
  downloadBlob,
  downloadTextFile,
  parseSketchSceneJson,
} from '../../lib/sketch/sketchExport';
import { t, uiLanguage } from '../../lib/i18n';

/** Boards whose Library already got the Cadence parts (per editor instance, so StrictMode and re-mounts cannot repeat it). */
const preloadedApis = new WeakSet<ExcalidrawImperativeAPI>();

export type SketchCanvasHandle = {
  getSceneJson: () => string | null;
  loadSceneJson: (sceneJson: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  newBlank: () => void;
  isReady: () => boolean;
};

export type SketchCanvasProps = {
  onDirty?: () => void;
  /** Gate destructive replaces (Import / Clear). Return false to cancel. */
  onBeforeReplace?: () => boolean | Promise<boolean>;
  /** Rendered first in the single header row (board name, library, Save actions). */
  toolbarLead?: ReactNode;
  /** Rendered after the lead and before Export (page-level extras such as the AI actions). */
  toolbarExtra?: ReactNode;
};

export const SketchCanvas = forwardRef<SketchCanvasHandle, SketchCanvasProps>(function SketchCanvas(
  { onDirty, onBeforeReplace, toolbarLead, toolbarExtra },
  ref,
) {
  const { theme } = useTheme();
  const { confirm } = useConfirm();
  const apiRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const [ready, setReady] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const aliveRef = useRef(true);
  const suppressDirtyRef = useRef(false);
  const onDirtyRef = useRef(onDirty);
  onDirtyRef.current = onDirty;
  const onBeforeReplaceRef = useRef(onBeforeReplace);
  onBeforeReplaceRef.current = onBeforeReplace;

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  // Immersive board mode (app chrome, not browser Fullscreen API — more reliable in Electron).
  useEffect(() => {
    if (!fullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    let disposed = false;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      // Bubble phase so Excalidraw can consume Escape first (deselect / close menus).
      if (event.defaultPrevented) return;
      const api = apiRef.current;
      // If the board still has a selection, let Esc clear it first — don't exit immersive mode.
      if (api) {
        try {
          const selected = api.getAppState().selectedElementIds;
          if (selected && Object.keys(selected).length > 0) return;
        } catch {
          /* API not ready */
        }
      }
      event.preventDefault();
      setFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    const enterRaf = requestAnimationFrame(() => {
      if (!disposed) window.dispatchEvent(new Event('resize'));
    });
    return () => {
      disposed = true;
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
      cancelAnimationFrame(enterRaf);
      requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    };
  }, [fullscreen]);

  const onApi = useCallback((api: ExcalidrawImperativeAPI) => {
    apiRef.current = api;
    setReady(true);
    if (preloadedApis.has(api)) return;
    preloadedApis.add(api);
    // Merge into the session's library (never replace) once per editor instance. The library lives
    // beside the scene: it emits no scene `onChange` and nothing enters undo. The parts are built
    // inside the callback so a converter failure rejects this promise (caught below) instead of
    // throwing here: Excalidraw calls this from its editor constructor.
    void api
      .updateLibrary({
        libraryItems: (current) =>
          mergeSketchLibraryItems(buildSketchLibraryItems(convertToExcalidrawElements), current),
        merge: false,
        defaultStatus: 'unpublished',
      })
      .catch(() => {
        /* The palette is a convenience; a failed preload must never affect the board. */
      });
  }, []);

  const toggleShapes = useCallback(() => {
    apiRef.current?.toggleSidebar({ name: 'default', tab: 'library' });
  }, []);

  const markDirty = useCallback(() => {
    if (suppressDirtyRef.current) return;
    onDirtyRef.current?.();
  }, []);

  const confirmReplace = useCallback(async (): Promise<boolean> => {
    const gate = onBeforeReplaceRef.current;
    if (!gate) return true;
    return gate();
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      isReady: () => !!apiRef.current,
      getSceneJson: () => {
        const api = apiRef.current;
        if (!api) return null;
        return serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), 'local');
      },
      loadSceneJson: async (sceneJson) => {
        const api = apiRef.current;
        if (!api) return { ok: false, error: t('Sketch canvas is not ready yet.') };
        let raw: unknown;
        try {
          raw = JSON.parse(sceneJson);
        } catch {
          return { ok: false, error: t('Saved sketch is not valid JSON.') };
        }
        const parsed = parseSketchSceneJson(raw);
        if (!parsed.ok) return { ok: false, error: parsed.error };
        try {
          suppressDirtyRef.current = true;
          const blob = new Blob([sceneJson], { type: 'application/json' });
          const restored = await loadFromBlob(blob, api.getAppState(), null);
          if (!aliveRef.current || apiRef.current !== api) {
            return { ok: false, error: t('Sketch canvas was closed.') };
          }
          api.updateScene({
            elements: restored.elements,
            appState: { ...restored.appState, collaborators: new Map() },
          });
          if (restored.files && Object.keys(restored.files).length > 0) {
            api.addFiles(Object.values(restored.files));
          }
          api.scrollToContent(undefined, { fitToContent: true });
          requestAnimationFrame(() => {
            suppressDirtyRef.current = false;
          });
          return { ok: true };
        } catch {
          suppressDirtyRef.current = false;
          return { ok: false, error: t('Could not load that saved sketch.') };
        }
      },
      newBlank: () => {
        const api = apiRef.current;
        if (!api) return;
        suppressDirtyRef.current = true;
        try {
          api.resetScene();
          const hist = (api as { history?: { clear?: () => void } }).history;
          hist?.clear?.();
        } finally {
          requestAnimationFrame(() => {
            suppressDirtyRef.current = false;
          });
        }
      },
    }),
    [],
  );

  const exportJson = () => {
    const api = apiRef.current;
    if (!api) return;
    const json = serializeAsJSON(api.getSceneElements(), api.getAppState(), api.getFiles(), 'local');
    downloadTextFile(`cadence-sketch-${Date.now()}.excalidraw`, json);
  };

  const exportPng = async () => {
    const api = apiRef.current;
    if (!api) return;
    try {
      const blob = await exportToBlob({
        elements: api.getSceneElements(),
        appState: {
          ...api.getAppState(),
          exportBackground: true,
          exportWithDarkMode: theme === 'dark',
        },
        files: api.getFiles(),
        mimeType: 'image/png',
      });
      downloadBlob(`cadence-sketch-${Date.now()}.png`, blob);
    } catch {
      window.alert(t('Could not export PNG.'));
    }
  };

  const importFile = (file: File) => {
    const api = apiRef.current;
    if (!api) return;
    if (file.size > 8 * 1024 * 1024) {
      window.alert(t('Sketch file is too large (max 8 MB).'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (!aliveRef.current) return;
      void (async () => {
        try {
          const raw = JSON.parse(String(reader.result ?? ''));
          const parsed = parseSketchSceneJson(raw);
          if (!parsed.ok) {
            window.alert(parsed.error);
            return;
          }
          if (!(await confirmReplace())) return;
          if (!aliveRef.current || apiRef.current !== api) return;
          try {
            const restored = await loadFromBlob(file, api.getAppState(), null);
            if (!aliveRef.current || apiRef.current !== api) return;
            api.updateScene({
              elements: restored.elements,
              appState: { ...restored.appState, collaborators: new Map() },
            });
            if (restored.files && Object.keys(restored.files).length > 0) {
              api.addFiles(Object.values(restored.files));
            }
            api.scrollToContent(undefined, { fitToContent: true });
            markDirty();
          } catch {
            if (aliveRef.current) window.alert(t('Could not load that Excalidraw file.'));
          }
        } catch {
          window.alert(t('Could not parse that JSON file.'));
        }
      })();
    };
    reader.onerror = () => {
      if (aliveRef.current) window.alert(t('Could not read that file.'));
    };
    reader.readAsText(file);
  };

  const clearScene = () => {
    void (async () => {
      const api = apiRef.current;
      if (!api) return;
      const ok = await confirm({
        title: t('Clear the entire sketch?'),
        description: t('This clears the canvas. Unsaved work on this board will be lost.'),
        confirmLabel: t('Clear'),
        danger: true,
      });
      if (!ok) return;
      try {
        api.resetScene();
        const hist = (api as { history?: { clear?: () => void } }).history;
        hist?.clear?.();
        markDirty();
      } catch {
        window.alert(t('Could not clear the sketch.'));
      }
    })();
  };

  return (
    <div
      className={`sketch-workspace${toolbarLead ? ' sketch-workspace--bar' : ''}${fullscreen ? ' sketch-workspace--fullscreen' : ''}`}
      data-fullscreen={fullscreen ? 'true' : undefined}
    >
      <div className="sketch-toolbar" role="toolbar" aria-label={t('Sketch tools')}>
        {toolbarLead}
        <button
          type="button"
          className="btn btn--ghost btn--small"
          disabled={!ready}
          title={t('Open the shape library: ready-made system design parts')}
          aria-label={t('Shapes: open the shape library')}
          // Excalidraw closes an undocked sidebar on any pointerdown outside it; without this the
          // press closes the library and the click reopens it, so the button could never close it.
          data-prevent-outside-click
          onClick={toggleShapes}
        >
          <IcLayoutGrid size={14} aria-hidden />
          {t('Shapes')}
        </button>
        {toolbarExtra}
        <button type="button" className="btn btn--ghost btn--small" disabled={!ready} onClick={exportJson}>
          {t('Export JSON')}
        </button>
        <button
          type="button"
          className="btn btn--ghost btn--small"
          disabled={!ready}
          onClick={() => void exportPng()}
        >
          {t('Export PNG')}
        </button>
        <label className={`btn btn--ghost btn--small sketch-toolbar__file${!ready ? ' is-disabled' : ''}`}>
          {t('Import')}
          <input
            type="file"
            accept=".excalidraw,.json,application/json"
            hidden
            disabled={!ready}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) importFile(f);
              e.target.value = '';
            }}
          />
        </label>
        <button type="button" className="btn btn--ghost btn--small" disabled={!ready} onClick={clearScene}>
          {t('Clear')}
        </button>
        <span className="sketch-toolbar__spacer" aria-hidden />
        <button
          type="button"
          className={`btn btn--small${fullscreen ? ' btn--primary' : ' btn--ghost'}`}
          disabled={!ready}
          aria-pressed={fullscreen}
          title={fullscreen ? t('Exit fullscreen (Esc)') : t('Fullscreen whiteboard')}
          onClick={() => setFullscreen((v) => !v)}
        >
          {fullscreen ? <IcMinimize size={15} /> : <IcMaximize size={15} />}
          <span>{fullscreen ? t('Exit fullscreen') : t('Fullscreen')}</span>
        </button>
      </div>
      <div className="sketch-canvas" data-native-title>
        <Excalidraw
          excalidrawAPI={onApi}
          theme={theme}
          langCode={uiLanguage === 'tr' ? 'tr-TR' : 'en'}
          aiEnabled={false}
          name="Cadence sketch"
          onChange={() => markDirty()}
          UIOptions={{
            canvasActions: {
              loadScene: false,
              export: { saveFileToDisk: true },
              toggleTheme: false,
            },
          }}
        />
        <SketchConnectHandles api={ready ? apiRef.current : null} />
      </div>
    </div>
  );
});
