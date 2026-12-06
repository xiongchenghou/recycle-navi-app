// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Layout from './Layout';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCompanySettingsStore } from '../stores/useCompanySettingsStore';
import { useFieldFeatureStore } from '../stores/useFieldFeatureStore';
import { DEFAULT_NAV_ORDER } from '../navPrefs';

const get = vi.hoisted(() => vi.fn());
const probes = () => get.mock.calls.filter(([url]) => url === '/field-shifts');
vi.mock('../api/client', () => ({ default: { get } }));
vi.mock('./PageTransition', () => ({ default: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('./MobileBottomNav', () => ({ default: () => null }));
vi.mock('./ShortcutHelpOverlay', () => ({ default: () => null }));
// 全項目が横バーに並ぶ広さ（「その他」に逃げない）
vi.mock('../hooks/useTrackFit', () => ({
  useTrackFit: (n: number) => ({ trackRef: { current: null }, count: n }),
}));

function renderLayout() {
  return render(
    <MemoryRouter initialEntries={['/history']}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/history" element={<div>History page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}
const fieldLinks = (c: HTMLElement) => c.querySelectorAll('a[href="/field-work"]').length;

beforeEach(() => {
  get.mockReset();
  useFieldFeatureStore.getState().reset();
  useLayoutStore.setState({ position: 'top', collapsed: false, pinned: true, resolvedTheme: 'light', locale: 'ja-JP', collapsedNavAreas: [], navPrefs: { order: DEFAULT_NAV_ORDER } });
  useAuthStore.setState({ role: 'OPERATOR', operatorId: 7, isAuthenticated: true, operatorName: 'Preview' });
  useCompanySettingsStore.setState({ settings: { companyName: '青葉金属', logoImage: '' } });
});
afterEach(cleanup);

describe('「FIELD 読取専用」は外場の開関が開いているときだけメニューに出る', () => {
  it('開関が閉じている（404）間は PC のナビに出ない', async () => {
    get.mockImplementation(async (url: string) => (url === '/field-shifts' ? { status: 404, data: '' } : { status: 200, data: {} }));
    const { container } = renderLayout();
    await waitFor(() => expect(probes()).toHaveLength(1));
    await waitFor(() => expect(useFieldFeatureStore.getState().status).toBe('off'));
    expect(fieldLinks(container)).toBe(0);
    expect(container.querySelector('a[href="/history"]')).toBeTruthy(); // 陽性対照: 他の項目は描かれている
  });

  it('開関が開いている（200）ときに出る', async () => {
    get.mockImplementation(async (url: string) => ({ status: 200, data: url === '/field-shifts' ? '{}' : {} }));
    const { container } = renderLayout();
    await waitFor(() => expect(fieldLinks(container)).toBeGreaterThan(0));
  });

  it('ログインしていなければ測りもしない', async () => {
    useAuthStore.setState({ isAuthenticated: false, role: null, operatorId: null });
    renderLayout();
    await Promise.resolve();
    expect(probes()).toHaveLength(0);
  });
});
