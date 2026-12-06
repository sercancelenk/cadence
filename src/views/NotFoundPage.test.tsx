import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { shellFallbackRoutes } from './NotFoundPage';

function ShellStub() {
  const { pathname } = useLocation();
  return (
    <div>
      <nav aria-label="Sidebar">sidebar</nav>
      <output data-testid="path">{pathname}</output>
      <main>
        <Outlet />
      </main>
    </div>
  );
}

/** Mirrors the signed-in route group in App.tsx: known pages first, then the shared fallbacks. */
function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route element={<ShellStub />}>
          <Route index element={<h1>Home page</h1>} />
          <Route path="todos" element={<h1>Todos page</h1>} />
          <Route path="utilities/document" element={<h1>Document page</h1>} />
          <Route path="utilities/tools" element={<h1>Tools page</h1>} />
          {shellFallbackRoutes()}
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

afterEach(cleanup);

describe('shell fallback routes', () => {
  it.each(['/sketch', '/document', '/json-yaml', '/todos/nope', '/utilities/nope'])(
    'shows the not-found screen inside the shell for %s',
    (path) => {
      renderAt(path);
      expect(screen.getByRole('heading', { name: 'Page not found' })).toBeTruthy();
      expect(screen.getByText(path, { selector: 'code' })).toBeTruthy();
      expect(screen.getByRole('navigation', { name: 'Sidebar' })).toBeTruthy();
    },
  );

  it('links back to Home', () => {
    renderAt('/sketch');
    fireEvent.click(screen.getByRole('link', { name: 'Go to Home' }));
    expect(screen.getByRole('heading', { name: 'Home page' })).toBeTruthy();
    expect(screen.getByTestId('path').textContent).toBe('/');
  });

  it('redirects /utilities to /utilities/tools', () => {
    renderAt('/utilities');
    expect(screen.getByRole('heading', { name: 'Tools page' })).toBeTruthy();
    expect(screen.getByTestId('path').textContent).toBe('/utilities/tools');
  });

  it('does not shadow known routes', () => {
    renderAt('/todos');
    expect(screen.getByRole('heading', { name: 'Todos page' })).toBeTruthy();
    renderAt('/utilities/document');
    expect(screen.getByRole('heading', { name: 'Document page' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Page not found' })).toBeNull();
  });
});
