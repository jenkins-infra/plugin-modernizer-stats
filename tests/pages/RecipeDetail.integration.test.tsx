import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReportJson } from '../../src/types';

const REPORT_URL = 'https://jenkins-infra.github.io/metadata-plugin-modernizer/report.json';

/**
 * Integration tests that fetch the real report.json and validate
 * RecipeDetail page data flows correctly through dataClient.
 */
describe('RecipeDetail integration (real report.json)', () => {
  let realReport: ReportJson;

  beforeEach(async () => {
    vi.resetModules();
    vi.restoreAllMocks();

    const res = await fetch(REPORT_URL);
    if (!res.ok) {
      throw new Error(`Failed to fetch report.json: HTTP ${res.status} ${res.statusText}`);
    }
    realReport = (await res.json()) as ReportJson;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(realReport),
      })
    );
  });

  it('getRecipe returns consistent data for all recipes', async () => {
    const { dataClient } = await import('../../src/lib/dataClient');

    for (const [recipeId, rawRecipe] of Object.entries(realReport.recipes)) {
      const result = await dataClient.getRecipe(recipeId);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;

      expect(result.data.recipeId).toBe(recipeId);
      expect(result.data.totalApplications).toBe(rawRecipe.totalApplications);
      expect(result.data.successCount).toBe(rawRecipe.successCount);
      expect(result.data.failureCount).toBe(rawRecipe.failureCount);
      expect(result.data.plugins).toHaveLength(rawRecipe.plugins.length);
    }

    console.log(`  RecipeDetail integration : validated ${Object.keys(realReport.recipes).length} recipes`);
  });

  it('getRecipe returns null data for invalid recipe ID', async () => {
    const { dataClient } = await import('../../src/lib/dataClient');

    const result = await dataClient.getRecipe('io.jenkins.tools.pluginmodernizer.NonExistentRecipe');
    expect(result).toEqual({ ok: true, data: null });
  });

  it('success + failure counts are within totalApplications for all recipes', async () => {
    const { dataClient } = await import('../../src/lib/dataClient');

    for (const recipeId of Object.keys(realReport.recipes)) {
      const result = await dataClient.getRecipe(recipeId);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;

      const { successCount, failureCount, totalApplications } = result.data;
      expect(successCount + failureCount).toBeLessThanOrEqual(totalApplications);
    }

    console.log('  RecipeDetail integration : success + failure <= total for all recipes');
  });

  it('plugin entries have required fields with valid data', async () => {
    const { dataClient } = await import('../../src/lib/dataClient');
    const timestampPattern = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/;

    const recipeId = Object.keys(realReport.recipes).find((id) => realReport.recipes[id].plugins.length > 0);
    expect(recipeId).toBeDefined();

    const result = await dataClient.getRecipe(recipeId!);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    for (const plugin of result.data.plugins) {
      expect(plugin.pluginName).toBeTruthy();
      expect(plugin.timestamp).toMatch(timestampPattern);
    }

    console.log(`  RecipeDetail integration : plugin entries have valid pluginName and timestamp`);
  });
});
