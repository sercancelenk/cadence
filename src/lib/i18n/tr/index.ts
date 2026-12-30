import { agentAccess } from './agentAccess';
import { ai } from './ai';
import { common } from './common';
import { editor } from './editor';
import { labels } from './labels';
import { notes } from './notes';
import { people } from './people';
import { settings } from './settings';
import { shell } from './shell';
import { tasks } from './tasks';
import { tools } from './tools';

/**
 * Turkish interface texts, one file per area. The key is the English text in the code. A text used in several areas
 * lives in `common.ts`; `catalog.test.ts` fails when two files hold the same key.
 */
export const CATALOG_FILES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  agentAccess,
  ai,
  common,
  editor,
  labels,
  notes,
  people,
  settings,
  shell,
  tasks,
  tools,
};

export const TURKISH: Readonly<Record<string, string>> = Object.assign({}, ...Object.values(CATALOG_FILES));
