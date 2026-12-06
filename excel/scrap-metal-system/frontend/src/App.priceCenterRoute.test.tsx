// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { useAuthStore } from './stores/useAuthStore';
import { useLayoutStore } from './stores/useLayoutStore';

vi.mock('./components/Layout', async () => {
  const { Outlet } = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { default: Outlet };
});

vi.mock('./components/PinGate', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('./api/client', () => ({
  default: {
    get: vi.fn().mockResolvedValue({
      data: {
        syncStatus: 'CONFIRMED',
        lastErrorCode: null,
        lastErrorSummary: null,
        mappingReady: true,
        mappingVersion: 'mapping-v1',
        mappingReason: 'READY',
        items: [],
      },
    }),
    patch: vi.fn(),
    post: vi.fn(),
  },
}));

// 🔴 この画面は App の中で `lazy(() => import(...))` されている。素のまま render すると
//    **動的 import の所要時間が `findBy` の 1000ms 予算の中に入る** —— 機械が混んだ日だけ
//    本文が空の `<div />` のまま時間切れになる（2026-09-17 に 20 回回して掴んだ形の一つ）。
//    ⚠️ 予算を伸ばして逃げない。伸ばすと「本当に描けていない」日まで緑になる。
//    ここで先に読み込んでおけば、計測したい描画だけが予算の中に残る。
beforeAll(async () => {
  await import('./pages/ProductPriceCenterPage');
});

beforeAll(() => {
  if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, String(value)),
        removeItem: (key: string) => void store.delete(key),
        clear: () => store.clear(),
        key: (index: number) => [...store.keys()][index] ?? null,
        get length() { return store.size; },
      },
    });
  }
});

beforeEach(() => {
  window.history.replaceState(null, '', '/price-center');
  useLayoutStore.setState({ locale: 'zh-CN' });
  useAuthStore.setState({
    token: 'test-token',
    operatorId: 7,
    operatorName: '一般社員',
    role: 'OPERATOR',
    mustChangePassword: false,
    isAuthenticated: true,
    hasPin: true,
    pinExpired: false,
    canResetOthersPin: false,
  });
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('/price-center route', () => {
  it('RequireRole を通さず普通の OPERATOR に官网价格中心を表示する', async () => {
    await act(async () => { render(<App />); });
    expect(await screen.findByRole('heading', { name: '商品价格中心' })).toBeTruthy();
    expect(screen.queryByText('アクセス権限がありません')).toBeNull();
  });
});
