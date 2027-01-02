import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { RecipeReport } from '../../../src/types';
import RecipePluginsTable from '../../../src/components/recipeDetail/RecipePluginsTable';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

const addCodeOwnerPlugins: RecipeReport['plugins'] = [
  { pluginName: 'build-blocker-plugin', status: 'success', timestamp: '2026-01-12T17-19-54' },
  { pluginName: 'probely-security', status: 'success', timestamp: '2025-09-02T15-43-31' },
  { pluginName: 'ec2-fleet', status: 'success', timestamp: '2025-07-29T16-31-26' },
  { pluginName: 'syslog-logger', status: 'fail', timestamp: '2025-07-07T08-14-40' },
  { pluginName: 'pipeline-keep-running-step', status: '', timestamp: '2025-06-24T07-19-20' },
];

const addCodeOwnerRecipe: RecipeReport = {
  recipeId: 'io.jenkins.tools.pluginmodernizer.AddCodeOwner',
  totalApplications: 13,
  successCount: 11,
  failureCount: 1,
  plugins: addCodeOwnerPlugins,
};

function renderTable(recipe: RecipeReport = addCodeOwnerRecipe) {
  return render(
    <MemoryRouter>
      <RecipePluginsTable recipe={recipe} />
    </MemoryRouter>
  );
}

