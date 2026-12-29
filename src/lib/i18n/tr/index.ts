import { shell } from './shell';

/**
 * Turkish interface texts, one file per area. The key is the English text in the code. A text used in several areas
 * lives in one file only; `catalog.test.ts` fails when two files hold the same key.
 */
export const CATALOG_FILES: Readonly<Record<string, Readonly<Record<string, string>>>> = { shell };

export const TURKISH: Readonly<Record<string, string>> = Object.assign({}, ...Object.values(CATALOG_FILES));
