import { describe, it, expect } from 'vitest';
import {
  extractBasePath,
  isPreviewBasePath,
  create404Html,
  normalizeBasePath,
  PREVIEW_REDIRECT_PARAM,
} from '../../scripts/copy-404.js';

const PROD_INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/plugin-modernizer-stats/jenkins.svg" />
    <title>Plugin Modernizer Stats</title>
    <script type="module" crossorigin src="/plugin-modernizer-stats/assets/index-abc123.js"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

const PREVIEW_INDEX_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/plugin-modernizer-stats/pr-preview/pr-123/jenkins.svg" />
    <title>Plugin Modernizer Stats</title>
    <script type="module" crossorigin src="/plugin-modernizer-stats/pr-preview/pr-123/assets/index-def456.js"></script>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

describe('scripts/copy-404.js', () => {
  it('extracts base paths from built index.html', () => {
    expect(extractBasePath(PROD_INDEX_HTML)).toBe('/plugin-modernizer-stats/');
    expect(extractBasePath(PREVIEW_INDEX_HTML)).toBe('/plugin-modernizer-stats/pr-preview/pr-123/');
    expect(normalizeBasePath('custom-repo')).toBe('/custom-repo/');
  });

  it('detects preview base paths accurately', () => {
    expect(isPreviewBasePath('/plugin-modernizer-stats/pr-preview/pr-123/')).toBe(true);
    expect(isPreviewBasePath('/custom-repo/pr-preview/pr-42')).toBe(true);
    expect(isPreviewBasePath('/plugin-modernizer-stats/')).toBe(false);
  });

  it('injects preview redirect script at the start of <head> for root builds', () => {
    const output = create404Html(PROD_INDEX_HTML);
    expect(output).toContain(PREVIEW_REDIRECT_PARAM);
    expect(output).toContain('pr-preview/pr-([1-9]');
    expect(output.indexOf(PREVIEW_REDIRECT_PARAM)).toBeLessThan(output.indexOf('/assets/index-abc123.js'));
  });

  it('copies preview index.html unchanged without injecting nested redirect script', () => {
    const output = create404Html(PREVIEW_INDEX_HTML);
    expect(output).toBe(PREVIEW_INDEX_HTML);
    expect(output).not.toContain(PREVIEW_REDIRECT_PARAM);
  });

  it('redirects nested PR preview URLs via generated script while leaving production routes untouched', () => {
    const html = create404Html(PROD_INDEX_HTML);
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch).not.toBeNull();

    const runScript = (pathname: string, search = '', hash = '') => {
      const replaceMock = (url: string) => {
        redirectedTo = url;
      };
      let redirectedTo: string | null = null;
      const fakeWindow = {
        location: {
          pathname,
          search,
          hash,
          replace: replaceMock,
        },
      };
      const fn = new Function('window', 'URLSearchParams', scriptMatch![1]);
      fn(fakeWindow, URLSearchParams);
      return redirectedTo;
    };

    // Nested preview URL redirects to that preview's index.html with encoded subpath
    expect(runScript('/plugin-modernizer-stats/pr-preview/pr-123/plugins/git', '?tab=raw', '#top')).toBe(
      '/plugin-modernizer-stats/pr-preview/pr-123/?__pr_redirect=%2Fplugins%2Fgit%3Ftab%3Draw%23top'
    );

    // Production deep links and non-preview paths do NOT redirect (handled by production SPA)
    expect(runScript('/plugin-modernizer-stats/plugins')).toBeNull();
    expect(runScript('/plugin-modernizer-stats/nonexistent')).toBeNull();

    // Preview root slash does not loop
    expect(runScript('/plugin-modernizer-stats/pr-preview/pr-999/')).toBeNull();
    // Existing redirect param does not loop
    expect(runScript('/plugin-modernizer-stats/pr-preview/pr-999/plugins', '?__pr_redirect=%2Fplugins')).toBeNull();
  });
});
