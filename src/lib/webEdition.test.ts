import { describe, expect, it } from 'vitest';
import { README_URL, desktopDownloadUrl, webGuideHref } from './webEdition';

describe('desktopDownloadUrl', () => {
  it('points at the landing page one level above the app base', () => {
    expect(desktopDownloadUrl('/cadence/app/', 'https://example.test/cadence/app/settings')).toBe(
      'https://example.test/cadence/#download',
    );
  });
  it('works without a trailing slash and on the dev server', () => {
    expect(desktopDownloadUrl('/cadence/app', 'https://example.test/x')).toBe('https://example.test/cadence/#download');
    expect(desktopDownloadUrl('/', 'http://localhost:5173/settings')).toBe('http://localhost:5173/#download');
  });
});

describe('webGuideHref', () => {
  it('sends relative README links to GitHub', () => {
    expect(webGuideHref('../README.md')).toBe(README_URL);
    expect(webGuideHref('../README.md#install')).toBe(`${README_URL}#install`);
  });
  it('leaves other links alone', () => {
    expect(webGuideHref('#backups')).toBe('#backups');
    expect(webGuideHref('https://example.test/')).toBe('https://example.test/');
    expect(webGuideHref(undefined)).toBeUndefined();
  });
});
