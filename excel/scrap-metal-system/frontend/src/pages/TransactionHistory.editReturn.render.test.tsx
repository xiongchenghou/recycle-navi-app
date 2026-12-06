// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({
  slipApi: { searchPaged, getById, auditLogs: vi.fn().mockResolvedValue({ data: [] }),
             photoThumbs: vi.fn().mockResolvedValue({ data: [] }) },
}));
vi.mock('../api/customers', () => ({
  customerApi: { photoThumbs: vi.fn().mockResolvedValue({ data: [] }), updatePhoto: vi.fn(),
                 getDetail: vi.fn().mockRejectedValue(new Error('n/a')),
                 getTransactions: vi.fn().mockResolvedValue({ data: { list: [], total: 0 } }) },
}));
vi.mock('../api/statistics', () => ({
  operatorApi: { getAll: vi.fn().mockResolvedValue({ data: [] }) },
  statsApi: { getDashboardV2: vi.fn().mockRejectedValue(new Error('n/a')) },
}));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: vi.fn().mockResolvedValue({ data: { count: 0 } }) } }));
vi.mock('../components/slip/SlipPhotoPanel', () => ({ default: () => null }));
vi.mock('../hooks/useBackClosesLayer', () => ({ useBackClosesLayer: vi.fn() }));
import TransactionHistory from './TransactionHistory';

const slip: Slip = {
  id: 1, slipNo: 90037, transactionDate: '2026-09-16T09:00:00+09:00',
  customerName: '田中商店', plateNo: '1234', region: '', operatorName: '担当', remarks: '',
  printedAt: null, ledgerConfirmedAt: null, totalNetWeight: 100, totalAmount: 30000,
  taxAmount: 2727, slipType: 'PURCHASE', status: 'SAVED', paymentMethod: 'CASH',
  customerId: 7, customerHasPhoto: false, items: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ role: 'ADMIN', operatorId: 17, operatorName: '担当' });
  useSlipSearchStore.getState().resetAll();
  useSlipTabStore.setState({ tabs: [], activeTabId: undefined });
  searchPaged.mockResolvedValue({ data: { list: [slip], total: 1, totalPages: 1, page: 1, size: 20 } });
  getById.mockResolvedValue({ data: slip });
});
afterEach(cleanup);

describe('履歴から編集したら、帰り道を持って行く', () => {
  it('🔴 編集で開いたタブは、元の一覧へ戻る道を持つ', async () => {
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');

    // 詳細を開いてから「編集」
    fireEvent.click(screen.getAllByTitle('詳細')[0]);
    const edit = await screen.findAllByText('編集');
    fireEvent.click(edit[edit.length - 1]);

    await waitFor(() => expect(useSlipTabStore.getState().tabs.length).toBe(1));
    const tab = useSlipTabStore.getState().tabs[0];
    expect(tab.savedSlipNo).toBe(90037);
    // 条件を何も入れていなければ素の一覧へ（頁は store が持っている）
    expect(tab.returnTo).toBe('/history');
  });

  it('🔴 裁定 203: 検索して 3 頁目から編集しても、帰り道は元の条件のまま（伝票番号へ置き換えない）', async () => {
    const entry = '/history?q=%E5%B1%B1%E7%94%B0&period=month';
    const store = useSlipSearchStore.getState();
    store.setSearchQuery('山田');
    store.setTimeRange('month');
    store.setPage(3);
    searchPaged.mockResolvedValue({ data: { list: [slip], total: 41, totalPages: 3, page: 3, size: 20 } });
    render(<MemoryRouter initialEntries={[entry]}><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');

    fireEvent.click(screen.getAllByTitle('詳細')[0]);
    const edit = await screen.findAllByText('編集');
    fireEvent.click(edit[edit.length - 1]);

    await waitFor(() => expect(useSlipTabStore.getState().tabs.length).toBe(1));
    expect(useSlipTabStore.getState().tabs[0].returnTo).toBe(entry);
    expect(useSlipSearchStore.getState().page).toBe(3);
  });

  it('🔴 裁定 203: 弹窗の間は URL の書き込みが待たされるので、帰り道は URL ではなく今の条件から作る', async () => {
    const store = useSlipSearchStore.getState();
    store.setSearchQuery('山田');
    store.setTimeRange('month');
    render(<MemoryRouter initialEntries={['/history?q=%E5%B1%B1%E7%94%B0&period=month']}><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');

    fireEvent.click(screen.getAllByTitle('詳細')[0]);
    const edit = await screen.findAllByText('編集');
    act(() => { useSlipSearchStore.getState().setSearchQuery('鈴木'); });
    fireEvent.click(edit[edit.length - 1]);

    await waitFor(() => expect(useSlipTabStore.getState().tabs.length).toBe(1));
    expect(useSlipTabStore.getState().tabs[0].returnTo).toBe('/history?q=%E9%88%B4%E6%9C%A8&period=month');
  });

  it('コピーで開いたタブは帰り道を持たない（新しい伝票なので戻る先が無い）', async () => {
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');

    fireEvent.click(screen.getAllByTitle('詳細')[0]);
    const copy = await screen.findAllByText('コピー');
    fireEvent.click(copy[copy.length - 1]);

    await waitFor(() => expect(useSlipTabStore.getState().tabs.length).toBe(1));
    expect(useSlipTabStore.getState().tabs[0].returnTo ?? null).toBeNull();
  });
});
