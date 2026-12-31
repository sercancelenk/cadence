import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('a navigation is never a React transition: the page that is left could stay up and take typing nobody saves', () => {
  expect(readFileSync('src/App.tsx', 'utf8')).toMatch(/<HistoryRouter [^>]*useTransitions=\{false\}/);
});
