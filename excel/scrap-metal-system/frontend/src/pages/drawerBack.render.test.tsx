// @vitest-environment jsdom
//
// 右の抽屉を × で閉じた後、戻るが 1 回で効くこと。
// 抽屉の中で `useBackClosesLayer({ isOpen: true })` と書くと、× で閉じた瞬間に抽屉ごと消えて
// 積んだ履歴を回収する人が居なくなり、次の「戻る」が 1 回空振りする。開閉を知っている頁の側で持つ。

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import OperatorManagementPage from './OperatorManagementPage';
import CustomerFollowPage from './CustomerFollowPage';
import { operatorAdminApi } from '../api/operators';
import { retentionApi } from '../api/retention';
import { productApi } from '../api/products';
import { useAuthStore } from '../stores/useAuthStore';

vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
vi.mock('../api/operators', () => ({ operatorAdminApi: { list: vi.fn(), listLoginLocks: vi.fn() } }));
vi.mock('../api/retention', () => ({ retentionApi: { overview: vi.fn(), stats: vi.fn() } }));
vi.mock('../api/products', () => ({ productApi: { getAll: vi.fn() } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../components/OperatorDetailPanel', () => ({ default: () => <p>詳細</p> }));
vi.mock('../components/customerFollow/RetentionWatchCard', () => ({ default: () => null }));
vi.mock('../components/customerFollow/ContactSection', () => ({ default: () => null }));

let back: () => void = () => undefined;
function Probe() {
  const navigate = useNavigate();
  back = () => navigate(-1);
  return null;
}
const goBack = () => act(async () => back());

beforeEach(() => {
  useAuthStore.setState({ operatorId: 99, role: 'ADMIN' });
  vi.mocked(operatorAdminApi.list).mockResolvedValue({ data: [{ id: 5, name: '試験 花子', loginCode: 't', role: 'OPERATOR', active: true, lastLoginAt: null }] } as never);
  vi.mocked(operatorAdminApi.listLoginLocks).mockResolvedValue({ data: [] } as never);
  vi.mocked(retentionApi.overview).mockResolvedValue({ data: {
    today: '2026-12-21', since: '2026-09-01', competitorCode: 'X', alertThreshold: 1, officialFetchedToday: true, candidateCount: 1, watchedCount: 0,
    absent: [{ customerId: 7, name: '架空 太郎', watched: false, candidate: true, lastVisit: '2026-11-01', daysAbsent: 50, visits: 5, keyVisits: 3 }],
  } } as never);
  vi.mocked(retentionApi.stats).mockRejectedValue(new Error('x'));
  vi.mocked(productApi.getAll).mockResolvedValue({ data: [] } as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe.each([
  { name: '操作員管理', page: <OperatorManagementPage />, opener: 'operator-open-5', drawer: 'operator-drawer', close: 'operator-drawer-close' },
  { name: 'お客様フォロー', page: <CustomerFollowPage />, opener: 'follow-candidate-open-7', drawer: 'follow-drawer', close: 'follow-drawer-close' },
])('$name の抽屉と戻る', ({ page, opener, drawer, close }) => {
  const open = async () => {
    render(
      <MemoryRouter initialEntries={['/before', '/page']} initialIndex={1}>
        <Probe />
        <Routes><Route path="/before" element={<p>前の画面</p>} /><Route path="/page" element={page} /></Routes>
      </MemoryRouter>);
    fireEvent.click(await screen.findByTestId(opener));
    await screen.findByTestId(drawer);
  };

  it('🔴 × でも Escape でも、閉じた後の戻る 1 回で前の画面へ', async () => {
    for (const how of ['x', 'esc']) {
      await open();
      if (how === 'x') fireEvent.click(screen.getByTestId(close));
      else fireEvent.keyDown(window, { key: 'Escape' });
      await waitFor(() => expect(screen.queryByTestId(drawer)).toBeNull());
      await goBack();
      expect(screen.queryByText('前の画面'), how).toBeTruthy();
      cleanup();
    }
  });

  it('開いている間の戻るは抽屉だけを閉じ、開き直しても同じ', async () => {
    await open();
    await goBack();
    expect(screen.queryByTestId(drawer)).toBeNull();
    fireEvent.click(screen.getByTestId(opener));
    await screen.findByTestId(drawer);
    await goBack();
    expect(screen.queryByTestId(drawer)).toBeNull();
    expect(screen.queryByText('前の画面')).toBeNull();
    await goBack();
    expect(screen.queryByText('前の画面')).toBeTruthy();
  });
});
