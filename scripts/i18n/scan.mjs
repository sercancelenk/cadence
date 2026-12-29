#!/usr/bin/env node
/**
 * Reads interface texts from the source.
 *
 *   node scripts/i18n/scan.mjs [path…]        English texts not wrapped in t()/tn()/tc()/tx() (leads, not verdicts)
 *   node scripts/i18n/scan.mjs --missing      wrapped texts with no Turkish entry, and entries no code uses
 *
 * `allow.json` lists texts that stay English on purpose, per file or folder ("*" = all of it).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CALLS = { t: [0], tc: [1], tn: [1, 2], tx: [0], txn: [1, 2] };
const TEXT_PROPS = /^(aria-label|aria-description|aria-roledescription|title|placeholder|alt|label|hint|description|message|text|error|detail|subtitle|heading|body|intro|footer|badge|confirmLabel|cancelLabel|emptyText|lead|note|reason|tooltip|name|summary|buttonLabel|caption|buttons|content)$/;

export function sourceFiles(root = ROOT) {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) {
        if (!/(__fixtures__|\/testing|\/fixtures|\/compat|\/test|\/tr|node_modules)$/.test(rel)) walk(rel);
      } else if (/\.(tsx?|cjs|js)$/.test(e.name) && !/\.(test|spec|d)\./.test(e.name) && e.name !== 'tr.cjs') out.push(rel);
    }
  };
  walk('src');
  walk('electron');
  return out.filter((f) => !/^(src\/lib\/i18n\/|electron\/i18n\/index\.cjs$)/.test(f)).sort();
}

function parse(file, root) {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : file.endsWith('.ts') ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
}

const literal = (n) => (n && ts.isStringLiteralLike(n) ? n.text : undefined);

/** Joined `'a' + 'b'` literals count as one literal. */
function constantText(n) {
  if (!n) return undefined;
  if (ts.isParenthesizedExpression(n)) return constantText(n.expression);
  if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const a = constantText(n.left);
    const b = constantText(n.right);
    return a !== undefined && b !== undefined ? a + b : undefined;
  }
  return literal(n);
}

