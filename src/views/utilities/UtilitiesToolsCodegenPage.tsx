import { useMemo, useState } from 'react';
import { CopyButton } from '../../features/utilityTools/CopyButton';
import { curlToCode, type CurlCodeTarget } from '../../lib/utilityTools/curlToCode';
import { jsonToCode, type JsonCodeLang } from '../../lib/utilityTools/jsonToTs';
import { t, tx } from '../../lib/i18n';

const CURL_SAMPLE = `curl -X POST 'https://api.example.com/v1/items' \\
  -H 'Content-Type: application/json' \\
  -H 'Authorization: Bearer TOKEN' \\
  -d '{"name":"Cadence"}'`;

const JSON_LANGS: Array<{ id: JsonCodeLang; label: string }> = [
  { id: 'typescript', label: 'TypeScript' },
  { id: 'java', label: 'Java' },
  { id: 'go', label: 'Go' },
];

const CURL_TARGETS: Array<{ id: CurlCodeTarget; label: string }> = [
  { id: 'fetch', label: 'Fetch' },
  { id: 'axios', label: 'Axios' },
  { id: 'python', label: 'Python' },
  { id: 'java', label: 'Java' },
  { id: 'spring', label: 'Spring' },
  { id: 'go', label: 'Go' },
];

export function UtilitiesToolsCodegenPage() {
  const [jsonIn, setJsonIn] = useState('{\n  "id": 1,\n  "name": "Ada",\n  "tags": ["dev"]\n}');
  const [rootName, setRootName] = useState('Root');
  const [jsonLang, setJsonLang] = useState<JsonCodeLang>('typescript');
  const [curlIn, setCurlIn] = useState(CURL_SAMPLE);
  const [target, setTarget] = useState<CurlCodeTarget>('fetch');

  const generated = useMemo(() => jsonToCode(jsonIn, jsonLang, rootName), [jsonIn, jsonLang, rootName]);
  const code = useMemo(() => curlToCode(curlIn, target), [curlIn, target]);

  return (
    <div className="utilities-tools-panels">
      <section className="utilities-tools-panel">
        <header className="utilities-tools-panel__head">
          <h2>{t('JSON → types')}</h2>
          <p className="muted small">{t('Infers TypeScript interfaces, Java classes, or Go structs from a JSON sample.')}</p>
        </header>
        <div className="utilities-tools-inline">
          <label className="utilities-tools-field utilities-tools-field--narrow">
            <span>{t('Root name')}</span>
            <input
              className="utilities-tools-input"
              value={rootName}
              onChange={(e) => setRootName(e.target.value)}
              spellCheck={false}
            />
          </label>
        </div>
        <div className="utilities-tools-inline" role="tablist" aria-label={t('JSON language')}>
          {JSON_LANGS.map((lang) => (
            <button
              key={lang.id}
              type="button"
              role="tab"
              aria-selected={jsonLang === lang.id}
              className={`btn btn--small ${jsonLang === lang.id ? 'btn--primary' : 'btn--ghost'}`}
              onClick={() => setJsonLang(lang.id)}
            >
              {lang.label}
            </button>
          ))}
        </div>
        <label className="utilities-tools-field">
          <span>JSON</span>
          <textarea
            className="utilities-tools-textarea"
            rows={8}
            value={jsonIn}
            onChange={(e) => setJsonIn(e.target.value)}
            spellCheck={false}
          />
        </label>
        {!generated.ok ? (
          <p className="utilities-tools-error" role="alert">
            {generated.error}
          </p>
        ) : (
          <>
            <div className="utilities-tools-panel__actions">
              <strong className="small">{t('Output')}</strong>
              <CopyButton text={generated.code} />
            </div>
            <pre className="utilities-tools-pre utilities-tools-pre--mono">{generated.code}</pre>
          </>
        )}
      </section>

      <section className="utilities-tools-panel">
        <header className="utilities-tools-panel__head">
          <h2>{t('cURL → code')}</h2>
          <p className="muted small">
            {tx(
              'Supports common flags: <code>-X</code>, <code>-H</code>, <code>-d</code>/<code>--data*</code>, URL, <code>-A</code>. Exotic curl options are skipped.',
              { code: (c) => <code>{c}</code> },
            )}
          </p>
        </header>
        <label className="utilities-tools-field">
          <span>cURL</span>
          <textarea
            className="utilities-tools-textarea"
            rows={8}
            value={curlIn}
            onChange={(e) => setCurlIn(e.target.value)}
            spellCheck={false}
          />
        </label>
        <div className="utilities-tools-inline" role="tablist" aria-label={t('Code target')}>
          {CURL_TARGETS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={target === item.id}
              className={`btn btn--small ${target === item.id ? 'btn--primary' : 'btn--ghost'}`}
              onClick={() => setTarget(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {!code.ok ? (
          <p className="utilities-tools-error" role="alert">
            {code.error}
          </p>
        ) : (
          <>
            <p className="muted small">
              {code.method} · {code.url}
            </p>
            <div className="utilities-tools-panel__actions">
              <strong className="small">{t('Output')}</strong>
              <CopyButton text={code.code} />
            </div>
            <pre className="utilities-tools-pre utilities-tools-pre--mono">{code.code}</pre>
          </>
        )}
      </section>
    </div>
  );
}
