import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Migration } from '../../../src/types';
import MigrationTimeline from '../../../src/components/pluginDetail/MigrationTimeline';

vi.mock('echarts-for-react', () => ({
  default: (props: { option: Record<string, unknown> }) => (
    <div data-testid="echarts-mock" data-option={JSON.stringify(props.option)} />
  ),
}));

describe('MigrationTimeline', () => {
  it('shows months with no migrations as empty', () => {
    const migrations = [
      { migrationStatus: 'success', timestamp: '2025-11-05T13-47-45' },
      { migrationStatus: 'fail', timestamp: '2026-01-02T14-34-52' },
    ] as Migration[];

    render(<MigrationTimeline migrations={migrations} />);

    const option = JSON.parse(screen.getByTestId('echarts-mock').getAttribute('data-option')!);
    expect(option.xAxis.data).toEqual(['2025-11', '2025-12', '2026-01']);
    expect(option.series[0].data).toEqual([1, 0, 0]);
    expect(option.series[1].data).toEqual([0, 0, 1]);
  });
});