/** @returns {{ keys: {key:string, source:string, file:string, line:number}[], bad: string[] }} every wrapped text. */
export function wrappedTexts(files = sourceFiles(), root = ROOT) {
  const keys = [];
  const bad = [];
  for (const file of files) {
    const sf = parse(file, root);
    if (!/i18n/.test(sf.text)) continue;
    const line = (n) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && Object.hasOwn(CALLS, n.expression.text)) {
        const fn = n.expression.text;
        for (const i of CALLS[fn]) {
          const source = constantText(n.arguments[i]);
          const context = fn === 'tc' ? constantText(n.arguments[0]) : '';
          if (source === undefined || context === undefined) bad.push(`${file}:${line(n)} ${fn}() needs literal texts`);
          else keys.push({ key: context ? `${context}::${source}` : source, source, file, line: line(n) });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return { keys, bad };
}

const looksHuman = (s) => /[A-Za-z]{2}/.test(s) && (/[A-Za-z]{2,}[,.:;?!…’”)]* +[“‘(]?[A-Za-z]/.test(s) || /^[A-Z][a-z]+[a-z…?!.:]*[ ·(),:%\d-]*$/.test(s.trim()));

function inside(n, test) {
  for (let p = n.parent; p; p = p.parent) if (test(p)) return true;
  return false;
}

function isLead(n, text) {
  if (!/[A-Za-z]{2}/.test(text)) return false;
  for (let p = n.parent, child = n; p; child = p, p = p.parent) {
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isLiteralTypeNode(p) || ts.isTypeNode(p)) return false;
    if (ts.isCallExpression(p)) {
      const callee = p.expression.getText();
      if (/^(t|tn|tc|tx|txn)$/.test(callee) && child !== p.expression) return ts.isStringLiteralLike(n) ? false : false;
      if (/^(console\.|require$|import$|localStorage|sessionStorage|document\.(querySelector|getElementById)|ipcMain|ipcRenderer|vi\.|clsx|.*\.(querySelector|querySelectorAll|closest|matches|addEventListener|removeEventListener|setProperty|getPropertyValue|includes|startsWith|endsWith|indexOf|split|test|match|dispatchEvent)$)/.test(callee)) return false;
    }
    if (ts.isNewExpression(p) && /^(RegExp|CustomEvent|Event|Set|Map)$/.test(p.expression.getText())) return false;
    if (ts.isJsxAttribute(p)) {
      const name = p.name.getText();
      if (/^(className|class|id|key|style|type|role|d|viewBox|href|to|src|rel|target|name|data-.*|fill|stroke.*|transform|tone|kind|variant|size|layout|htmlFor|autoComplete|inputMode|panelClassName|bodyClassName)$/.test(name)) return false;
      return TEXT_PROPS.test(name) ? true : looksHuman(text);
    }
    if (ts.isBinaryExpression(p) && /^[!=]==?$/.test(p.operatorToken.getText())) return false;
    if (ts.isCaseClause(p) && p.expression === child) return false;
    if (ts.isPropertyAssignment(p) && p.initializer === child) {
      const name = p.name.getText().replace(/['"]/g, '');
      if (/^(className|id|key|type|kind|icon|channel|path|role)$/.test(name)) return false;
      return looksHuman(text) || (TEXT_PROPS.test(name) && /^[A-Z]/.test(text));
    }
    if (ts.isStatement(p) || ts.isArrowFunction(p)) break;
  }
  return looksHuman(text);
}

/** English texts that are not wrapped. Heuristic: a lead may be a stored value, a log or a prompt. */
export function unwrappedTexts(files = sourceFiles(), root = ROOT) {
  const leads = [];
  for (const file of files) {
    const sf = parse(file, root);
    const add = (n, text) => {
      const clean = text.replace(/\s+/g, ' ').trim();
      leads.push({ file, line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1, text: clean });
    };
    const visit = (n) => {
      if (ts.isJsxText(n)) {
        if (/[A-Za-z]{2}/.test(n.text)) add(n, n.text);
      } else if (ts.isStringLiteralLike(n)) {
        if (isLead(n, n.text)) add(n, n.text);
      } else if (ts.isTemplateExpression(n)) {
        const text = [n.head.text, ...n.templateSpans.map((s) => s.literal.text)].join('{}');
        // "Overdue · {}" is one word and a value: a text all the same.
        if ((isLead(n, text) || isLead(n, text.replace(/\{\}/g, '').trim())) && !inside(n, ts.isTaggedTemplateExpression)) add(n, text);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return leads;
}

export function allowList(root = ROOT) {
  return JSON.parse(fs.readFileSync(path.join(root, 'scripts/i18n/allow.json'), 'utf8'));
}

export function isAllowed(allow, lead) {
  if (lead.text === 'use strict') return true;
  return Object.entries(allow).some(
    ([where, texts]) =>
      (lead.file === where || (where.endsWith('/') && lead.file.startsWith(where))) &&
      (texts === '*' || texts.includes(lead.text)),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.includes('--missing')) {
    const ids = (file) => {
      const found = new Set();
      const sf = parse(file, ROOT);
      const visit = (n) => {
        if (ts.isPropertyAssignment(n)) found.add(ts.isIdentifier(n.name) ? n.name.text : n.name.text);
        ts.forEachChild(n, visit);
      };
      visit(sf);
      return found;
    };
    const { keys, bad } = wrappedTexts();
    bad.forEach((b) => console.log(`BAD ${b}`));
    const report = (label, wanted, have) => {
      const seen = new Set();
      for (const k of wanted) if (!have.has(k.key) && !seen.has(k.key) && seen.add(k.key)) console.log(`MISSING ${label} ${k.file}:${k.line} ${JSON.stringify(k.key)}`);
      const used = new Set(wanted.map((k) => k.key));
      for (const h of have) if (!used.has(h)) console.log(`UNUSED ${label} ${JSON.stringify(h)}`);
    };
    const trDir = path.join(ROOT, 'src/lib/i18n/tr');
    const web = new Set(fs.readdirSync(trDir).filter((f) => f !== 'index.ts').flatMap((f) => [...ids(`src/lib/i18n/tr/${f}`)]));
    report('src', keys.filter((k) => k.file.startsWith('src/')), web);
    report('electron', keys.filter((k) => k.file.startsWith('electron/')), ids('electron/i18n/tr.cjs'));
  } else {
    const allow = allowList();
    const files = sourceFiles().filter((f) => !args.length || args.some((a) => f === a || f.startsWith(a.replace(/\/?$/, '/'))));
    for (const l of unwrappedTexts(files)) if (!isAllowed(allow, l)) console.log(`${l.file}:${l.line} ${l.text.slice(0, 160)}`);
  }
}
