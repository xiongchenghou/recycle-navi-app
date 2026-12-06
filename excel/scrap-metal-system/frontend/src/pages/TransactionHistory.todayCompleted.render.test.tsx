// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { Slip } from '../types';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';

const searchPaged = vi.hoisted(() => vi.fn());
const getById = vi.hoisted(() => vi.fn());
const snapshotGet = vi.hoisted(() => vi.fn());
vi.mock('../api/client', async original => ({ ...await original<typeof import('../api/client')>(), default: { get: snapshotGet } }));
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
  snapshotGet.mockResolvedValue({ data: [{ version: 1, source: 'FROZEN_SNAPSHOT', createdAt: '2026-09-16 09:01:00', slipType: 'PURCHASE' }] });
});
afterEach(cleanup);

describe('今日取引の印刷済伝票のサーバー検索', () => {
  it.each(['OPERATOR', 'ADMIN'] as const)('%s は語を残して他の絞りを解除し、両状態・総件数・2ページ目をサーバー応答のまま表示する', async role => {
    useAuthStore.setState({ role });
    useSlipSearchStore.setState({ timeRange: 'custom', dateFrom: '2026-09-01', dateTo: '2026-09-02',
      searchQuery: '古い名前', customerName: '古い名前', operatorName: '旧担当', status: 'SAVED',
      slipType: 'SALE', paymentMethod: 'MONTHLY', page: 7, sortKey: 'totalAmount', sortDir: 'asc' });
    searchPaged.mockImplementation(async (params) => ({ data: {
      list: params.status === 'COMPLETED' ? [
        { ...slip, status: params.page === 2 ? 'LEDGER_CONFIRMED' : 'PRINTED',
          id: params.page === 2 ? 2 : 1, customerName: params.page === 2 ? '完了2ページ目' : '完了1ページ目' },
      ] : [slip], total: params.status === 'COMPLETED' ? 21 : 1,
      totalPages: params.status === 'COMPLETED' ? 2 : 1, page: params.page, size: params.size,
    } }));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');
    fireEvent.click(screen.getByRole('button', { name: '今日取引の印刷済伝票' }));
    await screen.findAllByText('完了1ページ目');
    expect(searchPaged).toHaveBeenCalledTimes(2);
    const request = searchPaged.mock.lastCall![0];
    expect(request).toMatchObject({ status: 'COMPLETED', page: 1, sortBy: 'totalAmount', sortDir: 'asc' });
    expect(request.dateFrom).toBe(request.dateTo);
    expect(request.customerName).toBe('古い名前');
    expect(request).not.toHaveProperty('operator');
    expect(request).not.toHaveProperty('slipType');
    expect(request).not.toHaveProperty('paymentMethod');
    expect(screen.getByRole('button', { name: '今日取引の印刷済伝票' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByText('1〜20 / 21件').length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByTitle('次のページ')[0]);
    await screen.findAllByText('完了2ページ目');
    expect(searchPaged.mock.lastCall![0]).toMatchObject({ status: 'COMPLETED', page: 2, sortBy: 'totalAmount', sortDir: 'asc' });
  });

  it('完了から保存済・任意日付・全状態へ戻しても古い完了条件を残さない', async () => {
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('田中商店');
    fireEvent.click(screen.getByRole('button', { name: '今日取引の印刷済伝票' }));
    await waitFor(() => expect(searchPaged.mock.lastCall![0].status).toBe('COMPLETED'));
    fireEvent.click(screen.getByTestId('history-conditions-button'));
    fireEvent.click(within(screen.getByTestId('history-cond-status')).getByRole('button', { name: '保存済' }));
    fireEvent.click(screen.getByTestId('history-cond-apply'));
    await waitFor(() => expect(searchPaged.mock.lastCall![0].status).toBe('SAVED'));
    expect(screen.getByRole('button', { name: '今日取引の印刷済伝票' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByTestId('history-period-custom'));
    fireEvent.change(screen.getByTestId('history-date-from'), { target: { value: '2026-09-01' } });
    fireEvent.click(screen.getByTestId('history-date-apply'));
    await waitFor(() => expect(searchPaged.mock.lastCall![0].dateFrom).toBe('2026-09-01'));
    fireEvent.click(within(screen.getByTestId('history-chip-status')).getByRole('button'));
    await waitFor(() => expect(searchPaged.mock.lastCall![0]).not.toHaveProperty('status'));
  });
  it('快捷切换后的完了查询不被迟到的旧列表覆盖', async () => {
    let oldReply!: (value: unknown) => void;
    searchPaged.mockImplementation((params) => params.status === 'COMPLETED'
      ? Promise.resolve({ data: { list: [{ ...slip, status: 'PRINTED', customerName: '最新完了' }], total: 1, totalPages: 1 } })
      : new Promise(resolve => { oldReply = resolve; }));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await waitFor(() => expect(searchPaged).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: '今日取引の印刷済伝票' }));
    await screen.findAllByText('最新完了');
    oldReply({ data: { list: [{ ...slip, customerName: '迟到未完成' }], total: 1, totalPages: 1 } });
    await waitFor(() => expect(screen.queryAllByText('迟到未完成')).toHaveLength(0));
    expect(screen.getAllByText('最新完了').length).toBeGreaterThan(0);
  });

  it.each([
    ['田中', { customerName: '田中' }],
    ['8888', { plateNo: '8888' }],
    ['100111', { slipNoFrom: 100111, slipNoTo: 100111 }],
  ])('同じ今日・完了・1頁の%s検索でも快捷ボタンは語を残して読み直す', async (query, expected) => {
    useSlipSearchStore.getState().showTodayCompleted();
    useSlipSearchStore.getState().setSearchQuery(query);
    searchPaged.mockImplementation(async (params) => ({ data: {
      list: [{ ...slip, status: 'PRINTED', customerName: '語を残した結果' }],
      total: 1, totalPages: 1, page: params.page, size: params.size } }));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('語を残した結果');
    expect(searchPaged).toHaveBeenCalledTimes(1);
    const previous = searchPaged.mock.lastCall![0];
    fireEvent.click(screen.getByRole('button', { name: '今日取引の印刷済伝票' }));
    await waitFor(() => expect(searchPaged).toHaveBeenCalledTimes(2));
    expect(searchPaged.mock.lastCall![0]).toMatchObject({ ...expected, dateFrom: previous.dateFrom, dateTo: previous.dateTo,
      status: 'COMPLETED', page: 1, sortBy: previous.sortBy, sortDir: previous.sortDir, size: previous.size });
  });

  it('入力防抖が待機中でも快捷入口は今の語で一度だけ取得する', async () => {
    useSlipSearchStore.getState().showTodayCompleted();
    useSlipSearchStore.getState().setSearchQuery('田中');
    searchPaged.mockImplementation(async (params) => ({ data: {
      list: [{ ...slip, status: 'PRINTED', customerName: params.plateNo === '8888' ? '今の語の結果' : '検索中の結果' }],
      total: 1, totalPages: 1, page: params.page, size: params.size,
    } }));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText('検索中の結果');
    fireEvent.change(screen.getByPlaceholderText('車号・名前・伝票 No.・電話'), { target: { value: '8888' } });
    fireEvent.click(screen.getByRole('button', { name: '今日取引の印刷済伝票' }));
    await screen.findAllByText('今の語の結果');
    await new Promise(resolve => setTimeout(resolve, 450));
    expect(searchPaged).toHaveBeenCalledTimes(2);
    expect(searchPaged.mock.lastCall![0]).toMatchObject({ status: 'COMPLETED', plateNo: '8888' });
  });

  it('今日取引の検索と保存版ownerが共存し、親を閉じた古い応答が別伝票へ戻らない', async () => {
    useAuthStore.setState({ role: 'OPERATOR' });
    const first = { ...slip, status: 'PRINTED' as const, customerName: '合成最初の履歴' };
    const second = { ...first, id: 2, slipNo: 90038, customerName: '合成次の履歴', plateNo: '8888' };
    searchPaged.mockImplementation(async params => ({ data: {
      list: [params.plateNo ? second : first], total: 1, totalPages: 1, page: params.page, size: params.size,
    } }));
    getById.mockImplementation(async id => ({ data: id === 1 ? first : second }));
    let reply!: (value: unknown) => void;
    snapshotGet.mockReturnValueOnce(new Promise(resolve => { reply = resolve; }));
    render(<MemoryRouter><TransactionHistory /></MemoryRouter>);
    await screen.findAllByText(first.customerName);
    fireEvent.click(screen.getByRole('button', { name: '今日取引の印刷済伝票' }));
    await waitFor(() => expect(searchPaged.mock.lastCall![0].status).toBe('COMPLETED'));
    fireEvent.click(screen.getAllByTitle('詳細')[0]);
    const detail = await screen.findByRole('dialog', { name: /伝票.*90037/ });
    fireEvent.click(within(detail).getByRole('button', { name: '保存した印刷版' }));
    expect(snapshotGet.mock.calls[0][0]).toBe('/slips/1/print-snapshots');
    const signal = snapshotGet.mock.calls[0][1].signal as AbortSignal;
    fireEvent.click(within(detail).getByRole('button', { name: '閉じる' }));
    expect(signal.aborted).toBe(true);
    fireEvent.change(screen.getByPlaceholderText('車号・名前・伝票 No.・電話'), { target: { value: '8888' } });
    await screen.findAllByText(second.customerName);
    expect(searchPaged.mock.lastCall![0]).toMatchObject({ status: 'COMPLETED', plateNo: '8888', page: 1 });
    fireEvent.click(screen.getAllByTitle('詳細')[0]);
    const nextDetail = await screen.findByRole('dialog', { name: /伝票.*90038/ });
    fireEvent.click(within(nextDetail).getByRole('button', { name: '保存した印刷版' }));
    await screen.findByRole('button', { name: '第1版のPDFをダウンロード' });
    expect(snapshotGet.mock.calls[1][0]).toBe('/slips/2/print-snapshots');
    await act(async () => reply({ data: [{ version: 90, source: 'FROZEN_SNAPSHOT', slipType: 'PURCHASE' }] }));
    expect(screen.queryByText('第90版')).toBeNull();
    expect(searchPaged.mock.lastCall![0].status).toBe('COMPLETED');
  });

});
