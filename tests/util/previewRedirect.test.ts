import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  PREVIEW_REDIRECT_PARAM,
  resolvePreviewRedirectUrl,
  restorePreviewRedirect,
} from '../../src/util/previewRedirect';

const ORIGIN = 'https://jenkins-infra.github.io';
const PREVIEW_BASE = '/plugin-modernizer-stats/pr-preview/pr-123/';

function buildHref(redirectValue: string): string {
  return `${ORIGIN}${PREVIEW_BASE}?${PREVIEW_REDIRECT_PARAM}=${encodeURIComponent(redirectValue)}`;
}

describe('resolvePreviewRedirectUrl', () => {
  it('resolves valid nested preview routes within the preview base path', () => {
    expect(resolvePreviewRedirectUrl(buildHref('/plugins'), PREVIEW_BASE)).toBe(
      '/plugin-modernizer-stats/pr-preview/pr-123/plugins'
    );
    expect(resolvePreviewRedirectUrl(buildHref('/plugins/git-client'), PREVIEW_BASE)).toBe(
      '/plugin-modernizer-stats/pr-preview/pr-123/plugins/git-client'
    );
    expect(resolvePreviewRedirectUrl(buildHref('/recipes/io.jenkins.tools.AddCodeOwner'), PREVIEW_BASE)).toBe(
      '/plugin-modernizer-stats/pr-preview/pr-123/recipes/io.jenkins.tools.AddCodeOwner'
    );
  });

  it('preserves query parameters and URL hashes on valid preview routes', () => {
    const resolved = resolvePreviewRedirectUrl(
      buildHref('/plugins/git-client?tab=raw&filter=failed#history'),
      PREVIEW_BASE
    );
    expect(resolved).toBe(
      '/plugin-modernizer-stats/pr-preview/pr-123/plugins/git-client?tab=raw&filter=failed#history'
    );
  });

  it('blocks external URL redirects and protocol-relative inputs (//evil.com)', () => {
    expect(resolvePreviewRedirectUrl(buildHref('//evil.com'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('//evil.com/phishing'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('https://evil.com/phishing'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('javascript:alert(1)'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
  });

  it('blocks backslash and control-character inputs', () => {
    expect(resolvePreviewRedirectUrl(buildHref('/\\evil.com'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('/plugins\\nested'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('/plugins\nSet-Cookie:x'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('/plugins\r\n/test'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('/plugins\x00test'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('/plugins\x7ftest'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
  });

  it('blocks path traversal (/../../outside) and keeps redirect within preview base', () => {
    expect(resolvePreviewRedirectUrl(buildHref('/../../outside'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('/../../../etc/passwd'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('/plugins/../../outside'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('/plugins/../recipes'), PREVIEW_BASE)).toBe(
      '/plugin-modernizer-stats/pr-preview/pr-123/recipes'
    );
  });

  it('blocks encoded path traversal (/%2e%2e/outside)', () => {
    expect(resolvePreviewRedirectUrl(buildHref('/%2e%2e/outside'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('/%2e%2e/%2e%2e/outside'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
    expect(resolvePreviewRedirectUrl(buildHref('/%2E%2E/outside'), PREVIEW_BASE)).toBe(PREVIEW_BASE);
  });

  it('returns null for invalid currentHref or missing redirect parameter', () => {
    expect(resolvePreviewRedirectUrl('not-a-valid-url', PREVIEW_BASE)).toBeNull();
    expect(resolvePreviewRedirectUrl('', PREVIEW_BASE)).toBeNull();
    expect(resolvePreviewRedirectUrl(`${ORIGIN}${PREVIEW_BASE}plugins`, PREVIEW_BASE)).toBeNull();
    expect(resolvePreviewRedirectUrl(`${ORIGIN}${PREVIEW_BASE}?other=1`, PREVIEW_BASE)).toBeNull();
  });

  it('falls back to base path when redirect parameter is empty', () => {
    expect(resolvePreviewRedirectUrl(`${ORIGIN}${PREVIEW_BASE}?${PREVIEW_REDIRECT_PARAM}=`, PREVIEW_BASE)).toBe(
      PREVIEW_BASE
    );
  });

  it('normalizes base URL leading and trailing slashes', () => {
    expect(resolvePreviewRedirectUrl(buildHref('/plugins'), 'plugin-modernizer-stats/pr-preview/pr-123')).toBe(
      '/plugin-modernizer-stats/pr-preview/pr-123/plugins'
    );

    expect(resolvePreviewRedirectUrl(buildHref('/plugins'), '/plugin-modernizer-stats/pr-preview/pr-123')).toBe(
      '/plugin-modernizer-stats/pr-preview/pr-123/plugins'
    );

    expect(resolvePreviewRedirectUrl(buildHref('/../../outside'), 'plugin-modernizer-stats/pr-preview/pr-123')).toBe(
      '/plugin-modernizer-stats/pr-preview/pr-123/'
    );
  });
});

describe('restorePreviewRedirect', () => {
  let replaceStateSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    replaceStateSpy = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  });

  afterEach(() => {
    replaceStateSpy.mockRestore();
  });

  it('updates browser history when __pr_redirect is present and valid', () => {
    const originalUrl = window.location.href;
    window.history.replaceState(null, '', '/');
    replaceStateSpy.mockClear();

    // Point window.location at preview URL with redirect query param via jsdom URL helper
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL(buildHref('/plugins/git-client?tab=metrics#top')),
    });

    restorePreviewRedirect(PREVIEW_BASE);

    expect(replaceStateSpy).toHaveBeenCalledTimes(1);
    expect(replaceStateSpy).toHaveBeenCalledWith(
      null,
      '',
      '/plugin-modernizer-stats/pr-preview/pr-123/plugins/git-client?tab=metrics#top'
    );

    Object.defineProperty(window, 'location', {
      configurable: true,
      value: new URL(originalUrl),
    });
  });

  it('does not call history.replaceState when no redirect param is present', () => {
    restorePreviewRedirect(PREVIEW_BASE);
    expect(replaceStateSpy).not.toHaveBeenCalled();
  });
});
