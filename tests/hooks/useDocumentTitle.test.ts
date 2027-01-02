import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useDocumentTitle } from '../../src/hooks/useDocumentTitle';

describe('useDocumentTitle', () => {
  beforeEach(() => {
    document.title = 'Initial Title';
  });

  it('sets formatted page title and restores previous title on unmount', () => {
    const { unmount } = renderHook(() => useDocumentTitle('Plugins'));
    expect(document.title).toBe('Plugins | Jenkins Plugin Modernizer Stats');
    unmount();
    expect(document.title).toBe('Initial Title');
  });

  it('falls back to app title when pageTitle is omitted', () => {
    const { unmount } = renderHook(() => useDocumentTitle());
    expect(document.title).toBe('Jenkins Plugin Modernizer Stats');
    unmount();
    expect(document.title).toBe('Initial Title');
  });

  it('updates title when pageTitle changes', () => {
    const { rerender } = renderHook(({ title }) => useDocumentTitle(title), {
      initialProps: { title: 'Recipes' },
    });
    expect(document.title).toBe('Recipes | Jenkins Plugin Modernizer Stats');
    rerender({ title: 'AddCodeOwner' });
    expect(document.title).toBe('AddCodeOwner | Jenkins Plugin Modernizer Stats');
  });
});
