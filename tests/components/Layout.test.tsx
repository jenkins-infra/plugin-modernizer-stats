import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Layout from '../../src/components/Layout';

beforeAll(() => {
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes('min-width'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
});

function renderLayout(initialPath: string) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Layout>
        <div>content</div>
      </Layout>
    </MemoryRouter>
  );
}

describe('Layout active navigation highlighting', () => {
  it('highlights Dashboard only on exact root path', () => {
    renderLayout('/');
    expect(screen.getByRole('button', { name: 'Dashboard' }).className).toContain('Mui-selected');
    expect(screen.getByRole('button', { name: 'Plugins' }).className).not.toContain('Mui-selected');
    expect(screen.getByRole('button', { name: 'Recipes' }).className).not.toContain('Mui-selected');
  });

  it('highlights Plugins on plugin detail routes', () => {
    renderLayout('/plugins/absint-a3');
    expect(screen.getByRole('button', { name: 'Plugins' }).className).toContain('Mui-selected');
    expect(screen.getByRole('button', { name: 'Dashboard' }).className).not.toContain('Mui-selected');
    expect(screen.getByRole('button', { name: 'Recipes' }).className).not.toContain('Mui-selected');
  });

  it('highlights Recipes on recipe detail routes', () => {
    renderLayout('/recipes/io.jenkins.tools.pluginmodernizer.AddCodeOwner');
    expect(screen.getByRole('button', { name: 'Recipes' }).className).toContain('Mui-selected');
    expect(screen.getByRole('button', { name: 'Dashboard' }).className).not.toContain('Mui-selected');
    expect(screen.getByRole('button', { name: 'Plugins' }).className).not.toContain('Mui-selected');
  });

  it('does not falsely match prefix-sharing paths without slash', () => {
    renderLayout('/plugins-extra');
    expect(screen.getByRole('button', { name: 'Plugins' }).className).not.toContain('Mui-selected');
    expect(screen.getByRole('button', { name: 'Dashboard' }).className).not.toContain('Mui-selected');
    expect(screen.getByRole('button', { name: 'Recipes' }).className).not.toContain('Mui-selected');
  });
});
