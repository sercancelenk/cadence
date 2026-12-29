import { openAiTool } from '../../lib/ai/launcher';
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { SketchCanvas, type SketchCanvasHandle } from '../../features/sketch/SketchCanvas';
import { UtilitySavedDocsPanel } from '../../features/utilities/UtilitySavedDocsPanel';
import { useConfirm } from '../../components/ui/ConfirmProvider';
import { useAppData } from '../../AppDataContext';
import { IcSparkles } from '../../components/icons';
import { hasUsableConnection } from '../../lib/ai/connections';
import { useFeatures } from '../../lib/features';
import { t, tc } from '../../lib/i18n';

const AISketchDialog = lazy(() => import('../../components/AISketchDialog').then((m) => ({ default: m.AISketchDialog })));

export function UtilitiesToolsSketchPage() {
  const { confirm, prompt } = useConfirm();
  const {
    data,
    upsertUtilitySketchDocument,
    renameUtilitySketchDocument,
    removeUtilitySketchDocument,
    createNoteWithContent,
  } = useAppData();
  const { features } = useFeatures();
  const aiEnabled = features.ai && hasUsableConnection(data.aiSettings);
  const [aiScene, setAiScene] = useState<string | null>(null);
  const docs = data.utilitySketchDocuments ?? [];
  const canvasRef = useRef<SketchCanvasHandle>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const saveBusyRef = useRef(false);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const guardDirty = useCallback(async (): Promise<boolean> => {
    if (!dirtyRef.current) return true;
    return confirm({
      title: t('Discard unsaved changes?'),
      description: t('You have unsaved edits on this sketch. Continue without saving?'),
      confirmLabel: tc('unsavedEdits', 'Discard'),
      danger: true,
    });
  }, [confirm]);

  const promptTitle = useCallback(
    async (initial: string): Promise<string | null> => {
      return prompt({
        title: t('Name for this sketch'),
        initialValue: initial,
        confirmLabel: t('Save'),
        requiredMessage: t('Title is required.'),
      });
    },
    [prompt],
  );

  const onNew = async () => {
    if (!(await guardDirty())) return;
    canvasRef.current?.newBlank();
    setActiveId(null);
    setDirty(false);
  };

  const onOpen = async (id: string) => {
    if (id === activeId && !dirtyRef.current) return;
    if (!(await guardDirty())) return;
    const doc = docs.find((d) => d.id === id);
    if (!doc) {
      window.alert(t('Saved sketch not found.'));
      return;
    }
    const handle = canvasRef.current;
    if (!handle?.isReady()) {
      window.alert(t('Sketch canvas is still loading — try again in a moment.'));
      return;
    }
    const loaded = await handle.loadSceneJson(doc.sceneJson);
    if (!loaded.ok) {
      window.alert(loaded.error);
      return;
    }
    setActiveId(id);
    setDirty(false);
  };

  const runSave = async (opts: { forceNew: boolean }) => {
    if (saveBusyRef.current) return;
    const handle = canvasRef.current;
    const sceneJson = handle?.getSceneJson();
    if (!sceneJson) {
      window.alert(t('Sketch canvas is not ready yet.'));
      return;
    }
    saveBusyRef.current = true;
    setSaveBusy(true);
    try {
      if (!opts.forceNew && activeId) {
        const existing = docs.find((d) => d.id === activeId);
        const result = upsertUtilitySketchDocument({
          id: activeId,
          title: existing?.title ?? t('Untitled sketch'),
          sceneJson,
        });
        if (!result.ok) {
          window.alert(result.error);
          return;
        }
        setDirty(false);
        return;
      }
      const existing = activeId ? docs.find((d) => d.id === activeId) : undefined;
      const title = await promptTitle(
        opts.forceNew && existing
          ? t('{title} copy', { title: existing.title })
          : existing?.title ?? t('Untitled sketch'),
      );
      if (!title) return;
      const result = upsertUtilitySketchDocument({ title, sceneJson });
      if (!result.ok) {
        window.alert(result.error);
        return;
      }
      setActiveId(result.id);
      setDirty(false);
    } finally {
      saveBusyRef.current = false;
      setSaveBusy(false);
    }
  };

  const onRename = async (id: string) => {
    const existing = docs.find((d) => d.id === id);
    if (!existing) return;
    const title = await promptTitle(existing.title);
    if (!title) return;
    renameUtilitySketchDocument(id, title);
  };

  const onDelete = async (id: string) => {
    const existing = docs.find((d) => d.id === id);
    if (!existing) return;
    const ok = await confirm({
      title: t('Delete saved sketch?'),
      description: t('"{title}" will be removed from your workspace. This cannot be undone.', { title: existing.title }),
      confirmLabel: t('Delete'),
      danger: true,
    });
    if (!ok) return;
    removeUtilitySketchDocument(id);
    if (activeId === id) {
      canvasRef.current?.newBlank();
      setActiveId(null);
      setDirty(false);
    }
  };

  const aiActions = aiEnabled ? (
    <>
      <button
        type="button"
        className="btn btn--ghost btn--small"
        title={t('Describe a diagram in words and get it as a new sketch board')}
        onClick={() => openAiTool('draw-from-description', { format: 'sketch' })}
      >
        <IcSparkles size={14} aria-hidden />
        {t('Draw with AI')}
      </button>
      <button
        type="button"
        className="btn btn--ghost btn--small"
        title={t('Turn this sketch into a Mermaid diagram you can edit as text')}
        onClick={() => {
          const scene = canvasRef.current?.getSceneJson();
          if (scene) setAiScene(scene);
        }}
      >
        <IcSparkles size={14} aria-hidden />
        {t('Convert to Mermaid')}
      </button>
    </>
  ) : null;

  return (
    <div className="utilities-tools-panels">
      <section className="utilities-tools-panel utilities-tools-panel--sketch">
        {aiScene ? (
          <Suspense fallback={null}>
            <AISketchDialog
              open
              onClose={() => setAiScene(null)}
              sceneJson={aiScene}
              onApply={(title, fields) => createNoteWithContent({ title, ...fields })}
            />
          </Suspense>
        ) : null}
        <SketchCanvas
          ref={canvasRef}
          onDirty={() => setDirty(true)}
          onBeforeReplace={guardDirty}
          toolbarLead={
            <UtilitySavedDocsPanel
              libraryId="sketch"
              kindLabel={tc('savedKind', 'sketches')}
              docs={docs}
              activeId={activeId}
              dirty={dirty}
              busy={saveBusy}
              onNew={() => void onNew()}
              onOpen={(id) => void onOpen(id)}
              onSave={() => void runSave({ forceNew: false })}
              onSaveAs={() => void runSave({ forceNew: true })}
              onRename={(id) => void onRename(id)}
              onDelete={(id) => void onDelete(id)}
              variant="compact"
            />
          }
          toolbarExtra={aiActions}
        />
      </section>
    </div>
  );
}
