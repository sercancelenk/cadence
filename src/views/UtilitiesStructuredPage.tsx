import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useAppData } from '../AppDataContext';
import { useConfirm } from '../components/ui/ConfirmProvider';
import { StructuredTextDiffPane } from '../components/ui/StructuredTextDiffPane';
import { StructuredTextEditor } from '../components/ui/StructuredTextEditor';
import { StructuredTextHelpDialog } from '../components/ui/StructuredTextHelpDialog';
import { IcFileText, IcHelpCircle, IcLayoutGrid, IcPencil, IcSparkles } from '../components/icons';
import { hasUsableConnection } from '../lib/ai/connections';
import { useFeatures } from '../lib/features';
import { UtilityTabStrip } from '../features/tools/UtilityTabStrip';
import { useMoveTabToNote } from '../features/tools/useMoveTabToNote';
import { useToolFileSave } from '../features/tools/useToolFileSave';
import { useToast } from '../components/ui/Toast';
import { runBeforeFlushHooks } from '../lib/pendingSaveFlush';
import { activeStructuredTabs } from '../lib/archive/activeRecords';
import { structuredTabFile } from '../lib/toolFileExport';
import {
  emptyTextForLanguageSwitch,
  isEmptyStructuredText,
  type StructuredTextLanguage,
} from '../lib/structuredText';
import type { UtilityStructuredTab } from '../core/model';
import { displayLocale, t } from '../lib/i18n';

const AIMockDataDialog = lazy(() =>
  import('../components/AIMockDataDialog').then((m) => ({ default: m.AIMockDataDialog })),
);

const DEFAULT_JSON = '{\n}\n';

type StructuredTabPatch = Partial<
  Pick<UtilityStructuredTab, 'content' | 'diffContentLeft' | 'diffContent' | 'language' | 'diffLanguage' | 'mode'>
>;

/**
 * Whether a tab holds content worth guarding against accidental close. A blank
 * "Untitled" tab (empty or just `{}`) closes silently; anything else prompts.
 */
function tabHasContent(tab: UtilityStructuredTab): boolean {
  const hasMain = !isEmptyStructuredText(tab.content);
  const hasDiff =
    Boolean(tab.diffContent && tab.diffContent.trim()) ||
    Boolean(tab.diffContentLeft && tab.diffContentLeft.trim());
  return hasMain || hasDiff;
}