describe('RecipePluginsTable', () => {
  it('renders the section title with plugin count', () => {
    renderTable();
    expect(screen.getByText('Affected Plugins (5)')).toBeDefined();
    console.log('  RecipePluginsTable : "Affected Plugins (5)" rendered');
  });

  it('renders table headers', () => {
    renderTable();
    expect(screen.getByText('Plugin')).toBeDefined();
    expect(screen.getByText('Status')).toBeDefined();
    expect(screen.getByText('Date')).toBeDefined();
    console.log('  RecipePluginsTable : Plugin, Status, Date headers rendered');
  });

  it('renders all real AddCodeOwner plugin names', () => {
    renderTable();
    expect(screen.getByText('build-blocker-plugin')).toBeDefined();
    expect(screen.getByText('probely-security')).toBeDefined();
    expect(screen.getByText('ec2-fleet')).toBeDefined();
    expect(screen.getByText('syslog-logger')).toBeDefined();
    expect(screen.getByText('pipeline-keep-running-step')).toBeDefined();
    console.log('  RecipePluginsTable : all 5 real plugin names rendered');
  });

  it('shows correct status chips for each status type', () => {
    renderTable();
    expect(screen.getAllByText('\u2713 Success').length).toBe(3);
    expect(screen.getByText('\u2717 Failed')).toBeDefined();
    expect(screen.getByText('? Unknown')).toBeDefined();
    console.log('  RecipePluginsTable : 3x Success, 1x Failed, 1x Unknown');
  });

  it('sorts plugins by timestamp descending (newest first)', () => {
    renderTable();
    const dataRows = screen.getAllByRole('button');
    expect(dataRows[0].textContent).toContain('build-blocker-plugin');
    expect(dataRows[1].textContent).toContain('probely-security');
    expect(dataRows[2].textContent).toContain('ec2-fleet');
    expect(dataRows[3].textContent).toContain('syslog-logger');
    expect(dataRows[4].textContent).toContain('pipeline-keep-running-step');
    console.log('  RecipePluginsTable : sorted newest first (2026-01 > 2025-09 > 2025-07 > 2025-07 > 2025-06)');
  });

  it('navigates to plugin detail on row click', () => {
    mockNavigate.mockClear();
    renderTable();
    fireEvent.click(screen.getByText('build-blocker-plugin'));
    expect(mockNavigate).toHaveBeenCalledWith('/plugins/build-blocker-plugin');
    console.log('  RecipePluginsTable : row click navigates to /plugins/build-blocker-plugin');
  });

  it('navigates on Enter key press', () => {
    mockNavigate.mockClear();
    renderTable();
    const row = screen.getByText('build-blocker-plugin').closest('tr')!;
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(mockNavigate).toHaveBeenCalledWith('/plugins/build-blocker-plugin');
    console.log('  RecipePluginsTable : Enter key triggers navigation');
  });

  it('navigates on Space key press', () => {
    mockNavigate.mockClear();
    renderTable();
    const row = screen.getByText('syslog-logger').closest('tr')!;
    fireEvent.keyDown(row, { key: ' ' });
    expect(mockNavigate).toHaveBeenCalledWith('/plugins/syslog-logger');
    console.log('  RecipePluginsTable : Space key triggers navigation');
  });

  it('rows have role="button" and tabIndex for keyboard accessibility', () => {
    renderTable();
    const row = screen.getByText('build-blocker-plugin').closest('tr')!;
    expect(row.getAttribute('role')).toBe('button');
    expect(row.getAttribute('tabindex')).toBe('0');
    console.log('  RecipePluginsTable : rows have role="button" and tabIndex=0');
  });

  it('returns null when plugins array is empty', () => {
    const empty: RecipeReport = { ...addCodeOwnerRecipe, plugins: [] };
    const { container } = renderTable(empty);
    expect(container.innerHTML).toBe('');
    console.log('  RecipePluginsTable : returns null for empty plugins');
  });

  it('formats real timestamps as dates', () => {
    renderTable();
    expect(screen.getByText('2026-01-12')).toBeDefined();
    expect(screen.getByText('2025-09-02')).toBeDefined();
    expect(screen.getByText('2025-07-29')).toBeDefined();
    expect(screen.getByText('2025-07-07')).toBeDefined();
    expect(screen.getByText('2025-06-24')).toBeDefined();
    console.log('  RecipePluginsTable : all 5 real timestamps formatted as YYYY-MM-DD');
  });

  it('filters plugins by search text and shows empty message when none match', () => {
    renderTable();
    const input = screen.getByPlaceholderText('Filter plugins…');
    fireEvent.change(input, { target: { value: 'syslog' } });
    expect(screen.getByText('syslog-logger')).toBeDefined();
    expect(screen.queryByText('build-blocker-plugin')).toBeNull();

    fireEvent.change(input, { target: { value: 'no-such-plugin' } });
    expect(screen.getByText('No matching plugins')).toBeDefined();
  });

  it('paginates when there are more than 25 plugins', () => {
    const manyPlugins: RecipeReport = {
      ...addCodeOwnerRecipe,
      plugins: Array.from({ length: 30 }, (_, i) => ({
        pluginName: `plugin-${String(i).padStart(2, '0')}`,
        status: 'success',
        timestamp: `2026-01-${String(30 - Math.min(i, 29)).padStart(2, '0')}T00-00-00`,
      })),
    };
    renderTable(manyPlugins);
    expect(screen.getByText('1–25 of 30')).toBeDefined();
    expect(screen.getByText('plugin-00')).toBeDefined();
    expect(screen.queryByText('plugin-29')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }));
    expect(screen.getByText('plugin-29')).toBeDefined();
    expect(screen.queryByText('plugin-00')).toBeNull();
  });

  it('filters plugins by status (Success, Failed, Unknown, All)', () => {
    renderTable();
    const select = screen.getByLabelText('Filter plugin status');

    fireEvent.mouseDown(select);
    fireEvent.click(screen.getByRole('option', { name: 'Success' }));
    expect(screen.getByText('build-blocker-plugin')).toBeDefined();
    expect(screen.queryByText('syslog-logger')).toBeNull();
    expect(screen.queryByText('pipeline-keep-running-step')).toBeNull();

    fireEvent.mouseDown(select);
    fireEvent.click(screen.getByRole('option', { name: 'Failed' }));
    expect(screen.getByText('syslog-logger')).toBeDefined();
    expect(screen.queryByText('build-blocker-plugin')).toBeNull();
    expect(screen.queryByText('pipeline-keep-running-step')).toBeNull();

    fireEvent.mouseDown(select);
    fireEvent.click(screen.getByRole('option', { name: 'Unknown' }));
    expect(screen.getByText('pipeline-keep-running-step')).toBeDefined();
    expect(screen.queryByText('build-blocker-plugin')).toBeNull();
    expect(screen.queryByText('syslog-logger')).toBeNull();

    fireEvent.mouseDown(select);
    fireEvent.click(screen.getByRole('option', { name: 'All' }));
    expect(screen.getByText('build-blocker-plugin')).toBeDefined();
    expect(screen.getByText('syslog-logger')).toBeDefined();
    expect(screen.getByText('pipeline-keep-running-step')).toBeDefined();
  });

  it('resets to page 1 when the status filter changes', () => {
    const manyPlugins: RecipeReport = {
      ...addCodeOwnerRecipe,
      plugins: Array.from({ length: 30 }, (_, i) => ({
        pluginName: `plugin-${String(i).padStart(2, '0')}`,
        status: i === 29 ? 'fail' : 'success',
        timestamp: `2026-01-${String(30 - Math.min(i, 29)).padStart(2, '0')}T00-00-00`,
      })),
    };
    renderTable(manyPlugins);

    fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }));
    expect(screen.getByText('26–30 of 30')).toBeDefined();
    expect(screen.getByText('plugin-29')).toBeDefined();

    fireEvent.mouseDown(screen.getByLabelText('Filter plugin status'));
    fireEvent.click(screen.getByRole('option', { name: 'Failed' }));
    expect(screen.getByText('plugin-29')).toBeDefined();

    fireEvent.mouseDown(screen.getByLabelText('Filter plugin status'));
    fireEvent.click(screen.getByRole('option', { name: 'Success' }));
    expect(screen.getByText('1–25 of 29')).toBeDefined();
    expect(screen.getByText('plugin-00')).toBeDefined();
  });

  it('keeps the pager visible when choosing a page size larger than the row count', () => {
    const manyPlugins: RecipeReport = {
      ...addCodeOwnerRecipe,
      plugins: Array.from({ length: 30 }, (_, i) => ({
        pluginName: `plugin-${String(i).padStart(2, '0')}`,
        status: 'success',
        timestamp: `2026-01-${String(30 - Math.min(i, 29)).padStart(2, '0')}T00-00-00`,
      })),
    };
    renderTable(manyPlugins);

    fireEvent.mouseDown(screen.getByRole('combobox', { name: /rows per page/i }));
    fireEvent.click(screen.getByRole('option', { name: '100' }));

    expect(screen.getByText('1–30 of 30')).toBeDefined();
    expect(screen.getByRole('combobox', { name: /rows per page/i })).toBeDefined();
  });
});
