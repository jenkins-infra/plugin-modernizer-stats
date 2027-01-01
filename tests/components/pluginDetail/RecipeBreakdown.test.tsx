import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Migration } from '../../../src/types';
import RecipeBreakdown from '../../../src/components/pluginDetail/RecipeBreakdown';

function m(status: Migration['migrationStatus'], ts: string): Migration {
  return {
    pluginVersion: '1.0',
    migrationName: 'Setup the Jenkinsfile',
    migrationId: 'io.jenkins.tools.pluginmodernizer.SetupJenkinsfile',
    migrationStatus: status,
    key: `${ts}.json`,
    timestamp: ts,
  };
}

describe('RecipeBreakdown', () => {
  it.each([
    ['Partial', ['success', 'fail']],
    ['Failed', ['fail', 'fail']],
    ['Modernized', ['success', 'success']],
    ['Unknown', ['success', undefined]],
    ['Unknown', ['fail', undefined]],
    ['Unknown', ['success', 'fail', undefined]],
  ] as const)('shows %s for runs %j', (label, statuses) => {
    render(<RecipeBreakdown migrations={statuses.map((s, i) => m(s, `2025-09-0${i + 1}T00-00-00`))} />);
    expect(screen.getAllByRole('cell').at(-1)?.textContent).toMatch(new RegExp(`${label}$`));
  });
});
