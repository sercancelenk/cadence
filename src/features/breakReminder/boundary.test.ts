import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = __dirname;
const FORBIDDEN = /from\s+['"][^'"]*(core\/model|\/model['"]|AppDataContext|backup|sync|import|export)[^'"]*['"]/i;

describe('break reminder isolation', () => {
  it('imports nothing from workspace data, backup, sync, import or export modules', () => {
    const sources = readdirSync(DIR).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f));
    expect(sources.length).toBeGreaterThan(4);
    for (const file of sources) {
      const bad = readFileSync(join(DIR, file), 'utf8')
        .split('\n')
        .filter((line) => /^\s*import\b/.test(line) && FORBIDDEN.test(line));
      expect({ file, bad }).toEqual({ file, bad: [] });
    }
  });
});
