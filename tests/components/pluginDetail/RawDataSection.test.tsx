import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import RawDataSection from '../../../src/components/pluginDetail/RawDataSection';
import type { PluginReport } from '../../../src/types';

vi.mock('../../../src/hooks/useMetadata', () => ({
  useFailedMigrations: vi.fn(() => ({ data: null, error: null, loading: false })),
}));

const plugin: PluginReport = {
  pluginName: 'example',
  pluginRepository: 'https://github.com/example/example',
  totalMigrations: 1,
  successCount: 1,
  failCount: 0,
  latestMigration: '2026-01-02T03-04-05',
  migrations: [
    {
      pluginVersion: '1.0',
      migrationName: 'SetupJenkinsfile',
      migrationId: 'io.jenkins.SetupJenkinsfile',
      migrationStatus: 'success',
      key: '2026-01-02.json',
      timestamp: '2026-01-02T03-04-05',
      defaultBranch: 'main',
    },
  ],
};

describe('RawDataSection', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('preserves complete migration records in the JSON preview', () => {
    render(<RawDataSection plugin={plugin} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'aggregated_migrations.json' })[1]);

    const preview = screen.getByText(/SetupJenkinsfile/).textContent ?? '';
    expect(preview).toContain('"timestamp": "2026-01-02T03-04-05"');
    expect(preview).toContain('"defaultBranch": "main"');
    expect(preview).toContain('"key": "2026-01-02.json"');
  });

  it('uses the complete raw migration records for the downloaded JSON', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:raw-migrations');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { ...URL, createObjectURL, revokeObjectURL });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    render(<RawDataSection plugin={plugin} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'aggregated_migrations.json' })[0]);

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    const exportedBlob = createObjectURL.mock.calls[0][0] as Blob;
    const exported = JSON.parse(await exportedBlob.text());
    expect(exported.migrations[0]).toMatchObject({
      timestamp: '2026-01-02T03-04-05',
      defaultBranch: 'main',
      key: '2026-01-02.json',
    });

    vi.unstubAllGlobals();
  });

  it('prefers raw aggregated records when normalized migrations differ', () => {
    const rawMigration = { ...plugin.migrations[0], checkRunsSummary: 'success' as const };
    render(<RawDataSection plugin={{ ...plugin, migrations: [], rawAggregatedMigrations: [rawMigration] }} />);

    fireEvent.click(screen.getAllByRole('button', { name: 'aggregated_migrations.json' })[1]);

    expect(screen.getByText(/SetupJenkinsfile/).textContent).toContain('checkRunsSummary');
  });
});
