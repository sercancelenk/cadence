import { Link } from 'react-router-dom';
import { useAppData } from '../../AppDataContext';
import { hasUsableConnection } from '../../lib/ai/connections';
import { openAiTool } from '../../lib/ai/launcher';
import { useFeatures } from '../../lib/features';
import {
  PATH_UTILITIES_STRUCTURED,
  PATH_UTILITIES_TOOLS_CODEGEN,
  PATH_UTILITIES_TOOLS_ENCODE,
  PATH_UTILITIES_TOOLS_ERD,
  PATH_UTILITIES_TOOLS_HASH,
  PATH_UTILITIES_TOOLS_SKETCH,
  PATH_UTILITIES_TOOLS_TEXT,
  PATH_UTILITIES_TOOLS_TIME,
} from '../../lib/routes';
import { t, tc, tx } from '../../lib/i18n';

const CARDS: Array<{ to: string; title: string; blurb: string }> = [
  {
    to: PATH_UTILITIES_TOOLS_ENCODE,
    title: t('Encode / Decode'),
    blurb: t('Base64, URL encoding, and JWT decoder (display only).'),
  },
  {
    to: PATH_UTILITIES_TOOLS_HASH,
    title: tc('toolsTab', 'Hash'),
    blurb: t('MD5, SHA-1, SHA-256, and SHA-512 digests from one input.'),
  },
  {
    to: PATH_UTILITIES_TOOLS_TEXT,
    title: t('Text & Generators'),
    blurb: t('UUID batches, case conversion, and a live regex tester.'),
  },
  {
    to: PATH_UTILITIES_TOOLS_TIME,
    title: tc('toolsTab', 'Time'),
    blurb: t('Duration units, Unix epoch converter, and cron expression explainer.'),
  },
  {
    to: PATH_UTILITIES_TOOLS_CODEGEN,
    title: tc('toolsTab', 'Codegen'),
    blurb: t('JSON → TypeScript / Java / Go, and cURL → fetch, axios, Python, Java, Spring, Go.'),
  },
  {
    to: PATH_UTILITIES_TOOLS_ERD,
    title: t('ER diagram'),
    blurb: t('Lite visual ERD — tables, columns, FK edges. Save named copies to your workspace, or Export.'),
  },
  {
    to: PATH_UTILITIES_TOOLS_SKETCH,
    title: tc('toolsTab', 'Sketch'),
    blurb: t('Excalidraw-style whiteboard. Save named boards to your workspace, or Export JSON / PNG.'),
  },
];

export function UtilitiesToolsHubPage() {
  const { data } = useAppData();
  const { features } = useFeatures();
  const aiEnabled = features.ai && hasUsableConnection(data.aiSettings);
  return (
    <div className="utilities-tools-hub">
      <p className="muted utilities-tools-hub__intro">
        {tx(
          'Pick a tool below. Most inputs stay in this session only. ERD and Sketch can Save named copies to your workspace. For large JSON or YAML paste buffers with format and diff, use <link>JSON / YAML</link>.',
          { link: (c) => <Link to={PATH_UTILITIES_STRUCTURED}>{c}</Link> },
        )}
      </p>
      <ul className="utilities-tools-hub__grid">
        {CARDS.map((c) => (
          <li key={c.to}>
            <Link to={c.to} className="utilities-tools-hub__card">
              <h2 className="utilities-tools-hub__card-title">{c.title}</h2>
              <p className="muted small">{c.blurb}</p>
            </Link>
          </li>
        ))}
        {aiEnabled ? (
          <li>
            <button type="button" className="utilities-tools-hub__card" onClick={() => openAiTool('draw-from-description')}>
              <h2 className="utilities-tools-hub__card-title">{t('Draw from a description')}</h2>
              <p className="muted small">
                {t('Describe a system or a flow in words and get a Mermaid note or a Sketch board (AI).')}
              </p>
            </button>
          </li>
        ) : null}
        {aiEnabled ? (
          <li>
            <button type="button" className="utilities-tools-hub__card" onClick={() => openAiTool('screenshot-to-diagram')}>
              <h2 className="utilities-tools-hub__card-title">{t('Diagram from a screenshot')}</h2>
              <p className="muted small">
                {t('Turn a picture of a diagram or a screen into Mermaid or an HTML mock-up (AI).')}
              </p>
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}
