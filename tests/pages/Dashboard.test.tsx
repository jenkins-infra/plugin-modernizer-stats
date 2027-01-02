import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../src/lib/dataClient', () => ({
  dataClient: {
    getSummary: vi.fn(),
  },
}));

vi.mock('echarts-for-react', () => ({
  default: (props: { option: Record<string, unknown> }) => (
    <div data-testid="echarts-mock" data-option={JSON.stringify(props.option)} />
  ),
}));

import { dataClient } from '../../src/lib/dataClient';
import Dashboard from '../../src/pages/Dashboard';

const mockClient = vi.mocked(dataClient);

const mockSummary = {
  schemaVersion: '1.0.0',
  generatedAt: '2026-08-03T04:34:07Z',
  dataSource: 'https://github.com/jenkins-infra/metadata-plugin-modernizer',
  meta: {
    source_sha256: '9c31eaa56c00ebdf32234379e3a0acb7c40e37291588a515fe20d223b890c4d9',
    parsed_at: '2026-08-03T04:34:07Z',
  },
  overview: {
    totalPlugins: 431,
    totalMigrations: 1459,
    successfulMigrations: 864,
    failedMigrations: 595,
    successRate: 59.22,
  },
  pullRequests: { totalPRs: 693, openPRs: 78, closedPRs: 32, mergedPRs: 583, mergeRate: 84.13 },
  failuresByRecipe: [
    { recipeId: 'io.jenkins.tools.pluginmodernizer.SetupJenkinsfile', failures: 522 },
    { recipeId: 'io.jenkins.tools.pluginmodernizer.UpgradeNextMajorParentVersion', failures: 32 },
  ],
  pluginsWithFailedMigrations: ['absint-a3', 'syslog-logger'],
  timeline: [
    { month: '2025-06', success: 1, fail: 1, total: 2 },
    { month: '2025-07', success: 164, fail: 377, total: 541 },
    { month: '2025-08', success: 50, fail: 5, total: 55 },
  ],
  tags: [
    { tag: 'skip-verification', count: 794 },
    { tag: 'chore', count: 794 },
    { tag: 'dependencies', count: 467 },
    { tag: 'migration', count: 298 },
  ],
  recipes: [
    { recipeId: 'io.jenkins.tools.pluginmodernizer.SetupJenkinsfile', total: 624, success: 102, fail: 522 },
    { recipeId: 'io.jenkins.tools.pluginmodernizer.AddCodeOwner', total: 13, success: 11, fail: 1 },
  ],
};

function renderDashboard() {
  return render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockClient.getSummary.mockResolvedValue({ ok: true, data: mockSummary });
});

