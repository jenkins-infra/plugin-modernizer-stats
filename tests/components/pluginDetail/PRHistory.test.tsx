import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Migration } from '../../../src/types';
import PRHistory from '../../../src/components/pluginDetail/PRHistory';
import { formatTimestamp } from '../../../src/util/format';

function m(timestamp: string, prNumber: number): Migration {
  return {
    pluginVersion: '1.0',
    migrationName: 'Setup Dependabot',
    migrationId: 'io.jenkins.tools.pluginmodernizer.SetupDependabot',
    migrationStatus: 'success',
    pullRequestUrl: `https://github.com/jenkinsci/diawi-upload-plugin/pull/${prNumber}`,
    pullRequestStatus: 'open',
    key: `${timestamp}.json`,
    timestamp,
  };
}

describe('PRHistory', () => {
  it('lists a PR shared by several migrations once, with the latest date', () => {
    render(
      <PRHistory migrations={[m('2025-07-01T00-00-00', 5), m('2025-09-01T00-00-00', 5), m('2025-08-01T00-00-00', 6)]} />
    );

    expect(screen.getByText('PR History (2)')).toBeDefined();
    expect(screen.getAllByText('pull/5')).toHaveLength(1);
    expect(screen.getByText('pull/6')).toBeDefined();
    expect(screen.getByText(formatTimestamp('2025-09-01T00-00-00'))).toBeDefined();
    expect(screen.queryByText(formatTimestamp('2025-07-01T00-00-00'))).toBeNull();
  });
});
