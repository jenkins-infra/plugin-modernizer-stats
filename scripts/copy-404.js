import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_BASE_PATH = '/plugin-modernizer-stats/';
export const PREVIEW_REDIRECT_PARAM = '__pr_redirect';

/**
 * Normalize a Vite base path so it always starts and ends with '/'.
 */
export function normalizeBasePath(basePath) {
  if (typeof basePath !== 'string' || !basePath.trim()) {
    return DEFAULT_BASE_PATH;
  }
  const trimmed = basePath.trim();
  const withLeading = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeading.endsWith('/') ? withLeading : `${withLeading}/`;
}

/**
 * Extract the Vite base path used when building dist/index.html.
 */
export function extractBasePath(indexHtml) {
  const iconMatch = indexHtml.match(/<link\b[^>]*\bhref=["']([^"']*?)jenkins\.svg["']/i);
  if (iconMatch && iconMatch[1]) {
    return normalizeBasePath(iconMatch[1]);
  }
  const assetMatch = indexHtml.match(/<script\b[^>]*\bsrc=["']([^"']*?)assets\//i);
  if (assetMatch && assetMatch[1]) {
    return normalizeBasePath(assetMatch[1]);
  }
  return DEFAULT_BASE_PATH;
}

/**
 * Returns true if the built site is already under a pr-preview subpath.
 */
export function isPreviewBasePath(basePath) {
  return /\/pr-preview\/pr-\d+\/?$/i.test(normalizeBasePath(basePath));
}

function escapeInlineJson(value) {
  return JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026');
}

/**
 * Build an inline head script for the root 404.html that redirects nested
 * PR preview URLs (e.g. /<repo>/pr-preview/pr-123/plugins) to that preview's
 * own index.html so GitHub Pages refreshes load the PR preview bundle.
 */
export function buildPreviewRedirectScript(basePath) {
  const normalizedBase = normalizeBasePath(basePath);
  const serializedBase = escapeInlineJson(normalizedBase);
  const serializedParam = escapeInlineJson(PREVIEW_REDIRECT_PARAM);

  return (
    `<script>` +
    `(function(){` +
    `var base=${serializedBase};` +
    `var param=${serializedParam};` +
    `var escapedBase=base.replace(/[.*+?^$\{}()|[\\]\\\\]/g,'\\\\$&');` +
    `var match=window.location.pathname.match(new RegExp('^'+escapedBase+'pr-preview/pr-([1-9]\\\\d*)(/.*)$'));` +
    `if(!match)return;` +
    `var subPath=match[2];` +
    `if(!subPath||subPath==='/')return;` +
    `if(new URLSearchParams(window.location.search).has(param))return;` +
    `var previewBase=base+'pr-preview/pr-'+match[1]+'/';` +
    `var target=subPath+window.location.search+window.location.hash;` +
    `window.location.replace(previewBase+'?'+param+'='+encodeURIComponent(target));` +
    `})();` +
    `</script>`
  );
}

/**
 * Create the 404.html content from built index.html content.
 * Root builds get the PR preview deep-link redirector injected at the top of <head>;
 * preview builds copy index.html as-is while preserving production routing behavior.
 */
export function create404Html(indexHtml, explicitBasePath) {
  const basePath = explicitBasePath ? normalizeBasePath(explicitBasePath) : extractBasePath(indexHtml);
  if (isPreviewBasePath(basePath)) {
    return indexHtml;
  }

  const scriptTag = buildPreviewRedirectScript(basePath);
  const headMatch = indexHtml.match(/<head(\s[^>]*)?>/i);
  if (headMatch && headMatch.index !== undefined) {
    const insertAt = headMatch.index + headMatch[0].length;
    return `${indexHtml.slice(0, insertAt)}\n    ${scriptTag}${indexHtml.slice(insertAt)}`;
  }

  return `${scriptTag}\n${indexHtml}`;
}

export async function generate404File(distDir) {
  const resolvedDistDir = distDir ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  const indexHtmlPath = path.join(resolvedDistDir, 'index.html');
  const notFoundHtmlPath = path.join(resolvedDistDir, '404.html');

  const indexContent = await readFile(indexHtmlPath, 'utf8');
  const outputContent = create404Html(indexContent);
  await writeFile(notFoundHtmlPath, outputContent, 'utf8');
  return outputContent;
}

const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  try {
    await generate404File();
    console.log('[copy-404] dist/404.html created successfully');
  } catch (err) {
    if (err.code === 'ENOENT') {
      console.error("[ERROR] Required file dist/index.html is missing. Ensure 'vite build' completed successfully.");
    } else {
      console.error(`[ERROR] Failed to copy 404.html: ${err.message}`);
    }
    process.exitCode = 1;
  }
}
