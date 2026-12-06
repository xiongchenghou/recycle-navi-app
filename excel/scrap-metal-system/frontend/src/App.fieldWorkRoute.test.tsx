// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import App from './App';
import { useAuthStore } from './stores/useAuthStore';
import { useLayoutStore } from './stores/useLayoutStore';
// Scope: actual App route + actual RequireRole + actual viewer. PIN policy, layout,
// scanner and counter device runtimes have existing suites and are not started here.
vi.mock('./components/Layout', async () => ({
  default: (await vi.importActual<typeof import('react-router-dom')>('react-router-dom')).Outlet,
}));
vi.mock('./components/PinGate', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock('./components/customer/IdScanDriver', () => ({ default: () => null }));
vi.mock('./components/counter/CounterDeviceDriver', () => ({ default: () => null }));
vi.mock('./api/fieldSharedWork', () => ({
  fieldSharedWorkApi: {
    shifts: vi.fn(async () => ({
      wireVersion: 'field-staff-shifts/1',
      state: 'OPEN',
      items: [],
      nextCursor: null,
    })),
  },
}));
beforeAll(async () => {
  await import('./pages/FieldWorkViewerPage');
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});
describe('/field-work actual route boundary', () => {
  it.each(['ADMIN', 'OPERATOR'])('renders the real read-only page for %s', async (role) => {
    localStorage.clear();
    window.history.replaceState(null, '', '/field-work');
    useLayoutStore.setState({ locale: 'zh-CN' });
    useAuthStore.setState({
      isAuthenticated: true,
      token: 'synthetic',
      operatorId: 7,
      role,
      mustChangePassword: false,
    });
    await act(async () => {
      render(<App />);
    });
    expect(await screen.findByRole('heading', { name: 'FIELD 只读工作台' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '登记只读连接（仅需一次）' })).toBeNull();
  });
  it.each(['UNKNOWN', null])('denies the route for %s without showing FIELD data', async (role) => {
    localStorage.clear();
    window.history.replaceState(null, '', '/field-work');
    useLayoutStore.setState({ locale: 'zh-CN' });
    useAuthStore.setState({
      isAuthenticated: true,
      token: 'synthetic',
      operatorId: 7,
      role,
      mustChangePassword: false,
    });
    await act(async () => {
      render(<App />);
    });
    expect(screen.queryByRole('heading', { name: 'FIELD 只读工作台' })).toBeNull();
    expect(screen.getByRole('link', { name: '返回首页' })).toBeTruthy();
  });
});
