// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { useAuthStore } from './stores/useAuthStore';
import { useLayoutStore } from './stores/useLayoutStore';
import { cashApi } from './api/cashManagement';

vi.mock('./api/cashManagement', () => ({
  cashApi: {
    getDailySummary: vi.fn(() => new Promise(() => {})),
    getDeposits: vi.fn(() => new Promise(() => {})),
    getCashCount: vi.fn(() => new Promise(() => {})),
    addDeposit: vi.fn(),
    deleteDeposit: vi.fn(),
    saveCashCount: vi.fn(),
  },
}));

vi.mock('./components/Layout', async () => {
  const { Outlet, useLocation, useNavigationType } = await vi.importActual<
    typeof import('react-router-dom')
  >('react-router-dom');

  function TestLayout() {
    const location = useLocation();
    const navigationType = useNavigationType();
    return (
      <>
        <output data-testid="route-location">
          {navigationType}:{location.pathname}{location.search}
        </output>
        <Outlet />
      </>
    );
  }

  return { default: TestLayout };
});

vi.mock('./components/PinGate', () => ({
  default: ({ children }: { children: React.ReactNode }) => children,
}));

// 新しい現金日結（/cash の本体）は桩にする（描画と読み書きは pages/CashDailyPage.render.test.tsx が固定している）
vi.mock('./pages/CashDailyPage', () => ({
  default: () => <h1>現金日結（新）ルート</h1>,
}));
vi.mock('./pages/CashLedgerPage', () => ({
  default: () => <h1>出納帳ルート</h1>,
}));
vi.mock('./pages/PettyCashPage', () => ({
  default: () => <h1>小口現金ルート</h1>,
}));
vi.mock('./pages/PayablesPage', () => ({
  default: () => <h1>買掛金ルート</h1>,
}));
vi.mock('./pages/PurchaseMatrixPage', () => ({
  default: () => <h1>仕入記録ルート</h1>,
}));
vi.mock('./pages/TaxReportPage', () => ({
  default: () => <h1>税理士提出資料ルート</h1>,
}));
vi.mock('./pages/TaxReportReviewPage', () => ({
  default: () => <h1>税理士提出資料確認ルート</h1>,
}));

// 🔴 `/cash/old` の実体（旧現金日結）だけは桩に差し替えず本物を描かせている。App の中で
//    `lazy(() => import(...))` なので、素のままだと**動的 import の所要時間が
//    `findBy` の 1000ms 予算に食い込み**、機械が混んだ日だけ本文が空のまま時間切れになる。
//    ⚠️ 予算を伸ばして逃げない —— 伸ばすと「本当に描けていない」日まで緑になる。
//    ここで先に読んでおけば、予算の中に残るのは測りたい描画だけ。
beforeAll(async () => {
  await import('./pages/CashEntryRoute');
});

function authenticate(role: 'ADMIN' | 'OPERATOR', path: string) {
  window.history.replaceState(null, '', path);
  useAuthStore.setState({
    token: 'test-token',
    operatorId: 7,
    operatorName: role === 'ADMIN' ? '管理者' : '一般社員',
    role,
    mustChangePassword: false,
    isAuthenticated: true,
    hasPin: true,
    pinExpired: false,
    canResetOthersPin: false,
  });
}

async function renderRoute(path: string, role: 'ADMIN' | 'OPERATOR' = 'OPERATOR') {
  authenticate(role, path);
  await act(async () => {
    render(<App />);
  });
}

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
  useLayoutStore.setState({ locale: 'ja-JP' });
  localStorage.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('現金日結ルート（2026-10-16 /cash を新しい現金日結へ切替）', () => {
  it.each(['/cash', '/cash/new', '/cash?date=2026-08-30'])('%s は新しい現金日結を表示する（旧画面は出さない）', async (path) => {
    await renderRoute(path);

    expect(await screen.findByRole('heading', { name: '現金日結（新）ルート' })).toBeTruthy();
    expect(screen.queryByRole('status', { name: '現金日結を読み込み中' })).toBeNull();
    expect(cashApi.getDailySummary).not.toHaveBeenCalled();
  });

  it('旧画面は /cash/old で開ける（メニューには出さない）', async () => {
    await renderRoute('/cash/old');

    expect(await screen.findByRole('status', { name: '現金日結を読み込み中' }))
      .toBeTruthy();
    expect(screen.queryByRole('heading', { name: '現金日結（新）ルート' })).toBeNull();
    // The lazy route can paint its loading state before the passive data-loading effect runs.
    await waitFor(() => expect(cashApi.getDailySummary).toHaveBeenCalledWith(expect.any(String)));
  });

  it('旧画面の日付つき URL（/cash/old?date=YYYY-MM-DD）は従来どおり /ledger へ replace する', async () => {
    await renderRoute('/cash/old?date=2026-08-30');

    await waitFor(() => {
      expect(screen.getByTestId('route-location').textContent)
        .toBe('REPLACE:/ledger?date=2026-08-30');
    });
    expect(await screen.findByRole('heading', { name: '出納帳ルート' })).toBeTruthy();
  });
});

describe('/cash/overview は 2026-09-02 の路由撤去で存在しない', () => {
  it('直打ちしても管理者画面は一度もマウントされない（ルート自体が無い）', async () => {
    await renderRoute('/cash/overview', 'ADMIN');

    expect(screen.queryByRole('status', { name: '現金管理サマリーを読み込み中' })).toBeNull();
  });
});

describe('既存の現金・税務ルートを維持する', () => {
  it.each([
    ['/ledger', '出納帳ルート'],
    ['/petty-cash', '小口現金ルート'],
    ['/payables', '買掛金ルート'],
    ['/tax-reports', '税理士提出資料ルート'],
    ['/tax-reports/2026/08/review', '税理士提出資料確認ルート'],
  ])('%s を従来どおり表示する', async (path, heading) => {
    await renderRoute(path, 'ADMIN');

    expect(await screen.findByRole('heading', { name: heading })).toBeTruthy();
  });
});

describe('仕入記録の現場権限', () => {
  it('OPERATOR が /purchase-matrix を直に開ける', async () => {
    await renderRoute('/purchase-matrix', 'OPERATOR');

    expect(await screen.findByRole('heading', { name: '仕入記録ルート' })).toBeTruthy();
  });
});
