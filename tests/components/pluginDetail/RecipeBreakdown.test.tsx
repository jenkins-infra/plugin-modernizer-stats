import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Migration } from '../../../src/types';
import RecipeBreakdown from '../../../src/components/pluginDetail/RecipeBreakdown';

const mockNavigate = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return { ...actual, useNavigate: () => mockNavigate };
});

const migrations: Migration[] = [
  {
    pluginVersion: '1.0',
    migrationName: 'SetupJenkinsfile',
    migrationId: 'io.jenkins.tools.pluginmodernizer.SetupJenkinsfile',
    migrationStatus: 'success',
    key: '2025-09-03T07-37-22.json',
    timestamp: '2025-09-03T07-37-22',
  },
  {
    pluginVersion: '1.0',
    migrationName: 'MigrateToJUnit5',
    migrationId: 'io.jenkins.tools.pluginmodernizer.MigrateToJUnit5',
    migrationStatus: 'fail',
    key: '2025-09-02T14-34-52.json',
    timestamp: '2025-09-02T14-34-52',
  },
];

function renderBreakdown(items: Migration[] = migrations) {
  return render(
    <MemoryRouter>
      <RecipeBreakdown migrations={items} />
    </MemoryRouter>
  );
}

describe('RecipeBreakdown', () => {
  it('navigates to recipe detail on row click', () => {
    mockNavigate.mockClear();
    renderBreakdown();
    fireEvent.click(screen.getByText('SetupJenkinsfile'));
    expect(mockNavigate).toHaveBeenCalledWith('/recipes/io.jenkins.tools.pluginmodernizer.SetupJenkinsfile');
  });

  it('navigates on Enter key press', () => {
    mockNavigate.mockClear();
    renderBreakdown();
    const row = screen.getByText('SetupJenkinsfile').closest('tr')!;
    fireEvent.keyDown(row, { key: 'Enter' });
    expect(mockNavigate).toHaveBeenCalledWith('/recipes/io.jenkins.tools.pluginmodernizer.SetupJenkinsfile');
  });

  it('navigates on Space key press', () => {
    mockNavigate.mockClear();
    renderBreakdown();
    const row = screen.getByText('MigrateToJUnit5').closest('tr')!;
    fireEvent.keyDown(row, { key: ' ' });
    expect(mockNavigate).toHaveBeenCalledWith('/recipes/io.jenkins.tools.pluginmodernizer.MigrateToJUnit5');
  });

  it('rows have role="button" and tabIndex for keyboard accessibility', () => {
    renderBreakdown();
    const row = screen.getByText('SetupJenkinsfile').closest('tr')!;
    expect(row.getAttribute('role')).toBe('button');
    expect(row.getAttribute('tabindex')).toBe('0');
  });
});