describe('Dashboard', () => {
  it('shows skeleton while loading', () => {
    mockClient.getSummary.mockReturnValue(new Promise(() => {}));

    renderDashboard();

    const skeletons = document.querySelectorAll('.MuiSkeleton-root');
    expect(skeletons.length).toBeGreaterThan(0);
    console.log(`  Dashboard : ${skeletons.length} skeletons rendered while loading`);
  });

  it('renders stat cards on successful data load', async () => {
    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Total Plugins')).toBeDefined();
    });

    expect(screen.getByText('Total Migrations')).toBeDefined();
    expect(screen.getByText('Successful Migrations')).toBeDefined();
    expect(screen.getByText('Failed Migrations')).toBeDefined();
    console.log('  Dashboard : all stat card labels rendered');
  });

  it('renders pull request stats in the footer summary', async () => {
    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText(/Pull requests/)).toBeDefined();
    });
    expect(screen.getByText(/Open/)).toBeDefined();
    expect(screen.getByText(/Merged/)).toBeDefined();
    expect(screen.getByText(/Closed/)).toBeDefined();

    expect(screen.getByText('693')).toBeDefined();
    expect(screen.getByText('78')).toBeDefined();
    expect(screen.getByText('583')).toBeDefined();
    expect(screen.getByText('32')).toBeDefined();
    console.log('  Dashboard : footer shows 693 pull requests, 78 open, 583 merged, 32 closed');
  });

  it('omits the pull request stats when the report has no pullRequests block', async () => {
    const { pullRequests, ...withoutPRs } = mockSummary;
    void pullRequests;
    mockClient.getSummary.mockResolvedValue({ ok: true, data: withoutPRs as typeof mockSummary });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Total Plugins')).toBeDefined();
    });
    expect(screen.queryByText(/Pull requests/)).toBeNull();
    console.log('  Dashboard : no pull request stats when the report omits pullRequests');
  });

  it('does not repeat plugin and migration totals in the footer summary', async () => {
    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Total Plugins')).toBeDefined();
    });
    expect(screen.queryByText(/^Plugins:/)).toBeNull();
    expect(screen.queryByText(/^Migrations:/)).toBeNull();
    console.log('  Dashboard : footer no longer duplicates the plugin and migration stat cards');
  });

  it('renders data freshness banner', async () => {
    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText(/Data generated/)).toBeDefined();
    });

    expect(screen.getByText('metadata-plugin-modernizer')).toBeDefined();
    console.log('  Dashboard : data freshness banner rendered');
  });

  it('renders ECharts chart components', async () => {
    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Total Plugins')).toBeDefined();
    });

    const charts = screen.getAllByTestId('echarts-mock');
    expect(charts.length).toBeGreaterThanOrEqual(2);
    console.log(`  Dashboard : ${charts.length} ECharts components rendered`);
  });

  it('stacks runs without a recorded outcome as Other in Recipe Performance', async () => {
    renderDashboard();

    const charts = await screen.findAllByTestId('echarts-mock');
    const performance = charts
      .map((chart) => JSON.parse(chart.getAttribute('data-option')!))
      .find((option) => option.yAxis?.type === 'category');

    expect(performance).toMatchObject({
      yAxis: { data: ['SetupJenkinsfile', 'AddCodeOwner'] },
      series: [
        { name: 'Success', stack: 'total', data: [102, 11] },
        { name: 'Failures', stack: 'total', data: [522, 1] },
        { name: 'Other', stack: 'total', data: [0, 1] },
      ],
    });
  });

  it.each([
    { successfulMigrations: 814, expected: ['Success', 'Failed', 'Other'] },
    { successfulMigrations: 864, expected: ['Success', 'Failed'] },
  ])('shows $expected in the status chart', async ({ successfulMigrations, expected }) => {
    mockClient.getSummary.mockResolvedValue({
      ok: true,
      data: { ...mockSummary, overview: { ...mockSummary.overview, successfulMigrations } },
    });
    renderDashboard();

    const [statusChart] = await screen.findAllByTestId('echarts-mock');
    const option = JSON.parse(statusChart.dataset.option ?? '{}');
    expect(option.series[0].data.map((d: { name: string }) => d.name)).toEqual(expected);
  });

  it('shows months with no migrations as empty in the timeline', async () => {
    mockClient.getSummary.mockResolvedValue({
      ok: true,
      data: {
        ...mockSummary,
        timeline: [
          { month: '2025-11', success: 5, fail: 2, total: 7 },
          { month: '2026-01', success: 300, fail: 12, total: 312 },
        ],
      },
    });

    renderDashboard();

    const charts = await screen.findAllByTestId('echarts-mock');
    const timeline = charts
      .map((chart) => JSON.parse(chart.getAttribute('data-option')!))
      .find((option) => option.xAxis?.data);
    expect(timeline.xAxis.data).toEqual(['2025-11', '2025-12', '2026-01']);
    expect(timeline.series[0].data).toEqual([5, 0, 300]);
    expect(timeline.series[1].data).toEqual([2, 0, 12]);
  });

  it('loads its data through the shared data client', async () => {
    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Total Plugins')).toBeDefined();
    });
    expect(mockClient.getSummary).toHaveBeenCalledTimes(1);
    console.log('  Dashboard : data loaded through dataClient.getSummary');
  });

  it('shows error state on fetch failure', async () => {
    mockClient.getSummary.mockResolvedValue({ ok: false, error: 'HTTP 500: Internal Server Error' });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Unable to fetch data')).toBeDefined();
    });

    expect(screen.getByText('Retry')).toBeDefined();
    console.log('  Dashboard : error state displayed with Retry button');
  });

  it('shows error state when the request times out', async () => {
    mockClient.getSummary.mockResolvedValue({ ok: false, error: 'Request timed out after 10000ms' });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Unable to fetch data')).toBeDefined();
    });
    console.log('  Dashboard : timeout from dataClient shows the error state');
  });

  it('renders top failing recipes section', async () => {
    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Total Plugins')).toBeDefined();
    });

    expect(screen.getByText(/SetupJenkinsfile/)).toBeDefined();
    console.log('  Dashboard : top failing recipes includes SetupJenkinsfile');
  });
});