export function UtilitiesStructuredPage() {
  const {
    data,
    addStructuredTab,
    addStructuredTabWithContent,
    closeStructuredTab,
    renameStructuredTab,
    setStructuredTabArchived,
    setActiveStructuredTab,
    patchStructuredTab,
    flushPendingSave,
    getLatestSnapshot,
  } = useAppData();
  const { confirm } = useConfirm();
  const move = useMoveTabToNote('structured');
  const { features } = useFeatures();
  const aiEnabled = features.ai && hasUsableConnection(data.aiSettings);
  const [mockOpen, setMockOpen] = useState(false);

  // Archived tabs are not shown, edited, exported or counted: only `tabs` is used below.
  const tabs = useMemo(() => activeStructuredTabs(data), [data]);
  const activeTab =
    tabs.find((tab) => tab.id === data.activeStructuredTabId) ?? tabs[0] ?? null;

  const toast = useToast();
  // In Diff mode the file is still the tab's edit buffer: the diff panes are scratch.
  useToolFileSave({
    active: Boolean(activeTab),
    flush: flushPendingSave,
    saveFile: window.cadence?.saveToolFile,
    notify: { success: toast.showSuccess, error: toast.showError },
    getFile: () => {
      const latest = getLatestSnapshot();
      const all = activeStructuredTabs(latest);
      const tab = all.find((tab) => tab.id === latest.activeStructuredTabId) ?? all[0];
      return tab ? structuredTabFile(tab) : null;
    },
  });

  const [helpOpen, setHelpOpen] = useState(false);

  // Brand-new workspaces (never opened this editor, no legacy buffer) and
  // workspaces whose tabs are all archived have no visible tab. Seed exactly one so the editor is never blank. The ref guards
  // against React StrictMode's double-invoked effect creating two tabs.
  const seededRef = useRef(false);
  useEffect(() => {
    // Re-arm once a tab exists: moving the only tab to Notes leaves none again.
    if (tabs.length > 0) {
      seededRef.current = false;
      return;
    }
    if (seededRef.current) return;
    seededRef.current = true;
    addStructuredTab();
  }, [tabs.length, addStructuredTab]);

  const lastUpdated = useMemo(() => {
    if (!activeTab?.updatedAt) return null;
    try {
      return new Date(activeTab.updatedAt).toLocaleString(displayLocale());
    } catch {
      return null;
    }
  }, [activeTab?.updatedAt]);

  // Drain the editor's debounced keystrokes into the tab before hiding it.
  const handleArchiveTab = async (tab: UtilityStructuredTab) => {
    await runBeforeFlushHooks();
    if (!setStructuredTabArchived(tab.id, true)) {
      toast.showError(t('Could not archive'), t('Changes are not being saved right now.'));
      return;
    }
    toast.showInfo(t('Archived'), tab.title);
  };

  if (!activeTab) {
    return (
      <div className="page page--wide page--tool utilities-structured-page">
        <p className="muted">{t('Preparing editor…')}</p>
      </div>
    );
  }

  const activeId = activeTab.id;
  const mode = activeTab.mode;
  const content = activeTab.content ?? DEFAULT_JSON;
  const diffContentLeft = activeTab.diffContentLeft ?? DEFAULT_JSON;
  const diffContentRight = activeTab.diffContent ?? DEFAULT_JSON;
  const language: StructuredTextLanguage = activeTab.language ?? 'json';

  const onChange = (next: string) => {
    if (next === activeTab.content) return;
    patchStructuredTab(activeId, { content: next });
  };

  const onDiffLeftChange = (next: string) => {
    if (next === activeTab.diffContentLeft) return;
    patchStructuredTab(activeId, { diffContentLeft: next });
  };

  const onDiffRightChange = (next: string) => {
    if (next === activeTab.diffContent) return;
    patchStructuredTab(activeId, { diffContent: next });
  };

  /** Edit and Diff are separate buffers, each with its own language. */
  const diffLanguage: StructuredTextLanguage = activeTab.diffLanguage ?? language;

  const onEditLanguageChange = (next: StructuredTextLanguage, text: string) => {
    const patch: StructuredTabPatch = { content: text, language: next };
    const sides = (['diffContentLeft', 'diffContent'] as const).filter((side) => activeTab[side] !== undefined);
    if (sides.length > 0) {
      const allEmpty = sides.every((side) => isEmptyStructuredText(activeTab[side]!));
      // Empty panes simply follow. Panes with text keep it, and keep the language it is written in.
      patch.diffLanguage = allEmpty ? next : diffLanguage;
      if (allEmpty) {
        for (const side of sides) patch[side] = emptyTextForLanguageSwitch(activeTab[side]!, next) ?? activeTab[side];
      }
    }
    patchStructuredTab(activeId, patch);
  };

  const onDiffLanguageChange = (next: StructuredTextLanguage, left: string, right: string) => {
    patchStructuredTab(activeId, {
      diffContentLeft: left,
      diffContent: right,
      diffLanguage: next,
      ...(isEmptyStructuredText(content)
        ? { content: emptyTextForLanguageSwitch(content, next) ?? content, language: next }
        : {}),
    });
  };

  const confirmLoss = (action: string, description: string) =>
    confirm({
      title: t('{action}?', { action }),
      description: t('{description} If you cancel, your text and its language stay as they are.', { description }),
      confirmLabel: t('{action} anyway', { action }),
      cancelLabel: t('Cancel'),
      danger: true,
    });

  const setMode = (next: 'edit' | 'diff') => {
    if (next === mode) return;
    patchStructuredTab(activeId, { mode: next });
  };

  const openDiff = () => {
    // Seed the diff panes from the edit buffer the first time Diff opens, so
    // the user starts from their current content instead of an empty pane.
    const patch: StructuredTabPatch = { mode: 'diff' };
    const missing = (['diffContentLeft', 'diffContent'] as const).filter((side) => activeTab[side] === undefined);
    // With one pane already filled in another language, the new one starts empty instead of mislabelled.
    const seed =
      missing.length === 2 || diffLanguage === language ? activeTab.content : diffLanguage === 'json' ? DEFAULT_JSON : '';
    for (const side of missing) patch[side] = seed;
    if (missing.length === 2) patch.diffLanguage = language;
    patchStructuredTab(activeId, patch);
  };

  const handleCloseTab = async (tab: UtilityStructuredTab) => {
    if (tabHasContent(tab)) {
      const ok = await confirm({
        title: t('Close “{title}”?', { title: tab.title }),
        description: t('This tab and its content will be discarded. This cannot be undone.'),
        confirmLabel: t('Close tab'),
        cancelLabel: t('Keep'),
        danger: true,
      });
      if (!ok) return;
    }
    closeStructuredTab(tab.id);
  };

  return (
    <div className="page page--wide page--tool utilities-structured-page">
      <header className="utilities-doc-page__head">
        <div>
          <div className="utilities-doc-page__title-row">
            <h1 className="utilities-doc-page__title">JSON / YAML</h1>
            <button
              type="button"
              className="icon-btn utilities-doc-page__help-btn"
              aria-label={t('How to use JSON / YAML editor')}
              title={t('How to use this editor')}
              onClick={() => setHelpOpen(true)}
            >
              <IcHelpCircle size={18} />
            </button>
          </div>
          <p className="utilities-doc-page__lead muted">
            {t(
              'Edit, convert, and diff structured data across multiple tabs. Every tab is auto-saved to your workspace — not a note or todo.',
            )}
          </p>
        </div>
        <div className="utilities-doc-page__actions">
          {lastUpdated ? (
            <p className="utilities-doc-page__meta muted small">{t('Last updated {time}', { time: lastUpdated })}</p>
          ) : null}
          <button
            type="button"
            className="btn btn--ghost btn--small"
            title={t('Turn this tab into a note and remove it from Tools')}
            onClick={() => move.request(activeId)}
          >
            <IcFileText size={14} aria-hidden />
            {t('Move to Notes')}
          </button>
          {aiEnabled && language === 'json' && tabHasContent(activeTab) ? (
            <button
              type="button"
              className="btn btn--ghost btn--small"
              title={t('Generate more records shaped like this JSON, as a new tab')}
              onClick={() => setMockOpen(true)}
            >
              <IcSparkles size={14} aria-hidden />
              {t('Mock data with AI')}
            </button>
          ) : null}
        </div>
      </header>
      {move.dialog}
      {mockOpen ? (
        <Suspense fallback={null}>
          <AIMockDataDialog
            open
            onClose={() => setMockOpen(false)}
            tabTitle={activeTab.title}
            sampleText={content}
            onApply={(title, text) => addStructuredTabWithContent({ title, content: text, language: 'json' })}
          />
        </Suspense>
      ) : null}

      {helpOpen ? <StructuredTextHelpDialog onClose={() => setHelpOpen(false)} /> : null}

      <UtilityTabStrip
        tabs={tabs.map((tab) => ({
          id: tab.id,
          title: tab.title,
          badge: (
            <span className={`structured-tab__badge structured-tab__badge--${tab.language}`} aria-hidden>
              {tab.language === 'yaml' ? 'YAML' : 'JSON'}
            </span>
          ),
        }))}
        activeId={activeId}
        ariaLabel={t('JSON / YAML documents')}
        onSelect={setActiveStructuredTab}
        onAdd={() => addStructuredTab()}
        onClose={(id) => {
          const tab = tabs.find((item) => item.id === id);
          if (tab) void handleCloseTab(tab);
        }}
        onRename={renameStructuredTab}
        onArchive={(id) => {
          const tab = tabs.find((item) => item.id === id);
          if (tab) void handleArchiveTab(tab);
        }}
      />

      <div
        className={`structured-text-workspace${mode === 'diff' ? ' structured-text-workspace--diff' : ''}`}
      >
        <div className="rich-doc-pane__chrome structured-text-workspace__chrome">
          <div className="rich-doc-pane__mode" role="tablist" aria-label={t('Structured text mode')}>
            <button
              type="button"
              className={`rich-doc-pane__mode-tab${mode === 'edit' ? ' rich-doc-pane__mode-tab--active' : ''}`}
              role="tab"
              aria-selected={mode === 'edit'}
              title={t('Edit')}
              onClick={() => setMode('edit')}
            >
              <IcPencil size={14} />
              <span>{t('Edit')}</span>
            </button>
            <button
              type="button"
              className={`rich-doc-pane__mode-tab${mode === 'diff' ? ' rich-doc-pane__mode-tab--active' : ''}`}
              role="tab"
              aria-selected={mode === 'diff'}
              title={t('Diff')}
              onClick={openDiff}
            >
              <IcLayoutGrid size={14} />
              <span>{t('Diff')}</span>
            </button>
          </div>
        </div>

        <div className="structured-text-workspace__body">
          {mode === 'edit' ? (
            <StructuredTextEditor
              key={`edit-${activeId}`}
              value={content}
              language={language}
              onChange={onChange}
              onLanguageChange={onEditLanguageChange}
              confirmLoss={confirmLoss}
              minHeight={0}
            />
          ) : (
            <StructuredTextDiffPane
              key={`diff-${activeId}`}
              valueA={diffContentLeft}
              valueB={diffContentRight}
              onChangeA={onDiffLeftChange}
              onChangeB={onDiffRightChange}
              language={diffLanguage}
              onLanguageChange={onDiffLanguageChange}
              confirmLoss={confirmLoss}
              minHeight={0}
            />
          )}
        </div>
      </div>
    </div>
  );
}
