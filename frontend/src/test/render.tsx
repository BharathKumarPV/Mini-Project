import type { ReactElement } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../hooks/useAuth';
import type { User } from '../types';

export interface RenderOptions {
  route?: string;
  path?: string;
  withAuth?: boolean;
  user?: User | null;
  token?: string;
  extraRoutes?: Array<{ path: string; element: ReactElement }>;
}

export function seedAuthStorage(user: User, token = 'test-jwt-token') {
  localStorage.setItem('kisan_token', token);
  localStorage.setItem('kisan_user', JSON.stringify(user));
}

export function renderWithRouter(ui: ReactElement, options: RenderOptions = {}) {
  const {
    route = '/',
    path,
    withAuth = false,
    user = null,
    token = 'test-jwt-token',
    extraRoutes = [],
  } = options;

  if (user) {
    seedAuthStorage(user, token);
  }

  const routesTree = path ? (
    <Routes>
      <Route path={path} element={ui} />
      {extraRoutes.map((r) => (
        <Route key={r.path} path={r.path} element={r.element} />
      ))}
    </Routes>
  ) : (
    ui
  );

  const tree = (
    <MemoryRouter initialEntries={[route]}>
      {routesTree}
    </MemoryRouter>
  );

  return render(withAuth ? <AuthProvider>{tree}</AuthProvider> : tree);
}
