'use strict';

/**
 * Interface texts of the main process (menus, dialogs, notifications, errors shown on screen). Same rules as
 * `src/lib/i18n/index.ts`: the English text is the source, the key and the fallback; call with literals, at the
 * moment the text is needed, because the language can change while the app runs.
 *
 * Answers to assistants (MCP), logs, stored values and file names never go through here.
 */

const fs = require('fs');
const path = require('path');
const TURKISH = require('./tr.cjs');

/** Own file under userData: older builds never read it, and it holds no user content. */
const LANGUAGE_FILENAME = 'ui-language.json';

/** @typedef {'en' | 'tr'} UiLanguage */

/** @type {UiLanguage} */
let current = 'en';

/** @param {unknown} value @returns {UiLanguage} */
function normalizeLanguage(value) {
  return value === 'tr' ? 'tr' : 'en';
}

function getLanguage() {
  return current;
}

/** @param {unknown} value @returns {boolean} whether the language changed */
function setLanguage(value) {
  const next = normalizeLanguage(value);
  const changed = next !== current;
  current = next;
  return changed;
}

/** The language of the last run, for menus drawn before the window reports its own. @param {string} userDataDir */
function loadLanguage(userDataDir) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(userDataDir, LANGUAGE_FILENAME), 'utf8'));
    setLanguage(raw && typeof raw === 'object' ? raw.language : 'en');
  } catch {
    setLanguage('en');
  }
  return current;
}

/** @param {string} userDataDir @returns {boolean} */
function saveLanguage(userDataDir) {
  const target = path.join(userDataDir, LANGUAGE_FILENAME);
  const tmp = `${target}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify({ language: current })}\n`, 'utf8');
    fs.renameSync(tmp, target);
    return true;
  } catch (err) {
    console.warn('[cadence] could not store the interface language', err);
    return false;
  }
}

/** @param {string} key @returns {string | undefined} */
function lookup(key) {
  if (current !== 'tr') return undefined;
  return Object.prototype.hasOwnProperty.call(TURKISH, key) ? TURKISH[key] || undefined : undefined;
}

/** @param {string} text @param {Record<string, unknown>} [vars] */
function fill(text, vars) {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole,
  );
}

/** @param {string} source @param {Record<string, unknown>} [vars] */
function t(source, vars) {
  return fill(lookup(source) ?? source, vars);
}

/** @param {string} context @param {string} source @param {Record<string, unknown>} [vars] */
function tc(context, source, vars) {
  return fill(lookup(`${context}::${source}`) ?? lookup(source) ?? source, vars);
}

/** @param {number} count @param {string} one @param {string} other @param {Record<string, unknown>} [vars] */
function tn(count, one, other, vars) {
  return t(count === 1 ? one : other, { n: count, ...vars });
}

/** Locale for dates on screen; `undefined` keeps the system's own format. */
function displayLocale() {
  return current === 'tr' ? 'tr-TR' : undefined;
}

/** Extra `loadFile` query of the small static pages (`pageText.js` reads it); nothing in English. */
function pageLanguageQuery() {
  return current === 'tr' ? { lang: 'tr' } : {};
}

module.exports = { pageLanguageQuery, LANGUAGE_FILENAME, getLanguage, setLanguage, loadLanguage, saveLanguage, t, tc, tn, displayLocale };
