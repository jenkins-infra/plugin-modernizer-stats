export const PREVIEW_REDIRECT_PARAM = '__pr_redirect';

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function normalizeBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim() || '/';
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

/**
 * Validates and resolves the `__pr_redirect` query parameter injected by the root
 * GitHub Pages 404.html fallback for nested PR preview URLs.
 *
 * Returns the sanitized same-origin path (including search and hash) within `baseUrl`,
 * or `null` when no redirect parameter is present.
 */
export function resolvePreviewRedirectUrl(currentHref: string, baseUrl: string): string | null {
  let currentUrl: URL;
  try {
    currentUrl = new URL(currentHref);
  } catch {
    return null;
  }

  const rawRedirect = currentUrl.searchParams.get(PREVIEW_REDIRECT_PARAM);
  if (rawRedirect === null) {
    return null;
  }

  const normalizedBase = normalizeBaseUrl(baseUrl);
  const safeFallback = new URL(normalizedBase, currentUrl.origin).pathname;

  if (!rawRedirect || !/^\/(?!\/)/.test(rawRedirect) || rawRedirect.includes('\\') || hasControlChars(rawRedirect)) {
    return safeFallback;
  }

  let resolved: URL;
  try {
    resolved = new URL(`${safeFallback}${rawRedirect.slice(1)}`, currentUrl.origin);
  } catch {
    return safeFallback;
  }

  if (resolved.origin !== currentUrl.origin || !resolved.pathname.startsWith(safeFallback)) {
    return safeFallback;
  }

  return `${resolved.pathname}${resolved.search}${resolved.hash}`;
}

/**
 * Restores a deep-linked PR preview route before React Router mounts.
 */
export function restorePreviewRedirect(baseUrl: string = import.meta.env.BASE_URL): void {
  const target = resolvePreviewRedirectUrl(window.location.href, baseUrl);
  if (target) {
    window.history.replaceState(null, '', target);
  }
}
