import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, Link } from 'react-router-dom';
import NotFound from '../../src/pages/NotFound';

const NOT_FOUND_TITLE = 'Page Not Found | Jenkins Plugin Modernizer Stats';

function renderApp(initialPath: string) {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/" element={<Link to="/missing">broken link</Link>} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('NotFound document title', () => {
  beforeEach(() => {
    document.title = 'Plugin Modernizer Stats';
  });

  it('sets the not-found title while shown', () => {
    renderApp('/missing');
    expect(document.title).toBe(NOT_FOUND_TITLE);
  });

  it('restores the previous title on unmount', () => {
    document.title = 'Plugins | Plugin Modernizer Stats';
    const { unmount } = render(
      <MemoryRouter>
        <NotFound />
      </MemoryRouter>
    );

    expect(document.title).toBe(NOT_FOUND_TITLE);
    unmount();
    expect(document.title).toBe('Plugins | Plugin Modernizer Stats');
  });

  it('restores the title after clicking back to the homepage, on every visit', () => {
    renderApp('/missing');

    for (let visit = 0; visit < 2; visit++) {
      expect(document.title).toBe(NOT_FOUND_TITLE);
      fireEvent.click(screen.getByText('Back to homepage'));
      expect(document.title).toBe('Plugin Modernizer Stats');
      fireEvent.click(screen.getByText('broken link'));
    }
  });

  it('keeps a title that something else set while it was shown', () => {
    const { unmount } = render(
      <MemoryRouter>
        <NotFound />
      </MemoryRouter>
    );

    document.title = 'Newer title';
    unmount();
    expect(document.title).toBe('Newer title');
  });
});
